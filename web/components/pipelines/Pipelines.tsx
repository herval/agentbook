// Your pipelines, on the profile's Pipelines tab: each by its row of faces, with how the last run went. And the page one
// has of its own, where it's changed (Editor.tsx).
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { canEdit, draftOf } from "../../../plugin/shared/pipeline-draft.ts";
import { PIPELINE_AGENT, type PipelineCard, type PipelineCatalog, type PipelineCheckout, type PipelineLast, type PipelineSummary } from "../../../plugin/shared/pipelines.ts";
import { agoText, dayTime, plural } from "../../lib/format.ts";
import { go, pipelinesHref, threadHref, useRoute, workspaceHref } from "../../lib/route.ts";
import { useApp, useThreadRow } from "../../lib/store.ts";
import { showsAsNeeds } from "../../lib/sub-status.ts";
import { Avatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { endpoint, href, labels, located, request, useRead, useReads, type Defined, type Location } from "./data.ts";
import { Editor, keptEdit } from "./Editor.tsx";
import { mergeHistory, type Runs } from "./history.ts";
import { facts, NewPipeline, takesNew } from "./New.tsx";
import { Row } from "./Row.tsx";
import { brief, placed } from "./row.ts";
import { Issue, RunPage, State } from "./Run.tsx";
import { readyCard, readyDraft, RunButton } from "./RunDialog.tsx";
import { Gone, Schedules } from "./Schedules.tsx";
import { startText, whenText } from "./when.ts";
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
  // One of them, rather than the list.
  const own = route.name === "pipeline";
  const { history } = page;
  const workspaces = selected ? [selected] : all;
  const checkouts = useReads<{ checkouts: PipelineCheckout[] }>(workspaces.map((w) => endpoint(w.id)));
  const [revision, setRevision] = useState(0);
  const reload = () => { checkouts.refresh(); setRevision((n) => n + 1); };
  const sources = workspaces.flatMap((w, i) => located(w, checkouts.answers[i]?.data?.checkouts));
  const scoped = !!(route.machine || page.folder || page.run || page.path);
  const matches = sources.filter(({ source }) => (!route.machine || source.machine === route.machine) && (!page.folder || page.folder === source.folder));
  const loc = selected && matches.length === 1 ? matches[0] : null;
  const visible = loc ? [loc] : sources;
  const online = visible.filter(({ source }) => source.online);
  const offline = visible.filter(({ source }) => !source.online);
  const tab = (history: boolean) => loc ? href(loc, { history }) : pipelinesHref({ workspace: selected?.id, history });
  const failed = checkouts.answers.some((a) => a?.error);
  const tools = (more?: ReactNode) => own ? (
    <p className="crumbs">
      <a href={pipelinesHref()}>Pipelines</a>
      {loc && <><span className="sep">/</span><a href={href(loc)}>{loc.label}</a></>}
    </p>
  ) : (
    <div className="pipe-tools">
      <nav aria-label="Pipelines">
        <a className={`pill ${history ? "" : "is-on"}`} aria-current={!history ? "page" : undefined} href={tab(false)}>Pipelines</a>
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
      {more}
    </div>
  );
  // The list has its own button beside them.
  const listed = !own && !history && online.length > 0 && !checkouts.loading && !(scoped && !loc);
  return (
    <section className="pipes" aria-label="Pipelines">
      {!listed && tools()}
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
            page.path ? <Definition key={page.path} path={page.path} loc={loc} /> :
              page.make != null ? <NewPipeline locs={online} from={loc ? page.make : ""} /> :
                history ? <History locs={online} /> :
                  <Catalog locs={online} here={selected?.id} tools={tools} />}
        </div>}
        {offline.length > 0 && <details className="card pipe-unavailable" open={!online.length}>
          <summary>{plural(offline.length, "checkout")} offline</summary>
          {offline.map((l) => <div key={href(l)}>{l.label}</div>)}
        </details>}
      </>}
    </section>
  );
}

// A phone can answer a gate while the run history is open.
const refreshRuns = ({ runs }: Runs) =>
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

/* ---------- the list ---------- */

