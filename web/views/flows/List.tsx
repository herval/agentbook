// Flows: one list of everything that runs by itself or on demand. Each row leads with the last thing the flow found, in the
// flow's own words and with that result's date, however many runs since had nothing new; a flow whose last run failed is on
// top, and says why. A row opens onto the flow's runs, a day at a time. Above the list: what waits for you, and what runs now.
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { PipelineList } from "../../../plugin/shared/pipelines.ts";
import type { FlowResult, RunLine } from "../../../plugin/shared/run-words.ts";
import { Avatar } from "../../components/Avatar.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { Loading } from "../../components/Loading.tsx";
import { Menu } from "../../components/Menu.tsx";
import { ImportDialog } from "../../components/pipelines/Import.tsx";
import { RunButton, readyRow } from "../../components/pipelines/RunDialog.tsx";
import { located, placeFor, useRead } from "../../components/pipelines/data.ts";
import { loadAgentRoutines, restoreRoutine, routineWhereUrl, runRoutine } from "../../components/routines/routines.ts";
import { stoppable, StopButton } from "../../components/thread/Live.tsx";
import { post } from "../../lib/api.ts";
import { dur, hhmm } from "../../lib/format.ts";
import { useNow } from "../../lib/hooks.ts";
import { flowResultHref, flowRunsHref, pageHref, threadHref, useRoute } from "../../lib/route.ts";
import { threadRow, useApp } from "../../lib/store.ts";
import { useEntries, type Entry, type Starts } from "./entries.ts";
import { openHref } from "./open.ts";
import { atText, badText, daysOf, dateText, dayText, nextText, spanText, type DayItem } from "./words.ts";

/* ---------- which ones show ---------- */

type View = "all" | "needs" | "running" | "failed";
const failedNow = (x: Entry) => x.res?.last?.kind === "failed";
const VIEWS: [View, string, (x: Entry) => unknown][] = [
  ["all", "All", () => true],
  ["needs", "Needs you", (x) => x.active?.needs || x.row?.waiting],
  ["running", "Running", (x) => x.active && !x.active.needs],
  ["failed", "Failed this week", (x) => x.res?.week],
];
const STARTS: Record<Starts, string> = { schedule: "Schedule", watch: "Watch", demand: "On demand" };
type Group = "who" | "starts" | "place";
const GROUPS: [Group, string, (x: Entry) => string[]][] = [
  ["who", "Agent", (x) => x.who],
  ["starts", "Starts", (x) => [STARTS[x.starts]]],
  ["place", "For", (x) => (x.place ? [x.place] : [])],
];
type Picks = Record<Group, string[]>;
const fits = (x: Entry, picks: Picks) => GROUPS.every(([g, , of]) => !picks[g].length || of(x).some((v) => picks[g].includes(v)));
const words = (x: Entry) => [x.name, x.place, x.when, ...x.who, x.row?.what, x.graph?.path, x.res?.result?.text, x.res?.last?.text].join(" ").toLowerCase();

/* ---------- a run's words ---------- */

// Where a run left what it found. The dashboard is what the newest run made of it; an older run has a page of its own.
function lineHref(x: Entry, line: RunLine, newest = false): string {
  const rid = x.row?.r?.id;
  if (line.fpost) return `#/feed/posts/${encodeURIComponent(line.fpost)}`;
  if (line.page && newest) return pageHref(line.page);
  return line.post ? threadHref(line.post) : rid && line.id ? flowResultHref(rid, line.id) : x.href;
}
const Said = ({ x, line, newest, children }: { x: Entry; line: RunLine; newest?: boolean; children?: ReactNode }) => <a className="fw-go" href={lineHref(x, line, newest)}>{children || line.text}</a>;
const runsOf = (n: number) => `${n >= 1000 ? "1000+" : n} ${n === 1 ? "run" : "runs"}`;
const Bad = () => <span className="fw-x"><Icon name="x" /></span>;

