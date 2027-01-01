// The feed, worked out on the server: what it lists for a person, in its order, a
// page of it at a time, and how many each of its menus would show. The same rules the page had (app.js: LENS.feed,
// inFilter, sortPosts, withPages, feedPages, stateN, scopeN, ctxN), over the view the person may see (viewForReq).
//
// What it lists, top to bottom: threads still starting (only under Any status and Running), then pinned threads,
// the latest pin first, then threads by when they started (a cron job's, by its latest run that reported something)
// and pages by when they last changed, newest first.
// A status picks threads by how they're going; Hidden and Archived are shelves, off the rest. Agent, workspace,
// page and group narrow it: several of one kind show what's in any of them, picks of two kinds what's in both.
// Pages show only where nothing but a page is picked: the ones you follow, or the ones picked. One whose latest
// update you archived is under Archived until it changes again.
// Tasks show on your feed alone (not an agent's profile, a group's or a workspace's list): yours and the ones shared
// with you, each a card that moves up when the task changes (task-changes.ts), by its own agent, workspace, pages and
// group. Not a thread's own to-dos, which are on its card, nor in the Inbox's order. One ticked off is under Archived
// until it's reopened; one whose card you archived, until it changes again.
// Posts (plugin/shared/feed-posts.ts) show on your feed, and on a group's page when they're posted to it: each a card
// placed by when it last moved up, on top while it's pinned, under Needs you's order while it asks something. Quiet
// posts from one source within an hour fold into the newest one's card. One you archived is under Archived until it
// moves up again.
// A run of a routine that doesn't post (plugin/shared/routine-feed.ts) isn't on the feed, nor what it started, but while it
// needs you, once you wrote in it, or while you have it pinned.
// A subthread (a side thread, a thread another started, a guest) has no card of its own where its parent's card
// could be: its parent's card shows it, and stands where the newest of them would and goes as the busiest of them
// does (one that needs you puts it under Needs you). Not while you search. In the Inbox's order each has its own card but
// for the steps of a pipeline's run, which are on the run's.

import { found, haystack, searchWords, typoBudget } from "../plugin/shared/search.ts";
import type { FlowCard, Message } from "../plugin/shared/api.ts";
import { isTalkId } from "../plugin/shared/talks.ts";
import { CHECK_ROWS, checkKept } from "../plugin/shared/touched.ts";
import type { PipelineCourse } from "../plugin/shared/pipelines.ts";
import type { Iso, UnreadReason } from "../plugin/shared/types.ts";
import { FOLD_MS } from "../plugin/shared/feed-posts.ts";

export const FEED_FILTERS: string[] = ["all", "unread", "working", "needs", "idle", "done", "pages", "tasks", "posts", "hidden", "archived", ...["threads", "groups", "notes"]];
// People's kinds of thing, beside its threads by how they stand: every thread, and contacts' tasks, groups and notes.
const KINDS = ["tasks", "groups", "notes"];
export const FEED_SORTS = ["started", "activity", "needs", "oldest"] as const;
export type FeedSort = (typeof FEED_SORTS)[number];
export const SCOPE_KEYS = ["agent", "workspace", "page", "group"] as const;
export type ScopeKey = (typeof SCOPE_KEYS)[number];

