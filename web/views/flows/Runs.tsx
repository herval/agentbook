// Page each owner independently. A late response or an offline checkout never advances a different cursor.
import { useEffect, useRef, useState } from "react";
import type { OpenFlowRun } from "../../../plugin/shared/api.ts";
import type { PipelineList, PipelineRun, PipelineRuns } from "../../../plugin/shared/pipelines.ts";
import type { RunLine } from "../../../plugin/shared/run-words.ts";
import type { RoutineRun } from "../../../plugin/shared/types.ts";
import { Loading } from "../../components/Loading.tsx";
import { Icon } from "../../components/Icon.tsx";
import { labels, runsOn, useRead, useReads } from "../../components/pipelines/data.ts";
import { routineWhereUrl } from "../../components/routines/routines.ts";
import { dayTime, dur, fileSize } from "../../lib/format.ts";
import { flowResultHref, flowRunsHref, jobHref, pipelinesHref, routineHref, threadHref, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { CronJob } from "../../lib/types.ts";
import type { Entry } from "./entries.ts";
import { definitionKey, openHref } from "./open.ts";
import { reasonsFor } from "../../../plugin/shared/flow-values.ts";
import { ResultActions } from "./ResultActions.tsx";

// `told`: what it came to, in the words the list has (plugin/shared/run-words.ts). None from a page on an older agentbook.
type Run = RoutineRun & { told?: Pick<RunLine, "kind" | "text" | "missing"> };
type RoutinePage = { runs: Run[]; next: string; missing?: string[] };
type Result = { key: string; name: string; at: string; href: string; state: string; message?: string; meta: string[]; provider?: string };
type Page = { runs: Result[]; next?: string; gaps?: string[] };
type Source = { key: string; url: string; parse: (data: unknown, offset: string) => Page; param?: string };
const stateOf = (r: RoutineRun) => r.status ? labels[r.status] : r.queued ? "Queued" : r.pending ? "Running" : r.unknown ? "Unknown" : r.skipped ? "Skipped" : !r.ok ? "Failed" : r.lid || r.post ? "Started" : "Completed";
const State = ({ text }: { text: string }) => <span className="flow-status" data-state={text}>{text}</span>;
const saidOf = ({ told }: Run) => told && (told.kind === "quiet" ? `Nothing new${told.text ? `: ${told.text}` : ""}` : told.kind === "running" || told.kind === "needs" ? "" : [told.text, told.missing && (/^\d/.test(told.missing) ? told.missing : `Without ${told.missing}`)].filter(Boolean).join(" · "));
const cause = (r: RoutineRun) => ({ schedule: "Scheduled", now: "Manual", manual: "Manual", watch: "Watch", refresh: "New version", "catch-up": "Catch-up" })[r.why] || r.why;
const sourceKey = (x: OpenFlowRun) => [definitionKey(x), x.source === "pipeline" && x.machine || "", x.id].join("/");

export function Runs({ entries, list, open, workspace, filter, query }: {
  entries: Entry[]; list?: PipelineList; open: OpenFlowRun[]; workspace: string; filter: string; query: string;
}) {
  const route = useRoute();
  const only = new Map(entries.map((x) => [x.key, x]));
  const sources: Source[] = [];
  const locations = list?.workspaces.filter((w) => w.id === w.same && (!workspace || workspace === w.same)).flatMap((w) => w.checkouts) || [];
  if (!workspace) locations.push(...(list?.machines || []));
  const off = new Set<string>();
  const unavailable = new Set<string>();
  const live = useApp((s) => s.data?.flow_runs);
  const activeOnly = filter === "ongoing" || filter === "needs";
  const loose = !route.arg && !filter;
  if (!activeOnly && entries.some((x) => x.row?.r)) {
    const rid = route.arg && only.get(route.arg)?.row?.r?.id;
    const peers = new Set<string>();
    for (const { row } of entries) {
      if (row?.r?.historyOn) peers.add(row.r.historyOn);
      if (row?.r?.historyOn === null) unavailable.add(`${row.r.name} · History unavailable.`);
    }
    // Prefer the source's outcome over an older synced copy of the same id.
    for (const source of [...peers, ""]) sources.push({
      key: source || "Flows", url: `/api/flow-runs?${new URLSearchParams({ routine: rid || "", ...(source ? { source } : {}) })}`,
      parse: ({ runs, next, missing = [] }: RoutinePage) => ({ next, gaps: missing.flatMap((id) => {
        const x = only.get(`rt:${id}`);
        return x ? [`${x.name} · History unavailable on ${source}.`] : [];
      }), runs: runs.flatMap((r) => {
        const x = only.get(`rt:${r.routine}`);
        if (!x) return [];
        return [{ key: `${x.key}//${r.id}`, name: x.name, at: r.at, href: r.status && r.post ? threadHref(r.post) : flowResultHref(r.routine, r.id), state: stateOf(r),
          message: saidOf(r) || r.skipped || r.error || r.summary || r.item?.title, meta: [cause(r), r.item?.key, `v${r.v}`, r.queued || r.machine, r.step] }];
      }) }),
    });
  }
  if (!activeOnly && (!route.arg || only.get(route.arg)?.graph)) {
    for (const l of locations) if (!l.online) off.add(l.machine);
    for (const machine of new Set(locations.filter((s) => s.online).map((s) => s.machine))) {
      sources.push({ key: machine, url: runsOn(machine, { workspace: "" }) + "&history=1",
        parse: ({ runs, next, unread }: PipelineRuns) => ({ next, gaps: unread?.map((x) => `${x.machine} · ${x.error}`), runs: runs.flatMap((r) => {
          if (r.pipeline?.startsWith("routine:")) return [];
          const def = `pipeline:${r.pipeline || r.path}`;
          if ((!loose || workspace) && !only.has(def)) return [];
          const known = locations.some((l) => l.machine === machine && l.folder === r.folder);
          const href = r.thread ? threadHref(r.thread) : known && !r.noStart ? pipelinesHref({ workspace: r.workspace, machine, folder: r.folder, run: r.id }) :
            `#/flows?view=result&${new URLSearchParams({ machine, id: r.id })}`;
          return [{ key: `${def}/${machine}/${r.id}`, name: r.name, at: r.started, href, state: labels[r.status], message: r.noStart || r.input,
            meta: [machine, r.automation ? "Scheduled" : "Manual", r.v ? `v${r.v}` : r.revision?.slice(0, 8), r.step] }];
        }) }) });
    }
  }
  for (const x of entries) {
    const row = x.row;
    if (activeOnly || !row?.job || row.job.group === "loop") continue;
    const job = row.job.id;
    const source = row.job.source;
    sources.push({ key: x.name, url: routineWhereUrl(row.actor, job) + (source ? "?history=" + encodeURIComponent(source) : ""), param: source ? "before" : "offset",
      parse: ({ runs = [], more, next, error, total, available, offline }: CronJob, offset) => ({
        gaps: error ? [`${x.name} · ${error}`] : offline ? [`${x.name} · Offline`] : !more && total > (available ?? Number(offset.split("/", 1)[0]) + runs.length) ? [`${x.name} · Older sessions unavailable.`] : [],
        next: next ?? (more && runs.length ? String(Number(offset) + runs.length) : ""),
        runs: runs.map((r) => ({ key: `${x.key}//${r.id}`, provider: x.key, name: x.name, at: r.at,
          href: r.post ? threadHref(r.post) : jobHref(row.actor, job, r.id),
          state: r.status === "running" ? "Running" : r.status === "skipped" ? "Skipped" : r.error || r.status === "error" ? "Failed" : r.status === "ok" ? "Completed" : r.status || "Unknown",
          message: r.error || r.summary, meta: [x.place || x.who[0], r.took != null && dur(r.took)] })),
      }) });
  }
  const overlay = open.filter((x) => (only.has(definitionKey(x)) || (!route.arg && !workspace && (!filter || activeOnly))) && (filter !== "needs" || x.needs))
    .map((x) => ({ key: sourceKey(x), provider: x.source === "provider" ? x.flow : undefined, name: x.name, at: x.at, href: openHref(x), state: x.needs ? "Needs you" : "Running", meta: [x.machine, x.source === "routine" && x.item] }));
  const gaps = [...off].map((m) => {
    const last = live?.find((x) => x.offline && x.machine === m);
    return `${m} is offline.${last ? ` ${last.name} · ${dayTime(last.at)}` : ""}`;
  });
  const sizes = loose && !query && !workspace ? [
    { label: "Page", url: "/api/flow-runs?storage=1" },
    ...[...new Set(locations.map((s) => s.machine))].map((label) => ({ label, url: runsOn(label, { workspace: "" }) + "&history=1&storage=1" })),
  ] : [];
  return <Pages sources={sources} query={query} overlay={overlay} offline={[...unavailable, ...gaps]} failed={filter === "failed"} sizes={sizes} />;
}

type Size = { label: string; url: string };
function Sizes({ sizes, provider }: { sizes: Size[]; provider: number }) {
  const [expanded, set] = useState(false);
  const { answers } = useReads<{ bytes: number }>(expanded ? sizes.map((s) => s.url) : []);
  return <details className="flow-sizes" onToggle={(e) => set(e.currentTarget.open)}>
    <summary>Run data</summary>
    <dl>
      {sizes.map(({ label, url }, i) => <div key={url}><dt>{label}</dt>
        <dd>{answers[i]?.error || (answers[i]?.data ? fileSize(answers[i].data.bytes) : "Loading…")}</dd></div>)}
      {provider > 0 && <div><dt>Provider results</dt><dd>{fileSize(provider)}</dd></div>}
    </dl>
  </details>;
}

function Pages({ sources, query, overlay, offline, failed, sizes }: { sources: Source[]; query: string; overlay: Result[]; offline: string[]; failed: boolean; sizes: Size[] }) {
  const [cursors, set] = useState<Record<string, string[]>>({});
  const requests = sources.flatMap((s) => ["", ...(cursors[s.url] || [])].map((cursor, index) => {
    const url = new URL(s.url, location.origin);
    if (cursor) url.searchParams.set(s.param || "before", cursor);
    return { s, cursor, index, url: url.pathname + url.search };
  }));
  const { answers, loading, refresh } = useReads<unknown>(requests.map((p) => p.url), undefined, false, true);
  const [version, setVersion] = useState("");
  const marker = JSON.stringify(overlay.map((x) => [x.key, x.state]));
  useEffect(() => {
    if (version && version !== marker) refresh();
    setVersion(marker);
  }, [marker]);
  const all = new Map<string, Result>();
  const gaps = new Set(offline);
  const more: Record<string, string> = {};
  const shifted: Record<string, string[]> = {};
  let provider = 0;
  for (const [i, answer] of answers.entries()) {
    const { s, cursor, index } = requests[i];
    if (answer?.error) gaps.add(`${s.key} · ${answer.error}`);
    if (!answer?.data) continue;
    if (!cursor) provider += Number((answer.data as { bytes?: number }).bytes || 0);
    const page = s.parse(answer.data, cursor);
    // A refreshed head can push the old boundary row off the first page.
    // Follow the new continuation to the same depth, one source at a time.
    const before = cursors[s.url];
    if (!answer.error && before?.[index] && before[index] !== page.next && !shifted[s.url]) {
      shifted[s.url] = page.next && !before.includes(page.next)
        ? before.with(index, page.next)
        : before.slice(0, index);
    }
    for (const x of page.runs) if (!all.has(x.key)) all.set(x.key, x);
    for (const g of page.gaps || []) gaps.add(g);
    if (page.next && !cursors[s.url]?.includes(page.next) && cursor === (cursors[s.url]?.at(-1) || "")) more[s.url] = page.next;
  }
  const changing = Object.keys(shifted).length > 0;
  useEffect(() => {
    if (!loading && changing) set((was) => ({ ...was, ...shifted }));
  }, [loading, JSON.stringify(shifted)]);
  for (const x of overlay) {
    // Repeated reports may share a conversation. Only the occurrence is unique.
    const candidates = x.provider ? [...all.values()].filter((r) => r.provider === x.provider && r.at === x.at) : [];
    const match = all.get(x.key) || (candidates.length === 1 && candidates[0]);
    if (match) all.set(match.key, { ...match, state: x.state, href: x.provider ? match.href : x.href });
    else all.set(x.key, x);
  }
  const counts = new Map<string, number>();
  for (const x of all.values()) counts.set(x.name, (counts.get(x.name) || 0) + 1);
  const short = (x: Result) => counts.get(x.name) > 1 ? "#" + x.key.slice(-5) : "";
  const rows = [...all.values()].filter((x) => (!failed || x.state === "Failed") && [x.name, short(x), x.message, x.state, ...x.meta].join(" ").toLowerCase().includes(query))
    .sort((a, b) => Number(b.state === "Needs you") - Number(a.state === "Needs you") || b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
  const next = () => set((was) => {
    const copy = { ...was };
    for (const [k, c] of Object.entries(more)) if (!copy[k]?.includes(c)) copy[k] = [...(copy[k] || []), c];
    return copy;
  });
  const end = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!end.current || loading || changing || !rows.length) return;
    const observer = new IntersectionObserver(([change]) => { if (change.isIntersecting) next(); });
    observer.observe(end.current);
    return () => observer.disconnect();
  }, [loading, changing, rows.length, JSON.stringify(more)]);
  return <>
    {!!gaps.size && <div className="flow-gap"><div>{[...gaps].map((g) => <div key={g}>{g}</div>)}</div><button className="btn btn--line" onClick={refresh}>Retry</button></div>}
    <div className="card flow-list">
      {rows.map((x) => <a className="flow-run" key={x.key} href={x.href}>
        <span className="flow-title">
          <strong>{x.name}</strong>
          {x.message && <span>{x.message}</span>}
          <small>{[short(x), dayTime(x.at), ...x.meta].filter(Boolean).join(" · ")}</small>
        </span>
        <State text={x.state} /><Icon name="next" />
      </a>)}
      {loading ? <Loading /> : !rows.length && <p className="flow-empty">{query ? "No matching runs." : "No runs yet."}</p>}
    </div>
    {!!Object.keys(more).length && <button className="btn btn--line" ref={end} onClick={next} disabled={loading || changing}>Older runs</button>}
    {!!sizes.length && !!rows.length && <Sizes sizes={sizes} provider={provider} />}
  </>;
}

