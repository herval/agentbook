import { useState } from "react";
import type { Pipeline, PipelineCard, PipelineCatalog, PipelineCheckout, PipelineSummary } from "../../../plugin/shared/pipelines.ts";
import { agoText, dayTime } from "../../lib/format.ts";
import { go, useRoute, workspaceHref } from "../../lib/route.ts";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { endpoint, href, labels, request, useRead, type Location } from "./data.ts";
import { Issue, Launch, RunPage, State } from "./Run.tsx";
import { WorkflowMap } from "./WorkflowMap.tsx";
import "./pipelines.css";

export function Pipelines({ workspace }: { workspace: string }) {
  const route = useRoute();
  const page = route.pipeline || {};
  const { data, error, refresh } = useRead<{ checkouts: PipelineCheckout[] }>(endpoint(workspace));
  const sources = data?.checkouts || [];
  const source = sources.find((x) => (!route.machine || x.machine === route.machine) && (!page.folder || page.folder === x.folder));
  const loc = { workspace, source };
  const history = page.history || !!page.run;
  const key = source && source.machine + source.folder;
  const [revision, setRevision] = useState(0);
  const reload = () => { refresh(); setRevision((n) => n + 1); };
  return (
    <section className="prof-body prof-body--one pipes" aria-label="Pipelines">
      <Issue error={error} refresh={refresh} />
      {!data && !error && <Loading />}
      {data && !source && (
        <div className="card pipe-blank">
          <Icon name="folder" />
          {sources.length ? <><h3>Checkout unavailable</h3><a className="btn" href={workspaceHref(workspace, "pipelines")}>View checkouts</a></>
            : <><h3>No workspace checkout</h3><button className="btn" onClick={refresh}>Refresh</button></>}
        </div>
      )}
      {source && <>
        <div className="pipe-tools">
          <nav aria-label="Pipelines">
            <a className={`pill ${history ? "" : "is-on"}`} aria-current={!history ? "page" : undefined} href={href(loc)}>Workflows</a>
            <a className={`pill ${history ? "is-on" : ""}`} aria-current={history ? "page" : undefined} href={href(loc, { view: "runs" })}>Runs</a>
          </nav>
          <div className="pipe-group pipe-machine">
            {sources.length < 2 ? <span><Icon name="laptop" />{source.machine}</span> : (
              <select aria-label="Checkout" value={sources.indexOf(source)} onChange={(e) => go(href({ workspace, source: sources[Number(e.target.value)] }, history ? { view: "runs" } : {}))}>
                {sources.map((s, i) => <option key={s.machine + s.folder} value={i}>{s.machine} · {s.root}{s.online ? "" : " · Offline"}</option>)}
              </select>
            )}
            <button type="button" className="btn btn--sm btn--ghost" title="Refresh" aria-label="Refresh" onClick={reload}><Icon name="sync" /></button>
          </div>
        </div>
        {!source.online ? <Issue error={`${source.machine} is offline.`} refresh={refresh} /> :
          <div key={key + revision} className="pipe-body">
            {page.run ? <RunPage key={page.run} loc={loc} id={page.run} /> :
              page.history ? <History loc={loc} /> :
                page.path ? <Definition key={page.path} path={page.path} loc={loc} /> :
                  <Catalog loc={loc} />}
          </div>}
      </>}
    </section>
  );
}

// A phone can answer a gate while the catalog or run history is open.
const refreshRuns = ({ runs }: { runs: PipelineSummary[] }) =>
  runs.some((r) => r.status === "running" || r.status === "waiting") ? 4000 : 0;

function Catalog({ loc }: { loc: Location }) {
  const list = useRead<PipelineCatalog>(request(loc, "catalog"));
  const runs = useRead<{ runs: PipelineSummary[] }>(request(loc, "runs"), refreshRuns);
  const [filter, setFilter] = useState("");
  const rows = list.data?.pipelines || [];
  const visible = rows.filter((p) => (p.name + " " + p.path).toLowerCase().includes(filter.trim().toLowerCase()));
  const waiting = runs.data?.runs.filter((r) => r.status === "waiting") || [];
  if (list.error) return <Issue {...list} />;
  if (!list.data) return <Loading />;
  return <>
    <Issue {...runs} />
    {waiting.length > 0 && <div className="card pipe-list">{waiting.map((r) => <RunRow key={r.id} loc={loc} run={r} />)}</div>}
    {!rows.length ? (
      <div className="card pipe-blank">
        <Icon name="branch" />
        <h3>No workflows</h3>
        <p>Commit a factory under <code>.agents/pipelines/&lt;name&gt;/factory.yaml</code>.</p>
        <a className="btn" href="https://github.com/warpdotdev/open-factory-spec/blob/131a6e04ef01c287967a0470a55a9cf48b05b907/SPEC.md" target="_blank" rel="noopener noreferrer">Open Factory Spec <Icon name="external" /></a>
      </div>
    ) : (
      <div className="card pipe-list">
        <div className="pipe-list-head">
          <h2>Workflows <span>{rows.length}</span></h2>
          {rows.length > 5 && <input type="search" aria-label="Search workflows" placeholder="Search workflows" value={filter} onChange={(e) => setFilter(e.target.value)} />}
          <code className="chip chip--branch"><Icon name="commit" />{list.data.revision.slice(0, 8)}</code>
        </div>
        {visible.map((p) => <FactoryRow key={p.path} loc={loc} pipeline={p} latest={runs.data?.runs.find((r) => r.path === p.path)} />)}
        {!visible.length && <div className="pipe-blank">No matching workflows.</div>}
        {list.data.more && <div className="pipe-issue">Showing the first 40 factories.</div>}
      </div>
    )}
  </>;
}

