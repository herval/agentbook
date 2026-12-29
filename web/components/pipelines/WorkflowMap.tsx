import { useMemo, useState, type ReactNode } from "react";
import { harnessName, modeOf, pendingGate, stepWorkers } from "../../../plugin/shared/pipelines.ts";
import type { Pipeline, PipelineRun, PipelineScope, PipelineVisit, PipelineWorker } from "../../../plugin/shared/pipelines.ts";
import { MODE_NAMES } from "../../../plugin/shared/runtimes.ts";
import { clock, dur } from "../../lib/format.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { threadHref } from "../../lib/route.ts";
import { RunFace } from "../bar/SettingsChip.tsx";
import { Icon } from "../Icon.tsx";
import { labels, type Location } from "./data.ts";
import { attemptStatus, diagram, stageTitle, title, type Point } from "./diagram.ts";
import { Drawing, stateOf } from "./Drawing.tsx";
import { StepFiles } from "./StepFiles.tsx";
import { WhoLine, whoDid, whoOf, type Who } from "./who.tsx";

function Worker({ worker: w }: { worker: PipelineWorker }) {
  return <details className="pipe-detail">
    <summary>{w.lead ? "Foreman" : "Worker"} · {w.id}</summary>
    <dl className="pipe-pairs">
      <dt>Agent</dt><dd>{w.harness ? harnessName(w.harness) : "Default"}</dd>
      <dt>Model</dt><dd>{w.model || "Default"}</dd>
      {w.effort && <><dt>Effort</dt><dd>{w.effort}</dd></>}
      <dt>Access</dt><dd>{MODE_NAMES[modeOf(w)]}</dd>
      {w.runner && <><dt>Runner</dt><dd>{w.runner}</dd></>}
      {w.secrets.length > 0 && <><dt>Secret names</dt><dd>{w.secrets.join(", ")}</dd></>}
      {w.spawnableBy && <><dt>Delegated by</dt><dd>{w.spawnableBy.join(", ") || "Nobody"}</dd></>}
    </dl>
    <code>workers/{w.id}/worker.md</code>
    {w.instructions && <div className="pipe-text">{w.instructions}</div>}
  </details>;
}

function Visit({ visit: v, summarized }: { visit: PipelineVisit; summarized: boolean }) {
  if (summarized && !v.reason && !v.decisions.length) return null;
  const end = v.reported || v.finished;
  return <div className="pipe-evidence">
    <div className="pipe-meta"><span>{clock(v.started)}</span>{end && <span>{dur(Date.parse(end) - Date.parse(v.started))}</span>}</div>
    {v.error && !summarized && <div className="pipe-error">{v.error}</div>}
    {!summarized && <StepFiles files={v.files} post={v.post} />}
    {v.result && !summarized && <div className="pipe-text">{v.result}</div>}
    {v.reason && <p>{v.reason}</p>}
    {v.decisions.map((d) => <div key={d.gate}><strong>{title(d.gate)} · {d.rejected ? "Rejected" : "Approved"} · {d.by} · {clock(d.at)}</strong><div className="pipe-text">{plainMentions(d.answer)}</div></div>)}
  </div>;
}

// `thread`: whether the step says which one had it, where a run has several.
function Inspector({ pipeline: p, scope, selected, visit, summarized, who, thread, pick, open }: {
  pipeline: Pipeline; scope?: PipelineScope; selected: Point; visit?: PipelineVisit; summarized: boolean; who: Who | null; thread: boolean;
  pick: (key: string) => void; open: () => void;
}) {
  if (!selected) return <div className="pipe-info">No reachable step.</div>;
  const { worker, stage, gate } = selected;
  const deciding = gate && selected.status === "waiting";
  const prompt = gate?.prompt || stage?.prompt || worker?.description;
  const nextGate = stage?.gates[gate ? stage.gates.indexOf(gate) + 1 : 0];
  const starts = gate ? [] : scope?.start.filter((e) => e.stage === stage?.id && e.when);
  return <div className="pipe-info">
    <div className="pipe-group"><h3>{selected.title}</h3>{selected.status && <span className="chip">{labels[selected.status]}</span>}</div>
    {deciding && <div className="pipe-routes"><h4>From</h4>
      <button type="button" onClick={() => pick(stage.id)}><strong><Icon name="back" />{stageTitle(scope, stage.id)}</strong></button>
    </div>}
    {who && <div className="chips launch-opts"><span className="opt opt--static"><RunFace {...who} /></span></div>}
    {!deciding && visit && <Visit visit={visit} summarized={summarized} />}
    {thread && visit?.post && <a href={threadHref(visit.post)} className="btn btn--line btn--sm pe-thread"><Icon name="comment" />Thread</a>}
    {starts?.length > 0 && <div><h4>Start when</h4>{starts.map((e, i) => <p key={i}>{e.when}</p>)}</div>}
    {stage?.description && !gate && <p>{stage.description}</p>}
    {gate?.when && <div><h4>When</h4><p>{gate.when}</p></div>}
    {!deciding && prompt && <div><h4>{gate ? "Question" : stage ? "Instructions" : "Role"}</h4><div className="pipe-text">{prompt}</div></div>}
    {stage?.file && !gate && <code>{stage.file}</code>}
    {stage?.inputs && !gate && <div><h4>Inputs</h4><p>{stage.inputs}</p></div>}
    {!deciding && (gate?.outputs || stage?.outputs) && <div><h4>{gate ? "Decision" : "Output"}</h4><p>{gate?.outputs || stage.outputs}</p></div>}
    {stage?.scope && <button className="btn" type="button" onClick={open}>Open workflow <Icon name="next" /></button>}
    {stage?.extends && <code>{stage.extends}</code>}
    {stage && <div className="pipe-routes"><h4>Next</h4>
      {nextGate ? <button type="button" onClick={() => pick(stage.id + "/" + nextGate.name)}><strong><Icon name="hand" />{title(nextGate.name)}</strong></button> :
        stage.to.map((e, i) => <button type="button" key={i} className={visit?.edge === i ? "taken" : ""} disabled={e.stage === "end"} onClick={() => pick(e.stage)}>
          {e.when && <span>{e.when}</span>}<strong><Icon name={visit?.edge === i ? "check" : "next"} />{stageTitle(scope, e.stage)}</strong>
        </button>)}
    </div>}
    {worker && <Worker worker={worker} />}
    <details className="pipe-detail">
      <summary>Factory · OFS 0.2.0</summary>
      {p.description && <p>{p.description}</p>}
      <code>{p.path} @ {p.revision.slice(0, 8)}</code>
      {p.repositories.map((r) => <p key={r}>{r}</p>)}
      {p.resources.map((x) => <div className="pipe-resource" key={x.file}><span>{x.kind}</span>{x.name}{x.enabled === false && " · Off"}</div>)}
    </details>
  </div>;
}

