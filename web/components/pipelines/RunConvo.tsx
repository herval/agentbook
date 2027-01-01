// What's under a run's row (RunRow.tsx), wherever that is: all of the run in the order it went, or one face's part of it: a
// step's own thread, or an approval. At the end, where the run is now (RunNow): its step at work, what it asks, why it
// stopped. And the box to write to it.
import { useRef, type ReactNode } from "react";
import { runPart } from "../../../plugin/shared/pipelines.ts";
import type { PipelineCourse } from "../../../plugin/shared/pipelines.ts";
import { clock, dur, firstLine } from "../../lib/format.ts";
import { useDraft, useNow } from "../../lib/hooks.ts";
import { routineHref, threadPageHref } from "../../lib/route.ts";
import { labels, pipelineAt } from "./data.ts";
import { ResultActions } from "../../views/flows/ResultActions.tsx";
import { useApp } from "../../lib/store.ts";
import { subAt } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import { loadOlder } from "../../lib/thread.ts";
import type { Message, Question, ThreadDetail } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { AskBlock, InConvo } from "../post/Ask.tsx";
import { Bubble } from "../thread/Bubble.tsx";
import { nowOf } from "../thread/Live.tsx";
import { StepWords } from "../thread/StepName.tsx";
import { SideBox, SubBody, SubFoot } from "../thread/SubPane.tsx";
import { useSubs } from "../thread/Subs.tsx";
import type { TabsOn } from "../thread/SubTabs.tsx";
import { RunAsk, RunFailed, SHORT, StepChip, StepTold, roomy } from "./control.tsx";
import { ApproverAvatar, approver, doer, going, useAsks } from "./RunRow.tsx";
import type { Run } from "./RunRow.tsx";
import { keyAt, spent } from "./row.ts";
import { decided, stepOf } from "./said.tsx";

const lastOf = (s: Run) => s.pipeline.visits.at(-1);
const nowStep = (s: Run) => stepOf(s.pipeline, s.pipeline.stage);

// The step at work, with what its agent is doing: to that step.
export function RunLive({ s }: { s: Run }) {
  const v = lastOf(s);
  const live = useApp((st) => nowOf(s.id, st));
  const now = useNow(1000);
  const step = nowStep(s);
  if (!step || s.pipeline.status !== "running") return null;
  const doing = live?.step ? (live.step.kind === "say" ? firstLine(live.step.text) : <StepWords thread={v.post || s.id} st={live.step} plain />) : v.post || s.mine === false ? "Working" : "Starting";
  const line = (
    <>
      {step.kind ? <Icon name={step.kind === "code" ? "code" : step.kind === "decide" ? "branch" : "hand"} /> : <Avatar agent={v.agent ?? step.agent} size="av--xs" />}
      <b>{step.name}</b>
      <span className="muted">{doing}</span>
      <time>{dur(now - Date.parse(v.started))}</time>
    </>
  );
  if (!v.post) return <div className="live pw-live">{line}</div>;
  return <a className="live pw-live" href={threadPageHref(v.post)}>{line}<Icon name="next" /></a>;
}

// Whether a message has why the run failed, which is said where the run is now and not before that.
const why = (c: PipelineCourse, m: Message) => {
  const p = runPart(m.id);
  return c.status === "failed" && p?.what === "failed" && p.visit === c.visits.length - 1;
};

// Where it is now. `qs`: what it asks. `said`: the run's messages. `href`: on a card, the run's own page, for what the card
// has no room for.
export function RunNow({ s, qs, said, href }: { s: Run; qs: Question[]; said?: Message[]; href?: string }) {
  const { status, error } = s.pipeline;
  const asks = useAsks(s);
  const ahead = s.pipeline.waitingFor;
  const name = useApp((app) => ahead && (app.rows[ahead]?.title || app.data?.flow_runs?.find((x) => x.post === ahead)?.name));
  if (ahead && status === "running") return <p className="pw-note">{ahead === s.id || ahead === s.pipeline.run ? "Waiting for the previous step to finish." :
    <>Waiting for <a href={threadPageHref(ahead)}>{name || "another run"}</a>.</>}</p>;
  if (status === "replaced") return <p className="pw-note">Replaced {s.pipeline.replacedBy && <a href={threadPageHref(s.pipeline.replacedBy)}>Open new run</a>}</p>;
  if (asks.length) return <>{asks.map((q) => <InConvo key={q.id} thread={{ agent: nowStep(s).agent }}><AskBlock q={q} by={nowStep(s).name} /></InConvo>)}</>;
  if (status === "running") return <RunLive s={s} />;
  if (status === "waiting") return <>{qs.filter((q) => q.post === s.id && !q.answered).map((q) => <InConvo key={q.id} thread={s}><RunAsk s={s} q={q} href={href} /></InConvo>)}</>;
  if (status === "failed") {
    const m = said?.find((x) => why(s.pipeline, x));
    return (
      <InConvo thread={s}>
        <RunFailed s={s} card={!!href}>
          {m && (m.text.length > SHORT || !!m.files?.length) && <Bubble m={m} s={s} chat />}
        </RunFailed>
      </InConvo>
    );
  }
  if (status === "stopped")
    return (
      <p className="pw-note">
        <Icon name="stop" />
        {error || `${approver(s)} stopped the run on ${nowStep(s)?.name}.`}
      </p>
    );
  return null;
}

