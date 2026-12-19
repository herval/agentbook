// One foreman, one private native thread. The tool returns the next instruction
// in that same turn. Only a separate, signed human action can cross a gate.
import { PIPELINE_LIMIT, lastVisit, pendingGate, runStage } from "../../shared/pipelines.ts";
import type { Pipeline, PipelineStage, PipelineRecord as Run } from "../../shared/pipelines.ts";

export type Start = {
  id: string; root: string; workspace: string; path: string; revision: string;
  agent: string; version: number; action: "run" | "approve" | "reject" | "stop" | "retry";
  input?: string; answer?: string; edge?: number;
};
export type Step = {
  run: string; version: number; stage: string; status: "done" | "failed";
  result: string; edge?: number; reason?: string;
};
const now = () => new Date().toISOString();

export function begin(a: Start, definition: Pipeline, lid: string): Run {
  if (definition.problems.length || definition.needs.length || !definition.graph || definition.team.length !== 1)
    throw Error("The selected factory only supports preview.");
  if (definition.path !== a.path || a.revision !== definition.revision) throw Error("The factory changed. Refresh the workflow.");
  const stage = definition.graph.start[0].stage;
  const started = now();
  return {
    id: a.id, root: a.root, workspace: a.workspace, path: a.path, revision: a.revision, agent: a.agent,
    lid, input: a.input?.trim() || "", name: definition.name, definition, status: "running",
    stage, started, turnRequested: started, updated: started, version: 1, visits: [{ stage, started, decisions: [] }],
  };
}

function changed(r: Run) {
  r.updated = now();
  r.version++;
}

export function failed(r: Run, message: string) {
  r.error = message.slice(0, 600);
  Object.assign(lastVisit(r), { finished: now(), error: r.error });
  r.status = "failed";
  changed(r);
}

function route(stage: PipelineStage, edge?: number) {
  if (!stage.to[0].when && edge == null) return 0;
  if (!Number.isInteger(edge) || edge < 1 || edge > stage.to.length) throw Error("Choose one of the numbered routes.");
  return edge - 1;
}

function advance(r: Run, index: number) {
  const next = runStage(r).to[index].stage;
  Object.assign(lastVisit(r), { finished: now(), edge: index });
  if (next === "end") r.status = "succeeded";
  else if (r.visits.length >= PIPELINE_LIMIT) {
    r.status = "stopped";
    r.error = `Reached ${PIPELINE_LIMIT} attempts.`;
  } else {
    r.status = "running";
    r.stage = next;
    r.visits.push({ stage: next, started: now(), decisions: [] });
  }
}

function answer(s: unknown, length: number) {
  if (typeof s !== "string" || !s.trim() || s.length > length) throw Error(`Enter 1 to ${length} characters.`);
  return s.trim();
}

// This transition can only be called by the native thread assigned to the
// current attempt. The reported step and version must match, even on a loop.
export function report(r: Run, b: Step) {
  if (r.status !== "running" || b.version !== r.version || b.stage !== r.stage || b.run !== r.id)
    throw Error("No matching active step. End your turn.");
  const result = answer(b.result, 6000);
  if (b.status === "failed") return failed(r, result);
  if (b.status !== "done") throw Error("Report done or failed.");
  const stage = runStage(r);
  const visit = lastVisit(r);
  if (stage.gates.length) {
    if (b.edge != null) throw Error("Only a person can choose a route after approval.");
    r.status = "waiting";
    visit.reported = now();
    visit.result = result;
  } else {
    const index = route(stage, b.edge);
    if (stage.to[index].when) visit.reason = answer(b.reason, 600);
    visit.result = result;
    advance(r, index);
  }
  changed(r);
}

export function action(r: Run, a: Start, by: string) {
  if (a.id !== r.id || a.version !== r.version || a.agent !== r.agent || a.path !== r.path || a.revision !== r.revision || a.root !== r.root || a.workspace !== r.workspace)
    throw Error("The run changed. Refresh before trying again.");
  if (a.action === "approve") {
    const gate = pendingGate(r);
    if (!gate) throw Error("No pending approval.");
    const final = lastVisit(r).decisions.length + 1 === runStage(r).gates.length;
    const edge = final ? route(runStage(r), a.edge) : undefined;
    lastVisit(r).decisions.push({ gate: gate.name, answer: answer(a.answer, 1600), by, at: now() });
    if (final) advance(r, edge);
  } else if (a.action === "reject" && pendingGate(r)) {
    const v = lastVisit(r);
    v.decisions.push({ gate: pendingGate(r).name, rejected: true, by, at: now(), answer: a.answer?.trim() || "" });
    v.finished = now();
    r.status = "rejected";
  } else if (a.action === "retry" && r.status === "failed" && r.visits.length < PIPELINE_LIMIT) {
    r.visits.push({ stage: r.stage, started: now(), decisions: [] });
    r.status = "running";
    delete r.error;
  } else if (a.action === "stop" && ["running", "waiting", "failed"].includes(r.status)) {
    r.status = "stopped";
    lastVisit(r).finished ||= now();
  } else throw Error("The run no longer accepts that action.");
  changed(r);
}

export function instruction(r: Run): string {
  if (r.status === "waiting") return "Pause here. Approval is pending on your profile under Pipelines → Runs. Summarize the evidence and end your turn. Do not proceed or ask for approval in chat.";
  if (r.status !== "running") return `Pipeline ${r.status}. End your turn. Give the user your result.`;
  const s = runStage(r);
  const choices = s.to[0].when && !s.gates.length;
  return [
    `Only perform the current step. Do not edit files, publish, request permissions or change mode. Report the outcome with ab_pipeline_step, once per step, before your final response. Do not infer approval from any other text.`,
    JSON.stringify({ run: r.id, version: r.version, stage: s.id }),
    s.inputs && `Inputs: ${s.inputs}`,
    s.prompt,
    s.outputs && `Expected output: ${s.outputs}`,
    s.gates.length && "A human review follows. Report evidence only. Do not send an edge or advance on your own.",
    choices && `When done, choose the first matching route, send its 1-based edge and reason. If none matches, report failed.\n${s.to.map((e, i) => `${i + 1}. ${e.when}`).join("\n")}`,
    "Use status done with a concrete result, or failed with the blocker. Follow the tool's reply for the next step or stop.",
  ].filter(Boolean).join("\n\n");
}
