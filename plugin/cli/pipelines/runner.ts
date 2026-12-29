import { randomUUID } from "node:crypto";
import type { State } from "../../shared/types.ts";
import type { Pipeline, PipelineFile, PipelineHow, PipelineRecord as Run, PipelineRun } from "../../shared/pipelines.ts";
import { readDraft } from "../../shared/pipeline-draft.ts";
import { PIPELINE_HARNESSES, firstStage, lastVisit, modeOf, pendingGate, runAsks, runChoices, runPost, runStage, stepAgent, stepName, stepWorkers, title, workerOf } from "../../shared/pipelines.ts";
import { capsOf, isMode, runtimeInfo } from "../../shared/runtimes.ts";
import { PipelineHistory } from "../../shared/storage/pipelines.ts";
import { PASSING_ERRORS, conversationOf } from "../../shared/store.ts";
import type { Storage } from "../../shared/storage.ts";
import { createAsks, type Work } from "./asks.ts";
import { action, begin, change, evidence, expected, failed, hours, instruction, led, report, type Start, type Step } from "./engine.ts";
import { createSchedules } from "./schedules.ts";
import type { RunThreads } from "./thread.ts";

const HOUR = 3600e3;
// A prompt and what goes with it are one argument of the agent's command, which
// Linux holds to 128 KB.
const PROMPT = 12000;
const NOTE = 24000;
// How long a Claude Code thread sits idle before its step counts as over.
const REST = 5000;
// How long a new thread has to register.
const STARTS = 180000;

type Reply = { error?: string; status?: number };
type Services = {
  state: State;
  storage: Storage;
  start: (args: Record<string, unknown>) => Promise<Reply>;
  deliver: (args: Record<string, unknown>, pending: { mid: string; valid: () => boolean }) => Promise<Reply>;
  withdraw: (post: string, mid: string) => void;
  stop: (post: string) => Promise<Reply>;
  // Whether the thread has work going between its turns: a subagent, a command.
  going: (post: string) => boolean;
  // The runs' own threads.
  threads: RunThreads;
  // Where a file a step handed over is on this machine now, if it is.
  fileAt: (f: PipelineFile) => string | null;
  // A line on a step's thread.
  notice: (run: Run, text: string) => void;
  // Whether this machine takes a scheduled start in its owner's name: null, or why not.
  permit: (args: Start, by: string) => Promise<{ error: string } | null>;
  // A schedule changed: on, off, or how the last start went.
  changed: () => void;
};

