// When a routine runs, picked: manually, hourly, daily, weekdays, weekly, every so often, or a cron, with the time,
// day or interval each takes. `f` is the form's schedule (routines.ts formSchedule); `set` changes part of it.
import { scheduleText } from "../../../plugin/shared/routines.ts";
import type { RoutineSchedule } from "../../../plugin/shared/types.ts";
import type { RoutineForm } from "../../lib/types.ts";
import { formSchedule, RT_HOWS, WEEKDAYS } from "./routines.ts";

const units = { m: 60e3, h: 3600e3, d: 864e5 };
export type SchedForm = Pick<RoutineForm, "how" | "time" | "day" | "every" | "expr"> & { unit?: keyof typeof units };

// A flow keeps elapsed intervals distinct from cron, including a cron with an offset.
// Older drafts store the number of minutes without a unit.
export function flowSchedule(s: RoutineSchedule | null): SchedForm {
  const form = formSchedule(s);
  if (!s || form.how !== "every") return form;
  if (s.kind === "cron") return { ...form, how: "cron", expr: s.expr };
  const unit = s.everyMs % units.d === 0 ? "d" : s.everyMs % units.h === 0 ? "h" : "m";
  return { ...form, every: String(s.everyMs / units[unit]), unit };
}

export const intervalMs = (f: SchedForm) => Math.round(Number(f.every) * units[f.unit || "m"]);

export function SchedulePicker({ f, set, on, flow }: { f: SchedForm; set: (p: Partial<SchedForm>) => void; on?: boolean; flow?: boolean }) {
  const time = (
    <label className="rtf-mini">
      <span>at</span>
      <input type="time" aria-label="At" value={f.time} onChange={(e) => set({ time: e.target.value })} />
    </label>
  );
  const when = {
    daily: time,
    weekdays: time,
    weekly: (
      <>
        <label className="rtf-mini">
          <span>on</span>
          <select aria-label="Day" value={String(f.day)} onChange={(e) => set({ day: e.target.value })}>
            {WEEKDAYS.map((d, i) => (
              <option key={i} value={String(i)}>
                {d}
              </option>
            ))}
          </select>
        </label>
        {time}
      </>
    ),
    every: flow ? (
      <div className="rtf-mini">
        <input id="flow-every" aria-label="Every" type="number" inputMode="decimal" step="any" min={units.m / units[f.unit || "m"]}
          value={f.every} onChange={(e) => set({ every: e.target.value })} />
        <select aria-label="Interval unit" value={f.unit || "m"} onChange={(e) => set({ unit: e.target.value as SchedForm["unit"] })}>
          <option value="m">{Number(f.every) === 1 ? "minute" : "minutes"}</option>
          <option value="h">{Number(f.every) === 1 ? "hour" : "hours"}</option>
          <option value="d">{Number(f.every) === 1 ? "day" : "days"}</option>
        </select>
      </div>
    ) : (
      <label className="rtf-mini">
        <span>every</span>
        <select aria-label="Every" value={String(f.every)} onChange={(e) => set({ every: e.target.value })}>
          {/* The usual ones, and the one it has ("every 3 hours", "every 90 minutes") when that isn't. */}
          {[...new Set(["5", "10", "15", "30", "60", "120", "180", "240", "360", "720", String(f.every)])].sort((a, b) => Number(a) - Number(b)).map((n) => (
            <option key={n} value={n}>
              {Number(n) < 60 || Number(n) % 60 ? `${n} minutes` : `${Number(n) / 60} hour${n === "60" ? "" : "s"}`}
            </option>
          ))}
        </select>
      </label>
    ),
    cron: (
      <label className="rtf-mini">
        <span>cron</span>
        <input aria-label="Cron" value={f.expr || ""} spellCheck={false} onChange={(e) => set({ expr: e.target.value })} />
        <small>{scheduleText({ kind: "cron", expr: f.expr || "" })}</small>
      </label>
    ),
  }[f.how];
  return (
    <>
      <div className={`rtf-pills${on ? " is-on" : ""}`}>
        {RT_HOWS.map(([v, l]) => (
          <button key={v} className={`pill${f.how === v ? " is-on" : ""}`} type="button" onClick={() => set({ how: v })}>
            {l}
          </button>
        ))}
        {flow && <button type="button" className={`pill${f.how === "watch" ? " is-on" : ""}`} onClick={() => set({ how: "watch" })}>Watch</button>}
        {f.how === "cron" ? (
          <button className="pill is-on" type="button">
            Cron
          </button>
        ) : null}
      </div>
      {when ? <div className="rtf-when">{when}</div> : null}
    </>
  );
}
