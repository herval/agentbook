// Under the row while a pipeline is changed: what's picked on it, a step, an approval or Start, with a box or a picker for
// each part. `data-f` says which box is which, for whoever puts the focus there (Editor.tsx).
import { useRef, useState } from "react";
import type { ReactNode } from "react";
import { nextId, STEP_MAX, type Draft, type DraftGate, type DraftSchedule, type DraftStep } from "../../../plugin/shared/pipeline-draft.ts";
import { title, type PipelineAutomation, type PipelineSchedule } from "../../../plugin/shared/pipelines.ts";
import { Avatar } from "../Avatar.tsx";
import { Seg, type Setting } from "../bar/SettingsChip.tsx";
import { Icon, type IconName } from "../Icon.tsx";
import { MenuPick, type MenuRow } from "../MenuPick.tsx";
import { SchedulePicker, type SchedForm } from "../routines/SchedulePicker.tsx";
import type { Location } from "./data.ts";
import { howSettings } from "./how.tsx";
import { FullAccess, type Ready } from "./RunDialog.tsx";
import { Gone, Turn } from "./Schedules.tsx";
import { addRoute, addStep, copyStep, removeGate, removeRoute, removeStep, same, setGate, setRoute, setStep, type Edited } from "./steps.ts";
import { cronsOf, formOf, MANUAL, whenText } from "./when.ts";
import { doerOf, doersAt, lacks } from "./who.tsx";

// How the form changes the draft. `typed`: a letter in a box, where one Undo takes back the whole time in that box.
// `focus`: the box to go on in.
export type Change = (next: Draft | Edited, more?: { typed?: boolean; focus?: string }) => void;
// `was`: the pipeline as it's saved, null for a new one. `given`: who has each step now, as its machine says.
type Props = { loc: Location; draft: Draft; was: Draft | null; change: Change; given: Record<string, string> };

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

export function StepForm(props: Props & { step: DraftStep }) {
  const { draft, was, change, step: s } = props;
  const set = (more: Partial<DraftStep>) => change(setStep(draft, s.id, more), { typed: true });
  // Only the first step's file usually says what goes in, which is what a run asks for (StartForm). Another's stays to be
  // changed where it does, and while it's emptied.
  const gets = useRef(false);
  gets.current ||= !!s.inputs && s.id !== draft.start;
  return (
    <div className="pw-form">
      <div>
        <div className="pw-name-row">
          <NameBox name={s.name} f="name" set={(name) => set({ name })} />
          <Act icon="copy" name="Duplicate" run={() => change(copyStep(draft, s.id, was), { focus: "name" })} />
          {draft.steps.length > 1 && <Act icon="trash" name="Remove" run={() => change(removeStep(draft, s.id))} />}
        </div>
        <textarea className="pw-text" data-f="prompt" aria-label="Instructions" placeholder="What to do" value={s.prompt} onChange={(e) => set({ prompt: e.target.value })} />
        {gets.current && <Words label="Gets" f="inputs" value={s.inputs} placeholder="What the step before hands over" set={(inputs) => set({ inputs })} />}
        <Words label="Hands over" f="outputs" value={s.outputs} placeholder="What the next step gets" set={(outputs) => set({ outputs })} />
      </div>
      <div className="pw-side">
        <Who {...props} />
        <Next {...props} />
      </div>
    </div>
  );
}

// Who does it: your agents there by face, and what the picked one runs on, laid open.
function Who({ loc, draft, was, change, given, step: s }: Props & { step: DraftStep }) {
  const { source } = loc;
  const has = doerOf(loc, s, given);
  const [agents, ...settings] = howSettings({ agent: has?.page || "", model: has ? s.model : "", effort: s.effort, mode: s.mode }, doersAt(loc), ({ agent, ...how }) => {
    const { id, harness } = source.agents.find((a) => a.page === agent);
    // The one that has it anyway is nobody's pick.
    const usual = given[s.id] === id && !was?.steps.find((x) => x.id === s.id)?.agent;
    change(setStep(draft, s.id, { harness, agent: usual ? undefined : id, ...how }));
  });
  // An older agentbook-cli knows of two kinds of access, and of no effort.
  const rows = !source.older ? settings : settings.flatMap((x): Setting[] => (x.key === "effort" ? [] : x.key === "mode" ? [{ ...x, rows: x.rows.filter((r) => r.value === "plan" || r.value === "auto") }] : [x]));
  return (
    <>
      <div className="pw-agents" role="radiogroup" aria-label="Agent">
        {agents.rows.map((r) => (
          <button key={r.value} type="button" role="radio" aria-checked={!!r.on} data-agent={r.value} onClick={() => !r.on && agents.onPick(r.value)}>
            <Avatar agent={r.value} />
            <span>{r.text}</span>
          </button>
        ))}
      </div>
      {!has && <p className="pipe-error" role="alert">{lacks(loc, s)}</p>}
      {rows.map((x) => (
        <Line key={x.key} label={x.label}>
          {x.seg ? <Seg of={x} /> : (
            <MenuPick
              id={x.key} label={x.label} what={x.what} title={x.rows.find((r) => r.on)?.text} rows={x.rows} onPick={x.onPick} btnClass="pw-model" menuClass="run-list"
              face={<>{x.face}<Icon name="down" /></>}
            />
          )}
        </Line>
      ))}
    </>
  );
}

