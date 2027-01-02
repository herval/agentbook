// JSON contracts and query URLs shared by agentbook-server and its browser. No server or DOM imports.
// Browser state belongs in web/lib/types.ts; stored records belong in shared/types.ts.
import type { Agent, By, CodeRun, FileRecord, Group, GroupFile, GroupMember, ImageBuild, Iso, Launch, MachineCloud, Message as StoredMessage, Note, Page, PageLast, PlanItem, PrChecks, Prefs, Preset, Question, Routine, RoutineLast, RoutineLink, RoutineReach, RoutineRef, RoutineSchedule, RoutineWatch, Session, SessionUpdate, Task, ThreadLife, TurnChanges, UnreadReason, Visibility, WatchItem, WatchPart, Workspace, WorkPage } from "./types.ts";
import type { RunsOn } from "./clouds.ts";
import type { AdminPlace } from "./admin.ts";
import type { Mode, RuntimeId } from "./runtimes.ts";
import type { BotView } from "./bots.ts";
import type { Role } from "./roles.ts";
import type { PageType } from "./artifact-type.ts";
import type { Term } from "./search.ts";
import type { AvatarBird } from "./avatar-birds.ts";

// The most a request may bring at once, which the server and the machine's own address read whole. A file you attach goes
// a piece at a time and may be bigger (blob-size.ts): a server says how big as you sign in, and one from before that
// takes this much.
export const BODY_MAX = 80 * 1024 * 1024;

// What the server answers a POST with (post), whatever the route: why not, what it made, and how something sent to a
// machine went (it went in; it waits for the machine, `waiting`, which is `offline`; it resumed or nudged the thread).
export interface Said {
  error?: string;
  // The agents what was sent put on something by naming them, said: "Codex added to CVE Tracker."
  added_agents?: string[];
  id?: string;
  mid?: string;
  lid?: string;
  // A direct queue flag, or the command id while its machine is offline.
  queued?: boolean | string;
  waiting?: string;
  offline?: boolean;
  went?: boolean;
  resumed?: boolean;
  nudged?: boolean;
  stuck?: string;
  // No passkey signed it.
  passkey?: boolean;
  // The machine that takes it only signed, when you have no passkey on this page to sign with: the page asks you to
  // make one (PasskeyAsk).
  needs_passkey?: string;
  // What a machine of yours that keeps your passkeys takes only signed (428): what to sign, the passkeys it takes,
  // and for how many hours a browser's key may sign for it (signCommand).
  sign?: { machine?: string };
  keys?: string[];
  session?: number;
  // The machine that takes it only signed, by name.
  signs_for?: string;
}

// A POST's answer; one that never went out (no agent to start it, say) has no data.
export interface Reply<T = Said> {
  ok: boolean;
  data?: T;
}

// A thread as the page reads it: its record, with what the server works out for the page (server/feed.ts,
// server/side.ts): how it's going (`effective`), whose it is, its workspaces, its latest messages and files. A row
// (sideRows, moreRows) has only some of these.
export type Thread = Partial<Omit<Session, "runs" | "loops" | "state" | "updates">> & {
  id: string;
  state?: Session["state"] | "running";
  updates?: (Omit<SessionUpdate, "changes"> & { changes?: Partial<TurnChanges> })[];
  names?: Record<string, NameRef>;
  questions?: (Question & { at?: string })[];
  effective?: string;
  // Being woken with what you sent: it shows as working, though its turn hasn't started (store.ts, stateOf).
  waking?: boolean;
  // Planned work is completely finished (ab_verdict stage: "done", with no open thread to-dos or pending choices).
  finished?: boolean;
  own_title?: string | null;
  owner_name?: string | null;
  open_questions?: number;
  mine?: boolean;
  shared?: true;
  machine?: string;
  offline?: boolean;
  page?: string | null;
  // A talk's (a thread of your own): its workspace, the agents in it, and its first message.
  workspace?: string | null;
  first?: Message;
  workspaces?: string[];
  guest_of?: GuestOf | string | null;
  // The topmost thread it's under, for one that a subthread of that one made (server/api/views.ts, topsOf).
  under?: string | null;
  guests?: Thread[];
  // A guest that took the thread over (fallbacks.ts).
  over?: boolean;
  talk?: boolean;
  messages?: Message[] | number;
  last_messages?: Message[];
  files?: FileView[] | number;
  last_files?: FileView[];
  pictures?: number;
  last_pictures?: FileView[];
  life?: ThreadLife | null;
  live?: LiveLine | null;
  runs?: RunSeen[] | Record<string, CodeRun> | null;
  loops?: (Session["loops"][number] & { live?: boolean })[];
  // How it runs, as its machine says (relay.view's): a driver, in the background, in a vendor's cloud.
  rt?: ThreadRuntime | null;
  // Its subagents still going, the commands of yours that wait for its machine, and its messages queued for its turn.
  workers?: Worker[];
  waiting?: Held[];
  queue?: Message[];
  // When its machine next picks up a turn an API error cut off.
  pickup?: string | null;
  // A side thread's latest reply, for the thread it was sent from.
  reply?: { text: string; at: string; verdict?: { line?: string } | null } | null;
  // What it left running after its turn, and hears back from when that ends.
  going?: Going[];
  // What its agent set running on its own, which nothing tracks: its owner's to see and stop, on its page.
  left?: Left[];
  // The routine it's a run of (routines.ts), by its id and name.
  routine?: { id: string; name: string } | null;
  // The people on it, each with their role there (roles.ts): on its owner's page, and an Owner's.
  people?: { user: string; display_name: string; role?: Role; at: string }[];
  // Yours there, when its owner put you on it.
  role?: Role;
  // Who else sees it, on its owner's page: through the groups, pages, tasks and docs it's in.
  through?: Through[];
  // What it runs the threads of on Admin, or would (server/core/reach.ts), on its owner's page: none is the whole feed.
  admin_places?: AdminPlace[];
  // What people on other agentbooks wrote on it, and its owner's replies, oldest first: each person's card on its page
  // (server/api/people-comments.ts).
  people_said?: PersonSaid[];
  // Theirs still held for its owner, on its row: it needs them until they send each on or reject it.
  held_people?: { id: string; who: string; text: string; at: string }[];
  // Per-viewer unread state derived from notable thread events and read cursors.
  unread?: boolean;
  unread_reason?: UnreadReason | null;
  notable_at?: string | null;
};

// What lets someone see a thread: they're on the thread itself, or on something it's in, by its id and
// name (a machine's: one shared with them, that it runs on). `whose`: the username of the person whose it is, on another
// agentbook (a group or a task of theirs you put your thread in, which shows its conversation to everyone in it).
export interface Share {
  kind: "thread" | "group" | "page" | "task" | "note" | "machine";
  id: string;
  name: string;
  whose?: string;
}
// Someone who sees a thread through what it's in, by their username. `more`: how many others do by what's theirs, whom
// your page doesn't know.
export interface Through {
  user: string;
  by: Share[];
  more?: number;
}

