// Plain data across the machine boundary. Identifiers come from the OFS tree. A run
// carries a snapshot so an old map never borrows labels or edges from a new revision.
import { nextUtc } from "./cron.ts";
import { RUNTIMES, capsOf, isRuntimeId } from "./runtimes.ts";
import type { Mode } from "./runtimes.ts";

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
  // How hard that thinks, where it isn't the agent's own default.
  effort?: string;
  // What its steps may do without asking (`x-agentbook-mode`): in Plan they read and report, in the others they can change
  // files and run commands. `edits` is any but Plan, which is all that a run from before the file could say more has, and
  // all that an older page knows.
  mode?: Mode;
  edits?: true;
  runner?: string;
  secrets: string[];
};
// What a step runs on: an agent's app, its model, how hard that thinks and what the step may do without asking.
export type PipelineHow = { harness: string; model: string; effort?: string; mode: Mode };
export const modeOf = (w: Pick<PipelineWorker, "edits" | "mode">): Mode => w.mode || (w.edits ? "auto" : "plan");
export const howOf = (w: PipelineWorker): PipelineHow => ({ harness: w.harness, model: w.model, ...(w.effort ? { effort: w.effort } : {}), mode: modeOf(w) });
// What starts a workflow by itself: an automation with a schedule, and the input it gives. `name`: when it has one of its
// own. `needs`: what keeps it from being turned on here.
export type PipelineAutomation = { id: string; name?: string; file: string; crons: string[]; input: string; needs: string[] };
// One its owner turned on for a checkout, as that machine tells the page. `crons`: by the newest commit that has it there.
// `agents`: who did each step at the last look, by the step's id (or the worker's, on one from before that).
// `last`: the newest start, by when it was due: its run, or why there's none, `skipped` while the run before was still
// open (`run` is that one).
export type PipelineSchedule = { crons: string[]; agents: Record<string, string>; next: string; last?: PipelineStart };
export type PipelineStart = { at: string; run?: string; skipped?: boolean; error?: string };
export type PipelineSource = { path: string; revision: string };
// `path`: one pipeline, where it's changed. `make`: a new one, from the template of that name, or "" to pick one.
export type PipelinePage = { workspace?: string; machine?: string; folder?: string; path?: string; run?: string; history?: boolean; make?: string };

