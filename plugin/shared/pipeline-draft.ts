// A workflow as its editor has it: what a person, or the agent they ask, changes on the page, and what that makes of the
// pipeline as it's kept (saved-pipelines.ts). Plain data. A step names the agent it needs, not a worker: which worker that
// makes it is worked out here.
import { PIPELINE_LIMIT, harnessModes, howOf, modeOf, nearMode, nextStart, takesHarness, title } from "./pipelines.ts";
import type { Pipeline, PipelineAutomation, PipelineGate, PipelineStage, PipelineWorker } from "./pipelines.ts";
import { isMode } from "./runtimes.ts";
import { reachFrom, TIMEOUT_MAX_MS } from "./routines.ts";
import type { FlowFields } from "./pipelines.ts";
import type { Mode } from "./runtimes.ts";

export type DraftEdge = { stage: string; when: string };
// `id`: its own while it's edited, as its name is what the pipeline knows it by.
export type DraftGate = { id: string; name: string; prompt: string; outputs: string };
export type DraftStep = FlowFields & {
  id: string;
  name: string;
  // The worker it had, or that of the step it was added beside, whose instructions its agent gets. "" in a new workflow.
  worker: string;
  harness: string;
  // Which agent of that harness, by its id on the machine the editor is on. None: the first there is.
  agent?: string;
  // "" for the agent's own default, as `effort`'s.
  model: string;
  effort: string;
  mode: Mode;
  prompt: string;
  inputs: string;
  outputs: string;
  gates: DraftGate[];
  to: DraftEdge[];
};
// `crons`: in UTC. `on`: turned on as it's saved, which only one that wasn't there before is.
export type DraftSchedule = { id: string; crons: string[]; input: string; on?: true };
export type Draft = {
  name: string;
  start: string;
  steps: DraftStep[];
  schedules: DraftSchedule[];
  // What each agent of a new workflow is told besides its steps.
  instructions?: string;
};

// A change to one that an agent was asked for, as its page reads it. `draft`: the workflow it handed back. `said`: its
// words, where it handed back none. "lost": the machine knows of no such request, as it restarted since.
export type PipelineAsk = { status: "working" | "done" | "failed" | "lost"; post?: string; draft?: Draft; said?: string; error?: string };

export const DRAFT_BYTES = 256 * 1024;
// A definition, as big as one gets on its way to a machine (protocol.ts), in UTF-8.
export const PIPELINE_BYTES = 512 * 1024;
// What an approval says where nothing was typed.
export const GATE_ASKS = "Ready to go on?";
export const GATE_TAKES = "Approve, or say what to change.";
const INPUT_MAX = 6000;
// What fits beside a run's other instructions: a step, and what its worker is told.
export const STEP_MAX = 7500;

// The schedules the editor can change: one that asks for more than starting this workflow stays as it was imported.
export const editable = (a: PipelineAutomation) => !a.needs.length;

// `picks`: which agent has a step, by the step's id, where its person picked one.
export function draftOf(p: Pipeline, picks: Record<string, string> = {}): Draft {
  return {
    name: p.name,
    start: p.graph.start[0].stage,
    steps: p.graph.stages.map((s) => {
      const worker = p.team.find((w) => w.id === s.worker);
      const { harness, model, effort = "", mode } = howOf(worker);
      return {
        id: s.id, name: s.name, worker: worker.id, harness, ...(picks[s.id] ? { agent: picks[s.id] } : {}), model, effort, mode,
        prompt: s.prompt || "", inputs: s.inputs || "", outputs: s.outputs || "",
        ...flowFields(s),
        gates: s.approval ? [] : s.gates.map((g) => ({ id: `${s.id}/${g.name}`, name: g.name, prompt: g.prompt, outputs: g.outputs })),
        to: s.to.map((e) => ({ stage: e.stage, when: e.when || "" })),
      };
    }),
    schedules: (p.automations || []).filter(editable).map((a) => ({ id: a.id, crons: a.crons, input: a.input })),
  };
}

