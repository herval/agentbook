// "Ask for a change", in a workflow's editor: an agent on this machine gets the workflow as it stands there, in a private
// thread in Plan mode, and hands back what's different with ab_pipeline_edit. Nothing here touches the repository. The
// page puts what came back on the map, where its person takes it back or saves it. Kept in memory: an ask is only of use
// to the page that waits for it.
import { randomUUID } from "node:crypto";
import { STEP_MAX, fault, nextId, readDraft } from "../../shared/pipeline-draft.ts";
import type { Draft, DraftGate, DraftSchedule, DraftStep, PipelineAsk } from "../../shared/pipeline-draft.ts";
import { ASKED, harnessName } from "../../shared/pipelines.ts";
import type { PipelineRecord as Run } from "../../shared/pipelines.ts";
import { capsOf } from "../../shared/runtimes.ts";
import type { State } from "../../shared/types.ts";
import type { Start } from "./engine.ts";

// What's waited for from a thread: a run's current step, or a change to a workflow.
export type Work = Pick<Run, "id" | "agent" | "lid" | "post" | "message" | "released" | "turnRequested" | "version">;
type Session = State["sessions"][string];
type Reply = { error?: string };
type Ask = Work & {
  root: string; at: number;
  // The workflow it's about, and what came back: another one, or only words.
  draft: Draft; next?: Draft; said?: string; error?: string;
  // Its person stopped it, and whether its turn was then.
  stopped?: boolean; halted?: boolean;
};

const WAIT = 10 * 60e3;
// How long a page that went to sleep still finds its answer.
const KEEP = 3600e3;
// A note and its prompt are one argument of the agent's command (runner.ts).
const NOTE = 24000;
const MORE = /… \[\d+ more characters\]$/;

/* ---------- what the agent gets ---------- */

// The workflow without what's only the editor's, and without what's empty. Long texts are cut where all of it wouldn't
// fit: what stays as it is needn't come back.
export function shown(d: Draft, room: number) {
  for (let most = STEP_MAX; most > 40; most = Math.floor(most / 2)) {
    const cut = (text: string) => (text.length > most ? `${text.slice(0, most)}… [${text.length - most} more characters]` : text);
    const text = JSON.stringify({
      name: d.name, start: d.start,
      steps: d.steps.map(({ worker, agent, gates, ...s }) => ({
        ...s, prompt: cut(s.prompt), inputs: cut(s.inputs), outputs: cut(s.outputs),
        gates: gates.map((g) => ({ ...g, prompt: cut(g.prompt), outputs: cut(g.outputs) })),
        to: s.to.map((e) => (s.to.length > 1 ? e : { stage: e.stage })),
      })),
      schedules: d.schedules.map(({ on, ...s }) => ({ ...s, input: cut(s.input) })),
    }, (_, v) => (v === "" || (Array.isArray(v) && !v.length) ? undefined : v), 1);
    if (text.length <= room) return text;
  }
  throw Error("The pipeline is too long to ask about.");
}

// The person's clock, as the crons need it.
function clock(zone = "") {
  try {
    const parts = new Intl.DateTimeFormat("en", { timeZone: zone || undefined, timeZoneName: "longOffset" }).formatToParts();
    return `${zone || Intl.DateTimeFormat().resolvedOptions().timeZone}, ${parts.find((p) => p.type === "timeZoneName").value} now`;
  } catch {
    return clock();
  }
}

const CALL = (id: string) => `Hand over what's different with ab_pipeline_edit, once: { "ask": "${id}", "workflow": { … } }. Leave out what stays as it is. "steps", "gates" and "schedules" are whole lists in order: one that stays needs only its id and what changes in it, and one you leave out is removed.`;

