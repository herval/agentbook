// agentbook store: the state the server works on, in memory, kept in storage.db, through its tables there (storage/store.ts).
// Every change is an op, and apply() is the only place state changes, dispatching each op to its domain reducer
// (reducers/*, pages.ts, notes.ts, routines.ts, groups.ts, guests.ts, talks.ts, task-ship.ts). Each op is written
// to the database as it's committed; the state itself is written as a checkpoint every few seconds and at exit.
// Starting up loads the checkpoint and replays the ops after it, so the state comes back exactly, including which
// events were already delivered to sessions. The database keeps every thread's whole history; memory holds some
// threads' (warm), so what reads one thread's goes through warm(), conversationOf() or fileOf().
//
// The model: an agent (Claude) has sessions, and each session is a post. A post is keyed by Claude Code's
// session id, so resuming a conversation brings back its post and /clear starts a new one. `procs` maps
// each running Claude Code process to the post it's on; hooks and the MCP server address it by process.

import { held } from "./fallbacks.ts";
import { goalRests, goalWhy, openingLine, unanswered, withLead } from "./goals.ts";
import fs from "node:fs";
import path from "node:path";
import { goesInReply, isPicture, lifeKept, lifeOf } from "./life.ts";
import { isCorrupt, Storage, STORAGE_FILE } from "./storage.ts";
import { REWRITE } from "./storage/store.ts";
import { HOME } from "./home.ts";
import { applyRoutine, mergeRoutineOk, routineCodeGains, takesFlowCopy } from "./routines.ts";
import { applyPipeline } from "./saved-pipelines.ts";
import { plainMentions } from "./mentions.ts";
import { applyPage, pageOfPost, pageSummary, postPages } from "./pages.ts";
import { stepTurn } from "./pipelines.ts";
import { applyGroup, groupPostsFrom, groupSummary } from "./groups.ts";
import { dropTypedOn } from "./notes-hubs.ts";
import { applyNote } from "./notes.ts";
import { applyFeedPost } from "./feed-posts.ts";
import type { FeedPost } from "./feed-posts.ts";
import { mergePoll } from "./polls.ts";
import { applyGuest } from "./guests.ts";
import { applyTalk, mergeTalk } from "./talks.ts";
import { applyMark, mergeMarks } from "./marks.ts";
import { applyTaskShip } from "./task-ship.ts";
import { uuidv7 } from "./ids.ts";
import { CHECK_ROWS, checkKept, Touched } from "./touched.ts";
import { presetName } from "./presets.ts";
import { applyAgent } from "./reducers/agents.ts";
import { applyFollow } from "./reducers/follows.ts";
import { applyLaunch, helloLaunch, wakes, wakesNow, wokenBy } from "./reducers/launches.ts";
import { applyMessage } from "./reducers/messages.ts";
import { applyFile, applyQuestion, applyTodo } from "./reducers/questions.ts";
import { applyServer } from "./reducers/server.ts";
import { applySession, foldedInto, freeName, keepsNothing, pinsOf, pinTexts } from "./reducers/sessions.ts";
import { applyTask, applyWorkspace, linkPost } from "./reducers/tasks.ts";
import { markRuns } from "./routine-feed.ts";
import { latestFirst, within } from "./times.ts";
import { isListed } from "./runtimes.ts";
import type { LiveLine } from "./api.ts";
import type { ApplyContext } from "./reducers/common.ts";
import type { Logged, Op, OpKind, OpOf, RecordKind, RecordRows } from "./ops.ts";
import type { FeedSummary, FileRecord, HistoryPart, Iso, Launch, Message, OutboxEntry, Page, Question, RoutineCode, RoutineOk, Session, SessionFailure, State, Talk, ThreadMark } from "./types.ts";

// The data folder, and where files are kept in it (or elsewhere, e.g. on a bigger disk).
export { HOME, foldedInto, helloLaunch, keepsNothing };
// agentbook-cli's own folder in it (agentbook-server's is server/).
export const CLI_HOME = path.join(HOME, "cli");
export const FILES_DIR = process.env.AGENTBOOK_FILES || path.join(CLI_HOME, "files");
// The one database everything here is kept in (storage.ts), and agentbook-cli's own from before it, folded in once.
export const DB_FILE = path.join(HOME, STORAGE_FILE);
export const CLI_DB_BEFORE = path.join(CLI_HOME, "agentbook.db");
const CHECKPOINT_MS = Number(process.env.AGENTBOOK_CHECKPOINT_MS || 5000);
// A start is on the page for 10 minutes, and then its thread is. One that couldn't start stays, with its Retry, as
// long as its server keeps the start it sent (server/relay.ts's prune), which is what Retry sends again: two days,
// unless it's archived first.
export const FAILED_START_KEPT_MS = 2 * 86400e3;
// How long a machine's log keeps an op its server has (AGENTBOOK_LOG_DAYS, a day at least): long enough that a server
// restored from a backup up to a week old gets back what it lost (uplink.ts). Its server keeps them for good.
const ACKED_DAYS = Math.max(1, Number(process.env.AGENTBOOK_LOG_DAYS) || 7);
// How many messages memory holds, of whole threads; the database keeps them all (warm, settle).
const MEMORY_MESSAGES = Number(process.env.AGENTBOOK_MEMORY_MESSAGES || 8000);
// A thread's history: what of it can be out of memory, its rows kept (storage/store.ts's `paged`).
const HISTORY: HistoryPart[] = ["questions", "files", "messages"];
// A part of threads' history, as paging it in and out of memory handles it: records of one thread or another each.
type Paged = { id?: string; post?: string | null }[];
// The ops that change a thread's history, which need all of it in memory.
const HISTORY_OPS = new Set(["message.add", "message.release", "message.files", "message.text", "message.drop", "message.fail", "message.retry", "question.ask", "file.add"]);
const FILE_OPS = new Set(["file.remove", "file.blob", "file.size"]);
// A thread used within this stays in memory.
const QUIET_MS = 3600e3;

// A store's state before its first op: every part there, empty.
export const emptyState = (): State => ({ seq: 0, agents: {}, sessions: {}, procs: {}, launches: {}, questions: [], todos: [], files: [], messages: [], outbox: [], workspaces: {}, tasks: {}, pages: {}, page_versions: [], routines: {}, routine_code: [], routine_runs: [], groups: {}, group_notes: [], group_files: [], group_events: [], group_posts: {}, notes: {}, note_versions: [], thread_guests: {}, thread_seen: {}, thread_pings: {}, talks: {}, thread_marks: {}, wip_sets: {}, page_posts: {}, agent_follows: {}, person_follows: {}, contacts: {}, thread_people: {}, agent_people: {}, launch_people: {}, feed_archived: {}, machine_cloud: {}, images: {}, image_builds: {}, boxes: {}, bell_seen: {}, bell_cleared: {}, bell_dismissed: {}, routine_threads: {}, prefs: {}, auto_archived: {}, news: {}, private_off: {}, group_launched: {}, feed_posts: {}, feed_sources: {}, pipelines: {}, pipeline_versions: [] });

export type Store = ReturnType<typeof createStore>;
// What createStore takes (below).
export interface StoreOptions {
  storage?: Storage | null;
  scope?: string;
  file?: string | null;
  was?: string | null;
  filesDir?: string;
  outbox?: boolean;
  legacy?: boolean;
  acks?: boolean;
  moveCorrupt?: boolean;
  // The names of its person's threads on their other machines, as their server last said: a new thread here takes
  // none of them (freeName).
  namesElsewhere?: () => Iterable<string>;
}

