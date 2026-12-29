// A workflow as its editor has it: what a person, or the agent they ask, changes on the page, and what their machine
// writes back to the repository's files (plugin/cli/pipelines/save.ts). Plain data, sent whole and signed. A step names
// the agent it needs, not a worker: which worker that makes it is the machine's to work out.
import { PIPELINE_LIMIT, harnessModes, howOf, nearMode, nextStart, takesHarness, title } from "./pipelines.ts";
import type { Pipeline, PipelineAutomation, PipelineStage } from "./pipelines.ts";
import { isMode } from "./runtimes.ts";
import type { Mode } from "./runtimes.ts";

export type DraftEdge = { stage: string; when: string };
// `id`: its own while it's edited, as its name is what the file knows it by.
export type DraftGate = { id: string; name: string; prompt: string; outputs: string };
export type DraftStep = {
  id: string;
  name: string;
  // The worker it had, or that of the step it was added beside, whose instructions its agent gets. "" in a new workflow.
  worker: string;
  harness: string;
  // Which agent of that harness, by its id on its machine, which keeps that to itself: the files are for others to read
  // too. None: the first there is.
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
// `crons`: in UTC, as the file has them. `on`: turned on as it's saved, which only one that wasn't there before is.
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
// What an approval says where nothing was typed: the format has none without a question and what decides it.
export const GATE_ASKS = "Ready to go on?";
export const GATE_TAKES = "Approve, or say what to change.";
const INPUT_MAX = 6000;
// What fits beside a run's other instructions: a step as the file has it, and what its worker is told.
export const STEP_MAX = 7500;

// The schedules the editor can change: one that asks for more than starting this workflow stays as it's written.
export const editable = (a: PipelineAutomation) => a.needs.every((n) => n === "enabled: true");
// Whether the editor has a place for everything in it: what it can't show, it doesn't touch.
export const canEdit = (p: Pipeline) => !p.problems.length && !p.needs.length && !!p.graph?.stages.length;

// Whether saving one turns a schedule on, which starts threads later.
export function turnsOn(draft: unknown) {
  const { schedules } = (draft || {}) as Partial<Draft>;
  return Array.isArray(schedules) && schedules.some((s) => s?.on === true);
}

const name = (s: PipelineStage) => (s.name === s.id ? title(s.id) : s.name);
// `picks`: which agent has a step, by the step's id, where its person picked one.
export function draftOf(p: Pipeline, picks: Record<string, string> = {}): Draft {
  return {
    name: p.name,
    start: p.graph.start[0].stage,
    steps: p.graph.stages.map((s) => {
      const worker = p.team.find((w) => w.id === s.worker);
      const { harness, model, effort = "", mode } = howOf(worker);
      return {
        id: s.id, name: name(s), worker: worker.id, harness, ...(picks[s.id] ? { agent: picks[s.id] } : {}), model, effort, mode,
        prompt: (s.prompt || "").trim(), inputs: (s.inputs || "").trim(), outputs: (s.outputs || "").trim(),
        gates: s.gates.map((g) => ({ id: `${s.id}/${g.name}`, name: title(g.name), prompt: g.prompt.trim(), outputs: g.outputs.trim() })),
        to: s.to.map((e) => ({ stage: e.stage, when: (e.when || "").trim() })),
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
export function reached({ start, steps }: Pick<Draft, "start" | "steps">) {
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
  if (!d.name.trim()) return { field: "name", text: "The workflow has no name." };
  if (d.steps.length > PIPELINE_LIMIT) return { text: `${d.steps.length} steps. A run takes ${PIPELINE_LIMIT}.` };
  for (const [i, s] of d.steps.entries()) {
    const at = (field: string, text: string, gate?: string): Fault => ({ step: s.id, field, gate, text });
    if (!s.name.trim()) return at("name", `Step ${i + 1} has no name.`);
    if (!s.prompt.trim()) return at("prompt", `${s.name} has no instructions.`);
    if (s.to.length > 1 && s.to.some((e) => !e.when.trim())) return at("when", `${s.name} has a route with no condition.`);
    const names = new Set<string>();
    for (const g of s.gates) {
      const said = g.name.trim();
      if (!said) return at("name", `${s.name} has an approval with no name.`, g.id);
      if (/^\d+$/.test(said)) return at("name", `The approval ${said} needs a letter in the name.`, g.id);
      if (names.has(said)) return at("name", `${s.name} has two approvals called ${said}.`, g.id);
      names.add(said);
    }
    // As long as the file's own step is (factory.ts).
    const over = JSON.stringify({ ...s, harness: undefined, agent: undefined, model: undefined, effort: undefined, mode: undefined, gates: s.gates.map(({ id, ...g }) => g) }).length + told(s.worker).length - STEP_MAX;
    if (over > 0) return at("prompt", `${s.name} is ${over} characters too long.`);
  }
  return null;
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
export const MODEL = /^(?:[a-zA-Z0-9][\w.:@[\]/-]{0,79})?$/;
export const EFFORT = /^[a-z]{0,20}$/;

// A draft as it was sent, by a page or an agent: only what a draft has, each of its kind, every arrow to a step that's
// there. Whether it says enough to be saved is fault's to tell.
export function readDraft(x: unknown): Draft {
  const d = (x && typeof x === "object" ? x : {}) as Record<string, unknown>;
  const steps = list(d.steps, "steps", 60).map((s, i): DraftStep => {
    const id = text(s.id, `steps[${i}].id`, 200);
    const at = (field: string, max: number) => text(s[field] ?? "", `${id}.${field}`, max);
    const harness = at("harness", 40), agent = at("agent", 200);
    if (s.mode != null && !isMode(s.mode)) throw Error(`${id}.mode is one of plan, ask, auto, full.`);
    const step = {
      id, name: line(s.name ?? "", `${id}.name`), worker: at("worker", 200), harness, ...(agent ? { agent } : {}), model: at("model", 80), effort: at("effort", 20),
      // An agent without the one that's asked for has the next.
      mode: nearMode(isMode(s.mode) ? s.mode : s.edits === true ? "auto" : "plan", harnessModes(harness)),
      prompt: at("prompt", STEP_MAX), inputs: at("inputs", STEP_MAX), outputs: at("outputs", STEP_MAX),
      gates: list(s.gates ?? [], `${id}.gates`, 12).map((g, n) => ({
        id: text(g.id ?? "", `${id}.gates[${n}].id`, 400) || `gate-${n + 1}`, name: line(g.name, `${id}.gates[${n}].name`),
        prompt: text(g.prompt ?? "", `${id}.gates[${n}].prompt`, STEP_MAX), outputs: text(g.outputs ?? "", `${id}.gates[${n}].outputs`, STEP_MAX),
      })),
      to: list(s.to, `${id}.to`, 24).map((e, n) => ({ stage: text(e.stage, `${id}.to[${n}].stage`, 200), when: text(e.when ?? "", `${id}.to[${n}].when`, 1200) })),
    };
    if (!/^[^/\s](?:[^/]*[^/\s])?$/.test(id) || ["start", "end", "foreman"].includes(id)) throw Error(`“${id}” can't be a step's id.`);
    if (!takesHarness(harness)) throw Error(`${id}.harness isn't an agent that can do a step.`);
    if (!MODEL.test(step.model)) throw Error(`${id}.model isn't a model's name.`);
    if (!EFFORT.test(step.effort)) throw Error(`${id}.effort isn't an effort level.`);
    if (!step.to.length) throw Error(`${id}.to is empty. The last step goes to "end".`);
    return step;
  });
  if (!steps.length) throw Error("A workflow has at least one step.");
  const ids = new Set(steps.map((s) => s.id));
  if (ids.size !== steps.length) throw Error("Two steps have the same id.");
  for (const s of steps) for (const e of s.to) if (e.stage !== "end" && !ids.has(e.stage)) throw Error(`${s.id} goes to ${e.stage}, which isn't a step.`);
  const start = text(d.start, "start", 200);
  if (!ids.has(start)) throw Error(`start is ${start}, which isn't a step.`);
  const schedules = list(d.schedules ?? [], "schedules", 20).map((s, i): DraftSchedule => {
    const crons = (Array.isArray(s.crons) ? s.crons : []).map((c) => text(c, `schedules[${i}].crons`, 120).replace(/\s+/g, " "));
    if (!crons.length || crons.length > 12) throw Error(`schedules[${i}].crons isn't a list of 1 to 12.`);
    for (const c of crons) if (!nextStart([c])) throw Error(`“${c}” isn't a schedule: five fields in UTC, or @every 90m.`);
    const id = text(s.id ?? "", `schedules[${i}].id`, 200);
    return { id: id && !id.includes("/") ? id : `schedule-${i + 1}`, crons, input: text(s.input ?? "", `schedules[${i}].input`, INPUT_MAX), ...(s.on === true ? { on: true as const } : {}) };
  });
  if (new Set(schedules.map((s) => s.id)).size !== schedules.length) throw Error("Two schedules have the same id.");
  const instructions = text(d.instructions ?? "", "instructions", STEP_MAX);
  return { name: line(d.name, "name"), start, steps, schedules, ...(instructions ? { instructions } : {}) };
}