// `kind`: the agent's own harness, `here`: the ones a step can have. `again`: its thread has had a request before.
export function brief(id: string, d: Draft, { kind, here, zone, again = false }: { kind: string; here: string[]; zone?: string; again?: boolean }) {
  const told = again ? [
    "Another change to the same workflow. The person may have changed it since: this is how it stands now.",
    CALL(id),
  ] : [
    "Agentbook pipeline editor. The person is changing a workflow in its editor and asks you for a change to it. You change the workflow below, never a file: they see what you hand over there, and nothing is saved until they save it. Do not edit files, publish, request permissions or change mode.",
    kind === "claude-code" && "Stay in Plan mode to the end: there is no plan to write or get approved, and Plan mode turns away agentbook's other tools (ab_post, ab_verdict), so leave those out.",
    [
      "A workflow:",
      "- A step is one agent's work in this checkout: what `prompt` tells it, with `inputs` (what it gets from the steps before) and `outputs` (what it hands on). Steps run one at a time.",
      "- `mode` is how much a step's agent may do. In \"plan\" it reads files, looks things up and reports, but changes nothing. In \"ask\" it can change files and run commands, and asks the person before each. In \"auto\" it asks only when something is risky. In \"full\" it never asks. Give a new step \"plan\", or \"auto\" where the work the person asked for changes files or runs commands. Set \"full\" only where they ask for full access in so many words.",
      `- \`harness\` is the agent: ${here.map((h) => `"${h}"`).join(" or ")}. \`model\` and \`effort\` (how hard the model thinks, one word like "low" or "high") are left out for that agent's usual ones.`,
      "- `to` says which step is next, by its id, or \"end\". With several, each has a `when`, and the step's agent takes the first that holds. A loop back is fine.",
      "- `gates` are approvals: after the step, the person answers `prompt` before the workflow goes on. `outputs` says what decides it. Add one only where they ask for one.",
      `- \`schedules\` start it by themselves: \`crons\` have five fields, in UTC, and \`input\` is what such a run gets. The person's clock is ${clock(zone)}, so convert the time they say.`,
    ].join("\n"),
    `${CALL(id)} Give a new one an id of its own. Names are a few plain words ("Check the tests"). Instructions say what to do and what to report, as briefly as the ones there.`,
    "Do what they ask and nothing else. Look into the checkout only where the change needs it. If you can't tell what they want, or a workflow can't do it, don't call the tool: say so in one or two sentences, and they answer you here. After the tool, end your turn with one short sentence.",
  ];
  if (d.steps.some((s) => s.script)) told.push(
    "A Code step runs a JavaScript module with no model. To change it send its existing id and script: {code, reach:{commands:[],tools:[]}}. Export default async function (ctx) { return {summary, output} }. ctx.input and ctx.memo are data. ctx.sh(command,args) returns {stdout,stderr,code}, ctx.tool(server,tool,args) returns {text,data}. List only needed command names and server/tool names. Never run the module or change dashboard grants. For a single Code step only return the changed script on that step.",
  );
  const note = told.filter(Boolean).join("\n\n");
  const now = shown(d, NOTE - note.length - 200);
  return [note, `The workflow now:\n${now}`, /… \[\d+ more characters\]"/.test(now) && "Texts that end in “… [N more characters]” are cut here. Leave them out, unless you write the whole text anew."].filter(Boolean).join("\n\n");
}

/* ---------- what comes back ---------- */

const FIELDS = { workflow: ["name", "start", "steps", "schedules"], step: ["id", "name", "harness", "model", "effort", "mode", "prompt", "inputs", "outputs", "gates", "to", "script"], script: ["code", "reach", "timeout"], gate: ["id", "name", "prompt", "outputs"], schedule: ["id", "crons", "input"] };
function fields(x: unknown, what: string, kind: keyof typeof FIELDS) {
  if (!x || typeof x !== "object" || Array.isArray(x)) throw Error(`${what} isn't an object.`);
  const odd = Object.keys(x).filter((k) => !FIELDS[kind].includes(k));
  if (odd.length) throw Error(`${what} has no ${odd.join(", ")}. A ${kind} has ${FIELDS[kind].join(", ")}.`);
  return x as Record<string, unknown>;
}
function rows(x: unknown, what: string): unknown[] {
  if (!Array.isArray(x)) throw Error(`${what} isn't a list.`);
  return x;
}
// A text that came back as it was cut is still the whole one.
function whole<T extends object>(old: T, given: Record<string, unknown>) {
  const out: Record<string, unknown> = { ...old, ...given };
  for (const [k, v] of Object.entries(given)) if (typeof v === "string" && MORE.test(v) && String(old[k] ?? "").startsWith(v.replace(MORE, ""))) out[k] = old[k];
  return out;
}

// The workflow with what the agent handed over. Everything left out is as it was.
export function handed(was: Draft, given: unknown): Draft {
  const x = fields(typeof given === "string" ? JSON.parse(given) : given, "workflow", "workflow");
  const gateIds = was.steps.flatMap((s) => s.gates.map((g) => g.id));
  const kept = new Set<string>();
  let near = was.steps[0];
  const steps: Record<string, unknown>[] = !("steps" in x) ? was.steps : rows(x.steps, "steps").map((row, i): Record<string, unknown> => {
    const s = fields(row, `steps[${i}]`, "step");
    const old = was.steps.find((o) => o.id === s.id);
    if ("script" in s) {
      if (!old?.script) throw Error("Choose an existing Code step.");
      const update = fields(s.script, "script", "script");
      s.script = { ...old.script, ...update };
    }
    near = old || near;
    const base: DraftStep = old || { id: "", name: "", worker: near.worker, harness: near.harness, agent: near.agent, model: near.model, effort: near.effort, mode: "plan", prompt: "", inputs: "", outputs: "", gates: [], to: [] };
    const gates = !("gates" in s) ? base.gates : rows(s.gates, `${s.id}.gates`).map((g, n) => {
      const gate = fields(g, `${s.id}.gates[${n}]`, "gate");
      const one = was.steps.flatMap((o) => o.gates).find((o) => o.id === gate.id && !kept.has(o.id));
      const id = one?.id || nextId("gate", ...gateIds);
      gateIds.push(id);
      kept.add(id);
      return { ...whole<Partial<DraftGate>>(one || {}, gate), id };
    });
    const to = !("to" in s) ? base.to : (Array.isArray(s.to) ? s.to : [s.to]).map((e) => (typeof e === "string" ? { stage: e } : e));
    // Another agent has models of its own, and another model effort levels of its own.
    const moved = !!s.harness && s.harness !== base.harness;
    const model = s.model ?? (moved ? "" : base.model);
    const effort = s.effort ?? (model === base.model && !moved ? base.effort : "");
    return { ...whole(base, s), agent: moved ? undefined : base.agent, model, effort, gates, to: to.length === 1 ? [{ ...to[0], when: "" }] : to };
  });
  const schedules = !("schedules" in x) ? was.schedules : rows(x.schedules, "schedules").map((row, i) => {
    const s = fields(row, `schedules[${i}]`, "schedule");
    return whole<Partial<DraftSchedule>>(was.schedules.find((o) => o.id === s.id) || {}, s);
  });
  const start = x.start ?? (steps.some((s) => s.id === was.start) ? was.start : steps[0]?.id);
  return readDraft({ ...was, ...x, start, steps, schedules });
}

/* ---------- asking ---------- */

type Services = {
  state: State;
  start: (args: Record<string, unknown>) => Promise<Reply>;
  deliver: (args: Record<string, unknown>, pending: { mid: string; valid: () => boolean }) => Promise<Reply>;
  withdraw: (post: string, mid: string) => void;
  stop: (post: string) => Promise<Reply>;
  // From the runner, which watches a step's thread the same way: the thread a piece of work has, whether its turn is over
  // with no other to come, and why nothing can come from it any more.
  threadOf: (w: Work) => Session | null;
  over: (w: Work, s: Session) => boolean;
  lost: (w: Work, s: Session | null) => string;
  // What the thread's agent last said, since then.
  words: (post: string, since: string) => string;
  // The agents a step can have on this machine, as a pipeline's file calls them.
  here: () => string[];
};

export function createAsks({ state, start, deliver, withdraw, stop, threadOf, over, lost, words, here }: Services) {
  const asks = new Map<string, Ask>();
  const has = (id: string) => asks.has(id);

  async function ask({ id, root, agent, input = "", draft: sent, after, zone }: Start) {
    if (asks.has(id)) return { id };
    const said = input.trim();
    const a = state.agents[agent];
    if (!said) throw Error("Say what to change.");
    if (!a || a.gone || a.hidden || !ASKED.includes(a.kind)) throw Error(`Choose an active ${ASKED.map(harnessName).join(" or ")} agent.`);
    const draft = readDraft(sent);
    const last = after ? asks.get(after) : undefined;
    const s = last?.root === root && last.agent === agent ? threadOf(last) : null;
    // Its thread goes on with what it knows already, as long as it's there and still in Plan mode. A new one is a start
    // of its own, which the page asks for.
    const goes = s && !s.off && !s.archived && s.mode === "plan" && (!s.mode_pick || s.mode_pick === "plan") && !(s.state === "done" && capsOf(a.kind).resumes);
    if (after && !goes) return { gone: true };
    const note = brief(id, draft, { kind: a.kind, here: here(), zone, again: !!goes });
    const one: Ask = { id, root, agent, draft, at: Date.now(), version: 1, turnRequested: new Date().toISOString(), ...(goes ? { lid: last.lid, post: s.id, message: randomUUID() } : { lid: randomUUID() }) };
    asks.set(id, one);
    const outcome = await (goes
      ? deliver({ post: s.id, text: said, note, queue: true }, { mid: one.message, valid: () => !one.stopped })
      : start({ agent, root, lid: one.lid, worktree: false, mode: "plan", effort: "low", locked: true, visibility: "private", prompt: `Edit ${draft.name || "a new pipeline"}\n\n${said}`, note })).catch((e): Reply => ({ error: e.message }));
    if (outcome?.error) {
      asks.delete(id);
      throw Error(outcome.error);
    }
    return { id };
  }

  function settle(a: Ask) {
    if (a.next || a.error || a.said != null) return;
    const s = threadOf(a);
    a.error = lost(a, s) || (s && over(a, s) && s.failed?.error) || undefined;
    if (a.error) return;
    if (s && over(a, s)) a.said = words(s.id, a.turnRequested);
    else if (Date.now() - a.at > WAIT) {
      a.error = `No answer within ${WAIT / 60e3} minutes.`;
      halt(a);
    }
  }

  function read(root: string, id: string): PipelineAsk {
    const a = asks.get(id);
    if (!a || a.root !== root) return { status: "lost" };
    settle(a);
    return { status: a.error ? "failed" : a.next || a.said != null ? "done" : "working", post: a.post, draft: a.next, said: a.said, error: a.error };
  }

  // From its thread, by the tool.
  function edit(post: string, b: { ask?: unknown; workflow?: unknown }) {
    const a = asks.get(String(b.ask));
    if (!a || threadOf(a)?.id !== post) throw Error("No matching request for the current thread. End your turn.");
    if (a.stopped || a.error || a.next || a.said != null) throw Error("The editor no longer waits for that request. The person asks for the next change there. End your turn.");
    const next = handed(a.draft, b.workflow);
    const missing = next.steps.find((s) => !here().includes(s.harness) && a.draft.steps.find((o) => o.id === s.id)?.harness !== s.harness);
    if (missing) throw Error(`No ${missing.harness} agent is active on this machine.`);
    // What was missing before is its person's to fill in, and what the agent left missing is the agent's.
    const wrong = fault(next, { soon: !!fault(a.draft) });
    if (wrong) throw Error(`${wrong.text} Fix that and hand it over again.`);
    if (JSON.stringify(next) === JSON.stringify(a.draft)) throw Error("Nothing in it is different.");
    a.next = next;
    return { instruction: "It's on the person's map, not saved. End your turn with one short sentence on what changed." };
  }

  function halt(a: Ask) {
    a.stopped = true;
    if (a.post && a.message) withdraw(a.post, a.message);
    interrupt(a);
  }
  // Its turn may only be about to start.
  function interrupt(a: Ask) {
    const s = threadOf(a);
    if (a.halted || !s?.busy || Date.parse(s.turn_started) < Date.parse(a.turnRequested)) return;
    a.halted = true;
    void stop(s.id).catch(() => {});
  }
  function end(id: string) {
    halt(asks.get(id));
    return { id };
  }

  function sweep() {
    for (const [id, a] of asks) {
      if (a.stopped) interrupt(a);
      if (Date.now() - a.at > KEEP) asks.delete(id);
    }
  }

  return { has, ask, read, edit, end, sweep };
}