// A store: the state, its rows in a Storage (under `scope`), and the ops that change it. `filesDir` is where the
// files its ops name are kept. One the server keeps for a machine (`outbox: false`) has nothing to deliver to
// sessions: what reaches them goes to that machine as commands. `legacy`: an events.jsonl from before the database,
// in the folder of the database it had before (`was`), is imported once.
// `acks`: a machine's store (agentbook-cli's), whose ops go to a server: its log keeps every op the server hasn't
// acknowledged, however old (setAcked), and prunes what it has once it's a week old (ACKED_DAYS), not 30 days.
// Its storage: `storage`; else one of its own whose database is `file` (tests); else this machine's (DB_FILE), as
// agentbook-cli's store, with what its database from before storage.db had (`was`: CLI_DB_BEFORE) folded in once.
// The records an op changes that belong to a machine: [its part of the state, its id] each. By the op's kind (its
// name before the dot), or by the op itself (BY_OP); a thread that leaves a group (`left`) changes that group too.
const BY_PREFIX: Record<string, [RecordKind, string]> = { page: ["pages", "pid"], note: ["notes", "nid"], routine: ["routines", "rid"], group: ["groups", "gid"], task: ["tasks", "tid"], workspace: ["workspaces", "wid"], talk: ["talks", "tid"], fpost: ["feed_posts", "fid"], fsource: ["feed_sources", "sid"], pipeline: ["pipelines", "pid"] };
const BY_OP: Record<string, [RecordKind, string]> = { "thread.guest": ["thread_guests", "gid"], "mark.set": ["thread_marks", "id"] };
export function recordsOfOp(op: { t: string }): [RecordKind, string][] {
  const o = op as unknown as Record<string, unknown>;
  if (op.t === "record.put" || op.t === "record.machine") return typeof o.id === "string" ? [[o.kind as RecordKind, o.id]] : [];
  const by = BY_OP[op.t] || BY_PREFIX[op.t.slice(0, op.t.indexOf("."))];
  const out: [RecordKind, string][] = by && typeof o[by[1]] === "string" ? [[by[0], o[by[1]] as string]] : [];
  if ((op.t === "group.post" || op.t === "group.item") && typeof o.left === "string" && o.left !== o.gid) out.push(["groups", o.left]);
  if ((op.t === "routine.run" || op.t === "routine.result") && o.write) out.push(["pages", (o.write as { pid: string }).pid]);
  return out;
}
// The rows that hang off each kind of record, by the field that names it.
export const RECORD_ROWS: Record<RecordKind, [RecordRows, string][]> = { pages: [["page_versions", "page"]], notes: [["note_versions", "note"]], routines: [["routine_code", "routine"], ["routine_runs", "routine"]], groups: [["group_notes", "group"], ["group_files", "group"], ["group_events", "group"]], tasks: [], workspaces: [], talks: [], thread_guests: [], thread_marks: [], feed_posts: [], feed_sources: [], pipelines: [["pipeline_versions", "pipeline"]] };
// Whether two rows with one id are the same row: made at the same time, with the same bytes (a file's two versions made on
// two pages in the same millisecond aren't).
export const sameRow = (a: Record<string, unknown>, b: Record<string, unknown>): boolean => a.at === b.at && (a.sha ?? null) === (b.sha ?? null);
// A record from another page (record.put): the later change wins, and its rows are kept with the ones here. A row
// with the same id as one here but made at another time (a version two pages each made) is kept too, its id told
// apart by when. One made at the same time is the same row: it takes the place of the one here only from the page
// of the record's machine (`exact`), which sends it again with this page's ids.
// A copy as new as the one here is taken too: the same change, with this page's ids (server/records.ts). A group's
// threads (`posts`) are kept as group_posts, not on it: a later copy's are all it has, one as new adds the ones it
// lacks. A thread of your own keeps the messages of both copies. A note is put together before it gets here
// (notes-hubs.ts), and how much has happened on it only goes up.
function putRecord(state: State, op: Extract<Op, { t: "record.put" }>, now: Iso, coldRun: (id: string) => Record<string, unknown> | undefined) {
  const recs = state[op.kind] as Record<string, { changed?: string }> | undefined;
  if (!recs) return;
  const here = recs[op.id];
  const got = { ...op.record } as { changed?: string; posts?: unknown };
  const posts = op.kind === "groups" ? got.posts : undefined;
  if (op.kind === "groups") delete got.posts;
  const flow = op.kind === "routines" ? takesFlowCopy(state.routines[op.id], op.record, op.from)
    : op.kind === "pipelines" ? takesFlowCopy(state.pipelines[op.id], op.record, op.from) : undefined;
  if (flow === false) return;
  const newer = flow || (!!op.record && (!here || String(got.changed || "") >= String(here.changed || "")));
  const later = newer && (!here || String(got.changed || "") > String(here.changed || ""));
  if (op.record && op.kind === "talks" && here) recs[op.id] = mergeTalk(here as Talk, { ...got, id: op.id } as Talk) as never;
  // Marks: each from the copy that set it later.
  else if (op.record && op.kind === "thread_marks") recs[op.id] = mergeMarks(here as ThreadMark, { ...got, id: op.id } as ThreadMark).mark as never;
  // A post with a poll: the votes of both copies.
  else if (op.record && op.kind === "feed_posts" && (here as FeedPost)?.poll && (got as FeedPost).poll) recs[op.id] = { ...(later ? got : here), id: op.id, poll: later ? mergePoll((here as FeedPost).poll, (got as FeedPost).poll) : mergePoll((got as FeedPost).poll, (here as FeedPost).poll) } as never;
  else if (newer) recs[op.id] = { ...got, id: op.id, ...(op.kind === "notes" && here ? { rev: Math.max(Number((got as { rev?: number }).rev) || 0, (Number((here as { rev?: number }).rev) || 0) + 1) } : {}) } as never;
  for (const [part, field] of RECORD_ROWS[op.kind] || []) {
    const rows = op.rows?.[part];
    if (!rows?.length || !Array.isArray(state[part])) continue;
    const list = state[part] as unknown as Record<string, unknown>[];
    const at = new Map(list.map((r) => [String(r.id), r]));
    function lookup(id: string) {
      if (part === "routine_runs" && !at.has(id)) {
        const older = coldRun(id);
        if (older) {
          at.set(id, older);
          list.push(older);
        }
      }
      return at.get(id);
    }
    for (const r of rows) {
      const mine = lookup(String(r.id));
      if (mine && sameRow(mine, r) && (part !== "routine_runs" || mine[field] === op.id)) {
        if (part === "routine_runs" && !mine.pending && r.pending) continue;
        if (part === "routine_code" && mine[field] === op.id) {
          const ok = mergeRoutineOk(mine.ok as RoutineOk | null, r.ok as RoutineOk | null);
          if (op.exact) {
            const id = mine.id;
            for (const k of Object.keys(mine)) delete mine[k];
            Object.assign(mine, r, { [field]: op.id, id, ok, [REWRITE]: true });
          } else if (routineCodeGains(mine as unknown as RoutineCode, r as unknown as RoutineCode)) {
            Object.assign(mine, { ok, ...(!mine.passed && r.passed ? { passed: r.passed } : {}), [REWRITE]: true });
          }
          continue;
        }
        // In place, keeping its place in the list (and its table's), and written again.
        if ((op.exact || (part === "routine_runs" && mine.pending && !r.pending)) && mine[field] === op.id) {
          const id = mine.id;
          for (const k of Object.keys(mine)) delete mine[k];
          Object.assign(mine, r, { [field]: op.id, id, [REWRITE]: true });
        }
        continue;
      }
      const row = { ...r, [field]: op.id, ...(mine ? { id: `${r.id}~${Date.parse(String(r.at)) || 0}` } : {}) };
      if (mine && lookup(String(row.id))) continue;
      list.push(row);
      at.set(String(row.id), row);
    }
    // A file's versions made in the same millisecond: in the same order on every page, so one is the latest on all.
    const tie = (a: Record<string, unknown>, b: Record<string, unknown>) => (part === "group_files" ? String(a.path).localeCompare(String(b.path)) || Number(a.v) - Number(b.v) || String(a.sha || "").localeCompare(String(b.sha || "")) : 0);
    list.sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")) || tie(a, b));
  }
  if (op.kind === "notes") state.note_versions = dropTypedOn(state.note_versions, state.notes[op.id]);
  if (newer && op.kind === "groups" && posts && typeof posts === "object") groupPostsFrom(state, op.id, posts as Parameters<typeof groupPostsFrom>[2], now, later);
}
// The op that makes each record that belongs to a machine, and its field for the record's id: it says `machine` as
// it's made (server/core/machines.ts stamps it).
export const MADE: Record<string, [RecordKind, string]> = { "page.create": ["pages", "pid"], "task.add": ["tasks", "tid"], "note.create": ["notes", "nid"], "routine.write": ["routines", "rid"], "group.create": ["groups", "gid"], "workspace.add": ["workspaces", "wid"], "talk.create": ["talks", "tid"], "thread.guest": ["thread_guests", "gid"], "fpost.put": ["feed_posts", "fid"], "fsource.put": ["feed_sources", "sid"], "pipeline.save": ["pipelines", "pid"] };
export function createStore({ storage = null, scope = "cli", file = null, was, filesDir = FILES_DIR, outbox = true, legacy = true, acks = false, moveCorrupt = false, namesElsewhere = () => [] }: StoreOptions = {}) {
  const own = !storage && !file;
  storage = (storage || (file ? Storage.at(file, { moveCorrupt }) : Storage.open(HOME, { moveCorrupt }))).hold();
  if (was === undefined) was = own ? CLI_DB_BEFORE : null;
  const home = file ? path.dirname(file) : was ? path.dirname(was) : storage.root;
  const LOG = path.join(home, "events.jsonl"); // before the database: imported once, then kept as a backup
  if (own || file || legacy) fs.mkdirSync(home, { recursive: true });
  const kept = storage.files(filesDir); // its files' folder (a `files` here is a message's)
  filesDir = kept.dir;
  fs.mkdirSync(filesDir, { recursive: true });
  const state = emptyState();
  // What onChange hears: each op as it was applied.
  const listeners = new Set<(op: Logged) => void>();

  // Memory holds each thread's history (its questions, files and messages) whole or not at all. Past
  // MEMORY_MESSAGES, the threads used least lately go back to the database after a checkpoint (settle), and come
  // back whole when anything reads or changes them (warm); their rows stay either way. `cold`: what the feed shows
  // of each thread that's out (feedOf). `used`: when each thread's history was last read or changed (ms).
  const cold = new Map<string, FeedSummary>();
  const used = new Map<string, number>();
  const touched = new Touched();
  const history: Record<HistoryPart, Paged> = state;
  function warm(post: string | null | undefined, at = Date.now()): void {
    if (!post) return;
    if (!(used.get(post) > at)) used.set(post, at);
    if (!cold.has(post)) return;
    cold.delete(post);
    touched.thread(post);
    for (const part of HISTORY) {
      const back = tables.pageIn(part, post);
      if (back.length) history[part] = tables.inOrder(part, [...history[part], ...back]);
    }
  }
  const warmFile = (fid: string | null | undefined): void => {
    if (fid && cold.size && !state.files.some((f) => f.id === fid)) warm(tables.postOf("files", fid));
  };
  // Right after a checkpoint, when the database has all of it: threads back to it until memory holds no more
  // messages than it should. Not one asking you something, holding messages of yours (queued, or to send again),
  // or used within the hour.
  function settle() {
    if (state.messages.length <= MEMORY_MESSAGES) return;
    const count = new Map<string, number>();
    for (const m of state.messages) count.set(m.post, (count.get(m.post) || 0) + 1);
    const stays = new Set<string>();
    for (const q of state.questions) if (unanswered(q)) stays.add(q.post);
    for (const m of state.messages) if (m.queued || m.failed) stays.add(m.post);
    const lately = (p: string): number => Math.max(used.get(p) || 0, Date.parse(state.sessions[p]?.updated) || 0);
    const now = Date.now();
    const going = new Set<string>();
    let left = state.messages.length;
    for (const p of [...count.keys()].filter((p) => !stays.has(p) && now - lately(p) > QUIET_MS).sort((a, b) => lately(a) - lately(b))) {
      if (left <= MEMORY_MESSAGES) break;
      going.add(p);
      left -= count.get(p);
    }
    if (!going.size) return;
    const gone: Record<string, Partial<Record<HistoryPart, Paged>>> = {};
    for (const part of HISTORY) {
      const out = history[part].filter((x) => going.has(x.post));
      history[part] = history[part].filter((x) => !going.has(x.post));
      tables.pageOut(part, out);
      for (const x of out) ((gone[x.post] ||= {})[part] ||= []).push(x);
    }
    for (const p of going) {
      // Each part's records, as they went.
      cold.set(p, feedOf(gone[p].messages as Message[], gone[p].files as FileRecord[], gone[p].questions as Question[], state.sessions[p]));
      used.delete(p);
      touched.thread(p);
    }
  }
  // For what reads a thread's history (warm, fileOf, outOfMemory below), not part of what's saved.
  Object.defineProperty(state, "cold", {
    value: {
      has: (post) => cold.has(post),
      summary: (post) => cold.get(post),
      warm: (post) => warm(post),
      file: warmFile,
      rows: (part, posts) => (cold.size ? tables.rows(part, (p) => cold.has(p) && (!posts || posts.has(p))) : []),
      on: (part, post) => tables.rowsOn(part, post),
      row: (part, id) => tables.rowById(part, id),
      messagesChunk: (afterOrd, limit) => tables.messagesChunk(afterOrd, limit),
    },
  });
  Object.defineProperty(state, "touched", { value: touched });

  const filePath = (stored: string) => kept.path(stored);

  function apply(op: Logged) {
    state.seq = Math.max(state.seq, op.seq);
    touched.op(op);
    const now = op.at;
    const { post: pid, fid } = op as { post?: string | null; fid?: string };
    if (HISTORY_OPS.has(op.t)) warm(pid, Date.parse(now) || Date.now());
    else if (FILE_OPS.has(op.t)) warmFile(fid);
    const ctx: ApplyContext = { now, seq: op.seq, outbox, warm, filePath };
    // The threads its words name, on its thread (pinned, above): the latest pin of a name is the one it keeps.
    const pins = (op as { pins?: Record<string, string> }).pins;
    if (pins && pid && state.sessions[pid]) state.sessions[pid].pins = { ...state.sessions[pid].pins, ...pins };

    switch (op.t) {
      case "session.hello":
      case "session.status":
      case "session.gone":
      case "session.sleep":
      case "session.post":
      case "session.update":
      case "session.pr":
      case "session.attach":
      case "session.shape":
      case "session.run":
      case "session.flag":
      case "session.off":
      case "session.group":
      case "session.wip":
      case "session.paged":
      case "session.booked":
      case "session.when":
      case "session.visibility":
      case "session.where":
      case "session.landed":
      case "session.skills":
      case "session.mcps":
      case "session.paused":
      case "session.from":
      case "session.pipeline":
      case "session.model":
      case "session.mode":
      case "session.effort":
      case "session.fallback":
      case "session.goal":
      case "session.fold":
      case "session.snapshot":
        applySession(state, op, ctx);
        break;
      case "agent.hello":
      case "agent.profile":
      case "agent.avatar":
      case "agent.visibility":
      case "agent.rename":
      case "agent.hidden":
      case "agent.job_feed":
      case "agent.fallbacks":
      case "agent.gone":
      case "agent.remove":
      case "agent.visual":
        applyAgent(state, op, now);
        break;
      case "launch.add":
      case "launch.cloned":
      case "launch.step":
      case "launch.started":
      case "launch.fail":
      case "launch.retry":
      case "launch.archive":
        applyLaunch(state, op, now);
        break;
      case "question.ask":
      case "question.pass":
      case "question.answer":
        applyQuestion(state, op, ctx);
        break;
      case "todo.add":
      case "todo.done":
      case "todo.remove":
        applyTodo(state, op, ctx);
        break;
      case "file.add":
      case "file.remove":
      case "file.blob":
      case "file.size":
        applyFile(state, op, ctx);
        break;
      case "message.add":
      case "message.release":
      case "message.files":
      case "message.text":
      case "message.drop":
      case "message.fail":
      case "message.retry":
      case "event.deliver":
      case "outbox.ack":
        applyMessage(state, op, ctx);
        break;
      case "workspace.add":
      case "workspace.visibility":
      case "workspace.update":
      case "workspace.remove":
        applyWorkspace(state, op, now);
        break;
      case "task.add":
      case "task.scope":
      case "task.edit":
      case "task.told":
      case "task.done":
      case "task.sync":
      case "task.move":
      case "task.person":
      case "task.agents":
      case "task.visibility":
      case "task.remove":
      case "task.restore":
      case "task.send":
      case "task.linked":
      case "task.page":
      case "task.link":
      case "wip.moved":
        applyTask(state, op, now);
        break;
      case "page.create":
      case "page.write":
      case "page.restore":
      case "page.rows":
      case "page.state":
      case "page.visibility":
      case "page.color":
      case "page.picture":
      case "page.site":
      case "page.contributor":
      case "page.agents":
      case "page.archive":
      case "page.comment":
      case "page.reply":
      case "page.resolve":
      case "page.thread":
      case "page.post":
      case "page.told":
        applyPage(state, op, now); // pages.ts
        break;
      case "note.create":
      case "note.write":
      case "note.file":
      case "note.state":
      case "note.archive":
      case "note.picture":
      case "note.site":
      case "note.visibility":
      case "note.person":
      case "note.agents":
      case "note.comment":
      case "note.reply":
      case "note.thread":
      case "note.resolve":
      case "note.suggest":
      case "note.settle":
      case "note.met":
      case "note.ref":
        applyNote(state, op, now); // notes.ts
        break;
      case "routine.write":
      case "routine.test":
      case "routine.ok":
      case "routine.signed":
      case "routine.on":
      case "routine.feed":
      case "routine.fix":
      case "routine.memo":
      case "routine.run":
      case "routine.ended":
      case "routine.dispatch":
      case "routine.result":
      case "routine.decision":
      case "routine.archive":
      case "routine.restore":
      case "routine.remove":
        // A standalone script's run id is also its dashboard receipt. Admit
        // only the first result for a pending start, before touching either
        // record. Pending rows stay in memory, completed ones can be on disk.
        if (op.t === "routine.run" && op.run?.id) {
          const id = op.run.id;
          const prior = state.routine_runs.find((x) => x.id === id) ?? tables.coldRun(id);
          if (prior && (prior.routine !== op.rid || !prior.pending || op.run.pending)) return;
        }
        if (op.t === "routine.ended" && !state.routine_runs.some((x) => x.id === op.id)) {
          const run = tables.coldRun(op.id);
          if (run?.routine !== op.rid) return;
          state.routine_runs.unshift(run);
        }
        if (op.t === "routine.result" || op.t === "routine.decision") {
          const cached = state.routine_runs.find((x) => x.id === op.id && x.routine === op.rid);
          const run = cached ?? tables.coldRun(op.id);
          if (run?.routine !== op.rid || run.receipts?.[op.attempt]) return;
          if (!cached) state.routine_runs.unshift(run);
        }
        if ((op.t === "routine.run" || op.t === "routine.result") && op.write && state.routines[op.rid]?.page === op.write.pid) {
          applyPage(state, op.write, now);
        }
        applyRoutine(state, op, now); // routines.ts
        if (state.routines[op.rid]?.generation) state.routines[op.rid].serial = op.seq;
        break;
      case "group.create":
      case "group.edit":
      case "group.member":
      case "group.agents":
      case "group.post":
      case "group.file":
      case "group.wip":
      case "group.item":
      case "group.archive":
      case "group.picture":
      case "group.visibility":
      case "group.seen":
      case "group.news":
        applyGroup(state, op, now); // groups.ts
        break;
      case "thread.guest":
      case "thread.seen":
      case "thread.ping_hops":
        applyGuest(state, op, now); // guests.ts
        break;
      case "talk.create":
      case "talk.say":
      case "talk.sent":
      case "talk.title":
      case "talk.flag":
      case "talk.visibility":
        applyTalk(state, op, now); // talks.ts
        break;
      case "mark.set":
        applyMark(state, op, now); // marks.ts
        break;
      case "fpost.put":
      case "fpost.pick":
      case "fpost.reply":
      case "fpost.vote":
      case "fpost.told":
      case "fpost.close":
      case "fpost.heard":
      case "fsource.put":
      case "fsource.remove":
        applyFeedPost(state, op, now); // feed-posts.ts
        break;
      case "pipeline.save":
      case "pipeline.use":
      case "pipeline.remove":
        applyPipeline(state, op, now); // saved-pipelines.ts
        if (state.pipelines[op.pid]?.generation) state.pipelines[op.pid].serial = op.seq;
        break;
      case "task.item":
      case "task.pr":
      case "task.seen":
      case "task.order":
      case "task.landing":
      case "task.asked":
      case "task.ship":
        applyTaskShip(state, op, now); // task-ship.ts
        break;
      case "agent.follow":
      case "person.follow":
      case "contact":
      case "thread.people":
      case "thread.start":
      case "agent.people":
      case "launch.people":
        applyFollow(state, op, now);
        break;
      case "bell.seen":
      case "bell.clear":
      case "bell.dismiss":
      case "thread.read":
      case "thread.unread":
      case "thread.read_all":
      case "feed.archive":
      case "routine.thread":
      case "prefs.set":
      case "preset.save":
      case "preset.merge":
      case "preset.remove":
      case "preset.rename":
      case "preset.used":
      case "machine.cloud":
      case "box.member":
      case "box.remove":
      case "image.save":
      case "image.remove":
      case "image.build":
      case "image.built":
      case "auto.archived":
      case "news.add":
      case "private.off":
        applyServer(state, op, now);
        break;
      case "record.machine": {
        const rec = (state[op.kind] as Record<string, { machine?: string | null }> | undefined)?.[op.id];
        if (rec) rec.machine = op.machine ?? null;
        break;
      }
      case "record.put":
        putRecord(state, op, now, (id) => tables.coldRun(id));
        break;
      // Logged only to go up to the server (ops.ts's WorkOp, AuditOp); no state here.
      case "post.steps":
      case "post.images":
      case "post.picture":
      case "post.changes":
      case "post.spent":
      case "machine.audit":
        break;
      default:
        // A kind a reducer handles but this list misses would otherwise do nothing, silently.
        op satisfies never;
    }
    // A record just made: the machine it belongs to, as its op says (design/hubs-and-spokes.md), and the page it was
    // made on (`home`). Any record changed: when, for the pages that send each other its changes (server/records.ts).
    const made = MADE[op.t];
    const o = op as unknown as Record<string, unknown>;
    if (made && "machine" in op) {
      const rec = (state[made[0]] as Record<string, { machine?: string | null; home?: string | null }> | undefined)?.[o[made[1]] as string];
      if (rec && rec.machine === undefined) rec.machine = (o.machine as string | null) ?? null;
      if (rec && "home" in op && rec.home === undefined) rec.home = (o.home as string | null) ?? null;
    }
    // Not the agents on one: that list is put together with another page's on its own (agents-on.ts), so a page that was
    // away while the thing changed elsewhere doesn't have the later copy by saying who's on it. Nor that a task's day was
    // told, the same (days.ts): one ticked off elsewhere before 9:00 would be open again.
    if (op.t !== "record.put" && op.t !== "page.agents" && op.t !== "note.agents" && op.t !== "group.agents" && op.t !== "task.agents" && op.t !== "task.told")
      for (const [kind, id] of recordsOfOp(op)) {
        const rec = (state[kind] as Record<string, { changed?: string }> | undefined)?.[id];
        if (rec) rec.changed = now;
      }
  }

  const replay = (op: Logged) => {
    try {
      apply(op);
    } catch (e) {
      console.error(`agentbook: skipped op ${op.seq} (${op.t}):`, e.message);
    }
  };

  // What's saved, read whole before `state` is touched, so a database that turns out corrupt leaves nothing to undo.
  // `moveCorrupt` is agentbook-cli's alone, as what's saved there also went to its server, and only when its storage
  // holds nothing else (Storage.startOver): the store of everything else gets the error, and stays where it is. A
  // database started over doesn't take in the one from before again: what that had is older than what was lost.
  const read = (moved = false) => {
    try {
      if (was) storage.adopt(was, { scope, skip: moved, moveCorrupt, log: (line) => console.log(line) });
      const tables = storage.store(scope);
      if (legacy && tables.empty() && fs.existsSync(LOG)) return { tables };
      const saved = tables.load();
      return { tables, saved, ops: tables.since(saved.checkpoint) };
    } catch (e) {
      if (!moveCorrupt || moved || !isCorrupt(e)) {
        letGo(true);
        throw e;
      }
      const to = storage.startOver();
      if (!to) {
        letGo(true);
        throw e;
      }
      console.error(`agentbook: can't read ${storage.file} (${e.message}): moved to ${to}, with its -wal and -shm if it had them, and starting a new one`);
      return read(true);
    }
  };
  let gone = false;
  const letGo = (broken = false) => {
    if (gone) return;
    gone = true;
    if (broken) storage.releaseBroken();
    else storage.release();
  };
  const { tables, saved, ops: logged } = read();
  if (!saved) {
    // Before the database, ops went to events.jsonl. Replay it once, keep its ops, and keep the file.
    const ops = [];
    for (const line of fs.readFileSync(LOG, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        ops.push(JSON.parse(line));
      } catch (e) {
        console.error("agentbook: skipped a bad log line:", e.message);
      }
    }
    for (const op of ops) replay(op);
    tables.logAll(ops);
    tables.checkpoint(state);
    fs.renameSync(LOG, `${LOG}.imported`);
    console.log(`agentbook: moved ${ops.length} events from events.jsonl into ${file}`);
  } else {
    Object.assign(state, saved.state, { seq: saved.seq });
    // Tasks saved before they had posts: theirs are the posts they were sent to.
    for (const t of Object.values(state.tasks)) {
      if (t.posts) continue;
      t.posts = [];
      for (const e of t.sent) linkPost(t, e.post, e.at, "sent");
    }
    for (const op of logged) replay(op);
  }
  // Posts saved when sessions could be paused drop what that left on them.
  for (const s of Object.values(state.sessions)) delete s.paused, delete s.stopped;
  // Admin (admin.ts) was called Global for its first day: what was saved on it then is on Admin.
  for (const x of [...Object.values(state.sessions), ...Object.values(state.launches)] as { global?: boolean; global_in?: boolean; admin?: boolean; admin_in?: boolean }[]) {
    if (x.global) x.admin = true;
    if (x.global_in) x.admin_in = true;
    delete x.global, delete x.global_in;
  }
  markRuns(state);

  // Write the state now and then, and at exit; between checkpoints, the logged ops cover it. What's written can
  // go back to the database (settle).
  // The last op its server has (`acks`): what the log may prune goes no further. 0 until a server first says.
  let acked = Number(tables.meta("acked") || 0);
  // And what each other machine of its person's it's linked to has (uplink.ts's `peer`), by name: the log keeps what
  // any of them hasn't got either, however old, as for its server. A machine unlinked lets go of its hold (hold(name, null)).
  const held: Record<string, number> = (() => {
    try {
      return JSON.parse(tables.meta("held") || "{}");
    } catch {
      return {};
    }
  })();
  const keepFrom = () => Math.min(state.seq, acked, ...Object.values(held));
  let checkpointed = state.seq;
  const checkpoint = (force = false) => {
    if (state.seq === checkpointed && !force) return;
    tables.checkpoint(state);
    if (acks) tables.prune(keepFrom(), ACKED_DAYS);
    else tables.prune(state.seq);
    checkpointed = state.seq;
    settle();
  };
  // Starting up loads every thread's history; past the limit, what was used least lately goes back now.
  if (state.messages.length > MEMORY_MESSAGES) checkpoint(true);
  let failing = null; // what the last checkpoint failed with
  const checkpointTimer = setInterval(() => {
    try {
      checkpoint();
      if (failing) console.log("agentbook: checkpoints work again");
      failing = null;
    } catch (e) {
      // Said once: a full disk stays full, and this runs every few seconds.
      if (e.message !== failing) console.error("agentbook: checkpoint failed:", e.message);
      failing = e.message;
    }
  }, CHECKPOINT_MS).unref();
  process.on("exit", () => {
    if (gone) return;
    try {
      checkpoint();
    } catch {}
    letGo();
  });
  // `agentbook stop` and Ctrl+C end the process through "exit", so the last checkpoint gets written.
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => process.exit(0));

  // An op takes the next number, and the ids of what it makes are written on it (a message's, a question's, a file's:
  // a UUIDv7, ids.ts), so another store applying the same op makes the same things. Those from before are `m<seq>`,
  // `q<seq>` and `f<seq>`, which another machine's store numbered the same; a UUIDv7 never collides with another's.
  const stamp = (op0: Op): Op => {
    const op = pinned(op0);
    if (op.t === "message.add" && !op.mid) return { ...op, mid: uuidv7() };
    if (op.t === "question.ask" && !op.qid) return { ...op, qid: uuidv7() };
    if (op.t === "file.add" && !op.fid) return { ...op, fid: uuidv7() };
    // A thread's name too: picked here (freeName), so agentbook-server's copy of this machine's threads, which
    // doesn't know what this machine knew of its person's other machines, names it the same.
    if (op.t === "session.hello" && op.label && !op.named) return { ...op, label: helloName(op), named: true };
    return op;
  };
  // A new thread's name (freeName); one started from a preset (its launch's `bird`), its name and the next number no
  // thread of its person's has had with it, here or on another machine of theirs ("gannet 9"). One that's here already
  // keeps its own.
  const helloName = (op: OpOf<"session.hello">): string => {
    const key = op.session_id || op.proc;
    const l = helloLaunch(state, key, op) || (op.launch ? state.launches[op.launch] : null);
    const known = state.sessions[key] || state.sessions[state.procs[op.proc] || ""];
    if (!l?.bird || l.resume || known) return freeName(state, op, key, namesElsewhere());
    return presetName(l.bird, [...Object.values(state.sessions).map((s) => s.label), ...namesElsewhere()]);
  };
  // The threads its words name, pinned to them as it's written (pinsOf), so each name stays a link to the thread it
  // meant then; written on the op, as its ids are, so another store applying it pins the same.
  const pinned = (op: Op): Op => {
    const post = (op as { post?: string }).post;
    const texts = !(op as { pins?: unknown }).pins && post ? pinTexts(op) : null;
    const pins = texts && pinsOf(state, post, texts);
    return pins ? ({ ...op, pins } as Op) : op;
  };
  // Logged before it's applied: one the log couldn't take (a full disk, a locked database) changes nothing, and its
  // error says so (`unsaved`), so what sent it can send it again. Past the log it's kept, whatever applying it does.
  function record<O extends Op>(op: O, at: Iso): Logged<O> {
    const seq = state.seq + 1;
    const full: Logged = { ...stamp(op), seq, at };
    try {
      tables.log(full);
    } catch (e) {
      throw Object.assign(e, { unsaved: true });
    }
    apply(full);
    for (const fn of listeners) fn(full);
    return full as Logged<O>;
  }

  return {
    state,
    storage,
    // Its tables (storage/store.ts): its log and settings, for what keeps more of them than the state (uplink.ts,
    // file-keep.ts, the relay).
    tables,
    scope,
    file: storage.file,
    files: kept,
    filesDir,
    checkpoint,
    saveFailing: () => failing,
    // Drop the logged ops the last checkpoint covers, older than `days` (0: all of them), ahead of the pruning each
    // checkpoint does: after a deletion, so nothing of what went stays in the log.
    pruneLog: (days = 0) => tables.prune(checkpointed, days),
    commit: <T extends OpKind>(op: OpOf<T>): Logged<OpOf<T>> => record(op, new Date().toISOString()),
    // An op from elsewhere (a machine's, on the server), as it happened there: when, and the ids it made.
    ingest: (op) => record(op, op.at || new Date().toISOString()),
    onChange: (fn) => listeners.add(fn),
    pending: (post) => state.outbox.filter((o) => o.post === post && queued(o)),
    // The ops after `seq`, oldest first (the CLI sends them to its server).
    since: (seq) => tables.since(seq),
    // What its server has of it (`acks`): the last op it acknowledged, which may go back (a server restored from a
    // backup has less than it said before). And the last op the log pruned: a server with less than that can't get
    // everything again from the log.
    acked: () => acked,
    setAcked(seq) {
      if (!Number.isFinite(seq) || seq === acked) return;
      tables.setMeta("acked", seq);
      acked = seq;
    },
    // What another machine of its person's has of it, by its name (null: unlinked, so the log keeps nothing for it).
    hold(name: string, seq: number | null) {
      if (seq === null ? !(name in held) : !Number.isFinite(seq) || held[name] === seq) return;
      if (seq === null) delete held[name];
      else held[name] = seq;
      tables.setMeta("held", JSON.stringify(held));
    },
    held: (): Record<string, number> => ({ ...held }),
    pruned: () => Number(tables.meta("pruned") || 0),
    // A part of every thread's history (HISTORY), with what's out of memory, in its order: for a server that has
    // nothing of this machine yet.
    whole: (part) => (cold.size ? tables.inOrder(part, [...state[part], ...tables.rows(part, (p) => cold.has(p))]) : state[part]),
    // Its last checkpoint written, and its hold on its storage let go (the storage closes with the last store's).
    close() {
      clearInterval(checkpointTimer);
      if (gone) return;
      try {
        checkpoint();
      } finally {
        letGo();
      }
    },
  };
}