// Something its agent set running on its own (a `cmd &` of Claude Code's), by its machine's id for it (`pg:<group>`):
// what the call that started it was called, when it began, and what runs in it now.
export interface Left {
  id: string;
  title: string;
  started: string;
  now: string;
}

// Something a thread left running after its turn (a subagent, a shell watching CI, a monitor).
export interface Going {
  id: string;
  kind: string;
  title?: string;
  started?: string;
  worker?: string;
  // Its machine can read what it printed.
  out?: boolean;
}

// The thread one is a guest in: a talk's (`talk`) or a thread's, and when it left (`removed`).
export interface GuestOf {
  id: string;
  talk?: boolean;
  by?: string | null;
  label: string | null;
  agent: string | null;
  title: string | null;
  removed: string | null;
}

// A code block's run, as a thread's page shows it: by the page's id for its message.
export type RunSeen = Omit<CodeRun, "mid"> & { message: string };

// How a thread runs, as its machine says: a runtime's that drives it (`name`, its resume command; which one is its
// proc's, shared/runtimes.ts's drivenRuntime), Claude Code's in the background or a terminal (`kind`), or in a
// cloud (`kind` "cloud", with the commands that bring its work here; which cloud is where it runs, `cloud`).
export interface ThreadRuntime {
  state?: string;
  kind?: string;
  id?: string;
  name?: string;
  url?: string;
  resume?: string;
  apply?: string;
  teleport?: string;
  remote?: string;
  models?: unknown;
  syncing?: boolean;
  blocked?: boolean;
  // Its mode isn't switched from here, though its runtime's are (a Hermes terminal session's).
  modes?: false;
  why?: string;
}

// A subagent of a thread's, still going: what it's doing, and how many steps it's taken.
export interface Worker {
  id: string;
  title: string;
  kind?: string;
  started?: string;
  ended?: string | null;
  state?: string;
  step?: Step | null;
  n?: number;
  error?: string | null;
  // Its runtime can stop it from here.
  stop?: boolean;
}

// A command of yours that waits for a thread's machine: what it is, and when it went.
export interface Held {
  cid: string;
  kind: string;
  at: string;
  text: string | null;
  post?: string | null;
}

// Records the server sends by `type:id` (q/feed, q/thread, q/threads): threads, pages' updates, threads still
// starting, messages.
export type FlowCard = {
  id: string; routine: string; name: string; at: string; summary?: string;
  status: "Completed" | "Skipped" | "Failed" | "Unknown";
};

export interface Records {
  [key: `thread:${string}`]: ThreadCard;
  [key: `page:${string}`]: PageRow;
  [key: `launch:${string}`]: LaunchRow;
  [key: `message:${string}`]: Message;
  [key: `their:${string}`]: TheirCard;
  [key: `task:${string}`]: TaskRow;
  [key: `fpost:${string}`]: FPostRow;
  [key: `result:${string}`]: FlowCard;
  [key: string]: ThreadCard | PageRow | LaunchRow | Message | TheirCard | TaskRow | FPostRow | FlowCard;
}
// A post on the feed (ab_feed_post, or a source with its key), as one person sees it: server/api/feed-posts.ts's
// postRow, with the quiet posts from its source that fold into its card (server/feed.ts's foldPosts).
export interface FPostRow {
  id: string;
  key: string | null;
  title: string;
  text: string;
  state: "running" | "done" | "failed" | null;
  progress: { done: number; of: number; left?: string | null } | null;
  steps: { text: string; state?: "done" | "run" | "next" | "failed" }[];
  facts: [string, string][];
  blocks: { type: string; title?: string | null; data: Record<string, unknown> }[];
  images: { url: string; caption?: string | null }[];
  link: string | null;
  tone: "good" | "bad" | null;
  buttons: { label: string; value: string; primary?: boolean }[];
  // `moved`: another thread has the post since you picked, or the work of the one behind it, so what came of the pick is
  // with what was said (`answers`, `on`).
  picked: { value: string; label: string; at: string; who: string; moved?: true } | null;
  replies: boolean;
  // `away`: a file sent on another agentbook of the person's, which has the bytes: here there's only its name.
  // `agent`: of one that had the post before, when that's another agent's.
  // Of yours (server/api/post-answers.ts): `queued`, it waits for its thread's turn to end; `failed`, it didn't get there.
  said: { id: string; at: string; text: string; files: { id: string; name: string; size: number; away?: true }[]; who: string; user: string | null; you: boolean; poster: boolean; agent?: string; queued?: true; failed?: { id: string; thread: string; agent: string; error: string; at: string } }[];
  // What the threads you wrote to there said back (server/api/post-answers.ts), each `after` something said under it (null:
  // over all of that), with the files in them; and who has the last thing you said.
  answers?: (Message & { after: string | null })[];
  answer_files?: FileView[];
  on?: PostOn[];
  notify: "bell" | "feed" | "quiet";
  group: string | null;
  group_name: string | null;
  group_emoji: string | null;
  mine: boolean;
  poster: { name: string; agent: string | null; thread: string | null; label: string | null; source: string | null; user?: string | null };
  fold: string;
  asks: boolean;
  poll?: PollRow | null;
  pinned: boolean;
  pin_until: string | null;
  created: string;
  updated: string;
  moved: string;
  edits: number;
  // The routine whose run posted it, and whether that one's runs post to the feed (yours only). `quiet`: they don't, so
  // it's off the feed, as nothing in it waits for you and you did nothing with it.
  routine?: RoutineRef | null;
  runs_post?: boolean;
  quiet?: boolean;
  feed_archived?: boolean;
  folded?: { id: string; title?: string; text?: string; moved: string; tone?: string | null; link?: string | null }[];
}
// A thread that has what you said under a post, or the start of one (`effective` "starting", or "failed" with its
// `error`), as a thread's guests are listed. `live`: not on the thread behind the post, which has its own. `answered`: it
// said something back.
export interface PostOn {
  id: string;
  agent: string | null;
  label: string | null;
  title: string | null;
  effective: string | null;
  live: LiveLine | null;
  error?: string;
  answered?: true;
}
// A poll as one person's page draws it (server/api/polls.ts's pollRow): who picked each option, how many are yet to
// vote, your own vote (an option's id, or "pass"), whether you may vote, and how many threads of yours the Wake button
// would wake. `closed`: when and why, and whether the top options tie.
export interface PollFace {
  key: string;
  you: boolean;
  name: string;
  user: string | null;
  thread: string | null;
  agent: string | null;
  why: string | null;
}
export interface PollRow {
  options: { id: string; label: string; votes: PollFace[]; top: boolean }[];
  voters: number;
  voted: number;
  cast: number;
  passed: number;
  you: string | null;
  may: boolean;
  idle: number;
  can_close: boolean;
  closes: string | null;
  closed: { at: string; why: "all" | "time" | "asked"; tie: boolean } | null;
  thread: string | null;
}
// Something a contact on another agentbook shares with you, as their agentbook sent it (server/api/people-things.ts's
// theirCards): read only, opened on their profile (`rid`, its id on their page). Your Feed gets their threads and
// pages; People (#/people) gets every kind. `avatar`: the emoji they picked, if they did.
export interface TheirCard {
  id: string;
  rid: string;
  type: "thread" | "page" | "task" | "group" | "note";
  username: string;
  name: string | null;
  avatar?: string | null;
  title: string | null;
  text: string | null;
  // A thread: how it stands, its agent there, its latest messages (`convo`, the last of them `last`; `messages`, how
  // many it has), its results, plan and pull requests, the step it's on while it works, how many comments people
  // put on it, and whether you're only a Viewer there, who puts none (`view_only`).
  state?: string | null;
  finished?: boolean;
  busy?: boolean;
  talk?: boolean;
  agent?: { name: string | null; emoji: string | null; bird?: AvatarBird } | null;
  last?: { from: string | null; text: string; at: string | null } | null;
  convo?: TheirSaid[];
  messages?: number;
  updates?: { text: string; at: string | null }[];
  plan?: { text: string; status?: string }[];
  prs?: { url: string; title: string | null; state: string | null; number: number | null; repo: string | null }[];
  step?: string | null;
  comments?: number;
  view_only?: boolean;
  // A page: its emoji, version and a few of its widgets (an html widget's in a frame, by its id; a connector's `panel`,
  // with when its numbers came); an artifact (`kind`), how many files it has and their size.
  emoji?: string | null;
  version?: number | null;
  widgets?: { id: string; type: string; title: string | null; width: string | null; data: unknown; code?: { sha: string; size: number }; panel?: boolean; at?: string | null; thresholds?: { warn?: number; bad?: number } | null; cut?: boolean }[];
  kind?: "artifact" | null;
  files?: { n: number; bytes: number } | null;
  // A task: done or not, who's on it, its threads; a group: its threads, how many people; a note: who's
  // on it, how many comments.
  done?: boolean;
  done_at?: string | null;
  people?: string[];
  threads?: { id: string; title: string | null; by?: string | null }[];
  members?: number;
  started?: string | null;
  updated?: string | null;
}
// One of a thread's latest messages, on its card: who said it (their agent, or a person by the name they go by).
export interface TheirSaid {
  id: string | null;
  from: "human" | "agent";
  who: string;
  text: string;
  at: string | null;
}

