// Settings › Stats (server/stats.ts): what your agents and you did in the last 7 or 30 days, or in all time: totals,
// each with what the same number of days before had, how long agents worked and the tokens they used by day, when you
// write, which agents, models and workspaces took the time, what the tokens come to at API prices (by model and by
// workspace), and the highlights.
import { useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, PointerEvent, ReactNode } from "react";
import { queryUrl } from "../../../plugin/shared/api.ts";
import type { StatsQ, StatsRange, StatsShare, StatsTotals } from "../../../plugin/shared/api.ts";
import { dur, model, plural } from "../../lib/format.ts";
import { useLoad, usePref } from "../../lib/hooks.ts";
import { threadHref } from "../../lib/route.ts";
import { Avatar } from "../Avatar.tsx";
import { SetCard, SetRow, SetRows } from "./SetRows.tsx";

const RANGES: [StatsRange, string][] = [
  ["7", "7 days"],
  ["30", "30 days"],
  ["all", "All time"],
];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const HOURS = 24;

const count = (n: number) => n.toLocaleString("en-US");
// How long agents worked: "1,071 h", "7.4 h", "42 min", "< 1 min".
function hours(ms: number): string {
  const h = ms / 3600e3;
  return h >= 9.95 ? `${count(Math.round(h))} h` : h >= 1 ? `${h.toFixed(1).replace(/\.0$/, "")} h` : ms > 0 && ms < 60e3 ? "< 1 min" : `${Math.round(ms / 60e3)} min`;
}
// A day as the server names one ("2026-12-25"), which is a date and no time.
const date = (day: string, how: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) => new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { ...how, timeZone: "UTC" });

// "1.2B", "812M", "45K".
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
const tokens = (n: number) => short.format(n);
const dollars = (n: number) => (n > 0 && n < 0.01 ? "< $0.01" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n < 100 ? 2 : 0 }));

const TILES: [keyof StatsTotals, string, (n: number) => string][] = [
  ["worked", "Agent time", hours],
  ["threads", "Threads started", count],
  ["said", "Messages sent", count],
  ["merged", "Pull requests merged", count],
  ["lines", "Lines written", count],
  ["answered", "Questions answered", count],
];
// Shown once there are any.
const SPEND: typeof TILES = [
  ["tokens", "Tokens", tokens],
  ["cost", "At API prices", dollars],
];

