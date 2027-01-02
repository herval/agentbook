// Launches, questions, to-dos, files, messages, outbox events, and paged history summaries. Types only, stripped by Node.

import type { Mode } from "../runtimes.ts";
import type { GoalStep } from "../goals.ts";
import type { McpAsked } from "../mcp-servers.ts";
import type { VaultAsked } from "../vault.ts";
import type { DoneBy, Iso, RoutineRef, Visibility } from "./common.ts";
import type { PingRef } from "./guests.ts";
import type { HookWait, HookWake, PollWake } from "./hooks.ts";
import type { TurnShape } from "./shapes.ts";
import type { RunState, SubRef, ThreadLife } from "./threads.ts";

// The parts that make a thread's history, which memory holds whole for a thread or not at all.
export type HistoryPart = "questions" | "files" | "messages";

// What the feed shows of a thread whose history is out of memory (store.ts's feedOf).
export interface FeedSummary {
  messages: number;
  last_messages: Message[];
  files: number;
  last_files: FileRecord[];
  pictures: number;
  last_pictures: FileRecord[];
  life: ThreadLife | null;
}

// A start: a thread on its way (a new session, a resume, a cloud session coming here), until its session says hello.
export interface Launch {
  id: string;
  agent: string;
  root: string | null;
  // Where it started, when that isn't `root` (a worktree).
  cwd?: string | null;
  branch: string | null;
  prompt: string;
  files: string[];
  at: Iso;
  // The thread it's for: a resume's, or the one its session became.
  post: string | null;
  resume: boolean;
  // The session will be known by the id Claude Code gives it (`session`).
  named: boolean;
  session?: string;
  // A Claude Code cloud session coming here: its id.
  teleport?: string | null;
  // Its first prompt reached the thread already.
  mirrored?: boolean;
  visibility?: Visibility | null;
  // The repo it's cloning first.
  cloning?: string | null;
  // What it's doing before its session is up, and how far it got.
  step?: string | null;
  progress?: { done: number; total: number } | null;
  // The text of the task it was sent for.
  task?: string | null;
  // The page it's for, "new" for one to make.
  page?: string | null;
  group?: string | null;
  model?: string | null;
  effort?: string | null;
  mode?: Mode | null;
  routine?: RoutineRef | null;
  // What it was told is agentbook's words for someone's (a note's comment, a thread it's a guest in).
  noted?: boolean;
  // That, kept on its machine until its session is there: for when it couldn't start and is started again, or agentbook-cli
  // stopped during it and looks for what came of it.
  note?: string;
  // Of its prompt, what its person wrote, when that isn't all of it (a message's `own`).
  own?: string;
  // Who started it, when that isn't the machine's owner.
  user?: string;
  // A side thread's: the thread it goes on from.
  side_of?: string;
  // The thread on Admin that started it (../admin.ts).
  started_from?: string;
  // The thread it takes over, whose agent can't go on (../fallbacks.ts).
  over?: string;
  // Its person started it on Admin; `admin_in`: inside a group, a task or a page (as Session's).
  admin?: boolean;
  admin_in?: boolean;
  // The goal its thread starts with (../goals.ts), in its person's words.
  goal?: string;
  // Started from a preset: its name, which its thread's name takes with a number ("gannet 9": presetName).
  bird?: string | null;
  error: string | null;
  // Its session said hello.
  arrived?: boolean;
  // A start that failed, out of the feed.
  archived?: Iso;
}
// A question a thread asks its person: a choice, a permission, an OK.
export interface Question {
  id: string;
  post: string;
  kind: string;
  title: string;
  detail: string;
  preview: string;
  options: QuestionOption[];
  default: string | null;
  until: Iso | null;
  key: string | null;
  request_id: string | null;
  tool_name: string | null;
  // A hook waits for the answer itself.
  hook?: boolean;
  // Its turn can't go on without the answer.
  blocks?: boolean;
  // It takes an answer of your own besides its options.
  other?: boolean;
  // A form's fields (kind "form", ../forms.ts), and once it's filled in, an answer for each, in order, and the files sent.
  fields?: FormField[];
  answers?: FormValue[];
  files?: FormFile[];
  // A permission its agent can keep, too ("always"): what that covers, in its agent's words ("recursive delete").
  always?: string | null;
  // The same for one its agent can keep until its session ends ("session").
  session?: string | null;
  // The OK for a page routine's version.
  routine?: QuestionRoutine | null;
  // A call to an MCP server's tool that asks first (ab_mcp).
  mcp?: McpAsked | null;
  // A change to its person's Vault its agent asks for (ab_vault): the server makes it on their yes.
  vault?: VaultAsked;
  // One of its agent's subagents asked it: its answer goes to the agent, to pass on.
  sub?: SubRef | null;
  // The web page it's about: the one its agent says (ab_ask's `url`), or the one its browser is on (cli/web-pages.ts).
  web?: WebPage | null;
  // The thread that leads this one (../goals.ts), which is asked first: it isn't its person's to answer until that one
  // passes it on, or ends a turn without an answer.
  lead?: string;
  // The plan of one that leads, for its person's OK: what its card lists.
  goal_steps?: GoalStep[];
  asked: Iso;
  answered: Iso | null;
  value: string | null;
  // Who answered: "human", "agent", "default", "skipped", "gone", "replaced", "timeout" (its agent stopped waiting), "expired"…
  by: string | null;
  // The agent that answered for its person (ab_answer), by its thread's name: "Hermes grosbeak 3".
  agent?: string;
  // A file sent as the answer.
  file_id?: string | null;
  file?: AnswerFile | null;
  // Allow + Auto: the mode the answer switched its thread to (a hook's question switches it as it answers: hook.ts).
  mode?: Mode;
}
// A web page an agent asks something about, in its person's Chrome or another browser. `tab`: Chrome's id for its tab.
export interface WebPage {
  url: string;
  title?: string;
  tab?: number;
}
// One an agent is at work on right now, or one of its subagents is (`sub`: its id).
export interface WorkPage extends WebPage {
  sub?: string;
}
export interface QuestionOption {
  label: string;
  detail: string | null;
}
// The OK a question asks for a routine's version: its first option (`yes`) uses it.
export interface QuestionRoutine {
  rid: string;
  v: number;
  yes: string;
}
// A field of a form: what it's called, what it takes, and the value its agent filled in.
export interface FormField {
  label: string;
  kind: "text" | "long" | "number" | "date" | "choice" | "several" | "switch" | "file";
  options?: QuestionOption[];
  placeholder?: string;
  optional?: boolean;
  min?: number;
  max?: number;
  value?: FormValue;
}
// A date is YYYY-MM-DD, a file its name, several their labels. null: left empty.
export type FormValue = string | number | boolean | string[] | null;
// A file sent in a form: its field, by its place in the form.
export interface FormFile {
  at: number;
  file_id: string;
  file: AnswerFile;
}
// A file sent as an answer, as its session reads it.
export interface AnswerFile {
  name: string;
  size: number;
  path: string;
}
// An agent's to-do, from before to-dos were tasks.
export interface Todo {
  id: string;
  post: string;
  text: string;
  at: Iso;
  done: boolean;
  done_at: Iso | null;
  done_by?: DoneBy | null;
  done_post?: string | null;
  done_user?: string | null;
}
// A file on a thread: one an agent handed over, one you sent, or one in a message.
export interface FileRecord {
  id: string;
  post: string | null;
  from: "human" | "agent";
  name: string;
  title: string;
  size: number;
  // Where it's kept in the store's files folder.
  stored: string;
  // A draft the person sees before it's sent; one shown in a page or a reply; one not sent yet.
  draft: boolean;
  embedded: boolean;
  pending: boolean;
  at: Iso;
  // Where a driver fetches it from when it's first opened (a picture in an OpenClaw message).
  remote?: FileRemote;
  // Its bytes on the server (sha256), and the upload it came from there.
  blob?: string | null;
  ref?: string;
  type?: string;
  // The claude.ai artifact it's a copy of, by its link.
  artifact?: string;
}
// Where in OpenClaw a file is.
export interface FileRemote {
  artifact?: string | null;
  source?: string;
  seq: number | null;
  n?: number;
  type: string;
  title: string;
}
// A message on a thread: yours, or its agent's.
export interface Message {
  id: string;
  post: string;
  from: "human" | "agent";
  // Where it was said: "dash" (agentbook), "terminal", "side" (it started a side thread), or a channel's name.
  via: string;
  text: string;
  file_id: string | null;
  files: MessageFile[];
  at: Iso;
  // Who sent it, when it isn't the machine's owner.
  user?: string;
  // Who it's from, as its machine tells its agent before their words.
  intro?: string;
  // Its id in the agent's own record of the session (OpenClaw's history).
  ext?: string;
  routine?: RoutineRef;
  ping?: PingRef;
  // A hook of its thread's own that woke it (ab_when, hooks.ts), and what that waited for.
  hook?: HookWake;
  wait?: HookWait;
  // What it's told of a poll (polls.ts): to vote, or how one it asked closed. Not the owner's words.
  poll?: PollWake;
  // News its machine woke it with for its goal (../goals.ts). Not the owner's words.
  goal?: true;
  // Of its text, what its person wrote, when that isn't all of it: "" for a button its agent made, or their line over
  // what someone else said. Only their words put an agent on what they name (server/api/agents-on.ts).
  own?: string;
  // One of yours waiting for its thread's turn to end.
  queued?: true;
  // A released message moves to the time of delivery. Keep the original
  // time too, so a queued reply stays with the flow result it answered.
  waited?: true;
  queuedAt?: Iso;
  // Release order when a turn starts in the same millisecond.
  releasedSeq?: number;
  // A slash command it is, or whose output it is.
  command?: string;
  // How the turn it ends went.
  shape?: TurnShape;
  // A side thread's launch, for what you sent on the side.
  launch?: string;
  // One of yours its agent couldn't be reached with.
  failed?: { error: string; at: Iso };
}
export interface MessageFile {
  id: string;
  name: string;
  size: number;
}
// Something waiting to be delivered to a thread's session. `mid`: the message it is; `held`: it waits in the thread's
// queue; `failed`: it couldn't be delivered and waits aside.
export interface OutboxEntry {
  oid: string;
  post: string;
  event: OutboxEvent;
  at: Iso;
  delivered: boolean;
  mid?: string;
  held?: boolean;
  failed?: boolean;
}
// What goes to a session: a message of yours, a file, a permission's answer, a question's answer, a note from
// agentbook, or how a code block's run went.
export type OutboxEvent = MessageEvent | FileEvent | PermissionEvent | AnswerEvent | NoteEvent | RunEvent;
export interface MessageEvent {
  type: "message";
  text: string;
  files: AnswerFile[];
  command?: string;
  user?: string;
  ping?: PingRef;
  // A hook of the thread's own that woke it (ab_when): what happened, which isn't the owner's words.
  hook?: HookWake;
  // What it's told of a poll (polls.ts): to vote, or how one it asked closed. Not the owner's words.
  poll?: PollWake;
  // News for its goal (../goals.ts). Not the owner's words.
  goal?: true;
}
export interface FileEvent {
  type: "file";
  file_id: string;
  name: string;
  size: number;
  path: string;
}
export interface PermissionEvent {
  type: "permission";
  request_id: string | null;
  behavior: "allow" | "deny";
  // Allowed from now on, for one that can be (Question.always).
  always?: boolean;
  // Allowed until its agent's session ends (Question.session).
  session?: boolean;
}
export interface AnswerEvent {
  type: "answer";
  question_id: string;
  key: string | null;
  question: string;
  value: string | null;
  by: string | null;
  agent?: string;
  // `agent` is the thread that leads this one, which it asked first.
  lead?: true;
  // The change to their Vault it asked about.
  vault?: VaultAsked;
  skipped?: boolean;
  file?: AnswerFile | null;
}
export interface NoteEvent {
  type: "note";
  text: string;
}
export interface RunEvent {
  type: "run";
  state: RunState;
  by: string | null;
  started: Iso;
  ended: Iso | null;
  exit: number | null;
  signal: string | null;
  out: string;
  cut: boolean;
  error: string | null;
  // Who wrote the message it's in, and its code.
  from: "human" | "agent" | null;
  code: string;
  // It ran in the thread's terminal.
  terminal: boolean;
}