// What a thread is doing now, as its live line shows it: its latest step, how many, and its plan. `web`: the web pages
// it's at work on in a browser (its owner's alone: server/policy.ts).
export interface LiveLine {
  step?: Step | null;
  steps?: number;
  plan?: PlanItem[] | null;
  // Its latest turn's: how many tools it used, and when it started.
  turn_steps?: number;
  turn_start?: string | null;
  web?: WorkPage[];
}

// A thread its words may name, by its label (server/names.ts): its id, agent, label and title.
export interface NameRef {
  id: string;
  agent: string | null;
  label: string;
  title: string;
}

// A thread on its own page, as q/thread sends it: its record and its latest messages (`older`, the first of those that
// has more before it), and what's around it: the names its words may use, its workspaces, its agent's other threads,
// and the thread it was started from and the ones it started.
export interface ThreadQ {
  records: ThreadRecords;
  thread: `thread:${string}`;
  messages: `message:${string}`[];
  older: string | null;
  earlier: number;
  live?: LiveLine | null;
  runs?: RunSeen[] | null;
  work?: boolean;
  watching: number | false;
  names?: Record<string, NameRef>;
  workspaces?: string[];
  others?: Thread[];
  from?: Thread | null;
  started?: Thread[];
  beside?: Thread[];
  thread_rows?: Thread[];
}

// q/thread's records: the thread, with its files, and its messages.
export interface ThreadRecords {
  [key: `thread:${string}`]: Omit<Thread, "files" | "runs"> & { files?: FileView[] };
  [key: `message:${string}`]: Message;
}

// The chrome, as q/side sends it (server/side.ts): its records by `type:id`, each kind's keys in order, and what
// isn't a record; and the stream's version of it.
export interface SideQ {
  records: Record<string, SideRecord>;
  order: Record<string, string[]>;
  data: SideData;
  watching: number | false;
}

export type SideRecord = AgentRow | PageRow | NoteRow | GroupRow | MachineRow | WorkspaceRow | TaskRow | RoutineRow | ConnectorRow | Question | LaunchRow | FolderRow | Thread;

// The feed, as q/feed sends it: its cards' keys in order, their records, the live lines of its threads, and what its
// search found.
export interface FeedQ {
  records: Records;
  list: string[];
  next: string | null;
  live: Record<string, LiveLine>;
  counts: FeedCounts;
  menus: FeedMenus;
  found: { terms: Term[]; posts: Record<string, { exact: string[]; typo: string[]; hit: Pick<Message, "id" | "from" | "text"> | null }> } | null;
  watching: number | false;
  thread_rows?: Thread[];
}

// How many the feed has: in each status, and threads, pages and tasks in all.
export interface FeedCounts {
  states: Record<string, number>;
  threads: number;
  pages: number;
  tasks?: number;
  posts?: number;
}

// One of a thread's steps (plugin/cli/drivers/steps.ts's): something it said ("say"), or a tool it used, in turn
// `turn`. A tool's `done`: when it ended; `error`: why it failed; `images`: how many pictures its result held; `path`:
// the file it read or changed, `url`: the page it read or went to, with `page`, that page's title as its result said,
// or `server`: the MCP server on Connectors it called (transcript.ts stepLink), which its row shows by name.
export interface Step {
  id: string;
  mcpApp?: import("./mcp-apps.ts").McpAppLabel;
  kind: string;
  turn?: number;
  at?: string | null;
  tool?: string;
  title?: string;
  text?: string;
  // Said on its own once its turn was over (Hermes's self-improvement notes): never its reply, nor what it's on.
  aside?: boolean;
  done?: string | null;
  error?: string | null;
  images?: number;
  files?: { path: string; kind: string; add: number; del: number }[];
  path?: string;
  url?: string;
  page?: string;
  server?: string;
}

// The @ picker gets only a display row and an opaque selection. A start resolves
// the same scope, version and destination again on the page.
export type FlowScope = { thread?: string; page?: string; note?: string; workspace?: string; machine?: string; folder?: string };
export type FlowMention = {
  id: string; key: string; name: string; machine: string; place: string; steps: number;
  full?: boolean; asks?: string; code?: boolean; fromThread?: string;
};

