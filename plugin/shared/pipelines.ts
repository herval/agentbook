// Plain data across the machine boundary. A pipeline is kept in the page's database (saved-pipelines.ts), and a run
// carries a copy of the version it started, so an old map never borrows labels or edges from a newer one.
import { nextUtc } from "./cron.ts";
import { RUNTIMES, capsOf, isRuntimeId } from "./runtimes.ts";
import type { Mode } from "./runtimes.ts";
import type { FormField, FormValue, RoutineReach } from "./types.ts";

export type PipelineEdge = { stage: string; when?: string };
export type PipelineGate = { name: string; prompt: string; outputs: string; when?: string };
export type FlowFields = {
  worktree?: true;
  script?: { code: string; reach: RoutineReach; timeout?: number; dashboard?: { page: string; keeps: string[] } };
  approval?: true;
  decide?: { connector: string };
  outputType?: "json" | "boolean" | "number";
  inputKey?: string;
  inputFrom?: string;
};
export const localStep = (s: FlowFields) => !!(s?.script || s?.approval || s?.decide);
export const writesFolder = (s: FlowFields, mode?: string) =>
  !s.approval && !s.decide && (s.script ? !!(s.script.reach.commands.length || s.script.reach.tools.length) : mode !== "plan");
export const needsFlows = (p?: Pipeline) => !!p?.graph.stages.some((s) => s.worktree || localStep(s) || s.outputType || s.inputKey || s.inputFrom);
export type PipelineStage = FlowFields & {
  id: string;
  name: string;
  worker: string;
  description?: string;
  inputs?: string;
  outputs?: string;
  prompt?: string;
  gates: PipelineGate[];
  to: PipelineEdge[];
};
export type PipelineScope = { worker: string; start: PipelineEdge[]; stages: PipelineStage[] };
export type PipelineWorker = {
  id: string;
  lead: boolean;
  description?: string;
  instructions: string;
  harness: string;
  model: string;
  // How hard that thinks, where it isn't the agent's own default.
  effort?: string;
  // What its steps may do without asking (`x-agentbook-mode`): in Plan they read and report, in the others they can change
  // files and run commands. `edits` is any but Plan, which is all that a run from before the file could say more has, and
  // all that an older page knows.
  mode?: Mode;
  edits?: true;
};
// What a step runs on: an agent's app, its model, how hard that thinks and what the step may do without asking.
export type PipelineHow = { harness: string; model: string; effort?: string; mode: Mode };
export const modeOf = (w: Pick<PipelineWorker, "edits" | "mode">): Mode => w.mode || (w.edits ? "auto" : "plan");
export const howOf = (w: PipelineWorker): PipelineHow => ({ harness: w.harness, model: w.model, ...(w.effort ? { effort: w.effort } : {}), mode: modeOf(w) });
// What starts a workflow by itself: an automation with a schedule, and the input it gives. `name`: when it has one of its
// own. `needs`: what keeps it from being turned on here.
export type PipelineAutomation = { id: string; name?: string; crons: string[]; input: string; needs: string[] };
// One its owner turned on in a checkout, as that machine tells the page: whose it is (SavedPipeline), the version it
// starts, and when it starts next. `last`: the newest start, by when it was due: its run, or why there's none, `skipped`
// while the run before was still open (`run` is that one).
export type PipelineSchedule = { pipeline: string; v: number; root: string; automation: string; crons: string[]; next: string; last?: PipelineStart };
export type PipelineStart = { at: string; run?: string; skipped?: boolean; error?: string };
// `pipeline`: one of them, where it's changed. `path`: the same by its file in the repository, as links from before
// agentbook kept pipelines have it. `make`: a new one, from the template of that name, or "" to pick one.
export type PipelinePage = { workspace?: string; machine?: string; folder?: string; pipeline?: string; path?: string; run?: string; history?: boolean; make?: string };