// A thread as the feed reads it: a row of a person's view (main.ts's viewForReq), or a thread of their own (a talk,
// with its agents and the workspace it names).
export interface FeedThread {
  id: string;
  agent?: string | null;
  agents?: string[];
  talk?: boolean;
  // Yours (a thread of your agents', a talk of yours) or someone else's on your page.
  mine?: boolean | null;
  workspace?: string | null;
  machine?: string;
  root?: string | null;
  title?: string | null;
  label?: string | null;
  // The pipeline whose run it is: its name in a list, all of it on its card.
  pipeline?: Pick<PipelineCourse, "name" | "status">;
  repo?: string | null;
  branch?: string | null;
  text?: string | null;
  prompt?: string | null;
  updates?: { text?: string | null }[];
  last_messages?: { text?: string | null; at?: Iso }[];
  effective?: string;
  finished?: boolean;
  archived?: boolean;
  hidden?: boolean;
  page?: string | null;
  group?: string | null;
  guest_of?: string | null;
  // The thread it went on from, or that started it; and the topmost one, where that's further up (views.ts's topsOf).
  started_from?: string | null;
  under?: string | null;
  pinned?: boolean;
  pinned_at?: Iso | null;
  started?: Iso;
  updated?: Iso;
  // When a cron job's latest run reported something: where it goes in the feed's order.
  moved?: Iso;
  launch?: string | null;
  unread?: boolean;
  unread_reason?: UnreadReason | null;
  notable_at?: Iso | null;
}
export interface FeedPage {
  id: string;
  title?: string;
  about?: string | null;
  last?: { summary?: string | null } | null;
  followed?: boolean;
  // When it was archived.
  archived?: Iso | null;
  feed_archived?: boolean;
  updated?: Iso;
  moved?: Iso;
}
// A task, yours or shared with you (the view's tasks): what the feed reads of it. `moved`: when its card last moved
// up (task-changes.ts); `feed_archived`: it's ticked off, or you archived its card since.
export interface FeedTask {
  id: string;
  text?: string | null;
  note?: string | null;
  scope?: string | null;
  workspace?: string | null;
  agent?: string | null;
  group?: string | null;
  pages?: { page: string }[];
  page?: string;
  sent?: { agent?: string | null }[];
  source?: { key?: string | null; title?: string | null } | null;
  at?: Iso;
  moved?: Iso | null;
  feed_archived?: boolean;
  // A thread booked it and starts it by itself (plugin/shared/api.ts's TaskRow).
  in_hand?: boolean;
}
// A post you see (server/api/feed-posts.ts's postRow): who posted it, the group it's in, and how it stands for you.
// `folded`: the quiet posts from its source that fold into its card, newest first.
export interface FeedFPost {
  id: string;
  title?: string;
  text?: string;
  group?: string | null;
  notify?: string;
  moved: Iso;
  created?: Iso;
  asks?: boolean;
  pinned?: boolean;
  fold: string;
  poster?: { name?: string; agent?: string | null } | null;
  feed_archived?: boolean;
  // From a run of a routine that doesn't post (routine-feed.ts).
  quiet?: boolean;
  folded?: { id: string; title?: string; text?: string; moved: Iso; tone?: string | null; link?: string | null }[];
}
// A thread or page a contact on another agentbook published to you (server/api/people-things.ts's theirFeed): on
// your feed alone, read only. `state`: a thread's, as their page says it.
export interface FeedTheir {
  id: string;
  type: "thread" | "page" | "task" | "group" | "note";
  title?: string | null;
  text?: string | null;
  state?: string | null;
  finished?: boolean;
  last?: { text?: string | null } | null;
  convo?: { text?: string | null }[];
  updates?: { text?: string | null }[];
  started?: Iso | null;
  updated?: Iso | null;
}
// A thread still starting.
export interface FeedLaunch {
  id: string;
  agent?: string | null;
  post?: string | null;
  // When it was archived.
  archived?: Iso | null;
  // Why it couldn't start.
  error?: string | null;
  guest_of?: string | null;
  // The thread it's a side thread of, or whose agent asked for it.
  side_of?: string | null;
  started_from?: string | null;
  under?: string | null;
  page?: string | null;
  group?: string | null;
  root?: string | null;
  machine?: string;
}
// What the feed reads of a person's view (main.ts's viewForReq).
export interface FeedView {
  sessions: FeedThread[];
  talks?: FeedThread[];
  agents: { id: string; mine?: boolean; hidden?: boolean }[];
  pages?: FeedPage[];
  tasks?: FeedTask[];
  fposts?: FeedFPost[];
  launches?: FeedLaunch[];
  workspaces?: { id: string; repo?: string | null; folders?: { machine: string; path: string }[] }[];
  folders?: { root: string; remote?: string | null; machine?: string }[];
  machine?: string | null;
  // The threads that don't reach the person's own feed, by id.
  offFeed?: Set<string>;
  // `sessions` in two (views.ts's View): their archived threads, the same list while nothing in them changed; and the rest.
  readonly shelf?: { kept: FeedThread[]; rest: FeedThread[] };
}
// The address's narrowing (feedParams).
export interface FeedParams {
  filter: string;
  sort?: FeedSort;
  order?: string;
  scope: Record<ScopeKey, string[]>;
  q: string;
  feed?: boolean;
  // People's own feed (#/people): only what people you follow share with you, nothing of yours.
  people?: boolean;
  // Every subthread a card of its own too, as a search has them.
  subs?: boolean;
  // For the board, which has only threads and starts: nothing else is in its list, though the counts still have the rest.
  board?: boolean;
}
// What searching every message found (main.ts's searchMessages): the words some message has as typed, and, by
// thread, the words its messages have as typed and with typos, and the message that has the most.
export interface MessageHits {
  exact: string[];
  posts: { post: string; exact: string[]; typo: string[]; hit: Pick<Message, "id" | "from" | "text" | "at"> | null }[];
}
// Where an item is in the feed's order: its tier ("0" pinned), direction ("d" newest first, "a" oldest first),
// two times, its kind ("0" a thread) and its key.
export type SortKey = [string, "d" | "a", string, string, string, string];
// One thing the feed lists: a thread, a page, a task, a contact's from elsewhere, or a thread still starting (which
// has no place: it's always on top).
export type FeedItem<T = FeedThread, P = FeedPage, L = FeedLaunch, R extends FeedTheir = FeedTheir, K = FeedTask> =
  | { key: string; kind: "thread"; x: T; sort?: SortKey }
  | { key: string; kind: "result"; x: FlowCard; sort?: SortKey }
  | { key: string; kind: "fpost"; x: FeedFPost; sort?: SortKey }
  | { key: string; kind: "page"; x: P; sort?: SortKey }
  | { key: string; kind: "task"; x: K; sort?: SortKey }
  | { key: string; kind: "their"; x: R; sort?: SortKey }
  | { key: string; kind: "launch"; x: L; sort: null };
// The items of a view, by their kinds as it has them.
type ThreadIn<V extends FeedView> = V["sessions"][number] | NonNullable<V["talks"]>[number];
type PageIn<V extends FeedView> = NonNullable<V["pages"]>[number];
type LaunchIn<V extends FeedView> = NonNullable<V["launches"]>[number];
type TaskIn<V extends FeedView> = NonNullable<V["tasks"]>[number];
// A search's text, folded (plugin/shared/search.ts's haystack).
interface Hay {
  src: string;
  f: string;
  words: string[];
}
// A searched word, and how many typos it may have.
interface Term {
  w: string;
  typos: number;
}

const shelf = (s: FeedThread) => (s.archived ? "archived" : s.hidden ? "hidden" : null);
// Running: a turn going, or waiting on its owner. Idle: waiting for a prompt, asleep or ended, without planned work
// declared done. Done: planned work declared fully done (finished).
const inFilter = (s: FeedThread, f: string) =>
  f === "archived" || f === "hidden"
    ? shelf(s) === f
    : !shelf(s) &&
      (f === "all" ||
        (f === "unread"
          ? !!s.unread
          : f === "working"
            ? ["working", "waiting"].includes(s.effective)
            : f === "idle"
              ? ["done", "idle"].includes(s.effective) && !s.finished
              : f === "done"
                ? ["done", "idle"].includes(s.effective) && !!s.finished
                : s.effective === f));
