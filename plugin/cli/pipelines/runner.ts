import { randomUUID } from "node:crypto";
import type { State } from "../../shared/types.ts";
import type { Pipeline, PipelineFile, PipelineHow, PipelineRecord as Run, PipelineRun } from "../../shared/pipelines.ts";
import { readDraft } from "../../shared/pipeline-draft.ts";
import type { Draft } from "../../shared/pipeline-draft.ts";
import { PIPELINE_FILES, PIPELINE_KINDS, harnessName, lastVisit, modeOf, pendingGate, rowOf, runAsks, runChoices, runPost, runStage, stepAgent, stepName, stepWorkers, title, workerOf } from "../../shared/pipelines.ts";
import { unaccepted } from "../../shared/full-access.ts";
import { MODE_NAMES, capsOf, isMode } from "../../shared/runtimes.ts";
import type { Mode } from "../../shared/runtimes.ts";
import { PipelineHistory } from "../../shared/storage/pipelines.ts";
import { PASSING_ERRORS, conversationOf, warm } from "../../shared/store.ts";
import type { Storage } from "../../shared/storage.ts";
import { plural } from "../../shared/text.ts";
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
  // What a pipeline's file calls an agent (harnessOf), or "" for one this machine no longer has. And the modes its threads
  // can start in: none for one that has no say in that.
  harness: (agent: string) => string;
  modes: (agent: string) => readonly Mode[];
  // Accept Claude Code's warning about Full access for one of its agents (full-access.ts).
  accept: (agent: string) => void;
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

