// Under the row while a pipeline is changed: what's picked on it, a step, an approval or Start, with a box or a picker for
// each part. `data-f` says which box is which, for whoever puts the focus there (Editor.tsx).
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { nextId, STEP_MAX, type Draft, type DraftGate, type DraftSchedule, type DraftStep } from "../../../plugin/shared/pipeline-draft.ts";
import { title, type PipelineAutomation } from "../../../plugin/shared/pipelines.ts";
import { Avatar } from "../Avatar.tsx";
import { CodeFields, StepOptions, emptyScript } from "./StepOptions.tsx";
import { TestStep } from "./TestStep.tsx";
import { Icon, type IconName } from "../Icon.tsx";
import { MenuPick, type MenuRow } from "../MenuPick.tsx";
import { SchedulePicker, type SchedForm } from "../routines/SchedulePicker.tsx";
import type { Location } from "./data.ts";

import { FullAccess, readyRow, type Ready } from "./RunDialog.tsx";
import { Gone, Turns, type Kept } from "./Schedules.tsx";
import { addRoute, addStep, copyStep, removeGate, removeRoute, removeStep, same, setGate, setRoute, setStep, type Edited } from "./steps.ts";
import { cronsOf, formOf, MANUAL, whenText } from "./when.ts";
import { doerOf, doersAt, lacks } from "./who.tsx";

// How the form changes the draft. `typed`: a letter in a box, where one Undo takes back the whole time in that box.
// `focus`: the box to go on in.
export type Change = (next: Draft | Edited, more?: { typed?: boolean; focus?: string }) => void;
// `was`: the pipeline as it's saved, null for a new one.
type Props = { loc: Location; draft: Draft; was: Draft | null; change: Change };

const Act = ({ icon, name, run }: { icon: IconName; name: string; run: () => void }) => (
  <button className="icon-btn" type="button" aria-label={name} title={name} onClick={run}>
    <Icon name={icon} />
  </button>
);

