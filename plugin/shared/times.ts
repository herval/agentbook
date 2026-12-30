// Times as they're kept (ISO, in UTC: toISOString's), for what goes through thousands of them at each push.
import type { Iso } from "./types.ts";

const DAY_MS = 864e5;
// Whether a time is less than `ms` ago. Reading a date costs more than all else a list asks of its threads and starts, and
// nearly all of them are days old: those go by comparing the text, with a day to spare for one written in another zone.
export function within(ms: number, now = Date.now()): (at: Iso | null | undefined) => boolean {
  const old = new Date(now - ms - DAY_MS).toISOString();
  return (at) => !!at && at >= old && now - Date.parse(at) < ms;
}
// The latest first, to sort by. As text, which for these is by time.
export const latestFirst = (a: Iso, b: Iso): number => (a === b ? 0 : a < b ? 1 : -1);