export function createPipelines({ state, storage, start, deliver, withdraw, stop, going, harness, modes, accept, threads, fileAt, notice, permit, changed }: Services) {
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

  // Who's at work, for what a person reads on why nothing came of that.
  const whose = (w: Work) => state.agents[w.agent]?.name || "The agent";
  function away(w: Work, s: State["sessions"][string] | null) {
    if (!s) return `${whose(w)}'s thread is gone.`;
    if (s.archived) return `${whose(w)}'s thread was archived.`;
    return s.off ? `${whose(w)}'s thread was taken off agentbook.` : "";
  }

  // Why nothing more can come from its thread, if so.
  function lost(w: Work, s: State["sessions"][string] | null) {
    const since = Date.parse(w.turnRequested);
    const l = state.launches[w.lid];
    // A thread can be there though its start failed. What it was asked since is another matter.
    if (l?.error && l.at >= w.turnRequested) return l.error;
    if (!s && !w.post) return Date.now() - since > STARTS ? `${whose(w)} didn't start within ${STARTS / 60e3} minutes.` : "";
    const gone = away(w, s);
    if (gone) return gone;
    if (s.state === "done" && (!s.ended || Date.parse(s.ended) >= since)) return `${whose(w)}'s thread ended without a result.`;
    if (!delivery(w)?.failed) return "";
    const why = conversationOf(state, w.post).findLast((m) => m.id === w.message)?.failed?.error;
    return why ? why[0].toUpperCase() + why.slice(1) : `${whose(w)} didn't get the message.`;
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
    // Its step's thread is there since the last look, or this machine stopped before saying so.
    if (r.thread && (r.status === "running" || (r.status !== "waiting" && state.sessions[r.thread]))) threads.show(r);
    if (r.status !== "running") return r;
    keepReceipt(r);
    const message = delivery(r);
    const why = lost(r, s);
    if (why) saveFailure(r, why);
    else if (restarting && message && !message.delivered && !message.held)
      saveFailure(r, `agentbook restarted while sending ${whose(r)} the step. Check the step's thread before you retry.`);
    else if (s && over(r, s))
      saveFailure(r, s.failed?.text || s.failed?.error || `${whose(r)} stopped without a result.`);
    else if (Date.now() - Date.parse(lastVisit(r).started) >= hours(r) * HOUR) {
      const active = s?.busy && (received(r, s) || (r.message && !message && expiredReceipt(r, s)));
      saveFailure(r, `No result within ${plural(hours(r), "hour")}.`);
      if (active) void interrupt(r);
    } else if (r.message && !r.released && !message && !sending.has(r.message)) saveFailure(r, `${whose(r)} never got the step.`);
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
      const catalog = { ...await repo.catalog((p) => listed(p, root)), branch, repository };
      for (const p of catalog.pipelines) {
        const crons = Object.values(schedules.of(root, p.path)).flatMap((s) => s.crons);
        if (crons.length) p.crons = crons;
        const newest = db().last(root, workspace, p.path);
        if (!newest) continue;
        const { id, thread, status, updated } = newest.status === "running" ? current(root, workspace, newest.id) : newest;
        p.last = { id, ...(thread ? { thread } : {}), status, updated };
      }
      return catalog;
    }
    const on = schedules.of(root, path);
    // One the newest commit hasn't got still shows what's on for it, to turn off.
    if (!repo.has(path) && Object.keys(on).length) return { revision: repo.revision, schedules: on };
    const definition = await repo.definition(path);
    return { definition, schedules: on, branch, ...(definition.graph ? { ...staff(definition, root), picks: picked(definition, root) } : {}) };
  }

  // Only a machine that has pipelines loads the YAML and schema libraries.
  async function checkout(root: string, revision?: string) {
    return (await import("./discover.ts")).checkout(root, revision);
  }

  const active = (a?: State["agents"][string]) => !!a && !a.gone && !a.hidden && PIPELINE_KINDS.includes(a.kind) && !!harness(a.id);
  // One that has no modes asks where it asks, and nothing keeps it from changing files.
  const offers = (id: string): readonly Mode[] => (modes(id).length ? modes(id) : ["ask"]);
  function agent(r: Run, stage = r.stage) {
    const a = state.agents[stepAgent(r, stage)];
    if (!active(a)) throw Error(a ? `${a.name} isn't active on this machine.` : "Choose an active agent on this machine.");
    const w = workerOf(r, stage);
    if (harness(a.id) !== w.harness) throw Error(`${stepName(r, stage)} is for ${harnessName(w.harness)}, not ${a.name}.`);
    if (!offers(a.id).includes(modeOf(w))) throw Error(`${a.name} has no ${MODE_NAMES[modeOf(w)]} mode for ${stepName(r, stage)}.`);
  }

  // A step in Plan mode stays there. One that can change files is in the mode its owner has the thread in: they can take
  // Auto back, or give Full access, as on any thread. On a step's own thread they pick the model too.
  function requireThread(r: Run) {
    const s = assigned(r);
    const reads = modeOf(workerOf(r)) === "plan";
    const strayed = reads && (s?.mode !== "plan" || (s.mode_pick && s.mode_pick !== "plan"));
    const why = away(r, s) || (strayed ? `${whose(r)}'s thread left Plan mode.` : !r.thread && s.model_pick ? `${whose(r)}'s thread has another model now.` : "");
    if (why) throw Error(why);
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
      // And what they wrote since, each time they had the step tried again.
      const since = r.visits.slice(r.visits.findLastIndex(led) + 1).flatMap((v) => v.said || []);
      const approved = decisions.length && `${decisions.at(-1).to ? "Sent back" : "Approved"} · ${decisions.map((d) => [title(d.gate), d.answer].filter(Boolean).join(" — ")).join("\n")}`;
      // Its input stands bare in the thread, for people. A short one passes for a stray word to the agent.
      const typed = r.input && `Above, after the first line, is the run's input, as the person typed it${approved || since.length ? ", and then what they answered since" : ""}.`;
      const about = fresh ? [typed, `Agentbook pipeline · ${r.path} @ ${r.revision}`, several && (r.thread ? `This thread has one of its ${r.definition.stages} steps, ${stepName(r)}. The others have threads of their own.` : `You are its worker ${id}.`), instructions] : [];
      const step = instruction(r);
      const told = [...about, step].filter(Boolean).join("\n\n");
      const note = [...about, evidence(r, NOTE - told.length, fileAt), step].filter(Boolean).join("\n\n");
      const prompt = fresh
        ? [`Run ${r.name}${several ? ` · ${stepName(r)}` : ""}`, r.input, approved, ...since.map((x) => `Retry · ${x}`)].filter(Boolean).join("\n\n")
        : r.thread ? [anew || again(r), lastVisit(r).said].filter(Boolean).join("\n\n")
        : [anew, approved].filter(Boolean).join("\n") || `Next step · ${stepName(r)}`;
      if (prompt.length > PROMPT) throw Error("Your text is too long to send.");
      if (note.length > NOTE) throw Error(`The instructions of ${stepName(r)} are too long to send.`);
      let outcome: Reply;
      if (fresh) {
        outcome = await start({ agent: r.agent, root: r.root, lid: r.lid, ...(r.thread ? { started_from: r.thread } : {}), worktree: false, mode, locked: true, visibility: "private", prompt, note, model: model || undefined, effort });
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

  // What a file calls an agent, also one that was removed after it had a step.
  const kindOf = (id?: string) => (id && (harness(id) || db().agent(id)?.harness)) || "";
  function know(id: string) {
    const kind = harness(id);
    if (!kind) return;
    const { name } = state.agents[id];
    const was = db().agent(id);
    if (was?.harness !== kind || was.name !== name) db().know(id, kind, name);
  }
  // The agents their person picked for a definition's steps, while the file still says one like that.
  function picked({ path, graph, team }: Pipeline, root: string) {
    return Object.fromEntries(Object.entries(db().picks(root, path)).filter(([id, a]) => {
      const { worker } = graph.stages.find((s) => s.id === id) || {};
      return kindOf(a) === team.find((w) => w.id === worker)?.harness;
    }));
  }
  // Who does each step: the agent its person picked for that in the editor, else the first here that's like it. `before`:
  // whom a schedule has, by the step (or its worker, on one from before picks were kept), who goes on with that. One that
  // isn't active any more is said, not passed over: another of its kind can be another account.
  function staff(definition: Pipeline, root: string, before: Record<string, string> = {}) {
    const agents: Record<string, string> = {};
    const picks = picked(definition, root);
    let missing = "";
    for (const { id, worker } of definition.graph.stages) {
      const kind = definition.team.find((w) => w.id === worker)?.harness;
      const was = [before[id], before[worker], picks[id], ...Object.values(before)].find((x) => kindOf(x) === kind);
      const a = was ? state.agents[was] : Object.values(state.agents).find((x) => active(x) && harness(x.id) === kind);
      if (active(a)) {
        agents[id] = a.id;
        know(a.id);
      } else missing ||= was ? `${a?.name || db().agent(was).name} isn't active on this machine.` : `No active ${harnessName(kind || "")} agent on this machine.`;
    }
    return { agents, missing };
  }
  // What the list says of one that can run here.
  function listed(p: Pipeline, root: string) {
    if (p.problems.length || p.needs.length || !stepWorkers(p).length) return {};
    const { agents, missing } = staff(p, root);
    return { ...rowOf(p, agents), ...(missing ? { missing } : {}) };
  }
  // The agents picked in a draft, kept for its steps while the file says one like that. A step that names none keeps the one
  // it had: an older page, and an agent asked for a change, don't know of them.
  function pick(root: string, path: string, { steps }: Draft) {
    const had = db().picks(root, path);
    db().pick(root, path, Object.fromEntries(steps.flatMap((s) => {
      const one = [s.agent, had[s.id]].find((x) => kindOf(x) === s.harness);
      if (!one) return [];
      know(one);
      return [[s.id, one]];
    })));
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
  async function store({ root, workspace, path, digest, ...a }: Start, by: string) {
    const { save } = await import("./save.ts");
    const draft = readDraft(a.draft);
    const starting = (def: Pipeline) => (id: string) => schedules.on({ ...a, root, workspace, id, path: def.path, revision: def.revision }, by, def);
    const saved = await save(root, {
      draft, path, digest, by,
      used: (at) => !!Object.keys(schedules.of(root, at)).length,
      check(def, on) {
        // By the agents it's saved with. Where it doesn't get that far, those it had stay.
        const had = db().picks(root, def.path);
        pick(root, def.path, draft);
        try {
          on.forEach(starting(def));
        } finally {
          db().pick(root, def.path, had);
        }
      },
    });
    if ("stale" in saved) return saved;
    const { revision, branch, was, definition: def, on } = saved;
    pick(root, def.path, draft);
    for (const { id } of was?.automations || []) if (!def.automations?.some((x) => x.id === id)) schedules.drop(root, def.path, id);
    if (on.length) on.map(starting(def)).forEach(schedules.keep);
    if (was) schedules.saved(root, was, def, db().picks(root, def.path));
    return { revision, branch, path: def.path, digest: def.digest };
  }

  const asks = createAsks({
    state, start, deliver, withdraw, stop, threadOf, over, lost,
    here: () => [...new Set(Object.values(state.agents).filter(active).map((a) => harness(a.id)))],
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
        const agents = existing.definition.graph.stages.every((s) => {
          const picked = a.picks ? a.picks[s.id] : a.agents?.[s.worker];
          return !picked || stepAgent(existing, s.id) === picked;
        });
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
      if (a.accept && !unaccepted(r.error)) throw Error(`Full access isn't what stopped ${stepName(r)}.`);
      action(r, a, by);
      if (a.accept) accept(stepAgent(r));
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
    if (!active(a)) throw Error("Pick an active agent.");
    const { model = "", effort, mode } = how;
    if (!isMode(mode) || !offers(a.id).includes(mode)) throw Error(`Pick how much ${a.name} may do.`);
    return { harness: harness(a.id), model, ...(effort ? { effort } : {}), mode };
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
    // Closed with nothing picked: it's still to be answered.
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

  // What a step hands over: the files its report names, and those its agent sent on its own thread since its last result
  // (ab_file, as agents hand over a file anywhere else). The run's person and its next steps look at the result, not there.
  // Of a file sent twice, the newest.
  function handed(r: Run, post: string, named: PipelineFile[]): PipelineFile[] {
    const reported = r.visits.findLastIndex((v) => v.post === post && v.result);
    const since = r.visits.slice(reported + 1).find((v) => v.post === post)?.started || "";
    const ids = new Set([...named, ...r.visits.flatMap((v) => v.files || [])].map((f) => f.id));
    const names = new Set(named.map((f) => f.name));
    warm(state, post);
    const sent = state.files.filter((f) => f.post === post && f.from === "agent" && !f.embedded && !f.pending && f.at > since && !ids.has(f.id));
    const more = sent.filter((f) => !names.has(f.name) && names.add(f.name)).slice(0, PIPELINE_FILES - named.length);
    return [...named, ...more.reverse().map(({ id, name }) => ({ id, name }))];
  }

  function step(post: string, b: Step) {
    const { r, s } = claimed(post, b);
    report(r, { ...b, files: handed(r, post, b.files || []) });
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
