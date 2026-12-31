// The chrome: everything but the threads a screen lists (agents, pages, notes, groups,
// machines, workspaces, tasks, routines, connectors, questions, threads starting, folders), one copy of each by
// `type:id`, from q/side and then what the page's stream says changed (`side`). Each kind is a list in the server's
// order, made again when one of it changes. Its thread rows go to the store's `rows`.
import { loader, query } from "./api.ts";
import { asLeft, heardRows } from "./leaving.ts";
import { restartLive } from "./live.ts";
import { getApp, knownRow, onUnknownRow, setApp } from "./store.ts";
import type { FolderFull, FolderRow, GroupRow, PageData, PageRow, SideRecord, TaskRow, Thread, Widget } from "./types.ts";

const SIDE_KINDS = { agent: "agents", page: "pages", note: "notes", group: "groups", machine: "machines", workspace: "workspaces", task: "tasks", routine: "routines", connector: "connectors", question: "questions", launch: "launches", folder: "folders" };
// What q/side sent, and the stream since: records by `type:id`, each kind's keys in order, what isn't a record, and
// what the stream said while it was being read (`held`).
const side: { v: number; records: Record<string, SideRecord>; order: Record<string, string[]>; data: Partial<PageData>; loading: boolean; ready: boolean; held: SideDelta[] } = { v: 0, records: {}, order: {}, data: {}, loading: false, ready: false, held: [] };
// What the stream says changed in the chrome.
export interface SideDelta {
  v: number;
  put?: Record<string, SideRecord>;
  del?: string[];
  order?: Record<string, string[]>;
  data?: Partial<PageData>;
  // The rows of the threads in `del` that were only archived, by id.
  left?: Record<string, Thread>;
}

// The rows of archived threads the chrome doesn't hold, by id. It has the ones an open thread names (server/side.ts); one
// that a page, a task, a routine or a branch names is asked for once something on screen looks it up (store.ts's threadRow),
// all that a moment's drawing looked up together, and joins the store's `rows`. `asked`: each asked for since the chrome was
// last read, so one that isn't there, or isn't yours to see, is asked for once.
const away = new Map<string, Thread>();
const asked = new Set<string>();
const wanted = new Set<string>();
const ROWS_AT_ONCE = 100; // q/rows takes no more
let asking: ReturnType<typeof setTimeout> | undefined;
export function askRows(ids: Iterable<string>) {
  // (Until the chrome is here, every thread is one the page doesn't have; what looks them up does again then.)
  if (!side.ready || side.loading) return;
  for (const id of ids) if (!asked.has(id) && !knownRow(id)) asked.add(id), wanted.add(id);
  if (wanted.size) asking ??= setTimeout(readRows, 10);
}
onUnknownRow((id) => askRows([id]));
async function readRows() {
  asking = undefined;
  const ids = [...wanted];
  wanted.clear();
  const me = getApp().me?.id;
  const parts = Array.from({ length: Math.ceil(ids.length / ROWS_AT_ONCE) }, (_, i) => ids.slice(i * ROWS_AT_ONCE, (i + 1) * ROWS_AT_ONCE));
  const got = await Promise.all(parts.map(async (some) => ({ some, q: await query("/api/q/rows", { ids: some.join(",") }).catch(() => null) })));
  if (me !== getApp().me?.id) return;
  for (const { some, q } of got) {
    // Not answered (the server's restarting): again in a while.
    if (!q) some.forEach((id) => wanted.add(id));
    else {
      some.forEach((id) => away.delete(id));
      for (const r of q.rows) away.set(r.id, r);
    }
  }
  if (wanted.size) asking ??= setTimeout(readRows, 5000);
  if (got.some((x) => x.q)) build(["thread"]);
}

// Pages' widgets in full, as their own screen last asked for them (fullPage), by page, with the version they're of.
// The chrome sends a page's widgets without what they show but for its thumbnail (`lean`: server/side.ts's leanPage);
// a page filled in from an older version than the chrome's is "stale" until its screen asks again, which it does as
// its version changes (PageView).
const full = new Map<string, { version: number; widgets: Widget[] }>();
const filled = (p: PageRow): PageRow => {
  const f = p.lean && full.get(p.id);
  return f ? { ...p, widgets: f.widgets, lean: f.version >= p.version ? false : "stale" } : p;
};
// A page as its screen got it, whole: its widgets fill its record in.
export function fullPage(p: { id: string; version: number; widgets?: Widget[] } | null | undefined) {
  if (!p?.widgets) return;
  full.set(p.id, { version: p.version, widgets: p.widgets });
  if (side.records[`page:${p.id}`]) build(["page"]);
}