export function NameBox({ name, set, f, className = "pw-h" }: { name: string; set: (name: string) => void; f: string; className?: string }) {
  return (
    <input
      className={className} data-f={f} aria-label="Name" placeholder="Name" autoComplete="off" enterKeyHint="done" maxLength={160} value={name}
      onChange={(e) => set(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.currentTarget.blur()}
    />
  );
}

function Words({ label, f, value, placeholder, max, set }: { label: string; f: string; value: string; placeholder: string; max?: number; set: (value: string) => void }) {
  return (
    <label className="pw-f">
      {label}
      <textarea rows={1} data-f={f} maxLength={max} placeholder={placeholder} value={value} onChange={(e) => set(e.target.value)} />
    </label>
  );
}

const Line = ({ label, children, className = "" }: { label: string; children: ReactNode; className?: string }) => (
  <div className={`run-row pw-set ${className}`.trim()}>
    <span className="run-lbl">{label}</span>
    {children}
  </div>
);

/* ---------- a step ---------- */

export const stepName = (d: Draft, s: DraftStep) => s.name.trim() || `Step ${d.steps.indexOf(s) + 1}`;

export function StepForm(props: Props & { step: DraftStep; single?: boolean; fixed?: boolean; continuing?: boolean }) {
  const { draft, was, change, step: s, loc } = props;
  const set = (more: Partial<DraftStep>) => change(setStep(draft, s.id, more), { typed: true });
  // Only the first step's file usually says what goes in, which is what a run asks for (StartForm). Another's stays to be
  // changed where it does, and while it's emptied.
  const gets = useRef(false);
  gets.current ||= !!s.inputs && s.id !== draft.start;
  return (
    <div className={props.single ? "pw-form flow-single" : "pw-form"}>
      <div>
        {!props.single && <div className="pw-name-row">
          <NameBox name={s.name} f="name" set={(name) => set({ name })} />
          <Act icon="copy" name="Duplicate" run={() => change(copyStep(draft, s.id, was), { focus: "name" })} />
          {draft.steps.length > 1 && <Act icon="trash" name="Remove" run={() => change(removeStep(draft, s.id))} />}
        </div>}
        {!s.approval && !s.decide && !props.continuing && <Who {...props} />}
        {s.decide && <label className="pw-f">Connector
          <select value={s.decide.connector} onChange={(e) => set({ decide: { connector: e.target.value } })}>
            {!loc.source.deciders?.some((c) => c.id === s.decide.connector) && <option value={s.decide.connector}>{s.decide.connector || "Choose a connector"}</option>}
            {loc.source.deciders?.map((c) => <option value={c.id} key={c.id}>{c.name}</option>)}
          </select>
          {!loc.source.deciders?.length && <a href="#/connectors">Enable Decide</a>}
        </label>}
        {s.script ? <CodeFields loc={loc} step={s} previous={was?.steps.find((b) => b.id === s.id)?.script} set={(script) => set({ script })} /> : <textarea className="pw-text" data-f="prompt" aria-label={s.approval ? "Approval question" : s.decide ? "Question" : "Instructions"} placeholder={s.decide ? "Does the change touch billing?" : "What to do"} value={s.prompt} onChange={(e) => set({ prompt: e.target.value })} />}
        {s.script && <TestStep key={s.id} step={s} steps={draft.steps} />}
        {gets.current && <Words label="Gets" f="inputs" value={s.inputs} placeholder="What the step before hands over" set={(inputs) => set({ inputs })} />}
        {!props.single && !s.approval && !s.decide && !s.script && <Words label="Hands over" f="outputs" value={s.outputs} placeholder="What the next step gets" set={(outputs) => set({ outputs })} />}
      </div>
      {!props.single && !props.fixed && <div className="pw-side">
        {!s.approval && !s.decide && loc.source.flows && <>
          <label className="pw-f">Result
            <select value={s.outputType || ""} onChange={(e) => change(setStep(draft, s.id, { outputType: e.target.value as DraftStep["outputType"] || undefined }))}>
              <option value="">Text</option><option value="json">JSON</option><option value="boolean">Boolean</option><option value="number">Number</option>
            </select>
          </label>
        </>}
        {loc.source.flows && <>
          {s.id !== draft.start && <label className="pw-f">Input
            <select value={s.inputFrom || ""} onChange={(e) => change(setStep(draft, s.id, { inputFrom: e.target.value || undefined }))}>
              <option value="">Previous result</option><option value="$run">Run input</option>
              {draft.steps.filter((x) => x.id !== s.id).map((x) => <option key={x.id} value={x.id}>{stepName(draft, x)}</option>)}
            </select>
          </label>}
          {(s.id !== draft.start || s.inputKey) && <label className="pw-f">Input field
            <input placeholder="Whole result" value={s.inputKey || ""} onChange={(e) => set({ inputKey: e.target.value || undefined })} />
          </label>}
        </>}
        <Next {...props} />
      </div>}
    </div>
  );
}

function Who({ loc, draft, change, step: s }: Props & { step: DraftStep }) {
  const { source } = loc;
  const has = doerOf(loc, s);
  const how = s.script ? undefined : { agent: has?.page || "", model: has ? s.model : "", effort: s.effort, mode: s.mode };
  return <>
    <StepOptions id={s.id} how={how} agents={doersAt(loc)} branch={source.flows && source.git} tree={s.worktree}
      setTree={(on) => change(setStep(draft, s.id, { worktree: on || undefined }))}
      choose={({ agent, ...how }) => {
        const next = source.agents.find((a) => a.page === agent);
        if (!next) return;
        const usual = source.agents.find((a) => a.harness === next.harness).id === next.id;
        change(setStep(draft, s.id, { harness: next.harness, agent: usual ? undefined : next.id, ...how }));
      }} />
    {!has && !s.script && <p className="pipe-error" role="alert">{lacks(loc, s)}</p>}
  </>;
}

export function stepFields(kind: string, loc: Location, from?: DraftStep): Partial<DraftStep> {
  if (kind === "decide") return { name: "Decide", harness: "decide", worker: "", agent: undefined, mode: "plan", model: "", effort: "", decide: { connector: loc.source.deciders?.[0]?.id || "" }, outputType: "boolean" };
  if (kind === "code" || kind === "approval") return {
    worker: "", agent: undefined, harness: kind, model: "", effort: "", mode: "plan",
    ...(kind === "code" ? { name: "Code", script: emptyScript() } : { name: "Approval", approval: true, prompt: "Continue?" }),
  };
  if (from && !from.approval && !from.script && !from.decide) return {};
  return { worker: "", agent: undefined, harness: loc.source.agents[0]?.harness || "codex", mode: "plan", model: "", effort: "" };
}
export function addChoices(loc: Location, gate = false): MenuRow[] {
  return [
    { value: "step", text: "Agent", face: <Icon name="agents" /> },
    ...(loc.source.flows ? [
      { value: "code", text: "Code", face: <Icon name="code" /> },
      { value: "approval", text: "Approval", face: <Icon name="hand" /> },
      ...(loc.source.deciders?.length ? [{ value: "decide", text: "Decide", face: <Icon name="branch" /> }] : []),
    ] : gate ? [{ value: "gate", text: "Approval", face: <Icon name="hand" /> }] : []),
  ];
}
// Where it goes, and when, where there's more than one way.
function Next({ loc, draft, was, change, step: s }: Props & { step: DraftStep }) {
  const several = s.to.length > 1;
  return (
    <Line label="Next" className="pw-next">
      <div>
        {s.to.map((e, n) => {
          const rows: MenuRow[] = [
            ...draft.steps.filter((x) => x.id !== s.id || e.stage === s.id).map((x) => ({ value: x.id, text: stepName(draft, x), face: <Avatar agent={doerOf(loc, x)?.page || ""} size="av--xs" />, on: x.id === e.stage })),
            { value: "end", text: "End", face: <Icon name="stop" />, on: e.stage === "end" },
            { divider: "" },
            ...addChoices(loc).map((row) => ({ ...row, value: "/" + row.value })),
          ];
          const to = rows.find((r) => r.on);
          return (
            <div key={n} className={`pw-route${several ? "" : " is-one"}`}>
              {s.decide ? (n === 0 ? "Yes" : "No") : several && <textarea rows={1} data-f={`when-${n}`} aria-label="When" placeholder={s.script ? n ? "else" : "failed > 0" : "When"} maxLength={1200} value={e.when} onChange={(ev) => change(setRoute(draft, s.id, n, { when: ev.target.value }), { typed: true })} />}
              <span>
                <MenuPick
                  id={`to-${n}`} label="Next step" what="step" title={to?.text} rows={rows} btnClass="pw-model" menuClass="run-list pw-steps"
                  face={<>{to?.face}<span className="opt-v">{to?.text}</span><Icon name="down" /></>}
                  onPick={(stage) => (stage.startsWith("/") ? change(addStep(draft, { step: s.id, to: n }, was, stepFields(stage.slice(1), loc, s)), { focus: "name" }) : change(setRoute(draft, s.id, n, { stage })))}
                />
                {several && !s.decide && <Act icon="x" name="Remove route" run={() => change(removeRoute(draft, s.id, n))} />}
              </span>
            </div>
          );
        })}
        {!s.decide && <button className="btn btn--sm btn--ghost" type="button" onClick={() => change(addRoute(draft, s.id), { focus: `when-${s.to.length}` })}>
          <Icon name="plus" />
          Add route
        </button>}
      </div>
    </Line>
  );
}

/* ---------- an approval ---------- */

export function GateForm({ draft, change, step, gate: g }: Props & { step: DraftStep; gate: DraftGate }) {
  const set = (more: Partial<DraftGate>) => change(setGate(draft, step.id, g.id, more), { typed: true });
  return (
    <div className="pw-form pw-form--one">
      <div>
        <div className="pw-name-row">
          <NameBox name={g.name} f="name" set={(name) => set({ name })} />
          <Act icon="trash" name="Remove" run={() => change(removeGate(draft, step.id, g.id))} />
        </div>
        <Words label="Question" f="prompt" max={STEP_MAX} value={g.prompt} placeholder="Ready to go on?" set={(prompt) => set({ prompt })} />
      </div>
    </div>
  );
}

/* ---------- Start ---------- */

// `p`: the pipeline as it's kept, none for a new one. `fixed`: its schedules that ask for more than starting it, which stay
// as they were imported.
type Starts = { places: Location[]; p?: Kept; fixed: PipelineAutomation[]; ready: Ready; refresh: () => void };
export function StartForm({ places, loc, draft, was, change, p, fixed, ready, refresh }: Props & Starts) {
  const { schedules } = draft;
  const first = draft.steps.find((s) => s.id === draft.start);
  const put = (id: string, more: Partial<DraftSchedule> | null, typed = false) => {
    const old = schedules.find((s) => s.id === id) || was?.schedules.find((s) => s.id === id);
    const next = more && { ...(old || { id, crons: [], input: "", on: true as const }), ...more };
    change({ ...draft, schedules: !next ? schedules.filter((s) => s.id !== id) : schedules.some((s) => s.id === id) ? schedules.map((s) => (s.id === id ? next : s)) : [...schedules, next] }, { typed });
  };
  // With none, the picker makes one: the one that's saved, where that was just taken out.
  const spare = was?.schedules[0]?.id || nextId("schedule", ...(was?.schedules || []).map((s) => s.id));
  const rows: (DraftSchedule | null)[] = schedules.length ? schedules : [null];
  const named = schedules.length + fixed.length > 1;
  const nameOf = (id: string) => p?.definition.automations?.find((a) => a.id === id)?.name || title(id);
  return (
    <div className="pw-form pw-form--one">
      <div>
        <h2 className="pw-h">Start</h2>
        {rows.map((s) => {
          const saved = s && p?.definition.automations?.some((x) => x.id === s.id);
          return (
            <section className="pw-starts" key={s?.id || spare}>
              {named && s && <h3>{nameOf(s.id)}</h3>}
              <When crons={s?.crons || []} set={(crons, typed) => put(s?.id || spare, crons.length ? { crons } : null, typed)} />
              {s && <Words label="Input" f="input" max={6000} value={s.input} placeholder="Every commit since the last run" set={(input) => put(s.id, { input }, true)} />}
              {/* A saved one is turned on or off right there, for the version that's saved. A new one is as it's saved. */}
              {saved ? <Turns places={places} p={p} loc={loc} id={s.id} refresh={refresh} />
                : s && (
                  <label className="switch switch--flush pw-on-here">
                    Runs on {loc.place}
                    <input type="checkbox" role="switch" checked={!!s.on} onChange={(e) => put(s.id, { on: e.target.checked || undefined })} />
                    <span className="track" aria-hidden="true" />
                  </label>
                )}
            </section>
          );
        })}
        {fixed.map((a) => (
          <section className="pw-starts" key={a.id}>
            <h3>{nameOf(a.id)}</h3>
            <b>{whenText(a.crons)}</b>
            <div className="pipe-group">{a.needs.map((n) => <span className="chip" key={n}>{n}</span>)}</div>
          </section>
        ))}
        {p && <Gone p={p} places={places} refresh={refresh} />}
        {schedules.length > 0 && <FullAccess steps={[...new Set([...ready.full, ...(p ? readyRow(p, loc).full : [])])]} />}
        <Words label="Asks for" f="inputs" value={first.inputs} placeholder="What to type at Run" set={(inputs) => change(setStep(draft, first.id, { inputs }), { typed: true })} />
      </div>
    </div>
  );
}

// The routines' picker, for a schedule in crons. What was picked stays as it was picked ("every hour" isn't
// "hourly" at once), as long as that's still what the schedule says.
function When({ crons, set }: { crons: string[]; set: (crons: string[], typed: boolean) => void }) {
  const [form, setForm] = useState<SchedForm | null>(() => formOf(crons));
  const emptied = form && !form.time;
  const now = form && (emptied || same(cronsOf(form), crons)) ? form : formOf(crons);
  return (
    <div>
      {!now && <b>{whenText(crons)}</b>}
      <SchedulePicker
        f={now || { ...MANUAL, how: "" }}
        set={(more) => {
          const next = { ...(now || MANUAL), ...more };
          setForm(next);
          // An emptied time says nothing yet.
          if (next.time || !["daily", "weekdays", "weekly"].includes(next.how)) set(cronsOf(next), "time" in more);
        }}
      />
    </div>
  );
}