const isThread = (s: FeedThread, f: string) => f !== "pages" && f !== "tasks" && inFilter(s, f);
// An agent you've hidden keeps its threads off the feed.
const hiddenAgent = (a: FeedView["agents"][number] | undefined) => !!a && a.mine !== false && !!a.hidden;
// The thread a subthread is under (web/lib/subs.ts's parentOf): the topmost, or the one it went on from or that started
// it, or the one it's a guest in (not a thread of a person's own, whose guests are its agents).
const parentId = (s: { under?: string | null; started_from?: string | null; guest_of?: string | null; side_of?: string | null }): string | null => s.under || s.started_from || s.side_of || (s.guest_of && !isTalkId(s.guest_of) ? s.guest_of : null);
const busy = (e: string | undefined) => e === "working" || e === "waiting";
const latest = (xs: (string | null | undefined)[]): string | undefined => xs.reduce<string>((a, x) => (x && x > a ? x : a), "") || undefined;
// Subthreads under their parents, among `pool`: each one's topmost parent there on the same shelf (`root`), and how
// each parent with some stands for them (`as`): the newest start of them its place (but oldest first, its own), the
// latest change its activity, Needs you or Running when one of them is, unread when one is, with what's new there. The
// steps of a pipeline's run go with that on any shelf.
// `holds`: which ones have any under them.
function nestOf<T extends FeedThread>(pool: T[], holds: (s: T) => boolean = () => true) {
  const byId = new Map(pool.filter(holds).map((s) => [s.id, s]));
  const up = (s: T) => {
    const p = byId.get(parentId(s));
    return p && p !== s && (p.pipeline || shelf(p) === shelf(s)) ? p : null;
  };
  const root = new Map<string, T>();
  const kin = new Map<string, T[]>();
  for (const s of pool) {
    const seen = new Set([s.id]);
    let r: T = s;
    let p = up(r);
    for (; p && !seen.has(p.id); p = up(r)) {
      seen.add(p.id);
      r = p;
    }
    // Threads under each other (p came round again) are none under another.
    if (p || r === s) continue;
    root.set(s.id, r);
    kin.set(r.id, [...(kin.get(r.id) || []), s]);
  }
  const shown = new Map<string, T>();
  const as = (s: T): T => {
    const subs = kin.get(s.id);
    if (!subs) return s;
    if (shown.has(s.id)) return shown.get(s.id);
    const all = [s, ...subs];
    const effective = all.some((x) => x.effective === "needs") ? "needs" : busy(s.effective) ? s.effective : all.some((x) => busy(x.effective)) ? "working" : s.effective;
    const news = all.find((x) => x.unread);
    const x = { ...s, effective, unread: !!news, unread_reason: news?.unread_reason, notable_at: latest(all.map((x) => x.notable_at)), updated: latest(all.map((x) => x.updated)), moved: latest(all.map((x) => x.moved || x.started)) };
    shown.set(s.id, x);
    return x;
  };
  return { nested: (s: { id: string }) => root.has(s.id), as, has: (id: string | null) => byId.has(id) && (!!byId.get(id).pipeline || !shelf(byId.get(id))) };
}

// A person's archived threads in two, once for as long as they're the same: the ones under another or with one under them, or
// a pipeline's run (nestOf looks at those with the rest), and the ones on their own.
const ties = new WeakMap<FeedThread[], { tied: FeedThread[]; lone: FeedThread[] }>();
function tiesOf<T extends FeedThread>(kept: T[]): { tied: T[]; lone: T[] } {
  const had = ties.get(kept) as { tied: T[]; lone: T[] } | undefined;
  if (had) return had;
  const over = new Set(kept.map(parentId));
  const isTied = (s: T) => !!s.pipeline || !!parentId(s) || over.has(s.id);
  const out = { tied: kept.filter(isTied), lone: kept.filter((s) => !isTied(s)) };
  ties.set(kept, out);
  return out;
}

// The address's narrowing: `?filter=working&sort=activity&agent=a,b&workspace=w&page=p&group=g&q=words`. `feed=1`: it's your feed,
// so of others' threads only what reaches you (not in the view's `offFeed`: an agent you follow, what you're in), and no
// run of a routine that doesn't post there (in `offFeed` too, plugin/shared/routine-feed.ts); an agent's
// profile, a group's or a workspace's page and a search list every thread you see. `people=1`: People's feed, only
// others' things that reach your feed: contacts' from elsewhere (`theirs`), and others' threads on your page. `subs=1`:
// every subthread a card of its own too. `cards=board`: what the board draws alone, threads and starts, each thread as
// little as its card there shows (views.ts's boardCard).
export function feedParams(query: URLSearchParams | Record<string, string>): FeedParams {
  const get = (k: string): string => (isQuery(query) ? query.get(k) : query[k]) ?? "";
  const filter = FEED_FILTERS.includes(get("filter")) ? get("filter") : "all";
  const rawSort = get("sort");
  const sort: FeedSort = (FEED_SORTS as readonly string[]).includes(rawSort) ? (rawSort as FeedSort) : "started";
  const order = get("order") === "inbox" ? "inbox" : "";
  const scope = Object.fromEntries(SCOPE_KEYS.map((k) => [k, [...new Set(String(get(k)).split(",").filter(Boolean))].slice(0, 50)])) as Record<ScopeKey, string[]>;
  return { filter, sort, ...(order ? { order } : {}), scope, q: String(get("q")).slice(0, 200), feed: get("feed") === "1", ...(get("people") === "1" ? { people: true } : {}), ...(get("subs") === "1" ? { subs: true } : {}), ...(get("cards") === "board" ? { board: true } : {}) };
}
const isQuery = (q: URLSearchParams | Record<string, string>): q is URLSearchParams => typeof q.get === "function";
// The same, as a key: two pages asking for the same feed get the same answer.
export const feedKey = ({ filter, sort = "started", order = "", scope, q, feed = false, people = false, subs = false, board = false }: FeedParams): string => JSON.stringify([filter, order, SCOPE_KEYS.map((k) => [...scope[k]].sort()), q, ...(feed ? ["feed"] : []), ...(people ? ["people"] : []), ...(sort !== "started" ? [sort] : []), ...(subs ? ["subs"] : []), ...(board ? ["board"] : [])]);

