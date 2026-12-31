// A list of threads as the server makes it (q/feed): the Feed, and an agent's, a workspace's
// or a group's threads, narrowed as their filter bar says (`ask`, q/feed's query). 20 cards at a time: the keys it
// shows in order and their records; what its threads are doing; where it goes on (`next`); the bar's counts; and what
// came in above that it doesn't show yet (`fresh`, "N new" at the top). The page's stream says what changes in it:
// cards change in place (and move up in Latest activity), what leaves goes, a start's thread takes its place, and
// new cards wait until you ask for them or are at the top.
import { feedQuery } from "../../plugin/shared/api.ts";
import { useEffect } from "react";
import { dropWatch, query } from "./api.ts";
import { asLeft, withoutLeft } from "./leaving.ts";
import { getApp, setApp, takeRows, useApp } from "./store.ts";
import type { FeedList, FeedQ, LiveLine } from "./types.ts";

export const FEED_N = 20;
// What a list showed, kept for the way back to it, by its ask: shown while it's asked for again.
const back = new Map<string, FeedList>();
let asking: { more: boolean; ctl: AbortController; held: FeedDelta[] } | null = null;
// What the stream says changed in the list.
export interface FeedDelta {
  v: number;
  swap?: Record<string, string>;
  gone?: string[];
  top?: string[];
  move?: [key: string, index: number][];
  records?: FeedList["records"];
  live?: Record<string, LiveLine | null>;
  new?: string[];
  counts?: FeedList["counts"];
  menus?: FeedList["menus"];
}
// What the server's search found in messages the cards don't show, for the bit of each card that says why it's there.
export interface Found {
  q: string;
  exact: Set<string>;
  posts: Map<string, { exact: Set<string>; typo: Set<string>; hit: FeedQ["found"]["posts"][string]["hit"] }>;
}
let found: Found | null = null;
// Records as they come in, a thread you're archiving as archived (leaving.ts).
const taken = (records: FeedList["records"]) => Object.fromEntries(Object.entries(records).map(([k, r]) => [k, k.startsWith("thread:") ? asLeft(r) : r])) as FeedList["records"];
export const serverFound = (q: string) => (found && found.q === q ? found : null);

// The board's ask, of the same feed: only what has a card there, threads and starts, each thread with only what that card
// shows (server/api/views.ts's boardCard).
export const boardAsk = (ask: string) => `${ask}&cards=board`;
// The board of the list another mode just showed, until its own comes.
const toBoard = (F: FeedList | null, ask: string): FeedList | null => (F?.ask && boardAsk(F.ask) === ask ? { ...F, ask, v: 0, watching: false, fresh: [], list: F.list.filter((k) => k.startsWith("thread:") || k.startsWith("launch:")) } : null);

// The list from the top (`n` of it), or more of it after what it has.
export async function loadFeed(ask: string, { more = false, n = FEED_N } = {}) {
  const F = getApp().feed;
  if (more && (!F || F.ask !== ask || !F.next || asking)) return;
  const liveId = getApp().liveId;
  const ctl = new AbortController();
  asking?.ctl.abort();
  asking = { more, ctl, held: [] };
  try {
    const q = await query("/api/q/feed", { ...feedQuery(new URLSearchParams(ask)), n, ...(more ? { after: F.next } : {}), ...(liveId ? { live: liveId } : {}) }, { signal: ctl.signal });
    if (!q || asking?.ctl !== ctl) return;
    if (q.thread_rows?.length) takeRows(q.thread_rows);
    const search = new URLSearchParams(ask).get("q") || "";
    let next: FeedList;
    if (more) {
      const now = getApp().feed;
      if (!now || now.ask !== ask || now.v !== F.v) return;
      // The stream can already be moving cards from the next page. Append to the order at request time,
      // then replay those changes against the full list. Keep local card edits made while waiting.
      next = { ...now, list: [...F.list, ...q.list.filter((k) => !F.list.includes(k))], records: { ...now.records, ...taken(q.records) }, live: { ...now.live, ...q.live }, next: q.next, fresh: F.fresh.filter((k) => !q.list.includes(k)) };
    } else {
      next = { ask, v: q.watching || 0, watching: !!q.watching, list: q.list, records: taken(q.records), live: q.live, next: q.next, counts: q.counts, menus: q.menus, fresh: [], q: search, terms: q.found?.terms || null };
    }
    if (q.found && search) {
      const had = serverFound(search);
      const posts = new Map(had?.posts || []);
      for (const [id, p] of Object.entries(q.found.posts)) posts.set(id, { exact: new Set(p.exact), typo: new Set(p.typo), hit: p.hit });
      found = { q: search, exact: new Set([...(had?.exact || []), ...q.found.terms.filter((t) => !t.typos).map((t) => t.w)]), posts };
    }
    const feed = asking.held.reduce(changedFeed, next);
    asking = null;
    showFeed(feed);
  } catch {
  } finally {
    if (asking?.ctl === ctl) asking = null;
  }
}

