// What the editor does to a pipeline. Each takes the draft as it stands and gives the next one, with what's picked on its
// row after it. Where an arrow is taken apart, what comes after stays after: nothing on the row is lost by adding.
import { nextId, type Draft, type DraftEdge, type DraftGate, type DraftStep } from "../../../plugin/shared/pipeline-draft.ts";
import { stopKey, type Line, type Plan } from "./row.ts";
import { whenText } from "./when.ts";

// What's picked is a step by its id, an approval by its step's and its own, or "start".
export type Edited = { draft: Draft; sel: string };
export const keyOf = (step: string, gate: string) => `${step}/${gate}`;
export function picked({ steps }: Draft, sel: string): { step?: DraftStep; gate?: DraftGate } {
  const cut = sel.indexOf("/");
  const step = steps.find((s) => s.id === (cut < 0 ? sel : sel.slice(0, cut)));
  const gate = cut < 0 ? undefined : step?.gates.find((g) => g.id === sel.slice(cut + 1));
  return cut < 0 || gate ? { step, gate } : {};
}

/* ---------- its row ---------- */

// What the row draws of it, as of a saved one. `agent`: who has a step.
export const lineOf = (d: Draft, agent: (s: DraftStep) => string | null): Line => ({
  start: d.start, stages: d.steps.map((s) => ({ stage: s.id, name: s.name.trim(), agent: agent(s), gates: s.gates.map((g) => g.name.trim()), to: s.to })),
});
// What's picked, by its key on the row: "" is Start's there.
export function rowKey(d: Draft, sel: string): string {
  const { step, gate } = picked(d, sel);
  return step ? stopKey(step.id, gate && step.gates.indexOf(gate)) : "";
}
export function selOf(d: Draft, { stops }: Plan, key: string): string {
  const at = stops.find((s) => s.key === key);
  return !at ? "start" : at.gate == null ? at.stage : keyOf(at.stage, d.steps.find((s) => s.id === at.stage).gates[at.gate].id);
}

// An arrow: Start's, or a step's, before one of its approvals or along one of its routes. `all`: with its other routes to
// the same place, which the row draws as one way.
export type Arrow = { step?: string; gate?: number; to?: number; all?: boolean };
// Which one a way on the row is.
export function arrowOf(d: Draft, { stops, joins }: Plan, key: string): Arrow {
  const way = joins.find((j) => j.key === key);
  if (!way) return {};
  const [from, to] = [way.from, way.to].map((k) => stops.find((s) => s.key === k));
  return to.gate != null ? { step: from.stage, gate: to.gate } : { step: from.stage, to: d.steps.find((s) => s.id === from.stage).to.findIndex((e) => e.stage === to.stage), all: true };
}
// An approval belongs to the step before and holds for all of its routes, so one of several takes only a step.
export const takesGate = (d: Draft, { step, gate, to }: Arrow) => gate != null || (to != null && d.steps.find((s) => s.id === step).to.length === 1);

/* ---------- changing it ---------- */

const copy = (d: Draft): Draft => structuredClone(d);
const free = (name: string, taken: string[]) => {
  for (let n = 1; ; n++) if (!taken.includes(n > 1 ? `${name} ${n}` : name)) return n > 1 ? `${name} ${n}` : name;
};

// `was`: the pipeline as it's saved, whose ids are never given again.
export function addStep(d: Draft, at: Arrow, was: Draft | null, more: Partial<DraftStep> = {}): Edited {
  const draft = copy(d);
  const { steps } = draft;
  const from = steps.find((s) => s.id === (at.step ?? d.start));
  const id = nextId("step", ...steps.map((s) => s.id), ...(was?.steps || []).map((s) => s.id));
  const { worker, harness, agent, model, effort, mode } = from;
  // Full access is picked for each step that has that.
  const step: DraftStep = { name: "New step", worker, harness, ...(agent ? { agent } : {}), model, effort, mode: mode === "full" ? "auto" : mode, prompt: "", inputs: "", outputs: "", ...more, id, gates: [], to: [] };
  // A new visit stays in the previous step's checkout. An approval performs no file work.
  if (at.step && !step.approval && !step.decide && !more.id) {
    let prior = from;
    const seen = new Set<string>();
    while ((prior?.approval || prior?.decide) && !seen.has(prior.id)) {
      seen.add(prior.id);
      const incoming = steps.filter((s) => s.to.some((e) => e.stage === prior.id));
      prior = incoming.length === 1 ? incoming[0] : undefined;
    }
    if (prior?.worktree) step.worktree = true;
  }
  let place = steps.indexOf(from) + 1;
  if (at.step == null) {
    step.to = [{ stage: draft.start, when: "" }];
    draft.start = id;
    place = 0;
    // What a run asks for is still what the first step gets.
    step.inputs = from.inputs;
    from.inputs = "";
  } else if (at.gate != null) {
    step.gates = from.gates.splice(at.gate);
    step.to = from.to;
    from.to = [{ stage: id, when: "" }];
  } else {
    const { stage } = from.to[at.to];
    const target = steps.findIndex((s) => s.id === stage);
    step.to = [{ stage, when: "" }];
    from.to.forEach((e, n) => {
      if (n === at.to || (at.all && e.stage === stage)) e.stage = id;
    });
    // On one of several ways, beside where that one goes.
    if (from.to.some((e) => e.stage !== id)) place = target < 0 ? steps.length : Math.max(place, target);
  }
  if (step.decide) step.to = [{ stage: step.to[0].stage, when: "output = true" }, { stage: "end", when: "else" }];
  steps.splice(place, 0, step);
  return { draft, sel: id };
}

