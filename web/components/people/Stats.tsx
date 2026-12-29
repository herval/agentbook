// Settings › Stats (server/stats.ts): what your agents and you did in the last 7 or 30 days, or in all time: totals,
// each with what the same number of days before had, a picture of every thread (Rings.tsx), how long agents worked and
// the tokens they used by day, when you write, which agents, models and workspaces took the time, what the tokens come
// to at API prices (by model and by workspace), and the highlights.
import { useRef } from "react";
import type { CSSProperties } from "react";
import { queryUrl } from "../../../plugin/shared/api.ts";
import type { StatsQ, StatsRange, StatsShare, StatsTotals } from "../../../plugin/shared/api.ts";
import { dur, model, plural } from "../../lib/format.ts";
import { useLoad, usePref } from "../../lib/hooks.ts";
import { threadHref } from "../../lib/route.ts";
import { Avatar } from "../Avatar.tsx";
import { Rings } from "./Rings.tsx";
import { SetCard, SetRow, SetRows } from "./SetRows.tsx";
import { Bars, Plot, count, date } from "./StatsPlot.tsx";

const RANGES: [StatsRange, string][] = [
  ["7", "7 days"],
  ["30", "30 days"],
  ["all", "All time"],
];
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const HOURS = 24;

// How long agents worked: "1,071 h", "7.4 h", "42 min", "< 1 min".
function hours(ms: number): string {
  const h = ms / 3600e3;
  return h >= 9.95 ? `${count(Math.round(h))} h` : h >= 1 ? `${h.toFixed(1).replace(/\.0$/, "")} h` : ms > 0 && ms < 60e3 ? "< 1 min" : `${Math.round(ms / 60e3)} min`;
}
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
      {L.error ? null : <Rings range={range} n={total ? q.now.threads : 0} />}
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