// What changed in the list, applied to it. At the top of the page, what's new goes straight in.
export function heardFeed(d: FeedDelta) {
  // While asking for more, keep the rows already on screen live too.
  if (asking) {
    asking.held.push(d);
    if (!asking.more) return;
  }
  const F = getApp().feed;
  if (F && d.v === F.v) showFeed(changedFeed(F, d));
}
function changedFeed(F: FeedList, d: FeedDelta): FeedList {
  if (d.v !== F.v) return F;
  let list = F.list;
  if (d.swap || d.gone) list = list.map((k) => d.swap?.[k] || k).filter((k) => !d.gone?.includes(k));
  if (d.top) list = [...d.top.filter((k) => !list.includes(k)), ...list];
  if (d.move) {
    list = list.slice();
    for (const [key, to] of d.move) {
      const from = list.indexOf(key);
      if (from < 0 || from === to) continue;
      list.splice(from, 1);
      list.splice(to, 0, key);
    }
  }
  const live = { ...F.live };
  for (const [id, l] of Object.entries(d.live || {})) if (l) live[id] = l;
  else delete live[id];
  return { ...F, list, records: { ...F.records, ...taken(d.records || {}) }, live, fresh: d.new ? d.new.filter((k) => !list.includes(k)) : F.fresh, counts: d.counts || F.counts, menus: d.menus || F.menus };
}
function showFeed(next: FeedList) {
  setApp({ feed: next });
  if (next.fresh.length && window.scrollY <= 0) showFresh();
}
// "N new": the list from the top again, with them, and as much as it showed.
export function showFresh(n = FEED_N) {
  const F = getApp().feed;
  if (!F?.fresh.length || !F.ask) return;
  loadFeed(F.ask, { n: Math.min(100, Math.max(n, F.list.length + F.fresh.length)) });
  window.scrollTo({ top: 0, behavior: "smooth" });
}
export const feedMore = () => {
  const F = getApp().feed;
  if (F?.ask) loadFeed(F.ask, { more: true });
};
export const feedMoreBusy = () => !!asking?.more;
// What a thread on a card is doing this moment, as the stream says.
export const nowOf = (id: string): LiveLine | null => {
  const s = getApp();
  return s.feed?.records[`thread:${id}`] ? s.feed.live[id] || null : s.open?.id === id ? s.open.detail?.live || null : null;
};

// A list on screen: asked for when its ask changes (the search a moment after you stop typing, the rest now), what it
// showed before kept for the way back, and the stream told to stop bringing it once the screen goes. Scrolling near
// its end brings more; scrolling to its top brings what's new.
export function useFeedList(ask: string | null, n = FEED_N): FeedList | null {
  useEffect(() => {
    if (ask == null) return;
    const had = getApp().feed;
    setApp({ feed: back.get(ask) || (had?.ask === ask ? had : toBoard(had, ask)) });
    const typing = !!had && new URLSearchParams(had.ask || "").get("q") !== new URLSearchParams(ask).get("q");
    const t = setTimeout(() => loadFeed(ask, { n }), typing ? 150 : 0);
    let scrolled = window.scrollY;
    const onScroll = () => {
      const F = getApp().feed;
      if (!F || F.ask !== ask) return;
      const y = window.scrollY;
      if (y <= 0 && scrolled > 0 && F.fresh.length && !asking) showFresh(n);
      else if (F.next && window.innerHeight + y > document.documentElement.scrollHeight - 1200) loadFeed(ask, { more: true });
      scrolled = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener("scroll", onScroll);
      const F = getApp().feed;
      if (F?.ask !== ask) return;
      if (F.watching) dropWatch({ live: getApp().liveId, drop: "feed", v: F.v });
      back.set(ask, { ...F, ask, watching: false, fresh: [] });
    };
  }, [ask, n]);
  return useApp((s) => {
    const F = s.feed && s.feed.ask === ask ? s.feed : back.get(ask);
    return F ? withoutLeft(F) : null;
  });
}
// Every list asks again with the stream's new id (a hello).
export function reloadFeed() {
  const F = getApp().feed;
  if (F?.ask) loadFeed(F.ask, { n: Math.max(FEED_N, F.list.length) });
}