// Read-only evidence for a legacy run whose original workspace is gone.
export function PreviousRun({ machine, id }: { machine: string; id: string }) {
  const { data, error } = useRead<{ run: PipelineRun }>(`/api/pipeline-runs?${new URLSearchParams({ machine, id, history: "1" })}`);
  const r = data?.run;
  return <div className="flow-library pipes">
    <p className="crumbs"><a href={flowRunsHref()}>Runs</a><span className="sep">/</span>{machine}</p>
    {!r ? <p>{error || "Loading…"}</p> : <section className="card flow-evidence">
      <header><h2>{r.name}</h2><State text={labels[r.status]} /></header>
      <p>{dayTime(r.started)}</p>
      {r.visits.map((v, i) => <div key={i}>
        <strong>{r.definition.graph.stages.find((s) => s.id === v.stage)?.name || v.stage}</strong>
        {v.result && <p>{v.result}</p>}
        {v.post && <a href={threadHref(v.post)}>Open thread</a>}
      </div>)}
      {r.error && <p>{r.error}</p>}
      <ResultActions key={r.id} name={r.name} at={r.started} status={labels[r.status]} why={reasonsFor(r)} count={r.visits.length} />
    </section>}
  </div>;
}

export function ResultPage({ id, run, name }: { id: string; run: string; name: string }) {
  const url = `/api/flow-runs?${new URLSearchParams({ routine: id, id: run })}`;
  const { data, error } = useRead<RoutinePage>(url, (p) => p.runs[0]?.pending ? 2500 : 0);
  const x = data?.runs[0];
  return <div className="flow-library pipes">
    <p className="crumbs"><a href="#/flows">Flows</a><span className="sep">/</span><a href={routineHref(id)}>{name}</a><span className="sep">/</span><a href={flowRunsHref(`rt:${id}`)}>Runs</a></p>
    {!x ? <div className="card flow-empty">{error || (data ? "Run unavailable." : "Loading…")}</div> :
      <section className="card flow-evidence">
        <header><h2>{name}</h2><State text={stateOf(x)} /></header>
        <p className="muted">{[dayTime(x.at), cause(x), `v${x.v}`, x.queued, !x.pending && dur(x.ms)].filter(Boolean).join(" · ")}</p>
        {x.item && <p>{x.item.key} · {x.item.title}</p>}
        {x.post && <a className="btn btn--line" href={threadHref(x.post)}>Open thread</a>}
        {x.summary && <p>{x.summary}</p>}
        {(x.skipped || x.error) && <p>{x.skipped || x.error}</p>}
        {!!x.changed?.length && <p>Updated {x.changed.join(", ")}</p>}
        {x.log && <details><summary>Log</summary><pre>{x.log}</pre></details>}
        <ResultActions key={x.id} name={name} at={x.at} status={stateOf(x)} run={x} summary={x.summary} />
      </section>}
  </div>;
}
