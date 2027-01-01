// Your pipelines, on the profile's Pipelines tab: each once, however many of your machines have its workspace, by its row
// of faces, with how the last run went. And the page one has of its own, where it's changed (Editor.tsx).
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { PIPELINE_AGENT, mergeRuns, type PipelineLast, type PipelineList, type PipelineRow, type PipelineRunAt, type PipelineRuns, type PipelinesFound, type PipelineSummary, type PipelineToImport, type PipelineWhole } from "../../../plugin/shared/pipelines.ts";
import { agoText, dayTime, plural } from "../../lib/format.ts";
import { flowRunsHref, go, pipelinesHref, replaceHash, threadHref, useRoute, workspaceHref } from "../../lib/route.ts";
import { useThreadRow } from "../../lib/store.ts";
import { showsAsNeeds } from "../../lib/sub-status.ts";
import { Avatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { href, inRepo, isAt, kept, labels, LIST, located, pipelineAt, placeFor, runsOn, useRead, useReads, type Location } from "./data.ts";
import { Editor, keptEdit } from "./Editor.tsx";
import { ImportButton, ImportDialog, unfit } from "./Import.tsx";
import { More } from "./More.tsx";
import { NewPipeline } from "./New.tsx";
import { Row } from "./Row.tsx";
import { brief, placed } from "./row.ts";
import { Issue, RunPage, State } from "./Run.tsx";
import { readyRow, RunButton } from "./RunDialog.tsx";
import { VersionsButton } from "./Versions.tsx";
import { whenText } from "./when.ts";
import { doerOf } from "./who.tsx";
import "./pipelines.css";

type Workspace = PipelineList["workspaces"][number];

export function Pipelines() {
  const { pipeline: page = {} } = useRoute();
  return <section className="pipes" aria-label="Pipelines">{page.pipeline ? <One key={page.pipeline} id={page.pipeline} /> : <All />}</section>;
}

// The list, and what goes by a workspace: a new one, the runs, and addresses from before agentbook kept pipelines.
function All() {
  const route = useRoute();
  const { folder, path, run, make, history } = route.pipeline || {};
  // Read again on a look back at the tab.
  const { data, old, error, refresh } = useRead<PipelineList>(LIST, () => 0, true);
  // Last time's does for the list and the runs. An address of anything else, or of a workspace that isn't on that one,
  // waits for the one there is now.
  const waits = old && (run || path || make != null || !data.workspaces.some((w) => !route.workspace || w.id === route.workspace));
  if (!data || waits) return error ? <Issue error={error} refresh={refresh} /> : <Loading />;
  const { workspaces } = data;
  if (!workspaces.length) return <Blank icon="folder" says="No workspaces yet."><a className="btn" href="#/workspaces/new">Add workspace</a></Blank>;
  // The workspaces that are the same one are one here.
  const all = workspaces.filter((w) => w.same === w.id).sort((a, b) => a.name.localeCompare(b.name));
  const given = workspaces.find((w) => w.id === route.workspace);
  if (route.workspace && !given) return <Blank says="Workspace unavailable"><a className="btn" href={pipelinesHref()}>All workspaces</a></Blank>;
  const picked = given ? all.find((w) => w.id === given.same) : all.length === 1 ? all[0] : null;
  const at = given && located(given, given.checkouts).find((l) => isAt(l, { machine: route.machine, folder }));
  if (run) return <Own at={at?.label}>{at ? <RunPage key={run} loc={at} id={run} /> : <Blank says="Checkout unavailable"><a className="btn" href={pipelinesHref({ history: true })}>Runs</a></Blank>}</Own>;
  if (path) return <Own at={given?.name}><ByPath path={path} given={given} at={at} list={data} /></Own>;
  const places = (picked ? [picked] : all).flatMap((w) => located(w, w.checkouts));
  if (make != null) return <NewPipeline places={places} loc={places.find((l) => isAt(l, { machine: route.machine, folder })) || placeFor({ on: [] }, places)} from={make} />;
  const tab = (history: boolean) => pipelinesHref({ workspace: picked && all.length > 1 ? picked.id : undefined, history });
  const tools = (more?: ReactNode) => (
    <div className="pipe-tools">
      <nav aria-label="Pipelines">
        <a className={`pill ${history ? "" : "is-on"}`} aria-current={!history ? "page" : undefined} href={tab(false)}>Pipelines</a>
        <a className={`pill ${history ? "is-on" : ""}`} aria-current={history ? "page" : undefined} href={tab(true)}>Runs</a>
      </nav>
      {all.length > 1 && (
        <select aria-label="Workspace" value={picked?.id || ""} onChange={(e) => go(pipelinesHref({ workspace: e.target.value, history }))}>
          <option value="">All workspaces</option>
          {all.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      )}
      {more}
    </div>
  );
  if (history) return <>{tools()}<History key={picked?.id || ""} workspace={picked?.id} locs={workspaces.filter((w) => !picked || w.same === picked.id).flatMap((w) => located(w, w.checkouts))} /></>;
  return <Cards key={picked?.id || ""} list={data} picked={picked} refresh={refresh} tools={tools} />;
}

function Blank({ icon, says, children }: { icon?: "folder" | "branch"; says: string; children?: ReactNode }) {
  return (
    <div className="card pipe-blank">
      {icon && <Icon name={icon} />}
      <h3>{says}</h3>
      {children}
    </div>
  );
}
// On a page of its own, with the way back.
const Own = ({ at, children }: { at?: string; children: ReactNode }) => <><p className="crumbs"><a href={pipelinesHref()}>Pipelines</a>{at && <><span className="sep">/</span>{at}</>}</p>{children}</>;

/* ---------- the list ---------- */

// Which of them a repository has a newer version of, that can run here: read once the list is there, which doesn't wait.
function useNewer(list: PipelineList) {
  const from = [...new Set(list.pipelines.filter((p) => p.path).map((p) => p.workspace))].filter((id) => list.workspaces.find((w) => w.id === id).checkouts.some((c) => c.online));
  const { answers } = useReads<PipelinesFound>(from.map((id) => inRepo(id)), undefined, true);
  return new Set(answers.flatMap((a) => (a?.data?.found || []).filter((f) => f.newer && !unfit(f)).map((f) => f.id)));
}

function Cards({ list, picked, refresh, tools }: { list: PipelineList; picked: Workspace | null; refresh: () => void; tools: (more: ReactNode) => ReactNode }) {
  const { workspaces } = list;
  const [filter, setFilter] = useState("");
  const [importing, setImporting] = useState(false);
  const newer = useNewer(list);
  const of = (p: PipelineRow) => workspaces.find((w) => w.id === p.workspace);
  const rows = list.pipelines.filter((p) => !picked || p.workspace === picked.id);
  const several = !picked && new Set(rows.map((p) => p.workspace)).size > 1;
  const visible = rows.filter((p) => [p.name, p.path, of(p).name].join(" ").toLowerCase().includes(filter.trim().toLowerCase()));
  const acts = (
    <span className="pw-acts">
      <button type="button" className="btn btn--line" onClick={() => setImporting(true)}><Icon name="download" />Import</button>
      <a className="btn btn--dark" href={pipelinesHref({ workspace: picked?.id, make: "" })}><Icon name="plus" />New pipeline</a>
    </span>
  );
  return <>
    {tools(<>
      {(rows.length > 5 || filter) && (
        <label className="at-find">
          <Icon name="search" />
          <input type="search" aria-label="Search pipelines" placeholder="Search" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </label>
      )}
      {rows.length > 0 && acts}
    </>)}
    {!rows.length && <Blank icon="branch" says="No pipelines yet.">{acts}</Blank>}
    {visible.map((p) => <Item key={p.id} p={p} w={of(p)} newer={newer.has(p.id)} where={several} />)}
    {rows.length > 0 && !visible.length && <div className="card pipe-blank">No matching pipelines.</div>}
    {importing && <ImportDialog workspaces={picked ? [picked] : workspaces} onClose={() => setImporting(false)} done={refresh} />}
  </>;
}

// `where`: its workspace, in a list of several's.
function Item({ p, w, newer, where }: { p: PipelineRow; w: Workspace; newer: boolean; where: boolean }) {
  const places = located(w, w.checkouts);
  const loc = placeFor(p, places);
  const open = pipelineAt(p.id);
  const crons = [...new Map(p.on.map((s) => [s.automation, s.crons])).values()].flat();
  return (
    <section className="card pw-item">
      <header className="pw-ehead">
        <Avatar agent={PIPELINE_AGENT} />
        <h2><a href={open}>{p.name}</a></h2>
        <span className="pw-acts">
          <a className="btn btn--line pw-wide" href={open}><Icon name="pencil" />{keptEdit(p.id) ? "Keep editing" : "Edit"}</a>
          {loc && <RunButton places={places} loc={loc} ready={(l) => readyRow(p, l)} which={{ pipeline: p.id, use: p.live }} />}
        </span>
      </header>
      {/* The same place the name goes to. */}
      <a className="pw-band" href={open} tabIndex={-1} aria-hidden="true"><Faces p={p} loc={loc} timed={crons.length > 0} /></a>
      <p className="pw-last">
        {newer && <a className="pw-newer" href={open}><Icon name="download" />Newer version</a>}
        {crons.length > 0 && <span><Icon name="clock" />{whenText(crons)}</span>}
        {p.last && <Last run={p.last} />}
        {where && <span className="pw-where-at">{w.name}</span>}
      </p>
    </section>
  );
}

function Faces({ p, loc, timed }: { p: PipelineRow; loc?: Location; timed: boolean }) {
  const picks = p.picks?.[loc?.source.machine] || {};
  const plan = placed({ start: p.start, stages: p.steps.map((s) => ({ ...s, agent: (loc && doerOf(loc, { harness: s.harness, agent: picks[s.stage] })?.page) || null })) });
  return (
    <Row
      plan={brief(plan, new Map())} size="card" on=""
      first={{ name: "Start", face: <span className="av av--run pw-start"><Icon name={timed ? "clock" : "play"} /></span> }}
      of={({ name, gate, agent }) => ({ name, face: gate != null ? <YouAvatar size="" /> : agent ? <Avatar agent={agent} /> : <span className="av"><Icon name="bot" /></span> })}
    />
  );
}

// How the last run went, as its thread says now.
function Last({ run }: { run: PipelineLast }) {
  const row = useThreadRow(run.thread);
  const now = row?.pipeline?.status || run.status;
  const status = now === "running" && row && showsAsNeeds(row) ? "waiting" : now;
  return <>
    <a className={`pw-state is-${status}`} href={threadHref(run.thread)}>
      {status === "running" && <i className="pulse" />}
      {labels[status]}
    </a>
    <span>{agoText(row?.updated || run.updated)}</span>
  </>;
}

/* ---------- one of them ---------- */

// Look again once the next start is due. Browsers take no wait over 24 days.
function untilStart({ pipeline: { on } }: PipelineWhole) {
  const next = on.map((s) => Date.parse(s.next));
  return next.length ? Math.min(Math.max(Math.min(...next) - Date.now(), 0) + 20e3, 3600e3) : 0;
}

function One({ id }: { id: string }) {
  const route = useRoute();
  const read = useRead<PipelineWhole>(kept(id), untilStart);
  // What a Save, an Update or another version came back with, until the next look.
  const [own, setOwn] = useState<PipelineWhole | null>(null);
  useEffect(() => setOwn(null), [read.data]);
  const all = own || read.data;
  const found = useReads<PipelinesFound>(all?.pipeline.path && all.checkouts.some((c) => c.online) ? [inRepo(all.workspace.id)] : [], undefined, true);
  const places = useMemo(() => (all ? located(all.workspace, all.checkouts) : []), [all]);
  if (!all) return read.error ? <Own><Blank says={read.error}><a className="btn" href={pipelinesHref()}>Pipelines</a></Blank></Own> : <Loading />;
  const { pipeline: p, workspace } = all;
  const newer = found.answers[0]?.data?.found.find((f) => f.id === id && f.newer);
  const changed = (next: PipelineWhole) => {
    setOwn(next);
    read.refresh();
    found.refresh();
  };
  const tools = <><VersionsButton all={all} newer={newer} changed={changed} /><More pipeline={p} /></>;
  if (p.archived) return <Own at={workspace.name}><div className="pipe-group"><strong>{p.name} · Archived</strong>
    <a href={flowRunsHref("pipeline:" + p.id)}>Runs</a><More pipeline={p} /></div></Own>;
  const loc = placeFor(p, places, route.machine ? { machine: route.machine, folder: route.pipeline.folder } : keptEdit(id)?.at);
  if (!loc) return <Own at={workspace.name}><div className="pipe-group">{tools}</div><Blank icon="folder" says="No workspace checkout"><a className="btn" href={workspaceHref(workspace.id)}>Open workspace</a></Blank></Own>;
  return (
    <Editor
      places={places} loc={loc} setLoc={(l) => replaceHash(route.name === "flows" ? pipelineAt(id, l) : pipelinesHref({ pipeline: id, machine: l.source.machine, folder: l.source.folder }))} p={p} refresh={read.refresh} saved={changed}
      name={workspace.name} tools={tools} news={newer && !unfit(newer) && <News workspace={workspace.id} newer={newer} changed={changed} />}
    />
  );
}

// The repository has a newer one.
function News({ workspace, newer, changed }: { workspace: string; newer: PipelineToImport; changed: (all: PipelineWhole) => void }) {
  return (
    <div className="card pw-news">
      <Icon name="download" />
      <span><b>Newer version</b> {[newer.subject, newer.at && agoText(newer.at)].filter(Boolean).join(" · ")}</span>
      <ImportButton workspace={workspace} from={newer} done={changed} />
    </div>
  );
}

// An address from before agentbook kept pipelines says which file it's about.
function ByPath({ path, given, at, list }: { path: string; given: Workspace; at?: Location; list: PipelineList }) {
  const same = list.workspaces.filter((w) => w.same === given?.same).map((w) => w.id);
  const id = list.pipelines.find((p) => p.path === path && same.includes(p.workspace))?.id;
  const goTo = (pipeline: string) => replaceHash(pipelineAt(pipeline, at));
  useEffect(() => {
    if (id) goTo(id);
  }, [id]);
  if (id) return <Loading />;
  return (
    <Blank icon="branch" says="Not imported yet.">
      <code>{path}</code>
      {at && <ImportButton workspace={given.id} from={{ ...at.source, path }} done={(all) => goTo(all.pipeline.id)} />}
    </Blank>
  );
}

/* ---------- the runs ---------- */

// A phone can answer a gate while the run history is open.
const refreshRuns = ({ runs }: PipelineRuns) =>
  runs.some((r) => r.status === "running" || r.status === "waiting") ? 4000 : 0;

// A folder with no Git history shouldn't bury pipelines from other checkouts.
function Unavailable({ errors, refresh }: { errors: string[]; refresh: () => void }) {
  if (!errors.length) return null;
  if (errors.length === 1) return <Issue error={errors[0]} refresh={refresh} />;
  return <details className="card pipe-unavailable">
    <summary>{plural(errors.length, "checkout")} unavailable</summary>
    {errors.map((error, i) => <div key={i}>{error}</div>)}
    <button className="btn btn--sm" onClick={refresh}>Try again</button>
  </details>;
}

function RunRow({ loc, run: r }: { loc: Location; run: PipelineSummary }) {
  return (
    <a className="pipe-row pipe-select" href={r.thread ? threadHref(r.thread) : href(loc, { run: r.id })}>
      <span className="pipe-row-text"><strong>{r.name}</strong>
        <span className="pipe-source">{loc.label}</span>
        {r.input && <span className="pipe-line">{r.input}</span>}
        <span className="pipe-meta"><span>{dayTime(r.started)}</span>{r.automation && <span>Scheduled</span>}<code>{r.v ? `v${r.v}` : r.revision?.slice(0, 8)}</code><span>{r.step}</span></span>
      </span>
      <State run={r} />
      <Icon name="next" />
    </a>
  );
}

function History({ locs, workspace }: { locs: Location[]; workspace?: string }) {
  const [pages, setPages] = useState<string[]>([""]);
  const [filter, setFilter] = useState("");
  // Each machine by itself, so none waits for another.
  const machines = [...new Set(locs.filter((l) => l.source.online).map((l) => l.source.machine))];
  const off = [...new Set(locs.filter((l) => !l.source.online).map((l) => l.label))];
  const state = useReads<PipelineRuns>(machines.map((m) => runsOn(m, { workspace, before: pages.at(-1), filter })), refreshRuns, true);
  const { runs, next } = mergeRuns<PipelineRunAt>(state.answers.flatMap((a) => a?.data || []));
  // Not one in a folder that was added since the list from last time, which the next one has.
  const rows = runs.flatMap((run) => locs.filter((l) => l.workspace === run.workspace && isAt(l, run)).map((loc) => ({ loc, run })));
  const errors = state.answers.flatMap((a, i) => [...(a?.error ? [`${machines[i]} · ${a.error}`] : []), ...(a?.data?.unread || []).map((x) => [x.machine, x.root, x.error].join(" · "))]);
  return <>
    <div className="card pipe-list">
      <div className="pipe-list-head">
        <h2>Runs</h2>
        <select aria-label="Run status" value={filter} onChange={(e) => { setPages([""]); setFilter(e.target.value); }}>
          <option value="">All statuses</option>
          {Object.entries(labels).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
        </select>
      </div>
      {state.loading && <Loading />}
      {rows.map(({ loc, run }) => <RunRow key={`${run.workspace} ${run.id}`} loc={loc} run={run} />)}
      {!rows.length && !state.loading && !errors.length && <div className="pipe-blank">{filter ? "No matching runs." : "No runs yet."}</div>}
      {(pages.length > 1 || next) && <div className="pipe-list-head">
        <button type="button" className="btn" disabled={pages.length === 1} onClick={() => setPages(pages.slice(0, -1))}>Newer</button>
        <button type="button" className="btn" disabled={!next || state.loading} onClick={() => setPages([...pages, next])}>Older</button>
      </div>}
    </div>
    <Unavailable errors={errors} refresh={state.refresh} />
    {off.length > 0 && <details className="card pipe-unavailable" open={!machines.length}>
      <summary>{plural(off.length, "checkout")} offline</summary>
      {off.map((label) => <div key={label}>{label}</div>)}
    </details>}
  </>;
}
