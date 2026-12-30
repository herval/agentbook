// The page's chrome, made on the server: everything the sidebar, the rail, the
// composer and the menus show, but threads, as records by `type:id`: agents, pages, groups, WIPs of many, machines,
// workspaces, tasks, routines, connectors, questions, notes, threads starting and folders. What screens used to
// count from every thread a person has is counted here (an agent's threads and projects, a workspace's, what runs on
// a machine, the threads on a WIP branch). And a row of each thread that's open or that one of them names: enough to
// name it, link to it and say how it's going (ROW), not its results, prompt or messages, which the screens showing
// those ask for (q/feed, q/thread, q/threads).
//
// sideOf(v): over the view a person may see (main.ts's viewForReq), { records, order, data }: `order`, each kind's
// keys in the order the view has them; `data`, what isn't a record (this machine's name, GitHub, the preview host,
// how many threads run in a workspace, and threads still cloning).

import { workspacesOf } from "./feed.ts";
import type { FeedThread, FeedView, Workspaces } from "./feed.ts";
import type { FolderInfo } from "./relay.ts";
import { goalOpen } from "../plugin/shared/goals.ts";
import type { Goal } from "../plugin/shared/goals.ts";
import { THREAD_MENTION } from "../plugin/shared/mentions.ts";
import type { PipelineCourse } from "../plugin/shared/pipelines.ts";
import type { Iso, Question } from "../plugin/shared/types.ts";
import { addedKey } from "../plugin/shared/api.ts";
import { CHECK_ROWS, checkKept } from "../plugin/shared/touched.ts";
import { thumbData, thumbWidgets } from "../plugin/shared/thumbs.ts";
import type { AgentRow, ConnectorRow, FolderRow, GroupRow, LaunchRow, MachineRow, NoteRow, PageData, PageRow, RoutineRow, SideQ, SideRecord, TaskRow, Thread, WorkspaceRow } from "../plugin/shared/api.ts";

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
export type Side = Omit<SideQ, "watching">;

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

const shelf = (s: SideThread) => !!(s.archived || s.hidden);
// Pinned first, the latest pin on top; then by when they started, newest first (the feed's order).
const feedOrder = (a: SideThread, b: SideThread) => Number(!!b.pinned) - Number(!!a.pinned) || (b.pinned_at || "").localeCompare(a.pinned_at || "") || (b.started || "").localeCompare(a.started || "");
const newest = (a: SideThread, b: SideThread) => (b.started || "").localeCompare(a.started || "");
const latest = (list: SideThread[], key: "updated"): string => list.reduce((m, x) => ((x[key] || "") > m ? x[key] : m), "");
const distinct = <T>(xs: T[]): T[] => [...new Set(xs.filter(Boolean))];