export function addGate(d: Draft, at: Arrow): Edited {
  const draft = copy(d);
  const { id: step, gates } = draft.steps.find((s) => s.id === at.step);
  const id = nextId("gate", ...draft.steps.flatMap((s) => s.gates.map((g) => g.id)));
  gates.splice(at.gate ?? gates.length, 0, { id, name: free("Approval", gates.map((g) => g.name)), prompt: "", outputs: "" });
  return { draft, sel: keyOf(step, id) };
}

// What led to a step goes on to where it went. Its approvals stay on the row where the step before can have them: one
// step leads here, and nowhere else.
export function removeStep(d: Draft, id: string): Edited {
  const draft = copy(d);
  const gone = draft.steps.find((s) => s.id === id);
  const next = (from = "") => gone.to.find((e) => e.stage !== id && e.stage !== from)?.stage ?? "end";
  const steps = draft.steps = draft.steps.filter((s) => s.id !== id);
  const before = steps.filter((s) => s.to.some((e) => e.stage === id));
  if (before.length === 1 && before[0].to.length === 1 && draft.start !== id) {
    const [{ gates }] = before;
    for (const g of gone.gates) gates.push({ ...g, name: free(g.name, gates.map((x) => x.name)) });
  }
  for (const s of before) for (const e of s.to) if (e.stage === id) e.stage = next(s.id);
  if (draft.start === id) {
    draft.start = next() === "end" ? steps[0].id : next();
    const first = steps.find((s) => s.id === draft.start);
    first.inputs ||= gone.inputs;
  }
  return { draft, sel: next() === "end" ? steps.at(-1).id : next() };
}

export function removeGate(d: Draft, step: string, gate: string): Edited {
  return { draft: setStep(d, step, ({ gates }) => ({ gates: gates.filter((g) => g.id !== gate) })), sel: step };
}

// A step like another, right after it.
export function copyStep(d: Draft, id: string, was: Draft | null): Edited {
  const step = d.steps.find((s) => s.id === id);
  return addStep(d, step.gates.length ? { step: id, gate: 0 } : { step: id, to: 0 }, was, { ...step, name: `${step.name} copy`, ...(d.start === id ? { inputs: "" } : {}) });
}

export function setStep(d: Draft, id: string, change: Partial<DraftStep> | ((s: DraftStep) => Partial<DraftStep>)): Draft {
  return { ...d, steps: d.steps.map((s) => (s.id === id ? { ...s, ...(typeof change === "function" ? change(s) : change) } : s)) };
}
export const setGate = (d: Draft, step: string, gate: string, change: Partial<DraftGate>) =>
  setStep(d, step, (s) => ({ gates: s.gates.map((g) => (g.id === gate ? { ...g, ...change } : g)) }));

export const addRoute = (d: Draft, id: string) => setStep(d, id, (s) => ({ to: [...s.to, { stage: "end", when: "" }] }));
export const setRoute = (d: Draft, id: string, n: number, change: Partial<DraftEdge>) => setStep(d, id, (s) => ({ to: s.to.map((e, i) => (i === n ? { ...e, ...change } : e)) }));
// The one that's left is taken every time.
export const removeRoute = (d: Draft, id: string, n: number) =>
  setStep(d, id, (s) => {
    const to = s.to.filter((_, i) => i !== n);
    return { to: to.length > 1 ? to : [{ ...to[0], when: "" }] };
  });

// The pipeline an agent handed back: what's new in it gets ids as the editor gives them, and a new schedule is turned on
// as it's saved. `d`: the one it was asked about.
export function adopt(next: Draft, d: Draft, was: Draft | null): Draft {
  const all = [d, ...(was ? [was] : [])];
  const renamed = (kind: string, list: { id: string }[], known: string[], taken: string[]) => {
    const ids: Record<string, string> = {};
    for (const { id } of list) if (!known.includes(id)) taken.push(ids[id] = nextId(kind, ...taken));
    return (id: string) => ids[id] ?? id;
  };
  const gatesOf = (x: Draft) => x.steps.flatMap((s) => s.gates);
  const step = renamed("step", next.steps, d.steps.map((s) => s.id), all.flatMap((x) => x.steps.map((s) => s.id)));
  const gate = renamed("gate", gatesOf(next), gatesOf(d).map((g) => g.id), all.flatMap(gatesOf).map((g) => g.id));
  const schedule = renamed("schedule", next.schedules, d.schedules.map((s) => s.id), all.flatMap((x) => x.schedules.map((s) => s.id)));
  return {
    ...next, start: step(next.start),
    steps: next.steps.map((s) => ({ ...s, id: step(s.id), gates: s.gates.map((g) => ({ ...g, id: gate(g.id) })), to: s.to.map((e) => ({ ...e, stage: step(e.stage) })) })),
    schedules: next.schedules.map((s) => (d.schedules.some((x) => x.id === s.id) ? s : { ...s, id: schedule(s.id), on: true as const })),
  };
}

