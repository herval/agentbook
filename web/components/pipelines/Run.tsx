import { useEffect, useRef, useState } from "react";
import { firstStage, harnessName, lastVisit, modeOf, pendingGate, PIPELINE_LIMIT, runStage, stepWorkers } from "../../../plugin/shared/pipelines.ts";
import type { Pipeline, PipelineAction, PipelineRun, PipelineSummary, PipelineWorker } from "../../../plugin/shared/pipelines.ts";
import { post } from "../../lib/api.ts";
import { dayTime, dur, tooLong } from "../../lib/format.ts";
import { useDraft } from "../../lib/hooks.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { go, replaceHash, threadHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { SendBox, SendButton } from "../SendBox.tsx";
import { address, endpoint, href, labels, request, useRead, type Location } from "./data.ts";
import { stageTitle, title } from "./diagram.ts";
import { StepFiles } from "./StepFiles.tsx";
import { WorkflowMap } from "./WorkflowMap.tsx";

export function Issue({ error, refresh }: { error?: string; refresh: () => void }) {
  return error ? <div className="pipe-issue" role="alert"><Icon name="alert" />{error}<button type="button" className="btn btn--sm" onClick={refresh}>Try again</button></div> : null;
}

export function State({ run }: { run: PipelineSummary }) {
  return <span className={`pipe-state is-${run.status}`}><i />{labels[run.status]}</span>;
}

// Plain HTTP on a local network has getRandomValues but no randomUUID.
export function runId() {
  return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
}

