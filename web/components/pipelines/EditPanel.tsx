// Beside the map while a workflow is changed: what's picked on it, a step, an approval or Start, with a box or a picker for
// each part. `data-f` says which box is which, for whoever puts the focus there (Editor.tsx).
import { useState } from "react";
import { nextId, STEP_MAX, type Draft, type DraftGate, type DraftSchedule, type DraftStep } from "../../../plugin/shared/pipeline-draft.ts";
import { harnessModes, nearMode, title, type PipelineAutomation } from "../../../plugin/shared/pipelines.ts";
import { launchModel } from "../bar/compose-state.ts";
import { RunFace, runWords, SettingsChip, type Setting } from "../bar/SettingsChip.tsx";
import { Icon, type IconName } from "../Icon.tsx";
import { Menu } from "../Menu.tsx";
import { SchedulePicker, type SchedForm } from "../routines/SchedulePicker.tsx";
import type { Location } from "./data.ts";
import { addRoute, copyStep, removeGate, removeRoute, removeStep, same, setGate, setRoute, setStep, type Edited } from "./steps.ts";
import { Face, whoOf } from "./who.tsx";
import { cronsOf, formOf, MANUAL, whenText } from "./when.ts";

// How the panel changes the draft. `typed`: a letter in a box, where one Undo takes back the whole time in that box.
// `focus`: the box to go on in.
export type Change = (next: Draft | Edited, more?: { typed?: boolean; focus?: string; shut?: boolean }) => void;
type Props = { loc: Location; draft: Draft; was: Draft | null; change: Change };

const Act = ({ icon, name, run }: { icon: IconName; name: string; run: () => void }) => (
  <button className="fb-row fb-row--one" type="button" role="menuitem" onClick={run}>
    <Icon name={icon} />
    <span className="fb-nm">{name}</span>
  </button>
);

function Title({ name, set, children }: { name: string; set: (name: string) => void; children: React.ReactNode }) {
  return <div className="pe-title">
    <NameBox name={name} set={set} f="name" />
    <Menu className="cm-menu" label="More" title="More" button={<Icon name="dots" />}>{(close) => <div onClick={close}>{children}</div>}</Menu>
  </div>;
}

