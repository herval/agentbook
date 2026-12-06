// Whether a thread shows as live (Live, a live dot, the Working lane), from the page's rows: working itself, or idle
// while a subthread works (subs.ts's liveSub). Only how it shows: what you write to it still goes straight to it, and
// Stop stops it, not its subthreads.
import { allRows, getApp, type AppState } from "./store.ts";
import { liveSub, rowsUnder } from "./subs.ts";
import type { LaunchRow, Thread } from "./types.ts";

// Worked out once per state of the rows, not by every chip and row that asks.
let under: { rows: AppState["rows"]; more: AppState["more"]; by: Map<string, Thread[]> } | null = null;
function underOf(st: AppState) {
  if (under?.rows !== st.rows || under.more !== st.more) under = { rows: st.rows, more: st.more, by: rowsUnder(allRows(st)) };
  return under.by;
}
export const liveSubOf = (s: Thread, st: AppState = getApp()): Thread | LaunchRow | null => liveSub(s, underOf(st), st.data?.launches || []);
export const showsAsLive = (s: Thread, st: AppState = getApp()) => s.effective === "working" || !!liveSubOf(s, st);