type Sent = { id?: string; thread?: string; warning?: string; gone?: boolean; revision?: string; branch?: string; path?: string; digest?: string; stale?: string };
// `send` gives back what the machine answered, or nothing where the command failed.
export function useCommand(loc: Location) {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function send(fields: object): Promise<Sent | null> {
    if (lock.current) return null;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const r = await post<Sent>(endpoint(loc.workspace), { ...address(loc), ...fields }, { quiet: true });
      if (!r.ok) throw Error(r.data.error || "Couldn't send the pipeline action.");
      if (r.data.warning) setError(r.data.warning);
      return r.data;
    } catch (e) {
      setError(e.message);
      return null;
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  return { send, busy, error, setError };
}

// What the agents of these steps can get at, and in a run nobody is there for.
const works = (s: Pick<PipelineWorker, "mode" | "edits">) => modeOf(s) !== "plan";
const reach = (steps: Pick<PipelineWorker, "harness" | "mode" | "edits">[]) =>
  `${[...new Set(steps.map((s) => harnessName(s.harness)))].join(" and ")} can ${steps.some(works) ? "change files, run commands" : "read uncommitted changes"} and use configured tools.`;
export const alone = (steps: Parameters<typeof reach>[0]) => `Starts ${steps.some(works) ? "this version" : "the newest commit"} unattended. ${reach(steps)}`;

// Each worker with a step, and the agents on the machine that can be that
// worker. `agents`: which one each is, `agent` the first step's.
export function useTeam(loc: Location, p: Pipeline) {
  const [picked, pick] = useState<Record<string, string>>({});
  const team = stepWorkers(p).map((worker) => {
    const agents = loc.source.agents.filter((a) => a.harness === worker.harness);
    return { ...worker, agents, agent: agents.find((a) => a.id === picked[worker.id]) || agents[0] };
  });
  const several = team.length > 1;
  // By the steps a worker has: nobody but the file knows what the worker is called.
  const called = (id: string) => several ? p.graph.stages.filter((s) => s.worker === id).map((s) => stageTitle(p.graph, s.id)).join(", ") : "Agent";
  const without = team.find((w) => !w.agent);
  const first = firstStage(p);
  const agents = without ? {} : Object.fromEntries(team.map((w) => [w.id, w.agent.id]));
  // The steps that change files, by name.
  const edits = p.graph.stages.filter((s) => team.some((w) => works(w) && w.id === s.worker)).map((s) => stageTitle(p.graph, s.id));
  return {
    team, called, first,
    // Those there's no choice of.
    names: [...new Set(team.filter((w) => w.agents.length === 1).map((w) => w.agent.name))].join(", "),
    missing: without && `No active ${harnessName(without.harness)} agent on ${loc.source.machine}.`,
    args: { agent: agents[first?.worker], ...(several ? { agents } : {}) },
    edits,
    reads: reach(team),
    picks: team.map((w) => w.agents.length > 1 && <label key={w.id} className="field">{called(w.id)}
      <select value={w.agent.id} onChange={(e) => pick({ ...picked, [w.id]: e.target.value })}>{w.agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
    </label>),
  };
}

export function Launch({ loc, pipeline: p }: { loc: Location; pipeline: Pipeline }) {
  const { names, first, missing, args, edits, reads, picks } = useTeam(loc, p);
  const [input, setInput] = useState("");
  const [id, setId] = useState("");
  const { send, busy, error } = useCommand(loc);
  const close = () => !busy && setId("");
  if (missing) return <span className="pipe-error">{missing}</span>;
  return <>
    <button type="button" className="btn btn--dark" onClick={() => setId(runId())}><Icon name="play" />Run</button>
    <Dialog label="Run workflow" className="pipe-dialog" open={!!id} onClose={close}>
      <form className="pipe-form" onSubmit={async (ev) => {
        ev.preventDefault();
        const sent = await send({ action: "run", id, ...args, version: 0, input, revision: p.revision, path: p.path });
        // A machine with an agentbook-cli from before a run had a thread has its page.
        if (sent) go(sent.thread ? threadHref(sent.thread) : href(loc, { run: id }));
      }}>
        <div className="pipe-tools">
          <h2>{p.name}</h2>
          <button type="button" className="btn btn--sm btn--ghost" disabled={busy} aria-label="Close" title="Close" onClick={close}><Icon name="x" /></button>
        </div>
        <dl className="pipe-pairs">
          <dt>Workflow</dt><dd><code>{p.path}</code></dd>
          <dt>Commit</dt><dd><code>{p.revision.slice(0, 12)}</code></dd>
          <dt>Checkout</dt><dd>{loc.source.machine} · {loc.source.root}</dd>
          {names && <><dt>Agents</dt><dd>{names}{!edits.length && " · Plan mode"}</dd></>}
          {edits.length ? <><dt>Changes files</dt><dd>{edits.join(", ")}</dd></> : !names && <><dt>Mode</dt><dd>Plan</dd></>}
        </dl>
        {picks}
        <label className="field">Input
          <textarea rows={5} maxLength={6000} autoFocus placeholder={first?.inputs || "Describe the work or paste the input"} value={input} onChange={(e) => setInput(e.target.value)} />
        </label>
        <div className="pipe-caution">Run trusted workflows only. {reads}</div>
        {error && <div role="alert" className="pipe-error">{error}</div>}
        <button type="submit" className="btn btn--dark" disabled={busy}><Icon name="play" />{busy ? "Starting…" : "Start run"}</button>
      </form>
    </Dialog>
  </>;
}

// The page of a run from before runs had a thread, or on a machine whose agentbook-cli starts none. Any other's is that.
export function RunPage({ loc, id }: { loc: Location; id: string }) {
  const remote = useRead<{ run: PipelineRun }>(request(loc, "run", { id }), ({ run }) =>
    run.status === "running" ? 1800 : run.status === "waiting" ? 5000 : 0);
  const { send, busy, error } = useCommand(loc);
  const r = remote.data?.run;
  useEffect(() => { if (r?.thread) replaceHash(threadHref(r.thread)); }, [r?.thread]);
  if (!r || r.thread) return remote.error ? <Issue {...remote} /> : <Loading />;
  const { path, revision, agent, version } = r;
  const act = async (action: PipelineAction, answer = "", edge?: number) => {
    const sent = !!(await send({ id, action, agent, version, answer, edge, path, revision }));
    if (sent) remote.refresh();
    return sent;
  };
  const gate = pendingGate(r);
  const { result, files } = lastVisit(r);
  // With several agents, each step on the map says which, and links its thread.
  const several = stepWorkers(r.definition).length > 1;
  const elapsed = (r.status === "running" || r.status === "waiting" ? Date.now() : Date.parse(r.updated)) - Date.parse(r.started);
  return <>
    <Issue {...remote} />
    <section className="card pipe-workflow">
      <header className="pipe-heading">
        <div>
          <div className="pipe-group"><h2>{r.name}</h2><State run={r} /></div>
          <div className="pipe-meta">
            <span>{dayTime(r.started)}</span>
            {r.automation && <span>Scheduled</span>}
            <code><Icon name="commit" /> {r.revision.slice(0, 8)}</code>
            <span>{dur(Math.max(0, elapsed))}</span>
          </div>
        </div>
        <div className="pipe-group">
          {r.post && !several && <a href={threadHref(r.post)} className="btn btn--line btn--sm"><Icon name="comment" />Thread</a>}
          {r.status === "running" && <button type="button" disabled={busy} className="btn btn--sm" onClick={() => act("stop")}><Icon name="stop" />Stop</button>}
          {r.status === "failed" && r.visits.length < PIPELINE_LIMIT && <button type="button" disabled={busy} className="btn btn--dark btn--sm" onClick={() => act("retry")}><Icon name="repeat" />Retry step</button>}
        </div>
      </header>
      {r.input && <details className="pipe-requires"><summary>Input</summary><div className="pipe-text">{r.input}</div></details>}
      {r.error && <div className="pipe-issue" role="alert"><Icon name="alert" />{r.error}</div>}
      {error && <div className="pipe-issue" role="alert">{error}</div>}
      {gate && <Decision key={version} run={r} busy={busy} act={act} />}
      {r.status === "succeeded" && <details className="pipe-result" open><summary>Result</summary><StepFiles files={files} post={lastVisit(r).post} /><div className="pipe-text">{result}</div></details>}
      <WorkflowMap loc={loc} pipeline={r.definition} run={r} />
    </section>
  </>;
}

const DECISION_MAX = 1600; // what the machine running the pipeline takes (protocol.ts's post.pipeline)
// What you decide, in the box a message is written in (SendBox), with its two ways to go where Send is. The box has no
// onSend, so Enter is a new line in it: neither way is one to go by accident.
function Decision({ run, busy, act }: {
  run: PipelineRun; busy: boolean; act: (action: PipelineAction, answer: string, edge?: number) => Promise<boolean>;
}) {
  const gate = pendingGate(run);
  const stage = runStage(run);
  const visit = lastVisit(run);
  const draft = `pipe:${run.id}:${run.version}`;
  const [answer, setAnswer] = useDraft(draft);
  const [edge, setEdge] = useState(0);
  const choose = stage.gates.length === visit.decisions.length + 1 && !!stage.to[0].when;
  const decide = async (action: "approve" | "reject") => {
    const over = tooLong("Decisions", answer.trim(), DECISION_MAX);
    if (over) return toast(over);
    if (await act(action, answer.trim(), (action === "approve" && edge) || undefined)) setAnswer("");
  };
  return (
    <section className="pipe-decision" aria-label="Approval">
      <h3><Icon name="hand" />{gate.prompt}</h3>
      <StepFiles files={visit.files} post={visit.post} />
      <div className="pipe-text">{visit.result}</div>
      {visit.decisions.map((decision) => <div key={decision.gate}>{title(decision.gate)} · {plainMentions(decision.answer)}</div>)}
      {choose && <fieldset>
        <legend>Next step</legend>
        {stage.to.map((e, i) => <label key={i}><input type="radio" name="route" checked={edge === i + 1} onChange={() => setEdge(i + 1)} />{e.when} → {stageTitle(run.definition.graph, e.stage)}</label>)}
      </fieldset>}
      <strong>{gate.outputs}</strong>
      <form className="cmt-form" onSubmit={(ev) => {
        ev.preventDefault();
        void decide("approve");
      }}>
        <SendBox draft={draft} stageKey={null} placeholder="Your decision" label={gate.outputs || "Your decision"} extra={
          <button className="btn btn--line" type="button" disabled={busy} onClick={() => void decide("reject")}>Reject</button>
        }>
          <SendButton says="Approve" icon="check" off={busy || !answer.trim() || (choose && !edge)} />
        </SendBox>
      </form>
    </section>
  );
}
