// A board's archived threads, for its Archived column (views/feed/Board.tsx): a list of its own beside the one on screen
// (feed.ts), which the page's stream says nothing of. So the first of them are asked for again when the stream says how
// many are archived has changed (`count`).
import { useCallback, useEffect, useRef, useState } from "react";
import { feedQuery } from "../../plugin/shared/api.ts";
import { query } from "./api.ts";
import { reloadFeed } from "./feed.ts";
import { takeRows } from "./store.ts";
import type { Thread } from "./types.ts";

const FIRST = 20;
const MORE = 100; // the most the server sends at once
interface Shelf {
  ask: string;
  threads: Thread[];
  next: string | null;
  total: number;
}
// `ask`: the board's. `more`: how many the next go brings. `back`: one you unarchived goes to its column at once, not
// among the board's "N new".
export function useArchived(ask: string, count: number) {
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const now = useRef(shelf);
  now.current = shelf;
  const load = useCallback(
    async (n: number, after: string | null, signal?: AbortSignal) => {
      const p = new URLSearchParams(ask);
      p.set("filter", "archived");
      const q = await query("/api/q/feed", { ...feedQuery(p), n, ...(after ? { after } : {}) }, { signal }).catch(() => null);
      if (!q || signal?.aborted) return;
      if (q.thread_rows?.length) takeRows(q.thread_rows);
      const got = q.list.map((k) => q.records[k] as Thread | undefined).filter((t): t is Thread => !!t && q.list.includes(`thread:${t.id}`));
      setShelf((had) => {
        if (after && (had?.ask !== ask || had.next !== after)) return had;
        const kept = after ? had!.threads : [];
        return { ask, threads: [...kept, ...got.filter((t) => !kept.some((x) => x.id === t.id))], next: q.next, total: q.counts.threads };
      });
    },
    [ask],
  );
  useEffect(() => {
    const ctl = new AbortController();
    const had = now.current?.ask === ask ? now.current.threads.length : 0;
    void load(had > FIRST ? MORE : FIRST, null, ctl.signal);
    return () => ctl.abort();
  }, [ask, count, load]);
  const mine = shelf?.ask === ask ? shelf : null;
  return {
    shelf: mine,
    more: mine?.next ? Math.min(MORE, mine.total - mine.threads.length) : 0,
    showMore: () => void (mine?.next && load(MORE, mine.next)),
    back: (id: string) => {
      setShelf((s) => s && { ...s, threads: s.threads.filter((t) => t.id !== id), total: s.total - 1 });
      reloadFeed();
    },
  };
}
