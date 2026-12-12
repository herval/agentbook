// When a routine runs, picked: manually, hourly, daily, weekdays, weekly, every so often, or a cron, with the time,
// day or interval each takes. `f` is the form's schedule (routines.ts formSchedule); `set` changes part of it.
import { scheduleText } from "../../../plugin/shared/routines.ts";
import type { RoutineForm } from "../../lib/types.ts";
import { RT_HOWS, WEEKDAYS } from "./routines.ts";

export type SchedForm = Pick<RoutineForm, "how" | "time" | "day" | "every" | "expr">;

export function SchedulePicker({ f, set, on }: { f: SchedForm; set: (p: Partial<SchedForm>) => void; on?: boolean }) {
  const time = (
    <label className="rtf-mini">
      <span>at</span>
      <input type="time" aria-label="At" value={f.time} onChange={(e) => set({ time: e.target.value })} />
    </label>
  );
  const when = {
    daily: time,
    weekdays: (
      <>
        {time}
        <small>Monday to Friday</small>
      </>
    ),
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
    every: (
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
    hourly: <small>On the hour</small>,
    manual: <small>Only when you press Run</small>,
  }[f.how];
  return (
    <>
      <div className={`rtf-pills${on ? " is-on" : ""}`}>
        {RT_HOWS.map(([v, l]) => (
          <button key={v} className={`pill${f.how === v ? " is-on" : ""}`} type="button" onClick={() => set({ how: v })}>
            {l}
          </button>
        ))}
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