export function sideOf(v: SideView, kept: KeptRows | null = null): Side {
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
  // Threads by what the records below look them up by, in the view's order: their agent, the workspaces they ran in,
  // the pull requests they linked, the branch they ran on, and the folder and branch they ran in (each once over every
  // thread, which a person with many has thousands of, and not once for each record).
  const add = <K>(m: Map<K, SideThread[]>, k: K, s: SideThread) => {
    const list = m.get(k);
    if (!list) m.set(k, [s]);
    else if (list.at(-1) !== s) list.push(s);
  };
  const byAgent = new Map<string, SideThread[]>();
  const byWs = new Map<string, SideThread[]>();
  const byPr = new Map<string, SideThread[]>();
  const byBranch = new Map<string, SideThread[]>();
  const byPlace = new Map<string, SideThread[]>();
  for (const s of v.sessions) {
    add(byAgent, s.agent, s);
    for (const id of ws.of(s)) add(byWs, id, s);
    for (const url in s.prs) add(byPr, url.toLowerCase(), s);
    add(byBranch, s.branch, s);
    add(byPlace, `${machineOf(s)}\n${s.root}\n${s.branch}`, s);
  }
  // Where threads are counted, a pipeline's run is one: it stands for its steps' own (`runs`: how), as on its card
  // (feed.ts's nestOf).
  const runs = new Map(v.sessions.filter((s) => s.pipeline).map((s) => [s.id, s.effective]));
  for (const { started_from: run, effective: e } of v.sessions) if (runs.has(run) && (e === "needs" || (e === "working" && runs.get(run) !== "needs"))) runs.set(run, e);
  const counted = (s: SideThread) => !shelf(s) && !runs.has(s.started_from);
  const how = (s: SideThread) => runs.get(s.id) || s.effective;
  const hiddenAgents = new Set(v.agents.filter((a) => a.mine !== false && a.hidden).map((a) => a.id));

  // Agents: how their threads are going (the view counts those on the feed), and what they've done in all.
  for (const a of v.agents) {
    const mine = [...(byAgent.get(a.id) || [])].sort(feedOrder);
    put("agent", a.id, {
      ...a,
      used: latest(mine, "updated"),
      syncing: mine.some((s) => s.rt?.syncing),
      ended: mine.filter((s) => ["done", "idle"].includes(s.effective) && !s.finished).length, // its idle ones: "N idle" on its card
      finished: mine.filter((s) => s.finished && !shelf(s)).length,
      done_total: mine.filter((s) => s.finished).length,
      // (Not `repos` or `models`: its agent record has those. `repos` says it clones a repo where it runs, and
      // `models` is what its machine says it can run.)
      thread_repos: distinct(mine.map((s) => s.repo)),
      thread_models: distinct(mine.map((s) => s.model)),
      thread_files: mine.reduce((n, s) => n + (Number(s.files) || 0), 0),
      latest: mine[0]?.id || null,
    });
    name(mine[0]?.id);
  }

  // Workspaces: their threads (not your hidden agents'), how they're going, which agents and pages they had, and,
  // for a repo on GitHub, the threads of each pull request: the ones that linked it, and the ones on its branch there
  // (the page keeps those from before it closed, unless its branch is still a WIP).
  let wsRunning = 0;
  for (const s of v.sessions) if (counted(s) && how(s) === "working" && ws.of(s).length) wsRunning++;
  for (const w of v.workspaces || []) {
    const all = byWs.get(w.id) || [];
    const threads = all.filter((s) => !hiddenAgents.has(s.agent)).sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
    const open = (...states: string[]) => threads.filter((s) => counted(s) && states.includes(how(s)));
    const over = open("idle", "waiting", "done");
    const agents = distinct(threads.filter((s) => !s.pipeline).map((s) => s.agent)).map((id) => {
      const theirs = threads.filter((s) => s.agent === id);
      return { id, threads: theirs.length, running: theirs.filter((s) => !shelf(s) && s.effective === "working").length, last: theirs[0].updated || theirs[0].started };
    });
    const rec: (typeof w) & { live: number; used: string; counts: Record<string, number>; agents: { id: string; threads: number; running: number; last: string }[]; pages: string[] } = {
      ...w,
      live: all.filter((s) => counted(s) && how(s) === "working").length,
      used: [w.created || "", latest(all, "updated")].sort().at(-1),
      counts: { threads: threads.filter((s) => !runs.has(s.started_from)).length, done: over.filter((s) => s.finished).length, running: open("working").length, needs: open("needs").length, idle: over.filter((s) => !s.finished).length },
      agents,
      pages: distinct(threads.map((s) => s.page)),
    };
    if (w.pulls?.pulls) {
      const checkouts = ws.list.find((x) => x.id === w.id)?.checkouts || [];
      const inWs = (s: SideThread) => !!s.root && checkouts.some((c) => c.machine === machineOf(s) && (s.root === c.root || s.root.startsWith(`${c.root}/`)));
      rec.pulls = {
        ...w.pulls,
        pulls: w.pulls.pulls.map((p) => {
          const url = String(p.url || "").toLowerCase();
          const linked = [...(byPr.get(url) || [])].sort(newest).map((s) => s.id);
          const onBranch = (byBranch.get(p.head) || []).filter(inWs).sort(newest).map((s) => s.id);
          for (const id of [...linked, ...onBranch]) name(id);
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
    put("machine", m.name, { ...m, ...quiet, running: v.sessions.filter((s) => counted(s) && how(s) === "working" && machineOf(s) === m.name).length });
  }

  // Folders threads ran in, each branch with work not on main with the threads that worked on it (WIP).
  for (const f of v.folders || []) {
    const machine = machineOf(f);
    const rec: FolderRow = { ...f, machine };
    if (Array.isArray(f.wip)) {
      rec.wip = f.wip.map((w) => {
        const posts = [...(byPlace.get(`${machine}\n${w.root}\n${w.branch}`) || [])].sort(newest).map((s) => s.id);
        posts.forEach(name);
        return { ...w, posts };
      });
    }
    put("folder", `${machine}|${f.root}`, rec);
  }

  // Pages, groups, and what's yours: tasks, routines, connectors, questions, threads starting.
  const onPage = (p: { id: string }, id: string | null | undefined) => (id && p.id.includes("~") && !String(id).includes("~") ? `${p.id.split("~")[0]}~${id}` : id);
  for (const p of v.pages || []) {
    put("page", p.id, leanPage(p));
    for (const by of [p.by, p.last?.by, ...(p.recent || []).map((r) => r.by), ...(p.widgets || []).map((w) => w.by)]) name(onPage(p, by?.post));
    for (const x of p.posts || []) name(onPage(p, x.post));
  }
  for (const n of v.notes || []) {
    put("note", n.id, n);
    for (const id of n.threads || []) name(id);
  }
  for (const g of v.groups || []) put("group", g.id, g);
  for (const t of v.tasks || []) {
    put("task", t.id, t);
    for (const id of [t.from, t.done_post, ...(t.posts || []).map((e) => e.post)]) name(id);
  }
  // A routine says which threads it has going (it's looked at again when they change).
  const byRoutine = new Map<string, [string, string][]>();
  for (const s of v.sessions) if (s.routine?.id && !s.archived) byRoutine.set(s.routine.id, [...(byRoutine.get(s.routine.id) || []), [s.id, s.effective]]);
  for (const r of v.routines || []) {
    put("routine", r.id, { ...r, threads: byRoutine.get(r.id) || [] });
    for (const id of [r.thread, r.post, r.by?.post, r.fix?.post, ...(r.links || []).filter((l) => l.kind === "thread").map((l) => l.id)]) name(id);
  }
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

  // The thread each was started from, is a guest in, or names with @thread:<id>, for its chips (archived hosts and talks too).
  const nameRefs = (text: string | null | undefined) => {
    if (!text || !text.includes("@thread:")) return;
    for (const m of String(text).matchAll(THREAD_MENTION)) name(m[2]);
  };
  for (const s of v.sessions) {
    name(s.started_from);
    name(s.under);
    if (typeof s.guest_of === "string") name(s.guest_of);
    if (!s.archived) {
      nameRefs(s.prompt);
      nameRefs(s.text);
      for (const m of s.last_messages || []) nameRefs(m.text);
    }
  }
  for (const t of v.talks || []) {
    if (!t.archived) {
      nameRefs(t.text);
      for (const m of t.last_messages || []) nameRefs(m.text);
    }
  }
  // The subthreads you archived since the oldest message their parent's card shows: the card keeps a greyed tab for each
  // (web/lib/subs.ts's onCard).
  const open = new Map(v.sessions.filter((s) => !s.archived).map((s) => [s.id, s]));
  for (const s of v.sessions) {
    const parent = s.archived ? open.get(s.under || s.started_from || (typeof s.guest_of === "string" ? s.guest_of : "")) : null;
    if (parent && (s.archived_at || "") >= (parent.last_messages?.[0]?.at || "")) name(s.id);
  }
  // Rows: every thread not archived, and the archived ones something here names.
  const shown = v.sessions.filter((s) => !s.archived || named.has(s.id)).sort(feedOrder);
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
  const feedThreads = [...v.sessions, ...(v.talks || [])].filter((s) => !shelf(s) && !v.offFeed?.has(s.id) && !hiddenAgents.has(s.agent));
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
  return { records, order, data: { machine: v.machine || null, github: v.github || null, preview: v.preview || null, ws_running: wsRunning, cloning: v.cloning || [], added: v.added || [], ui: v.ui || null, dismissed: v.dismissed || {}, unread_counts, images: v.images || [], boxes: v.boxes || [], machines_gone: v.machines_gone || [], online: v.online || [], ...(v.shared ? { shared: v.shared } : {}), ...(v.asked ? { asked: v.asked } : {}), ...(v.invited ? { invited: v.invited } : {}), ...(v.prefs ? { prefs: v.prefs } : {}), ...(v.presets ? { presets: v.presets } : {}), ...(v.mesh_trouble !== undefined ? { mesh_trouble: v.mesh_trouble } : {}) } };
}

// A page as the chrome has it: its widgets without what they show, which its own screen asks for with the page
// (GET /api/pages/:id) and the chrome would otherwise send again each time it changes; but for what its thumbnail
// draws and a filter's values, and how many of its list's items wait for an OK (`oks`), which its sidebar counts.
// `lean`: the page fills it in from what it asks for. Query definitions already omit answers. Saved widgets on the same dashboard still need trimming.
export function leanPage(p: PageRow): PageRow {
  if (!p.widgets?.length || p.widgets.every((w) => w.query)) return p;
  const thumbs = new Set(thumbWidgets(p).map((w) => w.id));
  let oks = 0;
  for (const w of p.widgets) if (w.type === "list" && Array.isArray(w.data?.items)) for (const it of w.data.items) if (it?.ask === "ok" && it.ok == null) oks++;
  const widgets = p.widgets.map((w) => (w.type === "filter" ? w : { ...w, data: thumbs.has(w.id) ? thumbData(w.type, w.data) : {} }));
  return { ...p, widgets, lean: true, oks };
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
