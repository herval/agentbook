// The page's chrome, made on the server: everything the sidebar, the rail, the
// composer and the menus show, but threads, as records by `type:id`: agents, pages, groups, WIPs of many, machines,
// workspaces, tasks, routines, connectors, questions, notes, threads starting and folders. What screens used to
// count from every thread a person has is counted here (an agent's threads and projects, a workspace's, what runs on
// a machine, the threads on a WIP branch). And a row of each thread that's open, and of the archived ones an open one, a
// question or a start names: enough to name it, link to it and say how it's going (ROW), not its results, prompt or
// messages, which the screens showing those ask for (q/feed, q/thread, q/threads). An archived one that only a page, a
// task, a routine or a branch names (most of what's ever been archived, after a while) isn't sent: the page asks for its row
// when something on screen shows it (q/rows, web/lib/side.ts).
// A folder's branches go the same way: it's sent with the ones something here names (an open thread's, a task's, a
// group's, a pull request's), and a screen that lists them all asks for the rest (q/folders).
//
// sideOf(v): over the view a person may see (main.ts's viewForReq), { records, order, data }: `order`, each kind's
// keys in the order the view has them; `data`, what isn't a record (this machine's name, GitHub, the preview host,
// how many threads run in a workspace, and threads still cloning).

import crypto from "node:crypto";
import { workspacesOf } from "./feed.ts";
import type { FeedThread, FeedView, Workspaces } from "./feed.ts";
import type { FolderInfo } from "./relay.ts";
import { goalOpen } from "../plugin/shared/goals.ts";
import type { Goal } from "../plugin/shared/goals.ts";
import { THREAD_MENTION } from "../plugin/shared/mentions.ts";
import type { PipelineCourse } from "../plugin/shared/pipelines.ts";
import type { Iso, Question } from "../plugin/shared/types.ts";
import { addedKey } from "../plugin/shared/api.ts";
import { typeOfPage } from "../plugin/shared/artifact-type.ts";
import { latestFirst } from "../plugin/shared/times.ts";
import { CHECK_ROWS, checkKept } from "../plugin/shared/touched.ts";
import { thumbData, thumbWidgets } from "../plugin/shared/thumbs.ts";
import type { AgentRow, ConnectorRow, FolderFull, FolderRow, FoldersQ, GroupRow, LaunchRow, MachineRow, NoteRow, PageData, PageRow, RoutineRow, SideQ, SideRecord, TaskRow, Thread, WorkspaceRow } from "../plugin/shared/api.ts";

// A thread as the chrome reads it, besides what the feed does.
export interface SideThread extends FeedThread {
  rt?: { syncing?: boolean } | null;
  updated?: Iso;
  model?: string | null;
  // How many files it has (a list, where the view has them).
  files?: Thread["files"];
  prs?: Record<string, unknown>;
  routine?: Thread["routine"];
  started_from?: string | null;
  side_at?: Iso;
  archived_at?: Iso | null;
}
// What the chrome reads of a person's view (main.ts's viewForReq), besides what the feed does. Each record goes out
// with its other fields as the view has them.
export interface SideView extends FeedView {
  sessions: SideThread[];
  talks?: SideThread[];
  agents: AgentRow[];
  workspaces?: WorkspaceRow[];
  folders?: (FolderInfo & { machine: string })[];
  machines?: MachineRow[];
  pages?: PageRow[];
  notes?: NoteRow[];
  groups?: GroupRow[];
  tasks?: TaskRow[];
  routines?: (RoutineRow & { post?: string | null })[];
  flow_runs?: PageData["flow_runs"];
  connectors?: ConnectorRow[];
  questions?: Question[];
  launches?: LaunchRow[];
  github?: PageData["github"];
  preview?: string | null;
  cloning?: PageData["cloning"];
  added?: PageData["added"];
  ui?: string | null;
  dismissed?: Record<string, string>;
  images?: PageData["images"];
  boxes?: PageData["boxes"];
  mesh_trouble?: string | null;
  machines_gone?: string[];
  prefs?: PageData["prefs"];
  online?: PageData["online"];
  shared?: PageData["shared"];
  asked?: PageData["asked"];
  invited?: PageData["invited"];
  presets?: PageData["presets"];
}
// The chrome (sideOf): its records by `type:id`, each kind's keys in order, and what isn't a record.
// `awayRow`: the row of an archived thread, for one that has just gone from the chrome to be named by still (live.ts's
// `left`); null for one that isn't theirs to see. Not enumerable, so it never goes out.
// `foldersFull`: folders' branches, all of them (q/folders), by their ids here, or every folder's; not enumerable either.
export type Side = Omit<SideQ, "watching"> & { readonly awayRow?: (id: string) => Thread | null; readonly foldersFull?: (ids?: Set<string> | null) => FoldersQ };