// What a search looks through of a thread, as the page did: its title, label, repo, branch, text, prompt, results
// and latest messages. Every message is searched too (`messages`, main.ts's searchMessages).
const hays = new WeakMap<FeedThread, Hay>();
function hayOf(s: FeedThread): Hay {
  const src = [s.title, s.label, s.repo, s.branch, s.text, s.prompt, ...(s.updates || []).map((u) => u.text), ...(s.last_messages || []).map((m) => m.text)].map((x) => x ?? "").join(" ");
  let h = hays.get(s);
  if (h?.src !== src) hays.set(s, (h = haystack(src)));
  return h;
}
const pageHay = (p: FeedPage): Hay => haystack([p.title, p.about, p.last?.summary].filter(Boolean).join(" "));
const theirHay = (r: FeedTheir): Hay => haystack([r.title, r.text, r.last?.text, ...(r.convo || []).map((m) => m.text), ...(r.updates || []).map((u) => u.text)].filter(Boolean).join(" "));
const taskHay = (t: FeedTask): Hay => haystack([t.text, t.note, t.source?.key, t.source?.title].filter(Boolean).join(" "));
const fpostHay = (p: FeedFPost): Hay => haystack([p.title, p.text, p.poster?.name].filter(Boolean).join(" "));

// Quiet posts from one source, each within FOLD_MS of the next, as one card: the newest, with the rest `folded` in it.
export function foldPosts<X extends FeedFPost>(posts: X[]): X[] {
  const out: X[] = [];
  const open = new Map<string, X & { folded: NonNullable<FeedFPost["folded"]> }>();
  for (const p of [...posts].sort((a, b) => b.moved.localeCompare(a.moved))) {
    if (p.notify !== "quiet" || p.pinned || p.asks) {
      out.push(p);
      continue;
    }
    const head = open.get(p.fold);
    const last = head && (head.folded.at(-1)?.moved || head.moved);
    if (head && Date.parse(last) - Date.parse(p.moved) < FOLD_MS) {
      head.folded.push({ id: p.id, title: p.title, text: p.text, moved: p.moved, tone: (p as { tone?: string | null }).tone ?? null, link: (p as { link?: string | null }).link ?? null });
      continue;
    }
    const card = { ...p, folded: [] };
    open.set(p.fold, card);
    out.push(card);
  }
  for (const c of out) if (c.folded && !c.folded.length) delete c.folded;
  return out;
}

// Workspaces, each with its checkouts on every machine, and the ones each thread ran in (or below): as app.js's
// workspaces().
export interface Workspaces {
  // Which workspaces there are and where, for what's kept of the archived threads in them (side.ts).
  key: string;
  list: { id: string; checkouts: { machine: string; root: string }[] }[];
  of: (s: { id: string }) => string[];
  under: (x: { root?: string | null; machine?: string }) => string[];
}
// Once per view, which nothing changes once it's made: the sidebar, a feed's list and its cards each ask. And where its
// archived threads ran once for as long as neither they nor the workspaces change (`key`: those, and their checkouts).
const placed = new WeakMap<FeedView, Workspaces>();
const shelfPlaced = new WeakMap<FeedThread[], { key: string; of: Map<string, string[]> }>();
export function workspacesOf(v: FeedView): Workspaces {
  const had = placed.get(v);
  if (had) return had;
  const machineOf = (x: { machine?: string }) => x.machine || v.machine;
  const folders = v.folders || [];
  const list = (v.workspaces || []).map((w) => {
    const given = (machine: string, root: string) => (w.folders || []).some((f) => f.machine === machine && f.path === root);
    const checkouts = folders.filter((f) => (w.repo && f.remote === w.repo) || given(machineOf(f), f.root)).map((f) => ({ machine: machineOf(f), root: f.root }));
    for (const f of w.folders || []) if (!checkouts.some((c) => c.machine === f.machine && c.root === f.path)) checkouts.push({ machine: f.machine, root: f.path });
    return { id: w.id, checkouts };
  });
  // By machine and folder: thousands of threads ran in a few.
  const places = new Map<string | undefined, Map<string, string[]>>();
  const under = (x: { root?: string | null; machine?: string }): string[] => {
    if (!x.root) return [];
    const machine = machineOf(x);
    const roots = places.get(machine) || places.set(machine, new Map()).get(machine);
    const had = roots.get(x.root);
    if (had) return had;
    const ids = list.filter((w) => w.checkouts.some((c) => c.machine === machine && (x.root === c.root || x.root.startsWith(`${c.root}/`)))).map((w) => w.id);
    roots.set(x.root, ids);
    return ids;
  };
  const placesOf = (threads: FeedThread[]) => new Map(threads.flatMap((s): [string, string[]][] => (s.root ? [[s.id, under(s)]] : [])));
  const of = placesOf(v.shelf ? v.shelf.rest : v.sessions);
  let away: Map<string, string[]> | null = null;
  if (v.shelf) {
    const key = JSON.stringify([v.machine, list]);
    const had = shelfPlaced.get(v.shelf.kept);
    if (had?.key !== key) shelfPlaced.set(v.shelf.kept, { key, of: (away = placesOf(v.shelf.kept)) });
    else away = had.of;
  }
  // A thread of a person's own is in the workspace it names.
  for (const t of v.talks || []) if (t.workspace) of.set(t.id, [t.workspace]);
  const out = { list, key: v.shelf ? shelfPlaced.get(v.shelf.kept).key : "", of: (s: { id: string }) => of.get(s.id) || away?.get(s.id) || [], under };
  placed.set(v, out);
  return out;
}