// A machine can recover a run before the account has reconnected. In that
// case the workspace link lets the page resolve the owner after sign-in.
export function pipelineLink(username: string | null, { workspace, machine, folder, pipeline, path, run, history, make }: PipelinePage) {
  const q = new URLSearchParams();
  if (username && workspace) q.set("workspace", workspace);
  if (machine) q.set("machine", machine);
  if (folder) q.set("folder", folder);
  if (pipeline) q.set("pipeline", pipeline);
  if (path) q.set("path", path);
  if (run) q.set("run", run);
  if (history) q.set("view", "runs");
  else if (make != null) q.set("view", "new");
  if (make) q.set("from", make);
  const base = username ? `#/people/${encodeURIComponent(username)}/pipelines` : `#/workspaces/${encodeURIComponent(workspace)}/pipelines`;
  return base + (q.size ? "?" + q : "");
}

// What a run does: its steps, who's told what, and what starts it by itself.
export type Pipeline = {
  name: string;
  description?: string;
  graph: PipelineScope;
  team: PipelineWorker[];
  automations?: PipelineAutomation[];
};
// One a checkout's newest commit has, to import. `problems`: what's wrong in its files. `needs`: what they ask for that
// isn't here. `digest`: of what's in those files, which `commit` was the last to change, at `at`. `about`: Git can't say
// which commit that was there, only one that had them by then.
export type FoundPipeline = {
  path: string;
  name: string;
  description?: string;
  stages: number;
  problems: string[];
  needs: string[];
  digest?: string;
  commit?: string;
  at?: string;
  about?: true;
  subject?: string;
};
export type PipelineCatalog = { revision: string; branch?: string; pipelines: FoundPipeline[]; more?: boolean };
// One a workspace's checkouts have, from the one with the newest: where that is, the pipeline it was imported as, if it
// was, and whether it's newer than what was imported. Without `at` where no checkout's Git can say.
export type PipelineToImport = Omit<FoundPipeline, "about"> & { machine: string; folder: string; branch?: string; id?: string; newer?: true; generation?: number };
// One that's kept, as the list draws it: the version in use, by its number and its id, its first step and all of them, each
// with the kind of agent it needs, and what the first asks for. `picks`: which agent has a step, by the machine's name and
// the step's id. `on`: its schedules that are on, wherever.
export type RowStep = CourseStep & { harness: string };
export type PipelineRow = {
  id: string;
  generation?: number;
  archived?: boolean;
  away?: boolean;
  feed?: boolean;
  workspace: string;
  name: string;
  v: number;
  live: string;
  path?: string;
  start: string;
  steps: RowStep[];
  asks?: string;
  picks?: Record<string, Record<string, string>>;
  on: PipelineOn[];
  // Its newest run.
  last?: PipelineLast;
};
export type PipelineOn = Omit<PipelineSchedule, "pipeline" | "root"> & { machine: string; folder: string };
export type PipelineLast = { id: string; thread: string; status: PipelineStatus; updated: string; machine: string; folder?: string };
export type PipelineStatus = "running" | "waiting" | "failed" | "stopped" | "rejected" | "succeeded" | "replaced" | "skipped";
// A file a step hands over with its result, on its thread too: a picture to approve, a video. `path`: where the step has
// it on its machine, which only that machine is told.
export type PipelineFile = { id: string; name: string; path?: string };
// `to`: the step it was sent back to, rather than on. `rejected`: it ended the run, as a no did before there was a way back.
export type PipelineDecision = { gate: string; to?: string; rejected?: boolean; answer: string; answers?: FormValue[]; by: string; at: string };
export type PipelineVisit = {
  stage: string;
  // The options this visit offered for its person's next approval. Never a decision or a route.
  fields?: FormField[];
  // Private checked value. Only the summary is projected onto a shared thread.
  output?: unknown;
  decision?: import("./flow-steps.ts").Choice;
  // Only this flag is published. The candidate changes stay on the machine.
  saved?: true;
  // Home state the owner reviewed before resending a conflicted visit.
  deliveryBase?: string;
  log?: string;
  // What its person wrote as they had it tried again.
  said?: string;
  // Who had the step, and the thread: none before a thread registers, nor on a run from before each step had an agent.
  agent?: string;
  post?: string;
  // What it ran on, where that had been changed for this run.
  how?: PipelineHow;
  started: string;
  reported?: string;
  finished?: string;
  result?: string;
  widgetVersion?: number;
  files?: PipelineFile[];
  // Why it failed, and whether its agent said so itself, rather than this machine.
  error?: string;
  told?: boolean;
  decisions: PipelineDecision[];
  edge?: number;
  reason?: string;
};
export type PipelineSummary = {
  id: string;
  // An occurrence that started no steps has no thread or retry action.
  noStart?: string;
  replaces?: string;
  replacedBy?: string;
  name: string;
  // Which pipeline's it is, and which version of that. One from before agentbook kept pipelines has its file, and the
  // commit that was read from.
  pipeline?: string;
  v?: number;
  path?: string;
  revision?: string;
  // The thread that stands for all of the run, with one under it for each step. A run from before that has none: there
  // each worker has one thread, for all of its steps.
  thread?: string;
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
  // The agent each step runs as, by the step's id. On a run with no thread of its own it's each worker's, by that one's
  // id, and on one from before that there are none: one agent has all of them.
  agents?: Record<string, string>;
  // What a step runs on in this run alone, by the step's id, where its person changed that.
  changed?: Record<string, PipelineHow>;
  visits: PipelineVisit[];
  error?: string;
};
// `message`: the one that gave the step to a thread that was there already. `released`: when that thread took it, which
// the outbox forgets after an hour and a step can outlast.
export type FlowTree = { cwd: string; git: string; branch: string; commit: string; key: string };
export type KeptTree = { id: string; branch: string; thread?: string; at: string; files?: number; commits?: number; snapshot?: string; reason?: string };
export type DiscardTree = Pick<KeptTree, "id" | "branch" | "snapshot">;
export type KeptTrees = { targets: { machine: string; folder: string; trees: KeptTree[]; error?: string }[] };
export type PipelineRecord = PipelineRun & {
  // Only the owner’s words from a manual request, without quoted passages.
  own?: string;
  root: string; workspace: string; lid: string; turnRequested: string; message?: string; released?: string;
  baseCommit?: string; tree?: FlowTree; waitingFor?: string; treeFrom?: number;
};
// A schedule as its machine keeps it: who turned it on, in which workspace, and what it starts, which is exactly what they
// signed, with the agent of each step, by the step's id (`agent` has the first). One from before agentbook kept pipelines
// has no `definition`, and its file's path as `pipeline`: it starts nothing.
export type PipelineScheduleRecord = PipelineSchedule & {
  // A local permission prompt can outlive a tick. A crash consumes the claim once.
  claim?: string;
  id: string; workspace: string; name: string; input: string; definition?: Pipeline; agent: string; agents: Record<string, string>; by: string; since: string;
};
export function summary({ own, definition, agents, changed, visits, lid, root, workspace, turnRequested, message, released, error, tree, baseCommit, waitingFor, treeFrom, ...s }: PipelineRecord): PipelineSummary {
  return { ...s, step: stageTitle(definition.graph, s.stage), input: s.input.slice(0, 220) };
}
// "back": to a step that ran before, from an approval. "change": what a step runs on, for this run.
export type PipelineAction = "approve" | "reject" | "back" | "retry" | "stop" | "change";
// What the page reads of them. `same`: the workspace that stands for those that are the same one, which a pipeline's row
// names. `versions`: how many are kept. `unread`: the checkouts that couldn't be read, and why.
export type PipelineList = { blocked?: string; workspaces: { id: string; name: string; same: string; checkouts: PipelineCheckout[] }[]; pipelines: PipelineRow[]; machines?: PipelineCheckout[] };
export type PipelineWhole = { pipeline: PipelineRow & { definition: Pipeline; versions: number }; workspace: { id: string; name: string }; checkouts: PipelineCheckout[] };
export type PipelinesFound = { found: PipelineToImport[]; unread: { machine: string; root: string; error: string }[] };
// Runs, newest first, a page at a time. `next`: where the one after it begins.
export type PipelineRunsPage<R extends PipelineSummary = PipelineSummary> = { runs: R[]; next?: string };
// A machine's, each with the checkout it's in.
export type PipelineRunAt = PipelineSummary & { workspace: string; machine: string; folder: string };
export type PipelineRuns = PipelineRunsPage<PipelineRunAt> & Pick<PipelinesFound, "unread">;
// The pages of several checkouts as one, with a run that two of them have once. Each is in the order of (updated, id), so
// one cursor does for all of them, but never past what one of them has loaded, even where another's page is shorter.
export function mergeRuns<R extends PipelineSummary>(pages: PipelineRunsPage<R>[]): PipelineRunsPage<R> {
  const at = (r: R) => `${r.updated}/${r.id}`;
  const runs = pages.flatMap((p) => p.runs).sort((a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0)).filter((r, i, all) => !i || at(r) !== at(all[i - 1]));
  let next = runs.length > 50 ? at(runs[49]) : undefined;
  for (const p of pages) if (p.next && (!next || p.next > next)) next = p.next;
  return next ? { runs: runs.filter((r) => at(r) >= next), next } : { runs };
}
export type PipelineCheckout = {
  deciders?: { id: string; name: string }[];
  machine: string;
  folder: string;
  root: string;
  online: boolean;
  // `harness`: what a pipeline's file calls it (harnessOf). `page`: its id on the page, where another machine can have an
  // agent of the same id.
  agents: { id: string; name: string; harness: string; page: string }[];
  // Its agentbook-cli is from before agentbook kept pipelines, and runs none of these.
  older?: true;
  flows?: boolean;
  git?: boolean;
};