// What waits in the outbox to be delivered: not yet, not set aside because it couldn't be (message.fail), and not
// held in its post's queue for its turn to end (message.release).
export const queued = (o: OutboxEntry): boolean => !o.delivered && !o.failed && !o.held;

// A thread's history (its questions, files and messages) in memory, back from the database if it was out. Before
// reading any of it for one thread: memory may hold none of it (createStore's warm).
export const warm = (state: Pick<State, "cold">, post: string): void => state.cold?.warm(post);
export const conversationOf = (state: Pick<State, "cold" | "messages">, post: string): Message[] => (warm(state, post), state.messages.filter((m) => m.post === post));
// A file by its id, with its thread's history back in memory; null when there's none.
export const fileOf = (state: Pick<State, "cold" | "files">, fid: string): FileRecord | null => state.files.find((f) => f.id === fid) || (state.cold?.file(fid), state.files.find((f) => f.id === fid)) || null;
// What memory doesn't hold of a part of threads' histories ("questions", "files", "messages"), from the database:
// copies, which nothing changes. `posts`: only those threads'.
export const outOfMemory = <P extends HistoryPart>(state: Pick<State, "cold">, part: P, posts: Set<string> | null = null): State[P] => state.cold?.rows(part, posts) || [];
// What the feed shows of a thread's history: how many messages (not those queued) and files (not those in a page
// or not sent yet), the latest few of each, its latest pictures (the Pictures view's, and what its card's latest
// messages' pictures are) and its life (its strip). Kept for a thread whose history is out of memory.
const COVER = 12;
function feedOf(messages: Message[] = [], files: FileRecord[] = [], questions: Question[] = [], s: Session | null = null): FeedSummary {
  const said = messages.filter((m) => !m.queued);
  const shown = files.filter((f) => !f.embedded && !f.pending);
  const pics = shown.filter(isPicture);
  const last = latestSaid(said, shown);
  return { messages: said.length, last_messages: last, files: shown.length, last_files: latestFiles(shown, last), pictures: pics.length, last_pictures: pics.slice(0, COVER), life: s ? lifeOf(s, { messages, questions, files: shown }) : null };
}
// Its latest messages, as its card shows them: its last three, and the files its agent sent on their own in their
// turns, which its card shows in its replies (web/components/thread/msg-pics.ts), up to COVER of them.
export function latestSaid(said: Message[], files: FileRecord[]): Message[] {
  const inReply = new Set(files.filter(goesInReply).map((f) => f.id));
  let i = said.length;
  let n = 0;
  let extra = 0;
  let oldest: Message | null = null;
  for (; i > 0; i--) {
    const m = said[i - 1];
    if (m.from !== "human" && !m.text && m.file_id && inReply.has(m.file_id)) {
      // Before the oldest of the three, only when that's the reply they go in.
      if (extra >= COVER || (n >= 3 && oldest?.from === "human")) break;
      extra++;
    } else {
      if (n >= 3) break;
      n++;
      oldest = m;
    }
  }
  return said.slice(i);
}
// Its latest files: the newest three, and the others its latest messages sent, whose names its card shows there (their
// pictures are among its latest pictures).
export function latestFiles(files: FileRecord[], last: Message[]): FileRecord[] {
  const sent = new Set(last.map((m) => m.file_id).filter(Boolean));
  return files.filter((f, i) => i < 3 || (sent.has(f.id) && !isPicture(f)));
}