export function NameBox({ name, set, f, className = "" }: { name: string; set: (name: string) => void; f: string; className?: string }) {
  return <input className={`pe-name ${className}`} data-f={f} aria-label="Name" autoComplete="off" enterKeyHint="done" maxLength={160} value={name}
    onChange={(e) => set(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && e.currentTarget.blur()} />;
}

function Words({ label, f, value, placeholder, max, set }: { label: string; f: string; value: string; placeholder: string; max?: number; set: (value: string) => void }) {
  return <label className="field pe-field">{label}
    <textarea rows={1} data-f={f} maxLength={max} placeholder={placeholder} value={value} onChange={(e) => set(e.target.value)} />
  </label>;
}

/* ---------- a step ---------- */

function Runs({ loc, step: { harness, model, mode }, set }: { loc: Location; step: DraftStep; set: (change: Partial<DraftStep>) => void }) {
  const who = whoOf(loc, harness, model);
  const kinds = [...new Set([...loc.source.agents.map((a) => a.harness), harness])];
  const models = who.agent ? launchModel(who.agent, { [who.agent]: model }) : null;
  // One the file names that the agent doesn't list stays, on a row of its own.
  const own = model && models && models.pick !== model ? [{ value: model, text: who.model, on: true }] : [];
  const settings: Setting[] = [
    {
      key: "agent", label: "Agent", face: <><Face who={who} /><span className="opt-v">{who.name}</span></>,
      rows: kinds.map((h) => {
        const one = whoOf(loc, h);
        return { value: h, text: one.name, face: <Face who={one} />, on: h === harness };
      }),
      onPick: (harness) => set({ harness, agent: undefined, model: "", effort: "", mode: nearMode(mode, harnessModes(harness)) }),
    },
    ...(models ? [{
      key: "model", label: "Model", face: <span className="opt-v">{who.model || models.shown}</span>,
      rows: [...own, ...models.rows.map((r) => (own.length ? { ...r, on: false } : r))], onPick: (model: string) => set({ model }),
    }] : []),
  ];
  return <div className="chips launch-opts"><SettingsChip id="step" says={runWords(who)} face={<RunFace {...who} />} settings={settings} /></div>;
}

export function StepPanel({ loc, draft, was, change, step: s }: Props & { step: DraftStep }) {
  const set = (more: Partial<DraftStep>, typed = false) => change(setStep(draft, s.id, more), { typed });
  const words = (f: "prompt" | "inputs" | "outputs", label: string, placeholder: string) =>
    <Words label={label} f={f} value={s[f]} placeholder={placeholder} set={(value) => set({ [f]: value }, true)} />;
  const several = s.to.length > 1;
  const nameOf = (x: DraftStep) => x.name.trim() || `Step ${draft.steps.indexOf(x) + 1}`;
  return <div className="pipe-info">
    <Title name={s.name} set={(name) => set({ name }, true)}>
      <Act icon="copy" name="Duplicate" run={() => change(copyStep(draft, s.id, was), { focus: "name" })} />
      {draft.steps.length > 1 && <Act icon="x" name="Remove" run={() => change(removeStep(draft, s.id), { shut: true })} />}
    </Title>
    <Runs loc={loc} step={s} set={set} />
    <label className="switch switch--flush pipe-switch">
      Change files and run commands
      <input type="checkbox" role="switch" data-f="edits" checked={s.mode !== "plan"} onChange={(e) => set({ mode: nearMode(e.target.checked ? "auto" : "plan", harnessModes(s.harness)) })} />
      <span className="track" aria-hidden="true" />
    </label>
    {words("prompt", "Instructions", "What to do")}
    {words("inputs", "Inputs", "What the step before hands over")}
    {words("outputs", "Output", "What the next step gets")}
    <div className="pe-next">
      <h4>Next</h4>
      {s.to.map((e, n) => <div key={n} className={`pe-route${several ? "" : " is-one"}`}>
        {several && <textarea rows={1} data-f={`when-${n}`} aria-label="When" placeholder="When" maxLength={1200} value={e.when} onChange={(ev) => change(setRoute(draft, s.id, n, { when: ev.target.value }), { typed: true })} />}
        <span>
          <Icon name="next" />
          <select aria-label="Next step" value={e.stage} onChange={(ev) => change(setRoute(draft, s.id, n, { stage: ev.target.value }))}>
            {draft.steps.filter((x) => x.id !== s.id || e.stage === s.id).map((x) => <option key={x.id} value={x.id}>{nameOf(x)}</option>)}
            <option value="end">End</option>
          </select>
          {several && <button className="icon-btn" type="button" aria-label="Remove route" title="Remove route" onClick={() => change(removeRoute(draft, s.id, n))}><Icon name="x" /></button>}
        </span>
      </div>)}
      <button className="btn btn--sm" type="button" onClick={() => change(addRoute(draft, s.id), { focus: `when-${s.to.length}` })}><Icon name="plus" />Add route</button>
    </div>
  </div>;
}

/* ---------- an approval ---------- */

export function GatePanel({ draft, change, step, gate: g }: Props & { step: DraftStep; gate: DraftGate }) {
  const set = (more: Partial<DraftGate>) => change(setGate(draft, step.id, g.id, more), { typed: true });
  return <div className="pipe-info">
    <Title name={g.name} set={(name) => set({ name })}>
      <Act icon="x" name="Remove" run={() => change(removeGate(draft, step.id, g.id), { shut: true })} />
    </Title>
    <Words label="Question" f="prompt" max={STEP_MAX} value={g.prompt} placeholder="Ready to go on?" set={(prompt) => set({ prompt })} />
    <Words label="Decision" f="outputs" max={STEP_MAX} value={g.outputs} placeholder="Approve, or say what to change" set={(outputs) => set({ outputs })} />
  </div>;
}

/* ---------- Start ---------- */

// `fixed`: schedules that ask for more than starting the workflow, which stay as the file has them. `reads`: what the
// agents can reach in a run nobody is there for, said once one is about to start by itself.
export function StartPanel({ draft, was, change, fixed, nameOf, reads }: Omit<Props, "loc"> & { fixed: PipelineAutomation[]; nameOf: (id: string) => string; reads: string }) {
  const { schedules } = draft;
  const put = (id: string, more: Partial<DraftSchedule> | null, typed = false) => {
    const old = schedules.find((s) => s.id === id) || was?.schedules.find((s) => s.id === id);
    const next = more && { ...(old || { id, crons: [], input: "", on: true as const }), ...more };
    change({ ...draft, schedules: !next ? schedules.filter((s) => s.id !== id) : schedules.some((s) => s.id === id) ? schedules.map((s) => (s.id === id ? next : s)) : [...schedules, next] }, { typed });
  };
  // With none, the picker makes one: the one the file has, where that was just taken out.
  const spare = was?.schedules[0]?.id || nextId("schedule", ...(was?.schedules || []).map((s) => s.id));
  const rows: (DraftSchedule | null)[] = schedules.length ? schedules : [null];
  const named = schedules.length + fixed.length > 1;
  return <div className="pipe-info">
    <h3>Start</h3>
    {rows.map((s) => <section className="pipe-schedule" key={s?.id || spare}>
      <h4>{named && s ? nameOf(s.id) : "Schedule"}</h4>
      <When crons={s?.crons || []} set={(crons, typed) => put(s?.id || spare, crons.length ? { crons } : null, typed)} />
      {s && <Words label="Input" f="input" max={6000} value={s.input} placeholder="Every commit since the last run" set={(input) => put(s.id, { input }, true)} />}
      {s?.on && <div className="pipe-caution">{reads}</div>}
    </section>)}
    {fixed.map((a) => <section className="pipe-schedule" key={a.id}>
      <h4>{a.name || title(a.id)}</h4>
      <b>{whenText(a.crons)}</b>
      <div className="pipe-group">{a.needs.map((n) => <span className="chip" key={n}>{n}</span>)}</div>
    </section>)}
  </div>;
}

// The routines' picker, for a schedule in the file's own words. What was picked stays as it was picked ("every hour" isn't
// "hourly" at once), as long as that's still what the schedule says.
function When({ crons, set }: { crons: string[]; set: (crons: string[], typed: boolean) => void }) {
  const [form, setForm] = useState<SchedForm | null>(() => formOf(crons));
  const emptied = form && !form.time;
  const now = form && (emptied || same(cronsOf(form), crons)) ? form : formOf(crons);
  return <div>
    {!now && <b>{whenText(crons)}</b>}
    <SchedulePicker f={now || { ...MANUAL, how: "" }} set={(more) => {
      const next = { ...(now || MANUAL), ...more };
      setForm(next);
      // An emptied time says nothing yet.
      if (next.time || !["daily", "weekdays", "weekly"].includes(next.how)) set(cronsOf(next), "time" in more);
    }} />
  </div>;
}