// A thread's row: what lists, links, counts and chips read of it.
export const ROW = ["id", "agent", "label", "title", "state", "effective", "waking", "finished", "busy", "asleep", "archived", "archived_at", "hidden", "started", "updated", "ended", "end_reason", "page", "group", "mine", "owner", "root", "machine", "offline", "branch", "repo", "model", "files", "messages", "pinned", "pinned_at", "routine", "cron", "launch", "rev", "cloud", "open_questions", "asking", "failed", "fallback", "guest_of", "pickup", "talk", "started_from", "under", "side_at", "unread", "unread_reason", "notable_at", "people", "through"] as const;
type RowFields = Partial<Pick<Thread, Extract<(typeof ROW)[number], keyof Thread>>> & { pipeline?: Pick<PipelineCourse, "name" | "status">; goal?: Goal };
type RowGoal = Pick<Goal, "state" | "by" | "waits">;
// A goal's, while it goes on: how it stands, and not what it is or what its checks said.
const goalRow = (g: Goal | null | undefined): RowGoal | null => (goalOpen(g) ? { state: g!.state, by: g!.by, ...(g!.waits ? { waits: g!.waits } : {}) } : null);
export function rowOf(s: RowFields & { id: string }, ws: Workspaces | null): Thread {
  const out: Thread = { workspaces: ws ? ws.of(s) : [], id: s.id };
  const into = out as unknown as Record<string, unknown>;
  for (const k of ROW) if (s[k] !== undefined) into[k] = s[k];
  // A pipeline's run: what it's called, not all of its steps.
  if (s.pipeline) into.pipeline = { name: s.pipeline.name, status: s.pipeline.status };
  const goal = goalRow(s.goal);
  if (goal) into.goal = goal;
  return out;
}

// A page's rows, kept from one push to the next (`kept`, one per page open): the same object while a thread's row says the
// same, so it's compared field by field and not made again, nor said as JSON again (live.ts, isKept). `objs`: its fields that
// aren't plain values, as JSON, as what they hold may change in place.
export type KeptRows = Map<string, { row: Thread; objs: Record<string, string> | null }>;
const keptRows = new WeakSet<object>();
export const isKept = (r: object): boolean => keptRows.has(r);
const ofSame = (a: string[], b: string[]) => a === b || (a.length === b.length && a.every((x, i) => x === b[i]));
function keptRowOf(s: RowFields & { id: string }, ws: Workspaces, kept: KeptRows): Thread {
  const had = kept.get(s.id);
  if (had && sameAs(s, ws, had)) {
    if (CHECK_ROWS) checkKept(`thread ${s.id}'s row`, had.row, rowOf(s, ws));
    return had.row;
  }
  const row = rowOf(s, ws);
  let objs: Record<string, string> | null = null;
  for (const k of ROW) if (typeof row[k as keyof Thread] === "object" && row[k as keyof Thread] !== null) (objs ||= {})[k] = JSON.stringify(row[k as keyof Thread]);
  if (row.goal) (objs ||= {}).goal = JSON.stringify(row.goal);
  keptRows.add(CHECK_ROWS ? Object.freeze(row) : row);
  kept.set(s.id, { row, objs });
  return row;
}
function sameAs(s: RowFields, ws: Workspaces, { row, objs }: { row: Thread; objs: Record<string, string> | null }): boolean {
  const was = row as unknown as Record<string, unknown>;
  for (const k of ROW) {
    const now = (s as Record<string, unknown>)[k];
    if (typeof now === "object" && now !== null ? objs?.[k] !== JSON.stringify(now) : now !== was[k]) return false;
  }
  const goal = goalRow(s.goal);
  if ((goal ? JSON.stringify(goal) : undefined) !== objs?.goal) return false;
  return s.pipeline?.name === row.pipeline?.name && s.pipeline?.status === row.pipeline?.status && ofSame(ws.of(s as { id: string }), row.workspaces);
}

