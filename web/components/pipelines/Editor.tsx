// A pipeline, changed on its own row: a + on every arrow, and a form under it for the face that's picked. All of it is a
// draft (plugin/shared/pipeline-draft.ts) until Save, which the pipeline's machine writes into the repository as one
// commit. One that isn't finished is kept in this browser.
import { Fragment, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { draftOf, editable, fault, readDraft, STEP_MAX, turnsOn, type Draft, type Fault } from "../../../plugin/shared/pipeline-draft.ts";
import { harnessName, PIPELINE_AGENT } from "../../../plugin/shared/pipelines.ts";
import { getJSON } from "../../lib/api.ts";
import { toast } from "../../lib/toast.ts";
import { Avatar, YouAvatar } from "../Avatar.tsx";
import { EffortMeter, runWords } from "../bar/SettingsChip.tsx";
import { Icon } from "../Icon.tsx";
import { MenuPick, type MenuRow } from "../MenuPick.tsx";
import { useAsk, type Asked } from "./AskBox.tsx";
import { request, runId, savedAway, sent, useCommand, whole, type Defined, type Location } from "./data.ts";
import { GateForm, NameBox, StartForm, stepName, StepForm, type Change } from "./EditForm.tsx";
import { howSays } from "./how.tsx";
import { Row, type Face } from "./Row.tsx";
import { placed, type Drawing, type Stop } from "./row.ts";
import { readyDraft, RunButton, type Ready } from "./RunDialog.tsx";
import { addGate, addStep, alike, arrowOf, keyOf, lineOf, picked, rowKey, same, selOf, takesGate, type Arrow, type Edited } from "./steps.ts";
import { startText } from "./when.ts";
import { doerOf } from "./who.tsx";

/* ---------- one that isn't finished ---------- */

// `was`: the pipeline as the edit began, and `digest` what it was read from. `asked`: what an agent was asked for.
type Kept = { digest: string; was: Draft; draft: Draft; asked?: Asked };
const keyFor = ({ workspace, source }: Location, page: string) => `agentbook.pipeline:${[workspace, source.machine, source.folder, page].join(":")}`;
// Nothing for one this page can't read, as after somebody changed it by hand.
export function keptEdit(loc: Location, page: string): Kept | null {
  try {
    const kept = JSON.parse(localStorage.getItem(keyFor(loc, page))) as Kept;
    if (!kept) return null;
    for (const d of [kept.was, kept.draft]) readDraft(JSON.parse(JSON.stringify(d), (_, v) => (typeof v === "string" ? v.slice(0, STEP_MAX) : v)));
    return { digest: String(kept.digest || ""), was: whole(kept.was), draft: whole(kept.draft), asked: Array.isArray(kept.asked?.threads) ? kept.asked : undefined };
  } catch {
    return null;
  }
}
function keep(loc: Location, page: string, kept: Kept | null) {
  try {
    if (kept) localStorage.setItem(keyFor(loc, page), JSON.stringify(kept));
    else localStorage.removeItem(keyFor(loc, page));
  } catch {}
}

/* ---------- the editor ---------- */

type Props = {
  loc: Location;
  // The pipeline as its machine has it, or for a new one what it starts from, and the commit that goes on.
  read?: Defined;
  template?: { id: string; draft: Draft };
  revision: string;
  branch: string;
  // Saved, and read again: none where that couldn't be read.
  saved: (path: string, read: Defined | null) => void;
  refresh?: () => void;
};
type Now = Edited & { past: Edited[] };
// The most Undo takes back.
const PAST = 200;
const PUT: MenuRow[] = [
  { value: "step", text: "Step", face: <Icon name="agents" /> },
  { value: "gate", text: "Approval", face: <Icon name="hand" /> },
];

export function Editor({ loc, read = {}, template, revision, branch, saved, refresh }: Props) {
  const { definition: p, agents: given = {}, picks, schedules = {} } = read;
  const page = p ? p.path : `new:${template.id}`;
  const [kept] = useState(() => keptEdit(loc, page));
  const [base, setBase] = useState(() => ({ was: kept?.was || (p ? draftOf(p, picks) : template.draft), digest: kept?.digest ?? p?.digest ?? "" }));
  const [now, setNow] = useState<Now>(() => {
    const draft = kept?.draft || base.was;
    const sel = draft.start;
    // One Undo takes back all of an edit that's gone on with.
    return { draft, sel, past: same(draft, base.was) ? [] : [{ draft: base.was, sel }] };
  });
  const { draft, past } = now;
  const [asked, setAsked] = useState<Asked>(() => kept?.asked || { threads: [] });
  // After a Save that couldn't be: what's still missing shows until it's there.
  const [tried, setTried] = useState(false);
  const [stale, setStale] = useState("");
  const [reading, setReading] = useState(false);
  const { send, busy: sending, error, setError } = useCommand(loc);
  const busy = sending || reading;
  const card = useRef<HTMLElement>(null);
  // The next letter begins an Undo of its own: a box was just gone into, or something else changed.
  const fresh = useRef(true);

  const sel = now.sel === "start" || picked(draft, now.sel).step ? now.sel : draft.start;
  const { step, gate } = picked(draft, sel);
  const was = p ? base.was : null;
  const differs = !same(draft, base.was);
  const told = (worker: string) => p?.team.find((w) => w.id === worker)?.instructions ?? draft.instructions ?? "";
  const stuck = fault(draft, { soon: true });
  const wrong = stuck || (tried ? fault(draft, { told }) : null);

  useEffect(() => keep(loc, page, differs || asked.now ? { ...base, draft, asked } : null), [draft, base, asked]);
  // Somebody committed another, and there's nothing here to lose: no edit, or one that's in that commit, as when another
  // tab saved this. Not while an agent changes this one: what comes back is made from what was sent.
  useEffect(() => {
    if (!p || asked.now || p.digest === base.digest) return;
    const next = draftOf(p, picks);
    if (differs && !alike(draft, next)) return;
    setBase({ was: next, digest: p.digest });
    setNow({ draft: next, sel: next.start, past: [] });
    setStale("");
  }, [p?.digest, differs, asked.now]);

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
    const more = typed && !fresh.current ? past : [...past, { draft, sel }].slice(-PAST);
    fresh.current = !typed;
    if (error) setError("");
    // Within the tap, so a box that's gone into brings up a phone's keyboard.
    flushSync(() => {
      setNow({ draft: to, sel: on, past: more });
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
    loc, page, path: p?.path || "", revision, draft, was, asked, keep: setAsked, undo,
    apply(next, to = sel) {
      fresh.current = true;
      setNow({ draft: next, sel: to, past: [...past, { draft, sel }].slice(-PAST) });
    },
  });
  const { asking: waiting } = asks;
  // Left with nothing changed, the edit is over, and so are the threads it asked in.
  const over = useRef(() => {});
  over.current = () => !differs && !asked.now && asked.threads.length > 0 && asks.end();
  const here = useRef(true);
  useEffect(() => () => {
    here.current = false;
    over.current();
  }, []);

  // To the box that's missing something.
  const show = ({ step: id, gate: g, field }: Fault) => {
    flushSync(() => {
      setTried(true);
      if (id) setNow({ ...now, sel: g ? keyOf(id, g) : id });
    });
    if (field === "when") focus(`when-${draft.steps.find((s) => s.id === id).to.findIndex((e) => !e.when.trim())}`);
    else if (field) focus(id ? field : "flow");
  };

  const readyAt = (d: Draft, { definition, agents }: Defined) => readyDraft(loc, d, { path: definition?.path || "", revision: definition?.revision || revision }, agents);
  const ready = readyAt(draft, read);
  // The version that's saved, which a schedule that's turned on here starts.
  const live = p ? readyAt(draftOf(p, picks), read) : null;
  // Gives back what a run starts with then, or nothing where it couldn't be saved.
  async function save(digest = base.digest): Promise<Ready | null> {
    const missing = fault(draft, { told });
    if (missing) return show(missing), null;
    const on = turnsOn(draft);
    if (on && ready.missing) return setError(ready.missing), null;
    setStale("");
    // Who a schedule starts, by the step, or on an older agentbook-cli by their kind.
    const who = { agent: ready.who.agent, ...(loc.source.older ? { agents: Object.fromEntries(draft.steps.map((s) => [s.harness, doerOf(loc, s, given)?.id])) } : { picks: ready.who.picks }) };
    const r = await send({ action: "save", id: runId(), version: 0, path: p?.path || "", revision, agent: "", ...(on ? who : {}), draft: sent(loc, draft), digest });
    // With that one read, undoing all of this edit shows it.
    if (r?.stale) return setStale(r.stale), refresh?.(), null;
    if (!r) return null;
    // Nothing is left to save, whether or not this page is still open to hear of that. The ids that a Save gives come
    // with the read after it.
    keep(loc, page, null);
    setBase({ was: draft, digest });
    setNow({ draft, sel, past: [] });
    asks.end();
    setAsked({ threads: [] });
    // Who does the steps isn't in the file, so there's nothing to commit where only that changed.
    toast(r.digest === digest ? "Saved." : `Committed ${r.revision.slice(0, 8)} to ${r.branch}.`);
    if (!here.current) savedAway();
    setReading(true);
    const then = await getJSON<Defined>(request(loc, "definition", { path: r.path })).catch(() => null);
    setReading(false);
    if (!then?.definition) {
      if (here.current) saved(r.path, null);
      return null;
    }
    const next = draftOf(then.definition, then.picks);
    const at = rowKey(draft, sel);
    setBase({ was: next, digest: then.definition.digest });
    setNow({ draft: next, sel: selOf(next, placed(lineOf(next, () => null)), at), past: [] });
    if (here.current) saved(r.path, then);
    return then.definition.digest === r.digest ? readyAt(next, then) : null;
  }
  // Over what the newest commit has: this edit goes on as if it had begun there.
  async function overwrite() {
    try {
      const newest = await getJSON<Defined>(request(loc, "definition", { path: p.path }));
      if (!newest) return setError(`Couldn't read the newest commit on ${loc.source.machine}.`);
      const { definition } = newest;
      if (!definition) return setError(`${p.name} isn't in the newest commit.`);
      setBase({ was: draftOf(definition, newest.picks), digest: definition.digest });
      await save(definition.digest);
    } catch (e) {
      setError(e.message);
    }
  }

  /* ---------- the row ---------- */

  const plan = placed(lineOf(draft, (s) => doerOf(loc, s, given)?.page || null));
  const automations = p?.automations || [];
  const fixed = automations.filter((a) => !editable(a));
  const starting = startText([...draft.schedules, ...fixed], Object.fromEntries([...draft.schedules.filter((s) => s.on || schedules[s.id]), ...fixed.filter((a) => schedules[a.id])].map((s) => [s.id, s])));
  const first: Face = {
    name: "Start", note: <small>{starting || "Manually"}</small>,
    face: <span className="av av--run pw-start"><Icon name={starting ? "clock" : "play"} /></span>,
  };
  const of = ({ stage, gate: g }: Stop): Face => {
    const s = draft.steps.find((x) => x.id === stage);
    if (g != null) return { name: s.gates[g].name.trim() || "Approval", face: <YouAvatar size="" />, note: <small>You</small> };
    const who = doerOf(loc, s, given);
    const name = stepName(draft, s);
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
    const put = (kind: string) => (kind === "gate" ? change(addGate(draft, arrow), { focus: "prompt" }) : change(addStep(draft, arrow, was), { focus: "name" }));
    return (
      <span key={key} className="pw-put" data-add={key} style={{ left: x, top: y }}>
        {takesGate(draft, arrow) ? <MenuPick id={`add ${key}`} label="Add" none btnClass="pw-add" menuClass="pw-addmenu" face={<Icon name="plus" />} rows={PUT} onPick={put} /> : (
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

  const props = { loc, draft, was, change, given };
  return (
    <section className="card pw-editor" ref={card} onFocus={() => (fresh.current = true)} inert={busy}>
      <header className="pw-ehead" inert={waiting}>
        <Avatar agent={PIPELINE_AGENT} />
        <NameBox className="pw-title" name={draft.name} f="flow" set={(name) => change({ ...draft, name }, { typed: true })} />
        <span className="pw-acts">
          {past.length > 0 && <button type="button" className="icon-btn" aria-label="Undo" title="Undo" onClick={undo}><Icon name="undo" /></button>}
          <button type="button" className="btn btn--line" disabled={(!!p && !differs) || !!stuck || busy} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
          {!stuck && <RunButton loc={loc} ready={ready} branch={branch} before={p && !differs ? undefined : save} />}
        </span>
      </header>
      {stale ? (
        <div className="pipe-issue" role="alert">
          <Icon name="alert" />
          Commit {stale.slice(0, 8)} changed {p.name}.
          <button type="button" className="btn btn--sm" onClick={() => void overwrite()}>Overwrite</button>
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
        {sel === "start" ? <StartForm {...props} automations={automations} fixed={fixed} on={schedules} source={p ? { path: p.path, revision: p.revision } : null} ready={ready} live={live} refresh={refresh} />
          : gate ? <GateForm key={sel} {...props} step={step} gate={gate} />
            : <StepForm key={sel} {...props} step={step} />}
      </div>
      {asks.foot}
    </section>
  );
}