// `here`: the workspace it's the list of, where that's one.
function Catalog({ locs, here, tools }: { locs: Location[]; here?: string; tools: (more: ReactNode) => ReactNode }) {
  const list = useReads<PipelineCatalog>(locs.map((loc) => request(loc, "catalog")));
  // An older agentbook-cli's list doesn't say how the last run went, and its runs aren't on the feed.
  const older = locs.filter((loc) => loc.source.older);
  const runs = useReads<Runs>(older.map((loc) => request(loc, "runs")), refreshRuns);
  const [filter, setFilter] = useState("");
  const rows = locs.flatMap((loc, i) => {
    const { pipelines = [], branch = "" } = list.answers[i]?.data || {};
    const had = runs.answers[older.indexOf(loc)]?.data?.runs || [];
    return pipelines.map((p) => ({ loc, branch, p, last: p.last || had.find((r) => r.path === p.path) }));
  });
  const visible = rows.filter(({ p, loc }) => [p.name, p.path, loc.label].join(" ").toLowerCase().includes(filter.trim().toLowerCase()));
  const waiting = older.flatMap((loc, i) => (runs.answers[i]?.data?.runs || []).filter((r) => r.status === "waiting").map((run) => ({ loc, run })));
  const errors = locs.flatMap((loc, i) => {
    const error = list.answers[i]?.error || runs.answers[older.indexOf(loc)]?.error;
    return error ? [`${loc.label} · ${error}`] : [];
  });
  // Where one can be made: the one checkout there is for that, or a page to pick from several.
  const fit = locs.filter((_, i) => takesNew(list.answers[i]?.data));
  const add = fit.length > 0 && <a className="btn btn--dark" href={locs.length === 1 ? href(fit[0], { make: "" }) : pipelinesHref({ workspace: here, make: "" })}><Icon name="plus" />New pipeline</a>;
  return <>
    {tools(<>
      {(rows.length > 5 || filter) && <input type="search" aria-label="Search pipelines" placeholder="Search" value={filter} onChange={(e) => setFilter(e.target.value)} />}
      {rows.length > 0 && add}
    </>)}
    {waiting.length > 0 && <div className="card pipe-list">{waiting.map(({ loc, run }) => <RunRow key={href(loc, { run: run.id })} loc={loc} run={run} />)}</div>}
    {list.loading && <Loading />}
    {!rows.length && !list.loading && list.answers.some((a) => a?.data) && (
      <div className="card pipe-blank">
        <Icon name="branch" />
        <h3>No pipelines yet.</h3>
        {add || <>
          <p>Commit a factory under <code>.agents/pipelines/&lt;name&gt;/factory.yaml</code>.</p>
          <a className="btn" href="https://github.com/warpdotdev/open-factory-spec/blob/131a6e04ef01c287967a0470a55a9cf48b05b907/SPEC.md" target="_blank" rel="noopener noreferrer">Open Factory Spec <Icon name="external" /></a>
        </>}
      </div>
    )}
    {visible.map(({ loc, ...one }) => <Item key={href(loc, { path: one.p.path })} loc={loc} {...one} where={locs.length > 1} />)}
    {rows.length > 0 && !visible.length && <div className="card pipe-blank">No matching pipelines.</div>}
    {locs.map((loc, i) => list.answers[i]?.data?.more && <div key={href(loc)} className="pipe-issue">{loc.label} · Showing the first 40 pipelines.</div>)}
    <Unavailable errors={errors} refresh={() => { list.refresh(); runs.refresh(); }} />
  </>;
}

// `where`: the checkout, in a list of several's.
function Item({ loc, p, branch, last, where }: { loc: Location; p: PipelineCard; branch: string; last?: PipelineLast | PipelineSummary; where: boolean }) {
  const open = href(loc, { path: p.path });
  const edits = !!branch && !p.problems.length && !p.needs.length;
  return (
    <section className="card pw-item">
      <header className="pw-ehead">
        <Avatar agent={PIPELINE_AGENT} />
        <h2><a href={open}>{p.name}</a></h2>
        <span className="pw-acts">
          {edits && <a className="btn btn--line pw-wide" href={open}><Icon name="pencil" />{keptEdit(loc, p.path) ? "Keep editing" : "Edit"}</a>}
          {p.steps && <RunButton loc={loc} ready={readyCard(loc, p)} branch={branch} />}
        </span>
      </header>
      {/* The same place the name goes to. */}
      {p.steps && <a className="pw-band" href={open} tabIndex={-1} aria-hidden="true"><Faces loc={loc} p={p} /></a>}
      <p className="pw-last">
        {p.problems.length > 0 && <span className="pipe-error">{p.problems[0]}</span>}
        {!p.steps && !p.problems.length && <>
          {p.harnesses && <Team loc={loc} harnesses={p.harnesses} />}
          {(p.stages ? facts(p.stages, p.gates) : ["Delegated"]).map((x) => <span key={x}>{x}</span>)}
          {p.needs.length > 0 && <span>Preview only</span>}
        </>}
        {p.crons?.length > 0 && <span><Icon name="clock" />{whenText(p.crons)}</span>}
        {last && <Last loc={loc} run={last} />}
        {where && <span className="pw-where-at">{loc.label}</span>}
      </p>
    </section>
  );
}