// The next id nothing has yet: "step-4". Never one that was taken out, which would pass for the old one.
export function nextId(kind: string, ...taken: string[]) {
  const used = taken.map((id) => Number(new RegExp(`^${kind}-(\\d{1,6})$`).exec(id)?.[1] || 0));
  return `${kind}-${Math.max(0, ...used) + 1}`;
}

// The steps a run can get to from its start.
type Arrows = { id: string; to: { stage: string }[] }[];
export function reached({ start, steps }: { start: string; steps: Arrows }) {
  const seen = new Set([start]);
  for (const id of seen) for (const e of steps.find((s) => s.id === id)?.to || []) seen.add(e.stage);
  return seen;
}

// What keeps it from being saved, in the page's words, and where that is. `soon`: only what stays wrong until the arrows
// change, said while they're being changed. The rest waits for Save: a new step has no instructions yet. `told`: what a
// worker is told besides its steps.
export type Fault = { text: string; step?: string; gate?: string; field?: string };
export function fault(d: Draft, { soon = false, told = () => d.instructions || "" }: { soon?: boolean; told?: (worker: string) => string } = {}): Fault | null {
  const seen = reached(d);
  const far = d.steps.find((s) => !seen.has(s.id));
  if (far) return { step: far.id, text: `Nothing leads to ${far.name || "the step with no name"}.` };
  if (!seen.has("end")) return { step: d.steps.at(-1).id, text: "No step leads to End." };
  if (soon) return null;
  if (!d.name.trim()) return { field: "name", text: "The pipeline has no name." };
  if (d.steps.length > PIPELINE_LIMIT) return { text: `${d.steps.length} steps. A run takes ${PIPELINE_LIMIT}.` };
  for (const [i, s] of d.steps.entries()) {
    const at = (field: string, text: string, gate?: string): Fault => ({ step: s.id, field, gate, text });
    if (!s.name.trim()) return at("name", `Step ${i + 1} has no name.`);
    if (s.script ? !s.script.code.trim() : !s.prompt.trim()) return at("prompt", `${s.name} has no ${s.script ? "code" : "instructions"}.`);
    if (s.to.length > 1 && s.to.some((e) => !e.when.trim())) return at("when", `${s.name} has a route with no condition.`);
    const names = new Set<string>();
    for (const g of s.gates) {
      const said = g.name.trim();
      if (!said) return at("name", `${s.name} has an approval with no name.`, g.id);
      if (/^\d+$/.test(said)) return at("name", `The approval ${said} needs a letter in the name.`, g.id);
      if (names.has(said)) return at("name", `${s.name} has two approvals called ${said}.`, g.id);
      names.add(said);
    }
    // As long as what's kept of the step is (readPipeline).
    const over = JSON.stringify({ ...s, harness: undefined, agent: undefined, model: undefined, effort: undefined, mode: undefined, gates: s.gates.map(({ id, ...g }) => g) }).length + told(s.worker).length - STEP_MAX;
    if (over > 0 && !s.script) return at("prompt", `${s.name} is ${over} characters too long.`);
  }
  return null;
}

/* ---------- what it makes of the pipeline ---------- */

// What a step's agent runs on: a step and a worker are the same agent where all of it is.
type On = { harness: string; model: string; effort: string; mode: Mode };
type Worker = On & { id: string; description?: string; instructions: string; lead: boolean };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// Who does each step. A worker all of whose steps go to another agent becomes that agent. One that keeps some gets a
// second beside it, told the same, and one that's there already is taken before either. Another effort or another mode is
// another agent too: a worker has one of each.
function staff(d: Draft, team: PipelineWorker[]) {
  const workers: Worker[] = team.map((w) => ({ id: w.id, description: w.description, harness: w.harness, model: w.model, effort: w.effort || "", mode: modeOf(w), instructions: w.instructions, lead: w.lead }));
  const on = ({ harness, model, effort, mode }: On): On => ({ harness, model, effort, mode });
  const fits = (w: On, s: On) => same(on(w), on(s));
  const twin = (s: DraftStep, told: string) => workers.find((w) => fits(w, s) && w.instructions === told);
  for (const w of workers) {
    const steps = d.steps.filter((s) => s.worker === w.id);
    const [first] = steps;
    if (!first || fits(w, first) || !steps.every((s) => fits(first, s)) || twin(first, w.instructions)) continue;
    Object.assign(w, on(first));
  }
  const of: Record<string, string> = {};
  for (const s of d.steps) {
    const own = workers.find((w) => w.id === s.worker);
    const told = own?.instructions ?? d.instructions ?? "";
    let w = own && fits(own, s) ? own : twin(s, told);
    if (!w) {
      w = { id: nextId("worker", ...workers.map((x) => x.id)), ...on(s), instructions: told, lead: !workers.length };
      workers.push(w);
    }
    of[s.id] = w.id;
  }
  return { workers, of };
}

