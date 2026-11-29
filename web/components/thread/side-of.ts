// The side thread something you sent on the side started, among threads' rows (Bubble.tsx's SideCard). A thread keeps
// the launch it last answered, so one you've written to since (which resumed it, under a launch of its own) no longer
// names the launch you sent on the side with. It's still that one: the thread its launch became, or, once its launch
// is off the page's list, the thread that went on from this one as you sent it (started_from, side_at: its launch's
// time, which the message's is within a moment of).
import type { LaunchRow, Thread } from "../../../plugin/shared/api.ts";

type Row = Pick<Thread, "id" | "launch" | "started_from" | "side_at">;
const MOMENT = 2000;

export function sideThreadOf<R extends Row>(rows: readonly R[] | null | undefined, m: { launch?: string | null; at?: string | null }, from: string, launch?: Pick<LaunchRow, "post"> | null): R | null {
  if (!m.launch || !rows?.length) return null;
  const answered = rows.find((r) => r.launch === m.launch) || (launch?.post ? rows.find((r) => r.id === launch.post) : null);
  if (answered) return answered;
  const at = Date.parse(m.at || "");
  if (!Number.isFinite(at)) return null;
  let best: R | null = null;
  let off = MOMENT;
  for (const r of rows) {
    const d = r.started_from === from && r.side_at ? Math.abs(Date.parse(r.side_at) - at) : NaN;
    if (d <= off) [best, off] = [r, d];
  }
  return best;
}
