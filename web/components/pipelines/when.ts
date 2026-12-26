// When a schedule starts a workflow, in words and in the picker's form. Its crons are in UTC: said, and picked, in the
// reader's own time, as their clocks stand at the next start. One that makes no plain sentence there is said as it's
// written, and one the picker has no place for has no form.
import { cronOf, nextStart } from "../../../plugin/shared/pipelines.ts";
import { scheduleText } from "../../../plugin/shared/routines.ts";
import { cap } from "../../lib/format.ts";
import type { RoutineForm } from "../../lib/types.ts";

const DAY = 24 * 60;
const mod = (n: number, of: number) => ((n % of) + of) % of;

// A cron's weekdays, `by` days on, as scheduleText reads them. Null for steps.
function weekdays(field: string, by: number) {
  if (field === "*") return field;
  if (!/^[0-7](-[0-7])?(,[0-7](-[0-7])?)*$/.test(field)) return null;
  const days = new Set<number>();
  for (const part of field.split(",")) {
    const [from, to = from] = part.split("-").map(Number);
    for (let d = from; d <= to; d++) days.add(mod(d + by, 7));
  }
  const list = [...days].sort().join(",");
  return list === "1,2,3,4,5" ? "1-5" : list;
}

// The same times on a clock `offset` minutes ahead of UTC. Null when no cron
// says them there: a month's first day starts on its last one in New York.
function local(expr: string, offset: number) {
  const [min, hour, date, month, weekday] = expr.split(" ");
  const daily = [date, month, weekday].every((f) => f === "*");
  const minute = /^\d+$/.test(min) ? mod(Number(min) + offset, 60) : null;
  if (daily && /^\*(\/\d+)?$/.test(hour)) {
    const step = /^\*(?:\/(\d+))?$/.exec(min);
    return minute != null ? `${minute} ${hour} * * *` : step && hour === "*" && offset % Number(step[1] || 1) === 0 ? expr : null;
  }
  if (minute == null || !/^\d+(,\d+)*$/.test(hour)) return null;
  const times = hour.split(",").map((h) => Number(h) * 60 + Number(min) + offset);
  const [day, ...others] = new Set(times.map((t) => Math.floor(t / DAY)));
  const hours = times.map((t) => Math.floor(mod(t, DAY) / 60)).sort((a, b) => a - b);
  const days = daily ? "*" : others.length || (day && (date !== "*" || month !== "*")) ? null : weekdays(weekday, day);
  return days && [minute, hours, date, month, days].join(" ");
}

// How far ahead of UTC the reader's clocks are as one next starts.
const ahead = (cron: string, from: number) => -new Date(nextStart([cron], from) || from).getTimezoneOffset();

function cronText(text: string, from: number) {
  const cron = cronOf(text);
  if ("everyMs" in cron) return cron.everyMs % 60e3 ? text : scheduleText({ kind: "every", everyMs: cron.everyMs });
  const offset = ahead(text, from);
  const expr = local(cron.expr, offset);
  return scheduleText({ kind: "cron", expr: expr || cron.expr }) + (expr || !offset ? "" : " UTC");
}

export const whenText = (crons: string[], from = Date.now()) => cap(crons.map((c) => cronText(c, from)).join(" and "));

// What the map's Start says of a workflow's schedules: the repository's, and any that are on, which its newest commit may
// not have. Nothing where it has none.
export function startText(automations: { id: string; crons: string[] }[] = [], schedules: Record<string, { crons: string[] }> = {}) {
  const on = Object.keys(schedules).length;
  const crons = { ...schedules, ...Object.fromEntries(automations.map((a) => [a.id, a])) };
  const [first, ...others] = Object.values(crons);
  if (!first) return "";
  return others.length ? `${others.length + 1} schedules · ${on ? `${on} on` : "Off"}` : whenText(first.crons) + (on ? "" : " · Off");
}

/* ---------- the picker's form (routines/SchedulePicker.tsx) ---------- */

type SchedForm = Pick<RoutineForm, "how" | "time" | "day" | "every" | "expr">;
export const MANUAL: SchedForm = { how: "manual", time: "09:00", day: "1", every: "30" };
const HOUR_STEPS = [1, 2, 3, 4, 6, 8, 12];

export function formOf(crons: string[], from = Date.now()): SchedForm | null {
  if (!crons.length) return MANUAL;
  if (crons.length > 1) return null;
  const cron = cronOf(crons[0]);
  if ("everyMs" in cron) return cron.everyMs % 60e3 ? null : { ...MANUAL, how: "every", every: String(cron.everyMs / 60e3) };
  const steps = /^(?:\*\/(\d+) \*|0 \*(?:\/(\d+))?) \* \* \*$/.exec(cron.expr);
  if (steps) {
    const [mins, hours] = [Number(steps[1] || 0), Number(steps[2] || 1)];
    if (mins ? 60 % mins : 24 % hours) return null;
    return mins || hours > 1 ? { ...MANUAL, how: "every", every: String(mins || hours * 60) } : { ...MANUAL, how: "hourly" };
  }
  const [min, hour, date, month, days] = (local(cron.expr, ahead(crons[0], from)) || "").split(" ");
  if (date !== "*" || month !== "*" || !/^\d+$/.test(min) || !/^\d+$/.test(hour)) return null;
  const how = { "*": "daily", "1-5": "weekdays" }[days] || (/^[0-6]$/.test(days) ? "weekly" : "");
  return how ? { ...MANUAL, how, time: [hour, min].map((n) => n.padStart(2, "0")).join(":"), ...(how === "weekly" ? { day: days } : {}) } : null;
}

export function cronsOf({ how, time, day, every }: SchedForm, from = Date.now()): string[] {
  const [hour, min] = (time || "").split(":").map(Number);
  const n = Number(every);
  if (how === "manual") return [];
  if (how === "hourly" || (how === "every" && n === 60)) return ["0 * * * *"];
  if (how === "every") return [n < 60 && 60 % n === 0 ? `*/${n} * * * *` : HOUR_STEPS.includes(n / 60) ? `0 */${n / 60} * * *` : `@every ${n}m`];
  const here = [min, hour, "*", "*", { daily: "*", weekdays: "1-5" }[how] || day].join(" ");
  // The clocks may change before the first start: it's the time they'll say then.
  const now = local(here, new Date(from).getTimezoneOffset());
  const cron = local(here, -ahead(now, from));
  return [cron.replace(/\d(?:,\d){4}$/, (days) => (Number(days.at(-1)) - Number(days[0]) === 4 ? `${days[0]}-${days.at(-1)}` : days))];
}
