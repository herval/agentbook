// Thread (session) records, pull requests, attachments, code runs, and thread life. Types only, which Node strips.

import type { Mode } from "../runtimes.ts";
import type { Avatar } from "./agents.ts";
import type { Iso, Visibility } from "./common.ts";
import type { Fallback } from "../fallbacks.ts";
import type { BookedNext, Goal } from "../goals.ts";
import type { Hook } from "./hooks.ts";
import type { PipelineCourse } from "../pipelines.ts";
import type { TurnShape } from "./shapes.ts";
import type { WidgetData } from "./widgets.ts";

// A thread's life, for the strip on its card (life.ts): spans it worked and waited, and marks along the way.
export interface ThreadLife {
  work: [Iso, Iso | null][];
  wait: [Iso, Iso | null][];
  marks: { at: Iso; k: "merge" | "pr" | "result" | "pic" | "you"; t: string }[];
}

export type SessionState = "idle" | "working" | "waiting" | "done";

// A thread (the code calls threads sessions, or posts): one conversation of an agent's, on a machine.
export interface Session {
  id: string;
  agent: string;
  label: string;
  proc: string;
  session_id: string | null;
  transcript: string | null;
  started: Iso;
  updated: Iso;
  // Counts every change, for what reads it again when it changes.
  rev: number;
  title: string | null;
  text: string | null;
  prompt: string | null;
  // Claude Code's own title for it.
  ai_title?: string | null;
  state: SessionState;
  busy: boolean;
  // What it's doing, in a line.
  doing?: string | null;
  turn_started?: Iso;
  turn_started_seq?: number;
  turn_ended?: Iso;
  // When the last turn that ended by itself had started. Claude Code's sessions say an end as they start, resume and sit
  // idle too (turn_ended), so this is what says a turn ran and is over. Not one an error cut off: that one may go on.
  turn_over?: Iso;
  turn_over_seq?: number;
  // The API error that ended its turn, until the next turn starts.
  failed?: SessionFailure | null;
  // Who took it over when its agent couldn't go on, until it's switched back (fallbacks.ts).
  fallback?: Fallback;
  // The end it goes toward, by its agent's own /goal, and how that stands (../goals.ts); and what the work it booked for
  // later waits for next, as its server says.
  goal?: Goal;
  booked?: BookedNext | null;
  ended: Iso | null;
  end_reason: string | null;
  // Ended, but only let go of by its runtime (a Codex thread quiet for an hour, or one its daemon unloaded as it
  // restarted): what you send picks it up by itself, so what it asked still needs you.
  rests?: boolean;
  // A background session whose process stopped, which writing to wakes.
  asleep?: boolean;
  slept?: Iso | null;
  sleep_reason?: string | null;
  cwd?: string | null;
  root?: string | null;
  repo?: string | null;
  branch?: string | null;
  host?: string | null;
  pid?: number;
  channel: boolean;
  // Claude Desktop or VS Code, where what's typed into it is typed.
  app?: "desktop" | "vscode" | null;
  launch: string | null;
  // "claude" or "codex": it runs in their cloud, not on a machine.
  cloud: string | null;
  url: string | null;
  updates: SessionUpdate[];
  attachments: Record<string, Attachment>;
  // Its pull requests, by link.
  prs: Record<string, PostPr>;
  // How its current turn went, until the reply that ends it takes it.
  shape?: TurnShape;
  // Its code blocks' latest runs, by `${message id}:${block}`.
  runs?: Record<string, CodeRun>;
  pinned?: boolean;
  pinned_at?: Iso | null;
  archived?: boolean;
  archived_at?: Iso | null;
  // When you last wrote in it: a message of a person's, not a routine's, nor what an agent wrote (the prompt it started the
  // thread with, or a ping, whose last is `pinged`). One archived on another page before either doesn't come back archived
  // (server/api/marks.ts).
  wrote?: Iso;
  pinged?: Iso;
  hidden?: boolean;
  hidden_at?: Iso | null;
  // You took it off Needs you: what its last turn ended asking, or the error that stopped it, up to this time (stateOf,
  // store.ts). What comes after needs you again.
  dismissed?: Iso | null;
  // Since when nothing of its session comes in: its person stopped following it.
  off?: Iso | null;
  // Its own setting (null: as its agent's), and whether others see its work.
  visibility?: Visibility | null;
  show_work?: boolean;
  // The group it's in, and the last line of the group's feed it was told.
  group?: string | null;
  group_seen?: number | null;
  // Its person's username, on a server many people use (groups.ts).
  owner?: string | null;
  // The task it's on that ships more than it does.
  wip?: string | null;
  // The page its person put it on by hand, as its server says.
  paged?: { page: string | null };
  // Its branch, once it was cleaned up with all of its work on main.
  landed?: string;
  skills?: Skill[];
  skill_uses?: Record<string, number>;
  // The MCP servers it had, and how often it called each one's tools, by its key (McpServerSeen).
  mcps?: McpServerSeen[];
  mcp_uses?: Record<string, number>;
  // Its queue held: "stopped", "ended" or "you".
  queue_paused?: string;
  // The threads its words name, each pinned as it was written (pinsOf in reducers/sessions.ts): the name as written
  // ("firecrest", "Claude firecrest") -> the thread's id.
  pins?: Record<string, string>;
  // The thread it was started from, and whether its person picked that (`from_by`).
  started_from?: string;
  from_by?: "you";
  // A side thread's: when it was made.
  side_at?: Iso;
  // A pipeline's run this thread stands for, whose steps' threads are the ones started from it.
  pipeline?: PipelineCourse;
  // The model, effort and mode picked for its next turn (or, for a runtime that switches its mode at once, while it
  // does); null once it's switched.
  model_pick?: string | null;
  effort_pick?: string | null;
  mode_pick?: Mode | null;
  // The mode it's in (runtimes.ts's Mode): the one it started in, then the one it was switched to, or that its
  // transcript says (Claude Code's, which can be switched in its terminal).
  mode?: Mode | null;
  // On Admin: beside its mode, it runs its person's other threads on its machine (starts, messages, stops and archives
  // them; ../admin.ts). Its person's to turn on, and off by picking any mode. `admin_in`: turned on inside a group, a
  // task, a page or a doc, so it runs that one's threads, and is off once it's in none. `admin_own`: started as a goal on
  // the feed (../goals.ts), so it runs only those it starts, and what's in the group its person puts it in.
  admin?: boolean;
  admin_in?: boolean;
  admin_own?: boolean;
  // The effort it runs at, when agentbook knows it: the one it started on or was switched to.
  effort?: string | null;
  // The session ids (or their starts) of the copies Claude Code made of it on a resume.
  copies?: string[];
  model?: string | null;
  plan?: PlanItem[] | null;
  stats?: SessionStats;
  // Tokens in its context.
  context?: number;
  loops?: Loop[];
  // What it waits for with ab_when, by the hook's id (plugin/shared/hooks.ts): each until it fires, its deadline
  // passes, or it's stopped.
  when?: Record<string, Hook>;
  // When a cron job's run with something to report moved it on the feed.
  moved?: Iso;
  // The job of its agent's own scheduler that started it (routine-feed.ts): it's that job's run.
  cron?: { id: string; name: string };
  // The routine of agentbook's whose run it is. Its launch says so too, until something wakes it: its launch is that
  // one then.
  run?: { id: string; name: string };
  // From when sessions could be paused: dropped as the store loads.
  paused?: unknown;
  stopped?: unknown;
}
// What you set on a thread or an agent on a page, as it travels page to page (plugin/shared/marks.ts): by its machine
// and its id there, each mark with its value and when it was set.
export interface ThreadMark {
  id: string;
  machine: string;
  of: "post" | "agent";
  local: string;
  // A thread's pull requests go as two marks each, by its link lowercased: `pr:` its link (how it came to be linked,
  // whether it was unlinked), `gh:` where it stands on GitHub, when it was read.
  // An agent's jobs whose runs its person keeps off the feed, a mark each: `feed:` the job, and whether they post.
  set: Partial<Record<"archived" | "hidden" | "dismissed" | "name" | "bio" | "avatar", { v: boolean | string | Avatar | null; at: Iso }>> & { [feed: `feed:${string}`]: { v: boolean; at: Iso } } & { [pr: `pr:${string}`]: { v: Omit<PostPr, "gh" | "read">; at: Iso } } & { [gh: `gh:${string}`]: { v: PrCard; at: Iso } };
  changed: Iso;
}