// A yes or a no with no words.
function Decision({ s, visit, n }: { s: Run; visit: number; n: number }) {
  const v = s.pipeline.visits[visit];
  return (
    <div className="cmt pw-just">
      <ApproverAvatar s={s} size="av--sm" />
      <div className="cmt-wide">
        <div className="cmt-bub">
          <b>
            {approver(s)} <span className="via">{decided(s.pipeline, v, n)}</span>
          </b>
        </div>
        <div className="cmt-meta">
          <time>{clock(v.decisions[n].at)}</time>
        </div>
      </div>
    </div>
  );
}

// What it was started with, without the line that's its title.
function typed(s: Run, m: Message): Message {
  const [first, ...rest] = (m.text || "").split("\n");
  const more = rest.join("\n").trim();
  return more && first.trim() === s.title?.trim() ? { ...m, text: more } : m;
}

// What was said on it and decided, in order: all of it, or of the visits `only` takes. Why the last step failed is in what's
// under that.
function told(s: Run, messages: Message[], only: (visit: number | undefined, gate?: number) => boolean = () => true): { at: string; key: string; el: ReactNode }[] {
  const c = s.pipeline;
  const said = new Set<string>();
  const rows = messages.flatMap((m) => {
    const p = runPart(m.id);
    if (p?.what === "answer") said.add(`${p.visit}-${p.gate}`);
    if (why(c, m)) return [];
    // Why its machine ended a step is with the run, not in the message.
    const ended = p?.what === "failed" && !c.visits[p.visit]?.told && c.visits[p.visit]?.error;
    return only(p?.visit, p?.gate) ? [{ at: m.at, key: m.id, el: <Bubble m={p?.what === "input" ? typed(s, m) : ended ? { ...m, text: ended } : m} s={s} tab /> }] : [];
  });
  c.visits.forEach((v, visit) =>
    v.decisions.forEach((d, n) => {
      if (!said.has(`${visit}-${n}`) && only(visit, n)) rows.push({ at: d.at, key: `${visit}-${n}`, el: <Decision s={s} visit={visit} n={n} /> });
    }),
  );
  return rows.sort((a, b) => a.at.localeCompare(b.at));
}
const Rows = ({ rows }: { rows: ReturnType<typeof told> }) => <>{rows.map((r) => <div key={r.key} className="pw-said">{r.el}</div>)}</>;

// What's under a run's row, by the face that's open there (RunTabs): all of it, or that one's.
interface Under {
  detail: ThreadDetail;
  on: TabsOn;
}
export function RunBody({ detail, on }: Under) {
  const s = detail as unknown as Run;
  const qs = useApp((st) => st.data?.questions) || NONE;
  const messages = (detail.messages || []).filter((m) => !m.queued);
  const at = keyAt(s.pipeline, on.picked?.id);
  if (at) return <RunPane s={s} at={at} x={on.x} messages={messages} qs={qs} />;
  return (
    <>
      {detail.older && (
        <button className="more-c" type="button" data-older onClick={() => loadOlder()}>
          Show earlier messages
        </button>
      )}
      {s.pipeline.replaces && <p className="pw-note"><a href={threadPageHref(s.pipeline.replaces)}>Previous approval</a></p>}
      {s.pipeline.worktree && s.pipeline.pipeline && <p className="pw-note">
        <Icon name="worktree" /> <a href={s.pipeline.pipeline.startsWith("routine:") ? routineHref(s.pipeline.pipeline.slice(8)) : pipelineAt(s.pipeline.pipeline)}>{s.pipeline.worktree}</a>
      </p>}
      <Rows rows={told(s, messages)} />
      <RunNow s={s} qs={qs} said={messages} />
      {s.mine !== false && !!s.pipeline.run && <ResultActions key={s.id} name={s.pipeline.name} at={s.started} status={labels[s.pipeline.status]}
        thread={s.id} version={s.pipeline.version} count={s.pipeline.visits.length} />}
    </>
  );
}
// Whether a step is where the run failed: what goes on with it is the run's (RunNow), so its thread has no box there.
const failedAt = (c: Run["pipeline"], at: string) => c.status === "failed" && c.stage === at;
// The box under that: to the step that's open, or on all of the run to the one at work, whose part opens as that's sent.
// What you were writing there as the run ended can still go to its last step: the box stays until that's sent.
export function RunFoot({ detail, on }: Under) {
  const s = detail as unknown as Run;
  const c = s.pipeline;
  const subs = useSubs(s);
  const [draft] = useDraft(`c:${s.id}`);
  const left = useRef("");
  if (c.status === "succeeded" && draft.trim()) left.current = s.id;
  const at = keyAt(c, on.picked?.id);
  if (at) return on.x && !failedAt(c, at) ? <SubFoot parent={s} x={on.x} /> : null;
  const doing = lastOf(s).post && (c.status === "running" || left.current === s.id) ? subAt(subs, lastOf(s).post) : null;
  const sent = () => {
    left.current = "";
    on.pick(doing.id);
  };
  return doing ? <SideBox r={doing.thread} of={s.id} name={nowStep(s).name} onSent={sent} /> : null;
}
const NONE: never[] = [];