// A routine as the page lists it (plugin/shared/routines.ts's routineSummary): its record, how it runs in words, an
// agent routine's prompt and who runs it, the version waiting for your OK, and how its last run went.
export type RoutineRow = Pick<Routine, "id" | "kind" | "name" | "about" | "on" | "page" | "keeps" | "live_v" | "code_v" | "last_ok" | "fails" | "agent" | "by" | "created"> & {
  historyOn?: string | null;
  generation?: number;
  revision?: string;
  target?: string;
  worktree?: boolean;
  mode?: import("./runtimes.ts").Mode;
  effort?: string;
  steps?: { id: string; name: string; agent?: string; kind: "agent" | "code" | "approval" | "decide"; worktree?: boolean }[];
  archived: { at: string; by: By | null; page?: string; note?: string } | null;
  every: RoutineSchedule;
  when: string;
  // Whether its runs post to the feed; null when they start no thread of their own.
  feed?: boolean | null;
  links: RoutineLink[];
  thread: string | null;
  reach: RoutineReach | null;
  runs_as?: string | null;
  root?: string | null;
  model?: string | null;
  prompt?: string;
  waiting: { v: number; at: string; summary: string; by: By | null } | null;
  last: (RoutineLast & { post: string | null }) | null;
  failing_since: string | null;
  stale: unknown;
  fix: { lid: string; agent: string | null; at: string; post: string | null } | null;
  next: string | null;
  running: boolean;
  threads?: [string, string][];
  // A watcher's (design/watchers.md): what it watches, the sentence it was read from and what was guessed
  // or left yellow, and how its last check went.
  watch?: RoutineWatch | null;
  said?: string | null;
  guessed?: string[];
  unsure?: WatchPart[];
  watching?: WatchingRow;
};
// How a watcher's last check went: when, how many matched (of how many there are), why it's stuck or paused, the
// connector it checks with, and what started matching last.
export interface WatchingRow {
  at: string | null;
  count: number | null;
  total: number | null;
  error: string | null;
  paused: string | null;
  connector: string | null;
  connector_name: string | null;
  matches: WatchItem[];
}

// S.data: the chrome (q/side, buildSide): each kind of record but threads, as a list in the server's order, and what
// isn't a record (server/side.ts's sideOf). Each kind is there once the chrome has it.
export type OpenFlowRun = {
  kind?: "code" | "approval" | "decide";
  source: "routine" | "pipeline" | "provider";
  flow: string;
  id: string;
  name: string;
  at: string;
  agent?: string;
  post?: string;
  machine?: string;
  needs?: boolean;
  offline?: boolean;
  item?: string;
  // The step one of several is at: which (from 1), of how many, and its own thread.
  step?: { name: string; n: number; of: number; post?: string };
};
export interface PageData {
  flow_runs?: OpenFlowRun[];
  agents?: AgentRow[];
  pages?: PageRow[];
  notes?: NoteRow[];
  groups?: GroupRow[];
  machines?: MachineRow[];
  workspaces?: WorkspaceRow[];
  // The tasks on Tasks, and the to-dos threads keep (`scope`), on them.
  tasks?: TaskRow[];
  todos?: TaskRow[];
  routines?: RoutineRow[];
  connectors?: ConnectorRow[];
  questions?: (Question & { at?: string })[];
  launches?: LaunchRow[];
  folders?: FolderRow[];
  // The machine agentbook-server runs on, by name, and its home folder.
  machine?: string;
  home?: string;
  github?: "connector" | null;
  preview?: string | null;
  ws_running?: number;
  cloning?: CloneRow[];
  // What's new on your bell.
  added?: Added[];
  // The page code the server hands out now.
  ui?: string | null;
  // The lines of Needs you you dismissed: key -> when what you dismissed happened.
  dismissed?: Record<string, string>;
  unread_counts?: { total: number; needs: number; updates: number };
  images?: ImageSummary[];
  boxes?: BoxRow[];
  // On this page's own person's: what wants a look in how this page's machine links their machines, or null.
  mesh_trouble?: string | null;
  prefs?: Pick<Prefs, "theme" | "auto_archive" | "private_terminals" | "agent_thread_titles" | "invisible">;
  // Your contacts who are online now, by username (server/presence.ts).
  online?: string[];
  // The pages and docs of other agentbooks shared with you.
  shared?: SharedRow[];
  // Who's asked into something of yours and hasn't answered, by what it is (group:<id>, task:<id>, page:<id>, note:<id>,
  // and for someone you invited, thread:<id> and agent:<id> too).
  asked?: Record<string, AskedRow[]>;
  // Whom you invited to be your contact, and who hasn't answered.
  invited?: InvitedRow[];
  // Your composer's presets and when each was last used, as /api/auth/me says them.
  presets?: { list: Preset[]; used: Record<string, Iso> };
  // Your machines logged out (Disconnect, Unlink), by name: their threads stay, and your Machines, Agents and
  // Workspaces tabs leave them off.
  machines_gone?: string[];
}

// An agent, with what the chrome counts of its threads (server/side.ts) and where it runs.
export type AgentRow = Agent & {
  // Deactivated agents remain visible on their profiles, but cannot start threads.
  inactive?: boolean;
  // Whether a thread of this one can start as a goal (goals.ts): its runtime has them, and its machine's agentbook too.
  goals?: boolean;
  mine?: boolean;
  owner?: string | null;
  machine?: string;
  offline?: boolean;
  machine_off?: boolean;
  // Its machine was logged out (Disconnect, Unlink): its threads stay, and it takes nothing more.
  machine_gone?: boolean;
  // Who its new threads start shared with, each with their role there (yours only).
  people?: { user: string; display_name: string; role?: Role; at: string }[];
  working?: number;
  ended?: number;
  finished?: number;
  done_total?: number;
  used?: string;
  syncing?: boolean;
  latest?: string | null;
  thread_repos?: string[];
  thread_models?: string[];
  thread_files?: number;
  // What it does on a schedule, in brief (its machine's routinesOf): how many, the next, and the ones failing.
  routines?: AgentRoutines | null;
  // The workflows a schedule should have started on it, and couldn't: when, why, and where each is on the page.
  pipelines?: { id: string; name: string; at: string; error: string; link: string }[];
  // Its own folder, an OpenClaw agent's: when it last did something there.
  workspace?: { at: string | null } | null;
  // Which of its machine's runtimes runs it (shared/runtimes.ts), the machine it runs on (OpenClaw's gateway's), and
  // whether agentbook reaches it there.
  runtime?: RuntimeId;
  host?: string | null;
  link?: { state: string; since?: string } | null;
  // A bot of yours (shared/bots.ts): how far its setup has got, and how it's reached.
  bot?: BotView | null;
  // The models its machine says it can run, the one it runs by default, and the efforts they take.
  models?: AgentModels;
  // Per-agent supported modes when a runtime's capabilities are discovered dynamically (generic ACP harnesses).
  modes?: Mode[];
  // Generic ACP harness metadata (never includes secret env values or arbitrary paths). `fresh`: no session of it has
  // said its modes yet.
  acp?: { source: "registry" | "custom"; registryId?: string; envKeys?: string[]; latest?: string | null; outdated?: boolean; state?: string; error?: string | null; fresh?: boolean };
  // It works on a repo it clones where it runs (Claude Agent, Devin), not in a folder.
  repos?: boolean;
  folders?: boolean;
  // With agentbook's channel in its app (Hermes's): whether a thread can start in the app's gateway now.
  gateway?: boolean;
  sessions?: number;
};