// What's pointed at (or stepped to with the arrow keys) in a chart, and its number over it. `x`, `y`: where, in % of
// the chart. The arrow keys go through `n` marks, `up` to a row.
interface Mark {
  x: number;
  y: number;
  value: string;
  of: string;
}
function Plot({ label, n, up = 0, mark, className, children }: { label: string; n: number; up?: number; mark: (i: number) => Mark; className: string; children: (on: number | null) => ReactNode }) {
  const [on, setOn] = useState<number | null>(null);
  const at = (e: PointerEvent) => {
    const i = (e.target as HTMLElement).closest<HTMLElement>("[data-i]")?.dataset.i;
    setOn(i === undefined ? null : Number(i));
  };
  const step = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -up, ArrowDown: up }[e.key];
    if (e.key === "Escape") setOn(null);
    if (!by) return;
    e.preventDefault();
    setOn((i) => (i === null ? n - 1 : i + by < 0 || i + by >= n ? i : i + by));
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
// `value` writes a column's own.
type Bar = StatsQ["bars"][number];
function Bars({ bars, by, label: what, of, mark, value }: { bars: Bar[]; by: StatsQ["by"]; label: string; of: (b: Bar) => number; mark: (n: number) => string; value: (b: Bar) => string }) {
  const top = scale(Math.max(...bars.map(of)));
  const named = (b: Bar) => (by === "month" ? date(b.from, { month: "long", year: "numeric" }) : by === "week" && b.from !== b.to ? `${date(b.from)} – ${date(b.to)}` : date(b.from, { weekday: "short", month: "short", day: "numeric" }));
  // Up to seven dates under the bars, evenly apart, the last bar's always. A phone has room for every second one.
  const every = Math.ceil(bars.length / 7);
  const label = (i: number) => (bars.length - 1 - i) % every === 0;
  const second = (i: number) => bars.length > 7 && ((bars.length - 1 - i) / every) % 2 === 1;
  const y = (b: Bar) => 100 - (of(b) / top) * 100;
  return (
    <div className="st-bars">
      <div className="st-y" aria-hidden="true">
        <span>{mark(top)}</span>
        <span>{mark(top / 2)}</span>
        <span>0</span>
      </div>
      <Plot className="st-cols" label={what} n={bars.length} mark={(i) => ({ x: ((i + 0.5) / bars.length) * 100, y: y(bars[i]), value: value(bars[i]), of: named(bars[i]) })}>
        {(on) =>
          bars.map((b, i) => (
            <span className={on === i ? "st-col is-on" : "st-col"} data-i={i} key={b.from}>
              <i style={{ height: `${100 - y(b)}%` }} />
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

// Your messages by weekday and hour, darker where there are more.
function Clock({ clock }: { clock: number[][] }) {
  const most = Math.max(...clock.flat());
  const hour = (h: number) => `${String(h).padStart(2, "0")}:00`;
  return (
    <div className="st-clock">
      <div className="st-days" aria-hidden="true">
        {WEEKDAYS.map((d) => (
          <span key={d}>{d.slice(0, 3)}</span>
        ))}
      </div>
      <Plot className="st-cells" label="When you write, by weekday and hour" n={7 * HOURS} up={HOURS} mark={(i) => ({ x: (((i % HOURS) + 0.5) / HOURS) * 100, y: (Math.floor(i / HOURS) / 7) * 100, value: plural(clock[Math.floor(i / HOURS)][i % HOURS], "message"), of: `${WEEKDAYS[Math.floor(i / HOURS)]} ${hour(i % HOURS)}` })}>
        {(on) =>
          clock.flatMap((row, d) =>
            row.map((n, h) => {
              const i = d * HOURS + h;
              // Five steps, so a quiet hour still shows beside a busy one.
              return <i className={on === i ? "is-on" : undefined} data-i={i} key={i} style={{ "--n": `${n ? 20 * Math.ceil((n / most) * 5) : 0}%` } as CSSProperties} />;
            }),
          )
        }
      </Plot>
      <div className="st-hours" aria-hidden="true">
        {[0, 6, 12, 18].map((h) => (
          <span key={h}>{hour(h)}</span>
        ))}
      </div>
    </div>
  );
}

// `n`: what a row's bar is as long as, and `value` what the row says of that.
interface Share extends Pick<StatsShare, "name" | "id" | "rest"> {
  n: number;
  value: string;
}
const worked = (rows: StatsShare[]): Share[] => rows.map((r) => ({ ...r, n: r.worked, value: r.cost ? `${hours(r.worked)} · ${dollars(r.cost)}` : hours(r.worked) }));
function Shares({ id, title, rows, name = (x) => x, face }: { id: string; title: string; rows: Share[]; name?: (x: string) => string; face?: boolean }) {
  if (!rows.length) return null;
  const most = Math.max(...rows.map((r) => r.n));
  return (
    <SetCard id={id} title={title}>
      <ul className={face ? "st-shares has-faces" : "st-shares"}>
        {rows.map((r) => (
          <li key={r.name}>
            {face ? r.rest ? <span className="st-face" /> : <Avatar agent={r.id} size="av--sm" /> : null}
            <span className="st-name">{r.rest ? `${r.rest} more` : name(r.name)}</span>
            <span className="st-value">{r.value}</span>
            <i style={{ width: `${(r.n / most) * 100}%` }} />
          </li>
        ))}
      </ul>
    </SetCard>
  );
}

function Highlights({ q }: { q: StatsQ }) {
  const { day, thread, together, streak } = q.records;
  const { median, allowed, permissions } = q.answers;
  if (!day && !streak && median === null) return null;
  return (
    <SetCard id="highlights" title="Highlights">
      <SetRows>
        {day ? <SetRow name="Busiest day" sub={date(day.day, { weekday: "short", month: "short", day: "numeric" })} end={hours(day.worked)} /> : null}
        {thread ? <SetRow name="Longest thread" sub={thread.title} end={hours(thread.worked)} href={threadHref(thread.id)} label={`Longest thread: ${thread.title}`} /> : null}
        {together ? <SetRow name="Most threads at once" sub={date(together.day)} end={count(together.n)} /> : null}
        {/* Of 7 or 30 days, a streak only says you wrote on each. */}
        {q.range === "all" && streak && streak.days > 1 ? <SetRow name="Longest streak" sub={`${date(streak.from)} – ${date(streak.to)}`} end={plural(streak.days, "day")} /> : null}
        {median !== null ? <SetRow name="Median answer time" end={dur(median)} /> : null}
        {permissions ? <SetRow name="Permissions allowed" end={`${count(allowed)} of ${count(permissions)}`} /> : null}
      </SetRows>
    </SetCard>
  );
}

export function StatsPanel() {
  const [kept, setRange] = usePref<string>("stats", "30");
  const range = RANGES.find(([k]) => k === kept)?.[0] || "30";
  const L = useLoad<StatsQ>(queryUrl("/api/q/stats", { range, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }));
  // Another range keeps what's shown, paler, until its numbers come.
  const last = useRef<StatsQ | null>(null);
  if (L.data) last.current = L.data;
  const q = L.data || last.current;
  const total = q && TILES.some(([k]) => q.now[k] > 0);
  const spent = !!q && q.now.tokens > 0;
  // How much of the agent time these tokens are for, when it isn't nearly all.
  const part = spent && q.spend.counted < 0.95 ? Math.max(1, Math.round(q.spend.counted * 100)) : null;
  return (
    <div className={`cn-panel st-panel${q && !L.data && !L.error ? " is-old" : ""}`} aria-busy={L.loading}>
      <SetCard
        id="stats"
        title="Stats"
        acts={
          <span className="seg" role="group" aria-label="Range">
            {RANGES.map(([k, label]) => (
              <button key={k} type="button" className={range === k ? "is-on" : ""} aria-pressed={range === k} onClick={() => setRange(k)}>
                {label}
              </button>
            ))}
          </span>
        }
      >
        {L.error || !q ? (
          <p className="set-none">{L.error || "Loading…"}</p>
        ) : !total ? (
          <p className="set-none">{range === "all" ? "No threads yet." : `Nothing in the last ${range} days.`}</p>
        ) : (
          <dl className={spent ? "st-tiles is-eight" : "st-tiles"}>
            {[...TILES, ...(spent ? SPEND : [])].map(([k, label, show]) => (
              <div key={k}>
                <dt>{label}</dt>
                <dd>
                  <b>{show(q.now[k])}</b>
                  {k === "tokens" && part ? <small>For {part}% of agent time</small> : q.before?.[k] ? <small>Was {show(q.before[k])}</small> : null}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </SetCard>
      {total && !L.error ? (
        <>
          {q.now.worked > 0 ? (
            <SetCard id="agent-time" title={`Agent time by ${q.by}`}>
              <Bars bars={q.bars} by={q.by} label={`Agent time by ${q.by}`} of={(b) => b.worked / 3600e3} mark={(n) => `${count(n)} h`} value={(b) => hours(b.worked)} />
            </SetCard>
          ) : null}
          {spent ? (
            <SetCard id="tokens" title={`Tokens by ${q.by}`}>
              <Bars bars={q.bars} by={q.by} label={`Tokens by ${q.by}`} of={(b) => b.tokens} mark={tokens} value={(b) => (b.cost ? `${tokens(b.tokens)} · ${dollars(b.cost)}` : tokens(b.tokens))} />
            </SetCard>
          ) : null}
          {q.now.said > 0 ? (
            <SetCard id="clock" title="When you write">
              <Clock clock={q.clock} />
            </SetCard>
          ) : null}
          <div className="st-lists">
            <Shares id="by-agent" title="Agents" rows={worked(q.agents)} face />
            <Shares id="by-model" title="Models" rows={worked(q.models)} name={model} />
            <Shares id="by-workspace" title="Workspaces" rows={worked(q.workspaces)} />
            <Shares id="by-tokens" title="Tokens" rows={q.spend.models.map((r) => ({ ...r, n: r.tokens, value: `${tokens(r.tokens)} · ${r.cost === null ? "No price" : dollars(r.cost)}` }))} name={model} />
          </div>
          <Highlights q={q} />
        </>
      ) : null}
    </div>
  );
}
