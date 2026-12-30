// What Settings › Stats (Stats.tsx) and the thread map (Rings.tsx) share: the range they're of, what's pointed at in a
// chart, and columns by day.
import { useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from "react";
import type { StatsQ, StatsRange } from "../../../plugin/shared/api.ts";
import { usePref } from "../../lib/hooks.ts";

export const count = (n: number) => n.toLocaleString("en-US");
// A day as the server names one ("2026-12-25"), which is a date and no time.
export const date = (day: string, how: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { ...how, timeZone: "UTC" });

const RANGES: [StatsRange, string][] = [
  ["7", "7 days"],
  ["30", "30 days"],
  ["all", "All time"],
];
// The range you picked last, on either page.
export function useRange(): [StatsRange, (to: StatsRange) => void] {
  const [kept, set] = usePref<string>("stats", "30");
  return [RANGES.find(([k]) => k === kept)?.[0] || "30", set];
}
export function RangePick() {
  const [range, set] = useRange();
  return (
    <span className="seg" role="group" aria-label="Range">
      {RANGES.map(([k, label]) => (
        <button key={k} type="button" className={range === k ? "is-on" : ""} aria-pressed={range === k} onClick={() => set(k)}>
          {label}
        </button>
      ))}
    </span>
  );
}

// What's pointed at (or stepped to with the arrow keys) in a chart, and its number over it. `x`, `y`: where, in % of
// the chart. The arrow keys go through `n` marks, `up` to a row. `onMark`: told which one, or null.
export interface Mark {
  x: number;
  y: number;
  value: string;
  of: string;
}
export function Plot({ label, n, up = 0, mark, onMark, className, children }: { label: string; n: number; up?: number; mark: (i: number) => Mark; onMark?: (i: number | null) => void; className: string; children: (on: number | null) => ReactNode }) {
  const [on, set] = useState<number | null>(null);
  const setOn = (i: number | null) => {
    if (i === on) return;
    set(i);
    onMark?.(i);
  };
  const at = (e: PointerEvent) => {
    const i = (e.target as HTMLElement).closest<HTMLElement>("[data-i]")?.dataset.i;
    setOn(i === undefined ? null : Number(i));
  };
  const step = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -up, ArrowDown: up }[e.key];
    if (e.key === "Escape") setOn(null);
    if (!by) return;
    e.preventDefault();
    setOn(on === null ? n - 1 : on + by < 0 || on + by >= n ? on : on + by);
  };
  const m = on !== null && on < n ? mark(on) : null;
  return (
    <div className={`st-plot ${className}`} role="group" aria-label={label} tabIndex={0} onPointerMove={at} onPointerDown={at} onPointerLeave={(e) => e.pointerType === "mouse" && setOn(null)} onKeyDown={step} onBlur={() => setOn(null)}>
      {children(on)}
      <span className="st-tip-in" role="status">
        {m ? (
          <span className="st-tip" style={{ left: `${m.x}%`, top: `${m.y}%`, "--at": `${-m.x}%` } as CSSProperties}>
            <b>{m.value}</b> {m.of}
          </span>
        ) : null}
      </span>
    </div>
  );
}

// The top of a scale: 1, 2, 4, 6, 8, 10, 20, 40…, the first at or over the most, so half of one is round too.
function scale(most: number): number {
  for (let ten = 1; ; ten *= 10) for (const k of [1, 2, 4, 6, 8]) if (k * ten >= most) return k * ten;
}
// A column for each day (or week, or month). `of`: how much one is, in what the scale counts, which `mark` writes, and
// `value` writes a column's own. `parts`: what a column is made of, from the bottom up, each in its colour.
export interface Part {
  n: number;
  color: string;
  dim?: boolean;
}
export function Bars<B extends { from: string; to: string }>({ bars, by, label: what, of, mark, value, parts, onMark }: { bars: B[]; by: StatsQ["by"]; label: string; of: (b: B, i: number) => number; mark: (n: number) => string; value: (b: B, i: number) => string; parts?: (i: number) => Part[]; onMark?: (i: number | null) => void }) {
  const top = scale(Math.max(...bars.map(of)));
  const named = (b: B) => (by === "month" ? date(b.from, { month: "long", year: "numeric" }) : by === "week" && b.from !== b.to ? `${date(b.from)} – ${date(b.to)}` : date(b.from, { weekday: "short", month: "short", day: "numeric" }));
  // Up to seven dates under the bars, evenly apart, the last bar's always. A phone has room for every second one.
  const every = Math.ceil(bars.length / 7);
  const label = (i: number) => (bars.length - 1 - i) % every === 0;
  const second = (i: number) => bars.length > 7 && ((bars.length - 1 - i) / every) % 2 === 1;
  const y = (b: B, i: number) => 100 - (of(b, i) / top) * 100;
  return (
    <div className="st-bars">
      <div className="st-y" aria-hidden="true">
        <span>{mark(top)}</span>
        <span>{mark(top / 2)}</span>
        <span>0</span>
      </div>
      <Plot className="st-cols" label={what} n={bars.length} mark={(i) => ({ x: ((i + 0.5) / bars.length) * 100, y: y(bars[i], i), value: value(bars[i], i), of: named(bars[i]) })} onMark={onMark}>
        {(on) =>
          bars.map((b, i) => (
            <span className={on === i ? "st-col is-on" : "st-col"} data-i={i} key={b.from}>
              <i className={parts ? "st-parts" : undefined} style={{ height: `${100 - y(b, i)}%` }}>
                {parts?.(i).map((p, k) => (p.n ? <b className={p.dim ? "is-dim" : undefined} key={k} style={{ flexGrow: p.n, background: p.color }} /> : null))}
              </i>
            </span>
          ))
        }
      </Plot>
      <div className={bars.length > 14 ? "st-x is-tight" : "st-x"} aria-hidden="true">
        {bars.map((b, i) => (
          <span key={b.from}>{label(i) ? <em className={second(i) ? "is-second" : undefined}>{date(b.from, by === "month" ? { month: "short" } : bars.length <= 7 ? { weekday: "short" } : undefined)}</em> : null}</span>
        ))}
      </div>
    </div>
  );
}