// Its pictures, newest first: as kept when its history went out of memory, or from its files.
function picturesOf(out: FeedSummary | null | undefined, files: FileRecord[]): { pictures: number; last_pictures: FileRecord[] } {
  if (out?.last_pictures) return { pictures: out.pictures, last_pictures: out.last_pictures };
  const pics = out ? (out.last_files || []).filter(isPicture) : files.filter(isPicture);
  return { pictures: pics.length, last_pictures: pics.slice(0, COVER) };
}

// API errors that pass with time (Claude Code's kinds of them): the network dropped, the computer slept mid-reply, the
// API was overloaded. agentbook-cli picks a background session up again after one of these. Any other (its login
// expired, its account, a usage limit, a refused request) stops it until someone does something, so it needs you.
export const PASSING_ERRORS = new Set(["server_error", "overloaded"]);
// What of a thread says whether it stopped, and how far along it is: a whole one, or a view's row of one.
type Progress = Partial<Pick<Session, "state" | "busy" | "asleep" | "rests" | "archived" | "failed" | "dismissed" | "fallback" | "goal">>;
// Whether you dismissed what it asked then, or the error that stopped it then (session.flag's `dismissed`).
const dismissed = (s: Progress, at: Iso): boolean => !!s.dismissed && s.dismissed >= at;
// Not one another agent has taken over, or is about to (fallbacks.ts).
const stopped = (s: Progress): boolean => !held(s.fallback) && !s.busy && !s.archived && !!s.failed && !PASSING_ERRORS.has(s.failed.error) && !dismissed(s, s.failed.at);
// Its goal goes nowhere (goals.ts), and waits for your word: until you write to it, or dismiss that.
const stuck = (s: Progress): boolean => !s.busy && !s.archived && s.goal?.state === "stuck" && !dismissed(s, s.goal.since);
// What stopped it, in a line: the first thing Claude Code said, without the link it gives.
const stopLine = (f: SessionFailure): string => (f.text || "An API error ended its turn").split(/(?<=\.)\s/)[0].replace(/\s*\(https?:[^)]*\)/, "");

