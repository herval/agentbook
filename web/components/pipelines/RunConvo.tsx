// What's under a run's row (RunRow.tsx), wherever that is: all of the run in the order it went, or one face's part of it: a
// step's own thread, or an approval. At the end, where the run is now (RunNow): its step at work, what it asks, why it
// stopped. And the box to write to it.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { runPart } from "../../../plugin/shared/pipelines.ts";
import type { PipelineCourse } from "../../../plugin/shared/pipelines.ts";
import { clock, dur, firstLine } from "../../lib/format.ts";
import { useSelection } from "../../lib/flow-drafts.ts";
import { useDraft, useNow } from "../../lib/hooks.ts";
import { routineHref, threadPageHref } from "../../lib/route.ts";
import { labels, pipelineAt } from "./data.ts";
import { ResultActions, useResultPanel } from "../../views/flows/ResultActions.tsx";
import { useApp } from "../../lib/store.ts";
import { useWordComments } from "../../lib/word-comments.ts";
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
import { ReplyCard, useSending } from "../thread/ReplyBox.tsx";
import { useStaged } from "../thread/staged.tsx";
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

// The live box follows the run. A draft left there when the run finishes
// still belongs to that box, separate from a reply to a particular step.
function useRunRecipient(s: Run, on: TabsOn) {
  const key = `c:${s.id}`;
  const [draft] = useDraft(key);
  const files = useStaged(key);
  const sending = useSending((st) => st[key]);
  const flow = useSelection((st) => st[key]);
  const quotes = useWordComments((st) => st.of[s.id]?.length);
  const { status } = s.pipeline;
  // Keep focus even when the person erases the last character to start
  // over. Leaving All (including a successful send) releases the box.
  const left = useRef("");
  if (status !== "succeeded" || on.picked?.id) left.current = "";
  else if (draft.trim() || files.length || sending || flow || quotes) left.current = s.id;
  return status === "running" || left.current === s.id ? lastOf(s).post : null;
}

type Layout = "thread" | "workbench" | "bar";
type ReplyAt = { x: Sub; name: string; layout: Layout; after: string; before?: string; replyTo?: string };

// Use the visit's actual thread. A loop can reuse one thread or start a
// different one on another agent. Give each thread exactly one draft.
function replyPlaces(s: Run, on: TabsOn, live: string | null, layout: Layout) {
  const places = new Map<number, ReplyAt>();
  if (s.mine === false || s.archived || s.off) return places;
  const threads = new Map(on.tabs.filter((x) => x.thread && x.can.say === "direct").map((x) => [x.thread.id, x]));
  const c = s.pipeline;
  const next = new Map<string, string>();
  for (let i = c.visits.length - 1; i >= 0; i--) {
    const v = c.visits[i];
    if (!v.post || v.post === s.id) continue;
    const before = next.get(v.post);
    next.set(v.post, v.started);
    if (!before && v.post === live) continue;
    const x = threads.get(v.post);
    if (!x || x.thread.off || x.thread.archived) continue;
    const step = stepOf(c, v.stage);
    if (!step || step.kind) continue;
    const after = v.reported || v.finished;
    // During a return to the same agent, quotes use the run's live box.
    if (after) places.set(i, { x, name: step.name, layout, after, before, replyTo: live === v.post ? undefined : v.post });
  }
  return places;
}

function StepReplies({ s, at }: { s: Run; at: ReplyAt }) {
  const el = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  // Reading the full child conversation for every step at once makes
  // opening a long run expensive. The box can take a draft immediately.
  useEffect(() => {
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      setNear(true);
      io.disconnect();
    }, { rootMargin: "600px 0px" });
    io.observe(el.current);
    return () => io.disconnect();
  }, []);
  const box = !at.before && <SideBox r={at.x.thread} name={at.name} inline wide={at.layout !== "bar"} />;
  return (
    <div className={at.before ? "pw-past" : "pw-replies"} ref={el} data-thread={at.x.thread.id}>
      {near && <SubBody parent={s} x={at.x} card replies={at} />}
      {box && at.layout === "workbench" ? <ReplyCard>{box}</ReplyCard> : box}
    </div>
  );
}

type SaidRow = { at: string; key: string; el: ReactNode; actions?: ReactNode; replies?: ReplyAt };

