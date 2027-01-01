// What you do on a run of yours, on its thread: say yes at an approval or send the work back, go on with a run that
// stopped or failed, and pick what a step that hasn't started runs on. And what a step is told, which only you can read.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { create } from "zustand";
import { unaccepted } from "../../../plugin/shared/full-access.ts";
import { PIPELINE_LIMIT, choiceRoutes, choiceSource, runAsks } from "../../../plugin/shared/pipelines.ts";
import type { PipelineCourse } from "../../../plugin/shared/pipelines.ts";
import type { FlowDecision } from "../../../plugin/shared/flow-values.ts";
import type { SavedReview } from "../../../plugin/shared/flow-steps.ts";
import { threadPageHref } from "../../lib/route.ts";
import { machineOf } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { ago, tooLong } from "../../lib/format.ts";
import { getDraft, putBack, setDraft } from "../../lib/hooks.ts";
import { getApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { Question } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { ChipRow, RunFace, runWords, SettingsChip } from "../bar/SettingsChip.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { MenuPick } from "../MenuPick.tsx";
import { MsgBox } from "../MsgBox.tsx";
import { Detail } from "../post/Ask.tsx";
import { useFormFields } from "../post/AskForm.tsx";
import { DismissAsk, dismissable } from "../thread/DismissAsk.tsx";
import { Coded } from "../thread/Plain.tsx";
import { FullWarning } from "../StartError.tsx";
import { doersOn, howSays, howSettings } from "./how.tsx";
import type { How } from "./how.tsx";
import type { Run } from "./RunRow.tsx";
import { stepOf } from "./said.tsx";
import { useReads } from "./data.ts";

const at = (s: Run) => `/api/sessions/${encodeURIComponent(s.id)}/pipeline`;
const send = (s: Run, body: object) => post(at(s), { version: s.pipeline.version, ...body }).catch((e) => (toast(e.message), { ok: false }));
// Whether a run has room for another step: past the limit, there's only what's left to say yes to.
export const roomy = (c: PipelineCourse) => !!c.visits.at(-1)?.saved ||
  c.visits.filter((v) => c.stages.find((s) => s.stage === v.stage)?.kind !== "approval").length < PIPELINE_LIMIT && c.visits.length < 120;

// What moves a run on. Its buttons are off from a press until the run is somewhere else.
function useMove(s: Run): [boolean, (body: object) => Promise<boolean>] {
  const [sent, setSent] = useState<number | null>(null);
  const { version } = s.pipeline;
  const move = async (body: object) => {
    setSent(version);
    const { ok } = await send(s, body);
    if (!ok) setSent(null);
    return ok;
  };
  return [sent === version, move];
}

// Go on with a run that stopped, or try the step that failed again.
export function GoOn({ s, className = "btn btn--dark btn--sm" }: { s: Run; className?: string }) {
  const [busy, move] = useMove(s);
  const failed = s.pipeline.status === "failed";
  if (failed && s.pipeline.visits.at(-1)?.saved) return <a className={className} href={threadPageHref(s.id)}>Review result</a>;
  return (
    <button className={className || undefined} type="button" disabled={busy} onClick={() => void move({ action: "retry" })}>
      <Icon name={failed ? "repeat" : "play"} />
      {s.pipeline.visits.at(-1)?.saved ? "Retry delivery" : failed ? "Retry" : "Go on"}
    </button>
  );
}

// Move a half-written message to the decision that interrupted the worker. A note belongs
// to that run and version even after switching threads or revisiting the same step.
const NOTE_MAX = 1600;
const draftOf = (s: Run) => `flow-note:${getApp().me?.id}:${s.id}:${s.pipeline.version}`;
function remember(key: string, text: string) {
  try {
    if (text) sessionStorage.setItem(key, text);
    else sessionStorage.removeItem(key);
  } catch {}
}
function useNoted(s: Run, boxed: boolean, sent?: () => void): [boolean, (body: object) => Promise<void>] {
  const [busy, move] = useMove(s);
  const key = draftOf(s);
  useEffect(() => {
    const from = `c:${s.id}`;
    if (!boxed || getDraft(key)) return;
    let previous = "";
    try { previous = sessionStorage.getItem(key); } catch {}
    if (previous) return setDraft(key, previous);
    if (!getDraft(from)) return;
    const text = getDraft(from);
    setDraft(key, text);
    remember(key, text);
    setDraft(from, "");
  }, [key, s.id, boxed]);
  const decide = async (body: object) => {
    const note = boxed ? getDraft(draftOf(s)).trim() : "";
    const over = tooLong("Notes", note, NOTE_MAX);
    if (over) return void toast(over);
    if (note) setDraft(draftOf(s), "");
    if (await move({ answer: note, ...body })) {
      sent?.();
      if (boxed && !getDraft(key)) remember(key, "");
    } else if (note) putBack(key, note);
  };
  return [busy, decide];
}
const NoteBox = ({ s, retry }: { s: Run; retry?: boolean }) => (
  <div className="cmt-form">
    <div className="cmt-in">
      <div className="text-box">
        <MsgBox key={draftOf(s)} draft={draftOf(s)} onInput={(text) => remember(draftOf(s), text)} stageKey={null} placeholder={retry ? "Note for retry" : "Add a note"} label={retry ? "Note for retry" : "Note"} />
      </div>
    </div>
  </div>
);

// On cards, include a note with a form so the same draft can be finished there
// or on the run. For ordinary approvals Send back opens the run.
export function RunAsk({ s, q, href }: { s: Run; q: Question; href?: string }) {
  const c = s.pipeline;
  const form = useFormFields(q);
  const boxed = !href || !!q.fields;
  const [busy, decide] = useNoted(s, boxed, q.fields && form.clear);
  const step = stepOf(c, c.stage);
  const preview = step.kind === "approval" && s.mine !== false;
  const { answers, refresh } = useReads<{ decision: FlowDecision; offline?: boolean }>(preview ? [at(s) + "?decision=" + c.version] : []);
  const read = answers[0];
  const ready = read?.data?.decision?.version === c.version && !read?.data?.offline;
  const choices = ready ? read.data.decision.choices : [];
  // A separate Approval often passes the same report to every destination.
  // Show that report once. Keep different inputs, errors and Code access visible.
  const input = choices[0]?.input;
  const shared = q.fields && input !== undefined && input !== "" &&
    choices.every((choice) => !choice.error && !choice.reach && JSON.stringify(choice.input) === JSON.stringify(input));
  // Course and question arrive separately. Never submit an old form on a new visit.
  if (c.status !== "waiting" || (c.run && q.key !== runAsks({ id: c.run, version: c.version }))) return null;
  // Where the step goes on is yours to pick at its last approval, when it can go more than one way.
  const picks = (step.to.length > 1 || step.to[0]?.when) && c.visits.at(-1).decisions.length + 1 === step.gates.length ? step.to : [];
  const filled = q.fields && form.read();
  const ways = filled && choiceRoutes(choiceSource(c.visits, step.kind === "approval")?.stage, picks);
  const routes = ways?.pair;
  const blocked = (i: number) => busy || (preview && (!choices[i] || !!choices[i].error)) || (!ways?.back.includes(i) && filled && "error" in filled);
  const approve = (i: number) => {
    if (blocked(i)) return;
    void decide({ action: "approve", ...(picks.length ? { edge: i + 1 } : {}), ...(!ways?.back.includes(i) && filled && "answers" in filled ? { answers: filled.answers } : {}) });
  };
  const next = routes && picks[routes.forward].stage;
  const ran = [...new Set(c.visits.map((v) => v.stage).reverse())].map((stage) => stepOf(c, stage)).filter((x) => x.kind !== "approval");
  const sendBack = roomy(c) && ran.length > (ways ? 1 : 0);
  return (
    <div className="ask pw-ask" data-ask={q.id} inert={busy}>
      <p className="ask-flag">
        <Icon name="hand" />
        Approval
        <span className="muted">{ago(q.asked)}</span>
      </p>
      <p className="ask-q">
        <Coded text={q.title} />
      </p>
      <Detail q={q} />
      {preview && !ready && (read ? (
        <div className="pw-evidence">
          {read.error || (read.data?.offline ? "Machine offline." : "Approval changed.")}
          <button type="button" className="btn btn--line btn--sm" onClick={refresh}>Retry</button>
        </div>
      ) : <p className="muted">Reading result…</p>)}
      {shared ? <details className="pw-how pw-evidence pw-report" key={q.id}>
        <summary>View result</summary>
        <pre>{typeof input === "string" ? input : JSON.stringify(input, null, 2)}</pre>
      </details> : choices.map((choice, i) => (
        <div className="pw-evidence" key={i}>
          <b>{[step.to[i].when, choice.name || "End"].filter(Boolean).join(" → ")}</b>
          {choice.error ? <p className="err">{choice.error}</p> :
            choice.input !== undefined && choice.input !== "" && <pre>{JSON.stringify(choice.input, null, 2)}</pre>}
          {!!choice.reach?.commands.length && <div>Commands · {choice.reach.commands.join(", ")}</div>}
          {!!choice.reach?.tools.length && <div>Tools · {choice.reach.tools.join(", ")}</div>}
        </div>
      ))}
      {form.controls}
      {boxed && <NoteBox s={s} />}
      {picks.length > 0 && !routes && (
        <div className="poll">
          {picks.map((e, i) => (
            <button key={i} className="poll-opt" type="button" disabled={blocked(i)} onClick={() => approve(i)}>
              <b>{e.when || `Route ${i + 1}`}</b>
              <small>{e.stage === "end" ? "Ends the run" : `Goes to ${stepOf(c, e.stage)?.name}`}</small>
            </button>
          ))}
        </div>
      )}
      <div className="pw-ways">
        {!picks.length && (
          <button className="btn btn--dark" type="button" disabled={blocked(0)} onClick={() => approve(0)}>
            <Icon name="check" />
            Approve
          </button>
        )}
        {routes && <>
          <button className="btn btn--dark" type="button" disabled={blocked(routes.forward)} onClick={() => approve(routes.forward)}>
            {next === "end" ? "Finish" : <>Continue <Icon name="next" /> {stepOf(c, next).name}</>}
          </button>
          <button className="btn btn--line" type="button" disabled={blocked(routes.again)} onClick={() => approve(routes.again)}>
            {picks[routes.again].when || "Try again"}
          </button>
        </>}
        {step.kind === "approval" && <button type="button" className="btn btn--line" disabled={busy} onClick={() => void decide({ action: "reject" })}>Reject</button>}
        {sendBack && href && (
          <a className="btn btn--line" href={href}>
            <Icon name="undo" />
            Send back
          </a>
        )}
        {sendBack && !href && (
          <MenuPick
            id={`back:${s.id}`} label="Send back" none btnClass="btn btn--line" menuClass="run-list"
            face={<><Icon name="undo" />Send back</>}
            rows={ran.map((x) => ({ value: x.stage, text: x.name, face: x.kind === "code" ? <Icon name="code" /> : <Avatar agent={x.agent} size="av--xs" /> }))}
            onPick={(to) => !busy && void decide({ action: "back", to })}
          />
        )}
      </div>
    </div>
  );
}

// The longest reason that reads as a heading.
export const SHORT = 160;
export const whyFailed = ({ visits, error }: PipelineCourse) => visits.at(-1).error || error;
function ChangedValues({ saved }: { saved: SavedReview }) {
  const { memo, now } = saved.conflict;
  const rows = (saved.widgets || []).map((raw) => {
    const { id, ...fields } = raw as Record<string, unknown> & { id: string };
    const current = now.widgets?.[id] as { title?: string };
    const before = current && Object.fromEntries(Object.keys(fields).map((k) => [k, current[k]]));
    const value = (fields: Record<string, unknown>) => {
      if (!fields || Object.keys(fields).length !== 1 || !fields.data) return fields;
      const data = fields.data as Record<string, unknown>;
      return Object.keys(data).length === 1 && Object.hasOwn(data, "value") ? data.value : data;
    };
    return { name: current?.title || id, before: value(before), after: value(fields) };
  });
  if (!rows.length || JSON.stringify(memo) !== JSON.stringify(now.memo)) rows.push({ name: "Memo", before: now.memo, after: memo });
  const show = (x: unknown) => {
    const raw = JSON.stringify(x) ?? "—";
    return raw.length <= 90 ? raw : raw.slice(0, 89) + "…";
  };
  return <div className="pw-evidence">
    <table className="pw-compare">
      <thead><tr><th>Field</th><th>Current</th><th>Saved</th></tr></thead>
      <tbody>{rows.map(({ name, before, after }, i) => <tr key={i}>
        <th scope="row">{name}</th><td>{show(before)}</td><td>{show(after)}</td>
      </tr>)}</tbody>
    </table>
    <details>
      <summary>Full values</summary>
      <b>Current</b><pre>{JSON.stringify(now, null, 2)}</pre>
      <b>Saved</b><pre>{JSON.stringify({ widgets: saved.widgets, memo, output: saved.output }, null, 2)}</pre>
    </details>
  </div>;
}

function SavedResult({ s, busy, decide }: { s: Run; busy: boolean; decide: (body: object) => void }) {
  const { answers, refresh } = useReads<{ saved?: SavedReview; offline?: boolean }>([at(s) + "?saved=" + s.pipeline.version]);
  const read = answers[0];
  const saved = read?.data?.saved;
  if (!read) return <p>Reading result…</p>;
  if (!saved || read.error || read.data?.offline || saved.version !== s.pipeline.version) return <div className="pw-evidence">
    <p>{read.error || (read.data?.offline ? "Machine offline." : "Run changed.")}</p>
    <button type="button" className="btn btn--line btn--sm" onClick={refresh}>Reload</button>
  </div>;
  const { conflict, widgets } = saved;
  return <>
    {conflict ? <ChangedValues saved={saved} /> : <div className="pw-evidence">
      <b>Saved result</b>
      <p>{saved.summary}</p>
      {saved.output !== undefined && <pre>{JSON.stringify(saved.output, null, 2)}</pre>}
      {!!widgets?.length && <pre>{JSON.stringify(widgets, null, 2)}</pre>}
    </div>}
    {conflict && <p className="ask-text">{widgets?.length ? "Replaces the current memo and listed widgets." : "Replaces the current memo."}</p>}
    <div className="pw-ways">
      <button type="button" disabled={busy} className="btn btn--dark" onClick={() => decide({ action: "retry", resolution: conflict?.resolution })}>
        {conflict ? "Use saved result" : "Retry delivery"}
      </button>
      {conflict && <button type="button" className="btn btn--line" disabled={busy} onClick={refresh}>Refresh</button>}
    </div>
  </>;
}
// A step that failed: again, on what it ran on or on something else, with an answer to what its agent said. On a card, only
// again. `children`: the reason, where that's more than a line.
export function RunFailed({ s, card = false, children }: { s: Run; card?: boolean; children?: ReactNode }) {
  const c = s.pipeline;
  const error = whyFailed(c);
  const full = s.mine !== false && unaccepted(error);
  const again = s.mine !== false && roomy(c);
  const saved = s.mine !== false && c.visits.at(-1).saved;
  const boxed = again && !card && !full && !saved && !!c.visits.at(-1).post;
  const [busy, decide] = useNoted(s, boxed);
  const [picking, setPicking] = useState(false);
  const step = stepOf(c, c.stage);
  return (
    <div className="ask pw-bad">
      <p className="ask-flag">
        <Icon name={full ? "lock" : "alert"} />
        {step?.name} failed
      </p>
      {(!full && children) || <p className={!full && error.length > SHORT ? "ask-text" : "ask-q"}>{full ? "Full access isn't accepted yet" : error}</p>}
      {full && <p className="ask-text"><FullWarning agent={step.agent} /></p>}
      {saved && !card && <SavedResult s={s} busy={busy} decide={decide} />}
      {boxed && <NoteBox s={s} retry />}
      {(again || dismissable(s)) && (
        <div className="pw-ways">
          {saved && card && <a className="btn btn--dark" href={threadPageHref(s.id)}>Review result</a>}
          {again && !saved && (
            <button className="btn btn--dark" type="button" disabled={busy || picking} onClick={() => void decide({ action: "retry", ...(full ? { accept: true } : {}) })}>
              <Icon name={full ? "check" : "repeat"} />
              {full ? "Accept and retry" : "Retry"}
            </button>
          )}
          {again && !card && <StepChip s={s} stage={c.stage} onPicking={setPicking} />}
          <DismissAsk s={s} className="btn btn--line" />
        </div>
      )}
    </div>
  );
}

// What a step runs on in this run, as its chip. Each pick goes at once, one after the other.
export function StepChip({ s, stage, onPicking }: { s: Run; stage: string; onPicking?: (going: boolean) => void }) {
  if (stepOf(s.pipeline, stage)?.kind) return null;
  return <AgentChip s={s} stage={stage} onPicking={onPicking} />;
}
function AgentChip({ s, stage, onPicking }: { s: Run; stage: string; onPicking?: (going: boolean) => void }) {
  const step = stepOf(s.pipeline, stage);
  const has: How = { agent: step.agent, model: step.model || "", effort: step.effort || "", mode: step.mode || "plan" };
  const [picked, setPicked] = useState<How | null>(null);
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const how = picked || has;
  const same = JSON.stringify(picked) === JSON.stringify(has);
  // The run has what was picked: from here on the chip says what that says.
  useEffect(() => {
    if (picked && same) setPicked(null);
  }, [picked, same]);
  const pick = (next: How) => {
    setPicked(next);
    onPicking?.(true);
    const { agent, model, effort, mode } = next;
    const going = line.current.then(async () => {
      if (!(await send(s, { action: "change", to: stage, how: { agent, model, effort, mode } })).ok) setPicked(null);
    });
    line.current = going;
    void going.then(() => line.current === going && onPicking?.(false));
  };
  const says = howSays(how);
  return (
    <ChipRow label={step.name} cls="pw-chip">
      <SettingsChip id={`step:${s.id}:${stage}`} says={runWords(says)} face={<RunFace {...says} />} settings={howSettings(how, doersOn(machineOf(s)), pick)} />
    </ChipRow>
  );
}

// What the steps of a run are told and its approvals ask, read off its machine once one of them is open.
interface Told {
  told?: { stage: string; text: string; gates: string[] }[];
  error?: string;
}
const useTold = create<Record<string, Told>>(() => ({}));
async function readTold(s: Run) {
  if (useTold.getState()[s.id]?.told) return;
  const r = await fetch(at(s)).then(async (x): Promise<Told> => ({ error: x.ok ? undefined : `${machineOf(s)} didn't answer.`, ...(await x.json().catch(() => ({}))) }), (): Told => ({ error: "Couldn't reach agentbook." }));
  useTold.setState({ [s.id]: r });
}
// A step's instructions, or what an approval asks (`gate`), folded away under a step that has more to show.
export function StepTold({ s, stage, gate, open }: { s: Run; stage: string; gate?: number; open: boolean }) {
  const [shown, setShown] = useState(open);
  const { told, error } = useTold((x) => x[s.id]) || {};
  useEffect(() => {
    if (shown) void readTold(s);
  }, [shown, s.id]);
  const step = told?.find((x) => x.stage === stage);
  const text = gate == null ? step?.text : step?.gates[gate];
  const code = gate == null && stepOf(s.pipeline, stage)?.kind === "code";
  const body = text ? (code ? <pre>{text}</pre> : <Markdown text={text} />) : <p className="muted">{error || (told ? "No instructions." : "Reading…")}</p>;
  if (gate != null) return <div className="pw-how">{body}</div>;
  return (
    <details className="pw-how" open={shown} onToggle={(e) => setShown(e.currentTarget.open)}>
      <summary>{code ? "Source" : "Instructions"}</summary>
      {body}
    </details>
  );
}