// A row's result: its words, and the small line under them. `shown`: the run the words are of.
function result(x: Entry, view: View, now: number): { say: ReactNode; more: ReactNode[]; pic?: string; quiet?: boolean; shown?: string } {
  const res = x.res;
  if (!res?.last) return { say: x.state === "never" ? "Never approved" : x.row?.running || x.active ? "First run" : "No runs yet", more: [x.starts !== "demand" && x.when], quiet: true };
  const { last, result: found, week } = res;
  if (view === "failed" && week)
    return {
      say: <><Bad /><Said x={x} line={last}>{badText({ kind: "failed", text: week.why.join(", then ") }, week.n)}</Said></>,
      more: [spanText(week.from, week.to, now), week.since ? `Works since ${atText(week.since, now)}` : "No run since"],
    };
  if (last.kind === "failed") return { say: <><Bad /><Said x={x} line={last}>{badText(last)}</Said></>, more: [atText(last.at, now)], shown: last.id };
  const off = last.kind === "missed" && <em key="off">{`Missed ${atText(last.at, now).replace(/^(Today|Yesterday)/, (d) => d.toLowerCase())}: ${last.text}`}</em>;
  if (found)
    return {
      say: <Said x={x} line={found} newest={last.id === found.id || last.kind !== "new"} />, pic: found.pic, shown: found.id,
      more: [atText(found.at, now), found.missing && <em key="without">{/^\d/.test(found.missing) ? found.missing : `Without ${found.missing}`}</em>, res.quiet > 0 && `Nothing new in ${runsOf(res.quiet)} since`, off],
    };
  if (res.quiet) return { say: `Nothing new in ${runsOf(res.quiet)}`, more: [last.kind === "quiet" && last.text ? `${atText(last.at, now)}: ${last.text}` : atText(last.at, now), off], quiet: true };
  return { say: badText(last), more: [atText(last.at, now)], quiet: true, shown: last.id };
}

// An open flow: its runs, a day at a time.
function Runs({ x, shown, now }: { x: Entry; shown?: string; now: number }) {
  const { data, error, refresh } = useRead<{ runs: RunLine[] }>(`/api/flow-results?flow=${encodeURIComponent(x.row?.job ? `job:${x.row.actor}/${x.row.job.id}` : x.key)}`, undefined, true);
  const stamp = `${x.res?.last?.id}/${x.res?.last?.kind}/${x.res?.runs}`;
  const was = useRef(stamp);
  useEffect(() => {
    if (was.current !== stamp) refresh();
    was.current = stamp;
  }, [stamp]);
  const { days } = daysOf(data?.runs || [], shown);
  const line = ({ run, n, times, also }: DayItem) => {
    if (!times) return <p className={run.kind === "failed" || run.kind === "missed" ? `is-${run.kind}` : undefined}><Said x={x} line={run}>{badText(run, n)}</Said></p>;
    const some = times.slice(-24);
    const when = <>{some.map((t, i) => <span key={t.id || i}>{i > 0 && ", "}<Said x={x} line={t}>{hhmm(t.at)}</Said></span>)}{times.length > some.length && `, and ${times.length - some.length} earlier`}</>;
    return run.kind === "quiet" || also ? <p className="fw-when">{also ? "Also at " : "Nothing new at "}{when}</p> : <p><Said x={x} line={run} /> <span className="fw-when">{when}</span></p>;
  };
  const total = Math.max(x.res?.runs || 0, data?.runs.length || 0);
  return (
    <div className="fw-runs">
      {error && !data ? <div className="fw-day"><time /><div><p>{error} <button type="button" className="fw-again" onClick={refresh}>Retry</button></p></div></div> : !data && <Loading />}
      {days.map((d) => <div className="fw-day" key={d.key}><time>{dayText(d.at, now)}</time><div>{d.items.map((i) => <div key={`${i.run.kind}${i.run.id}${i.also || ""}`}>{line(i)}</div>)}</div></div>)}
      <div className="fw-foot"><span>{x.starts !== "demand" && x.when}</span>{total > 1 && <a href={flowRunsHref(x.key)}>All {total} runs</a>}</div>
    </div>
  );
}

/* ---------- rows ---------- */

const Face = ({ x }: { x: Entry }) =>
  x.face ? <Avatar agent={x.face} size="av--sm" /> : <span className="av av--sm flow-code"><Icon name={x.row?.r?.steps?.[0]?.kind === "decide" ? "branch" : "code"} /></span>;
const Name = ({ x }: { x: Entry }) => (
  <div className="fw-name">
    <a className="flow-title" href={x.href}><strong>{x.name}</strong></a>
    <small>{[x.place || x.who.join(", "), x.steps > 1 && `${x.steps} steps`].filter(Boolean).join(" · ")}</small>
  </div>
);
const Meta = ({ of }: { of: ReactNode[] }) => <div className="fw-meta">{of.filter(Boolean).map((m, i) => <span key={i}>{m}</span>)}</div>;