// What was said on it and decided, in order: all of it, or of the visits `only` takes. Why the last step failed is in what's
// under that.
function told(s: Run, messages: Message[], places: Map<number, ReplyAt>, only: (visit: number | undefined, gate?: number) => boolean = () => true): SaidRow[] {
  const c = s.pipeline;
  const said = new Set<string>();
  const rows = messages.flatMap<SaidRow>((m) => {
    const p = runPart(m.id);
    if (p?.what === "answer") said.add(`${p.visit}-${p.gate}`);
    if (why(c, m)) return [];
    // Why its machine ended a step is with the run, not in the message.
    const ended = p?.what === "failed" && !c.visits[p.visit]?.told && c.visits[p.visit]?.error;
    if (!only(p?.visit, p?.gate)) return [];
    const at = p?.what === "step" || (p?.what === "failed" && !c.visits[p.visit]?.reported) ? places.get(p.visit) : null;
    const message = p?.what === "input" ? typed(s, m) : ended ? { ...m, text: ended } : m;
    return [{ at: m.at, key: m.id, replies: at, el: <Bubble m={message} s={s} tab replyTo={at?.replyTo} /> }];
  });
  c.visits.forEach((v, visit) =>
    v.decisions.forEach((d, n) => {
      if (!said.has(`${visit}-${n}`) && only(visit, n)) rows.push({ at: d.at, key: `${visit}-${n}`, el: <Decision s={s} visit={visit} n={n} /> });
    }),
  );
  return rows.sort((a, b) => a.at.localeCompare(b.at));
}
function Rows({ s, rows }: { s: Run; rows: SaidRow[] }) {
  return <>{rows.map((r) => (
    <div key={r.key} className="pw-said">
      {r.el}
      {r.actions}
      {r.replies && <StepReplies s={s} at={r.replies} />}
    </div>
  ))}</>;
}

// What's under a run's row, by the face that's open there (RunTabs): all of it, or that one's.
interface Under {
  detail: ThreadDetail;
  on: TabsOn;
}
export function RunBody({ detail, on, layout = "thread" }: Under & { layout?: Layout }) {
  const s = detail as unknown as Run;
  const qs = useApp((st) => st.data?.questions) || NONE;
  const messages = (detail.messages || []).filter((m) => !m.queued);
  const at = keyAt(s.pipeline, on.picked?.id);
  const places = replyPlaces(s, on, useRunRecipient(s, on), layout);
  const panel = useResultPanel();
  if (at) return <RunPane s={s} at={at} x={on.x} messages={messages} qs={qs} places={places} />;
  // A stopped run can already have a report (the visit limit) or an
  // error (stopped after failure). Those rows already carry the reply.
  const { status, visits } = s.pipeline;
  const v = lastOf(s);
  const latest = places.get(visits.length - 1);
  const last = !v.reported && v.edge == null && (status === "failed" || (status === "stopped" && !v.error)) ? latest : null;
  // Why and Share describe the whole run. Put them above the final report's
  // discussion, or after the run status when the last step has no report.
  const rows = told(s, messages, places);
  const report = latest && rows.findLast((row) => row.replies === latest);
  const actions = s.mine !== false && !!s.pipeline.run && (
    <ResultActions controls={panel} name={s.pipeline.name} at={s.started} status={labels[status]}
      thread={s.id} version={s.pipeline.version} count={visits.length} />
  );
  if (report) report.actions = actions;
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
      <Rows s={s} rows={rows} />
      <RunNow s={s} qs={qs} said={messages} />
      {!report && actions}
      {last && <StepReplies s={s} at={last} />}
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
  const live = useRunRecipient(s, on);
  const at = keyAt(c, on.picked?.id);
  if (at) return on.x && !failedAt(c, at) ? <SubFoot parent={s} x={on.x} /> : null;
  const doing = live && s.mine !== false && on.tabs.find((x) => x.thread?.id === live && x.can.say === "direct");
  return doing ? <SideBox r={doing.thread} of={s.id} name={nowStep(s).name} onSent={() => on.pick(doing.id)} /> : null;
}
const NONE: never[] = [];

// One face's. `x`: a step's own thread, where you see that.
function RunPane({ s, at, x, messages, qs, places }: { s: Run; places: Map<number, ReplyAt>; at: string; x: Sub | null; messages: Message[]; qs: Question[] }) {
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
  const rows = told(s, messages, places, (visit, n) => c.visits[visit]?.stage === stage && String(n ?? "") === (gate ?? ""));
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
      <Rows s={s} rows={rows} />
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
