// How the Flows list says when: a run's day and time, a flow's next start, and an open flow's runs a day at a time. Apart
// from the rows that show them (List.tsx), so a test can ask without a page.
import type { RunLine } from "../../../plugin/shared/run-words.ts";
import { hhmm } from "../../lib/format.ts";

const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY = 864e5;
const midnight = (t: number | string) => new Date(t).setHours(0, 0, 0, 0);
const daysTo = (iso: string, now: number) => Math.round((midnight(iso) - midnight(now)) / DAY);

// "Dec 28", with the year once that's half a year off.
export function dateText(iso: string, now = Date.now()): string {
  const d = new Date(iso);
  return `${MO[d.getMonth()]} ${d.getDate()}${Math.abs(d.getTime() - now) > 183 * DAY ? `, ${d.getFullYear()}` : ""}`;
}
export function dayText(iso: string, now = Date.now()): string {
  const n = daysTo(iso, now);
  return n === 0 ? "Today" : n === -1 ? "Yesterday" : `${WD[new Date(iso).getDay()]} ${dateText(iso, now)}`;
}
export const atText = (iso: string, now = Date.now()) => `${dayText(iso, now)} ${hhmm(iso)}`;
// When a flow starts next: "Today 16:41", "Mon 09:00", "Jan 18".
export function nextText(iso: string, now = Date.now()): string {
  const n = daysTo(iso, now);
  return n <= 0 ? `Today ${hhmm(iso)}` : n === 1 ? `Tomorrow ${hhmm(iso)}` : n < 7 ? `${WD[new Date(iso).getDay()]} ${hhmm(iso)}` : dateText(iso, now);
}
// From one day to another: "Dec 28–29", "Dec 30–Jan 2".
export function spanText(from: string, to: string, now = Date.now()): string {
  if (midnight(from) === midnight(to)) return dayText(to, now);
  return `${dateText(from, now)}–${new Date(from).getMonth() === new Date(to).getMonth() ? new Date(to).getDate() : dateText(to, now)}`;
}

const HOW = { failed: "Failed", missed: "Missed", skipped: "Skipped" } as const;
// A run that didn't do what it's for, in a line: "Failed 7 times: Claude’s sign-in expired".
export function badText(x: Pick<RunLine, "kind" | "text">, n = 1): string {
  // "Stopped", "Rejected": what became of the run is all there is to say.
  const how = x.kind === "skipped" && /^(Stopped|Rejected|Replaced)$/.test(x.text || "") ? x.text! : HOW[x.kind as keyof typeof HOW] || "";
  const times = n > 1 ? ` ${n} times` : "";
  return !how ? x.text || "" : x.text && x.text !== how ? `${how}${times}: ${x.text}` : `${how}${times}`;
}

// A line of an open flow, for `n` runs of a day (`run`: the newest). `times`: each of them, oldest first, for a line that
// links them all: ones that found the same, ones that had nothing new, and the rest of a day that found a lot (`also`).
export type DayItem = { run: RunLine; n: number; times?: RunLine[]; also?: boolean };
export type DayLines = { key: number; at: string; items: DayItem[] };
const FOUND = 3;
// The runs of a flow (newest first) a day at a time, without the one its row already shows (`shown`).
export function daysOf(runs: RunLine[], shown = "", days = 7): { days: DayLines[]; left: number } {
  const by = new Map<number, RunLine[]>();
  for (const x of runs) {
    if (x.id === shown || x.kind === "running" || x.kind === "needs") continue;
    const key = midnight(x.at);
    by.get(key)?.push(x) || by.set(key, [x]);
  }
  const all = [...by].map(([key, xs]): DayLines => {
    const quiet = xs.filter((x) => x.kind === "quiet");
    const same = new Map<string, RunLine[]>();
    for (const x of xs) if (x.kind === "new") same.get(x.text || "")?.unshift(x) || same.set(x.text || "", [x]);
    const found = [...same.values()], also = found.slice(FOUND).flat().sort((a, b) => a.at.localeCompare(b.at));
    const rest = new Map<string, DayItem>();
    for (const x of xs) {
      if (x.kind === "new" || x.kind === "quiet") continue;
      const alike = rest.get(`${x.kind}|${x.text}`);
      if (alike) alike.n++;
      else rest.set(`${x.kind}|${x.text}`, { run: x, n: 1 });
    }
    return { key, at: xs[0].at, items: [
      ...found.slice(0, FOUND).map((times) => ({ run: times.at(-1)!, n: times.length, times })),
      ...(also.length ? [{ run: also.at(-1)!, n: also.length, times: also, also: true }] : []),
      ...rest.values(),
      ...(quiet.length ? [{ run: quiet[0], n: quiet.length, times: [...quiet].reverse() }] : []),
    ] };
  });
  return { days: all.slice(0, days), left: all.slice(days).reduce((n, d) => n + d.items.reduce((m, i) => m + i.n, 0), 0) };
}