// Folders' branches with work on them, all of them. The chrome has the ones something in it names, and says of each folder
// that has more (`full_v`, which changes as they do: server/side.ts); while a screen that lists them all shows (`wanted`:
// how many do, by folder, "*" for every one), they're asked for, and again as they change. Off such a screen, a folder's are
// used for as long as they're what its machine has. `at`: what each was last asked for as, so an answer that's of another
// moment isn't asked for again and again.
const branches = { full: new Map<string, FolderFull>(), wanted: new Map<string, number>(), at: new Map<string, string>(), busy: false };
let looking: ReturnType<typeof setTimeout> | undefined;
const FOLDERS_AT_ONCE = 20; // for more, every one: their names wouldn't fit in the address
const folderId = (f: FolderRow) => `${f.machine}|${f.root}`;
const isWanted = (id: string) => branches.wanted.has("*") || branches.wanted.has(id);
const foldersToAsk = () => {
  const has = (side.order.folder || []).map((k) => side.records[k] as FolderRow).filter((f) => f?.full_v);
  return { has, ask: has.filter((f) => isWanted(folderId(f)) && branches.full.get(folderId(f))?.full_v !== f.full_v && branches.at.get(folderId(f)) !== f.full_v) };
};
export function wantFolders(id: string): () => void {
  branches.wanted.set(id, (branches.wanted.get(id) || 0) + 1);
  askFolders();
  return () => {
    const n = (branches.wanted.get(id) || 1) - 1;
    if (n) branches.wanted.set(id, n);
    else branches.wanted.delete(id);
  };
}
function askFolders(wait = 10) {
  if (looking || branches.busy || !side.ready || !branches.wanted.size || !foldersToAsk().ask.length) return;
  looking = setTimeout(readFolders, wait);
}
async function readFolders() {
  looking = undefined;
  const { has, ask } = foldersToAsk();
  // The screen that wanted them is gone: what they were when it showed isn't what they are.
  if (!ask.length) return build(["folder"]);
  const me = getApp().me?.id;
  for (const f of ask) branches.at.set(folderId(f), f.full_v);
  branches.busy = true;
  const q = await query("/api/q/folders", ask.length === has.length || ask.length > FOLDERS_AT_ONCE ? {} : { of: ask.map(folderId).join("\n") }).catch(() => null);
  branches.busy = false;
  if (me !== getApp().me?.id) return;
  if (!q) {
    for (const f of ask) branches.at.delete(folderId(f));
    return askFolders(5000);
  }
  for (const f of q.folders) branches.full.set(f.id, f);
  for (const r of q.rows) if (!side.records[`thread:${r.id}`]) away.set(r.id, r);
  build(["folder", ...(q.rows.length ? ["thread"] : [])]);
  askFolders(1000);
}
// A folder with all its branches, where the page has them. While others are asked for, the ones it had, with what the chrome
// says of those it names.
function wholeFolder(f: FolderRow): FolderRow {
  const all = f.full_v && branches.full.get(folderId(f));
  if (!all || (all.full_v !== f.full_v && !isWanted(folderId(f)))) return f;
  const now = all.full_v === f.full_v ? [] : f.wip || [];
  return { ...f, ...("wip" in all ? { wip: all.wip && [...now, ...all.wip.filter((w) => !now.some((x) => x.branch === w.branch))] } : {}), gone: all.gone, whole: true };
}
// Whether the chrome has a thread's row, and so says what became of its branch.
export const inChrome = (id: string) => !!side.records[`thread:${id}`];

// Another session may have changed account settings or composer presets.
function hearSettings() {
  const { prefs, presets } = side.data;
  if ((prefs || presets) && getApp().me) setApp((s) => ({
    auth: { ...s.auth, prefs: prefs ?? s.auth.prefs, presets: presets ?? s.auth.presets },
  }));
}
function build(kinds: string[]) {
  const d = { ...(getApp().data || {}), ...side.data } as PageData;
  let rows: Record<string, Thread> | null = null;
  for (const kind of kinds) {
    const recs = (side.order[kind] || []).map((k) => side.records[k]).filter(Boolean);
    const list = kind === "page" ? (recs as PageRow[]).map(filled) : kind === "folder" ? (recs as FolderRow[]).map(wholeFolder) : recs;
    if (SIDE_KINDS[kind]) d[SIDE_KINDS[kind]] = list;
    // The to-dos threads keep for you (`scope`, ab_todo) are theirs, on them: not on Tasks.
    if (kind === "task") Object.assign(d, { tasks: list.filter((t: TaskRow) => !t.scope), todos: list.filter((t: TaskRow) => t.scope) });
    if (kind === "thread") rows = { ...Object.fromEntries(away), ...Object.fromEntries((list as Thread[]).map((r) => [r.id, asLeft(r)])) };
  }
  setApp((s) => ({ data: d, ui: s.ui ?? d.ui ?? null, ...(rows ? { rows } : {}) }));
  if (kinds.includes("folder")) askFolders();
}

