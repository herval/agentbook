import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { pendingGate } from "../../../plugin/shared/pipelines.ts";
import type { Pipeline, PipelineRun, PipelineScope, PipelineVisit, PipelineWorker } from "../../../plugin/shared/pipelines.ts";
import { clock, dur } from "../../lib/format.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { Icon } from "../Icon.tsx";
import { labels } from "./data.ts";
import { attemptStatus, diagram, stageTitle, title, wire, type Box, type Diagram, type Point } from "./diagram.ts";

function Drawing({ map, active, onPick }: { map: Diagram; active: string; onPick: (key: string) => void }) {
  const board = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const mark = useId();
  useLayoutEffect(() => {
    const div = board.current;
    const buttons = Array.from(div.querySelectorAll<HTMLElement>("[data-point]"));
    function draw() {
      const boxes = new Map<string, Box>();
      for (const el of buttons) boxes.set(el.dataset.point, { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
      let lane = 0;
      const width = div.clientWidth;
      const sequence = map.points.map((p) => p.key);
      const next = map.edges.map((e) => {
        const a = boxes.get(e.from), b = boxes.get(e.to);
        if (!a || !b) return "";
        const adjacent = sequence.indexOf(e.to) === sequence.indexOf(e.from) + 1;
        return wire(a, b, adjacent, adjacent ? 0 : lane++, width);
      });
      setPaths(next);
    }
    const observer = new ResizeObserver(draw);
    observer.observe(div);
    for (const el of buttons) observer.observe(el);
    draw();
    return () => observer.disconnect();
  }, [map]);
  useLayoutEffect(() => {
    const el = board.current?.querySelector<HTMLElement>("[aria-pressed=true]");
    const container = board.current?.parentElement;
    if (!el || !container) return;
    const pos = el.offsetTop - container.scrollTop;
    if (pos < 8 || pos + el.offsetHeight > container.clientHeight - 10) container.scrollTop = el.offsetTop - container.clientHeight / 2 + el.offsetHeight / 2;
  }, [active]);
  return (
    <div className="pipe-canvas">
      <div className="pipe-drawing" role="group" aria-label="Workflow map" ref={board}>
        <svg aria-hidden="true" className="pipe-wires">
          <defs>
            {["muted", "active", "used"].map((c) => (
              <marker key={c} id={mark + c} orient="auto" markerWidth="8" markerHeight="8" refX="5" refY="3" markerUnits="userSpaceOnUse">
                <path className={c} fill="currentColor" d="M0 0L6 3 0 6z" />
              </marker>
            ))}
          </defs>
          {map.edges.map((e, i) => {
            const color = e.taken ? "used" : e.from === active ? "active" : "muted";
            return paths[i] && <path key={i} className={color} fill="none" stroke="currentColor" strokeWidth={e.taken ? 2.5 : 1.6} strokeDasharray={e.condition && !e.taken ? "5 4" : undefined} d={paths[i]} markerEnd={`url(#${mark + color})`} />;
          })}
        </svg>
        {map.points.map((point) => {
          const { key, stage, title, gate, status } = point;
          if (point.terminal) return <span data-point={key} key={key} className={`pipe-end ${status || ""}`}>{title}</span>;
          const routes = stage?.to.length || 0;
          return <button type="button" key={key} data-point={key} aria-pressed={active === key}
            className={`pipe-node ${gate ? "gate" : ""} is-${status || "pending"}`} onClick={() => onPick(key)}>
            <span className="pipe-step">
              {status === "succeeded" ? <Icon name="check" /> : status === "failed" || status === "rejected" ? <Icon name="alert" /> :
                gate ? <Icon name="hand" /> : !stage ? <Icon name="agents" /> : stage.scope ? <Icon name="grid" /> : String(point.order).padStart(2, "0")}
            </span>
            <span className="pipe-row-text">
              <strong>{title}</strong>
              <span className="pipe-line">{status ? labels[status] : point.role}{(point.visits || 0) > 1 && ` · ${point.visits} visits`}</span>
            </span>
            {routes > 1 && !gate && <span className="chip"><Icon name="branch" />{routes}</span>}
          </button>;
        })}
      </div>
    </div>
  );
}

function Worker({ worker: w }: { worker: PipelineWorker }) {
  return <details className="pipe-detail">
    <summary>{w.lead ? "Foreman" : "Worker"} · {w.id}</summary>
    <dl className="pipe-pairs">
      <dt>Harness</dt><dd>{w.harness || "Default"}</dd>
      <dt>Model</dt><dd>{w.model || "Agent default"}</dd>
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
    {v.result && !summarized && <div className="pipe-text">{v.result}</div>}
    {v.reason && <p>{v.reason}</p>}
    {v.decisions.map((d) => <div key={d.gate}><strong>{title(d.gate)} · {d.rejected ? "Rejected" : "Approved"} · {d.by} · {clock(d.at)}</strong><div className="pipe-text">{plainMentions(d.answer)}</div></div>)}
  </div>;
}

function Inspector({ pipeline: p, scope, selected, visit, summarized, pick, open }: {
  pipeline: Pipeline; scope?: PipelineScope; selected: Point; visit?: PipelineVisit; summarized: boolean;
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
    {!deciding && visit && <Visit visit={visit} summarized={summarized} />}
    {starts?.length > 0 && <div><h4>Start when</h4>{starts.map((e, i) => <p key={i}>{e.when}</p>)}</div>}
    {stage?.description && !gate && <p>{stage.description}</p>}
    {stage?.inputs && !gate && <div><h4>Inputs</h4><p>{stage.inputs}</p></div>}
    {gate?.when && <div><h4>When</h4><p>{gate.when}</p></div>}
    {!deciding && prompt && <div><h4>{gate ? "Question" : stage ? "Instructions" : "Role"}</h4><div className="pipe-text">{prompt}</div></div>}
    {stage?.file && !gate && <code>{stage.file}</code>}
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

export function WorkflowMap({ pipeline: p, run }: { pipeline: Pipeline; run?: PipelineRun }) {
  const [scopes, setScopes] = useState<{ graph: PipelineScope; name: string }[]>([]);
  const [picked, setPicked] = useState<{ key: string; index?: number }>();
  const [timeline, setTimeline] = useState(false);
  const [sheet, setSheet] = useState(false);
  const scope = scopes.at(-1)?.graph || p.graph;
  const map = useMemo(() => diagram(p, scope, run), [p, scope, run]);
  const gate = run && pendingGate(run);
  const active = picked?.key || (gate ? run.stage + "/" + gate.name : run?.stage) || map.start;
  const selected = map.points.find((n) => n.key === active);
  const index = picked?.index ?? run?.visits.findLastIndex((v) => v.stage === selected?.stage?.id);
  const visit = run?.visits[index];
  const summarized = visit && index === run.visits.length - 1 && ["succeeded", "waiting", "failed"].includes(run.status);
  const inspected = visit && picked?.index != null ? { ...selected, status: attemptStatus(visit, run) } : selected;
  const pick = (key: string, index?: number) => {
    setPicked({ key, index });
    setSheet(true);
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
          <span>{labels[attemptStatus(v, run)]}</span>
        </button>)}
      </div> : <Drawing map={map} active={active} onPick={pick} />}
    </div>
    <aside className={`pipe-inspect${sheet ? " show" : ""}`} aria-label="Step details">
      <button className="btn btn--sm pipe-back" onClick={() => setSheet(false)}><Icon name="back" />{timeline ? "Timeline" : "Map"}</button>
      <Inspector key={active} pipeline={p} scope={scope} selected={inspected} visit={visit} summarized={summarized} pick={pick} open={open} />
    </aside>
  </div>;
}
