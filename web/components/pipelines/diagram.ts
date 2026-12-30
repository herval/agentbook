import { stageTitle, title } from "../../../plugin/shared/pipelines.ts";
import type { PipelineGate, PipelineRun, PipelineStage, PipelineStatus, PipelineVisit, PipelineWorker } from "../../../plugin/shared/pipelines.ts";

export type Point = {
  key: string; title: string; worker?: PipelineWorker; stage?: PipelineStage; gate?: PipelineGate;
  status?: PipelineStatus; visits?: number; role?: string; terminal?: boolean; order?: number;
};
export type Edge = { from: string; to: string; condition?: string; taken?: boolean };
export type Diagram = { points: Point[]; edges: Edge[] };

export { stageTitle, title };

export function attemptStatus(v: PipelineVisit, run: PipelineRun): PipelineStatus {
  if (v.error) return "failed";
  if (v.edge != null) return "succeeded";
  return run.status;
}

// A stage visited repeatedly stays one node. Its visits and each edge taken
// come from the log, never from the current definition or the stage's position.
export function diagram(run: PipelineRun): Diagram {
  const { team, graph: scope } = run.definition;
  const points: Point[] = [];
  const edges: Edge[] = [];
  points.push({ key: "start", title: "Start", terminal: true });
  for (const e of scope.start) edges.push({ from: "start", to: e.stage, condition: e.when, taken: run.visits[0].stage === e.stage });
  for (const [index, s] of scope.stages.entries()) {
    const visits = run.visits.filter((v) => v.stage === s.id);
    const last = visits.at(-1);
    const active = run.stage === s.id;
    const worker = team.find((w) => w.id === s.worker);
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
  points.push({ key: "end", title: "End", terminal: true, status: run.status === "succeeded" ? "succeeded" : undefined });
  return { points, edges };
}

export type Box = { x: number; y: number; w: number; h: number };

// Adjacent stages connect vertically. Jumps use the right margin, loops
// the left. Offset overlapping jumps so they remain individually traceable.
export function wire(a: Box, b: Box, adjacent: boolean, lane: number, width: number) {
  if (adjacent) return `M${a.x + a.w / 2},${a.y + a.h} V${b.y - 4}`;
  const sign = b.y > a.y ? 1 : -1;
  const out = 12 + 7 * (lane % 3);
  const track = sign > 0 ? width - out : out;
  const y = a.y + a.h / 2 - (a === b ? 10 : 0);
  const end = b.y + b.h / 2 + (a === b ? 10 : 0);
  const side = (r: Box) => r.x + (sign > 0 ? r.w : 0);
  const bend = (end > y ? 1 : -1) * 8;
  return `M${side(a)},${y} H${track - sign * 8} Q${track},${y} ${track},${y + bend} V${end - bend} Q${track},${end} ${track - sign * 8},${end} H${side(b) + sign * 4}`;
}