export function createPipelines({ state, storage, start, deliver, withdraw, stop, going, threads, fileAt, notice, permit, changed }: Services) {
  const db = () => storage.use(PipelineHistory);
  // What became of a run: on its own thread or, for one from before those, a line on its current step's.
  function tell(r: Run, line: string) {
    if (r.thread) threads.show(r);
    else if (runPost(r)) notice(r, line);
  }
  const outcome = (r: Run) => r.status === "waiting" ? `Approval needed · ${title(pendingGate(r).name)}` : `Pipeline ${r.status} · ${r.name}`;
  // The thread that has a step, or a change someone asked for (asks.ts).
  function threadOf(w: Work) {
    const launch = state.launches[w.lid];
    const post = w.post || launch?.post;
    if (!post || state.sessions[post]?.agent !== w.agent || (w.post !== post && launch?.agent !== w.agent)) return null;
    w.post = post;
    return state.sessions[post];
  }
  function assigned(r: Run) {
    const s = threadOf(r);
    if (s) lastVisit(r).post = r.post;
    return s;
  }

  function saveFailure(r: Run, message: string) {
    idle.delete(r.id);
    failed(r, message);
    db().save(r, coming(r));
    if (r.post && r.message) withdraw(r.post, r.message);
    tell(r, `Pipeline failed · ${stepName(r)}`);
    if (!r.thread && !runPost(r)) schedules.failed(r);
  }

  const sending = new Set<string>();
  function delivery(r: Work) {
    return r.message ? state.outbox.find((o) => o.post === r.post && o.mid === r.message) : undefined;
  }

  // An approval can arrive while the previous turn (or another queued
  // message) is still running. Only the turn after *our* message was
  // released and acknowledged belongs to this attempt. Claude Code is awake
  // and working before its message is acknowledged, so a report with the
  // version only that message has (`reporting`) needs no more than the release.
  function received(r: Work, s: State["sessions"][string], reporting = false) {
    const message = delivery(r);
    if (r.message && !r.released && !message?.delivered && !(reporting && message && !message.held && !message.failed)) return false;
    return Date.parse(s.turn_started) >= Date.parse(message?.at || r.released || r.turnRequested);
  }

  // The outbox forgets a delivered message after an hour, and a step that makes something can take longer. The run keeps
  // when its message was taken, so its thread can still report then.
  function keepReceipt(r: Run) {
    const message = delivery(r);
    if (!message?.delivered || r.released === message.at) return;
    r.released = message.at;
    db().note(r);
  }

  // A newer turn can start before the next sweep. The preceding one still
  // belongs to our instruction if it started after the release. An end by
  // itself says nothing: a Claude Code thread says one as it wakes, too.
  function ended(s: State["sessions"][string], released: string) {
    return Date.parse(s.turn_over) >= Date.parse(released) || (!s.busy && Date.parse(s.turn_ended || s.ended) >= Date.parse(s.turn_started));
  }

  // Claude Code goes on by itself, in another turn, once what it left going is
  // done. Its step is over when nothing is, and no turn has started for a
  // moment: it takes one between hearing back and going on.
  const idle = new Map<string, { version: number; since: number }>();
  function rests(r: Work, s: State["sessions"][string]) {
    if (state.agents[s.agent]?.kind !== "claude-code") return true;
    if (s.busy || going(s.id)) {
      idle.delete(r.id);
      return false;
    }
    if (idle.get(r.id)?.version !== r.version) idle.set(r.id, { version: r.version, since: Date.now() });
    return Date.now() - Math.max(idle.get(r.id).since, Date.parse(s.turn_ended)) >= REST;
  }

  // An error of Claude's API that passes cut the turn off. Agentbook picks the
  // thread up again on its own, and the step goes on in that turn.
  function cutOff(s: State["sessions"][string]) {
    return !s.busy && PASSING_ERRORS.has(s.failed?.error) && state.agents[s.agent]?.kind === "claude-code";
  }

  // The turn it was given is over, and no other comes by itself.
  const over = (w: Work, s: State["sessions"][string]) => !cutOff(s) && received(w, s) && ended(s, delivery(w)?.at || w.released || w.turnRequested) && rests(w, s);

  // Why nothing more can come from its thread, if so.
  function lost(w: Work, s: State["sessions"][string] | null) {
    const since = Date.parse(w.turnRequested);
    const l = state.launches[w.lid];
    if (l?.error) return l.error;
    if (!s) return w.post ? "The assigned thread disappeared." : Date.now() - since > STARTS ? "No thread registered within three minutes." : "";
    if (s.off || s.archived) return "The thread left Agentbook or was archived.";
    if (s.state === "done" && (!s.ended || Date.parse(s.ended) >= since)) return "The thread ended before reporting a result.";
    return delivery(w)?.failed ? "The message couldn't reach the agent." : "";
  }

  // outbox.ack prunes delivered entries after an hour. At the same
  // deadline, the released message can identify the turn to interrupt.
  // Never use this fallback to accept a step result.
  function expiredReceipt(r: Run, s: State["sessions"][string]) {
    const sent = conversationOf(state, r.post).findLast((m) => m.id === r.message);
    if (!sent || sent.from !== "human" || sent.via !== "dash" || sent.queued || sent.failed) return false;
    const at = Date.parse(sent.at);
    return at >= Date.parse(r.turnRequested) && Date.now() - at >= HOUR && Date.parse(s.turn_started) >= at && !ended(s, sent.at);
  }

  // Whether the step's agent has no turn going and starts one by itself: its
  // thread is starting, wakes with the message in hand, or goes on after a pause.
  function coming(r: Run) {
    const s = assigned(r);
    if (!s) return !r.post && !state.launches[r.lid]?.error;
    return !s.busy && (!(Date.parse(s.turn_started) >= Date.parse(r.turnRequested)) || cutOff(s) || going(s.id));
  }

  // A run can end with that turn still to come. It's interrupted as it starts.
  // Once someone has written in the thread, its next turn is theirs.
  function interruptLate() {
    for (const { id, running } of db().active()) {
      if (running) continue;
      const r = db().get(id);
      const s = assigned(r);
      const over = Date.parse(r.updated);
      // What the thread was started with shows there as its owner's own, once the turn takes that up.
      const first = state.launches[r.lid]?.prompt.trim();
      const theirs = s && conversationOf(state, s.id).some((m) => m.from === "human" && m.id !== r.message && m.text.trim() !== first && Date.parse(m.at) >= over);
      const turn = s?.busy && Date.parse(s.turn_started) >= Date.parse(r.turnRequested);
      const lost = s ? s.off || s.archived || s.state === "done" : state.launches[r.lid]?.error;
      if (!turn && !theirs && !lost && Date.now() - over < HOUR) continue;
      db().settled(id);
      if (turn && !theirs) void interrupt(r);
    }
  }

  async function interrupt(r: Run) {
    const result = await stop(r.post).catch((e) => ({ error: e.message }));
    if (result?.error) {
      const warning = `Thread still active · ${result.error}`;
      notice(r, warning);
      return warning;
    }
  }

  // A lost launch or an agent that simply went idle is never evidence of a pass.
  // On restart an unacknowledged message already released to the driver might
  // have reached Codex. Withdraw that message before the outbox replays.
  function current(root: string, workspace: string, id: string, restarting = false) {
    const r = db().get(id);
    if (!r || r.root !== root || r.workspace !== workspace) throw Error("No matching run.");
    const s = assigned(r);
    // Archived with its thread: what its person put away doesn't go on, nor does that make a step fail.
    if (["running", "waiting"].includes(r.status) && threads.archived(r)) void halt(r).catch(() => {});
    if (r.status !== "running") return r;
    // Its step's thread is there since the last look, or this machine stopped before saying so.
    if (r.thread) threads.show(r);
    keepReceipt(r);
    const message = delivery(r);
    const why = lost(r, s);
    if (why) saveFailure(r, why);
    else if (restarting && message && !message.delivered && !message.held)
      saveFailure(r, "Delivery was interrupted. Check the thread before retrying.");
    else if (s && over(r, s))
      saveFailure(r, s.failed?.text || s.failed?.error || "The turn ended without a step result.");
    else if (Date.now() - Date.parse(lastVisit(r).started) >= hours(r) * HOUR) {
      const active = s?.busy && (received(r, s) || (r.message && !message && expiredReceipt(r, s)));
      saveFailure(r, hours(r) === 1 ? "No result within one hour." : `No result within ${hours(r)} hours.`);
      if (active) void interrupt(r);
    } else if (r.message && !r.released && !message && !sending.has(r.message)) saveFailure(r, "The next step was never queued. Retry the step.");
    return r;
  }

  function detail({ root, workspace, lid, turnRequested, message, released, ...run }: Run): PipelineRun {
    return { ...run, visits: run.visits.map((v) => v.files ? { ...v, files: v.files.map(({ id, name }) => ({ id, name })) } : v) };
  }

  async function read({ root, workspace, view, path, revision, id, before, filter }) {
    if (view === "runs") {
      const page = db().list(root, workspace, before, filter);
      // A reconciliation can move a row to another page or change status.
      let changed = false;
      for (const s of page.runs) {
        if (s.status !== "running") continue;
        const refreshed = current(root, workspace, s.id);
        if (refreshed.version !== s.version) changed = true;
        else s.post = refreshed.post;
      }
      return changed ? db().list(root, workspace, before, filter) : page;
    }
    if (view === "run") return { run: detail(current(root, workspace, id)) };
    if (view === "ask") return { ask: asks.read(root, workspace, id) };
    await schedules.follow(root);
    const repo = await checkout(root, revision);
    const { branch, repository } = repo;
    if (view === "catalog") {
      const catalog = { ...await repo.catalog(), branch, repository };
      for (const p of catalog.pipelines) {
        const crons = Object.values(schedules.of(root, p.path)).flatMap((s) => s.crons);
        if (crons.length) p.crons = crons;
      }
      return catalog;
    }
    const on = schedules.of(root, path);
    // One the newest commit hasn't got still shows what's on for it, to turn off.
    if (!repo.has(path) && Object.keys(on).length) return { revision: repo.revision, schedules: on };
    return { definition: await repo.definition(path), schedules: on, branch };
  }

  // Only a machine that has pipelines loads the YAML and schema libraries.
  async function checkout(root: string, revision?: string) {
    return (await import("./discover.ts")).checkout(root, revision);
  }

  function agent(r: Run, stage = r.stage) {
    const a = state.agents[stepAgent(r, stage)];
    if (!a || a.gone || a.hidden) throw Error(a ? `${a.name} isn't active on this machine.` : "Choose an active agent on this machine.");
    if (a.kind !== workerOf(r, stage).harness || !PIPELINE_HARNESSES.includes(a.kind)) throw Error("Choose an active agent with the matching harness.");
  }

  // A step that only reads stays in Plan mode. One that changes files is in the mode its owner has the thread in: they
  // can take Auto back, or give Full access, as on any thread. On a step's own thread they pick the model too.
  function requireThread(r: Run) {
    const s = assigned(r);
    const reads = modeOf(workerOf(r)) === "plan";
    const strayed = reads && (s?.mode !== "plan" || (s.mode_pick && s.mode_pick !== "plan"));
    if (!s || s.off || s.archived || strayed || (!r.thread && s.model_pick))
      throw Error(`The assigned thread must be active${reads ? " in Plan mode" : ""}${r.thread ? "" : " with the original model"}.`);
    return s;
  }

  // Set the run up to reach its current step's agent, before that's saved: a
  // message to the thread its worker has, or the launch of one.
  function prepare(r: Run) {
    agent(r);
    delete r.released;
    const s = r.post && assigned(r);
    // A message to an ended Claude Code thread goes in with a launch of its
    // own, which has no ticket. Its worker goes on in a new thread instead.
    if (!s || (s.state === "done" && capsOf(state.agents[s.agent].kind).resumes)) {
      delete r.post;
      delete r.message;
      delete lastVisit(r).post;
      r.lid = randomUUID();
    } else {
      requireThread(r);
      r.message = randomUUID();
    }
    r.turnRequested = new Date().toISOString();
  }

  // What a step's thread is told as the run comes back to it: what sent it there, and what its person said with that.
  function again(r: Run) {
    const from = r.visits.at(-2);
    const no = from.decisions.at(-1);
    const why = from.edge != null && runStage(r, from.stage).to[from.edge].when;
    const said = no?.to ? `Sent back to ${stepName(r)} at ${title(no.gate)}` : `Back to ${stepName(r)} from ${stepName(r, from.stage)}${why ? `: ${why.trim()}` : ""}`;
    return [said, ...from.decisions.map((d) => d.answer)].filter(Boolean).join("\n\n");
  }

  // Give the current step to its agent, once the run says so on disk. `anew`: how its person started it again.
  async function send(r: Run, anew = "") {
    const { version } = r;
    const fresh = !r.post;
    try {
      const { id, model, effort, instructions, ...worker } = workerOf(r);
      const mode = modeOf(worker);
      const several = r.thread ? r.definition.stages > 1 : stepWorkers(r.definition).length > 1;
      // A retry after lost delivery still needs the owner's answers.
      const decisions = r.visits.findLast(led)?.decisions || [];
      const approved = decisions.length && `${decisions.at(-1).to ? "Sent back" : "Approved"} · ${decisions.map((d) => [title(d.gate), d.answer].filter(Boolean).join(" — ")).join("\n")}`;
      const about = fresh ? [`Agentbook pipeline · ${r.path} @ ${r.revision}`, several && (r.thread ? `This thread has one of its ${r.definition.stages} steps, ${stepName(r)}. The others have threads of their own.` : `You are its worker ${id}.`), instructions] : [];
      const step = instruction(r);
      const told = [...about, step].filter(Boolean).join("\n\n");
      const note = [...about, evidence(r, NOTE - told.length, fileAt), step].filter(Boolean).join("\n\n");
      const prompt = fresh
        ? [`Run ${r.name}${several ? ` · ${stepName(r)}` : ""}`, r.input, approved].filter(Boolean).join("\n\n")
        : r.thread ? anew || again(r)
        : [anew, approved].filter(Boolean).join("\n") || `Next step · ${stepName(r)}`;
      if (prompt.length > PROMPT || note.length > NOTE) throw Error("The prompt exceeds the Agentbook message limit.");
      let outcome: Reply;
      if (fresh) {
        outcome = await start({ agent: r.agent, root: r.root, lid: r.lid, ...(r.thread ? { started_from: r.thread } : {}), worktree: false, mode, ...(mode === "plan" ? { locked: true } : {}), visibility: "private", prompt, note, model: model || undefined, effort });
      } else {
        sending.add(r.message);
        try {
          outcome = await deliver({ post: r.post, text: prompt, note, queue: true }, {
            mid: r.message, valid: () => db().get(r.id)?.version === version,
          });
        } finally {
          sending.delete(r.message);
        }
      }
      if (outcome?.error) throw Error(outcome.error);
      // The run can be over since, and its agent at work already.
      if (fresh) {
        interruptLate();
        const now = db().get(r.id);
        if (now?.thread && assigned(now)) threads.show(now);
      }
    } catch (e) {
      // A delayed launch response must never undo a step already reported.
      const pending = db().get(r.id);
      if (pending?.status === "running" && pending.version === version) saveFailure(pending, e.message);
    }
  }

  // A run of a definition, with every agent it needs here.
  function ready(a: Start, definition: Pipeline) {
    const r = begin(a, definition, randomUUID());
    for (const { id } of definition.graph.stages) agent(r, id);
    return r;
  }

  // Who does each worker's steps in a newer commit than the one its agents were picked for. A worker that's new there,
  // or has another harness now, is the agent another one of that harness is, or the first here, as the page would offer.
  function staff(definition: Pipeline, picked: Record<string, string>) {
    const agents: Record<string, string> = {};
    let missing = "";
    for (const { id, harness } of stepWorkers(definition)) {
      const a = [picked[id], ...Object.values(picked)].map((x) => state.agents[x]).find((x) => x?.kind === harness)
        || Object.values(state.agents).find((x) => x.kind === harness && !x.gone && !x.hidden);
      if (a && !a.gone && !a.hidden) agents[id] = a.id;
      else missing ||= a ? `${a.name} isn't active on this machine.` : `No active ${runtimeInfo(harness).name} agent on this machine.`;
    }
    return { agents, missing };
  }

  const schedules = createSchedules({
    db, staff, ready, permit, changed,
    newest: async (root) => (await import("./discover.ts")).newest(root),
    async definition(root, path, revision) {
      const repo = await checkout(root, revision);
      return { revision: repo.revision, definition: repo.has(path) ? await repo.definition(path) : undefined };
    },
    async launch(r) {
      prepare(r);
      db().save(r);
      threads.show(r);
      await send(r);
    },
  });

  // Commit an edited workflow, and turn on the schedules that came with the edit. One the edit took out is off for good.
  // The rest go on as they were.
  async function store({ root, workspace, path, digest, agents: picked = {}, ...a }: Start, by: string) {
    const { save } = await import("./save.ts");
    const starting = (def: Pipeline) => {
      const { agents, missing } = staff(def, picked);
      if (missing) throw Error(missing);
      return (id: string) => schedules.on({ ...a, root, workspace, id, path: def.path, revision: def.revision, agent: agents[firstStage(def).worker], agents }, by, def);
    };
    const saved = await save(root, {
      draft: readDraft(a.draft), path, digest, by,
      used: (at) => !!Object.keys(schedules.of(root, at)).length,
      check: (def, on) => on.length && on.map(starting(def)),
    });
    if ("stale" in saved) return saved;
    const { revision, branch, was, definition: def, on } = saved;
    for (const { id } of was?.automations || []) if (!def.automations?.some((x) => x.id === id)) schedules.drop(root, def.path, id);
    if (on.length) on.map(starting(def)).forEach(schedules.keep);
    if (was) schedules.saved(root, was, def);
    return { revision, branch, path: def.path, digest: def.digest };
  }

  const asks = createAsks({
    state, start, deliver, withdraw, stop, threadOf, over, lost,
    words: (post, since) => conversationOf(state, post).findLast((m) => m.from === "agent" && Date.parse(m.at) >= Date.parse(since))?.text.trim() || "",
  });

  // What the page hears of a command: the run, and the thread to show for it.
  const answer = ({ id, thread }: Run) => ({ id, ...(thread ? { thread } : {}) });

  async function command(a: Start, by: string) {
    if (a.action === "save") return store(a, by);
    if (a.action === "stop" && asks.has(a.id)) return asks.end(a.id);
    const turns = a.action === "schedule" || a.action === "unschedule";
    if (a.action === "ask" && /^[a-zA-Z0-9-]{16,80}$/.test(a.id)) return asks.ask(a);
    if (!(turns ? a.id : /^[a-zA-Z0-9-]{16,80}$/.test(a.id)) || !a.workspace || !a.revision || !a.path) throw Error("Invalid run reference.");
    if (turns) return schedules.turn(a, by);
    let r: Run;
    let anew = "";
    if (a.action === "run") {
      if (a.version !== 0) throw Error("A new pipeline starts at version zero.");
      const existing = db().get(a.id);
      if (existing) {
        const first = existing.visits[0].agent || existing.agent;
        const agents = !a.agents || existing.definition.graph.stages.every((s) => !(s.worker in a.agents) || stepAgent(existing, s.id) === a.agents[s.worker]);
        if (existing.workspace === a.workspace && existing.root === a.root && existing.path === a.path && existing.revision === a.revision && first === a.agent && agents && existing.input === (a.input || "").trim()) return answer(existing);
        throw Error("Run ID already in use.");
      }
      r = ready(a, await (await checkout(a.root, a.revision)).definition(a.path));
    } else {
      r = current(a.root, a.workspace, a.id);
      if (a.action === "stop") {
        const warning = await halt(r, () => action(r, a, by));
        return { ...answer(r), ...(warning ? { warning } : {}) };
      }
      if (a.action === "change") {
        change(r, a.to, a.how?.agent, howFrom(a.how));
        db().note(r);
        threads.show(r);
        return answer(r);
      }
      if (a.action === "retry") {
        anew = `${r.status === "stopped" ? "Go on with" : "Retry"} ${stepName(r)}`;
        settled(r);
      }
      action(r, a, by);
    }
    if (r.status !== "running") {
      db().save(r);
      tell(r, outcome(r));
      return answer(r);
    }
    try {
      prepare(r);
    } catch (e) {
      // What its person decided stands, and the step that can't start says why.
      if (!r.thread || !["approve", "back"].includes(a.action)) throw e;
      db().save(r);
      saveFailure(r, e.message);
      return answer(r);
    }
    db().save(r);
    if (r.thread) threads.show(r);
    await send(r, anew);
    return answer(r);
  }

  // What a person picked for a step: an agent that's here, and what that runs on.
  function howFrom(how: Start["how"]): PipelineHow {
    const a = state.agents[how?.agent];
    if (!a || a.gone || a.hidden || !PIPELINE_HARNESSES.includes(a.kind)) throw Error("Pick an active agent.");
    const { model = "", effort, mode } = how;
    if (!isMode(mode) || !capsOf(a.kind).modes.includes(mode)) throw Error(`Pick how much ${a.name} may do.`);
    return { harness: a.kind, model, ...(effort ? { effort } : {}), mode };
  }

  // A stopped run's step can have a turn that's still to come, on a thread that hasn't registered yet: a second one
  // beside that would do the same work.
  function settled(r: Run) {
    const l = state.launches[r.lid];
    if (r.status === "stopped" && !r.post && l && !l.error && Date.now() - Date.parse(r.turnRequested) < STARTS) throw Error(`${stepName(r)} is still starting. Go on again in a moment.`);
    interruptLate();
  }

  // Stop a run, and the turn its step's agent is in. A warning, when that one goes on all the same.
  async function halt(r: Run, act = () => action(r, { ...reference(r), action: "stop" }, "")) {
    const was = r.status;
    act();
    db().save(r, was !== "waiting" && coming(r));
    if (r.post && r.message) withdraw(r.post, r.message);
    tell(r, outcome(r));
    if (was === "running" && r.post && state.sessions[r.post]?.busy) return interrupt(r);
  }

  const reference = (r: Run) => ({ id: r.id, root: r.root, workspace: r.workspace, path: r.path, revision: r.revision, agent: stepAgent(r), version: r.version });

  // What a person did on a run's own thread, as on any: answered what it asks (thread.ts), or stopped it. An answer to
  // what it asked before says nothing now.
  async function answered(post: string, { key, value }: { key?: string | null; value?: string | null }, by: string) {
    const r = db().get(post);
    if (r?.status !== "waiting" || key !== runAsks(r)) return;
    const choice = runChoices(r).find((c) => c.label === value);
    if (choice) await command({ ...reference(r), action: choice.action, ...(choice.edge ? { edge: choice.edge } : {}), ...(choice.to ? { to: choice.to } : {}) }, by);
    // Closed with nothing picked (its thread was archived): it's still to be answered.
    else threads.show(r);
  }
  // A run as it stands, by its thread: with what its step's agent did since the last look.
  function look(post: string) {
    const saved = db().get(post);
    return saved && current(saved.root, saved.workspace, saved.id);
  }
  async function stopped(post: string) {
    const r = look(post);
    if (!["running", "waiting"].includes(r?.status)) return;
    const warning = await halt(r);
    if (warning) throw Error(warning);
  }

  // The run a thread reports on, once it's sure the report is that thread's to make now.
  function claimed(post: string, b: Pick<Step, "run" | "version" | "stage">) {
    const saved = typeof b.run === "string" && db().get(b.run);
    if (!saved || assigned(saved)?.id !== post) throw Error("No matching step for the current thread.");
    const r = current(saved.root, saved.workspace, saved.id);
    const s = requireThread(r);
    if (s.state === "done" || !received(r, s, true)) throw Error("No active turn for the assigned step.");
    expected(r, b);
    return { r, s };
  }

  function step(post: string, b: Step) {
    const { r, s } = claimed(post, b);
    report(r, b);
    idle.delete(r.id);
    // Later stages can share the same turn. Keep its start as the
    // boundary, since the request may have waited through an earlier turn.
    r.turnRequested = s.turn_started;
    delete r.message;
    delete r.released;
    if (r.status !== "running" || r.post === post) {
      db().save(r);
      if (r.thread || r.status !== "running") tell(r, outcome(r));
      return { instruction: instruction(r) };
    }
    // Another thread has the next step. The result stands whether or not its
    // agent can be reached.
    let missing = "";
    try {
      prepare(r);
    } catch (e) {
      missing = e.message;
    }
    db().save(r);
    if (missing) {
      saveFailure(r, missing);
      return { instruction: instruction(r) };
    }
    if (r.thread) threads.show(r);
    void send(r).catch(() => {});
    return { instruction: r.thread ? `Recorded. The next step, ${stepName(r)}, has a thread of its own. End your turn.` : `Recorded. Another agent has the next step, ${stepName(r)}. End your turn. Give the user your result.` };
  }

  function reconcile(restarting = false) {
    interruptLate();
    asks.sweep();
    for (const { root, workspace, id, running } of db().active()) if (running) current(root, workspace, id, restarting);
    if (restarting) {
      // This machine can stop between a run's change and the word of it on its thread.
      for (const r of db().threads()) if (threads.behind(r)) threads.show(db().get(r.id));
      schedules.recover();
    }
  }

  const { tick, forget, failing } = schedules;
  return { read, command, step, claimed, answered, stopped, look, edit: asks.edit, reconcile, tick, forget, failing };
}