export interface AgentRoutines {
  past?: number;
  n: number;
  paused?: number;
  failing?: number;
  failed?: { id: string; name: string; at: string | null; error: string | null; times: number }[];
  running?: number;
  next?: string | null;
  last?: string | null;
}

export interface AgentModels {
  // `by`: who serves it, for an agent with several (Hermes's).
  list?: { id: string; name: string; by?: string; efforts?: string[]; effort?: string }[];
  default?: string;
  efforts?: string[];
  effort?: string;
}
// The effort levels a model takes, and its default: its own when it lists them (Codex's, none for one that takes
// none), else the agent's.
export function effortsOf(m: AgentModels | null | undefined, id: string | null | undefined): { efforts: string[]; effort: string | null } {
  const mod = m?.list?.find((x) => x.id === id);
  const own = Array.isArray(mod?.efforts);
  return { efforts: (own ? mod.efforts : m?.efforts) || [], effort: (own ? mod.effort : m?.effort) || null };
}

// The model a thread ran on, as its agent's list has it (Claude Code says "claude-opus-5-5"; its list has "opus"), or
// "" for one that isn't listed.
export function listedModel(list: { id: string }[] | null | undefined, ran: string | null | undefined): string {
  const family = String(ran || "").match(/^claude-([a-z]+)-/)?.[1];
  return list?.find((x) => x.id === ran || x.id === family)?.id || "";
}

// A page, with whether it's yours, you follow it or may change it, and its owner's machine (a dashboard's).
// `lean`: as the chrome sends it (server/side.ts's leanPage), its widgets without what they show but for its
// thumbnail; "stale" once the page has filled them in from an older version of it. `oks`: its list's items waiting
// for an OK. `role`: what its owner lets you do with it, when they put you on it (roles.ts).
// `talk`: what's said on it, in brief (pages.ts's pageTalk): how many comments are open.
// An artifact comes without its files, from the chrome and the feed (server/side.ts's briefArtifact): `type`, what they
// make it, and `size`, how many and their bytes; `last.more`, how many changes of its latest version aren't listed.
export type PageRow = Omit<Page, "machine" | "agents" | "last"> & { last?: PageLast & { more?: number }; type?: PageType; size?: { files: number; bytes: number }; agents?: AgentOnRow[]; talk?: { open: number; mark: string }; mine?: boolean; owner?: string | null; followed?: boolean; can_edit?: boolean; can_comment?: boolean; role?: Role | null; machine?: string | null; face?: unknown; shot?: string; posts?: { post: string }[]; lean?: boolean | "stale"; oks?: number };

// One agent on a thing, as its panel lists it. Someone else's that isn't shared with you has no name: only whose it is.
export interface AgentOnRow {
  id: string;
  name: string | null;
  kind: string | null;
  machine: string | null;
  mine: boolean;
  owner: string | null;
  role?: Role;
  at: string;
  by: string | null;
  // The doc it has that from, when that's one this is inside of.
  from?: string;
}

// A note in brief (the server's noteSummary): how it starts, its words, its open comments and suggestions counted, the
// threads it's tied to, and who's on it.
export type NoteRow = Omit<Note, "text" | "comments" | "suggestions" | "people" | "agents"> & {
  mine?: boolean;
  can_edit?: boolean;
  can_comment?: boolean;
  role?: Role | null;
  owner_name?: string;
  people?: { user: string; at: string; role?: Role; from?: string }[];
  start?: string;
  words?: number;
  comments?: number;
  suggestions?: number;
  threads?: string[];
  linked?: string[];
};

// A group, with its threads, files and notes counted (groupSummary).
export type GroupRow = Partial<Omit<Group, "members" | "agents">> & { agents?: AgentOnRow[] } & { id: string; members?: Partial<GroupMember>[] } & { mine?: boolean; in?: boolean; role?: Role | null; agents_most?: Role | null; posts?: number; files?: number; last_file?: GroupFile | null };

// A task, with its owner's username, and the parts of it that are WIPs when it ships more than one.
// `moved`: when its card last moved up the feed (task-changes.ts); `feed_archived`: it's ticked off, or you archived
// that card since. `in_hand`: a thread booked it for an agent, or for nobody yet, and starts that itself while its goal goes
// on, so it's nothing you do.
// `role`: yours on one that isn't yours. Its `agents`, and the most one of yours may do on it, are on its own page.
export type TaskRow = Omit<Task, "agents"> & { agents?: AgentOnRow[]; agents_most?: Role | null; role?: Role | null; mine?: boolean; on?: boolean; owner_name?: string; parts?: SharedPart[]; in_hand?: true; moved?: Iso | null; feed_archived?: boolean };

// A pull request or a branch of a task or a workspace shared with you, as its owner's page has it (sharedWips): the
// threads on it, and how its branch stands on the machine that has it (`where`).
export interface SharedPart {
  id: string;
  kind: string;
  repo?: string;
  url?: string;
  ref?: string;
  title?: string;
  branch?: string;
  landed?: boolean;
  visibility?: Visibility | null;
  threads?: string[];
  where?: { owner?: string; machine: string; dirty?: number; sha?: string; ahead?: number; behind?: number; base?: string; at?: string; subject?: string; commits?: unknown[]; worked?: unknown } | null;
  gh?: { number?: number; title?: string; head?: string; base?: string; closed?: string | null; created?: string } | null;
}

// A thread still starting, with the command that waits for its machine.
export type LaunchRow = Partial<Launch> & Pick<Launch, "id"> & { post?: string | null; waiting?: string | null; guest_of?: string | null; under?: string | null };

// A machine of the person's, or one shared with them.
// `here`: the machine agentbook-server runs on. Yours: what waits for it, and whether it signs.
export interface MachineRow {
  name: string;
  here?: boolean;
  mine?: boolean;
  online?: boolean;
  seen?: string | null;
  kind?: string;
  home?: string;
  clone_dir?: string;
  cli?: string | null;
  os?: string | null;
  // `track: "main"`: it follows main, runs `commit`, and would go to main's `head` (plugin/cli/update.ts). `alpha`: whether
  // it takes alpha releases, where one of agentbook's apps runs it.
  update?: { mode?: string; state?: string; to?: string; at?: string; error?: string; why?: string; checked?: { at: string; error?: string }; track?: string; commit?: string; head?: string; alpha?: boolean } | null;
  waiting?: number;
  signs?: boolean;
  // No thread there can be on Admin (server/core/commands.ts, runsItself).
  no_admin?: true;
  cloud?: CloudView | null;
  // With no `cloud` (no sandbox of it is known here): the provider's VM it says it is.
  runs_on?: RunsOn | null;
  people?: number;
  running?: number;
  // Its agents' past (shared/history.ts): waiting for its person to pick how much comes in, coming in, came in
  // within the last day (the welcome card says so until dismissed), or picked.
  history?: "pending" | "importing" | "imported" | "picked";
  // A spoke of yours (design/hubs-and-spokes.md): its agents see only its own pages, notes and the rest.
  spoke?: boolean;
}

