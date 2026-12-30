// What you do on a run of yours, on its thread: say yes at an approval or send the work back, go on with a run that
// stopped or failed, and pick what a step that hasn't started runs on. And what a step is told, which only you can read.
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { create } from "zustand";
import { unaccepted } from "../../../plugin/shared/full-access.ts";
import { PIPELINE_LIMIT } from "../../../plugin/shared/pipelines.ts";
import type { PipelineCourse } from "../../../plugin/shared/pipelines.ts";
import { machineOf } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { ago, tooLong } from "../../lib/format.ts";
import { getDraft, putBack, setDraft } from "../../lib/hooks.ts";
import { toast } from "../../lib/toast.ts";
import type { Question } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { ChipRow, RunFace, runWords, SettingsChip } from "../bar/SettingsChip.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { MenuPick } from "../MenuPick.tsx";
import { MsgBox } from "../MsgBox.tsx";
import { Detail } from "../post/Ask.tsx";
import { DismissAsk, dismissable } from "../thread/DismissAsk.tsx";
import { Coded } from "../thread/Plain.tsx";
import { FullWarning } from "../StartError.tsx";
import { doersOn, howSays, howSettings } from "./how.tsx";
import type { How } from "./how.tsx";
import type { Run } from "./RunRow.tsx";
import { stepOf } from "./said.tsx";

const at = (s: Run) => `/api/sessions/${encodeURIComponent(s.id)}/pipeline`;
const send = (s: Run, body: object) => post(at(s), { version: s.pipeline.version, ...body }).catch((e) => (toast(e.message), { ok: false }));
// Whether a run has room for another step: past the limit, there's only what's left to say yes to.
export const roomy = (c: PipelineCourse) => c.visits.length < PIPELINE_LIMIT;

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
  return (
    <button className={className || undefined} type="button" disabled={busy} onClick={() => void move({ action: "retry" })}>
      <Icon name={failed ? "repeat" : "play"} />
      {failed ? "Retry" : "Go on"}
    </button>
  );
}

// The same, with your note where there's a box for one (`boxed`). That has the draft of the run's own box, which goes to
// the step at work (RunConvo.tsx's RunFoot): what you were writing as the step ended is in the next one there is.
const NOTE_MAX = 1600;
const draftOf = (s: Run) => `c:${s.id}`;
function useNoted(s: Run, boxed: boolean): [boolean, (body: object) => Promise<void>] {
  const [busy, move] = useMove(s);
  const decide = async (body: object) => {
    const note = boxed ? getDraft(draftOf(s)).trim() : "";
    const over = tooLong("Notes", note, NOTE_MAX);
    if (over) return void toast(over);
    if (note) setDraft(draftOf(s), "");
    if (!(await move({ answer: note, ...body })) && note) putBack(draftOf(s), note);
  };
  return [busy, decide];
}
const NoteBox = ({ s }: { s: Run }) => (
  <div className="cmt-form">
    <div className="cmt-in">
      <div className="text-box">
        <MsgBox draft={draftOf(s)} stageKey={null} placeholder="Add a note" label="Note" />
      </div>
    </div>
  </div>
);

// An approval. On a card (`href`), where there's no room for a note, Send back goes to the run's own page.
export function RunAsk({ s, q, href }: { s: Run; q: Question; href?: string }) {
  const c = s.pipeline;
  const [busy, decide] = useNoted(s, !href);
  const step = stepOf(c, c.stage);
  // Where the step goes on is yours to pick at its last approval, when it can go more than one way.
  const picks = step.to[0]?.when && c.visits.at(-1).decisions.length + 1 === step.gates.length ? step.to : [];
  const ran = [...new Set(c.visits.map((v) => v.stage).reverse())].map((stage) => stepOf(c, stage));
  return (
    <div className="ask pw-ask" data-ask={q.id}>
      <p className="ask-flag">
        <Icon name="hand" />
        Approval
        <span className="muted">{ago(q.asked)}</span>
      </p>
      <p className="ask-q">
        <Coded text={q.title} />
      </p>
      <Detail q={q} />
      {!href && <NoteBox s={s} />}
      {picks.length > 0 && (
        <div className="poll">
          {picks.map((e, i) => (
            <button key={i} className="poll-opt" type="button" disabled={busy} onClick={() => void decide({ action: "approve", edge: i + 1 })}>
              <b>{e.when}</b>
              <small>{e.stage === "end" ? "Ends the run" : `Goes to ${stepOf(c, e.stage)?.name}`}</small>
            </button>
          ))}
        </div>
      )}
      <div className="pw-ways">
        {!picks.length && (
          <button className="btn btn--dark" type="button" disabled={busy} onClick={() => void decide({ action: "approve" })}>
            <Icon name="check" />
            Approve
          </button>
        )}
        {roomy(c) && href && (
          <a className="btn btn--line" href={href}>
            <Icon name="undo" />
            Send back
          </a>
        )}
        {roomy(c) && !href && (
          <MenuPick
            id={`back:${s.id}`} label="Send back" none btnClass="btn btn--line" menuClass="run-list"
            face={<><Icon name="undo" />Send back</>}
            rows={ran.map((x) => ({ value: x.stage, text: x.name, face: <Avatar agent={x.agent} size="av--xs" /> }))}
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
// A step that failed: again, on what it ran on or on something else, with an answer to what its agent said. On a card, only
// again. `children`: the reason, where that's more than a line.
export function RunFailed({ s, card = false, children }: { s: Run; card?: boolean; children?: ReactNode }) {
  const c = s.pipeline;
  const error = whyFailed(c);
  const full = s.mine !== false && unaccepted(error);
  const again = s.mine !== false && roomy(c);
  const boxed = again && !card && !full && !!c.visits.at(-1).post;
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
      {boxed && <NoteBox s={s} />}
      {(again || dismissable(s)) && (
        <div className="pw-ways">
          {again && (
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
  const body = text ? <Markdown text={text} /> : <p className="muted">{error || (told ? "No instructions." : "Reading…")}</p>;
  if (gate != null) return <div className="pw-how">{body}</div>;
  return (
    <details className="pw-how" open={shown} onToggle={(e) => setShown(e.currentTarget.open)}>
      <summary>Instructions</summary>
      {body}
    </details>
  );
}