const NEW = "/new"; // no step has a / in its id
// Where it goes, and when, where there's more than one way.
function Next({ loc, draft, was, change, given, step: s }: Props & { step: DraftStep }) {
  const several = s.to.length > 1;
  return (
    <Line label="Next" className="pw-next">
      <div>
        {s.to.map((e, n) => {
          const rows: MenuRow[] = [
            ...draft.steps.filter((x) => x.id !== s.id || e.stage === s.id).map((x) => ({ value: x.id, text: stepName(draft, x), face: <Avatar agent={doerOf(loc, x, given)?.page || ""} size="av--xs" />, on: x.id === e.stage })),
            { value: "end", text: "End", face: <Icon name="stop" />, on: e.stage === "end" },
            { divider: "" },
            { value: NEW, text: "New step", face: <Icon name="plus" /> },
          ];
          const to = rows.find((r) => r.on);
          return (
            <div key={n} className={`pw-route${several ? "" : " is-one"}`}>
              {several && <textarea rows={1} data-f={`when-${n}`} aria-label="When" placeholder="When" maxLength={1200} value={e.when} onChange={(ev) => change(setRoute(draft, s.id, n, { when: ev.target.value }), { typed: true })} />}
              <span>
                <MenuPick
                  id={`to-${n}`} label="Next step" what="step" title={to?.text} rows={rows} btnClass="pw-model" menuClass="run-list pw-steps"
                  face={<>{to?.face}<span className="opt-v">{to?.text}</span><Icon name="down" /></>}
                  onPick={(stage) => (stage === NEW ? change(addStep(draft, { step: s.id, to: n }, was), { focus: "name" }) : change(setRoute(draft, s.id, n, { stage })))}
                />
                {several && <Act icon="x" name="Remove route" run={() => change(removeRoute(draft, s.id, n))} />}
              </span>
            </div>
          );
        })}
        <button className="btn btn--sm btn--ghost" type="button" onClick={() => change(addRoute(draft, s.id), { focus: `when-${s.to.length}` })}>
          <Icon name="plus" />
          Add route
        </button>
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

// `automations`: the file's, by name, of which some ask for more than starting the pipeline and stay as the file has them
// (`fixed`). `on`: those that start it on the machine, as saved, `source` what that is, and `live` who does its steps.
type Starts = { automations: PipelineAutomation[]; fixed: PipelineAutomation[]; on: Record<string, PipelineSchedule>; source: { path: string; revision: string } | null; ready: Ready; live: Ready | null; refresh: () => void };
export function StartForm({ loc, draft, was, change, automations, fixed, on, source, ready, live, refresh }: Props & Starts) {
  const { schedules } = draft;
  const first = draft.steps.find((s) => s.id === draft.start);
  const put = (id: string, more: Partial<DraftSchedule> | null, typed = false) => {
    const old = schedules.find((s) => s.id === id) || was?.schedules.find((s) => s.id === id);
    const next = more && { ...(old || { id, crons: [], input: "", on: true as const }), ...more };
    change({ ...draft, schedules: !next ? schedules.filter((s) => s.id !== id) : schedules.some((s) => s.id === id) ? schedules.map((s) => (s.id === id ? next : s)) : [...schedules, next] }, { typed });
  };
  // With none, the picker makes one: the one the file has, where that was just taken out.
  const spare = was?.schedules[0]?.id || nextId("schedule", ...(was?.schedules || []).map((s) => s.id));
  const rows: (DraftSchedule | null)[] = schedules.length ? schedules : [null];
  const named = schedules.length + fixed.length > 1;
  const nameOf = (id: string) => automations.find((a) => a.id === id)?.name || title(id);
  const gone = Object.fromEntries(Object.entries(on).filter(([id]) => !automations.some((a) => a.id === id)));
  const turn = { loc, source, who: !live || live.missing ? null : live.who, refresh };
  return (
    <div className="pw-form pw-form--one">
      <div>
        <h2 className="pw-h">Start</h2>
        {rows.map((s) => {
          const saved = s && source && was?.schedules.some((x) => x.id === s.id);
          return (
            <section className="pw-starts" key={s?.id || spare}>
              {named && s && <h3>{nameOf(s.id)}</h3>}
              <When crons={s?.crons || []} set={(crons, typed) => put(s?.id || spare, crons.length ? { crons } : null, typed)} />
              {s && <Words label="Input" f="input" max={6000} value={s.input} placeholder="Every commit since the last run" set={(input) => put(s.id, { input }, true)} />}
              {/* A saved one is turned on or off right there, for the version that's saved. A new one is as it's saved. */}
              {saved ? <Turn {...turn} id={s.id} schedule={on[s.id]} label={`Runs on ${loc.source.machine}`} />
                : s && (
                  <label className="switch switch--flush pw-on-here">
                    Runs on {loc.source.machine}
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
        {source && <Gone loc={loc} source={source} schedules={gone} refresh={refresh} />}
        {schedules.length > 0 && <FullAccess steps={[...new Set([...ready.full, ...(live?.full || [])])]} />}
        <Words label="Asks for" f="inputs" value={first.inputs} placeholder="What to type at Run" set={(inputs) => change(setStep(draft, first.id, { inputs }), { typed: true })} />
      </div>
    </div>
  );
}

// The routines' picker, for a schedule in the file's own words. What was picked stays as it was picked ("every hour" isn't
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
