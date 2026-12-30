// Threads you're archiving, archived on this page from the click. The server says so later (its agent is stopped first,
// and a busy server's updates wait for each other), and until then what it sends of one can be from before it heard. So
// each is marked as it comes in (asLeft: archived, and `leaving`), which takes it off every list, until the server says
// it's archived (heardRows), or that it couldn't be (comeBack), which puts it back where it was.
import { reloadFeed } from "./feed.ts";
import { rowsAgain } from "./side.ts";
import { allRows, getApp, setApp } from "./store.ts";
import { reloadThread } from "./thread.ts";
import type { AppState } from "./store.ts";
import type { FeedList, Thread } from "./types.ts";

type Leaving = Thread & { leaving?: boolean };
// By thread: the one you archived, which its subthreads go with, and when.
const left = new Map<string, { top: string; at: string }>();
// Once the server has taken it, its next update says so. One archived and brought back within an update never says it was
// archived: after this long, the lists are asked for again as they are.
const HEARD_MS = 30e3;

export function asLeft<T>(r: T): T {
  const t = r as Leaving | null | undefined;
  const l = t && !t.archived ? left.get(t.id) : undefined;
  return l ? { ...r, archived: true, archived_at: l.at, leaving: true } : r;
}
const back = <T>(r: T): T => ((r as Leaving).leaving ? { ...r, archived: false, archived_at: null, leaving: false } : r);

// Every copy of these threads the page has, through `as`: their rows from what the server last said of them.
function again(ids: Set<string>, as: <T>(r: T) => T) {
  const each = <T extends object>(records: T): T => {
    const next = { ...records } as Record<string, unknown>;
    for (const id of ids) for (const k of [id, `thread:${id}`]) if (next[k]) next[k] = as(next[k]);
    return next as T;
  };
  setApp((s) => {
    const out: Partial<AppState> = { more: each(s.more) };
    if (s.feed) out.feed = { ...s.feed, records: each(s.feed.records) };
    if (s.open?.detail && ids.has(s.open.id)) out.open = { ...s.open, detail: as(s.open.detail) };
    if (s.behind && ids.has(s.behind.id)) out.behind = as(s.behind);
    return out;
  });
  rowsAgain();
}

// You archived it: it's off the page, and its subthreads with it.
export function leave(id: string) {
  const at = new Date().toISOString();
  const subs = allRows().filter((r) => !r.archived && r.mine !== false && (r.under || r.started_from || r.guest_of) === id);
  const ids = new Set([id, ...subs.map((r) => r.id)]);
  for (const x of ids) left.set(x, { top: id, at });
  again(ids, asLeft);
}
const wentWith = (id: string) => new Set([...left].filter(([, l]) => l.top === id).map(([x]) => x));
// It couldn't be archived, or you brought it back: where it was, with its subthreads.
export function comeBack(id: string) {
  const ids = wentWith(id).add(id);
  for (const x of ids) left.delete(x);
  again(ids, back);
}
// The server took it: its next update says so.
export function leftSoon(id: string) {
  const mine = left.get(id);
  if (!mine) return;
  setTimeout(() => {
    if (left.get(id) !== mine) return;
    for (const x of wentWith(id)) left.delete(x);
    rowsAgain();
    reloadFeed();
    if (getApp().open?.id === id) reloadThread();
  }, HEARD_MS);
}
// The rows the server sent: one that's archived there, or isn't among them, has nothing left to wait for.
export function heardRows(rows: Record<string, unknown>) {
  for (const id of left.keys()) {
    const r = rows[`thread:${id}`] as Thread | undefined;
    if (!r || r.archived) left.delete(id);
  }
}

// A list without the threads that are leaving, the same one each time it's asked for.
const lists = new WeakMap<FeedList, FeedList>();
export function withoutLeft(F: FeedList): FeedList {
  let out = lists.get(F);
  if (!out) {
    const list = F.list.filter((k) => !(F.records[k] as Leaving | undefined)?.leaving);
    lists.set(F, (out = list.length === F.list.length ? F : { ...F, list }));
  }
  return out;
}