/* ---------- what's different ---------- */

// Spaces around what's typed are nothing to save.
const text = (x: unknown) => JSON.stringify(x, (_, v) => (typeof v === "string" ? v.trim() : v));
export const same = (a: unknown, b: unknown) => text(a) === text(b);
// Whether two say the same, but for what only a Save gives: a step's worker, an approval's id, a schedule that's on.
const says = (d: Draft) => [
  d.name, d.start, d.schedules.map((s) => [s.id, s.crons, s.input]),
  d.steps.map((s) => [s.id, s.name, s.harness, s.agent || "", s.model, s.effort, s.mode, s.prompt, s.inputs, s.outputs, s.gates.map((g) => [g.name, g.prompt, g.outputs]), s.to.map((e) => [e.stage, e.when])]),
];
export const alike = (a: Draft, b: Draft) => same(says(a), says(b));

// Whether a step's routes were changed by hand, rather than by a step that came or went at the end of one.
function rerouted(to: DraftEdge[], was: DraftEdge[], now: Draft, before: Draft) {
  const added = (id: string) => id !== "end" && !before.steps.some((s) => s.id === id);
  const gone = (id: string) => id !== "end" && !now.steps.some((s) => s.id === id);
  if (to.length === 1 && !to[0].when && added(to[0].stage)) return false;
  return to.length !== was.length || to.some((e, i) => !same(e.when, was[i].when) || (e.stage !== was[i].stage && !added(e.stage) && !gone(was[i].stage)));
}

export type Mark = "New" | "Changed";
// Of each step and approval, and of Start, by what it's picked by.
export function marks(d: Draft, was: Draft): Record<string, Mark> {
  const out: Record<string, Mark> = {};
  const gates = was.steps.flatMap((s) => s.gates);
  const said = ({ name, harness, agent = "", model, effort, mode, prompt, inputs, outputs }: DraftStep) => [name, harness, agent, model, effort, mode, prompt, inputs, outputs];
  if (!same(d.schedules, was.schedules)) out.start = "Changed";
  for (const s of d.steps) {
    const old = was.steps.find((x) => x.id === s.id);
    if (!old) out[s.id] = "New";
    else if (!same(said(s), said(old)) || rerouted(s.to, old.to, d, was)) out[s.id] = "Changed";
    for (const g of s.gates) {
      const one = gates.find((x) => x.id === g.id);
      if (!one) out[keyOf(s.id, g.id)] = "New";
      else if (!same(g, one)) out[keyOf(s.id, g.id)] = "Changed";
    }
  }
  return out;
}

// What was done to it, for whoever didn't do it: "Added Check the tests after Write". `at`: where that is on the row.
export type Done = { did: "Added" | "Removed" | "Changed" | "Renamed"; name: string; at?: string; after?: string; to?: string };
export function done(d: Draft, was: Draft): Done[] {
  const marked = marks(d, was);
  const boxes = d.steps.flatMap((s): Done[] => {
    const before = d.steps.find((x) => x.to.some((e) => e.stage === s.id));
    const all = [s, ...s.gates].map((x, i): Done => {
      const at = i ? keyOf(s.id, x.id) : s.id;
      return { did: marked[at] === "New" ? "Added" : "Changed", name: x.name, at, after: i > 1 ? s.gates[i - 2].name : i ? s.name : before?.name };
    });
    return all.filter((x) => marked[x.at]).map(({ after, ...x }) => (x.did === "Added" && after ? { ...x, after } : x));
  });
  const ids = new Set(d.steps.flatMap((s) => [s.id, ...s.gates.map((g) => g.id)]));
  const gone = was.steps.flatMap((s) => (ids.has(s.id) ? s.gates.filter((g) => !ids.has(g.id)) : [s])).map((x): Done => ({ did: "Removed", name: x.name }));
  const crons = d.schedules.flatMap((s) => s.crons);
  return [
    ...boxes.filter((x) => x.did === "Added"), ...gone, ...boxes.filter((x) => x.did === "Changed"),
    ...(marked.start ? [{ did: "Changed" as const, name: "Start", at: "start", to: crons.length ? whenText(crons) : "Manually" }] : []),
    ...(same(d.name, was.name) ? [] : [{ did: "Renamed" as const, name: was.name, to: d.name }]),
  ];
}