// Manual starts in Flows and the @ picker must agree on the account for
// each step. Never replace a missing account with another of the same kind.
export function agentForStep(source: PipelineCheckout, harness: string, picked?: string) {
  const like = source.agents.filter((a) => a.harness === harness);
  const changed = source.agents.some((a) => a.id === picked && a.harness !== harness);
  return picked && !changed ? like.find((a) => a.id === picked) : like[0];
}

// agentbook's own agent on a machine: the runs' threads are its (RUNTIMES.pipeline).
export const PIPELINE_AGENT = "pipeline";
// A run as its thread carries it, so the thread shows it wherever it does, with its machine off too. Whoever sees the
// thread sees this, so it doesn't have what the steps are told, nor where they work.
export type CourseStep = { stage: string; name: string; agent: string | null; model?: string; effort?: string; mode?: Mode; gates: string[]; to: PipelineEdge[]; worktree?: true; kind?: "code" | "approval" | "decide" };
export type CourseVisit = {
  stage: string;
  saved?: true;
  agent?: string | null;
  post?: string;
  started: string;
  reported?: string;
  finished?: string;
  edge?: number;
  error?: string;
  told?: boolean;
  // Its approvals' answers. What a person wrote with one is a message of the thread's (runMessage).
  decisions: { gate: string; by: string; at: string; to?: string; rejected?: true }[];
};
export type PipelineCourse = {
  waitingFor?: string;
  worktree?: string;
  replaces?: string;
  replacedBy?: string;
  // The run, and what it's one of, as its machine and its workspace know them: only its owner's page has these.
  run?: string;
  workspace?: string;
  folder?: string;
  pipeline?: string;
  v?: number;
  path?: string;
  revision?: string;
  name: string;
  automation?: string;
  status: PipelineStatus;
  version: number;
  stage: string;
  start: string;
  stages: CourseStep[];
  visits: CourseVisit[];
  error?: string;
};
// `w`: what it runs on.
const courseStep = (graph: PipelineScope, s: PipelineStage, agent: string | undefined, w: PipelineWorker): CourseStep => {
  const { model, effort, mode } = howOf(w);
  return {
    stage: s.id, name: stageTitle(graph, s.id).slice(0, 80), agent: agent || null, ...(model ? { model } : {}), ...(effort ? { effort } : {}), mode,
    ...(s.worktree ? { worktree: true } : {}), ...(s.script ? { kind: "code" } : s.approval ? { kind: "approval" } : s.decide ? { kind: "decide" } : {}),
    gates: s.gates.map((g) => title(g.name).slice(0, 80)),
    to: s.to.map((e) => ({ stage: e.stage, ...(e.when ? { when: cut(e.when.trim(), 160) } : {}) })),
  };
};
// What the list draws of a pipeline, which has no room for what each route is for.
export function rowOf(p: Pipeline): Pick<PipelineRow, "start" | "steps" | "asks"> {
  const first = firstStage(p)!;
  const asks = first.inputs?.trim().slice(0, 400);
  return {
    start: first.id, ...(asks ? { asks } : {}),
    steps: p.graph.stages.map((s) => {
      const w = p.team.find((x) => x.id === s.worker)!;
      const step = courseStep(p.graph, s, undefined, w);
      return { ...step, harness: w.harness, to: step.to.map(({ stage }) => ({ stage })) };
    }),
  };
}
// As big as one gets on its thread (protocol.ts).
export const COURSE_BYTES = 64 * 1024;
// A text's start, where there's no room for the rest.
export const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
export function courseOf(r: PipelineRun & { workspace: string; waitingFor?: string; tree?: FlowTree }, folder?: string): PipelineCourse {
  const c: PipelineCourse = {
    run: r.id, workspace: r.workspace, ...(folder ? { folder } : {}),
    ...(r.replaces ? { replaces: r.replaces } : {}), ...(r.replacedBy ? { replacedBy: r.replacedBy } : {}),
    ...(r.waitingFor ? { waitingFor: r.waitingFor } : {}), ...(r.tree ? { worktree: r.tree.branch } : {}),
    ...(r.pipeline ? { pipeline: r.pipeline, v: r.v } : { path: r.path, revision: r.revision }),
    name: r.name, ...(r.automation ? { automation: r.automation } : {}), status: r.status, version: r.version,
    stage: r.stage, start: firstStage(r.definition)!.id, ...(r.error ? { error: cut(r.error, 400) } : {}),
    stages: r.definition.graph.stages.map((s) => courseStep(r.definition.graph, s, stepAgent(r, s.id), workerOf(r, s.id))),
    visits: r.visits.map(({ stage, agent, post, started, reported, finished, edge, error, told, decisions, saved }) => ({
      ...(saved ? { saved } : {}),
      stage, ...(agent ? { agent } : {}), ...(post ? { post } : {}), started, ...(reported ? { reported } : {}), ...(finished ? { finished } : {}),
      ...(edge != null ? { edge } : {}), ...(error ? { error: cut(error, 400) } : {}), ...(told ? { told } : {}),
      decisions: decisions.map(({ gate, by, at, to, rejected }) => ({ gate: title(gate).slice(0, 80), by, at, ...(to ? { to } : {}), ...(rejected ? { rejected } : {}) })),
    })),
  };
  // Many steps with many routes: the routes go without their conditions, which the row has no room for then.
  if (JSON.stringify(c).length > COURSE_BYTES - 4096) for (const s of c.stages) s.to = s.to.map(({ stage }) => ({ stage }));
  return c;
}
// What anyone but its owner reads of a step this machine ended: why can name a folder, an agent or an address of theirs.
export const NO_RESULT = "Ended without a result.";
// What of a run a message on its thread is, by the message's id: what it started with, what a step handed over or failed
// on (`visit`: which of the run's), what a person wrote as they had that one tried again, or with an approval (`gate`:
// which of the step's).
export type RunPart = { what: "input" | "step" | "failed" | "again" | "answer"; visit?: number; gate?: number };
export const runMessage = (run: string, what: RunPart["what"], ...at: number[]) => [run, what, ...at].join("-");
export function runPart(message: string): RunPart | null {
  const m = /-(input|step|failed|again|answer)(?:-(\d+))?(?:-(\d+))?$/.exec(message);
  return m && { what: m[1] as RunPart["what"], ...(m[2] ? { visit: Number(m[2]) } : {}), ...(m[3] ? { gate: Number(m[3]) } : {}) };
}
// The question a run asks at an approval, under a key of the run as it is then: an answer to an earlier one shows as that.
export const RUN_ASKS = "pipeline:";
export const runAsks = (r: Pick<PipelineRun, "id" | "version">) => `${RUN_ASKS}${r.id}:${r.version}`;
// An attached question uses the current visit. A separate approval reviews the
// last completed handoff, skipping retries that didn't produce a result.
export function choiceSource<T extends { stage: string; edge?: number }>(visits: T[], approval: boolean) {
  return approval ? visits.slice(0, -1).findLast((v) => v.edge != null) : visits.at(-1);
}
// Returning to the step that made the proposals asks for another round. The
// two-route case has just one way forward, so the UI can name the next step.
export function choiceRoutes(source: string | undefined, to: PipelineEdge[]) {
  const back = to.flatMap((e, i) => e.stage === source ? [i] : []);
  if (!back.length || back.length === to.length) return;
  return { back, pair: to.length === 2 ? { again: back[0], forward: 1 - back[0] } : undefined };
}
export type RunChoice = { label: string; action: "approve" | "back" | "stop" | "reject"; edge?: number; to?: string };
export const sendBack = (r: PipelineRun, to: string) => `Send back to ${stepName(r, to)}`;
// Its answers, wherever that question shows: yes, one for each way on where the step has several and this is its last
// approval; or no, back to the step it's about. The run's own thread has every step to send it back to, and every way on
// where they're more than a question takes.
const QUESTION_TAKES = 8;
export function runChoices(r: PipelineRun): RunChoice[] {
  const { gates, to } = runStage(r);
  const picks = to[0].when && lastVisit(r).decisions.length + 1 === gates.length;
  return [
    ...(picks ? to.map((e, i): RunChoice => ({ label: e.when!.trim().slice(0, 200), action: "approve", edge: i + 1 })) : [{ label: "Approve", action: "approve" } as const]).slice(0, QUESTION_TAKES - 1),
    runStage(r).approval ? { label: "Reject", action: "reject" } :
      workVisits(r) < PIPELINE_LIMIT ? { label: sendBack(r, r.stage), action: "back", to: r.stage } : { label: "Stop the run", action: "stop" },
  ];
}