// One face's. `x`: a step's own thread, where you see that.
function RunPane({ s, at, x, messages, qs }: { s: Run; at: string; x: Sub | null; messages: Message[]; qs: Question[] }) {
  const c = s.pipeline;
  const [stage, selected] = at.split("/");
  const gate = stepOf(c, stage)?.kind === "approval" ? "0" : selected;
  const last = c.visits.length - 1;
  const here = c.visits[last]?.stage === stage && c.status !== "succeeded";
  const mine = s.mine !== false;
  if (x)
    return (
      <>
        <p className="pw-open">
          <a href={threadPageHref(x.thread.id)}>
            Open thread
            <Icon name="next" />
          </a>
        </p>
        {mine && <StepTold key={stage} s={s} stage={stage} open={false} />}
        <SubBody parent={s} x={x} act={!failedAt(c, at)} />
        {here && (c.status === "failed" || c.status === "stopped") && <RunNow s={s} qs={qs} said={messages} />}
      </>
    );
  const now = here && (gate == null ? !c.visits[last].reported : c.visits[last].decisions.length === Number(gate) && !!c.visits[last].reported);
  const asking = now && gate != null && c.status === "waiting" && qs.find((q) => q.post === s.id && !q.answered);
  const rows = told(s, messages, (visit, n) => c.visits[visit]?.stage === stage && String(n ?? "") === (gate ?? ""));
  // In All the full report is already above the question. On the approval
  // itself, a long report shouldn't push the choices off the phone screen.
  const report = asking && asking.fields && messages.find((m) => {
    const part = runPart(m.id);
    return part?.what === "step" && part.visit === last;
  });
  const come = c.visits.some((v) => v.stage === stage);
  // A stopped or a failed run can go on, so what's after that is still to come.
  const over = c.status === "succeeded" || c.status === "rejected" || c.status === "replaced" || (!going(c) && !roomy(c));
  return (
    <>
      {mine && !asking && <StepTold key={at} s={s} stage={stage} gate={gate == null ? undefined : Number(gate)} open={!rows.length} />}
      <Rows rows={rows} />
      {report && <details key={report.id} className="pw-how pw-report">
        <summary>View result</summary>
        <Bubble m={report} s={s} tab />
      </details>}
      {now && <RunNow s={s} qs={qs} said={messages} />}
      {!rows.length && !now && (over || !mine) && <p className="pw-empty">{over ? "Skipped." : "Not started."}</p>}
      {mine && gate == null && !come && !over && <div className="pw-ways"><StepChip s={s} stage={stage} /></div>}
    </>
  );
}

// How long each step was at work, beside the conversation.
export function RunTimes({ s }: { s: Run }) {
  const c = s.pipeline;
  const now = useNow(c.status === "running" ? 1000 : 3600e3);
  const list = spent(c, now);
  const most = Math.max(1, ...list.map((x) => x.ms));
  return (
    <div className="pw-time">
      {list.map(({ stage, ms }) => {
        const step = stepOf(c, stage);
        return (
          <div key={stage} className={c.status === "running" && c.stage === stage ? "is-now" : undefined} title={step.kind ? undefined : doer(step.agent)}>
            {step.kind ? <Icon name={step.kind === "code" ? "code" : step.kind === "decide" ? "branch" : "hand"} /> : <Avatar agent={step.agent} size="av--xs" />}
            <span>
              <b>{step.name}</b>
              <i style={{ width: `${Math.max(3, (ms / most) * 100)}%` }} />
            </span>
            <span>{ms < 60e3 ? dur(ms) : `${Math.round(ms / 60e3)}m`}</span>
          </div>
        );
      })}
    </div>
  );
}