function RunIt({ x, list }: { x: Entry; list?: PipelineList }) {
  const [busy, setBusy] = useState(false);
  const { row, graph } = x;
  const r = row?.r;
  const w = graph && list?.workspaces.find((w) => w.id === x.workspace);
  const places = w ? located(w, w.checkouts) : [];
  const loc = graph && placeFor(graph, places);
  if (loc && !graph.archived) return <RunButton iconLabel={`Run · ${x.name}`} places={places} loc={loc} ready={(l) => readyRow(graph, l)} which={{ pipeline: graph.id, use: graph.live }} />;
  if (!(r ? r.archived || (r.live_v && r.every.kind !== "live") : row?.job && (!row.job.acts || row.job.acts.includes("run")) && !row.running)) return null;
  const [action, icon]: [string, IconName] = row.archived ? ["Restore", "history"] : r?.every.kind === "watch" ? ["Check now", "search"] : ["Run", "play"];
  const start = async () => {
    setBusy(true);
    try {
      if (row.archived) await restoreRoutine(r.id);
      else if (r) await runRoutine(r);
      else if ((await post(routineWhereUrl(row.actor, row.job.id), { action: "run" })).ok) await loadAgentRoutines();
    } finally { setBusy(false); }
  };
  return <button type="button" className="icon-btn" title={action} aria-label={`${action} · ${x.name}`} disabled={busy || (r?.running && !r.archived)} onClick={start}><Icon name={icon} /></button>;
}

function Row({ x, list, view, now, open, toggle }: { x: Entry; list?: PipelineList; view: View; now: number; open: boolean; toggle: () => void }) {
  const { say, more, pic, quiet, shown } = result(x, view, now);
  const w = x.row?.r?.watching;
  const next = x.state === "paused" || x.state === "never" ? "Paused" : x.state !== "next" ? "" : x.next ? nextText(x.next, now) : x.starts === "watch" ? "Watching" : x.starts === "demand" ? "On demand" : "";
  const opens = (x.res?.runs || 0) > 1 && x.state !== "archived";
  const press = (e: MouseEvent) => {
    if (opens && !(e.target as Element).closest("a, button, dialog") && !getSelection()?.toString()) toggle();
  };
  return (
    <article className="flow-entry" data-flow={x.key} data-bad={failedNow(x) || undefined}>
      <div className={`fw-row${opens ? " fw-row--opens" : ""}`} onClick={press}>
        <Face x={x} />
        <Name x={x} />
        <div className={`fw-res${quiet ? " is-quiet" : ""}`}>
          {pic && <img src={pic} alt="" loading="lazy" />}
          <div>
            <p>{say}</p>
            <Meta of={[...more, (w?.paused || w?.error) && <em key="watch">{w.paused ? `Paused: ${w.paused}` : `Couldn’t check: ${w.error}`}</em>,
              next && <i key="next" className="fw-next-in">{x.next && x.state === "next" ? `Next ${next.replace(/^To/, "to")}` : next}</i>,
              opens && <button key="runs" type="button" className="fw-more" aria-expanded={open} aria-label={`Runs · ${x.name}`} onClick={toggle}>Runs <Icon name="caret" /></button>]} />
          </div>
        </div>
        <span className="fw-next" title={x.when}>{next}</span>
        <div className="flow-act"><RunIt x={x} list={list} /></div>
      </div>
      {open && opens && <Runs x={x} shown={shown} now={now} />}
    </article>
  );
}