// The order: pinned threads first, the latest pin on top; then according to `sort`:
// - started (default): threads by when they started (a cron job's, by its latest run that reported) and pages by when
//   they last changed (a routine's quiet refresh doesn't move one), newest first.
// - activity: threads by latest activity (`updated`) and pages by when they last changed, newest first.
// - needs: Needs you threads, then Running threads, then Idle/Done threads and pages; newest activity first in each.
// - oldest: threads and pages oldest first (by the same time as `started`).
const statusRank = (s: string | null | undefined, finished = false): string => (s === "needs" ? "1" : s === "working" || s === "waiting" ? "2" : finished ? "4" : "3");
function sortKey(it: Exclude<FeedItem, { kind: "launch" }>, sort: FeedSort = "started"): SortKey {
  if (it.kind === "thread" && it.x.pinned) {
    const t2 = sort === "activity" || sort === "needs" ? it.x.updated || it.x.started || "" : it.x.started || "";
    return ["0", "d", it.x.pinned_at || "", t2, "0", it.key];
  }
  // A post: on top while it's pinned; by when it last moved up, under Needs you while it asks something.
  if (it.kind === "result") return [sort === "needs" ? "3" : "1", sort === "oldest" ? "a" : "d", it.x.at, "", "4", it.key];
  if (it.kind === "fpost") {
    if (it.x.pinned) return ["0", "d", it.x.moved, "", "3", it.key];
    return sort === "activity" || sort === "needs" ? [sort === "needs" ? (it.x.asks ? "1" : "3") : "1", "d", it.x.moved, "", "3", it.key] : ["1", sort === "oldest" ? "a" : "d", it.x.moved, "", "3", it.key];
  }
  // A task is placed by when it last changed, in every order, as a page is.
  if (it.kind === "task") {
    const at = it.x.moved || it.x.at || "";
    return sort === "activity" || sort === "needs" ? [sort === "needs" ? "3" : "1", "d", at, "", "2", it.key] : ["1", sort === "oldest" ? "a" : "d", at, "", "2", it.key];
  }
  const kind = it.kind === "their" ? (it.x.type === "page" ? "1" : "0") : it.kind === "page" ? "1" : "0";
  if (sort === "activity" || sort === "needs") {
    const tier = sort === "needs" ? (it.kind === "thread" ? statusRank(it.x.effective, !!it.x.finished) : it.kind === "their" && it.x.type === "thread" ? statusRank(it.x.state, !!it.x.finished) : "3") : "1";
    const active = it.kind === "their" ? it.x.updated || it.x.started || "" : it.kind === "page" ? it.x.moved || it.x.updated || "" : it.x.updated || it.x.moved || it.x.started || "";
    const started = it.kind === "page" ? "" : it.x.started || "";
    return [tier, "d", active, started, kind, it.key];
  }
  const dir = sort === "oldest" ? "a" : "d";
  // Theirs: a thread by when it started; a page, task, group or note by when it last changed (it has no start).
  const at = it.kind === "their" ? (it.x.type === "thread" ? it.x.started || it.x.updated : it.x.updated) || "" : it.x.moved || (it.kind === "page" ? it.x.updated : it.x.started) || "";
  return ["1", dir, at, "", kind, it.key];
}
function inboxSortKey(it: Exclude<FeedItem, { kind: "launch" }>): SortKey {
  if (it.kind === "thread") {
    const tier = it.x.effective === "needs" ? "0" : "1";
    const t = it.x.notable_at || it.x.moved || it.x.started || "";
    return [tier, "d", t, it.x.started || "", "0", it.key];
  }
  return sortKey(it);
}
// Order within a tier: descending or ascending times per direction, then ascending kind and key.
function compare(a: SortKey, b: SortKey): number {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
  if (a[1] !== b[1]) return a[1] < b[1] ? -1 : 1;
  const asc = a[1] === "a";
  for (const i of [2, 3]) {
    if (a[i] === b[i]) continue;
    if (asc) {
      if (!a[i]) return 1;
      if (!b[i]) return -1;
      return a[i] < b[i] ? -1 : 1;
    }
    return a[i] > b[i] ? -1 : 1;
  }
  for (const i of [4, 5]) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
}
// Where a page of the feed ends: the last one's place, for the next page to start after.
export const cursorOf = (it: { sort?: SortKey | null }): string => Buffer.from(JSON.stringify(it.sort)).toString("base64url");
const isSortKey = (k: unknown): k is SortKey => Array.isArray(k) && k.length === 6 && (k[1] === "d" || k[1] === "a") && k.every((x) => typeof x === "string");
export function placeOf(cursor: string): SortKey | null {
  try {
    const k = JSON.parse(Buffer.from(String(cursor), "base64url").toString("utf8"));
    return isSortKey(k) ? k : null;
  } catch {
    return null;
  }
}
export const afterPlace = (it: { sort?: SortKey }, cursor: string): boolean => {
  const k = placeOf(cursor);
  return !k || compare(it.sort, k) > 0;
};
export const beforePlace = (it: { sort?: SortKey }, cursor: string): boolean => {
  const k = placeOf(cursor);
  return !k || compare(it.sort, k) <= 0;
};