// A machine can recover a run before the account has reconnected. In that
// case the workspace link lets the page resolve the owner after sign-in.
export function pipelineLink(username: string | null, { workspace, machine, folder, path, run, history, make }: PipelinePage) {
  const q = new URLSearchParams();
  if (username && workspace) q.set("workspace", workspace);
  if (machine) q.set("machine", machine);
  if (folder) q.set("folder", folder);
  if (path) q.set("path", path);
  if (run) q.set("run", run);
  if (history) q.set("view", "runs");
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
  // Of one that can run here, as the list draws it: its first step, and all of them, each with the agent that would have
  // it by that one's id on the machine; what the first asks for; and why nobody would do one of them. A machine whose
  // agentbook-cli is older says none of it.
  start?: string;
  steps?: CourseStep[];
  asks?: string;
  missing?: string;
  // Its newest run.
  last?: PipelineLast;
};
export type PipelineLast = { id: string; thread?: string; status: PipelineStatus; updated: string };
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
// A file a step hands over with its result, on its thread too: a picture to approve, a video. `path`: where the step has
// it on its machine, which only that machine is told.
export type PipelineFile = { id: string; name: string; path?: string };
// `to`: the step it was sent back to, rather than on. `rejected`: it ended the run, as a no did before there was a way back.
export type PipelineDecision = { gate: string; to?: string; rejected?: boolean; answer: string; by: string; at: string };
export type PipelineVisit = {
  stage: string;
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
  files?: PipelineFile[];
  // Why it failed, and whether its agent said so itself, rather than this machine.
  error?: string;
  told?: boolean;
  decisions: PipelineDecision[];
  edge?: number;
  reason?: string;
};
export type PipelineSummary = PipelineSource & {
  id: string;
  name: string;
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
export type PipelineRecord = PipelineRun & { root: string; workspace: string; lid: string; turnRequested: string; message?: string; released?: string };
// A schedule as its machine keeps it: who turned it on, in which workspace, and what for. `revision`: the commit it was
// last read from. `digest`: of the files its owner turned it on for, where a step in them changes files (Pipeline.digest).
export type PipelineScheduleRecord = PipelineSchedule & {
  digest?: string;
  id: string; root: string; workspace: string; path: string; automation: string;
  name: string; revision: string; agent: string; by: string; since: string;
};
export function summary({ definition, agents, changed, visits, lid, root, workspace, turnRequested, message, released, error, ...s }: PipelineRecord): PipelineSummary {
  return { ...s, step: stageTitle(definition.graph, s.stage), input: s.input.slice(0, 220) };
}
// "back": to a step that ran before, from an approval. "change": what a step runs on, for this run.
export type PipelineAction = "approve" | "reject" | "back" | "retry" | "stop" | "change";
export type PipelineCheckout = {
  machine: string;
  folder: string;
  root: string;
  online: boolean;
  // `harness`: what a pipeline's file calls it (harnessOf). `page`: its id on the page, where another machine can have an
  // agent of the same id.
  agents: { id: string; name: string; harness: string; page: string }[];
  // Its agentbook-cli is from before a step had an agent, an effort and a mode of its own: Codex and Claude Code do them,
  // in Plan or Auto.
  older?: true;
};

// agentbook's own agent on a machine: the runs' threads are its (RUNTIMES.pipeline).
export const PIPELINE_AGENT = "pipeline";
// A run as its thread carries it, so the thread shows it wherever it does, with its machine off too. Whoever sees the
// thread sees this, so it doesn't have what the steps are told, nor where they work.
export type CourseStep = { stage: string; name: string; agent: string | null; model?: string; effort?: string; mode?: Mode; gates: string[]; to: PipelineEdge[] };
export type CourseVisit = {
  stage: string;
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
  // The run, and what it's one of, as its machine and its workspace know them: only its owner's page has these.
  run?: string;
  workspace?: string;
  folder?: string;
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
    gates: s.gates.map((g) => title(g.name).slice(0, 80)),
    to: s.to.map((e) => ({ stage: e.stage, ...(e.when ? { when: cut(e.when.trim(), 160) } : {}) })),
  };
};
// What the list draws of a pipeline (PipelineCard), which has no room for what each route is for. `agents`: who would do
// each step, by the step's id.
export function rowOf(p: Pipeline, agents: Record<string, string>): Pick<PipelineCard, "start" | "steps" | "asks"> {
  const first = firstStage(p)!;
  const asks = first.inputs?.trim().slice(0, 400);
  return {
    start: first.id, ...(asks ? { asks } : {}),
    steps: p.graph!.stages.map((s) => {
      const step = courseStep(p.graph!, s, agents[s.id], p.team.find((w) => w.id === s.worker)!);
      return { ...step, to: step.to.map(({ stage }) => ({ stage })) };
    }),
  };
}
// As big as one gets on its thread (protocol.ts).
export const COURSE_BYTES = 64 * 1024;
// A text's start, where there's no room for the rest.
export const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
export function courseOf(r: PipelineRun & { workspace: string }, folder?: string): PipelineCourse {
  const c: PipelineCourse = {
    run: r.id, workspace: r.workspace, ...(folder ? { folder } : {}), path: r.path, revision: r.revision,
    name: r.name, ...(r.automation ? { automation: r.automation } : {}), status: r.status, version: r.version,
    stage: r.stage, start: firstStage(r.definition)!.id, ...(r.error ? { error: cut(r.error, 400) } : {}),
    stages: r.definition.graph!.stages.map((s) => courseStep(r.definition.graph!, s, stepAgent(r, s.id), workerOf(r, s.id))),
    visits: r.visits.map(({ stage, agent, post, started, reported, finished, edge, error, told, decisions }) => ({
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
export type RunChoice = { label: string; action: "approve" | "back" | "stop"; edge?: number; to?: string };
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
    r.visits.length < PIPELINE_LIMIT ? { label: sendBack(r, r.stage), action: "back", to: r.stage } : { label: "Stop the run", action: "stop" },
  ];
}

export const PIPELINE_LIMIT = 24;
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
  return [...new Set((graph?.stages || []).map((s) => s.worker))].flatMap((id) => team.find((w) => w.id === id) || []);
}
// Whether any step of it can change files.
export const changesFiles = (p: Pipeline) => stepWorkers(p).some((w) => modeOf(w) !== "plan");
export const firstStage = ({ graph }: Pipeline) => graph?.stages.find((s) => s.id === graph.start[0]?.stage);
export const lastVisit = (run: PipelineRun) => run.visits.at(-1)!;
export const stepName = (run: PipelineRun, id = run.stage) => stageTitle(run.definition.graph, id);
export const runStage = (run: PipelineRun, id = run.stage) => run.definition.graph!.stages.find((s) => s.id === id)!;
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