// What a flow asks: a version to review, or what its run waits for.
function Asking({ x, now }: { x: Entry; now: number }) {
  const { active } = x;
  const step = active?.needs ? active.step : undefined;
  const asked = useApp((s) => active?.needs && s.data?.questions?.find((q) => !q.answered && (q.post === active.post || q.post === step?.post))?.title);
  const r = x.row?.r;
  const [say, since, button, href] = active?.needs
    ? [asked || (step ? `Waiting at ${step.name}` : "Waiting for your answer"), active.at, "Answer", openHref(active)]
    : [r?.live_v ? r.waiting.summary || `Version ${r.waiting.v}` : "Not started yet", r?.waiting?.at, "Review", x.href];
  return (
    <article className="fw-row fw-row--ask" data-flow={x.key}>
      <Face x={x} />
      <Name x={x} />
      <div className="fw-res"><div><p>{say}</p><Meta of={[since && `Since ${dayText(since, now) === "Today" ? hhmm(since) : dateText(since, now)}`, !active?.needs && x.when]} /></div></div>
      <a className="btn btn--dark" href={href}>{button}</a>
    </article>
  );
}
function Going({ x, now }: { x: Entry; now: number }) {
  const active = x.active!;
  const s = useApp((st) => (active.post ? threadRow(active.post, st) : undefined));
  const { step } = active;
  return (
    <article className="fw-row" data-flow={x.key}>
      <Face x={x} />
      <Name x={x} />
      <div className="fw-res"><div>
        <p><a className="fw-go" href={openHref(active)}>{step ? `Step ${step.n} of ${step.of}: ${step.name}` : active.item || s?.doing || `Started ${atText(active.at, now).replace(/^To/, "to")}`}</a></p>
        {step && <div className="fw-steps" aria-hidden="true">{Array.from({ length: step.of }, (_, i) => <i key={i} data-at={i + 1 < step.n ? "done" : i + 1 === step.n ? "now" : undefined} />)}</div>}
      </div></div>
      <span className="fw-next fw-next--time">{dur(Math.max(0, now - Date.parse(active.at)))}</span>
      <div className="flow-act">{s && stoppable(s) && <StopButton s={s} className="icon-btn fw-stop" />}</div>
    </article>
  );
}

function Fold({ name, n, start, children }: { name: string; n: number; start?: boolean; children: ReactNode }) {
  const [open, set] = useState(!!start);
  if (!n) return null;
  return <section aria-label={name}>
    <h2><button type="button" aria-expanded={open} onClick={() => set(!open)}><Icon name="caret" />{name} <i>{n}</i></button></h2>
    {open && <div className="card flow-list">{children}</div>}
  </section>;
}

/* ---------- the page ---------- */

const startsIn = (s: string | null | undefined): View => (s === "needs" || s === "failed" ? s : s === "ongoing" || s === "running" ? "running" : "all");
// Failed first, then the newest result, then the ones that haven't found anything, then the ones that never ran.
const rank = ({ res }: Entry) => `${res?.last?.kind === "failed" ? 3 : res?.result ? 2 : res?.last ? 1 : 0}${(res?.last?.kind === "failed" ? res.last : res?.result || res?.last)?.at || ""}`;

