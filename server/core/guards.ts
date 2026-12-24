import { unasked } from "../../plugin/shared/admin.ts";

// Why a thread may not run in Full access or on Admin, as other parts say: in a group or on a task with someone on another
// agentbook, whose text reaches it (./api/people-spaces.ts). Null when it may.
export type Where = { post?: string | null; group?: string | null; tasks?: string[]; page?: string | null };
export const fullAccessGuards: ((w: Where) => string | null)[] = [];
export function noFullAccess(w: Where): string | null {
  for (const g of fullAccessGuards) {
    const why = g(w);
    if (why) return why;
  }
  return null;
}
// Why thread `s`, as its mode is now, can't be put there. Null when it can.
export const keptOut = (s: Parameters<typeof unasked>[0], w: Where): string | null => (unasked(s) ? noFullAccess(w) : null);