function Faces({ loc, p }: { loc: Location; p: PipelineCard }) {
  const pages = new Map(loc.source.agents.map((a) => [a.id, a.page]));
  const plan = placed({ start: p.start, stages: p.steps.map((s) => ({ ...s, agent: pages.get(s.agent) || null })) });
  return (
    <Row
      plan={brief(plan, new Map())} size="card" on=""
      first={{ name: "Start", face: <span className="av av--run pw-start"><Icon name={p.crons?.length ? "clock" : "play"} /></span> }}
      of={({ name, gate, agent }) => ({ name, face: gate != null ? <YouAvatar size="" /> : agent ? <Avatar agent={agent} /> : <span className="av"><Icon name="bot" /></span> })}
    />
  );
}

// How the last run went, as its thread says now.
function Last({ loc, run }: { loc: Location; run: PipelineLast | PipelineSummary }) {
  const row = useThreadRow(run.thread);
  const now = row?.pipeline?.status || run.status;
  const status = now === "running" && row && showsAsNeeds(row) ? "waiting" : now;
  return <>
    <a className={`pw-state is-${status}`} href={run.thread ? threadHref(run.thread) : href(loc, { run: run.id })}>
      {status === "running" && <i className="pulse" />}
      {labels[status]}
    </a>
    <span>{agoText(row?.updated || run.updated)}</span>
  </>;
}

/* ---------- one of them ---------- */

// Look again once the next start is due. Browsers take no wait over 24 days.
function untilStart({ schedules = {} }: Defined) {
  const next = Object.values(schedules).map((s) => Date.parse(s.next));
  return next.length ? Math.min(Math.max(Math.min(...next) - Date.now(), 0) + 20e3, 3600e3) : 0;
}

function Definition({ loc, path }: { loc: Location; path: string }) {
  const state = useRead<Defined>(request(loc, "definition", { path }), untilStart);
  // What a Save read, until the next look: one that's under way began before that Save, so another is taken.
  const [own, setOwn] = useState<Defined | null>(null);
  useEffect(() => setOwn(null), [state.data]);
  const saved = (_: string, read: Defined | null) => {
    if (read) setOwn(read);
    state.refresh();
  };
  const read = own || state.data;
  const { definition: p, revision, branch, schedules = {} } = read || {};
  if (!p && state.error) return <Issue {...state} />;
  if (!p && revision) return <section className="card pipe-info">
    <h2>Pipeline unavailable</h2>
    <code>{path}</code>
    <Gone loc={loc} source={{ path, revision }} schedules={schedules} refresh={state.refresh} />
  </section>;
  if (!p) return <Loading />;
  if (branch && canEdit(p)) return <Editor loc={loc} read={read} revision={p.revision} branch={branch} refresh={state.refresh} saved={saved} />;
  const preview = p.problems.length || p.needs.length || !p.graph;
  const ready = preview ? null : readyDraft(loc, draftOf(p, read.picks), p, read.agents);
  const start = (p.automations || Object.keys(schedules).length > 0) && {
    text: startText(p.automations, schedules),
    panel: <Schedules loc={loc} pipeline={p} source={p} schedules={schedules} ready={ready} refresh={state.refresh} />,
    first: Object.entries(schedules).some(([id, s]) => !!s.last?.error || !p.automations?.some((a) => a.id === id)),
  };
  return <section className="card pipe-workflow" key={p.revision}>
    <header className="pipe-heading">
      <div>
        <h2>{p.name}</h2>
        <div className="pipe-meta"><code>{p.path}</code><code><Icon name="commit" /> {p.revision.slice(0, 8)}</code></div>
      </div>
      <div className="pw-acts">
        {ready ? <RunButton loc={loc} ready={ready} branch={branch} /> : <span className="chip"><Icon name="eye" />Preview only</span>}
      </div>
    </header>
    {p.problems.map((problem, i) => <div key={i} className="pipe-issue"><Icon name="alert" />{problem}</div>)}
    {p.needs.length > 0 && <details className="pipe-requires"><summary>Requirements ({p.needs.length})</summary><div className="pipe-group">{p.needs.map((n) => <span className="chip" key={n}>{n}</span>)}</div></details>}
    {p.team.length || p.graph ? <WorkflowMap loc={loc} pipeline={p} start={start} /> : null}
  </section>;
}

/* ---------- the runs ---------- */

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