export function FlowList({ list, error, refresh }: { list?: PipelineList; error?: string; refresh: () => void }) {
  const route = useRoute();
  const { entries, reading, error: unread, refresh: again, ready } = useEntries(list, { results: true });
  const [view, setView] = useState<View>(startsIn(route.status));
  const [picks, setPicks] = useState<Picks>({ who: [], starts: route.status === "manual" ? [STARTS.demand] : route.status === "watch" ? [STARTS.watch] : route.status === "time" ? [STARTS.schedule] : [], place: [] });
  const [query, search] = useState("");
  const [finding, find] = useState(false);
  const [importing, setImporting] = useState(false);
  const [opened, setOpened] = useState<string[]>(route.arg ? [route.arg] : []);
  const now = useNow(30e3);
  const workspaces = list?.workspaces || [];
  const canonical = workspaces.filter((w) => w.same === w.id);
  // A link to one workspace's flows.
  const [only, setOnly] = useState(route.workspace || "");
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (finding) box.current?.focus();
  }, [finding]);

  const q = query.trim().toLowerCase();
  const here = entries.filter((x) => (!only || x.workspace === only) && (!route.arg || x.key === route.arg));
  const live = here.filter((x) => x.state !== "archived");
  const pool = live.filter((x) => fits(x, picks) && (!q || words(x).includes(q)));
  const [, , shows] = VIEWS.find(([v]) => v === view)!;
  const shown = pool.filter(shows).sort((a, b) => rank(b).localeCompare(rank(a)) || a.name.localeCompare(b.name));
  const gone = here.filter((x) => x.state === "archived" && fits(x, picks) && (!q || words(x).includes(q))).sort((a, b) => a.name.localeCompare(b.name));
  // Folds are for the whole list: what's looked for shows wherever it is.
  const flat = view !== "all" || !!q || !!route.arg;
  const table = view === "needs" || view === "running" ? [] : shown.filter((x) => x.state !== "new" && (flat || x.state === "next"));
  const asks = view === "all" || view === "needs" ? shown.filter(VIEWS[1][2]) : [];
  const going = view === "all" || view === "running" ? shown.filter(VIEWS[2][2]) : [];
  const flip = (g: Group, v: string) => setPicks((p) => ({ ...p, [g]: p[g].includes(v) ? p[g].filter((x) => x !== v) : [...p[g], v] }));
  const rows = (xs: Entry[]) => xs.map((x) => <Row key={x.key} x={x} list={list} view={view} now={now} open={opened.includes(x.key)} toggle={() => setOpened((o) => (o.includes(x.key) ? o.filter((k) => k !== x.key) : [...o, x.key]))} />);
  const loading = (!list && !error) || reading || !ready;
  const fold = (name: string, xs: Entry[], start = false) => <Fold key={`${name}${start}`} name={name} n={xs.length} start={start}>{rows(xs)}</Fold>;
  const ws = only && workspaces.find((w) => w.id === only);

  return <section className="flow-library fw pipes" aria-label="Flows">
    <div className="flow-head">
      <h1>Flows</h1>
      {!!canonical.length && <button className="btn btn--line" type="button" onClick={() => setImporting(true)}><Icon name="download" />Import</button>}
      <a className="btn btn--dark" href={`#/flows/new${only ? `?workspace=${encodeURIComponent(only)}` : ""}`}><Icon name="plus" />New</a>
    </div>
    <div className={`fw-bar${finding || query ? " is-finding" : ""}`}>
      {VIEWS.map(([v, name, of]) => <button key={v} type="button" className={`fw-chip fw-chip--${v}`} aria-pressed={view === v} onClick={() => setView(v)}>{name} <i data-n={pool.filter(of).length}>{pool.filter(of).length}</i></button>)}
      <Menu className="fw-filter" menuClass="fb-menu fw-menu" label="Filter" button={<><Icon name="filter" /><span>Filter</span></>}>
        {GROUPS.map(([g, name, of]) => {
          const values = [...new Set(live.flatMap(of))].sort((a, b) => a.localeCompare(b));
          return !!values.length && <div key={g} role="group" aria-label={name}><h3>{name}</h3>
            {values.map((v) => <button key={v} type="button" role="menuitemcheckbox" aria-checked={picks[g].includes(v)} onClick={() => flip(g, v)}>
              <span className="fw-tick">{picks[g].includes(v) && <Icon name="check" />}</span>{v}<i>{live.filter((x) => of(x).includes(v)).length}</i></button>)}
          </div>;
        })}
      </Menu>
      {ws && <button type="button" className="fw-chip" aria-label={`Remove ${ws.name}`} onClick={() => setOnly("")}>{ws.name} <Icon name="x" /></button>}
      {GROUPS.flatMap(([g]) => picks[g].map((v) => <button key={g + v} type="button" className="fw-chip" aria-label={`Remove ${v}`} onClick={() => flip(g, v)}>{v} <Icon name="x" /></button>))}
      <label className="fw-find" onClick={() => find(true)}><Icon name="search" /><input ref={box} type="search" placeholder="Search" aria-label="Search flows" value={query} onChange={(e) => search(e.target.value)} onBlur={() => !query && find(false)} /></label>
    </div>
    {(error || unread) && <div className="flow-gap">{error || unread} <button type="button" className="btn btn--line" onClick={() => { refresh(); again(); }}>Retry</button></div>}
    {!!asks.length && <section aria-label="Needs you"><h2>Needs you <i>{asks.length}</i></h2><div className="card flow-list fw-sun">{asks.map((x) => <Asking key={x.key} x={x} now={now} />)}</div></section>}
    {!!going.length && <section aria-label="Running"><h2>Running <i>{going.length}</i></h2><div className="card flow-list">{going.map((x) => <Going key={x.key} x={x} now={now} />)}</div></section>}
    {!!table.length && <section aria-label={view === "failed" ? "Failed this week" : "All flows"}>
      <div className="fw-heads" aria-hidden="true"><span>Flow</span><span>{view === "failed" ? "What failed" : "Last result"}</span><span>Next run</span></div>
      <div className="card flow-list">{rows(table)}</div>
    </section>}
    {loading ? <Loading /> : !asks.length && !going.length && !table.length && (flat || !pool.length) && !gone.length && <p className="flow-empty">{here.length ? "No flows match." : "No flows yet."}</p>}
    {!flat && fold("Finished", shown.filter((x) => x.state === "finished"))}
    {!flat && fold("Paused", shown.filter((x) => x.state === "paused" || x.state === "never"), route.status === "off")}
    {view === "all" && fold("Archived", gone, route.status === "archived" || !!q)}
    {importing && <ImportDialog workspaces={workspaces} onClose={() => setImporting(false)} done={refresh} />}
  </section>;
}
