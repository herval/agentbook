// How a thread's status shows, from the page's rows: its own state, or what a subthread of it makes it (subs.ts's
// statusSub): Needs you while one needs you, Live while one works. Only how it shows: what you write to it still goes
// straight to it, and Stop stops it, not its subthreads.
import { allRows, getApp, type AppState } from "./store.ts";
import { needsYouIn, rowsUnder, statusSub } from "./subs.ts";
import type { LaunchRow, Thread } from "./types.ts";

// Worked out once per state of the rows, not by every chip and row that asks.
let under: { rows: AppState["rows"]; more: AppState["more"]; by: Map<string, Thread[]> } | null = null;
function underOf(st: AppState) {
  if (under?.rows !== st.rows || under.more !== st.more) under = { rows: st.rows, more: st.more, by: rowsUnder(allRows(st)) };
  return under.by;
}
// The row it returns is the page's own, so a selector can return it as it is.
export const statusSubOf = (s: Thread, st: AppState = getApp()): Thread | LaunchRow | null => statusSub(s, underOf(st), st.data?.launches || []);
export const showsAsNeeds = (s: Thread, st: AppState = getApp()) => s.effective === "needs" || needsOf(statusSubOf(s, st));
export const showsAsLive = (s: Thread, st: AppState = getApp()) => {
  const x = statusSubOf(s, st);
  return x ? !needsYouIn(x) : s.effective === "working";
};
const needsOf = (x: Thread | LaunchRow | null) => !!x && needsYouIn(x);