// The last message of a thread's conversation, for how its last turn ended. A turn it was woken for only to vote in a
// poll (polls.ts) says nothing of its work: with no verdict of its own, the turn before still stands.
function lastSaid(said: Message[] | null | undefined): Message | undefined {
  let last: Message | undefined;
  for (let i = (said?.length || 0) - 1; i >= 0; i--) {
    const m = said[i];
    if (m.via === "side") continue;
    last ||= m;
    if (last.shape?.verdict) return last;
    if (m.from !== "human") continue;
    if (!m.poll || m.poll.what === "result") return last;
    last = undefined; // that turn only voted: the one before
  }
  return last;
}
// The verdicts (ab_verdict) a turn ends on when it can't go on without you: it needs your decision or OK, or it's
// blocked on something only you can fix.
const ASKING = new Set(["needs_you", "blocked"]);
// What a thread's last turn ended asking of you, from its latest messages (`said`, none of them queued): its verdict
// ({ kind, line }) when the last thing said is the agent's reply that ended a turn on one of those, else null. You
// writing to it (a routine's run too) comes after it; answering what it asked wakes it, and then it's working. What you
// sent on the side (via "side") went to a side thread, not to it: it's still asking.
// `said`: its messages, oldest first.
export function endedAsking(said: Message[] | null | undefined): { kind: string; line: string; at: Iso } | null {
  const m = lastSaid(said);
  const v = m?.from === "agent" ? m.shape?.verdict : null;
  return v && ASKING.has(v.kind) ? { kind: v.kind, line: String(v.line || ""), at: m.at } : null;
}

