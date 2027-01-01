// Flows: the list (List.tsx), the runs of them all or of one (Runs.tsx), one flow's page, and the editor of a new one.
import { useState } from "react";
import type { PipelineList } from "../../../plugin/shared/pipelines.ts";
import { Shell } from "../../components/Shell.tsx";
import { Icon } from "../../components/Icon.tsx";
import { Loading } from "../../components/Loading.tsx";
import { Pipelines } from "../../components/pipelines/Pipelines.tsx";
import { LIST, useRead } from "../../components/pipelines/data.ts";
import { useRoute } from "../../lib/route.ts";
import { useEntries, type Entry } from "./entries.ts";
import { FlowList } from "./List.tsx";
import { PreviousRun, Runs } from "./Runs.tsx";
import { NewFlow } from "./NewFlow.tsx";
import "./flows.css";

// Which flows' runs show: of one kind, or the runs that are going, wait for you or failed.
const filters: [string, string, (x: Entry) => unknown][] = [
  ["", "All flows", () => true], ["needs", "Needs you", () => true], ["ongoing", "Ongoing", () => true], ["failed", "Failed", () => true],
  ["manual", "On demand", (x) => x.starts === "demand"], ["time", "Scheduled", (x) => x.starts === "schedule"], ["watch", "Watching", (x) => x.starts === "watch"],
  ["off", "Paused", (x) => x.state === "paused"], ["external", "External", (x) => x.row?.job], ["archived", "Archived", (x) => x.state === "archived"],
];

export function Flows() {
  const route = useRoute();
  const { data, error, refresh } = useRead<PipelineList>(LIST + "?flows", () => 0, true);
  const key = JSON.stringify([route.arg, route.tab, route.status, route.workspace]);
  return <Shell className="shell flow-shell">
    {route.tab === "result" ? <PreviousRun machine={route.filters.machine} id={route.filters.id} /> :
      route.pipeline?.pipeline ? <Pipelines /> : route.id === "new" ? <NewFlow list={data} /> :
      route.tab === "runs" ? <AllRuns key={key} list={data} error={error} refresh={refresh} /> :
      <FlowList key={key} list={data} error={error} refresh={refresh} />}
  </Shell>;
}

function AllRuns({ list, error, refresh }: { list?: PipelineList; error?: string; refresh: () => void }) {
  const route = useRoute();
  const { entries, open, reading } = useEntries(list, { history: true });
  const [filter, setFilter] = useState(route.status || "");
  const [query, search] = useState("");
  const [workspace, setWorkspace] = useState(route.workspace || "");
  const current = entries.find((x) => x.key === route.arg);
  const canonical = (list?.workspaces || []).filter((w) => w.same === w.id);
  const [, , of] = filters.find(([k]) => k === filter) || filters[0];
  const matching = entries.filter((x) => (!workspace || x.workspace === workspace) && (!route.arg || x.key === route.arg) && of(x));
  return <section className="flow-library pipes" aria-label="Runs">
    <div className="flow-head">
      <p className="crumbs"><a href="#/flows">Flows</a><span className="sep">/</span>{current && <><a href={current.href}>{current.name}</a><span className="sep">/</span></>}<b>Runs</b></p>
    </div>
    <div className="flow-filters">
      <label className="at-find"><Icon name="search" /><input type="search" placeholder="Search" aria-label="Search runs" value={query} onChange={(e) => search(e.target.value)} /></label>
      <select aria-label="Filter runs" value={filter} onChange={(e) => setFilter(e.target.value)}>
        {filters.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </select>
      {!!canonical.length && !current && <select aria-label="Workspace" value={workspace} onChange={(e) => setWorkspace(e.target.value)}>
        <option value="">All workspaces</option>
        {canonical.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>}
    </div>
    {error && <div className="flow-gap">{error} <button className="btn btn--line" onClick={refresh}>Retry</button></div>}
    {(!list && !error) || reading ? <Loading /> : <Runs entries={matching} list={list} open={open} workspace={workspace} filter={filter} query={query.trim().toLowerCase()} />}
  </section>;
}
