// Plain data across the machine boundary. Identifiers come from the OFS tree. A run
// carries a snapshot so an old map never borrows labels or edges from a new revision.
export type PipelineEdge = { stage: string; when?: string };
export type PipelineGate = { name: string; prompt: string; outputs: string; when?: string };
export type PipelineStage = {
  id: string;
  name: string;
  worker: string;
  description?: string;
  inputs?: string;
  outputs?: string;
  prompt?: string;
  file?: string;
  gates: PipelineGate[];
  to: PipelineEdge[];
  scope?: PipelineScope;
  extends?: string;
};
export type PipelineScope = { worker: string; start: PipelineEdge[]; stages: PipelineStage[] };
export type PipelineWorker = {
  id: string;
  lead: boolean;
  description?: string;
  instructions: string;
  spawnableBy?: string[];
  harness: string;
  model: string;
  runner?: string;
  secrets: string[];
};
export type PipelineSource = { path: string; revision: string };
export type PipelinePage = { workspace?: string; machine?: string; folder?: string; path?: string; run?: string; history?: boolean };

// A machine can recover a run before the account has reconnected. In that
// case the workspace link lets the page resolve the owner after sign-in.
export function pipelineLink(username: string | null, { workspace, machine, folder, path, run, history }: PipelinePage) {
  const q = new URLSearchParams();
  if (username && workspace) q.set("workspace", workspace);
  if (machine) q.set("machine", machine);
  if (folder) q.set("folder", folder);
  if (path) q.set("path", path);
  if (run) q.set("run", run);
  if (history) q.set("view", "runs");
  const base = username ? `#/people/${encodeURIComponent(username)}/settings/pipelines` : `#/workspaces/${encodeURIComponent(workspace)}/pipelines`;
  return base + (q.size ? "?" + q : "");
}

export type PipelineCard = PipelineSource & {
  name: string;
  description?: string;
  stages: number;
  gates: number;
  workers: number;
  problems: string[];
  needs: string[];
  harness?: string;
  model?: string;
};
export type Pipeline = PipelineCard & {
  graph?: PipelineScope;
  team: PipelineWorker[];
  repositories: string[];
  resources: { kind: string; name: string; file: string; enabled?: boolean }[];
};
export type PipelineCatalog = {
  revision: string;
  pipelines: PipelineCard[];
  more?: boolean;
};
export type PipelineStatus = "running" | "waiting" | "failed" | "stopped" | "rejected" | "succeeded";
export type PipelineDecision = { gate: string; rejected?: boolean; answer: string; by: string; at: string };
export type PipelineVisit = {
  stage: string;
  started: string;
  reported?: string;
  finished?: string;
  result?: string;
  error?: string;
  decisions: PipelineDecision[];
  edge?: number;
  reason?: string;
};
export type PipelineSummary = PipelineSource & {
  id: string;
  name: string;
  agent: string;
  post?: string;
  input: string;
  status: PipelineStatus;
  stage: string;
  started: string;
  updated: string;
  version: number;
};
export type PipelineRun = PipelineSummary & {
  definition: Pipeline;
  visits: PipelineVisit[];
  error?: string;
};
export type PipelineRecord = PipelineRun & { root: string; workspace: string; lid: string; turnRequested: string; message?: string };
export function summary({ definition, visits, lid, root, workspace, turnRequested, message, error, ...s }: PipelineRecord): PipelineSummary {
  return { ...s, input: s.input.slice(0, 220) };
}
export type PipelineAction = "approve" | "reject" | "retry" | "stop";
export type PipelineCheckout = {
  machine: string;
  folder: string;
  root: string;
  online: boolean;
  agents: { id: string; name: string; harness: string }[];
};
export const PIPELINE_LIMIT = 24;
export const lastVisit = (run: PipelineRun) => run.visits.at(-1)!;
export const runStage = (run: PipelineRun) => run.definition.graph!.stages.find((s) => s.id === run.stage)!;
export const pendingGate = (run: PipelineRun) => run.status === "waiting" ? runStage(run).gates[lastVisit(run).decisions.length] : undefined;