// Whether the thread's last turn ended with the agent declaring the planned work completely done (ab_verdict
// stage: "done"), with nothing left waiting for a pick on that reply. Clears as soon as you write to it again.
export function endedDone(said: Message[] | null | undefined): boolean {
  const m = lastSaid(said);
  if (m?.from !== "agent") return false;
  const sh = m.shape;
  const v = sh?.verdict;
  if (!v || v.stage !== "done") return false;
  if (ASKING.has(v.kind) || v.kind === "partly") return false;
  if (sh.drafts?.length || sh.cards?.length || sh.slots || sh.compare?.kind === "options") return false;
  return true;
}

// What its machine last said a thread is doing (`live`), as it stands: nothing while agentbook wakes it, and not the last
// thing its turn before did once another has started, until its machine says what this one does.
export function liveNow(s: Pick<Session, "state" | "turn_started">, live: LiveLine | null | undefined, waking = false): LiveLine | null {
  if (!live || s.state === "done" || waking) return null;
  const st = live.step;
  const over = !!st && (st.kind !== "tool" || !!st.done) && (st.done || st.at || "") < (s.turn_started || "");
  return over ? { ...live, step: null, turn_steps: 0, turn_start: s.turn_started } : live;
}

// A session's state in a word: done, needs (you), working, or idle between turns. One that's asleep, or that ended and
// rests, is done too, unless it asked you something: either way it isn't running, and writing to it picks it back up. One with
// work going on its own between turns (`going`: a shell watching a CI run, a monitor) is working on that. One an API
// error stopped needs you (`stopped`), and so does one whose turn ended saying it needs you or is blocked (`asking`,
// endedAsking), until you write to it, dismiss it or archive it. One being woken with what you sent, or just
// started with it, is working on that (`waking`), though its turn starts a moment later. One whose goal is on (goals.ts)
// goes on by itself, asleep until there's news or not, and is idle when that's a day to come or a person; one whose goal is
// stuck needs you.
// `open`: its open questions; `going`: what it has going between turns; `asking`: what its last turn ended asking.
export function effective(s: Progress, open: number, going = 0, asking: unknown = null, waking = false): "done" | "needs" | "working" | "idle" {
  if (waking && !open && s.state !== "waiting") return "working";
  if (s.state === "done" && !s.rests) return "done";
  if (open || s.state === "waiting") return "needs";
  // It can't go on until you do.
  if (stopped(s)) return "needs";
  if (s.busy || s.state === "working" || (going && !s.asleep)) return "working";
  if ((asking || stuck(s)) && !s.archived) return "needs";
  if (s.goal?.state === "on" && !goalRests(s.goal) && !s.archived && (!s.failed || PASSING_ERRORS.has(s.failed.error))) return "working";
  return s.asleep || s.state === "done" ? "done" : "idle";
}
// Its state (`effective`), when it isn't a question or a prompt that makes it need you what does (`asking`, for the
// bell to list with the questions: the error that stopped it or its last turn's verdict), and whether the planned work
// is fully done (`finished`: agent declared stage "done" and nothing is running, asking, or archived). `waking`: it's
// working, but its turn hasn't started: there's nothing to stop or to wait for yet.
// `step`: its latest turn was a step of a pipeline's run (stepTurn), which is where that one's failure and what it asks show.
export function stateOf(was: Session, open: number, going: number, said: Message[], launches: Launch[] = [], step = false): { effective: ReturnType<typeof effective>; waking?: true; asking?: { kind: string; line: string; at: Iso } | null; finished?: true } {
  const s = step ? { ...was, failed: null } : was;
  // A pipeline's run asks at its approvals, and is over when the run is, whatever a step's last words were.
  const ended = s.pipeline || step ? null : endedAsking(said);
  const asking = ended && !dismissed(s, ended.at) ? ended : null;
  // A new thread whose agent said something had its first turn, whether or not that one's start was heard of.
  const waking = !s.busy && launches.some((l) => wakes(s, l) && (l.resume || !said?.some((m) => m.from === "agent")));
  const e = effective(s, open, going, asking, waking);
  if (waking && e === "working") return { effective: e, waking: true };
  if (e === "needs") {
    if (open || s.state === "waiting") return { effective: e };
    return { effective: e, asking: stopped(s) ? { kind: "stopped", line: stopLine(s.failed), at: s.failed.at } : asking || (stuck(s) ? { kind: "stuck", line: goalWhy(s.goal, "stuck"), at: s.goal.since } : null) };
  }
  if ((e === "idle" || e === "done") && !s.archived && s.goal?.state !== "on" && (s.pipeline ? s.pipeline.status === "succeeded" : endedDone(said))) return { effective: e, finished: true };
  return { effective: e };
}