export const PIPELINE_LIMIT = 24;
export const workVisits = (r: PipelineRun) => r.visits.filter((v) => !runStage(r, v.stage).approval).length;
// The most files a step hands over with its result.
export const PIPELINE_FILES = 12;
// What a step or an approval is called where it has only the key the file knows it by.
export const title = (id: string) => id.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
export function stageTitle(scope: PipelineScope | undefined, id: string) {
  const name = scope?.stages.find((s) => s.id === id)?.name;
  return !name || name === id ? title(id) : name;
}
// The kinds of agent a step can have: they work in the checkout, and report with agentbook's tools.
export const PIPELINE_KINDS: readonly string[] = ["claude-code", "codex", "antigravity", "grok", "dsh", "hermes", "acp"];
// Those that can be asked for a change to a pipeline: Plan mode keeps them from touching the files, and lets them hand that
// over. The first there is on a machine is asked.
export const ASKED: readonly string[] = ["claude-code", "codex"];
// What a pipeline's file calls a step's agent: the app it runs in. One that runs over ACP goes by the registry's id for
// that app ("opencode"), or by the name it was added with.
export function harnessOf({ kind, name, acp }: { kind: string; name: string; acp?: { registryId?: string } | null }): string {
  if (kind !== "acp") return kind;
  const id = acp?.registryId || name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 36) || "agent";
  return isRuntimeId(id) ? `acp-${id}` : id;
}
const kindOf = (harness: string) => (isRuntimeId(harness) ? harness : "acp");
// Whether a step can name one at all. Any name that isn't a kind of agent here is one that runs over ACP: whether a
// machine has that shows there.
export const takesHarness = (harness: string) => /^[\w.-]{1,40}$/.test(harness) && (!isRuntimeId(harness) || PIPELINE_KINDS.includes(harness));
export const harnessName = (harness: string) => (isRuntimeId(harness) ? RUNTIMES[harness].name : title(harness));
// The modes its agents have. One over ACP says which of them it has, once it's here.
export const harnessModes = (harness: string): readonly Mode[] => capsOf(kindOf(harness)).modes;
// The mode closest to one that was picked, of those an agent has: never more than was picked, unless it has no less.
const LEAST_FIRST: readonly Mode[] = ["plan", "ask", "auto", "full"];
export function nearMode(mode: Mode, modes: readonly Mode[]): Mode {
  const own = LEAST_FIRST.filter((m) => modes.includes(m));
  return own.findLast((m) => LEAST_FIRST.indexOf(m) <= LEAST_FIRST.indexOf(mode)) || own[0] || "ask";
}
// The workers that have a step, in the steps' order. A foreman with none routes nothing here, so needs no agent.
export function stepWorkers({ graph, team }: Pipeline): PipelineWorker[] {
  return [...new Set(graph.stages.map((s) => s.worker))].flatMap((id) => team.find((w) => w.id === id) || []);
}
export const firstStage = ({ graph }: Pipeline) => graph.stages.find((s) => s.id === graph.start[0]?.stage);
export const lastVisit = (run: PipelineRun) => run.visits.at(-1)!;
export const stepName = (run: PipelineRun, id = run.stage) => stageTitle(run.definition.graph, id);
export const runStage = (run: PipelineRun, id = run.stage) => run.definition.graph.stages.find((s) => s.id === id)!;
// The worker that has a step, as it is in this run.
export function workerOf(run: PipelineRun, stage = run.stage): PipelineWorker {
  const w = run.definition.team.find((x) => x.id === runStage(run, stage).worker)!;
  const how = run.changed?.[stage];
  return how ? { ...w, effort: undefined, edits: undefined, ...how } : w;
}
// The agent that has a step of a run.
export const stepAgent = (run: PipelineRun, stage = run.stage) => !run.agents ? run.agent : run.agents[run.thread ? stage : runStage(run, stage).worker];
// Where to say something about a run with no thread of its own: the current step's, or the last one with a step while the
// next has none.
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

// Whether a thread has a step of a run, which has a thread of its own. `sessions`: its machine's threads.
export const inRun = ({ sessions }: { sessions: Record<string, { pipeline?: PipelineCourse | null }> }, s?: { started_from?: string | null }): boolean => !!sessions[s?.started_from || ""]?.pipeline;
// Whether a thread's latest turn was a step of a run, whose own thread says what came of that. What you ask the step's
// agent once the step is over is a turn like any other. `sessions`: its machine's threads.
export function stepTurn({ sessions }: { sessions: Record<string, { pipeline?: PipelineCourse | null }> }, s: { id: string; started_from?: string | null; turn_started?: string | null }): boolean {
  const v = s.started_from ? sessions[s.started_from]?.pipeline?.visits.findLast((x) => x.post === s.id) : null;
  const over = v?.reported || v?.finished;
  return !!v && (!over || (s.turn_started || "") <= over);
}
