import { useRef, useState } from "react";
import { canEdit } from "../../../plugin/shared/pipeline-draft.ts";
import type { Pipeline, PipelineCard, PipelineCatalog, PipelineCheckout, PipelineSchedule, PipelineSummary } from "../../../plugin/shared/pipelines.ts";
import { agoText, dayTime, plural } from "../../lib/format.ts";
import { go, pipelinesHref, stepIn, stepOut, threadHref, useRoute, workspaceHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { endpoint, href, labels, request, useRead, useReads, type Location } from "./data.ts";
import { Editor, keptEdit } from "./Editor.tsx";
import { mergeHistory, type Runs } from "./history.ts";
import { facts, NewWorkflow, takesNew } from "./New.tsx";
import { Issue, Launch, RunPage, State } from "./Run.tsx";
import { Gone, Schedules } from "./Schedules.tsx";
import { startText } from "./when.ts";
import { Team } from "./who.tsx";
import { WorkflowMap } from "./WorkflowMap.tsx";
import "./pipelines.css";

type Workspace = { id: string; name: string };

// The page's workspace list is owner-only. Resolve checkout identities through
// the same API used for launches, including when two folders share a remote.
export function Pipelines() {
  const route = useRoute();
  const workspaces = useApp((s) => s.data?.workspaces);
  if (!workspaces) return <Loading />;
  if (!workspaces.length) return (
    <section className="card pipe-blank pipes">
      <Icon name="folder" />
      <h3>No workspaces yet.</h3>
      <a className="btn" href="#/workspaces/new">Add workspace</a>
    </section>
  );
  const all = [...workspaces].sort((a, b) => a.name.localeCompare(b.name));
  const selected = route.workspace ? all.find((w) => w.id === route.workspace) : all.length === 1 ? all[0] : null;
  if ((route.workspace && !selected) || (!route.workspace && (route.pipeline?.path || route.pipeline?.run))) return (
    <section className="card pipe-blank pipes">
      <h3>Workspace unavailable</h3>
      <a className="btn" href={pipelinesHref()}>All workspaces</a>
    </section>
  );
  return <PipelineBrowser key={selected?.id || ""} all={all} selected={selected} />;
}

function PipelineBrowser({ all, selected }: { all: Workspace[]; selected: Workspace | null }) {
  const route = useRoute();
  const page = route.pipeline || {};
  const history = page.history || !!page.run;
  const workspaces = selected ? [selected] : all;
  const checkouts = useReads<{ checkouts: PipelineCheckout[] }>(workspaces.map((w) => endpoint(w.id)));
  const [revision, setRevision] = useState(0);
  const reload = () => { checkouts.refresh(); setRevision((n) => n + 1); };
  const sources = workspaces.flatMap((w, i) => {
    const choices = checkouts.answers[i]?.data?.checkouts || [];
    return choices.map((source) => {
      const duplicate = choices.some((s) => s.machine === source.machine && s.folder !== source.folder);
      const label = [w.name, source.machine, ...(duplicate ? [source.root] : [])].join(" · ");
      return { workspace: w.id, label, source };
    });
  });
  const scoped = !!(route.machine || page.folder || page.run || page.path);
  const matches = sources.filter(({ source }) => (!route.machine || source.machine === route.machine) && (!page.folder || page.folder === source.folder));
  const loc = selected && matches.length === 1 ? matches[0] : null;
  const visible = loc ? [loc] : sources;
  const online = visible.filter(({ source }) => source.online);
  const offline = visible.filter(({ source }) => !source.online);
  const tab = (history: boolean) => loc ? href(loc, { history }) : pipelinesHref({ workspace: selected?.id, history });
  const failed = checkouts.answers.some((a) => a?.error);
  return (
    <section className="pipes" aria-label="Pipelines">
      <div className="pipe-tools">
        <nav aria-label="Pipelines">
          <a className={`pill ${history ? "" : "is-on"}`} aria-current={!history ? "page" : undefined} href={tab(false)}>Workflows</a>
          <a className={`pill ${history ? "is-on" : ""}`} aria-current={history ? "page" : undefined} href={tab(true)}>Runs</a>
        </nav>
        <div className="pipe-group pipe-machine">
          {all.length === 1 ? <span>{selected.name}</span> : (
            <select aria-label="Workspace" value={selected?.id || ""} onChange={(e) => go(pipelinesHref({ workspace: e.target.value, history }))}>
              <option value="">All workspaces</option>
              {all.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          )}
          {selected && sources.length > 1 ? (
            <select aria-label="Checkout" value={sources.indexOf(loc)} onChange={(e) => {
              const next = sources[Number(e.target.value)];
              go(next ? href(next, { history }) : pipelinesHref({ workspace: selected.id, history }));
            }}>
              <option value={-1}>All checkouts</option>
              {sources.map(({ source: s }, i) => <option key={s.machine + s.folder} value={i}>{s.machine} · {s.root}{s.online ? "" : " · Offline"}</option>)}
            </select>
          ) : loc && <span><Icon name="laptop" />{loc.source.machine}</span>}
          <button type="button" className="btn btn--sm btn--ghost" title="Refresh" aria-label="Refresh" onClick={reload}><Icon name="sync" /></button>
        </div>
      </div>
      {checkouts.answers.map((a, i) => a?.error && <Issue key={workspaces[i].id} error={`${workspaces[i].name} · ${a.error}`} refresh={checkouts.refresh} />)}
      {checkouts.loading ? <Loading /> : scoped && !loc ? (
        <div className="card pipe-blank">
          <h3>Checkout unavailable</h3>
          <a className="btn" href={pipelinesHref({ workspace: selected?.id, history })}>View checkouts</a>
        </div>
      ) : !sources.length && !failed ? (
        <div className="card pipe-blank">
          <Icon name="folder" />
          <h3>No workspace checkout</h3>
          {selected && <a className="btn" href={workspaceHref(selected.id)}>Open workspace</a>}
        </div>
      ) : <>
        {online.length > 0 && <div key={JSON.stringify([revision, route.machine, page.folder])} className="pipe-body">
          {page.run ? <RunPage key={page.run} loc={loc} id={page.run} /> :
            page.history ? <History locs={online} /> :
              page.path ? <Definition key={page.path} path={page.path} loc={loc} edit={page.edit} /> :
                page.make != null ? <NewWorkflow locs={online} from={loc ? page.make : ""} back={tab(false)} /> :
                  <Catalog locs={online} here={selected?.id} />}
        </div>}
        {offline.length > 0 && <details className="card pipe-unavailable" open={!online.length}>
          <summary>{plural(offline.length, "checkout")} offline</summary>
          {offline.map((l) => <div key={href(l)}>{l.label}</div>)}
        </details>}
      </>}
    </section>
  );
}

// A phone can answer a gate while the catalog or run history is open.
const refreshRuns = ({ runs }: Runs) =>
  runs.some((r) => r.status === "running" || r.status === "waiting") ? 4000 : 0;

// A folder with no Git history shouldn't bury workflows from other checkouts.
function Unavailable({ errors, refresh }: { errors: string[]; refresh: () => void }) {
  if (!errors.length) return null;
  if (errors.length === 1) return <Issue error={errors[0]} refresh={refresh} />;
  return <details className="card pipe-unavailable">
    <summary>{plural(errors.length, "checkout")} unavailable</summary>
    {errors.map((error, i) => <div key={i}>{error}</div>)}
    <button className="btn btn--sm" onClick={refresh}>Try again</button>
  </details>;
}

// `here`: the workspace it's the list of, where that's one.
function Catalog({ locs, here }: { locs: Location[]; here?: string }) {
  const list = useReads<PipelineCatalog>(locs.map((loc) => request(loc, "catalog")));
  const runs = useReads<Runs>(locs.map((loc) => request(loc, "runs")), refreshRuns);
  const [filter, setFilter] = useState("");
  const rows = locs.flatMap((loc, i) => (list.answers[i]?.data?.pipelines || []).map((p) => ({
    loc, p, latest: runs.answers[i]?.data?.runs.find((r) => r.path === p.path),
  })));
  const visible = rows.filter(({ p, loc }) => [p.name, p.path, loc.label].join(" ").toLowerCase().includes(filter.trim().toLowerCase()));
  const waiting = locs.flatMap((loc, i) => (runs.answers[i]?.data?.runs || []).filter((r) => r.status === "waiting").map((run) => ({ loc, run })));
  const errors = locs.flatMap((loc, i) => {
    const error = list.answers[i]?.error || runs.answers[i]?.error;
    return error ? [`${loc.label} · ${error}`] : [];
  });
  // Where one can be made: the one checkout there is for that, or a page to pick from several.
  const fit = locs.filter((_, i) => takesNew(list.answers[i]?.data));
  const add = fit.length > 0 && <a className="btn btn--dark" href={locs.length === 1 ? href(fit[0], { make: "" }) : pipelinesHref({ workspace: here, make: "" })}><Icon name="plus" />New workflow</a>;
  return <>
    {waiting.length > 0 && <div className="card pipe-list">{waiting.map(({ loc, run }) => <RunRow key={href(loc, { run: run.id })} loc={loc} run={run} />)}</div>}
    {list.loading && <Loading />}
    {!rows.length && !list.loading && list.answers.some((a) => a?.data) && (
      <div className="card pipe-blank">
        <Icon name="branch" />
        <h3>No workflows yet.</h3>
        {add || <>
          <p>Commit a factory under <code>.agents/pipelines/&lt;name&gt;/factory.yaml</code>.</p>
          <a className="btn" href="https://github.com/warpdotdev/open-factory-spec/blob/131a6e04ef01c287967a0470a55a9cf48b05b907/SPEC.md" target="_blank" rel="noopener noreferrer">Open Factory Spec <Icon name="external" /></a>
        </>}
      </div>
    )}
    {rows.length > 0 && (
      <div className="card pipe-list">
        <div className="pipe-list-head">
          <h2>Workflows <span>{rows.length}</span></h2>
          {(rows.length > 5 || filter) && <input type="search" aria-label="Search workflows" placeholder="Search workflows" value={filter} onChange={(e) => setFilter(e.target.value)} />}
          {add}
        </div>
        {visible.map(({ loc, p, latest }) => <FactoryRow key={href(loc, { path: p.path })} loc={loc} pipeline={p} latest={latest} where={locs.length > 1} />)}
        {!visible.length && <div className="pipe-blank">No matching workflows.</div>}
      </div>
    )}
    {locs.map((loc, i) => list.answers[i]?.data?.more && <div key={href(loc)} className="pipe-issue">{loc.label} · Showing the first 40 factories.</div>)}
    <Unavailable errors={errors} refresh={() => { list.refresh(); runs.refresh(); }} />
  </>;
}

// `where`: the checkout, in a list of several's.
function FactoryRow({ loc, pipeline: p, latest, where }: { loc: Location; pipeline: PipelineCard; latest?: PipelineSummary; where: boolean }) {
  return (
    <div className="pipe-row">
      <a className="pipe-select" href={href(loc, { path: p.path })}>
        <span className="pipe-symbol"><Icon name={p.stages ? "branch" : "agents"} /></span>
        <span className="pipe-row-text">
          <strong>{p.name}</strong>
          {where && <span className="pipe-source">{loc.label}</span>}
          <code>{p.path}</code>
          <span className="pipe-meta">
            {p.problems.length ? <span className="pipe-error">{p.problems[0]}</span> : <>
              {p.harnesses && <Team loc={loc} harnesses={p.harnesses} />}
              {(p.stages ? facts(p.stages, p.gates, p.crons) : ["Delegated"]).map((fact) => <span key={fact}>{fact}</span>)}
              {p.needs.length > 0 && <span>Preview only</span>}</>}
          </span>
        </span>
      </a>
      {latest && <a className="pipe-latest" href={latest.thread ? threadHref(latest.thread) : href(loc, { run: latest.id })}><State run={latest} />{agoText(latest.updated)}</a>}
      <Icon name="next" />
    </div>
  );
}

// `definition`: none once the newest commit hasn't got a workflow whose schedule is still on. `revision`: that commit.
// `branch`: where an edit would be committed, "" while none is checked out.
type Defined = { definition?: Pipeline; revision?: string; branch?: string; schedules?: Record<string, PipelineSchedule> };

// Look again once the next start is due. Browsers take no wait over 24 days.
function untilStart({ schedules = {} }: Defined) {
  const next = Object.values(schedules).map((s) => Date.parse(s.next));
  return next.length ? Math.min(Math.max(Math.min(...next) - Date.now(), 0) + 20e3, 3600e3) : 0;
}

function Definition({ loc, path, edit = false }: { loc: Location; path: string; edit?: boolean }) {
  const state = useRead<Defined>(request(loc, "definition", { path }), untilStart);
  const { definition: p, revision, branch, schedules = {} } = state.data || {};
  // What was picked on the map, which its editor opens on, and the workflow as it was before a Save.
  const at = useRef("");
  const [before, setBefore] = useState<Defined>();
  if (!p && state.error) return <Issue {...state} />;
  if (!p && revision) return <section className="card pipe-info">
    <h2>Workflow unavailable</h2>
    <code>{path}</code>
    <Gone loc={loc} source={{ path, revision }} schedules={schedules} refresh={state.refresh} />
  </section>;
  if (!p || (state.data === before && !state.error)) return <Loading />;
  const page = href(loc, { path });
  const edits = !!branch && canEdit(p);
  if (edit && edits) return <Editor loc={loc} pipeline={p} revision={p.revision} schedules={schedules} at={at.current} shut={() => stepOut(page)} saved={() => {
    setBefore(state.data);
    state.refresh();
    stepOut(page);
  }} />;
  const preview = p.problems.length || p.needs.length;
  const start = (p.automations || Object.keys(schedules).length > 0) && {
    text: startText(p.automations, schedules),
    panel: <Schedules loc={loc} pipeline={p} schedules={schedules} refresh={state.refresh} />,
    first: Object.entries(schedules).some(([id, s]) => !!s.last?.error || !p.automations?.some((a) => a.id === id)),
  };
  return <section className="card pipe-workflow" key={p.revision}>
    <header className="pipe-heading">
      <div>
        <h2>{p.name}</h2>
        <div className="pipe-meta"><code>{p.path}</code><code><Icon name="commit" /> {p.revision.slice(0, 8)}</code></div>
      </div>
      <div className="pipe-group pe-acts">
        {edits && <button type="button" className="btn" onClick={() => stepIn(href(loc, { path, edit: true }))}><Icon name="pencil" />{keptEdit(loc, path) ? "Keep editing" : "Edit"}</button>}
        {preview ? <span className="chip"><Icon name="eye" />Preview only</span> : <Launch loc={loc} pipeline={p} />}
      </div>
    </header>
    {p.problems.map((problem, i) => <div key={i} className="pipe-issue"><Icon name="alert" />{problem}</div>)}
    {p.needs.length > 0 && <details className="pipe-requires"><summary>Requirements ({p.needs.length})</summary><div className="pipe-group">{p.needs.map((n) => <span className="chip" key={n}>{n}</span>)}</div></details>}
    {p.team.length || p.graph ? <WorkflowMap loc={loc} pipeline={p} start={start} onPick={(key) => (at.current = key)} /> : null}
  </section>;
}

function RunRow({ loc, run: r }: { loc: Location; run: PipelineSummary }) {
  return (
    <a className="pipe-row pipe-select" href={r.thread ? threadHref(r.thread) : href(loc, { run: r.id })}>
      <span className="pipe-row-text"><strong>{r.name}</strong>
        <span className="pipe-source">{loc.label}</span>
        {r.input && <span className="pipe-line">{r.input}</span>}
        <span className="pipe-meta"><span>{dayTime(r.started)}</span>{r.automation && <span>Scheduled</span>}<code>{r.revision.slice(0, 8)}</code><span>{r.step}</span></span>
      </span>
      <State run={r} />
      <Icon name="next" />
    </a>
  );
}

function History({ locs }: { locs: Location[] }) {
  const [pages, setPages] = useState<string[]>([""]);
  const [filter, setFilter] = useState("");
  const state = useReads<Runs>(locs.map((loc) => request(loc, "runs", { before: pages.at(-1), filter })), refreshRuns);
  const { rows, next } = mergeHistory(state.answers.map((a) => a?.data));
  const errors = state.answers.flatMap((a, i) => a?.error ? [`${locs[i].label} · ${a.error}`] : []);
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
      {rows.map(({ source, run }) => <RunRow key={href(locs[source], { run: run.id })} loc={locs[source]} run={run} />)}
      {!rows.length && !state.loading && !errors.length && <div className="pipe-blank">{filter ? "No matching runs." : "No runs yet."}</div>}
      {(pages.length > 1 || next) && <div className="pipe-list-head">
        <button type="button" className="btn" disabled={pages.length === 1} onClick={() => setPages(pages.slice(0, -1))}>Newer</button>
        <button type="button" className="btn" disabled={!next || state.loading} onClick={() => setPages([...pages, next])}>Older</button>
      </div>}
    </div>
    <Unavailable errors={errors} refresh={state.refresh} />
  </>;
}
