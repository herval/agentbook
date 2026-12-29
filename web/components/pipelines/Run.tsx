import { useEffect, useState } from "react";
import { lastVisit, pendingGate, PIPELINE_LIMIT, runStage, stepWorkers } from "../../../plugin/shared/pipelines.ts";
import type { PipelineAction, PipelineRun, PipelineSummary } from "../../../plugin/shared/pipelines.ts";
import { dayTime, dur, tooLong } from "../../lib/format.ts";
import { useDraft } from "../../lib/hooks.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { replaceHash, threadHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import { Icon } from "../Icon.tsx";
import { Loading } from "../Loading.tsx";
import { SendBox, SendButton } from "../SendBox.tsx";
import { labels, request, useCommand, useRead, type Location } from "./data.ts";
import { stageTitle, title } from "./diagram.ts";
import { StepFiles } from "./StepFiles.tsx";
import { WorkflowMap } from "./WorkflowMap.tsx";

export function Issue({ error, refresh }: { error?: string; refresh: () => void }) {
  return error ? <div className="pipe-issue" role="alert"><Icon name="alert" />{error}<button type="button" className="btn btn--sm" onClick={refresh}>Try again</button></div> : null;
}

export function State({ run }: { run: PipelineSummary }) {
  return <span className={`pipe-state is-${run.status}`}><i />{labels[run.status]}</span>;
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
