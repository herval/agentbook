// Values passed across step boundaries. Never evaluate a route or interpolate a value into source.
import type { FlowFields, PipelineRun, PipelineStage } from "./pipelines.ts";

const MAX = 8192;
export function checkedValue(value: unknown, type?: FlowFields["outputType"]): unknown {
  if (value === undefined) {
    if (!type) return undefined;
    throw Error(`Missing ${type} output.`);
  }
  if (type && type !== "json" && typeof value !== type) throw Error(`Expected ${type} output.`);
  let json: string;
  try {
    json = JSON.stringify(value, (_, v) => {
      if (typeof v === "number" && !Number.isFinite(v) || ["function", "undefined", "symbol"].includes(typeof v)) throw Error();
      return v;
    });
  } catch {
    throw Error("Output must be JSON.");
  }
  if (new TextEncoder().encode(json).length > MAX) throw Error("Output exceeds 8 KiB.");
  return JSON.parse(json);
}

function field(value: unknown, key: string) {
  if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) throw Error(`Missing output field “${key}”.`);
  return value[key];
}

export function inputFor(r: PipelineRun, s: PipelineStage, before = r.visits.slice(0, -1)) {
  const v = before.findLast((v) => v.edge != null && (!s.inputFrom || v.stage === s.inputFrom));
  if (s.inputFrom && s.inputFrom !== "$run" && !v) throw Error("The selected step has no approved result.");
  const source = !v || s.inputFrom === "$run" ? r.input : v.output !== undefined ? v.output : v.result;
  let value: unknown = source;
  if (s.inputKey) {
    if (typeof value === "string" && (!v || s.inputFrom === "$run")) {
      try { value = JSON.parse(value); } catch { throw Error("Run input must be JSON."); }
    }
    value = field(value, s.inputKey);
  }
  return checkedValue(value);
}

// Private evidence for the owner, derived from the pinned version. A route can bind a different
// field or earlier result, so show the actual input for each destination before approving.
export function decisionFor(run: PipelineRun) {
  const step = run.definition.graph.stages.find((s) => s.id === run.stage);
  if (!step?.approval || run.status !== "waiting") return null;
  const visit = run.visits.at(-1);
  return {
    version: run.version,
    choices: step.to.map(({ stage }, edge) => {
      const next = run.definition.graph.stages.find((s) => s.id === stage);
      if (!next) return { input: visit.output };
      try {
        const input = inputFor(run, next, [...run.visits.slice(0, -1), { ...visit, edge }]);
        return { input, name: next.name, reach: next.script?.reach };
      } catch (e) {
        return { name: next.name, error: String(e.message) };
      }
    }),
  };
}
export type FlowDecision = ReturnType<typeof decisionFor>;

// A Code branch may compare one JSON property or the whole result (output). Conditions are checked at save time too.
function condition(expr: string) {
  const m = /^([a-zA-Z_][\w-]*)\s*(==|=|!=|<=|>=|<|>)\s*(.+)$/.exec(expr.trim());
  if (!m) throw Error("Use a field comparison such as failed > 0, or else.");
  const [, key, op, text] = m;
  let expected: unknown;
  try { expected = JSON.parse(text); } catch { throw Error("Compare with a number, boolean, null or quoted text."); }
  if (expected !== null && typeof expected === "object") throw Error("Compare with a single value.");
  if (!["=", "==", "!="].includes(op) && typeof expected !== "number") throw Error("Use a number with <, >, <= or >=.");
  return (value: unknown) => {
    const actual = key === "output" ? value : field(value, key);
    if (expected !== null && typeof actual !== typeof expected) throw Error(`“${key}” must be a ${typeof expected}.`);
    switch (op) {
      case "=": case "==": return actual === expected;
      case "!=": return actual !== expected;
      case ">": return actual > expected;
      case "<": return actual < expected;
      case ">=": return actual >= expected;
      case "<=": return actual <= expected;
    }
  };
}
export function codeRoute(s: PipelineStage, value: unknown) {
  if (s.gates.length || !s.to[0].when) return {};
  const index = s.to.findIndex((e) => e.when === "else" || condition(e.when)(value));
  if (index < 0) throw Error("No route matches the Code output.");
  return { edge: index + 1, reason: s.to[index].when };
}

// A private explanation from the actual visits of the pinned revision. The
// selected edge is recorded zero-based. Never evaluate the live definition,
// re-run a condition, or ask an agent to reconstruct the path.
export function reasonsFor(run: PipelineRun) {
  const name = (id: string) => run.definition.graph.stages.find((s) => s.id === id)?.name || id;
  return {
    version: run.v ? "v" + run.v : run.revision?.slice(0, 10),
    visits: run.visits.map((v, i) => {
      const s = run.definition.graph.stages.find((s) => s.id === v.stage);
      const edge = s?.to[v.edge];
      const from = s?.inputFrom === "$run" ? null : run.visits.slice(0, i).findLast((p) => p.edge != null && (!s?.inputFrom || s.inputFrom === p.stage));
      const evidence: string[] = [];
      if (edge && s.script) {
        for (const e of s.to.slice(0, v.edge + 1)) {
          const key = /^([a-zA-Z_][\w-]*)\s*(?:==?|!=|<=?|>=?)/.exec(e.when || "")?.[1];
          if (!key) continue;
          const val = key === "output" ? v.output : v.output && typeof v.output === "object" && Object.hasOwn(v.output, key) ? v.output[key] : undefined;
          if (val !== undefined) evidence.push(`${key} = ${JSON.stringify(val).slice(0, 200)}`);
        }
      }
      const decision = v.decisions.at(-1);
      return {
        name: s?.name || v.stage,
        source: [from ? name(from.stage) : "Run input", s?.inputKey].filter(Boolean).join(" · "),
        values: [...new Set(evidence)],
        rule: v.decision ? [v.decision.connector, v.decision.model, v.decision.yes ? "Yes" : "No", `$${v.decision.usd}`].filter(Boolean).join(" · ") :
          decision ? [decision.by, decision.rejected ? "Rejected" : decision.to ? "Sent back" : "Approved"].join(" · ") :
          v.error || v.reason || edge?.when || (v.reported && !v.finished ? "Waiting for approval" : undefined),
        next: decision?.to ? name(decision.to) : edge?.stage === "end" ? "End" : edge ? name(edge.stage) : undefined,
        result: v.result?.slice(0, 600),
      };
    }),
  };
}

export function validateBindings(stages: PipelineStage[]) {
  const by = new Map(stages.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const path = new Set<string>();
  function visit(id: string) {
    const s = by.get(id);
    if (!s?.approval || seen.has(id)) return;
    if (path.has(id)) throw Error("An approval loop needs an agent or Code step.");
    path.add(id);
    for (const e of s.to) visit(e.stage);
    path.delete(id);
    seen.add(id);
  }
  for (const s of stages) {
    visit(s.id);
    if (s.approval && s.outputType) throw Error("Approvals forward the selected result unchanged.");
    if (s.inputFrom && s.inputFrom !== "$run" && !by.has(s.inputFrom)) throw Error(`Choose an input for ${s.name}.`);
    if (s.script && !s.gates.length) s.to.forEach((e, i) => {
      if (!e.when) return;
      if (e.when !== "else") condition(e.when);
      else if (i + 1 !== s.to.length) throw Error("Move else to the last route.");
    });
  }
}