// A list a machine sent (a folder's branches), as a few letters that change when it does: worked out once for each it sends.
const marks = new WeakMap<object, string>();
const short = (text: string) => crypto.createHash("sha1").update(text).digest("base64url").slice(0, 10);
const markOf = (list: object | null | undefined): string => {
  if (!list) return "";
  if (!marks.has(list)) marks.set(list, short(JSON.stringify(list)));
  return marks.get(list)!;
};

const shelf = (s: SideThread) => !!(s.archived || s.hidden);
// Pinned first, the latest pin on top; then by when they started, newest first (the feed's order).
const feedOrder = (a: SideThread, b: SideThread) => Number(!!b.pinned) - Number(!!a.pinned) || latestFirst(a.pinned_at || "", b.pinned_at || "") || latestFirst(a.started || "", b.started || "");
const newest = (a: SideThread, b: SideThread) => latestFirst(a.started || "", b.started || "");
const distinct = <T>(xs: T[]): T[] => [...new Set(xs.filter(Boolean))];

type Order = (a: SideThread, b: SideThread) => number;
// Values threads have (their projects, their models), each with the thread that comes first of those with one: two lists'
// come together in the order the threads would have had in one (valuesOf).
type Firsts = Map<string, SideThread>;
const first = (m: Firsts, value: string | null | undefined, s: SideThread, order: Order) => {
  const had = value ? m.get(value) : null;
  if (value && (!had || order(s, had) < 0)) m.set(value, s);
};
const valuesOf = (all: Firsts[], order: Order): string[] => {
  const out: Firsts = new Map();
  for (const m of all) for (const [value, s] of m) first(out, value, s, order);
  return [...out].sort((a, b) => order(a[1], b[1])).map(([value]) => value);
};
const firstOf = (rows: (SideThread | null | undefined)[], order: Order): SideThread | null => rows.reduce<SideThread | null>((a, x) => (x && (!a || order(x, a) < 0) ? x : a), null);
const sum = (xs: number[]): number => xs.reduce((n, x) => n + x, 0);
const latest = (xs: string[]): string => xs.reduce((m, x) => (x > m ? x : m), "");
const byUpdated: Order = (a, b) => latestFirst(a.updated || "", b.updated || "");

// What the sidebar counts of a list of threads (in the view's order), once over it: a person's archived ones are counted
// once for as long as they're the same (talliedShelf), and the rest at each push.
interface AgentTally {
  used: string;
  syncing: boolean;
  ended: number;
  finished: number;
  done: number;
  files: number;
  latest: SideThread;
  repos: Firsts;
  models: Firsts;
}
interface WsTally {
  used: string;
  // Those on no shelf.
  open: SideThread[];
  // By agent: how many, of which each that another started (`kids`: a pipeline's steps aren't counted, and which are is
  // known later), how many run, the latest, the latest that's no pipeline's run, and their pages.
  agents: Map<string | null, { threads: number; kids: SideThread[]; running: number; top: SideThread; own: SideThread | null; pages: Firsts }>;
}
interface Tally {
  agents: Map<string | null, AgentTally>;
  ws: Map<string, WsTally>;
  // The threads that linked a pull request, and those that ran on a branch.
  pr: Map<string, SideThread[]>;
  branch: Map<string | null | undefined, SideThread[]>;
  // Pipelines' runs, the ones another thread started, and the archived ones by the thread they're under.
  runs: SideThread[];
  started: SideThread[];
  shelved: Map<string, SideThread[]>;
}
const overOf = (s: SideThread): string => s.under || s.started_from || (typeof s.guest_of === "string" ? s.guest_of : "");
function tally(list: SideThread[], ws: Workspaces): Tally {
  const out: Tally = { agents: new Map(), ws: new Map(), pr: new Map(), branch: new Map(), runs: [], started: [], shelved: new Map() };
  const add = <K>(m: Map<K, SideThread[]>, k: K, s: SideThread) => {
    const had = m.get(k);
    if (!had) m.set(k, [s]);
    else if (had.at(-1) !== s) had.push(s);
  };
  for (const s of list) {
    const over = ["done", "idle"].includes(s.effective);
    let a = out.agents.get(s.agent);
    if (!a) out.agents.set(s.agent, (a = { used: "", syncing: false, ended: 0, finished: 0, done: 0, files: 0, latest: s, repos: new Map(), models: new Map() }));
    if ((s.updated || "") > a.used) a.used = s.updated;
    if (s.rt?.syncing) a.syncing = true;
    if (over && !s.finished) a.ended++;
    if (s.finished) a.done++;
    if (s.finished && !shelf(s)) a.finished++;
    a.files += Number(s.files) || 0;
    if (feedOrder(s, a.latest) < 0) a.latest = s;
    first(a.repos, s.repo, s, feedOrder);
    first(a.models, s.model, s, feedOrder);
    for (const id of ws.of(s)) {
      let w = out.ws.get(id);
      if (!w) out.ws.set(id, (w = { used: "", open: [], agents: new Map() }));
      if ((s.updated || "") > w.used) w.used = s.updated;
      if (!shelf(s)) w.open.push(s);
      let x = w.agents.get(s.agent);
      if (!x) w.agents.set(s.agent, (x = { threads: 0, kids: [], running: 0, top: s, own: null, pages: new Map() }));
      x.threads++;
      if (s.started_from) x.kids.push(s);
      if (!shelf(s) && s.effective === "working") x.running++;
      if (!s.pipeline) x.own ||= s;
      first(x.pages, s.page, s, byUpdated);
    }
    for (const url in s.prs) add(out.pr, url.toLowerCase(), s);
    add(out.branch, s.branch, s);
    if (s.pipeline) out.runs.push(s);
    if (s.started_from) out.started.push(s);
    if (s.archived && overOf(s)) add(out.shelved, overOf(s), s);
  }
  return out;
}
const tallies = new WeakMap<SideThread[], { key: string; tally: Tally }>();
function talliedShelf(kept: SideThread[], ws: Workspaces): Tally {
  const had = tallies.get(kept);
  if (had?.key === ws.key) return had.tally;
  const made = tally(kept, ws);
  tallies.set(kept, { key: ws.key, tally: made });
  return made;
}

