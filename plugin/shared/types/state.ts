// The top-level store state shape and cold-history interface. Types only, which Node strips: nothing here runs.

import type { FeedSummary, FileRecord, HistoryPart, Launch, Message, OutboxEntry, Question, Todo } from "./activity.ts";
import type { ThreadMark } from "./threads.ts";
import type { Agent } from "./agents.ts";
import type { Iso } from "./common.ts";
import type { Group, GroupEvent, GroupFile, GroupNote, GroupPost } from "./groups.ts";
import type { Talk, ThreadGuest, ThreadPings } from "./guests.ts";
import type { Note, NoteVersion } from "./notes.ts";
import type { Page, PagePost, PageVersion } from "./pages.ts";
import type { Routine, RoutineCode, RoutineRun, RoutineThread } from "./routines.ts";
import type { AgentFollows, AgentPeople, AutoArchived, Box, Contact, FeedArchived, Image, ImageBuild, LaunchPeople, MachineCloud, NewsItem, PersonFollow, Prefs, ThreadPeople } from "./server.ts";
import type { Task, WipSet, Workspace } from "./tasks.ts";
import type { FeedPost, FeedSource } from "../feed-posts.ts";
import type { PipelineVersion, SavedPipeline } from "../saved-pipelines.ts";
import type { Session } from "./threads.ts";

// A store's state. Maps are by id; lists are in order, oldest first unless said. The parts marked "server only" are
// made by the first op that needs them, on agentbook-server's own store.
export interface State {
  // The last op applied.
  seq: number;
  agents: Record<string, Agent>;
  // Threads, by the page's id for them (Claude Code's session id, or its process before it has one).
  sessions: Record<string, Session>;
  // Each running process's thread: process -> thread id.
  procs: Record<string, string>;
  launches: Record<string, Launch>;
  questions: Question[];
  // Agents' to-dos from before they were tasks: replayed from old logs, then moved.
  todos: Todo[];
  // Newest first.
  files: FileRecord[];
  messages: Message[];
  outbox: OutboxEntry[];
  workspaces: Record<string, Workspace>;
  tasks: Record<string, Task>;
  pages: Record<string, Page>;
  page_versions: PageVersion[];
  routines: Record<string, Routine>;
  routine_code: RoutineCode[];
  routine_runs: RoutineRun[];
  groups: Record<string, Group>;
  group_notes: GroupNote[];
  group_files: GroupFile[];
  group_events: GroupEvent[];
  // The group each thread is in, by thread.
  group_posts: Record<string, GroupPost>;
  notes: Record<string, Note>;
  note_versions: NoteVersion[];
  thread_guests: Record<string, ThreadGuest>;
  // How far each thread has heard its guests' messages: thread -> the time it heard up to.
  thread_seen: Record<string, Iso>;
  // Peer-ping grants per host thread or talk.
  thread_pings: Record<string, ThreadPings>;
  talks: Record<string, Talk>;
  // What you set on threads and agents on this page, as it travels to your other machines' pages, by machine and id.
  thread_marks: Record<string, ThreadMark>;
  // The WIPs of many from before tasks held pull requests: read once, to move them onto tasks.
  wip_sets: Record<string, WipSet>;
  // The page each thread's person put it on by hand, by thread.
  page_posts: Record<string, PagePost>;
  // By `${agent}|${user}`, and "seeded" once follows.seed ran.
  agent_follows: AgentFollows;
  // By `${person}|${user}`.
  person_follows: Record<string, PersonFollow>;
  // By the two people's account ids in order, `${a}|${b}`.
  contacts: Record<string, Contact>;
  // The people on a thread besides its owner, by the page's id of the thread.
  thread_people: Record<string, ThreadPeople>;
  // The people each agent is shared with, by the page's id of the agent, and the ones picked for a thread that hasn't
  // started, by its launch's.
  agent_people: Record<string, AgentPeople>;
  launch_people: Record<string, LaunchPeople>;
  // A person's archived page updates, by their account id.
  feed_archived: Record<string, FeedArchived>;
  // The cloud sandbox each machine runs in, by machine (device id). Server only.
  machine_cloud: Record<string, MachineCloud>;
  images: Record<string, Image>;
  image_builds: Record<string, ImageBuild>;
  // Shared machines, by machine. Server only.
  boxes: Record<string, Box>;

  // When each person last opened the bell, by account id. Server only.
  bell_seen: Record<string, Iso>;
  // When each person last cleared the bell, by account id. Server only.
  bell_cleared: Record<string, Iso>;
  // Lines each person took off the bell: account id -> line key -> when what they dismissed happened (or ""). Server only.
  bell_dismissed: Record<string, Record<string, string>>;
  // Per-person thread read cursors and manual unread toggles. Server only.
  thread_reads?: Record<string, Record<string, ThreadRead>>;
  // Per-person unread watermark: activity at or before this time starts read unless manually marked unread. Server only.
  unread_since?: Record<string, Iso>;
  // Threads started on a routine from its page, by routine key, newest 20. Server only.
  routine_threads: Record<string, RoutineThread[]>;
  // Each person's settings, by account id. Server only.
  prefs: Record<string, Prefs>;
  // Threads Auto-archive archived, by thread. Server only.
  auto_archived: Record<string, AutoArchived>;
  // News for each person's bell, by account id, newest 50. Server only.
  news: Record<string, NewsItem[]>;
  // Threads off every list while their person has Private terminals on: thread -> account id. Server only.
  private_off: Record<string, string>;
  // Launches that started a thread in a group, which joined it once. Server only.
  group_launched: Record<string, true>;
  // Posts on people's feeds (feed-posts.ts), by id. Server only.
  feed_posts: Record<string, FeedPost>;
  // The keys people made to post on their feeds with, by id. Server only.
  feed_sources: Record<string, FeedSource>;
  // Pipelines (saved-pipelines.ts), by id, and their versions, oldest first. Server only.
  pipelines: Record<string, SavedPipeline>;
  pipeline_versions: PipelineVersion[];

  // What reads a thread's history when memory may not hold it (store.ts's warm); not saved with the state.
  readonly cold?: ColdHistory;
  // Which threads its changes touched (touched.ts, whose type the page's own check can't read); not saved with the state either.
  readonly touched?: { at(id: string): number; since(n: number): string[]; every(): void; readonly now: number; readonly all: number };
}

// What reads threads whose history is out of memory (store.ts).
export interface ThreadRead {
  read_at?: Iso | null;
  manual_unread?: boolean;
}
export type UnreadReason = "permission" | "question" | "needs_you" | "turn" | "pr" | "flag" | "reply";

export interface ColdHistory {
  has(post: string): boolean;
  summary(post: string): FeedSummary | undefined;
  warm(post: string): void;
  file(fid: string): void;
  rows<P extends HistoryPart>(part: P, posts?: Set<string> | null): State[P];
  on<P extends HistoryPart>(part: P, post: string): State[P]; // one thread's, still out of memory
  row<P extends HistoryPart>(part: P, id: string): State[P][number] | null;
  messagesChunk(afterOrd: number, limit: number): { ord: number; post: string | null; item: Message }[];
}
