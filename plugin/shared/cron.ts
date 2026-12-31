// When a cron runs next: Claude's loops (plugin/cli/drivers/claude-routines.ts) and agentbook's routines
// (routines.ts) read the same 5-field crons.

const PART = /^(\*|\d+(-\d+)?)(\/[1-9]\d*)?$/;
// One of a cron's five fields, as the numbers it takes. Empty when it can't be read, and, when `strict`, when a part of
// it is outside `min` to `max` or written some other way. A routine saved with one like that just never comes to it.
function field(spec: string, min: number, max: number, strict: boolean): Set<number> {
  const out = new Set<number>();
  for (const part of String(spec).split(",")) {
    const [range, step = "1"] = part.split("/");
    let [a, b] = range === "*" ? [min, max] : range.split("-").map(Number);
    if (b === undefined) b = range.includes("/") || part.includes("/") ? max : a;
    const by = Number(step) || 1;
    if (by < 0 || (strict && !(PART.test(part) && a >= min && b <= max))) return new Set();
    for (let v = a; v <= b; v += by) out.add(v);
  }
  return out;
}
// A 5-field cron (minute hour day-of-month month day-of-week), or null: day-of-month and day-of-week both set means
// either one.
function fieldsOf(expr: string | null | undefined, strict = false) {
  const f = String(expr || "").trim().split(/\s+/);
  if (f.length !== 5) return null;
  const [mins, hours, doms, mons, dows] = [field(f[0], 0, 59, strict), field(f[1], 0, 23, strict), field(f[2], 1, 31, strict), field(f[3], 1, 12, strict), field(f[4], 0, 7, strict)];
  if ([mins, hours, doms, mons, dows].some((s) => !s.size || [...s].some((v) => !Number.isInteger(v)))) return null;
  if (dows.has(7)) dows.add(0);
  const anyDom = f[2] === "*";
  const anyDow = f[4] === "*";
  const on = (month: number, date: number, day: number) => mons.has(month) && (anyDom && anyDow ? true : anyDom ? dows.has(day) : anyDow ? doms.has(date) : doms.has(date) || dows.has(day));
  return { mins, hours, on };
}
// The next time a cron matches after `from`, in this machine's time, as Claude Code reads it.
// Kept, each expression's last: found by going minute by minute, it was asked for every routine at every push, and stays
// the answer from the time it was found for until it comes.
const found = new Map<string, { from: number; next: string; at: number }>();
export function nextCron(expr: string | null | undefined, from = Date.now()): string | null {
  const had = found.get(expr);
  if (had && had.from <= from && from < had.at) return had.next;
  const next = cronAfter(expr, from);
  if (next) {
    if (found.size > 500) found.clear();
    found.set(expr, { from, next, at: Date.parse(next) });
  }
  return next;
}
function cronAfter(expr: string | null | undefined, from: number): string | null {
  try {
    const f = fieldsOf(expr);
    if (!f) return null;
    const t = new Date(from);
    t.setSeconds(0, 0);
    t.setMinutes(t.getMinutes() + 1);
    for (let i = 0; i < 366 * 24 * 60; ) {
      if (!f.on(t.getMonth() + 1, t.getDate(), t.getDay())) {
        const skip = (24 - t.getHours()) * 60 - t.getMinutes();
        t.setHours(24, 0, 0, 0);
        i += skip;
        continue;
      }
      if (f.hours.has(t.getHours()) && f.mins.has(t.getMinutes())) return t.toISOString();
      t.setMinutes(t.getMinutes() + 1);
      i++;
    }
  } catch {}
  return null;
}
// The same in UTC, as a pipeline's schedule is written (pipelines.ts), and null for one with any part that never comes.
// Two leap days can be eight years apart.
export function nextUtc(expr: string, from = Date.now()): string | null {
  const f = fieldsOf(expr, true);
  if (!f) return null;
  const sorted = (s: Set<number>) => [...s].sort((a, b) => a - b);
  for (let day = Math.floor(from / 864e5) * 864e5, n = 0; n < 8 * 366; n++, day += 864e5) {
    const t = new Date(day);
    if (!f.on(t.getUTCMonth() + 1, t.getUTCDate(), t.getUTCDay())) continue;
    for (const h of sorted(f.hours)) for (const m of sorted(f.mins)) if (day + h * 3600e3 + m * 60e3 > from) return new Date(day + h * 3600e3 + m * 60e3).toISOString();
  }
  return null;
}

// An agent's routines that are on and whose last run failed, as its profile's summary says them (for Needs you).
// `list`: its routines as its profile says them.
export const failedRoutines = (list: { id: string; name: string; enabled?: boolean; status?: string; last?: string | null; error?: unknown; failing?: number }[]): { id: string; name: string; at: string | null; error: string | null; times: number }[] => list.filter((r) => r.enabled && r.status === "error").map((r) => ({ id: r.id, name: r.name, at: r.last || null, error: r.error ? String(r.error).slice(0, 200) : null, times: r.failing || 1 }));
