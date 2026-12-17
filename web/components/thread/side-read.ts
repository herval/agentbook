// What the page read of a thread that another one's page shows: its latest messages, and its record in full (`rec`),
// which its box and its model, effort and mode chips read (its row has only what lists read: no rt, effort or picks).
import { useEffect } from "react";
import { create } from "zustand";
import { query } from "../../lib/api.ts";
import type { LiveLine, Message, Thread } from "../../lib/types.ts";

export interface SideRead {
  v?: string;
  n?: number; // how many of its latest messages were asked for
  rec?: Thread;
  messages?: Message[];
  earlier?: number;
  live?: LiveLine | null;
  error?: string | null;
}
export const useSides = create<{ side: Record<string, SideRead> }>(() => ({ side: {} }));
const sides = () => useSides.getState().side;

// Read when it's first shown, and again when its row says it wrote or changed. `least`: how many of its latest messages
// whoever asks shows; a read with more does for all of them. Null: none to read.
export function useSideRead(r: Thread | null, least = 3): SideRead | undefined {
  const id = r?.id;
  const v = r ? `${typeof r.messages === "number" ? r.messages : ""}|${r.updated || ""}|${!!r.busy}|${r.effective || ""}` : "";
  useEffect(() => {
    const had = id ? sides()[id] : undefined;
    if (!id || (had?.v === v && (had.n || 0) >= least)) return;
    const put = (x: SideRead) => useSides.setState((s) => ({ side: { ...s.side, [id]: x } }));
    put({ ...had, v, n: least });
    query("/api/q/thread/:id", { id, n: least }).then((q) => {
      const was = sides()[id];
      if (was?.v !== v || was.n !== least) return;
      put(q ? { v, n: least, rec: q.records[q.thread] as Thread, messages: q.messages.map((k) => q.records[k] as Message), earlier: q.earlier || 0, live: q.live || null } : { ...was, error: was?.messages ? null : "Couldn't read the messages." });
    });
  }, [id, v, least]);
  return useSides((s) => (id ? s.side[id] : undefined));
}