// The pipeline as a draft has it. `was`: the one the draft was made of, or null for a new one, which says what the editor
// has no place for. A draft with nothing changed makes the same pipeline.
export function pipelineOf(d: Draft, was: Pipeline | null): Pipeline {
  const { workers, of } = staff(d, was?.team || []);
  const automation = (id: string) => was?.automations?.find((a) => a.id === id);
  return readPipeline({
    name: d.name, description: was?.description, team: workers,
    graph: { start: [{ stage: d.start }], stages: d.steps.map((s) => ({ ...s, worker: of[s.id], description: was?.graph.stages.find((x) => x.id === s.id)?.description })) },
    automations: [...d.schedules.map((s) => ({ ...s, name: automation(s.id)?.name })), ...(was?.automations || []).filter((a) => !editable(a))],
  });
}

/* ---------- one that came from elsewhere ---------- */

const text = (x: unknown, what: string, max: number) => {
  if (typeof x !== "string") throw Error(`${what} isn't text.`);
  if (x.length > max) throw Error(`${what} is over ${max} characters.`);
  return x.replace(/\r\n?/g, "\n").trim();
};
const line = (x: unknown, what: string) => text(x, what, 160).replace(/\s+/g, " ");
const list = (x: unknown, what: string, max: number) => {
  if (!Array.isArray(x) || x.length > max) throw Error(`${what} isn't a list of up to ${max}.`);
  return x.map((v) => {
    if (!v || typeof v !== "object") throw Error(`${what} has something in it that isn't an object.`);
    return v as Record<string, unknown>;
  });
};
const fields = (x: unknown) => (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
export const MODEL = /^(?:[a-zA-Z0-9][\w.:@[\]/-]{0,79})?$/;
export const EFFORT = /^[a-z]{0,20}$/;

// What a step or a worker runs on. An agent without the mode that's asked for has the next.
function onOf(x: Record<string, unknown>, id: string): On {
  const at = (field: string, max: number) => text(x[field] ?? "", `${id}.${field}`, max);
  const harness = at("harness", 40), model = at("model", 80), effort = at("effort", 20);
  if (harness === "code" || harness === "approval" || harness === "decide") return { harness, model: "", effort: "", mode: "plan" };
  if (x.mode != null && !isMode(x.mode)) throw Error(`${id}.mode is one of plan, ask, auto, full.`);
  if (!takesHarness(harness)) throw Error(`${id}.harness isn't an agent that can do a step.`);
  if (!MODEL.test(model)) throw Error(`${id}.model isn't a model's name.`);
  if (!EFFORT.test(effort)) throw Error(`${id}.effort isn't an effort level.`);
  return { harness, model, effort, mode: nearMode(isMode(x.mode) ? x.mode : x.edits === true ? "auto" : "plan", harnessModes(harness)) };
}
// Only whitelisted per-step fields survive a round trip. Validate again on the target machine.
import { validateBindings } from "./flow-values.ts";
import { writesFolder } from "./pipelines.ts";
function flowFields(s: Record<string, unknown>): FlowFields {
  const more: FlowFields = {};
  if (s.worktree != null && typeof s.worktree !== "boolean") throw Error("Choose a folder or a worktree.");
  if (s.worktree) more.worktree = true;
  if (s.script != null) {
    const script = fields(s.script);
    if (typeof script.code !== "string" || script.code.length > 102400) throw Error("Code needs a module up to 100 KB.");
    more.script = { code: script.code, reach: reachFrom(script.reach) };
    if (script.dashboard != null) {
      const { page, keeps } = fields(script.dashboard);
      if (typeof page !== "string" || !page || page.length > 120 || !Array.isArray(keeps) || !keeps.length || keeps.length > 60 ||
          keeps.some((w) => typeof w !== "string" || !w || w.length > 60)) throw Error("Choose widgets on the dashboard.");
      more.script.dashboard = { page, keeps: [...new Set(keeps)] };
    }
    if (script.timeout != null) {
      const ms = Number(script.timeout);
      if (!Number.isInteger(ms) || ms < 5000 || ms > TIMEOUT_MAX_MS) throw Error("Choose a timeout from 5 to 300 seconds.");
      more.script.timeout = ms;
    }
  }
  if (s.approval) {
    if (s.approval !== true || s.worktree || s.script) throw Error("Approval steps have no module or folder.");
    more.approval = true;
  }
  if (s.decide != null) {
    if (s.script || s.approval || s.worktree) throw Error("Decide has no module or folder.");
    more.decide = { connector: text(fields(s.decide).connector, "Connector", 200) };
  }
  if (s.outputType != null) {
    if (s.outputType !== "json" && s.outputType !== "boolean" && s.outputType !== "number") throw Error("Choose a result type.");
    more.outputType = s.outputType;
  }
  if (s.inputFrom) more.inputFrom = text(s.inputFrom, "Input step", 200);
  if (s.inputKey) {
    const key = text(s.inputKey, "Input field", 120);
    if (!/^[a-zA-Z_][\w-]*$/.test(key)) throw Error("Choose one JSON field.");
    more.inputKey = key;
  }
  return more;
}
// What a step says, in a draft as in a pipeline.
function saidBy(s: Record<string, unknown>, i: number) {
  const id = text(s.id, `steps[${i}].id`, 200);
  if (!/^[^/\s](?:[^/]*[^/\s])?$/.test(id) || ["start", "end", "foreman"].includes(id)) throw Error(`“${id}” can't be a step's id.`);
  const at = (field: string, max: number) => text(s[field] ?? "", `${id}.${field}`, max);
  const to = list(s.to, `${id}.to`, 24).map((e, n) => ({ stage: text(e.stage, `${id}.to[${n}].stage`, 200), when: text(e.when ?? "", `${id}.to[${n}].when`, 1200) }));
  if (!to.length) throw Error(`${id}.to is empty. The last step goes to "end".`);
  return { id, name: line(s.name ?? "", `${id}.name`), worker: at("worker", 200), prompt: at("prompt", STEP_MAX), inputs: at("inputs", STEP_MAX), outputs: at("outputs", STEP_MAX), to };
}
const gatesOf = (s: Record<string, unknown>, id: string) =>
  list(s.gates ?? [], `${id}.gates`, 12).map((g, n) => ({
    id: text(g.id ?? "", `${id}.gates[${n}].id`, 400), name: line(g.name, `${id}.gates[${n}].name`),
    prompt: text(g.prompt ?? "", `${id}.gates[${n}].prompt`, STEP_MAX), outputs: text(g.outputs ?? "", `${id}.gates[${n}].outputs`, STEP_MAX),
  }));
// Every arrow goes to a step that's there.
function joined(steps: Arrows, start: string) {
  if (!steps.length) throw Error("A pipeline has at least one step.");
  const ids = new Set(steps.map((s) => s.id));
  if (ids.size !== steps.length) throw Error("Two steps have the same id.");
  for (const s of steps) for (const e of s.to) if (e.stage !== "end" && !ids.has(e.stage)) throw Error(`${s.id} goes to ${e.stage}, which isn't a step.`);
  if (!ids.has(start)) throw Error(`start is ${start}, which isn't a step.`);
}
function cronsOf(x: unknown, what: string) {
  const crons = (Array.isArray(x) ? x : []).map((c) => text(c, `${what}.crons`, 120).replace(/\s+/g, " "));
  if (!crons.length || crons.length > 12) throw Error(`${what}.crons isn't a list of 1 to 12.`);
  for (const c of crons) if (!nextStart([c])) throw Error(`“${c}” isn't a schedule: five fields in UTC, or @every 90m.`);
  return crons;
}

// A draft as it was sent, by a page or an agent: only what a draft has, each of its kind, every arrow to a step that's
// there. Whether it says enough to be saved is fault's to tell.
export function readDraft(x: unknown): Draft {
  const d = fields(x);
  const steps = list(d.steps, "steps", 60).map((s, i): DraftStep => {
    const { id, to, ...said } = saidBy(s, i);
    const agent = text(s.agent ?? "", `${id}.agent`, 200);
    return { id, ...said, ...flowFields(s), ...(agent ? { agent } : {}), ...onOf(s, id), gates: gatesOf(s, id).map((g, n) => ({ ...g, id: g.id || `gate-${n + 1}` })), to };
  });
  const start = text(d.start, "start", 200);
  joined(steps, start);
  const schedules = list(d.schedules ?? [], "schedules", 20).map((s, i): DraftSchedule => {
    const id = text(s.id ?? "", `schedules[${i}].id`, 200);
    return { id: id && !id.includes("/") ? id : `schedule-${i + 1}`, crons: cronsOf(s.crons, `schedules[${i}]`), input: text(s.input ?? "", `schedules[${i}].input`, INPUT_MAX), ...(s.on === true ? { on: true as const } : {}) };
  });
  if (new Set(schedules.map((s) => s.id)).size !== schedules.length) throw Error("Two schedules have the same id.");
  const instructions = text(d.instructions ?? "", "instructions", STEP_MAX);
  return { name: line(d.name, "name"), start, steps, schedules, ...(instructions ? { instructions } : {}) };
}

// A pipeline as it came: read from a repository's files on a machine, or signed to be run. Only what a run goes by is
// taken, each of its kind and as the page says it, so whatever reads one that's kept needs no second look. Throws why it
// can't run here.
export function readPipeline(x: unknown): Pipeline {
  const p = fields(x);
  const name = line(p.name ?? "", "name");
  const why = [p.problems, p.needs].flatMap((l) => (Array.isArray(l) ? l.filter((s) => typeof s === "string") : []))[0];
  if (why) throw Error(`${name || "The pipeline"} can't run here: ${why.replace(/\.$/, "")}.`);
  if (!name) throw Error("The pipeline has no name.");
  const some = <K extends string>(field: K, value: string) => (value ? { [field]: value } as Record<K, string> : {});
  const team = list(p.team, "team", 60).map((w, i): PipelineWorker => {
    const id = text(w.id, `team[${i}].id`, 200);
    const { effort, mode, ...on } = onOf(w, id);
    return {
      id, lead: w.lead === true, ...some("description", text(w.description ?? "", `${id}.description`, STEP_MAX)), instructions: text(w.instructions ?? "", `${id}.instructions`, 64 * 1024),
      ...on, ...some("effort", effort), mode, ...(mode === "plan" ? {} : { edits: true as const }),
    };
  });
  const leads = team.filter((w) => w.lead);
  if (leads.length !== 1 || new Set(team.map((w) => w.id)).size !== team.length) throw Error("A pipeline has one lead, and no two workers with one id.");
  const graph = fields(p.graph);
  const stages = list(graph.stages, "steps", 60).map((s, i): PipelineStage => {
    const { id, name, worker, prompt, inputs, outputs, to } = saidBy(s, i);
    const told = team.find((w) => w.id === worker);
    if (!told) throw Error(`${id} is for ${worker || "nobody"}, who isn't in the team.`);
    const extra = flowFields(s);
    if (!!extra.script !== (told.harness === "code") || !!extra.approval !== (told.harness === "approval") || !!extra.decide !== (told.harness === "decide")) throw Error(`Choose who runs ${name || id}.`);
    if (extra.script ? !extra.script.code.trim() : !prompt) throw Error(`${name || id} has no instructions.`);
    if (to.length > 1 && to.some((e) => !e.when)) throw Error(`${name || id} has a route with no condition.`);
    const gates = extra.approval ? [{ name: "Approval", prompt, outputs: outputs || GATE_TAKES }] : gatesOf(s, id).map(({ name, prompt, outputs }): PipelineGate => ({ name: title(name), prompt: prompt || GATE_ASKS, outputs: outputs || GATE_TAKES }));
    if (gates.some((g) => !g.name || /^\d+$/.test(g.name)) || new Set(gates.map((g) => g.name)).size !== gates.length) throw Error(`${name || id} has approvals that need names of their own.`);
    const step = {
      ...extra,
      id, name: name && name !== id ? name : title(id), worker, ...some("description", text(s.description ?? "", `${id}.description`, STEP_MAX)), ...some("inputs", inputs), ...some("outputs", outputs), prompt, gates,
      to: to.map((e) => ({ stage: e.stage, ...some("when", e.when) })),
    };
    const over = JSON.stringify(step).length + told.instructions.length - STEP_MAX;
    if (over > 0 && !extra.script) throw Error(`${step.name} is ${over} characters too long.`);
    return step;
  });
  const start = text(list(graph.start, "start", 24)[0]?.stage, "start", 200);
  joined(stages, start);
  validateBindings(stages);
  // A model can classify the result. A path to an editor still has to go
  // through the owner's decision, including branches that rejoin or loop.
  for (const decision of stages.filter((s) => s.decide)) {
    if (!decision.decide.connector || decision.outputType !== "boolean" || decision.gates.length ||
        decision.to.length !== 2 || decision.to[0].when !== "output = true" || decision.to[1].when !== "else")
      throw Error("Decide needs a connector and one route each for Yes and No.");
    const seen = new Set<string>();
    const follow = (id: string) => {
      const step = stages.find((s) => s.id === id);
      if (!step || seen.has(id) || step.approval) return;
      seen.add(id);
      if (writesFolder(step, modeOf(team.find((w) => w.id === step.worker)))) throw Error(`Add an approval between ${decision.name} and ${step.name}.`);
      if (!step.gates.length) step.to.forEach((e) => follow(e.stage));
    };
    follow(decision.id);
  }
  if (!reached({ start, steps: stages }).has("end")) throw Error("No step leads to End.");
  const automations = list(p.automations ?? [], "schedules", 40).map((a, i): PipelineAutomation => {
    const id = text(a.id, `schedules[${i}].id`, 200);
    // One the file has off is off here as any is, until its person turns it on.
    const needs = (Array.isArray(a.needs) ? a.needs : []).map((n) => text(n, `${id}.needs`, 300)).filter((n) => n !== "enabled: true");
    return {
      id, ...some("name", line(a.name ?? "", `${id}.name`)), needs,
      ...(needs.length ? { crons: (Array.isArray(a.crons) ? a.crons : []).slice(0, 12).map((c) => String(c).slice(0, 120)), input: "" } : { crons: cronsOf(a.crons, id), input: text(a.input ?? "", `${id}.input`, INPUT_MAX) }),
    };
  });
  if (new Set(automations.map((a) => a.id)).size !== automations.length) throw Error("Two schedules have the same id.");
  // A worker with no step goes, unless that one leads the rest.
  const busy = new Set(stages.map((s) => s.worker));
  const out: Pipeline = {
    name, ...some("description", text(p.description ?? "", "description", STEP_MAX)), team: team.filter((w) => w.lead || busy.has(w.id)),
    graph: { worker: leads[0].id, start: [{ stage: start }], stages },
    ...(automations.length ? { automations: [...automations.filter(editable), ...automations.filter((a) => !editable(a))] } : {}),
  };
  if (new TextEncoder().encode(JSON.stringify(out)).length > PIPELINE_BYTES) throw Error("The pipeline is over 512 KB.");
  return out;
}
