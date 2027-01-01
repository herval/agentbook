import { useState } from "react";
import type { PipelineList, PipelineRow } from "../../../plugin/shared/pipelines.ts";
import type { OpenFlowRun } from "../../../plugin/shared/api.ts";
import { Shell } from "../../components/Shell.tsx";
import { Avatar, YouAvatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Loading } from "../../components/Loading.tsx";
import { Pipelines } from "../../components/pipelines/Pipelines.tsx";
import { ImportDialog } from "../../components/pipelines/Import.tsx";
import { RunButton, readyRow } from "../../components/pipelines/RunDialog.tsx";
import { doerOf } from "../../components/pipelines/who.tsx";
import { LIST, labels, located, pipelineAt, placeFor, useRead } from "../../components/pipelines/data.ts";
import { whenText } from "../../components/pipelines/when.ts";
import { useRoutineRows } from "../../components/routines/parts.tsx";
import { loadAgentRoutines, restoreRoutine, routineAgent, routineWhereUrl, runRoutine, type RoutineListRow } from "../../components/routines/routines.ts";
import { agentOf, useApp } from "../../lib/store.ts";
import { post } from "../../lib/api.ts";
import { agoText } from "../../lib/format.ts";
import { flowResultHref, flowRunsHref, threadHref, useRoute } from "../../lib/route.ts";
import { definitionKey, openHref, useOpenFlows } from "./open.ts";
import { PreviousRun, Runs } from "./Runs.tsx";
import { NewFlow } from "./NewFlow.tsx";
import "./flows.css";

export type Entry = {
  key: string; name: string; href: string; when: string; source: string; workspace?: string;
  tags: string[]; active?: OpenFlowRun; row?: RoutineListRow; graph?: PipelineRow;
  result?: { at: string; state: string; href: string };
};

const filters = [
  ["", "All flows"], ["needs", "Needs you"], ["ongoing", "Ongoing"], ["manual", "On demand"],
  ["time", "Scheduled"], ["watch", "Watching"], ["one", "One step"], ["multi", "Multiple steps"],
  ["code", "Code only"], ["off", "Paused"], ["failed", "Failed"], ["external", "External"],
  ["cowork", "Claude Desktop"], ["openclaw", "OpenClaw"], ["archived", "Archived"],
];

export function Flows() {
  const route = useRoute();
  const { data, error, refresh } = useRead<PipelineList>(LIST + "?flows", () => 0, true);
  const detail = !!route.pipeline?.pipeline;
  return <Shell className="shell flow-shell">
    {route.tab === "result" ? <PreviousRun machine={route.filters.machine} id={route.filters.id} /> :
      detail ? <Pipelines /> : route.id === "new" ? <NewFlow list={data} /> :
      <Library key={JSON.stringify([route.arg, route.tab, route.status])} list={data} error={error} refresh={refresh} />}
  </Shell>;
}