// Without a title of its own, its runtime's name for it or else its prompt's first line, with the pages and widgets
// either names in words (a name agentbook gave it at the start is that first line too: OpenClaw's).
const titleOf = (s: Session, pages: Record<string, Page> = {}): string => s.title || (s.ai_title ? plainMentions(s.ai_title, pages) : null) || (s.prompt ? plainMentions(openingLine(s.prompt), pages).slice(0, 120) : null) || "New thread";

// The feed: every post in summary, plus what needs you. Full conversations load per session. `going(s)`: what a
// session has going between its turns, as its runtime knows it ([{ id, kind, title, started }]).
// What a thread has going between its turns, as its runtime knows it.
type Work = { id: string; kind: string; title: string; started: Iso }[] | null;
type Going = (s: Session) => Work;
// Each thread's row, kept from one publicState to the next (`kept`, one per store): the same object while nothing in it
// changed. `at`: its thread's number then (touched.ts); the rest, what a row takes from elsewhere. One a resume or
// a start may be waking is made each time: that shows for a while (WAKE_SHOWN_MS).
interface KeptRow { at: number; work: Work; step: boolean; page: string | null; row: ReturnType<ReturnType<typeof rowMaker>> }
export type KeptRows = Map<string, KeptRow>;
type Row = KeptRow["row"];
// The archived threads of a store that are over or asleep, and nobody's step: nearly all a machine has after a while, whose
// rows change only when an op touches one (touched.ts). What publicState makes of them is kept whole, so it goes through the
// others alone. `now`: the number of the last change when they were (Touched); `rows`: which they are; `list`: their rows, in
// the order they're listed; `counts`: what they come to.
interface Still {
  now: number;
  rows: Set<string>;
  list: Placed[];
  counts: ReturnType<typeof countsOf>;
}
interface Placed { row: Row; i: number }
const stills = new WeakMap<KeptRows, Still>();
const isStill = (s: Session) => !!s.archived && (s.state === "done" || !!s.asleep) && !s.started_from;
// How many threads each agent has and how they're going, and those that ran in each folder (`top`: the one listed first).
type AgentCount = Record<"sessions" | "working" | "needs" | "idle" | "done" | "finished", number>;
function countsOf(list: Placed[]) {
  const agents = new Map<string, AgentCount>();
  const folders = new Map<string, { sessions: number; live: number; top: Placed }>();
  for (const x of list) {
    const s = x.row;
    const shown = !s.archived && !s.hidden;
    let a = agents.get(s.agent);
    if (!a) agents.set(s.agent, (a = { sessions: 0, working: 0, needs: 0, idle: 0, done: 0, finished: 0 }));
    a.sessions++;
    // What's live on it counts what's in the feed: an archived or hidden post isn't (unless it needs you).
    if ((shown || s.effective === "needs") && s.effective in a) a[s.effective as keyof AgentCount]++;
    if (shown && s.finished) a.finished++;
    if (!s.root) continue;
    const f = folders.get(s.root);
    if (!f) folders.set(s.root, { sessions: 1, live: shown && s.effective !== "done" ? 1 : 0, top: x });
    else {
      f.sessions++;
      if (shown && s.effective !== "done") f.live++;
    }
  }
  return { agents, folders };
}
// Two lists in the same order, as one.
function merged<T>(a: T[], b: T[], order: (x: T, y: T) => number): T[] {
  const out: T[] = [];
  let i = 0;
  for (const y of b) {
    while (i < a.length && order(a[i], y) < 0) out.push(a[i++]);
    out.push(y);
  }
  while (i < a.length) out.push(a[i++]);
  return out;
}
// Makes the rows of some of a store's threads (`some`; all of them without), going through its history once.
function rowMaker(state: State, waking: Launch[], some: Set<string> | null = null) {
  const open: Record<string, number> = {};
  const asked: Record<string, Question[]> = {};
  for (const q of state.questions) {
    if (some && !some.has(q.post)) continue;
    if (!q.answered) open[q.post] = (open[q.post] || 0) + 1;
    (asked[q.post] ||= []).push(q);
  }
  // Its conversation, and apart from it, what you queued for when its turn ends.
  const byPost: Record<string, Message[]> = {};
  const queueOf: Record<string, Message[]> = {};
  for (const m of state.messages) if (!some || some.has(m.post)) ((m.queued ? queueOf : byPost)[m.post] ||= []).push(m);
  const filesBy: Record<string, FileRecord[]> = {};
  for (const f of state.files) if (!f.embedded && !f.pending && f.post && (!some || some.has(f.post))) (filesBy[f.post] ||= []).push(f);
  return (s: Session, work: Work, step: boolean, page: string | null) => {
    // One whose history is out of memory: as kept when it went (feedOf).
    const out = state.cold?.summary(s.id);
    const msgs = byPost[s.id] || [];
    // Its code blocks' runs are for its own page (sessionDetail), not every list it's in (a feed card gets those of
    // the messages it shows from the server, cardRuns).
    const { skills, skill_uses, mcps, mcp_uses, runs, ...rest } = s;
    const said = out ? out.last_messages : latestSaid(msgs, filesBy[s.id] || []);
    const how = stateOf(s, open[s.id], work?.length, (asked[s.id] || []).some(withLead) ? [] : out ? said : msgs, waking, step);
    return {
      ...rest,
      title: titleOf(s, state.pages),
      own_title: s.title,
      open_questions: open[s.id] || 0,
      ...how,
      ...(work?.length ? { going: work } : {}),
      messages: out ? out.messages : msgs.length,
      last_messages: said,
      ...(queueOf[s.id] ? { queue: queueOf[s.id] } : {}),
      files: out ? out.files : (filesBy[s.id] || []).length,
      last_files: out ? out.last_files : latestFiles(filesBy[s.id] || [], said),
      ...picturesOf(out, filesBy[s.id] || []),
      life: out ? (out.life ?? null) : lifeKept(s, { messages: msgs, questions: asked[s.id] || [], files: filesBy[s.id] || [] }),
      updates: s.updates.slice(-5),
      page,
    };
  };
}
export function publicState(state: State, { going = () => null, kept = null }: { going?: Going; kept?: KeptRows | null } = {}) {
  const pageOf = postPages(state);
  const waking = wakesNow(state);
  const woken = wokenBy(state, waking);
  const { touched } = state;
  const all = Object.values(state.sessions);
  // The archived ones as they were (Still), unless one of them changed, or another is one now.
  let still = kept && touched ? stills.get(kept) : undefined;
  const moved = (id: string) => still.rows.has(id) || (!!state.sessions[id] && isStill(state.sessions[id]));
  if (still && (touched.all > still.now || touched.since(still.now).some(moved) || [...woken].some((id) => still.rows.has(id)))) still = undefined;
  let others = all.flatMap((s, i) => (still?.rows.has(s.id) ? [] : { s, i }));
  // (One that went without an op, with its person's data: server/purge.ts.)
  if (still && all.length - others.length !== still.rows.size) [still, others] = [undefined, all.map((s, i) => ({ s, i }))];
  const now = others.map(({ s, i }) => ({ s, i, work: s.state !== "done" && !s.asleep ? going(s) : null, step: stepTurn(state, s), page: pageOf[s.id] || null, at: touched?.at(s.id) ?? 0 }));
  const had = new Map<string, KeptRow>();
  if (kept && touched)
    for (const n of now) {
      const k = kept.get(n.s.id);
      if (k && k.at === n.at && k.work === n.work && k.step === n.step && k.page === n.page && !woken.has(n.s.id)) had.set(n.s.id, k);
    }
  const row = rowMaker(state, waking, had.size && !CHECK_ROWS ? new Set(now.filter((n) => !had.has(n.s.id)).map((n) => n.s.id)) : null);
  const rowOf = ({ s, work, step, page, at }: (typeof now)[number]): Row => {
    const k = had.get(s.id);
    if (k && CHECK_ROWS) checkKept(`thread ${s.id}'s row`, k.row, row(s, work, step, page));
    if (k) return k.row;
    const made = row(s, work, step, page);
    if (kept && touched) woken.has(s.id) ? kept.delete(s.id) : kept.set(s.id, { at, work, step, page, row: CHECK_ROWS ? Object.freeze(made) : made });
    return made;
  };
  // Each with its place among all of them, which decides between two with the same time.
  const first = (a: Placed, b: Placed) => latestFirst(a.row.updated, b.row.updated) || a.i - b.i;
  const rest = now.map((n): Placed => ({ row: rowOf(n), i: n.i })).sort(first);
  // A thread that's gone.
  if (kept && kept.size > all.length) for (const id of kept.keys()) if (!state.sessions[id]) kept.delete(id);
  if (!still && kept && touched) {
    const list = rest.filter((x) => isStill(state.sessions[x.row.id]) && !woken.has(x.row.id));
    stills.set(kept, { now: touched.now, rows: new Set(list.map((x) => x.row.id)), list, counts: countsOf(list) });
  }
  const sessions = (still ? merged(still.list, rest, first) : rest).map((x) => x.row);
  const [a1, a2] = [countsOf(rest), still?.counts];
  const agents = Object.values(state.agents).filter(isListed).map((a) => {
    const [n, m] = [a1.agents.get(a.id), a2?.agents.get(a.id)];
    const sum = (k: keyof AgentCount) => (n?.[k] || 0) + (m?.[k] || 0);
    return { ...a, sessions: sum("sessions"), working: sum("working"), needs: sum("needs"), idle: sum("idle"), done: sum("done"), finished: sum("finished") };
  });
  // The folders sessions ran in (a checkout's, for one in a worktree), each with how many and how lately.
  const folders = [...new Set([...a1.folders.keys(), ...(a2?.folders.keys() || [])])]
    .map((root) => {
      const [n, m] = [a1.folders.get(root), a2?.folders.get(root)];
      const top = !n || (m && first(m.top, n.top) < 0) ? m.top : n.top;
      return { top, f: { root, name: top.row.repo || path.basename(root), sessions: (n?.sessions || 0) + (m?.sessions || 0), live: (n?.live || 0) + (m?.live || 0), last: top.row.updated } };
    })
    .sort((a, b) => first(a.top, b.top))
    .map((x) => x.f);
  if (still && CHECK_ROWS) {
    const again = publicState(state, { going });
    for (const [k, v] of Object.entries({ sessions, agents, folders: folders.sort((a, b) => b.last.localeCompare(a.last)) })) checkKept(`a machine's ${k}`, v, again[k]);
  }
  const recent = Date.now() - 3600e3;
  const lately = within(600e3);
  const failedLately = within(FAILED_START_KEPT_MS);
  return {
    seq: state.seq,
    agents,
    sessions,
    folders: folders.sort((a, b) => b.last.localeCompare(a.last)),
    questions: state.questions.filter((q) => !q.answered || Date.parse(q.answered) > recent),
    launches: Object.values(state.launches).filter((l) => (l.error && !l.archived && !l.post ? failedLately : lately)(l.at)),
    pages: Object.values(state.pages).map((p) => pageSummary(p, state)).sort((a, b) => b.updated.localeCompare(a.updated)),
    groups: Object.values(state.groups).map((g) => groupSummary(state, g)).sort((a, b) => b.updated.localeCompare(a.updated)),
  };
}