// A workspace, with its threads running and when it was last used.
export type WorkspaceRow = Workspace & { mine?: boolean; live?: number; used?: string; pulls?: WorkspacePulls | null };

// A workspace's pull requests on GitHub, as the server last read them: as whom, the open ones and lately closed, and
// why it couldn't, with where to fix that.
export interface WorkspacePulls {
  login: string | null;
  pulls: GhPull[];
  heads?: number[];
  error?: string | null;
  fix?: { text?: string; url: string; label: string } | null;
}

// A pull request as a workspace lists it (server/integrations/pulls.ts's, with the threads that linked it, and the
// ones on its branch).
export interface GhPull {
  number: number;
  title: string;
  url: string;
  state?: string;
  head: string;
  base: string;
  sha?: string;
  updated?: string;
  closed?: string | null;
  checks?: PrChecks | null;
  linked?: string[];
  on_branch?: string[];
}

// A pull request found for Link a pull request (GET /api/sessions/:id/prs/find). One pasted that GitHub doesn't show you
// has only its url.
export interface FoundPull {
  url: string;
  title?: string;
  state?: string;
}

// A connector set up (Connectors): its kind and name, how it signed in (`via`), and whether it's off.
export interface ConnectorRow {
  id: string;
  kind: string;
  name?: string;
  via?: string;
  off?: boolean;
  settings?: Record<string, string>;
  states?: string[];
  close?: boolean;
  teams?: unknown;
  // Its last sync: going now, when it ended, what went wrong, and how many it brought in.
  syncing?: boolean;
  synced?: string | null;
  error?: string | null;
  count?: number;
  // Whose it is, the environment variable its key is read from, and whether its settings are fixed.
  who?: string | null;
  key_env?: string | null;
  locked?: boolean;
  // A data source's: the calls it makes, what it lacks to work, and the workspace and agent it's for.
  calls?: number;
  lacks?: string[] | string | null;
  workspace?: string | null;
  agent?: string | null;
  // One whose MCP server agents use (mcp-servers.ts), in the page's state: when it last changed, which server agentbook
  // knows it's (its id), and whether its sign-in ended.
  mcp?: string;
  server?: string | null;
  signed_out?: boolean;
}

// A folder a machine has threads in, or a checkout beside them (the composer's Where): its repo, its branch, and, when
// threads ran there, the branches with work on them (`wip`). The chrome sends the ones it names, with `full_v`, which
// changes as the rest do: a screen that lists them all gets those (FolderFull, `whole` once the page has filled them in),
// and the composer's Branch menu its `branches`. `gone`: branches its threads were on that aren't there any more.
export interface FolderRow {
  machine: string;
  root: string;
  name?: string;
  sessions?: number;
  live?: number;
  last?: string;
  remote?: string;
  url?: string;
  branch?: string | null;
  branches?: { name: string; at?: string }[];
  wip?: FolderWip[] | null;
  full_v?: string;
  whole?: boolean;
  gone?: string[];
  // Why its main branch, which its workspace keeps up to date, is behind the remote's (plugin/cli/main-branch.ts).
  main_stuck?: string;
  tab?: string;
}

// A folder's branches with work on them, all of them, and the ones gone, of every thread that ran there (q/folders): by
// the folder's id in the chrome, "<machine>|<folder>".
export interface FolderFull {
  id: string;
  full_v: string;
  wip?: FolderWip[] | null;
  gone: string[];
}
// Folders' in full, with the rows of other people's archived threads on those branches: whose they are says what you can do
// with one.
export interface FoldersQ {
  folders: FolderFull[];
  rows: Thread[];
}

// A branch of a folder's, as its machine lists it (cli/wip.ts): its threads, and how far it is from its base.
export interface FolderWip {
  id?: string;
  branch: string;
  posts?: string[];
  at?: string;
  subject?: string;
  ahead?: number;
  dirty?: number;
}

// GitHub, connected: who as.
export interface GithubInfo {
  user?: string;
}

// A repo being cloned for a workspace, on a machine.
export interface CloneRow {
  repo: string;
  machine?: string;
}

// How you and someone stand: contacts since `since`, or one asking the other (`asked`: you
// asked them, when; `asks_you`: they asked you, with `note`), and whether what they share with you is in your feed.
export interface ContactState {
  contact: boolean;
  since: string | null;
  asked: string | null;
  asks_you: string | null;
  note: string | null;
  following: boolean;
}
// Whether an agent of a contact's is in your feed (`on`), and whether that's its own setting (`set`) or your follow of
// its owner's; `contact`: whether its owner is your contact at all.
export interface AgentFollowState {
  on: boolean;
  set: "on" | "off" | null;
  contact: boolean;
}
// Your contacts and the asks waiting (GET /api/contacts): theirs to you, with what they said, and yours.
export interface ContactPerson {
  user: string;
  display_name: string;
  disabled?: boolean;
  remote?: unknown;
}
// What a contact sees of yours (GET /api/people/:username/sees), under what lets them see it: a thread in two groups
// they're in is under both, since taking them out of one leaves it showing through the other.
export interface Sees {
  counts: SeesCounts;
  // What they're on, with the threads of yours that shows them (`whose`: theirs or someone else's, with yours put in it). `role`: what they may do with it; `on`: they
  // come off it here (false: they're on it through the doc it's in, or it's a machine). `inside`: what else of yours it
  // shows them: the docs inside a doc; a group's artifacts, docs and tasks.
  on: (Share & { kind: Exclude<Share["kind"], "thread">; emoji?: string | null; page_kind?: string | null; role?: Role | null; on: boolean; archived?: boolean; new?: boolean; threads: SeenThread[]; inside?: SeenInside[] })[];
  // The threads they're on themselves.
  threads: SeenThread[];
  // Your agents they see, with what they may do on the threads each starts.
  agents: { id: string; name: string; role: Role | null; new?: boolean }[];
}
export interface SeenInside {
  kind: "page" | "note" | "task";
  id: string;
  title: string;
  emoji?: string | null;
  page_kind?: string | null;
  new?: boolean;
}
// A thread of yours someone sees, and how many changed files of it they read, with their diffs.
export interface SeenThread {
  id: string;
  title: string;
  // Its agent, by its id, and its name there (null for a thread of your own).
  agent: string | null;
  label: string | null;
  updated: string | null;
  files: number;
  // What they may do on it, when they're on it themselves.
  role?: Role | null;
  // They see it since less than a week ago (everything on the list can be: `on`, `inside`, `agents`).
  new?: boolean;
}
export type SeesCounts = Partial<Record<"threads" | "artifacts" | "groups" | "tasks" | "agents", number>>;