// `start`: what starts the workflow by itself, in a line on the map, and in full beside the map. `first`: that's what
// needs looking at, so the map opens on it. `onPick`: hears what's picked on the workflow's own map.
export function WorkflowMap({ loc, pipeline: p, run, start, onPick }: {
  loc: Location; pipeline: Pipeline; run?: PipelineRun; start?: { text: string; panel: ReactNode; first: boolean }; onPick?: (key: string) => void;
}) {
  const [scopes, setScopes] = useState<{ graph: PipelineScope; name: string }[]>([]);
  const [picked, setPicked] = useState<{ key: string; index?: number }>(start?.first ? { key: "start" } : undefined);
  const [timeline, setTimeline] = useState(false);
  const [sheet, setSheet] = useState(!!start?.first);
  const scope = scopes.at(-1)?.graph || p.graph;
  const map = useMemo(() => diagram(p, scope, run), [p, scope, run]);
  const gate = run && pendingGate(run);
  const active = picked?.key || (gate ? run.stage + "/" + gate.name : run?.stage) || map.start;
  const selected = map.points.find((n) => n.key === active);
  const index = picked?.index ?? run?.visits.findLastIndex((v) => v.stage === selected?.stage?.id);
  const visit = run?.visits[index];
  const summarized = visit && index === run.visits.length - 1 && ["succeeded", "waiting", "failed"].includes(run.status);
  const inspected = visit && picked?.index != null ? { ...selected, status: attemptStatus(visit, run) } : selected;
  const several = stepWorkers(p).length > 1;
  // Who has a step: a run's own agent, or the one a run would get.
  const whoAt = ({ stage, gate, worker }: Point) => gate || !stage || !worker?.harness ? null : run ? whoDid(loc, run.agents?.[worker.id] || run.agent, worker.model) : whoOf(loc, worker.harness, worker.model);
  const line = (point: Point) => {
    const who = whoAt(point);
    const says = stateOf({ ...point, role: undefined });
    return who ? <WhoLine who={who} says={says || who.model} /> : stateOf(point);
  };
  const pick = (key: string, index?: number) => {
    setPicked({ key, index });
    setSheet(true);
    if (!scopes.length) onPick?.(key);
  };
  const changeScope = (next: typeof scopes) => {
    setScopes(next);
    setPicked(undefined);
    setSheet(false);
  };
  const open = () => changeScope([...scopes, { graph: selected.stage.scope, name: selected.title }]);
  return <div className="pipe-split">
    <div className="pipe-map">
      <div className="pipe-bar">
        {scopes.length > 0 ? <button className="btn btn--sm" onClick={() => changeScope(scopes.slice(0, -1))}><Icon name="back" />{scopes.at(-1).name}</button> :
          <span><Icon name={timeline ? "history" : "branch"} />{timeline ? "Attempts" : scope ? "Workflow" : "Delegation"}</span>}
        {run && <div className="pipe-group">
          {picked && <button className="btn btn--sm btn--ghost" onClick={() => setPicked(undefined)}>Latest</button>}
          <button className="btn btn--sm" onClick={() => setTimeline(!timeline)}>{timeline ? "Map" : "Timeline"}</button>
        </div>}
      </div>
      {timeline && run ? <div className="pipe-log">
        {run.visits.map((v, i) => <button key={i} type="button" aria-pressed={index === i} onClick={() => pick(v.stage, i)}>
          <span>{i + 1}</span><strong>{stageTitle(p.graph, v.stage)}</strong>
          <span>{[labels[attemptStatus(v, run)], whoDid(loc, v.agent || run.agent).name].join(" · ")}</span>
        </button>)}
      </div> : <Drawing map={map} start={scopes.length ? "" : start?.text} active={active} line={line} onPick={pick}
        chip={({ stage, gate }) => !gate && stage?.to.length > 1 && <span className="chip"><Icon name="branch" />{stage.to.length}</span>} />}
    </div>
    <aside className={`pipe-inspect${sheet ? " show" : ""}`} aria-label="Step details">
      <button className="btn btn--sm pipe-back" onClick={() => setSheet(false)}><Icon name="back" />{timeline ? "Timeline" : "Map"}</button>
      {active === "start" ? start?.panel : <Inspector key={active} pipeline={p} scope={scope} selected={inspected} visit={visit} summarized={summarized} who={selected ? whoAt(selected) : null} thread={several} pick={pick} open={open} />}
    </aside>
  </div>;
}