// The search's words, and how many typos each may have: none when some thread has it as typed. `messages`: what
// searching every message found ({ exact: [words], posts: [{ post, exact, typo, hit }] }).
function searchOf(v: FeedView, q: string, messages: MessageHits | null) {
  const words: string[] = searchWords(q).slice(0, 10);
  if (!words.length) return null;
  const exact = new Set(messages?.exact || []);
  const posts = new Map((messages?.posts || []).map((p) => [p.post, { exact: new Set(p.exact), typo: new Set(p.typo), hit: p.hit }]));
  const all = [...v.sessions, ...(v.talks || [])].map(hayOf);
  const terms = words.map((w): Term => ({ w, typos: exact.has(w) || all.some((h) => h.f.includes(w)) ? 0 : typoBudget(w) }));
  const finds = (s: FeedThread) => {
    const r = posts.get(s.id);
    const hay = hayOf(s);
    return terms.every((t) => found(hay, t) || r?.exact.has(t.w) || (t.typos > 0 && r?.typo.has(t.w)));
  };
  const pageFinds = (p: FeedPage) => {
    const hay = pageHay(p);
    return terms.every((t) => found(hay, t));
  };
  return { words, terms, posts, finds, pageFinds };
}

// The feed for a view: every item it lists, in order ({ key, kind, x, sort }), and its counts. `messages`: what
// searching every message found for `q`, when there's a search.
export interface Feed<T = FeedThread, P = FeedPage, L = FeedLaunch, R extends FeedTheir = FeedTheir, K = FeedTask> {
  list: FeedItem<T, P, L, R, K>[];
  counts: { states: Record<string, number>; threads: number; pages: number; tasks: number; posts: number };
  // How many each agent, workspace and place (`feed`, `page:<id>`, `group:<id>`) would show.
  menus: { agent: Record<string, number>; workspace: Record<string, number>; ctx: Record<string, number> };
  search: ReturnType<typeof searchOf>;
}
// `theirs`: contacts' things from other agentbooks that reach you, for your feed (never in the view, which agents read).
// `people`: those, and others' threads on your page that reach your feed (People's feed): nothing of yours, and nothing
// narrows them but status and search.
type With<R> = { results?: { found: FlowCard[]; total: number }; messages?: MessageHits | null; theirs?: R[] };
export function feedOf<V extends FeedView, R extends FeedTheir = FeedTheir>(v: V, params: FeedParams, more: With<R> = {}): Feed<ThreadIn<V>, PageIn<V>, LaunchIn<V>, R, TaskIn<V>> {
  const f = feedMade(v, params, more, v.shelf);
  const said = (x: typeof f) => ({ list: x.list.map((it) => [it.key, it.sort]), counts: x.counts, menus: x.menus });
  if (CHECK_ROWS && v.shelf) checkKept("a feed without its archived threads", said(f), said(feedMade(v, params, more)));
  return f;
}
function feedMade<V extends FeedView, R extends FeedTheir>(v: V, { filter = "all", sort = "started", order = "", scope, q = "", feed = false, people = false, subs = false, board = false }: FeedParams, { messages = null, theirs = [], results = { found: [], total: 0 } }: With<R>, shelf?: V["shelf"]): Feed<ThreadIn<V>, PageIn<V>, LaunchIn<V>, R, TaskIn<V>> {
  const agents = new Map(v.agents.map((a) => [a.id, a]));
  const ws = workspacesOf(v);
  const search = q ? searchOf(v, q, messages) : null;
  // A thread of a person's own is each of its agents'.
  const of: Record<ScopeKey, (s: FeedThread) => string[]> = { agent: (s) => (s.talk ? s.agents : [s.agent]), workspace: ws.of, page: (s) => [s.page], group: (s) => [s.group] };
  const launchOf: Record<ScopeKey, (l: FeedLaunch) => string[]> = { agent: (l) => [l.agent], workspace: ws.under, page: (l) => [l.page], group: (l) => [l.group] };
  const inScope = <X>(by: Record<ScopeKey, (x: X) => string[]>, x: X, except: (k: ScopeKey) => boolean = () => false) => SCOPE_KEYS.every((k) => except(k) || !scope[k].length || by[k](x).some((id) => scope[k].includes(id)));
  // Not your hidden agents' threads, unless it's narrowed to one of them (its profile).
  // On your feed, of others' threads only what reaches you, and no run of a routine that doesn't post (neither in
  // `offFeed`), unless you search.
  // On People's, someone else's on your page that reaches your feed, and nothing of yours (a talk is yours when it says
  // so; a thread of an agent's unless it says it isn't).
  const others = (s: FeedThread) => (s.talk ? !s.mine : s.mine === false);
  const reaches = (s: FeedThread) => (people ? others(s) && !v.offFeed?.has(s.id) : !feed || !!search || !v.offFeed?.has(s.id));
  const isListed = (s: FeedThread) => reaches(s) && (!search || search.finds(s)) && (!hiddenAgent(agents.get(s.agent)) || scope.agent.includes(s.agent));
  // On any filter but theirs, archived threads only count. One that's under no other and has none under it says nothing of
  // the rest either, so those are counted (`lone`) and not gone through with them.
  const apart = !search && filter !== "archived" && shelf ? { rest: shelf.rest, ...tiesOf(shelf.kept) } : null;
  const pool: ThreadIn<V>[] = apart ? [...apart.rest, ...apart.tied] : v.sessions;
  const items: ThreadIn<V>[] = [...pool, ...(v.talks || [])].filter(isListed);
  const lone = apart ? apart.lone.filter((s) => isListed(s) && inScope(of, s)).length : 0;
  const pageMatches = (p: FeedPage) => !search || search.pageFinds(p);
  // The pages it can show: none when narrowed to an agent, a workspace or a group (a page isn't in one).
  const feedPages: PageIn<V>[] = people || scope.agent.length || scope.workspace.length || scope.group.length ? [] : (v.pages || []).filter((p) => (scope.page.length ? scope.page.includes(p.id) : p.followed) && pageMatches(p));
  // An archived page, and one whose latest update you archived (`feed_archived`, until it changes), are under Archived.
  const away = (p: FeedPage) => !!p.archived || !!p.feed_archived;
  const shownPages = ["all", "pages"].includes(filter) ? feedPages.filter((p) => !away(p)) : filter === "archived" ? feedPages.filter(away) : [];
  // Tasks: on your feed alone, not a thread's own to-dos, nor in the Inbox's order; narrowed by their own agent (and
  // the agents they were sent to), workspace, pages and group. One whose card you archived is under Archived; one that the
  // thread which booked it starts by itself is under Tasks alone.
  const taskOf: Record<ScopeKey, (t: FeedTask) => string[]> = { agent: (t) => [...new Set([t.agent, ...(t.sent || []).map((e) => e.agent)].filter(Boolean))], workspace: (t) => [t.workspace], page: (t) => [...(t.pages || []).map((e) => e.page), ...(t.page ? [t.page] : [])], group: (t) => [t.group] };
  const taskPool: TaskIn<V>[] = feed && order !== "inbox" ? (v.tasks || []).filter((t) => t.scope !== "thread" && (!search || search.terms.every((w) => found(taskHay(t), w)))) : [];
  const taskShows = (t: FeedTask) => (t.feed_archived ? filter === "archived" : filter === "tasks" || (filter === "all" && !t.in_hand));
  const feedTasks = taskPool.filter((t) => inScope(taskOf, t));
  const shownTasks = feedTasks.filter(taskShows);
  // Posts: on your feed, and on a group's page (narrowed to it); by their poster's agent, and their group. Not where
  // a workspace or a page narrows it, nor People's, nor the Inbox's order. On your feed, not a quiet run's, unless you
  // search.
  const postOf: Record<ScopeKey, (p: FeedFPost) => string[]> = { agent: (p) => [p.poster?.agent], workspace: () => [], page: () => [], group: (p) => [p.group] };
  const postPool: FeedFPost[] = !people && order !== "inbox" && (feed || scope.group.length) && !scope.workspace.length && !scope.page.length ? (v.fposts || []).filter((p) => (feed ? !!search || !p.quiet : scope.group.includes(p.group)) && inScope(postOf, p) && (!search || search.terms.every((w) => found(fpostHay(p), w)))) : [];
  const postShows = (p: FeedFPost) => (p.feed_archived ? filter === "archived" : ["all", "posts"].includes(filter) || (filter === "needs" && !!p.asks));
  const shownPosts = foldPosts(postPool.filter(postShows));

  // A contact's from elsewhere: on your feed while nothing narrows it, a thread by how it's going, as yours are.
  const narrowed = SCOPE_KEYS.some((k) => scope[k].length);
  // Your Feed has their threads and pages; People has every kind, each under its own filter too.
  const theirIn = (r: FeedTheir, f: string) =>
    f === "all" || (r.type === "page" ? f === "pages" : r.type === "thread" ? f === "threads" || (f !== "pages" && !KINDS.includes(f) && inFilter({ id: r.id, effective: r.state || "done", finished: !!r.finished }, f)) : f === `${r.type}s`);
  // The inbox only handles local thread records. A read-only contact card has no triage actions.
  const theirsShown = (people || (feed && !narrowed)) && order !== "inbox" ? theirs.filter((r) => (people || r.type === "thread" || r.type === "page") && (!search || search.terms.every((t) => found(theirHay(r), t)))) : [];
  const theirList = theirsShown.filter((r) => theirIn(r, filter));

  // "threads" (People's): every thread; tasks (yours on the Feed, theirs on People), pages, groups and notes have none.
  // Subthreads go under their parents' cards, which go as they do; not while you search. In the Inbox's order only the
  // steps of a pipeline's run do, and what one asks is on the run's card.
  const inbox = order === "inbox";
  const nest = !search && !subs ? nestOf(items.filter((s) => inScope(of, s)), inbox ? (s) => !!s.pipeline : undefined) : null;
  const cards = items.filter((s) => !nest?.nested(s) && inScope(of, s)).map((s) => ({ s, as: nest ? nest.as(s) : s }));
  const threadsIn = (f: string) => (f === "pages" || KINDS.includes(f) ? [] : cards.filter((c) => isThread(c.as, f === "threads" ? "all" : f)).map((c) => c.s));
  const threads = threadsIn(filter);
  // A subthread still starting is on its parent's card too. One that couldn't start never has a card, wherever its parent
  // is: its thread says why, or the agent that asked for it heard (ab_threads), and its person never made that one.
  const launches: LaunchIn<V>[] = !people && ["all", "working"].includes(filter) ? (v.launches || []).filter((l) => !(feed && v.offFeed?.has(l.id)) && !l.post && !l.archived && inScope(launchOf, l) && !(l.error && parentId(l)) && !nest?.has(parentId(l))) : [];
  type Item = FeedItem<ThreadIn<V>, PageIn<V>, LaunchIn<V>, R, TaskIn<V>>;
  const listed: Exclude<Item, { kind: "launch" }>[] = [...threads.map((s) => ({ key: `thread:${s.id}`, kind: "thread" as const, x: inbox && nest ? nest.as(s) : s })), ...shownPages.map((p) => ({ key: `page:${p.id}`, kind: "page" as const, x: p })), ...shownTasks.map((t) => ({ key: `task:${t.id}`, kind: "task" as const, x: t })), ...shownPosts.map((p) => ({ key: `fpost:${p.id}`, kind: "fpost" as const, x: p })), ...theirList.map((r) => ({ key: `their:${r.id}`, kind: "their" as const, x: r }))];
  const resultCount = filter === "all" || filter === "posts" ? results.total : 0;
  if (resultCount) for (const x of results.found) listed.push({ key: "result:" + x.id, kind: "result", x });
  for (const it of listed) it.sort = inbox ? inboxSortKey(it as Exclude<FeedItem, { kind: "launch" }>) : sortKey((it.kind === "thread" && nest && sort !== "oldest" ? { ...it, x: nest.as(it.x) } : it) as Exclude<FeedItem, { kind: "launch" }>, sort);
  listed.sort((a, b) => compare(a.sort, b.sort));
  const list: Item[] = [...launches.map((l): Item => ({ key: `launch:${l.id}`, kind: "launch", x: l, sort: null })), ...(board ? listed.filter((it) => it.kind === "thread") : listed)];

  // The status menu: how many each would show as the other menus narrow it. Pages, once some page could show;
  // Hidden, once something is.
  const postN = (f: string) => (f === "all" || f === "posts" ? results.total : 0) + (f === "all" || f === "posts" || f === "needs" ? foldPosts(postPool.filter((p) => !p.feed_archived && (f !== "needs" || !!p.asks))).length : 0);
  const stateN = (f: string) => (f === "pages" ? feedPages.filter((p) => !away(p)).length : f === "tasks" ? feedTasks.filter((t) => !t.feed_archived).length : f === "posts" ? postN(f) : threadsIn(f).length + (f === "archived" ? lone : 0) + postN(f)) + theirsShown.filter((r) => theirIn(r, f)).length;
  // People's: its threads by how they go, then each kind.
  const states = people ? ["all", "working", "needs", "idle", "done", "threads", "pages", ...KINDS] : ["all", "unread", "working", "needs", "idle", "done"];
  if (!people && (feedPages.some((p) => !away(p)) || theirsShown.some((r) => r.type === "page") || filter === "pages")) states.push("pages");
  if (!people && (feedTasks.some((t) => !t.feed_archived) || filter === "tasks")) states.push("tasks");
  if (!people && (results.total || postPool.some((p) => !p.feed_archived) || filter === "posts")) states.push("posts");
  // Nothing of theirs is hidden or archived: People's feed has neither.
  if (!people && (filter === "hidden" || pool.some((s) => s.hidden && !s.archived))) states.push("hidden");
  if (!people) states.push("archived");
  const counts = { states: Object.fromEntries(states.map((f) => [f, stateN(f)])), threads: threads.length + theirList.filter((r) => r.type === "thread").length, pages: shownPages.length + theirList.filter((r) => r.type === "page").length, tasks: shownTasks.length, posts: shownPosts.length + resultCount };

  // The agent and workspace menus: how many each would show, in the status picked, as the other menus narrow it.
  const menus: Feed["menus"] = { agent: {}, workspace: {}, ctx: { feed: 0 } };
  const bump = (m: Record<string, number>, id: string | null | undefined) => id != null && (m[id] = (m[id] || 0) + 1);
  if (filter !== "pages") {
    for (const s of items) {
      if (isThread(s, filter)) {
        if (inScope(of, s, (k) => k === "agent")) for (const a of of.agent(s)) bump(menus.agent, a);
        if (inScope(of, s, (k) => k === "workspace")) for (const id of ws.of(s)) bump(menus.workspace, id);
      }
      // Where you are, one at a time: your feed, a page or a group, as agent and workspace narrow it; its cards (a
      // subthread is on its parent's).
      if (!nest?.nested(s) && isThread(nest ? nest.as(s) : s, filter) && inScope(of, s, (k) => k === "page" || k === "group")) {
        menus.ctx.feed++;
        if (s.page) bump(menus.ctx, `page:${s.page}`);
        if (s.group) bump(menus.ctx, `group:${s.group}`);
      }
    }
  }
  menus.ctx.feed += theirList.filter((r) => r.type === "thread").length;
  // So do the tasks it shows, by their own agents, workspace, pages and group.
  for (const t of taskPool) {
    if (!taskShows(t)) continue;
    if (inScope(taskOf, t, (k) => k === "agent")) for (const a of taskOf.agent(t)) bump(menus.agent, a);
    if (inScope(taskOf, t, (k) => k === "workspace")) bump(menus.workspace, t.workspace);
    if (inScope(taskOf, t, (k) => k === "page" || k === "group")) {
      menus.ctx.feed++;
      for (const p of taskOf.page(t)) bump(menus.ctx, `page:${p}`);
      bump(menus.ctx, t.group && `group:${t.group}`);
    }
  }
  menus.ctx.feed += resultCount;
  // So do posts, by their poster's agent and their group.
  for (const p of foldPosts(postPool.filter(postShows))) {
    if (inScope(postOf, p, (k) => k === "agent")) bump(menus.agent, p.poster?.agent);
    if (inScope(postOf, p, (k) => k === "group")) {
      menus.ctx.feed++;
      bump(menus.ctx, p.group && `group:${p.group}`);
    }
  }
  // On the feed, a page's own card counts too.
  if (!people && !scope.agent.length && !scope.workspace.length) for (const p of v.pages || []) if (pageMatches(p) && (away(p) ? filter === "archived" : ["all", "pages"].includes(filter))) bump(menus.ctx, `page:${p.id}`);
  return { list, counts, menus, search };
}

// One page of a feed: `n` items after `after` (a cursor; from the top without one), threads still starting always
// on top of the first. `next`: where the one after it starts, or null at the end.
export function pageOf<T, P, L, R extends FeedTheir, K = FeedTask>(feed: Pick<Feed<T, P, L, R, K>, "list">, { after = null, n = 20 }: { after?: string | null; n?: number } = {}): { shown: FeedItem<T, P, L, R, K>[]; next: string | null } {
  const rest = feed.list.filter((it) => it.kind !== "launch" && (!after || afterPlace(it, after)));
  const shown = [...(after ? [] : feed.list.filter((it) => it.kind === "launch")), ...rest.slice(0, n)];
  const last = rest[Math.min(n, rest.length) - 1];
  return { shown, next: rest.length > n && last ? cursorOf(last) : null };
}