// The threads' rows again, as one leaves or comes back (leaving.ts).
export const rowsAgain = () => build(["thread"]);

// The chrome is asked for once per hello, and from then on only heard about. An ask that isn't answered (the server
// stalled or restarting, the network dropped it as the Mac woke) would leave the page with the chrome as it was, the
// threads that started since missing from ⌘K and the sidebar, until its stream next starts over, which a stream that
// only reconnects never does. So it's asked again, a little later each time (from 1 s to 30 s), until it's answered;
// an answer that says the server doesn't know this page's stream (lost, while the page's connection didn't say so)
// opens the stream again, whose hello asks again.
const SIDE_MS = 30e3; // longer than this, and it's taken as unanswered
let tries = 0;
let retry: ReturnType<typeof setTimeout> | undefined;
function again(liveId: string | null, then: () => unknown) {
  // (Not once signed out, or once another hello has asked: that one goes on by itself.)
  if (!liveId || !getApp().me || getApp().liveId !== liveId) return;
  retry = setTimeout(then, Math.min(SIDE_MS, 1000 * 2 ** tries++));
}

export const loadSide = loader(async () => {
  clearTimeout(retry);
  side.loading = true;
  side.held.length = 0;
  const { liveId, me } = getApp();
  const q = await query("/api/q/side", { ...(liveId ? { live: liveId } : {}) }, { signal: AbortSignal.timeout(SIDE_MS) })
    .catch(() => null)
    .finally(() => (side.loading = false));
  if (me?.id !== getApp().me?.id) return;
  if (!q) return again(liveId, loadSide);
  if (liveId && !q.watching) again(liveId, restartLive);
  else tries = 0;
  Object.assign(side, { v: q.watching || 0, records: q.records, order: q.order, data: q.data, ready: true });
  hearSettings();
  for (const id of [...away.keys()]) if (side.records[`thread:${id}`]) away.delete(id);
  asked.clear();
  branches.at.clear();
  heardRows(side.records);
  build([...Object.keys(SIDE_KINDS), "thread"]);
  // Those asked for before, as they are now: the stream says nothing of them.
  if (away.size) {
    for (const id of away.keys()) asked.add(id), wanted.add(id);
    asking ??= setTimeout(readRows, 10);
  }
  for (const d of side.held.splice(0)) heardSide(d);
});

// What changed in the chrome, applied to it. A thread whose row goes because it's archived is still what names it on screen
// (`left`); one that's no longer yours to see goes, from the other screens' rows too.
export function heardSide(d: SideDelta) {
  if (side.loading) return void side.held.push(d);
  if (d.v !== side.v) return;
  const kinds = new Set(Object.keys(d.order || {}));
  for (const [k, r] of Object.entries(d.put || {})) {
    side.records[k] = r;
    kinds.add(k.split(":")[0]);
    if (k.startsWith("thread:")) away.delete(k.slice(7));
  }
  const gone: string[] = [];
  for (const k of d.del || []) {
    delete side.records[k];
    kinds.add(k.split(":")[0]);
    if (k.startsWith("thread:")) gone.push(k.slice(7));
  }
  for (const id of gone) d.left?.[id] ? away.set(id, d.left[id]) : away.delete(id);
  if (gone.length) setApp((s) => ({ more: Object.fromEntries(Object.entries(s.more).filter(([id]) => !gone.includes(id))) }));
  if (kinds.has("thread")) heardRows(side.records);
  Object.assign(side.order, d.order || {});
  if (d.data) {
    side.data = d.data;
    hearSettings();
  }
  build([...kinds]);
}

// A group or a page you just made, as the server answered: in the chrome now, so its screen opens on it. The stream
// tells of it too, a little later.
export function heardMade(kind: "group" | "page", r: GroupRow | PageRow | undefined) {
  if (!r || side.records[`${kind}:${r.id}`]) return;
  const k = `${kind}:${r.id}`;
  side.records[k] = r;
  side.order[kind] = [k, ...(side.order[kind] || []).filter((x) => x !== k)];
  build([kind]);
}

// Forget the chrome (signed out).
export function clearSide() {
  clearTimeout(retry);
  tries = 0;
  Object.assign(side, { v: 0, records: {}, order: {}, data: {}, loading: false, ready: false, held: [] });
  clearTimeout(asking);
  asking = undefined;
  clearTimeout(looking);
  looking = undefined;
  for (const x of [away, asked, wanted, branches.full, branches.at]) x.clear();
  full.clear();
}