// How a thread is going (stateOf's `effective`), as sessionDetail says it when it's told of nothing going between turns,
// without the rest of a thread in full: a list of many threads' guests asks for each, each time a page is told of a
// change, so it's kept while nothing touched the thread (but for one being woken: that shows for a while).
const waysKept = new WeakMap<State, Map<string, { at: number; step: boolean; effective: ReturnType<typeof effective> }>>();
export function effectiveOf(state: State, key: string): ReturnType<typeof effective> | null {
  const s = state.sessions[key];
  if (!s) return null;
  const kept = waysKept.get(state) || waysKept.set(state, new Map()).get(state);
  const step = stepTurn(state, s);
  const had = kept.get(key);
  if (had && had.at === state.touched?.at(key) && had.step === step) {
    if (CHECK_ROWS) checkKept(`how thread ${key} is going`, had.effective, wayOf(state, s, step).effective);
    return had.effective;
  }
  warm(state, key);
  const way = wayOf(state, s, step);
  if (state.touched && !way.waking) kept.set(key, { at: state.touched.at(key), step, effective: way.effective });
  else kept.delete(key);
  return way.effective;
}
// What stateOf reads of a thread's conversation: nothing while its lead has a question of its (goals.ts), whose answer it
// goes on with, whatever its last turn ended on.
export const saidFor = (state: Pick<State, "messages" | "questions">, post: string): Message[] =>
  state.questions.some((q) => q.post === post && withLead(q)) ? [] : state.messages.filter((m) => m.post === post && !m.queued);
function wayOf(state: State, s: Session, step: boolean) {
  const key = s.id;
  const open = state.questions.reduce((n, q) => n + (q.post === key && !q.answered ? 1 : 0), 0);
  // Only what was started for it can be waking it, and nothing is while its turn runs.
  const launches = s.busy ? [] : Object.values(state.launches).filter((l) => !l.post || l.post === key);
  return stateOf(s, open, 0, saidFor(state, key), launches, step);
}
// One post, in full.
// `going`: what it has going between its turns, as publicState's.
export function sessionDetail(state: State, key: string, { going = () => null }: { going?: Going } = {}) {
  const s = state.sessions[key];
  if (!s) return null;
  warm(state, key);
  // Each part of the machine's history gone through once (a server has thousands of messages of every thread).
  const messages = state.messages.filter((m) => m.post === key);
  const questions = state.questions.filter((q) => q.post === key);
  const files = state.files.filter((f) => f.post === key && !f.embedded && !f.pending);
  const open = questions.filter((q) => !q.answered).length;
  const work = s.state !== "done" && !s.asleep ? going(s) : null;
  return {
    ...s,
    title: titleOf(s, state.pages),
    own_title: s.title,
    open_questions: open,
    ...stateOf(s, open, work?.length, questions.some(withLead) ? [] : messages.filter((m) => !m.queued), Object.values(state.launches), stepTurn(state, s)),
    ...(work?.length ? { going: work } : {}),
    messages,
    files,
    questions,
    page: pageOfPost(state, key),
    life: lifeOf(s, { messages: [...messages], questions: [...questions], files: [...files] }),
  };
}