export function sideOf(v: SideView, kept: KeptRows | null = null): Side {
  const side = sideMade(v, v.shelf || { kept: [], rest: v.sessions }, kept);
  if (CHECK_ROWS && v.shelf) checkKept("the sidebar with its archived threads counted before", side, sideMade(v, { kept: [], rest: v.sessions }, null));
  return side;
}
function sideMade(v: SideView, { kept: shelved, rest }: { kept: SideThread[]; rest: SideThread[] }, kept: KeptRows | null): Side {
  const ws = workspacesOf(v);
  const machineOf = (x: { machine?: string }) => x.machine || v.machine;
  const records: Side["records"] = {};
  const order: Side["order"] = {};
  const put = (type: string, id: string, rec: SideRecord) => {
    const key = `${type}:${id}`;
    records[key] = rec;
    (order[type] ||= []).push(key);
  };
  const named = new Set<string>(); // threads a record names, to send a row of
  const name = (id: string | null | undefined) => id && named.add(id);
  // Someone else's archived thread on a branch or a pull request is sent: whether all on it are yours decides what you can
  // do with it (web's wipCleanable), so the page has to know of it before it's asked.
  const others = new Set(rest.filter((s) => s.archived && s.mine === false).map((s) => s.id));
  const nameOthers = (ids: string[]) => others.size && ids.forEach((id) => others.has(id) && name(id));
  // The threads counted, the archived ones apart, and how two of them go when what they're ordered by is the same: as the
  // view has them.
  const tallied = [talliedShelf(shelved, ws), tally(rest, ws)];
  let places: Map<SideThread, number> | null = null;
  const place = (s: SideThread) => (places ||= new Map(v.sessions.map((x, i) => [x, i]))).get(s);
  const inOrder = (order: Order): Order => (a, b) => order(a, b) || (a === b ? 0 : place(a) - place(b));
  const [byFeed, byLatest, byNewest] = [inOrder(feedOrder), inOrder(byUpdated), inOrder(newest)];
  const both = <K>(of: (t: Tally) => Map<K, SideThread[]>, k: K): SideThread[] => tallied.flatMap((t) => of(t).get(k) || []);
  // Where threads are counted, a pipeline's run is one: it stands for its steps' own (`runs`: how), as on its card
  // (feed.ts's nestOf).
  const runs = new Map(tallied.flatMap((t) => t.runs).map((s) => [s.id, s.effective]));
  for (const { started_from: run, effective: e } of tallied.flatMap((t) => t.started)) if (runs.has(run) && (e === "needs" || (e === "working" && runs.get(run) !== "needs"))) runs.set(run, e);
  const counted = (s: SideThread) => !shelf(s) && !runs.has(s.started_from);
  const how = (s: SideThread) => runs.get(s.id) || s.effective;
  const hiddenAgents = new Set(v.agents.filter((a) => a.mine !== false && a.hidden).map((a) => a.id));

  // Agents: how their threads are going (the view counts those on the feed), and what they've done in all.
  for (const a of v.agents) {
    const mine = tallied.flatMap((t) => t.agents.get(a.id) || []);
    put("agent", a.id, {
      ...a,
      used: latest(mine.map((t) => t.used)),
      syncing: mine.some((t) => t.syncing),
      ended: sum(mine.map((t) => t.ended)), // its idle ones: "N idle" on its card
      finished: sum(mine.map((t) => t.finished)),
      done_total: sum(mine.map((t) => t.done)),
      // (Not `repos` or `models`: its agent record has those. `repos` says it clones a repo where it runs, and
      // `models` is what its machine says it can run.)
      thread_repos: valuesOf(mine.map((t) => t.repos), byFeed),
      thread_models: valuesOf(mine.map((t) => t.models), byFeed),
      thread_files: sum(mine.map((t) => t.files)),
      latest: firstOf(mine.map((t) => t.latest), byFeed)?.id || null,
    });
  }

  // Workspaces: their threads (not your hidden agents'), how they're going, which agents and pages they had, and,
  // for a repo on GitHub, the threads of each pull request: the ones that linked it, and the ones on its branch there
  // (the page keeps those from before it closed, unless its branch is still a WIP).
  let wsRunning = 0;
  for (const s of rest) if (counted(s) && how(s) === "working" && ws.of(s).length) wsRunning++;
  for (const w of v.workspaces || []) {
    const all = tallied.flatMap((t) => t.ws.get(w.id) || []);
    const going = all.flatMap((t) => t.open).filter(counted);
    const threads = going.filter((s) => !hiddenAgents.has(s.agent));
    const open = (...states: string[]) => threads.filter((s) => states.includes(how(s)));
    const over = open("idle", "waiting", "done");
    const shown = all.flatMap((t) => [...t.agents].filter(([id]) => !hiddenAgents.has(id)));
    const agents = valuesOf(shown.map(([id, x]): Firsts => new Map(id && x.own ? [[id, x.own]] : [])), byLatest).map((id) => {
      const theirs = shown.flatMap(([of, x]) => (of === id ? x : []));
      const last = firstOf(theirs.map((x) => x.top), byLatest);
      return { id, threads: sum(theirs.map((x) => x.threads)), running: sum(theirs.map((x) => x.running)), last: last.updated || last.started };
    });
    const rec: (typeof w) & { live: number; used: string; counts: Record<string, number>; agents: { id: string; threads: number; running: number; last: string }[]; pages: string[] } = {
      ...w,
      live: going.filter((s) => how(s) === "working").length,
      used: [w.created || "", latest(all.map((t) => t.used))].sort().at(-1),
      counts: { threads: sum(shown.map(([, x]) => x.threads - x.kids.filter((s) => runs.has(s.started_from)).length)), done: over.filter((s) => s.finished).length, running: open("working").length, needs: open("needs").length, idle: over.filter((s) => !s.finished).length },
      agents,
      pages: valuesOf(shown.map(([, x]) => x.pages), byLatest),
    };
    if (w.pulls?.pulls) {
      const checkouts = ws.list.find((x) => x.id === w.id)?.checkouts || [];
      const inWs = (s: SideThread) => !!s.root && checkouts.some((c) => c.machine === machineOf(s) && (s.root === c.root || s.root.startsWith(`${c.root}/`)));
      rec.pulls = {
        ...w.pulls,
        pulls: w.pulls.pulls.map((p) => {
          const linked = both((t) => t.pr, String(p.url || "").toLowerCase()).sort(byNewest).map((s) => s.id);
          const onBranch = both((t) => t.branch, p.head).filter(inWs).sort(byNewest).map((s) => s.id);
          nameOthers([...linked, ...onBranch]);
          return { ...p, linked, on_branch: onBranch };
        }),
      };
    }
    put("workspace", w.id, rec);
  }

  // Machines: how many threads run on each. When it was last seen, and the commands waiting for it, only for one
  // that's off (all the page says of them): on, they change with every poll and every command it takes.
  for (const m of v.machines || []) {
    const quiet = m.online ? { seen: null, ...("waiting" in m ? { waiting: 0 } : {}) } : {};
    put("machine", m.name, { ...m, ...quiet, running: rest.filter((s) => counted(s) && how(s) === "working" && machineOf(s) === m.name).length });
  }

  // Pages, groups, and what's yours: tasks, routines, connectors, questions, threads starting.
  // (An archived thread one of these names isn't sent for that: the page asks for its row once it shows it.)
  for (const p of v.pages || []) put("page", p.id, leanPage(p));
  for (const n of v.notes || []) put("note", n.id, n);
  for (const g of v.groups || []) put("group", g.id, g);
  for (const t of v.tasks || []) put("task", t.id, t);
  // A routine says which threads it has going (it's looked at again when they change).
  const byRoutine = new Map<string, [string, string][]>();
  for (const s of rest) if (s.routine?.id && !s.archived) byRoutine.set(s.routine.id, [...(byRoutine.get(s.routine.id) || []), [s.id, s.effective]]);
  for (const r of v.routines || []) put("routine", r.id, { ...r, threads: byRoutine.get(r.id) || [] });
  for (const c of v.connectors || []) put("connector", c.id, c);
  for (const q of v.questions || []) {
    put("question", q.id, q);
    name(q.post);
  }
  for (const l of v.launches || []) {
    put("launch", l.id, l);
    name(l.post);
    name(l.guest_of);
    name(l.under);
  }

  // The thread each open one was started from, is a guest in, or names with @thread:<id>, for its chips (archived hosts and
  // talks too).
  const nameRefs = (text: string | null | undefined) => {
    if (!text || !text.includes("@thread:")) return;
    for (const m of String(text).matchAll(THREAD_MENTION)) name(m[2]);
  };
  const open = rest.filter((s) => !s.archived);
  for (const s of open) {
    name(s.started_from);
    name(s.under);
    if (typeof s.guest_of === "string") name(s.guest_of);
    nameRefs(s.prompt);
    nameRefs(s.text);
    for (const m of s.last_messages || []) nameRefs(m.text);
  }
  for (const t of v.talks || []) {
    if (!t.archived) {
      nameRefs(t.text);
      for (const m of t.last_messages || []) nameRefs(m.text);
    }
  }
  // The subthreads you archived since the oldest message their parent's card shows: the card keeps a greyed tab for each
  // (web/lib/subs.ts's onCard).
  for (const s of open) for (const sub of both((t) => t.shelved, s.id)) if ((sub.archived_at || "") >= (s.last_messages?.[0]?.at || "")) name(sub.id);
  // Folders threads ran in, each branch with work not on main with the threads that worked on it (WIP). Only the branches
  // something here names are sent, without what only a screen of them all shows (where each left main): one with an open
  // thread's work, a task's, one put in a task or a group, and a pull request's. `full_v`: there's more, which q/folders
  // has, and it changes when that does.
  const taken = new Set([...(v.tasks || []).flatMap((t) => (t.ship?.items || []).map((i) => i.id)), ...(v.groups || []).flatMap((g) => (g.wips || []).map((w) => w.id))]);
  const tasked = new Set((v.tasks || []).flatMap((t) => (t.posts || []).map((p) => p.post)));
  const heads = new Set((v.workspaces || []).flatMap((w) => (w.pulls?.pulls || []).map((p) => p.head)));
  const isNamed = new Set([...open.map((s) => s.id), ...named]);
  // The branches of its folder a thread was on that aren't there any more: of the threads sent, or all of them.
  const goneOf = (threads: SideThread[]) => {
    const on = new Map<string, Set<string>>();
    for (const s of threads) if (s.root && s.branch && s.mine !== false) (on.get(`${machineOf(s)}|${s.root}`) || on.set(`${machineOf(s)}|${s.root}`, new Set()).get(`${machineOf(s)}|${s.root}`)!).add(s.branch);
    return (f: FolderInfo, id: string): string[] => {
      const there = on.has(id) && Array.isArray(f.branches) && new Set([f.branch, ...f.branches.map((b) => b.name)]);
      // (By name: threads come in another order when some were counted before, and the same branches are the same answer.)
      return there ? [...on.get(id)!].filter((b) => !there.has(b)).sort() : [];
    };
  };
  const folders = (v.folders || []).map((f) => {
    const machine = machineOf(f);
    const wip = Array.isArray(f.wip) ? f.wip.map((w) => ({ ...w, posts: both((t) => t.branch, w.branch).filter((s) => s.root === w.root && machineOf(s) === machine).sort(byNewest).map((s) => s.id) })) : null;
    const more = !!wip?.length || Array.isArray(f.branches);
    return { f, machine, id: `${machine}|${f.root}`, wip, full_v: more ? short([markOf(f.wip), markOf(f.branches), f.branch, ...(wip || []).map((w) => w.posts.join())].join("\n")) : null };
  });
  const goneHere = goneOf([...rest, ...shelved].filter((s) => isNamed.has(s.id)));
  for (const { f, machine, id, wip, full_v } of folders) {
    const { branches: _, wip: was, ...rec } = f;
    const row: FolderRow = { ...rec, machine };
    if ("wip" in f) row.wip = !wip ? (was as null) : wip.filter((w) => taken.has(w.id) || heads.has(w.branch) || w.posts.some((p) => isNamed.has(p) || tasked.has(p))).map(({ fork: _f, base_head: _b, root: _r, ...w }) => (nameOthers(w.posts), w));
    if (full_v) row.full_v = full_v;
    const gone = goneHere(f, id);
    if (gone.length) row.gone = gone;
    put("folder", id, row);
  }
  const foldersFull = (ids: Set<string> | null = null): FoldersQ => {
    const goneAll = goneOf(v.sessions);
    const list = folders.filter((x) => x.full_v && (!ids || ids.has(x.id))).map(({ f, id, wip, full_v }): FolderFull => ({ id, full_v: full_v!, ...("wip" in f ? { wip } : {}), gone: goneAll(f, id) }));
    const theirs = new Set(list.flatMap((x) => (x.wip || []).flatMap((w) => w.posts || [])).filter((p) => others.has(p)));
    return { folders: list, rows: rest.filter((s) => theirs.has(s.id)).map((s) => rowOf(s, ws)) };
  };

  // Rows: every thread not archived, and the archived ones named here.
  const away = [...shelved, ...rest].filter((s) => s.archived && named.has(s.id));
  const shown = [...open, ...away].sort(byFeed);
  for (const s of shown) put("thread", s.id, kept ? keptRowOf(s, ws, kept) : rowOf(s, ws));
  if (kept && kept.size > shown.length) {
    const ids = new Set(shown.map((s) => s.id));
    for (const id of kept.keys()) if (!ids.has(id)) kept.delete(id);
  }
  // And the threads people started themselves (talks): every active one (so @ can reference them) and any archived one named here.
  for (const t of v.talks || []) if (!t.archived || named.has(t.id)) put("thread", t.id, rowOf(t, ws));

  // Live unread and needs-you summary for Feed badge and browser tab title.
  const dismissed = v.dismissed || {};
  const gone = (key: string, at: string | null | undefined) => key in dismissed && !(dismissed[key] < (at || ""));
  const feedThreads = [...rest, ...(v.talks || [])].filter((s) => !shelf(s) && !v.offFeed?.has(s.id) && !hiddenAgents.has(s.agent));
  const failedRoutines =
    (v.routines || []).filter((r) => !r.archived && r.on && !!r.live_v && r.fails >= 2 && !gone(r.id, r.last?.at)).length +
    (v.agents || []).filter((a) => a.mine !== false).reduce((n, a) => n + [...(a.routines?.failed || []), ...(a.pipelines || [])].filter((r) => !gone(`${a.id}/${r.id}`, r.at)).length, 0);
  const needsThreads = feedThreads.filter((s) => s.effective === "needs").length;
  const unreadUpdates = feedThreads.filter((s) => s.unread && s.effective !== "needs").length;
  // Someone asking you something, naming you, or putting you in something of theirs (addedFor's `needs`).
  const asksYou = (v.added || []).filter((x) => x.needs && !gone(addedKey(x), x.at)).length;
  const needsTotal = needsThreads + failedRoutines + asksYou;
  const unread_counts = { total: needsTotal + unreadUpdates, needs: needsTotal, updates: unreadUpdates };

  // `added`: the bell's notifications, each `seen` or not (main.ts, addedFor). `dismissed`: the routines' failures they
  // took off Needs you. `shared` and `mesh_trouble`: only for the page's own person (people-spaces.ts, views.ts), and
  // `mesh_trouble` is null rather than left out once it clears, since the page merges `data` into what it had.
  const side: Side = { records, order, data: { machine: v.machine || null, github: v.github || null, preview: v.preview || null, ws_running: wsRunning, cloning: v.cloning || [], added: v.added || [], ui: v.ui || null, dismissed: v.dismissed || {}, unread_counts, images: v.images || [], boxes: v.boxes || [], machines_gone: v.machines_gone || [], online: v.online || [], ...(v.shared ? { shared: v.shared } : {}), ...(v.asked ? { asked: v.asked } : {}), ...(v.invited ? { invited: v.invited } : {}), ...(v.prefs ? { prefs: v.prefs } : {}), ...(v.presets ? { presets: v.presets } : {}), ...(v.mesh_trouble !== undefined ? { mesh_trouble: v.mesh_trouble } : {}) } };
  side.data.flow_runs = v.flow_runs || [];
  const awayRow = (id: string) => {
    const s = [...v.sessions, ...(v.talks || [])].find((x) => x.id === id);
    return s?.archived ? rowOf(s, ws) : null;
  };
  Object.defineProperty(side, "awayRow", { value: awayRow });
  Object.defineProperty(side, "foldersFull", { value: foldersFull });
  return side;
}

