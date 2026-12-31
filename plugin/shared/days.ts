// Calendar days, as text: "2027-01-08". What a task is booked for (types/tasks.ts), and nothing more precise: no clock and
// no time zone, so today is that of whoever asks.

import type { Task, TaskTold } from "./types.ts";

const DAY_MS = 86400e3;
const at = (day: string): number => Date.parse(`${day}T00:00:00Z`);
const of = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
const two = (n: number): string => String(n).padStart(2, "0");

// Whether it's a day there is (not Feb 30), in this century: a date box says a year as it's typed, 0002 first.
export const isDay = (v: unknown): v is string => typeof v === "string" && /^2\d{3}-\d\d-\d\d$/.test(v) && !Number.isNaN(at(v)) && of(at(v)) === v;
// The day it is where this runs, now or then.
export function dayOf(when: Date | number = Date.now()): string {
  const d = new Date(when);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}
export const dayAfter = (day: string, n: number): string => of(at(day) + n * DAY_MS);
// How many days from `from` until `day`: below 0 once it's past.
export const daysTo = (day: string, from: string = dayOf()): number => Math.round((at(day) - at(from)) / DAY_MS);

const words = (day: string, how: Intl.DateTimeFormatOptions, today: string): string =>
  new Date(at(day)).toLocaleDateString("en-US", { ...how, month: "short", day: "numeric", ...(Math.abs(daysTo(day, today)) > 180 ? { year: "numeric" } : {}), timeZone: "UTC" });
// "Fri, Jan 8", with the year when that's far off.
export const dayWords = (day: string, today: string = dayOf()): string => words(day, { weekday: "short" }, today);
// The same, shorter, for a row: "Today", "Tomorrow", "Fri" in the week ahead, "Jan 8".
export function dayShort(day: string, today: string = dayOf()): string {
  const n = daysTo(day, today);
  if (n >= -1 && n <= 1) return ["Yesterday", "Today", "Tomorrow"][n + 1];
  return n > 0 && n < 7 ? new Date(at(day)).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }) : words(day, {}, today);
}

// What's for a day, once that's here: "Due today", "Due yesterday", "Due Jan 8".
export const dueWords = (day: string, today: string = dayOf()): string => `Due ${dayShort(day, today).replace(/^(Yesterday|Today|Tomorrow)$/, (w) => w.toLowerCase())}`;

// Of two copies of a task, from two hubs: who was told its day is here, by either, the later one, while that's the day and the
// person `t` has. To say so changes nothing of the task (store.ts), so the hub that did doesn't have the later copy of it.
type Told = Pick<Task, "day" | "for" | "told">;
export function toldOf(t: Told, other: Told): TaskTold | null {
  const when = (x: TaskTold | null | undefined): string => x?.late || x?.at || "";
  const its = (other.day || null) === (t.day || null) && (other.for || null) === (t.for || null) ? other.told : null;
  return (when(its) > when(t.told) ? its : t.told) || null;
}

// A day as an agent writes one, or null for none; undefined when it's neither. A weekday is the next one, never today.
export const DAY_FORMS = '"2027-01-08", "today", "tomorrow", a weekday ("friday": the next one), "3d", "2w", or "none"';
const WEEK = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
export function dayRead(said: unknown, today: string = dayOf()): string | null | undefined {
  const t = String(said ?? "").trim().toLowerCase();
  if (!t || t === "none") return null;
  if (t === "today") return today;
  if (t === "tomorrow") return dayAfter(today, 1);
  const off = /^(\d{1,3}) ?(d|days?|w|weeks?)$/.exec(t);
  if (off) return dayAfter(today, Number(off[1]) * (off[2][0] === "w" ? 7 : 1));
  const w = t.length < 3 ? -1 : WEEK.findIndex((x) => x.startsWith(t));
  if (w >= 0) return dayAfter(today, (w - new Date(at(today)).getUTCDay() + 7) % 7 || 7);
  return isDay(t) ? t : undefined;
}