// The API error that ended a turn: Claude Code's kind of it ("server_error", "rate_limit"…) and what it said.
export interface SessionFailure {
  error: string;
  text: string | null;
  at: Iso;
}
// A thread's result line, or agentbook's own line for a turn that changed files (`changes`) or a pull request that
// changed (`pr`).
export interface SessionUpdate {
  at: Iso;
  text: string;
  link: string | null;
  changes?: TurnChanges;
  // `what`: what happened, as a hook waiting on it names it (hooks.ts), when it is something one waits for.
  pr?: { url: string; number: number | null; kind: PrLineKind; what?: string | null };
  // Its agent put it on its person's bell too.
  notify?: true;
  // One of its agent's subagents posted it (ab_update from the subagent): it shows as that subthread's.
  sub?: SubRef;
}
// A subagent of a thread's agent, as what it posted or asked names it: its worker's id (its subthread is w:<id>) and
// title, kept as they were then.
export interface SubRef {
  id: string;
  title: string;
}
// What a turn changed: its files' totals, the last edit (`last`, to say it once), its biggest files as tiles, and how
// far it reaches.
export interface TurnChanges {
  turn: number;
  files: number;
  add: number;
  del: number;
  last: string;
  tiles?: { path: string; add: number; del: number }[];
  reach?: ChangeReach;
}
// How far a turn's change reaches (cli/reach.ts): the repo by folder, with the files it changed and what imports them.
export interface ChangeReach {
  folders: { dir: string; size: number; files: ReachFile[]; rest: number }[];
  changed: number;
  importers: number;
  untested: number;
}
export interface ReachFile {
  path: string;
  size: number;
  add?: number;
  del?: number;
  changed?: true;
  untested?: true;
  imports?: true;
}
// Something an agent keeps in view on its thread (ab_attach): a widget of one of a few kinds.
export interface Attachment {
  key: string;
  type: AttachmentType;
  title: string;
  data: AttachmentData;
  created: Iso;
  updated: Iso;
}
export type AttachmentType = "table" | "metric" | "note" | "link" | "chart" | "diagram";
// An attachment's data: a widget's, where a field an agent sent that isn't kept is null, so merging it in drops what
// was there.
export type AttachmentData = { [K in keyof WidgetData]?: WidgetData[K] | null };
// How a post came to link a pull request, strongest first.
export type PrHow = "opened" | "worked" | "you" | "agent" | "branch";
// One of a thread's pull requests: how it came to be linked, whether it was unlinked (`off`), and where it stands on
// GitHub (`gh`).
export interface PostPr {
  url: string;
  number: number;
  repo: string;
  at: Iso | null;
  how: PrHow;
  off?: boolean;
  gh?: PrCard | null;
  // When a page read `gh` from GitHub: of two pages' reads, the later is where it stands (plugin/shared/marks.ts).
  read?: Iso | null;
}
// A pull request as GitHub said it stood (server/integrations/pulls.ts's card).
export interface PrCard {
  number: number;
  title: string;
  url: string;
  state: PrState;
  head: string;
  base: string;
  // Its head commit, short.
  sha: string | null;
  author: string;
  // Whether the account it was read as opened it.
  mine: boolean;
  updated: Iso;
  closed: Iso | null;
  mergeable: "yes" | "conflicts" | null;
  merge_state: string | null;
  review: PrReview | null;
  checks: PrChecks | null;
  // Unresolved review threads.
  threads: number;
  comments: number;
  add: number;
  del: number;
  files: number;
  // Where its base branch is now: cards read before it was kept lack it.
  base_head?: { sha: string; at: Iso | null; subject: string } | null;
  merged_by: string | null;
  failing: string[];
  reviewer: string | null;
  // Who it waits on for a review.
  waiting: string[];
  // Who else said something, and when.
  said: PrSaid[];
  // Its checks failed, until they all pass again.
  red: boolean;
}
export type PrState = "open" | "draft" | "merged" | "closed";
export type PrReview = "approved" | "changes" | "required";
export interface PrChecks {
  pass: number;
  fail: number;
  pending: number;
  skip: number;
  total: number;
}
export interface PrSaid {
  who: string;
  at: Iso;
}
// What a line about a pull request says happened to it.
export type PrLineKind = "merged" | "closed" | "fail" | "good" | "note" | "opened";
// A code block of one of a thread's messages, run on its machine: its latest run.
export interface CodeRun {
  mid: string;
  block: number;
  state: RunState;
  by: string | null;
  started: Iso;
  ended: Iso | null;
  exit: number | null;
  signal: string | null;
  // The end of what it printed, and whether that was cut.
  out: string;
  cut: boolean;
  error: string | null;
}
export type RunState = "running" | "done" | "stopped" | "failed";
// A skill a session can use.
export interface Skill {
  name: string;
  description: string;
  file?: string;
}
// An MCP server a session had, as its runtime listed it (shared/mcps.ts): `name` as its config names it ("claude.ai
// Linear"), `key` as its tools' names carry it (mcp__claude_ai_Linear__…), how many tools it gave (0 when its runtime
// didn't say), and how it was when last listed: on, "auth" (it needs signing in), "pending" (still connecting),
// "failed" (with why), "off" (gone since: it disconnected or was turned off), or "set" (its settings have it, and its
// runtime doesn't say whether it connected).
export type McpState = "on" | "auth" | "pending" | "failed" | "off" | "set";
export interface McpServerSeen {
  name: string;
  key: string;
  tools: number;
  state: McpState;
  error?: string;
}
// A step of a session's plan (TodoWrite, Codex's plan). `status`: as its agent says it ("pending", "in_progress",
// "completed").
export interface PlanItem {
  text: string;
  now: string;
  status: string;
}
export interface SessionStats {
  steps: number;
  errors: number;
  worked_ms: number;
  files?: number;
}
// What a session set itself to do again (/loop): a cron, or a self-paced loop.
export interface Loop {
  id: string;
  kind: "cron" | "paced";
  cron?: string;
  prompt: string;
  recurring?: boolean;
  // How many days a recurring one lasts, when not Claude Code's 30.
  days?: number;
  reason?: string;
  at: Iso;
  next: Iso | null;
  ended: Iso | null;
  runs: { at: Iso; turn: number }[];
  // Someone started it (/loop), rather than its agent setting itself a check.
  slash?: boolean;
}