// A page as the chrome has it: its widgets without what they show, which its own screen asks for with the page
// (GET /api/pages/:id) and the chrome would otherwise send again each time it changes; but for what its thumbnail
// draws and a filter's values, and how many of its list's items wait for an OK (`oks`), which its sidebar counts.
// `lean`: the page fills it in from what it asks for. Query definitions already omit answers. Saved widgets on the same dashboard still need trimming.
export function leanPage(p: PageRow): PageRow {
  if (p.kind === "artifact") return briefArtifact(p, 0);
  if (!p.widgets?.length || p.widgets.every((w) => w.query)) return p;
  const thumbs = new Set(thumbWidgets(p).map((w) => w.id));
  let oks = 0;
  for (const w of p.widgets) if (w.type === "list" && Array.isArray(w.data?.items)) for (const it of w.data.items) if (it?.ask === "ok" && it.ok == null) oks++;
  const widgets = p.widgets.map((w) => (w.type === "filter" ? w : { ...w, data: thumbs.has(w.id) ? thumbData(w.type, w.data) : {} }));
  return { ...p, widgets, lean: true, oks };
}

// An artifact without its files, which can be hundreds: what they make it, how many and how big. Its own screen asks for
// them (GET /api/pages/:id/files). And of what its latest version changed, the first `changes` files, which its card on the
// feed lists, and how many more.
export function briefArtifact({ files, ...p }: PageRow, changes: number): PageRow {
  const all = Object.values(files || {});
  const changed = (p.last?.changes || []).filter((c) => c.file);
  return {
    ...p,
    type: typeOfPage({ kind: p.kind, files }),
    size: { files: all.length, bytes: all.reduce((n, f) => n + f.size, 0) },
    ...(changed.length > changes ? { last: { ...p.last!, changes: changed.slice(0, changes), more: changed.length - changes } } : {}),
  };
}

// What changed between two answers: the records to put (new or different, as JSON says), the keys gone, and the
// kinds whose order changed. `had`: key -> JSON of what was sent. `json`: how to say a record as JSON (live.ts says
// each once per push, so a person's pages showing the same sidebar share it).
export function sideDiff(had: Map<string, string>, side: Pick<Side, "records">, json1: (r: unknown) => string = JSON.stringify): { put: Record<string, unknown>; del: string[] } {
  const put: Record<string, unknown> = {};
  const del: string[] = [];
  for (const [k, r] of Object.entries(side.records)) {
    const json = json1(r);
    if (had.get(k) !== json) {
      put[k] = r;
      had.set(k, json);
    }
  }
  for (const k of had.keys()) if (!(k in side.records)) del.push(k);
  for (const k of del) had.delete(k);
  return { put, del };
}
