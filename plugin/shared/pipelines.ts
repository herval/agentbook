// Plain data across the machine boundary. Identifiers come from the OFS tree. A run
// carries a snapshot so an old map never borrows labels or edges from a new revision.
import { nextUtc } from "./cron.ts";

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
  // Whether its steps change files and run commands (`x-agentbook-mode: auto`): its thread runs in Auto. Without it they
  // read and report, in Plan mode.
  edits?: true;
  runner?: string;
  secrets: string[];
};
// What starts a workflow by itself: an automation with a schedule, and the input it gives. `name`: when it has one of its
// own. `needs`: what keeps it from being turned on here.
export type PipelineAutomation = { id: string; name?: string; file: string; crons: string[]; input: string; needs: string[] };
// One its owner turned on for a checkout, as that machine tells the page. `crons`: by the newest commit that has it there.
// `last`: the newest start, by when it was due: its run, or why there's none, `skipped` while the run before was still
// open (`run` is that one).
export type PipelineSchedule = { crons: string[]; agents: Record<string, string>; next: string; last?: PipelineStart };
export type PipelineStart = { at: string; run?: string; skipped?: boolean; error?: string };
export type PipelineSource = { path: string; revision: string };
// `edit`: the workflow at `path`, in its editor. `make`: a new one, from the template of that name, or "" to pick one.
export type PipelinePage = { workspace?: string; machine?: string; folder?: string; path?: string; run?: string; history?: boolean; edit?: boolean; make?: string };

// A machine can recover a run before the account has reconnected. In that
// case the workspace link lets the page resolve the owner after sign-in.
export function pipelineLink(username: string | null, { workspace, machine, folder, path, run, history, edit, make }: PipelinePage) {
  const q = new URLSearchParams();
  if (username && workspace) q.set("workspace", workspace);
  if (machine) q.set("machine", machine);
  if (folder) q.set("folder", folder);
  if (path) q.set("path", path);
  if (run) q.set("run", run);
  if (history) q.set("view", "runs");
  else if (edit) q.set("view", "edit");
  else if (make != null) q.set("view", "new");
  if (make) q.set("from", make);
  const base = username ? `#/people/${encodeURIComponent(username)}/pipelines` : `#/workspaces/${encodeURIComponent(workspace)}/pipelines`;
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
  // The agents its steps need, each once.
  harnesses?: string[];
  // Of the files the definition was read from.
  digest?: string;
  // When its schedules that are on start it (PipelineAutomation.crons).
  crons?: string[];
};
export type Pipeline = PipelineCard & {
  graph?: PipelineScope;
  automations?: PipelineAutomation[];
  team: PipelineWorker[];
  repositories: string[];
  resources: { kind: string; name: string; file: string; enabled?: boolean }[];
};
export type PipelineCatalog = {
  revision: string;
  pipelines: PipelineCard[];
  more?: boolean;
  // Where an edit is committed: none while no branch is checked out. `repository`: the one a new workflow is for.
  branch?: string;
  repository?: string;
};
export type PipelineStatus = "running" | "waiting" | "failed" | "stopped" | "rejected" | "succeeded";
// A file a step hands over with its result, on its thread too: a picture to approve, a video.
export type PipelineFile = { id: string; name: string };
export type PipelineDecision = { gate: string; rejected?: boolean; answer: string; by: string; at: string };
export type PipelineVisit = {
  stage: string;
  // Who had the step, and the thread: none before a thread registers, nor on a run from before each step had an agent.
  agent?: string;
  post?: string;
  started: string;
  reported?: string;
  finished?: string;
  result?: string;
  files?: PipelineFile[];
  error?: string;
  decisions: PipelineDecision[];
  edge?: number;
  reason?: string;
};
export type PipelineSummary = PipelineSource & {
  id: string;
  name: string;
  // The automation whose schedule started it.
  automation?: string;
  // The current step's, and that agent's thread.
  agent: string;
  post?: string;
  input: string;
  status: PipelineStatus;
  // The current step, and what that's called.
  stage: string;
  step?: string;
  started: string;
  updated: string;
  version: number;
};
export type PipelineRun = PipelineSummary & {
  definition: Pipeline;
  // The agent each worker runs as, by the worker's id. A run from before that has one agent for all of them.
  agents?: Record<string, string>;
  visits: PipelineVisit[];
  error?: string;
};
// `message`: the one that gave the step to a thread that was there already. `released`: when that thread took it, which
// the outbox forgets after an hour and a step can outlast.
export type PipelineRecord = PipelineRun & { root: string; workspace: string; lid: string; turnRequested: string; message?: string; released?: string };
// A schedule as its machine keeps it: who turned it on, in which workspace, and what for. `revision`: the commit it was
// last read from. `digest`: of the files its owner turned it on for, where a step in them changes files (Pipeline.digest).
export type PipelineScheduleRecord = PipelineSchedule & {
  digest?: string;
  id: string; root: string; workspace: string; path: string; automation: string;
  name: string; revision: string; agent: string; by: string; since: string;
};
export function summary({ definition, agents, visits, lid, root, workspace, turnRequested, message, released, error, ...s }: PipelineRecord): PipelineSummary {
  return { ...s, step: stageTitle(definition.graph, s.stage), input: s.input.slice(0, 220) };
}
export type PipelineAction = "approve" | "reject" | "retry" | "stop";
export type PipelineCheckout = {
  machine: string;
  folder: string;
  root: string;
  online: boolean;
  // `page`: its id on the page, where another machine can have an agent of the same id.
  agents: { id: string; name: string; harness: string; page: string }[];
};
export const PIPELINE_LIMIT = 24;
// The most files a step hands over with its result.
export const PIPELINE_FILES = 12;
// What a step or an approval is called where it has only the key the file knows it by.
export const title = (id: string) => id.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
export function stageTitle(scope: PipelineScope | undefined, id: string) {
  const name = scope?.stages.find((s) => s.id === id)?.name;
  return !name || name === id ? title(id) : name;
}
// The harnesses a step can name: agents that Plan mode keeps from changing files where a step only reads, and that
// report a step from there.
export const PIPELINE_HARNESSES: readonly string[] = ["claude-code", "codex"];
// The workers that have a step, in the steps' order. A foreman with none routes nothing here, so needs no agent.
export function stepWorkers({ graph, team }: Pipeline): PipelineWorker[] {
  return [...new Set((graph?.stages || []).map((s) => s.worker))].flatMap((id) => team.find((w) => w.id === id) || []);
}
// Whether any step of it changes files.
export const changesFiles = (p: Pipeline) => stepWorkers(p).some((w) => w.edits);
export const firstStage = ({ graph }: Pipeline) => graph?.stages.find((s) => s.id === graph.start[0]?.stage);
export const lastVisit = (run: PipelineRun) => run.visits.at(-1)!;
export const stepName = (run: PipelineRun, id = run.stage) => stageTitle(run.definition.graph, id);
export const runStage = (run: PipelineRun, id = run.stage) => run.definition.graph!.stages.find((s) => s.id === id)!;
export const workerOf = (run: PipelineRun, stage = run.stage) => run.definition.team.find((w) => w.id === runStage(run, stage).worker)!;
// Where to say something about a run: the current step's thread, or the last one with a step while the next has none.
export const runPost = (run: PipelineRun) => run.post || run.visits.findLast((v) => v.post)?.post;
export const pendingGate = (run: PipelineRun) => run.status === "waiting" ? runStage(run).gates[lastVisit(run).decisions.length] : undefined;

