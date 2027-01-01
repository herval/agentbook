import { Worktrees } from "./Worktrees.tsx";
// A pipeline, changed on its own row: a + on every arrow, and a form under it for the face that's picked. All of it is a
// draft (plugin/shared/pipeline-draft.ts) until Save, which makes the next version of it (shared/saved-pipelines.ts). One
// that isn't finished is kept in this browser.
import { Fragment, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { draftOf, editable, fault, readDraft, STEP_MAX, type Draft, type Fault } from "../../../plugin/shared/pipeline-draft.ts";
import { harnessName, PIPELINE_AGENT, type PipelineWhole } from "../../../plugin/shared/pipelines.ts";
import { flowRunsHref, pipelinesHref, useRoute } from "../../lib/route.ts";
import { getApp } from "../../lib/store.ts";
import { FeedSwitch } from "../routines/parts.tsx";
import { toast } from "../../lib/toast.ts";
import { Avatar, YouAvatar } from "../Avatar.tsx";
import { EffortMeter, runWords } from "../bar/SettingsChip.tsx";
import { Icon } from "../Icon.tsx";
import { MenuPick, type MenuRow } from "../MenuPick.tsx";
import { useAsk, type Asked } from "./AskBox.tsx";
import { address, isAt, kept as keptAt, LIST, savedAway, useHere, useSend, type Location } from "./data.ts";
import { GateForm, NameBox, StartForm, stepName, StepForm, addChoices, stepFields, type Change } from "./EditForm.tsx";
import { FolderWarnings } from "./StepOptions.tsx";
import { howSays } from "./how.tsx";
import { Row, type Face } from "./Row.tsx";
import { placed, type Drawing, type Stop } from "./row.ts";
import { readyDraft, RunButton, type Which } from "./RunDialog.tsx";
import { follow, type Kept as Saved } from "./Schedules.tsx";
import { addGate, addStep, alike, arrowOf, keyOf, lineOf, picked, rowKey, same, selOf, takesGate, type Arrow, type Edited } from "./steps.ts";
import { startText } from "./when.ts";
import { doerOf } from "./who.tsx";

/* ---------- one that isn't finished ---------- */

// `was`: the pipeline as the edit began, and `id` the version that was. `at`: where its steps' agents were picked, and
// `away` those picked at other machines. `asked`: what an agent was asked for.
type Kept = { id: string; generation?: number; at: { machine: string; folder: string }; was: Draft; draft: Draft; away?: Away; asked?: Asked };
const keyFor = (page: string) => `agentbook.pipeline:${getApp().me?.id}:${page}`;
// Nothing for one this page can't read, as after somebody changed it by hand.
export function keptEdit(page: string): Kept | null {
  try {
    const kept = JSON.parse(localStorage.getItem(keyFor(page))) as Kept;
    if (!kept?.at) return null;
    for (const d of [kept.was, kept.draft]) readDraft(JSON.parse(JSON.stringify(d), (_, v) => (typeof v === "string" ? v.slice(0, STEP_MAX) : v)));
    return { ...kept, away: kept.away && typeof kept.away === "object" ? kept.away : {}, asked: Array.isArray(kept.asked?.threads) ? kept.asked : undefined };
  } catch {
    return null;
  }
}
export function keep(page: string, kept: Kept | null) {
  try {
    if (kept) localStorage.setItem(keyFor(page), JSON.stringify(kept));
    else localStorage.removeItem(keyFor(page));
  } catch {}
}

/* ---------- who does its steps ---------- */

// Which of its kind has a step is each machine's own. A draft has the agents of the machine that's open, by the step.
type Picks = Record<string, string>;
const picksOf = (d: Draft): Picks => Object.fromEntries(d.steps.flatMap((s) => (s.agent ? [[s.id, s.agent]] : [])));
const withPicks = (d: Draft, picks: Picks = {}): Draft => ({ ...d, steps: d.steps.map(({ agent: _, ...s }) => (picks[s.id] ? { ...s, agent: picks[s.id] } : s)) });
// What was picked at the machines that aren't open, and isn't saved yet.
type Away = Record<string, Picks>;
type Held = Edited & { away: Away };
// From one machine to another, with what's picked at the first still there on the way back. `saved`: what's saved for each.
function moved<T extends Held>({ draft, away, ...x }: T, from: string, to: string, saved: (machine: string) => Picks | undefined) {
  const { [to]: there = saved(to), ...others } = away;
  const news = draft.steps.some((s) => (s.agent || "") !== (saved(from)?.[s.id] || ""));
  return { ...x, draft: withPicks(draft, there), away: news ? { ...others, [from]: picksOf(draft) } : others };
}

/* ---------- the editor ---------- */

// Where its steps' agents are picked and its schedules run. `named`: with the workspace, for one that has none yet.
export function Place({ places, loc, setLoc, off = false, named = false }: { places: Location[]; loc: Location; setLoc: (loc: Location) => void; off?: boolean; named?: boolean }) {
  const says = (l: Location) => (named ? l.label : l.place) + (l.source.online ? "" : " · Offline");
  if (places.length < 2) return <span><Icon name="laptop" />{says(loc)}</span>;
  return (
    <select aria-label="Machine" disabled={off} value={places.findIndex((l) => l.workspace === loc.workspace && isAt(l, loc.source))} onChange={(e) => setLoc(places[Number(e.target.value)])}>
      {places.map((l, i) => <option key={`${l.workspace} ${l.place}`} value={i}>{says(l)}</option>)}
    </select>
  );
}

type Props = {
  places: Location[];
  loc: Location;
  setLoc: (loc: Location) => void;
  // The pipeline as it's kept, or for a new one what it starts from.
  p?: Saved;
  template?: { id: string; draft: Draft };
  saved: (all: PipelineWhole) => void;
  refresh?: () => void;
  // Its workspace, and what goes over it: its versions, and a newer one from the repository.
  name?: string;
  tools?: ReactNode;
  news?: ReactNode;
};
type Now = Held & { past: Held[] };
// The most Undo takes back.
const PAST = 200;

export function Editor({ places, loc, setLoc, p, template, saved, refresh, name, tools, news }: Props) {
  const editingFlow = useRoute().name === "flows";
  const page = p ? p.id : `new:${loc.workspace}:${template.id}`;
  const { machine } = loc.source;
  const picksAt = (m: string) => p?.picks?.[m];
  const [kept] = useState(() => keptEdit(page));
  const elsewhere = kept && kept.at.machine !== machine;
  const [base, setBase] = useState(() => ({ was: elsewhere ? withPicks(kept.was, picksAt(machine)) : kept ? kept.was : p ? draftOf(p.definition, picksAt(machine)) : template.draft, id: kept?.id ?? p?.live ?? "", generation: kept ? kept.generation : p?.generation }));
  const [now, setNow] = useState<Now>(() => {
    const sel = (kept?.draft || base.was).start;
    const one: Held = { draft: kept?.draft || base.was, sel, away: kept?.away || {} };
    const { draft, away } = elsewhere ? moved(one, kept.at.machine, machine, picksAt) : one;
    // One Undo takes back all of an edit that's gone on with.
    return { draft, sel, away, past: same([draft, away], [base.was, {}]) ? [] : [{ draft: base.was, sel, away: {} }] };
  });
  const { draft, away, past } = now;
  // An answer that's waited for is on the machine that was asked.
  const [asked, setAsked] = useState<Asked>(() => (kept?.asked ? { ...kept.asked, now: kept.at.machine === machine ? kept.asked.now : undefined } : { threads: [] }));
  // After a Save that couldn't be: what's still missing shows until it's there.
  const [tried, setTried] = useState(false);
  const [stale, setStale] = useState("");
  const [turning, setTurning] = useState(false);
  const { send, busy: sending, error, setError } = useSend();
  const busy = sending || turning;
  const card = useRef<HTMLElement>(null);
  // The next letter begins an Undo of its own: a box was just gone into, or something else changed.
  const fresh = useRef(true);

  const sel = now.sel === "start" || picked(draft, now.sel).step ? now.sel : draft.start;
  const { step, gate } = picked(draft, sel);
  const was = p ? base.was : null;
  const differs = !same([draft, away], [base.was, {}]);
  const told = (worker: string) => p?.definition.team.find((w) => w.id === worker)?.instructions ?? draft.instructions ?? "";
  const stuck = fault(draft, { soon: true });
  const wrong = stuck || (tried ? fault(draft, { told }) : null);

  useEffect(() => keep(page, differs || asked.now ? { ...base, at: address(loc), draft, away, asked } : null), [page, machine, draft, away, base, asked]);
  // Another version is in use, and there's nothing here to lose: no edit, or one that says the same, as when another tab
  // saved this. Not while an agent changes this one: what comes back is made from what was sent.
  useEffect(() => {
    if (!p || asked.now || p.live === base.id && p.generation === base.generation) return;
    const next = draftOf(p.definition, picksAt(machine));
    if (differs && !alike(draft, next)) return;
    setBase({ was: next, id: p.live, generation: p.generation });
    setNow({ draft: next, sel: next.start, away, past: [] });
    setStale("");
  }, [p?.live, p?.generation, differs, asked.now]);
  const at = useRef(machine);
  useEffect(() => {
    const from = at.current;
    if (from === machine) return;
    at.current = machine;
    const here = <T extends Held>(x: T) => moved(x, from, machine, picksAt);
    setBase((b) => ({ ...b, was: withPicks(b.was, picksAt(machine)) }));
    setNow((n) => ({ ...here(n), past: n.past.map(here) }));
  }, [machine]);

  // A new one's first question is what it's called.
  useEffect(() => {
    if (!p && !kept) focus("flow");
  }, []);

  function focus(box: string) {
    const el = card.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-f="${box}"]`);
    el?.focus();
    if (el?.matches("input")) el.select();
  }
  const change: Change = (next, { typed = false, focus: box } = {}) => {
    const { draft: to, sel: on } = "draft" in next ? next : { draft: next, sel };
    const more = typed && !fresh.current ? past : [...past, { draft, sel, away }].slice(-PAST);
    fresh.current = !typed;
    if (error) setError("");
    // Within the tap, so a box that's gone into brings up a phone's keyboard.
    flushSync(() => {
      setNow({ draft: to, sel: on, away, past: more });
      if (tried && !fault(to, { told })) setTried(false);
    });
    if (box) focus(box);
  };
  const undo = () => {
    const last = past.at(-1);
    fresh.current = true;
    if (last) setNow({ ...last, past: past.slice(0, -1) });
  };
  const asks = useAsk({
    loc, page, draft, was, asked, keep: setAsked, undo,
    apply(next, to = sel) {
      fresh.current = true;
      setNow({ draft: next, sel: to, away, past: [...past, { draft, sel, away }].slice(-PAST) });
    },
  });
  const { asking: waiting } = asks;
  // Left with nothing changed, the edit is over, and so are the threads it asked in.
  const over = useRef(() => {});
  over.current = () => !differs && !asked.now && asked.threads.length > 0 && asks.end();
  const here = useHere();
  useEffect(() => () => over.current(), []);

  // To the box that's missing something.
  const show = ({ step: id, gate: g, field }: Fault) => {
    flushSync(() => {
      setTried(true);
      if (id) setNow({ ...now, sel: g ? keyOf(id, g) : id });
    });
    if (field === "when") focus(`when-${draft.steps.find((s) => s.id === id).to.findIndex((e) => !e.when.trim())}`);
    else if (field) focus(id ? field : "flow");
  };

  const ready = (l: Location) => readyDraft(l.source.machine === machine ? draft : withPicks(draft, away[l.source.machine] || picksAt(l.source.machine)), l);
  // Gives back what a run starts then, or nothing where it couldn't be saved. `anyway`: over a version that's in use since.
  async function save(anyway = false): Promise<Which | null> {
    const missing = fault(draft, { told });
    if (missing) return show(missing), null;
    setStale("");
    const all = await send<PipelineWhole>(p ? keptAt(p.id) : LIST, { flows: true, adopt: editingFlow, generation: base.generation, draft, picks: { ...away, [machine]: picksOf(draft) }, ...(p ? { was: base.id, ...(anyway ? { over: true } : {}) } : { workspace: loc.workspace }) }, (why, data) => {
      if (!data?.stale) return setError(why);
      setStale(why);
      refresh?.();
    });
    if (!all) return null;
    // Nothing is left to save, whether or not this page is still open to hear of that. The ids that a Save gives come back
    // with what it saved.
    const { pipeline: made } = all;
    const next = draftOf(made.definition, made.picks?.[machine]);
    keep(page, null);
    setBase({ was: next, id: made.live, generation: made.generation });
    setNow({ draft: next, sel: selOf(next, placed(lineOf(next, () => null)), rowKey(draft, sel)), away: {}, past: [] });
    asks.end();
    setAsked({ threads: [] });
    if (!here.current) savedAway();
    else if (p) saved(all);
    toast(p && made.live !== p.live ? `Saved as v${made.v}.` : "Saved.");
    setTurning(true);
    await follow(all, { loc, on: draft.schedules.filter((s) => s.on).map((s) => s.id), machines: [machine, ...Object.keys(away)] });
    setTurning(false);
    // A new one's page opens once its schedules are on.
    if (!here.current) savedAway();
    else if (p) refresh();
    else saved(all);
    return { pipeline: made.id, use: made.live };
  }

  /* ---------- the row ---------- */

  const plan = placed(lineOf(draft, (s) => doerOf(loc, s)?.page || null));
  const fixed = (p?.definition.automations || []).filter((a) => !editable(a));
  const starting = startText([...draft.schedules, ...fixed], Object.fromEntries(draft.schedules.filter((s) => s.on || p?.on.some((x) => x.automation === s.id)).map((s) => [s.id, s])));
  const first: Face = {
    name: "Start", note: <small>{starting || "Manually"}</small>,
    face: <span className="av av--run pw-start"><Icon name={starting ? "clock" : "play"} /></span>,
  };
  const of = ({ stage, gate: g }: Stop): Face => {
    const s = draft.steps.find((x) => x.id === stage);
    if (g != null) return { name: s.gates[g].name.trim() || "Approval", face: <YouAvatar size="" />, note: <small>You</small> };
    const who = doerOf(loc, s);
    const name = stepName(draft, s);
    if (s.script) return { name, face: <span className="av av--run"><Icon name="code" /></span>, note: <small>Code</small> };
    if (s.approval) return { name, face: <YouAvatar size="" />, note: <small>You</small> };
    if (!who) return { name, face: <span className="av"><Icon name="bot" /></span>, note: <small className="pw-red">{harnessName(s.harness)}</small> };
    const says = howSays({ agent: who.page, model: s.model, effort: s.effort, mode: s.mode });
    return {
      name, title: `${name}: ${runWords(says)}`, face: <Avatar agent={who.page} />,
      note: (
        <>
          <small>{says.name}</small>
          <small className="pw-on">
            <span>{says.model}</span>
            {says.effort?.at >= 0 && <EffortMeter levels={says.effort.levels} at={says.effort.at} />}
            {s.mode === "full" && <span className="pw-lock"><Icon name="unlock" /></span>}
          </small>
        </>
      ),
    };
  };
  const plus = (key: string, { x, y }: { x: number; y: number }, arrow: Arrow) => {
    const put = (kind: string) => (kind === "gate" ? change(addGate(draft, arrow), { focus: "prompt" }) :
      change(addStep(draft, arrow, was, stepFields(kind, loc, draft.steps.find((x) => x.id === arrow.step))), { focus: "name" }));
    const choices = addChoices(loc, takesGate(draft, arrow));
    return (
      <span key={key} className="pw-put" data-add={key} style={{ left: x, top: y }}>
        {choices.length > 1 ? <MenuPick id={`add ${key}`} label="Add" none btnClass="pw-add" menuClass="pw-addmenu" face={<Icon name="plus" />} rows={choices} onPick={put} /> : (
          <button type="button" className="pw-add" aria-label="Add step" title="Add step" onClick={() => put("step")}><Icon name="plus" /></button>
        )}
      </span>
    );
  };
  // On each way, and after the faces that go to the end with nothing beside them. On one that leaves the row, when it's
  // taken.
  const onWays = (d: Drawing) => (
    <>
      {d.wires.map((w) => {
        const way = plan.joins.find((j) => j.key === w.key);
        const when = way?.when.map((x) => x.trim()).filter(Boolean).join(" / ");
        return (
          <Fragment key={w.key}>
            {w.add && plus(w.key, w.add, arrowOf(draft, plan, w.key))}
            {w.says && when && (
              <button
                type="button" className="pw-when" title={when} style={{ left: w.says.x, top: w.says.y, maxWidth: w.says.wide }}
                onClick={() => {
                  const { step: id, to } = arrowOf(draft, plan, w.key);
                  flushSync(() => setNow({ ...now, sel: id }));
                  focus(`when-${to}`);
                }}
              >
                {when}
              </button>
            )}
          </Fragment>
        );
      })}
      {draft.steps.map((s) => {
        const to = s.to.findIndex((e) => e.stage === "end");
        const last = plan.stops.findLast((x) => x.stage === s.id);
        const goes = plan.joins.some((j) => j.from === last.key && !j.over && plan.stops.find((x) => x.key === j.to).l === last.l);
        return to >= 0 && !goes && plus(`${s.id}>`, { x: d.x(last.c) + d.av / 2 + 26, y: d.y(last.l) }, { step: s.id, to, all: true });
      })}
    </>
  );

  const props = { loc, draft, was, change };
  return <>
    <div className="pipe-tools">
      <p className="crumbs"><a href="#/flows">Flows</a><span className="sep">/</span>{name || "New flow"}</p>
      <div className="pipe-group pipe-machine">
        <Place places={places} loc={loc} off={busy || waiting} named={!p} setLoc={(l) => {
          if (!p) keep(page, null);
          setLoc(l);
        }} />
        {tools}
      </div>
    </div>
    {news}
    {p && <div className="flow-head">
      <a href={flowRunsHref("pipeline:" + p.id)}>Runs</a>
      {p.definition.graph.stages.some((s) => s.worktree) && <Worktrees flow={p.id} />}
      <dl className="flow-post"><FeedSwitch url={keptAt(p.id)} on={p.feed} onDone={refresh} /></dl>
    </div>}
    {p?.away && <p className="flow-warning">Apply on the page that owns the flow.</p>}
    <FolderWarnings steps={draft.steps} />
    <section className="card pw-editor" ref={card} onFocus={() => (fresh.current = true)} inert={busy}>
      <header className="pw-ehead" inert={waiting}>
        <Avatar agent={PIPELINE_AGENT} />
        <NameBox className="pw-title" name={draft.name} f="flow" set={(name) => change({ ...draft, name }, { typed: true })} />
        <span className="pw-acts">
          {past.length > 0 && <button type="button" className="icon-btn" aria-label="Undo" title="Undo" onClick={undo}><Icon name="undo" /></button>}
          <button type="button" className="btn btn--line" disabled={p?.away || (!!p && !differs) || !!stuck || busy} onClick={() => void save()}>{busy ? "Applying…" : "Apply"}</button>
          {!stuck && <RunButton places={places} loc={loc} ready={ready} which={p && { pipeline: p.id, use: p.live }} before={p && !differs ? undefined : () => save()} />}
        </span>
      </header>
      {stale ? (
        <div className="pipe-issue" role="alert">
          <Icon name="alert" />
          {stale}
          <button type="button" className="btn btn--sm" onClick={() => void save(true)}>Save anyway</button>
        </div>
      ) : (wrong || error) && (
        <div className="pipe-issue" role="alert">
          <Icon name="alert" />
          {wrong?.text || error}
        </div>
      )}
      <div inert={waiting}>
        <section className="pw-band pw-band--edit" aria-label="Steps">
          <Row plan={plan} size="edit" first={first} of={of} at={rowKey(draft, sel)} tip pick={(key) => setNow({ ...now, sel: selOf(draft, plan, key) })} over={onWays} />
        </section>
        {sel === "start" ? <StartForm {...props} places={places} p={p} fixed={fixed} ready={ready(loc)} refresh={refresh} />
          : gate ? <GateForm key={sel} {...props} step={step} gate={gate} />
            : <StepForm key={sel} {...props} step={step} />}
      </div>
      {asks.foot}
    </section>
  </>;
}
