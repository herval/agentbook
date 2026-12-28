import { stageTitle, title } from "../../../plugin/shared/pipelines.ts";
import type { Pipeline, PipelineGate, PipelineRun, PipelineScope, PipelineStage, PipelineStatus, PipelineVisit, PipelineWorker } from "../../../plugin/shared/pipelines.ts";

export type Point = {
  key: string; title: string; worker?: PipelineWorker; stage?: PipelineStage; gate?: PipelineGate;
  status?: PipelineStatus; visits?: number; role?: string; terminal?: boolean; order?: number;
};
export type Edge = { from: string; to: string; condition?: string; taken?: boolean };
export type Diagram = { points: Point[]; edges: Edge[]; start: string };

export { stageTitle, title };

export function attemptStatus(v: PipelineVisit, run: PipelineRun): PipelineStatus {
  if (v.error) return "failed";
  if (v.edge != null) return "succeeded";
  return run.status;
}

// A stage visited repeatedly stays one node. Its visits and each edge taken
// come from the log, never from the current definition or the stage's position.
export function diagram(p: Pick<Pipeline, "team">, scope?: PipelineScope, run?: PipelineRun): Diagram {
  const points: Point[] = [];
  const edges: Edge[] = [];
  if (!scope) {
    const lead = p.team.find((t) => t.lead);
    for (const w of [...p.team].sort((a, b) => Number(b.lead) - Number(a.lead))) {
      points.push({ key: w.id, title: title(w.id), role: w.lead ? "Foreman" : "Worker", worker: w });
      if (!w.lead) for (const from of w.spawnableBy ?? (lead ? [lead.id] : [])) edges.push({ from, to: w.id, condition: "May delegate" });
    }
    return { points, edges, start: lead?.id || points[0]?.key };
  }
  points.push({ key: "start", title: "Start", terminal: true });
  for (const e of scope.start) edges.push({ from: "start", to: e.stage, condition: e.when, taken: run?.visits[0]?.stage === e.stage });
  for (const [index, s] of scope.stages.entries()) {
    const visits = run?.visits.filter((v) => v.stage === s.id) || [];
    const last = visits.at(-1);
    const active = run?.stage === s.id;
    const worker = p.team.find((w) => w.id === s.worker);
    const status = active && !last?.result ? run.status : last?.result ? "succeeded" : undefined;
    points.push({ key: s.id, title: stageTitle(scope, s.id), order: index + 1, stage: s, worker, role: s.worker, status, visits: visits.length });
    let prev = s.id;
    for (const [i, gate] of s.gates.entries()) {
      const key = s.id + "/" + gate.name;
      const decision = last?.decisions[i];
      const status = decision ? decision.rejected ? "rejected" : "succeeded" : active && last?.result && last.decisions.length === i ? run.status : undefined;
      edges.push({ from: prev, to: key, condition: gate.when, taken: visits.some((v) => v.result && v.decisions.length >= i) });
      points.push({ key, title: title(gate.name), stage: s, gate, worker, role: "Approval", status });
      prev = key;
    }
    s.to.forEach((edge, index) => edges.push({ from: prev, to: edge.stage, condition: edge.when, taken: visits.some((v) => v.edge === index) }));
  }
  points.push({ key: "end", title: "End", terminal: true, status: run?.status === "succeeded" ? "succeeded" : undefined });
  return { points, edges, start: scope.start[0]?.stage };
}

export type Box = { x: number; y: number; w: number; h: number };

// Adjacent stages connect vertically. Jumps use the right margin, loops
// the left. Offset overlapping jumps so they remain individually traceable.
const trackOf = (down: boolean, lane: number, width: number, inset: number) => (down ? width - inset - 12 - 7 * (lane % 3) : inset + 12 + 7 * (lane % 3));

// `inset`: how far in the outermost track goes, where a + has to fit on it.
export function wire(a: Box, b: Box, adjacent: boolean, lane: number, width: number, inset = 0) {
  if (adjacent) return `M${a.x + a.w / 2},${a.y + a.h} V${b.y - 4}`;
  const sign = b.y > a.y ? 1 : -1;
  const track = trackOf(sign > 0, lane, width, inset);
  const y = a.y + a.h / 2 - (a === b ? 10 : 0);
  const end = b.y + b.h / 2 + (a === b ? 10 : 0);
  const side = (r: Box) => r.x + (sign > 0 ? r.w : 0);
  const bend = (end > y ? 1 : -1) * 8;
  return `M${side(a)},${y} H${track - sign * 8} Q${track},${y} ${track},${y + bend} V${end - bend} Q${track},${end} ${track - sign * 8},${end} H${side(b) + sign * 4}`;
}

// The middle of an arrow, where its + goes, and which side a menu there has room on.
export type Middle = { x: number; y: number; side: "" | "is-left" | "is-right" };
export function middle(a: Box, b: Box, adjacent: boolean, lane: number, width: number, inset = 0): Middle {
  if (adjacent) return { x: a.x + a.w / 2, y: (a.y + a.h + b.y - 4) / 2, side: "" };
  const down = b.y > a.y;
  return { x: trackOf(down, lane, width, inset), y: (a.y + a.h / 2 + b.y + b.h / 2) / 2, side: down ? "is-right" : "is-left" };
}