export interface ContactsList {
  contacts: (ContactPerson & { since: string | null; following: boolean })[];
  asks: (ContactPerson & { at: string | null; yours: boolean; note: string | null })[];
  // Your invites by email, waiting at the relay (the page's person's only).
  emails?: EmailInvite[];
}
export interface EmailInvite {
  code: string;
  email: string;
  at: string;
  expires: string;
  // The relay emailed them.
  sent: boolean;
  // When they accepted on the relay's page: your contact once their agentbook, off or not installed yet, takes the invite.
  accepted?: string;
}

// Something new on your bell: someone put you on something, asked to be your contact, or said yes.
export interface Added {
  kind: string;
  id?: string;
  by?: string;
  at?: string;
  seen?: boolean;
  news?: string;
  // On Needs you too, until it's answered, opened or dismissed (server/api/views.ts addedFor).
  needs?: boolean;
}
// A page, a doc, a group or a task of someone on another agentbook, shared with you (server/api/people-spaces.ts): asked into
// (`asked`) or on (`in`). `by`: whose, by their username here. `here`: their agentbook has sent a copy, and with it `updated`,
// `emoji`, `start` (what it says it's about, or how it starts), a page's or a doc's `type`, how many `threads` a group has,
// and whether a task is `done`, and when. `off`: when their agentbook was last heard from, while it doesn't answer and
// there's no copy yet.
export interface SharedRow {
  kind: "page" | "note" | "group" | "task";
  id: string;
  by: string;
  state: "asked" | "in";
  at: string;
  role: Role;
  title: string;
  here: boolean;
  // When that copy came: one that's open is read again as a newer one does.
  got?: string;
  type?: "doc" | PageType;
  updated?: string;
  emoji?: string;
  start?: string;
  threads?: number;
  done?: boolean;
  done_at?: string;
  off?: string;
}
// Someone on another agentbook asked into something of yours, as what, and when: not in it until they say yes.
// `invited`: someone you invited who isn't your contact yet (InvitedRow), put on it once they accept (`at`: when you
// invited them).
export interface AskedRow {
  user: string;
  role: Role;
  at: string;
  invited?: true;
}
// Someone you invited to be your contact who hasn't answered: their username, or the address your invite went to.
export interface InvitedRow {
  user: string;
  at: string;
}
// The key a line under the bell is dismissed by (bell.dismiss, with when it happened: the same thing again later is a
// new line).
export const addedKey = (x: Pick<Added, "kind" | "news" | "id"> & { by?: string | null }) => `new:${x.kind}:${x.news || ""}:${x.id}:${x.by || ""}`;

// A shared machine (Box), as its seat sees it.
export interface BoxRow {
  id: string;
  machine: string;
  owner?: string;
  seat: string;
  seated?: boolean;
  state: string;
}

// An image, as the page's state has it (server/images.ts's summary): `built` is its newest built version.
export interface ImageSummary {
  id: string;
  name: string;
  connector: string | null;
  v: number;
  updated: string;
  built: number | null;
  state: ImageBuild["state"] | null;
  step: string | null;
}

// A machine's cloud sandbox, as the server shows it (server/api/views.ts's cloudView): how waking it goes, what agentbook
// made it from, and on someone else's shared machine, whose it is.
export interface CloudView extends Pick<MachineCloud, "made" | "image" | "v" | "size" | "secrets" | "setting" | "setup_error" | "updating" | "gone" | "login"> {
  kind: string;
  sandbox: string;
  connector: string | null;
  waking: boolean;
  error: string | null;
  sleep?: { busy: boolean; until: string | null; error: string | null; capped?: number };
  shared?: { machine: string | null; owner: string | null };
}

// Menu counts are shared by the initial feed and subsequent feed events.
export interface FeedMenus {
  ctx: Record<string, number>;
  [menu: string]: Record<string, number>;
}

// A lookup of several threads uses the same records as the feed.
export interface ThreadsQ {
  records: Record<`thread:${string}`, Thread>;
}

// One full-text search hit returned by /api/q/search.
export interface SearchHit {
  kind: "message" | "thread" | "note" | "page" | "task" | "group";
  id: string;
  itemId?: string;
  title: string;
  label?: string;
  subtitle?: string;
  agent?: string | null;
  emoji?: string | null;
  // A page's, a group's or a note's picture, in place of its emoji.
  picture?: { image: string; type: string } | null;
  role?: "user" | "agent";
  archived?: boolean;
  at: string;
  snippet: string;
  score: number;
  href: string;
}

export interface SearchQ {
  query: string;
  indexing: boolean;
  hits: SearchHit[];
}

// Settings › Stats (server/stats.ts): what your agents and you did in a range, in your time zone. Times are in ms, and
// days are dates there ("2026-12-25").
export const STATS_RANGES = ["7", "30", "all"] as const;
export type StatsRange = (typeof STATS_RANGES)[number];
export interface StatsTotals {
  worked: number;
  threads: number;
  said: number;
  merged: number;
  lines: number;
  answered: number;
  tokens: number;
  cost: number;
}
// An agent, a model or a workspace, and how long agents worked as, on or in it. `id`: an agent's, for its picture; none
// on the row that adds up the rest. `cost`: a workspace's, what its threads' tokens come to (StatsQ's `spend`).
export interface StatsShare {
  name: string;
  id?: string | null;
  worked: number;
  cost?: number;
  rest?: number;
}
export interface StatsQ {
  range: StatsRange;
  now: StatsTotals;
  // The same number of days just before; null for all time.
  before: StatsTotals | null;
  by: "day" | "week" | "month";
  bars: { from: string; to: string; worked: number; tokens: number; cost: number }[];
  // Your messages by weekday (Monday first) and hour.
  clock: number[][];
  agents: StatsShare[];
  models: StatsShare[];
  workspaces: StatsShare[];
  // How long a question of theirs waited for you (the middle one), and the permissions you allowed of those you answered.
  answers: { median: number | null; allowed: number; permissions: number };
  // The tokens each model used, and what they come to in dollars at its maker's API prices (prices.ts; null: it has
  // none there, and `now.cost` leaves it out). `counted`: the part of `now.worked` whose tokens are counted, 0 to 1: a
  // machine with an older agentbook sends none, and logs from before can be gone. (`before` has 0 of both unless nearly
  // all of its time and this one's is counted.)
  spend: { counted: number; models: { name: string; tokens: number; cost: number | null; rest?: number }[] };
  records: {
    day: { day: string; worked: number } | null;
    thread: { id: string; title: string; worked: number } | null;
    together: { n: number; day: string } | null;
    streak: { days: number; from: string; to: string } | null;
  };
}