function Library({ list, error, refresh }: { list?: PipelineList; error?: string; refresh: () => void }) {
  const route = useRoute();
  const { rows, gone, reading } = useRoutineRows(route.tab === "runs");
  const open = useOpenFlows();
  const [filter, setFilter] = useState(route.status || "");
  const [query, search] = useState("");
  const [workspace, setWorkspace] = useState(route.workspace || "");
  const [importing, setImporting] = useState(false);
  const history = route.tab === "runs";
  const q = query.trim().toLowerCase();
  const workspaces = list?.workspaces || [];
  const all: Entry[] = [...rows, ...gone].map((row) => {
    const { r, job } = row;
    const key = row.key;
    const active = open.find((x) => definitionKey(x) === key);
    const watch = r?.every?.kind === "watch";
    const code = r?.steps ? r.steps.every((s) => s.kind === "code") : r?.kind === "code";
    const w = r?.root && workspaces.find((w) => w.same === w.id && w.checkouts.some((c) => c.root === r.root));
    const actor = row.actor && agentOf(row.actor);
    const source = job ? [row.tag, !job.place?.cowork && actor?.name !== row.tag && actor?.name].filter(Boolean).join(" · ") : [code && "Code", w?.name].filter(Boolean).join(" · ");
    const last = row.last;
    const result = last && { at: last.at, state: r?.last?.status ? labels[r.last.status] : r?.last?.unknown ? "Unknown" : last.skipped ? "Skipped" : last.ok ? (code || job ? "Completed" : "Started") : "Failed",
      href: r?.last?.post ? threadHref(r.last.post) : r?.last?.id ? flowResultHref(r.id, r.last.id) : row.href };
    return { row, key, href: row.href, name: row.name, result, active, source, workspace: w?.id,
      when: row.archived ? "Archived" : row.off ? "Paused" : row.manual ? "On demand" : watch ? `Watching ${r.watching?.connector_name || r.watch?.source || "matches"}` : row.when,
      tags: [r?.steps?.length > 1 ? "multi" : "one", (row.waiting || active?.needs) && "needs", row.off && "off", row.archived && "archived", row.manual ? "manual" : watch ? "watch" : "time",
        job && "external", job?.place?.cowork && "cowork", actor?.kind, code && "code", row.failing && "failed"] };
  });
  for (const p of list?.pipelines || []) {
    const key = `pipeline:${p.id}`;
    const w = workspaces.find((w) => w.id === p.workspace);
    const active = open.find((x) => definitionKey(x) === key);
    const last = p.last;
    const times = [...new Set(p.on.flatMap((s) => s.crons))];
    all.push({ key, graph: p, href: pipelineAt(p.id), name: p.name, source: w?.name, workspace: w?.id, active,
      when: p.archived ? "Archived" : times.length ? whenText(times) : "On demand",
      tags: [p.archived && "archived", times.length ? "time" : "manual", p.steps.length > 1 || p.steps.some((s) => s.gates.length) ? "multi" : "one", last?.status],
      result: last && { at: last.updated, state: labels[last.status], href: threadHref(last.thread) } });
  }
  for (const x of all) {
    if (x.active) x.tags.push("ongoing", x.active.needs && "needs");
    if (x.result?.state === "Failed") x.tags.push("failed");
  }
  const current = all.find((x) => x.key === route.arg);
  const rank = (x: Entry) => x.tags.includes("needs") ? 0 : x.active ? 1 : x.tags.includes("failed") ? 2 : x.tags.includes("off") ? 4 : 3;
  const matching = all.filter((x) => (!workspace || x.workspace === workspace) && (!route.arg || x.key === route.arg) &&
    (history || x.tags.includes("archived") === (filter === "archived")) && (!filter || (history && ["needs", "ongoing", "failed"].includes(filter)) || x.tags.includes(filter)) &&
    (history || [x.name, x.source, x.when, x.row?.what, x.graph?.path, ...x.tags].join(" ").toLowerCase().includes(q)))
    .sort((a, b) => rank(a) - rank(b) || (b.result?.at || "").localeCompare(a.result?.at || "") || a.name.localeCompare(b.name));
  const canonical = workspaces.filter((w) => w.same === w.id);
  return <section className="flow-library pipes" aria-label="Flows">
    <div className="flow-head">
      <nav aria-label="Library">
        <a href="#/flows" aria-current={!history ? "page" : undefined}>Flows</a>
        <a href={flowRunsHref()} aria-current={history ? "page" : undefined}>Runs</a>
      </nav>
      {!!canonical.length && <button className="btn btn--line" type="button" onClick={() => setImporting(true)}><Icon name="download" />Import</button>}
      <a className="btn btn--dark" href={`#/flows/new${workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""}`}><Icon name="plus" />New</a>
    </div>
    {current && <p className="crumbs"><a href={current.href}>{current.name}</a><span className="sep">/</span>Runs</p>}
    <div className="flow-filters">
      <label className="at-find"><Icon name="search" /><input type="search" placeholder="Search" aria-label={history ? "Search runs" : "Search flows"} value={query} onChange={(e) => search(e.target.value)} /></label>
      <select aria-label="Filter flows" value={filter} onChange={(e) => setFilter(e.target.value)}>
        {filters.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      {!!canonical.length && !current && <select aria-label="Workspace" value={workspace} onChange={(e) => setWorkspace(e.target.value)}>
        <option value="">All workspaces</option>
        {canonical.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>}
    </div>
    {error && <div className="flow-gap">{error} <button className="btn btn--line" onClick={refresh}>Retry</button></div>}
    {history ? <Runs entries={matching} list={list} open={open} workspace={workspace} filter={filter} query={q} /> :
      <div className="card flow-list">
        {matching.map((x) => <EntryRow key={x.key} entry={x} list={list} />)}
        {(!list && !error) || reading ? <Loading /> : !matching.length && <p className="flow-empty">{all.length ? "No matching flows." : "No flows yet."}</p>}
      </div>}
    {importing && <ImportDialog workspaces={workspaces} onClose={() => setImporting(false)} done={refresh} />}
  </section>;
}

function EntryRow({ entry: x, list }: { entry: Entry; list?: PipelineList }) {
  const { row, graph, active, result } = x;
  const [busy, setBusy] = useState(false);
  const r = row?.r;
  const w = list?.workspaces.find((w) => w.id === x.workspace);
  const places = w ? located(w, w.checkouts) : [];
  const loc = graph && placeFor(graph, places);
  const agent = row?.actor || (r?.kind === "agent" && routineAgent(r));
  const check = r?.every.kind === "watch";
  const action = row?.archived ? "Restore" : check ? "Check now" : "Run";
  const start = async () => {
    setBusy(true);
    try {
      if (row.archived) await restoreRoutine(r.id);
      else if (r) await runRoutine(r);
      else {
        const res = await post(routineWhereUrl(row.actor, row.job.id), { action: "run" });
        if (res.ok) await loadAgentRoutines();
      }
    } finally { setBusy(false); }
  };
  const run = active ? { at: active.at, state: active.needs ? "Needs you" : "Running", href: openHref(active) } :
    row?.waiting ? { at: r.waiting.at, state: `Review v${r.waiting.v}`, href: x.href } : result;
  const canRun = r ? r.archived || (r.live_v && r.every.kind !== "live") : row?.job && (!row.job.acts || row.job.acts.includes("run")) && !row.running;
  return <article className="flow-entry" data-flow={x.key}>
    <a className="flow-title" href={x.href}>
      <strong>{x.name}</strong>
      <small>{[x.when, x.source].filter(Boolean).join(" · ")}</small>
    </a>
    <a className="flow-faces" href={x.href} aria-hidden="true" tabIndex={-1}>
      {r?.steps ? r.steps.slice(0, 4).map((s) => s.kind === "approval" ? <YouAvatar key={s.id} size="av--sm" /> :
        s.agent ? <Avatar key={s.id} agent={s.agent} size="av--sm" /> : <span key={s.id} className="av av--sm flow-code"><Icon name={s.kind === "code" ? "code" : s.kind === "decide" ? "branch" : "bot"} /></span>
      ) : graph ? graph.steps.slice(0, 4).flatMap((s) => {
        const worker = loc && doerOf(loc, { harness: s.harness, agent: graph.picks?.[loc.source.machine]?.[s.stage] });
        const face = s.harness === "code" ? <span key={s.stage} className="av av--sm flow-code"><Icon name="code" /></span> :
          s.harness === "approval" ? <YouAvatar key={s.stage} size="av--sm" /> :
          worker ? <Avatar key={s.stage} agent={worker.page} size="av--sm" /> : <span key={s.stage} className="av av--sm"><Icon name="bot" /></span>;
        return [face, ...s.gates.map((_, i) => <YouAvatar key={`${s.stage}:gate:${i}`} size="av--sm" />)];
      }).slice(0, 4) : agent ? <Avatar agent={agent} size="av--sm" /> : <span className="av av--sm flow-code"><Icon name="code" /></span>}
    </a>
    {run ? <a className="flow-result" href={run.href}><State text={run.state} /><small>{agoText(run.at)}</small></a> : <span className="flow-result muted">No runs</span>}
    <div className="flow-act">
      {loc && !graph.archived ? <RunButton iconLabel={`Run · ${x.name}`} places={places} loc={loc} ready={(l) => readyRow(graph, l)} which={{ pipeline: graph.id, use: graph.live }} /> :
        canRun ? <button type="button" className="icon-btn" title={`${action} · ${x.name}`} aria-label={`${action} · ${x.name}`} disabled={busy || (r?.running && !r.archived)} onClick={start}>
          {check || r?.archived ? action : <Icon name="play" />}
        </button> : <a href={x.href} aria-label={`Open ${x.name}`}><Icon name="caret" /></a>}
    </div>
  </article>;
}

export function State({ text }: { text: string }) {
  return <span className="flow-status" data-state={text}>{text}</span>;
}