function FactoryRow({ loc, pipeline: p, latest }: { loc: Location; pipeline: PipelineCard; latest?: PipelineSummary }) {
  const invalid = p.problems.length > 0;
  return (
    <div className="pipe-row">
      <a className="pipe-select" href={href(loc, { path: p.path })}>
        <span className="pipe-symbol"><Icon name={p.stages ? "branch" : "agents"} /></span>
        <span className="pipe-row-text">
          <strong>{p.name}</strong>
          <code>{p.path}</code>
          <span className="pipe-meta">
            {invalid ? <span className="pipe-error">{p.problems[0]}</span> :
              <><span>{p.stages ? `${p.stages} ${p.stages === 1 ? "step" : "steps"}` : "Delegated"}</span>
              <span>{p.workers} {p.workers === 1 ? "worker" : "workers"}</span>
              {p.gates > 0 && <span>{p.gates} {p.gates === 1 ? "approval" : "approvals"}</span>}
              {p.needs.length > 0 && <span>Preview only</span>}</>}
          </span>
        </span>
      </a>
      {latest && <a className="pipe-latest" href={href(loc, { run: latest.id })}><State run={latest} />{agoText(latest.updated)}</a>}
      <Icon name="next" />
    </div>
  );
}

function Definition({ loc, path }: { loc: Location; path: string }) {
  const state = useRead<{ definition: Pipeline }>(request(loc, "definition", { path }));
  const p = state.data?.definition;
  if (!p) return state.error ? <Issue {...state} /> : <Loading />;
  const preview = p.problems.length || p.needs.length;
  return <section className="card pipe-workflow" key={p.revision}>
    <header className="pipe-heading">
      <div>
        <h2>{p.name}</h2>
        <div className="pipe-meta"><code>{p.path}</code><code><Icon name="commit" /> {p.revision.slice(0, 8)}</code></div>
      </div>
      {preview ? <span className="chip"><Icon name="eye" />Preview only</span> : <Launch loc={loc} pipeline={p} />}
    </header>
    {p.problems.map((problem, i) => <div key={i} className="pipe-issue"><Icon name="alert" />{problem}</div>)}
    {p.needs.length > 0 && <details className="pipe-requires"><summary>Requirements ({p.needs.length})</summary><div className="pipe-group">{p.needs.map((n) => <span className="chip" key={n}>{n}</span>)}</div></details>}
    {p.team.length || p.graph ? <WorkflowMap pipeline={p} /> : null}
  </section>;
}

function RunRow({ loc, run: r }: { loc: Location; run: PipelineSummary }) {
  return (
    <a className="pipe-row pipe-select" href={href(loc, { run: r.id })}>
      <span className="pipe-row-text"><strong>{r.name}</strong>
        {r.input && <span className="pipe-line">{r.input}</span>}
        <span className="pipe-meta"><span>{dayTime(r.started)}</span><code>{r.revision.slice(0, 8)}</code><span>{r.stage}</span></span>
      </span>
      <State run={r} />
      <Icon name="next" />
    </a>
  );
}

function History({ loc }: { loc: Location }) {
  const [pages, setPages] = useState<string[]>([""]);
  const [filter, setFilter] = useState("");
  const state = useRead<{ runs: PipelineSummary[]; next?: string }>(request(loc, "runs", { before: pages.at(-1), filter }), refreshRuns);
  const rows = state.data?.runs;
  return <>
    <Issue {...state} />
    {!rows && !state.error && <Loading />}
    {rows && <div className="card pipe-list">
      <div className="pipe-list-head">
        <h2>Runs</h2>
        <select aria-label="Run status" value={filter} onChange={(e) => { setPages([""]); setFilter(e.target.value); }}>
          <option value="">All statuses</option>
          {Object.entries(labels).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
        </select>
      </div>
      {rows.map((r) => <RunRow key={r.id} loc={loc} run={r} />)}
      {!rows.length && <div className="pipe-blank">{filter ? "No matching runs." : "No runs yet."}<a className="btn" href={href(loc)}>Workflows</a></div>}
      {(pages.length > 1 || state.data.next) && <div className="pipe-list-head">
        <button type="button" className="btn" disabled={pages.length === 1} onClick={() => setPages(pages.slice(0, -1))}>Newer</button>
        <button type="button" className="btn" disabled={!state.data.next} onClick={() => setPages([...pages, state.data.next])}>Older</button>
      </div>}
    </div>}
  </>;
}