// The threads those days began, by project, as the thread map draws them (server/rings.ts): the oldest first. A thread
// says its agent, its project and the bar it started in by their places in the lists here, and another thread by its own.
export interface RingsQ {
  range: StatsRange;
  by: StatsQ["by"];
  bars: { from: string; to: string }[];
  // One maker's agents are side by side (`of`: its name), the maker with the most threads first. `color`: the place of
  // an agent's colour, which it has in every range; null: none of its own, as the last row, which adds up the rest
  // (`rest`: how many).
  agents: { id: string | null; name: string; of: string; color: number | null; rest?: number }[];
  // The one with the most threads first. A name of "" is no project, or, with `rest`, that many more of them.
  projects: { name: string; rest?: number }[];
  threads: RingThread[];
}
export interface RingThread {
  id: string;
  title: string;
  agent: number;
  project: number;
  bar: number;
  at: number;
  // 0 for none, and when its agent doesn't say.
  steps: number;
  // Its agent's name and its project's, for one the lists add up.
  who?: string;
  where?: string;
  // The thread that started it, those that wrote to it (and how often), and its subagents, each with how long it took.
  from?: number;
  talks?: [thread: number, times: number][];
  subs?: { title: string; ms: number | null }[];
}

// Query parameters are as sent on the URL; the server still applies its bounds and defaults.
export interface QueryContracts {
  "/api/q/thread/:id": {
    params: { id: string };
    query: { live?: string; n?: number; before?: string; around?: string };
    response: ThreadQ;
  };
  "/api/q/side": {
    params: {};
    query: { live?: string };
    response: SideQ;
  };
  "/api/q/threads": {
    params: {};
    query: { ids: string };
    response: ThreadsQ;
  };
  "/api/q/rows": {
    params: {};
    query: { ids: string };
    response: { rows: Thread[] };
  };
  "/api/q/folders": {
    params: {};
    query: { of?: string };
    response: FoldersQ;
  };
  "/api/q/feed": {
    params: {};
    query: { live?: string; filter?: string; sort?: string; order?: string; agent?: string; workspace?: string; page?: string; group?: string; feed?: string; people?: string; subs?: string; cards?: "board"; q?: string; n?: number; after?: string };
    response: FeedQ;
  };
  "/api/q/search": {
    params: {};
    query: { q: string; limit?: number; kind?: string };
    response: SearchQ;
  };
  "/api/q/stats": {
    params: {};
    query: { range?: string; tz?: string };
    response: StatsQ;
  };
  "/api/q/stats/rings": {
    params: {};
    query: { range?: string; tz?: string };
    response: RingsQ;
  };
}
export type QueryPath = keyof QueryContracts;
export type QueryInput<P extends QueryPath> = QueryContracts[P]["params"] & QueryContracts[P]["query"];
export type QueryResponse<P extends QueryPath> = QueryContracts[P]["response"];

// A page leaving a screen drops only the watch it was showing (v), not a newer one.
export interface LiveWatchRequest {
  live?: string;
  drop?: "open" | "feed" | "post";
  v?: number;
}

// A file's public fields are present even when policy removes its local storage details.
export type FileView = Pick<FileRecord, "id" | "post" | "from" | "name" | "title" | "size" | "draft" | "at"> & Partial<FileRecord>;

// Feed cards carry runs qualified by message id; a raw thread listing can still contain the stored map.
// `said`: on the board's cards alone, what it last said, in a line (last-said.ts), in place of its messages.
export type ThreadCard = Omit<Thread, "runs"> & { runs?: RunSeen[] | null; said?: string };

// Path values and query values are encoded separately, including scopes and pagination cursors.
export function queryUrl<P extends QueryPath>(path: P, input: QueryInput<P>): string {
  const params = new URLSearchParams();
  const pathKeys = new Set<string>();
  const url = path.replace(/:(\w+)/g, (_, key: string) => {
    pathKeys.add(key);
    return encodeURIComponent(input[key]);
  });
  for (const [key, value] of Object.entries(input)) if (value != null && !pathKeys.has(key)) params.set(key, String(value));
  return url + (params.size ? `?${params}` : "");
}

// Metadata beside the sidebar's ordered records; lists are assembled by the browser from those records.
export type SideData = Pick<PageData, "machine" | "github" | "preview" | "ws_running" | "cloning" | "added" | "ui" | "dismissed" | "unread_counts" | "images" | "boxes" | "mesh_trouble" | "machines_gone" | "online" | "shared" | "presets" | "flow_runs">;

// Talks omit file_id, and messages shown through a guest identify their source thread.
export type Message = Omit<StoredMessage, "file_id"> & { file_id?: string | null; guest?: string; agent?: string; to?: string[] };

// A thread's content before the query splits its record, messages, live line and runs.
export type ThreadPayload = Omit<Thread, "messages" | "files" | "runs"> & {
  messages?: Message[];
  files?: FileView[];
  questions?: (Question & { at?: string })[];
  polls?: FPostRow[];
  runs?: RunSeen[] | null;
};

// The server's staged thread response, before q/thread indexes and paginates its messages.
export interface ThreadSnapshot {
  record: ThreadRecords[`thread:${string}`];
  messages: Message[];
  live: LiveLine | null;
  runs: RunSeen[] | null;
  work: boolean;
}

// Decode the filter bar's URL into the feed contract, rather than forwarding arbitrary string keys.
export function feedQuery(search: URLSearchParams): QueryInput<"/api/q/feed"> {
  const count = search.get("n");
  const order = search.get("order");
  const people = search.get("people");
  return {
    filter: search.get("filter") ?? undefined,
    sort: search.get("sort") ?? undefined,
    ...(order ? { order } : {}),
    agent: search.get("agent") ?? undefined,
    workspace: search.get("workspace") ?? undefined,
    page: search.get("page") ?? undefined,
    group: search.get("group") ?? undefined,
    feed: search.get("feed") ?? undefined,
    ...(people ? { people } : {}),
    ...(search.get("cards") === "board" ? { cards: "board" as const } : {}),
    q: search.get("q") ?? undefined,
    live: search.get("live") ?? undefined,
    after: search.get("after") ?? undefined,
    n: count == null ? undefined : Number(count),
  };
}

// Someone's message on a thread of yours from their agentbook (`from: "them"`, which you sent on to its agent
// (`passed`), or is still held for you), or what you wrote back (`from: "you"`, `to`: the message of theirs it answers).
// `who`: their username on your page; `handle`: what they go by.
export interface PersonSaid {
  id: string;
  who: string;
  handle: string | null;
  name: string | null;
  from: "them" | "you";
  text: string;
  at: string;
  passed?: string | null;
  // When you rejected it, on your own threads.
  rejected?: string | null;
  held?: boolean;
  to?: string;
}