const NICKNAMES: Record<string, string> = {
  "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *", "@monthly": "0 0 1 * *", "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@hourly": "0 * * * *",
};
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const numbered = (field: string, names: string[], first: number) =>
  field.toLowerCase().replace(/[a-z]+/g, (name) => names.includes(name) ? String(names.indexOf(name) + first) : name);
// An OFS schedule: five fields in UTC, a name for some ("@daily"), or how often ("@every 1h30m"), from a minute to a year.
export function cronOf(text: string): { expr: string } | { everyMs: number } {
  const expr = text.trim().split(/\s+/).join(" ");
  const length = /^@every ((?:\d+(?:\.\d+)?[hms])+)$/.exec(expr)?.[1];
  if (length) {
    const units: Record<string, number> = { h: 3600e3, m: 60e3, s: 1e3 };
    const ms = [...length.matchAll(/([\d.]+)([hms])/g)].reduce((n, [, count, unit]) => n + Number(count) * units[unit], 0);
    if (ms >= 60e3 && ms <= 366 * 864e5) return { everyMs: ms };
  }
  const [min, hour, day, month, weekday] = (NICKNAMES[expr] || expr).replaceAll("?", "*").split(" ");
  return { expr: weekday ? [min, hour, day, numbered(month, MONTHS, 1), numbered(weekday, DAYS, 0)].join(" ") : expr };
}
// The first start after `from` of a workflow with these schedules, or null when none can be read.
export function nextStart(crons: string[], from = Date.now()): string | null {
  const times = crons.map((text) => {
    const cron = cronOf(text);
    return "everyMs" in cron ? new Date(from + cron.everyMs).toISOString() : nextUtc(cron.expr, from);
  });
  return times.filter(Boolean).sort()[0] || null;
}
