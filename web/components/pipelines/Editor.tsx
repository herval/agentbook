// A workflow, changed on its own map: a + on every arrow, and a panel beside the map for what's picked. All of it is a
// draft (plugin/shared/pipeline-draft.ts) until Save, which the workflow's machine writes into the repository as one
// commit. One that isn't finished is kept in this browser.
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { draftOf, editable, fault, readDraft, STEP_MAX, turnsOn, type Draft, type Fault } from "../../../plugin/shared/pipeline-draft.ts";
import { title, type Pipeline, type PipelineSchedule } from "../../../plugin/shared/pipelines.ts";
import { runtimeInfo } from "../../../plugin/shared/runtimes.ts";
import { getJSON } from "../../lib/api.ts";
import { plural } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { Menu } from "../Menu.tsx";
import { useAsk, type Asked } from "./AskBox.tsx";
import { request, type Location } from "./data.ts";
import type { Middle } from "./diagram.ts";
import { Drawing } from "./Drawing.tsx";
import { GatePanel, NameBox, StartPanel, StepPanel, type Change } from "./EditPanel.tsx";
import { runId, useCommand } from "./Run.tsx";
import { addGate, addStep, arrows, changes, keyOf, mapOf, marks, picked, same, takesGate, type Edited } from "./steps.ts";
import { startText } from "./when.ts";
import { WhoLine, whoOf } from "./who.tsx";

/* ---------- one that isn't finished ---------- */

// `was`: the workflow as the edit began, and `digest` what it was read from. `asked`: what an agent was asked for.
type Kept = { digest: string; was: Draft; draft: Draft; asked?: Asked };
const keyFor = ({ workspace, source }: Location, page: string) => `agentbook.pipeline:${[workspace, source.machine, source.folder, page].join(":")}`;
// Nothing for one this page can't read: an older page kept it, or somebody changed it by hand.
export function keptEdit(loc: Location, page: string): Kept | null {
  try {
    const kept = JSON.parse(localStorage.getItem(keyFor(loc, page))) as Kept;
    if (!kept) return null;
    for (const d of [kept.was, kept.draft]) readDraft(JSON.parse(JSON.stringify(d), (_, v) => (typeof v === "string" ? v.slice(0, STEP_MAX) : v)));
    return { digest: String(kept.digest || ""), was: kept.was, draft: kept.draft, asked: Array.isArray(kept.asked?.threads) ? kept.asked : undefined };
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

export type Saved = { path: string; revision: string; branch: string };
type Props = {
  loc: Location;
  // The workflow, or for a new one what it starts from.
  pipeline?: Pipeline;
  template?: { id: string; draft: Draft };
  revision: string;
  schedules?: Record<string, PipelineSchedule>;
  // What was picked on the workflow's own map.
  at?: string;
  saved: (saved: Saved) => void;
  shut: () => void;
};
type Now = Edited & { past: Edited[] };
// The most Undo takes back.
const PAST = 200;

export function Editor({ loc, pipeline: p, template, revision, schedules = {}, at = "", saved, shut }: Props) {
  const page = p ? p.path : `new:${template.id}`;
  const [base, setBase] = useState(() => {
    const { was, digest } = keptEdit(loc, page) || { was: p ? draftOf(p) : template.draft, digest: p?.digest || "" };
    return { was, digest };
  });
  const [now, setNow] = useState<Now>(() => {
    const draft = keptEdit(loc, page)?.draft || base.was;
    // An approval's id has its step's in front, as the workflow's own map has it.
    const key = at.includes("/") ? keyOf(at.slice(0, at.indexOf("/")), at) : at;
    return { draft, sel: key === "start" || picked(draft, key).step ? key : draft.start, past: [] };
  });
  const { draft, past } = now;
  const [asked, setAsked] = useState<Asked>(() => keptEdit(loc, page)?.asked || { threads: [] });
  const [sheet, setSheet] = useState(false);
  // After a Save that couldn't be: what's still missing shows until it's there.
  const [tried, setTried] = useState(false);
  const [stale, setStale] = useState("");
  const [asking, setAsking] = useState(false);
  const { send, busy, error, setError } = useCommand(loc);
  const card = useRef<HTMLElement>(null);
  // The next letter begins an Undo of its own: a box was just gone into, or something else changed.
  const fresh = useRef(true);

  const sel = now.sel === "start" || picked(draft, now.sel).step ? now.sel : draft.start;
  const { step, gate } = picked(draft, sel);
  const map = mapOf(draft);
  const was = p ? base.was : null;
  const chips = was ? marks(draft, was) : {};
  const differs = !same(draft, base.was);
  const told = (worker: string) => p?.team.find((w) => w.id === worker)?.instructions ?? draft.instructions ?? "";
  const stuck = fault(draft, { soon: true });
  const wrong = stuck || (tried ? fault(draft, { told }) : null);

  useEffect(() => keep(loc, page, differs || asked.now ? { ...base, draft, asked } : null), [draft, base, asked]);
  useEffect(() => {
    if (!p) focus("flow");
  }, []);

  function focus(box: string) {
    const el = card.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-f="${box}"]`);
    el?.focus({ preventScroll: !el.closest(".pipe-inspect") });
    if (el?.matches("input")) el.select();
  }
  const change: Change = (next, { typed = false, focus: box, shut: back } = {}) => {
    const { draft: to, sel: on } = "draft" in next ? next : { draft: next, sel };
    const more = typed && !fresh.current ? past : [...past, { draft, sel }].slice(-PAST);
    fresh.current = !typed;
    if (error) setError("");
    // Within the tap, so a box that's gone into brings up a phone's keyboard.
    flushSync(() => {
      setNow({ draft: to, sel: on, past: more });
      if (tried && !fault(to, { told })) setTried(false);
      if (back) setSheet(false);
      else if (box) setSheet(true);
    });
    if (box) focus(box);
  };
  const pick = (key: string) => {
    setNow({ ...now, sel: key });
    setSheet(true);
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
  // To the box that's missing something.
  const show = ({ step: id, gate: g, field }: Fault) => {
    flushSync(() => {
      setTried(true);
      if (id) {
        setNow({ ...now, sel: g ? keyOf(id, g) : id });
        setSheet(true);
      }
    });
    if (field === "when") focus(`when-${draft.steps.find((s) => s.id === id).to.findIndex((e) => !e.when.trim())}`);
    else if (field) focus(id ? field : "flow");
  };

  async function save(digest = base.digest) {
    const missing = fault(draft, { told });
    if (missing) return show(missing);
    const on = turnsOn(draft);
    const agents: Record<string, string> = {};
    for (const { harness } of on ? draft.steps : []) {
      const agent = loc.source.agents.find((a) => a.harness === harness);
      if (!agent) return setError(`No active ${runtimeInfo(harness).name} agent on ${loc.source.machine}.`);
      agents[harness] = agent.id;
    }
    setStale("");
    const first = draft.steps.find((s) => s.id === draft.start);
    const r = await send({ action: "save", id: runId(), version: 0, path: p?.path || "", revision, agent: agents[first.harness] || "", ...(on ? { agents } : {}), draft, digest });
    if (r?.stale) return setStale(r.stale);
    if (!r) return;
    keep(loc, page, null);
    asks.end();
    toast(`Committed ${r.revision.slice(0, 8)} to ${r.branch}.`);
    saved({ path: r.path, revision: r.revision, branch: r.branch });
  }
  // Over what the newest commit has: this edit goes on as if it had begun there.
  async function overwrite() {
    try {
      const read = await getJSON<{ definition?: Pipeline }>(request(loc, "definition", { path: p.path }));
      if (!read) return setError(`Couldn't read the newest commit on ${loc.source.machine}.`);
      const { definition } = read;
      if (!definition) return setError(`${p.name} isn't in the newest commit.`);
      setBase({ was: draftOf(definition), digest: definition.digest });
      await save(definition.digest);
    } catch (e) {
      setError(e.message);
    }
  }
  function discard() {
    asks.end();
    keep(loc, page, null);
    shut();
  }

  const ways = arrows(draft);
  const plus = (n: number, { x, y, side }: Middle) => {
    const arrow = ways[n];
    const put = (kind: typeof addGate | typeof addStep) => change(kind(draft, arrow, was), { focus: "name" });
    return <span key={`plus-${n}`} className={`pe-add ${side}`} style={{ left: x, top: y }}>
      {takesGate(draft, arrow) ? <Menu className="pe-plus" label="Add" button={<Icon name="plus" />}>
        {(close) => <div ref={(el) => el?.parentElement.scrollIntoView({ block: "nearest" })} onClick={close}>
          <button className="fb-row fb-row--one" type="button" role="menuitem" onClick={() => put(addStep)}><Icon name="agents" /><span className="fb-nm">Step</span></button>
          <button className="fb-row fb-row--one" type="button" role="menuitem" onClick={() => put(addGate)}><Icon name="hand" /><span className="fb-nm">Approval</span></button>
        </div>}
      </Menu> : <span className="pe-plus"><button className="menu-btn-x" type="button" aria-label="Add step" title="Add step" onClick={() => put(addStep)}><Icon name="plus" /></button></span>}
    </span>;
  };
  const fixed = (p?.automations || []).filter((a) => !editable(a));
  const starting = startText([...draft.schedules, ...fixed], Object.fromEntries([...draft.schedules.filter((s) => s.on || schedules[s.id]), ...fixed.filter((a) => schedules[a.id])].map((s) => [s.id, s])));
  const props = { loc, draft, was, change };
  const kinds = [...new Set(draft.steps.map((s) => runtimeInfo(s.harness).name))];
  const n = Math.max(1, changes(draft, base.was));
  return <section className="card pipe-workflow is-edit" ref={card} onFocus={() => (fresh.current = true)} inert={busy}>
    <header className="pipe-heading">
      <div inert={waiting}>
        <NameBox className="pe-name--top" name={draft.name} f="flow" set={(name) => change({ ...draft, name }, { typed: true })} />
        <div className="pipe-meta">{p ? <><code>{p.path}</code><code><Icon name="commit" /> {revision.slice(0, 8)}</code></> : <span>{loc.label}</span>}</div>
      </div>
      <div className="pipe-group pe-acts">
        <button type="button" className="btn" disabled={!past.length || waiting} onClick={undo}><Icon name="undo" />Undo</button>
        <button type="button" className="btn btn--dark" disabled={(!!p && !differs) || !!stuck || waiting} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button>
        <button type="button" className="icon-btn" aria-label="Close" title="Close" onClick={() => (differs ? setAsking(true) : discard())}><Icon name="x" /></button>
      </div>
    </header>
    {stale ? <div className="pipe-issue" role="alert"><Icon name="alert" />Commit {stale.slice(0, 8)} changed {p.name}.<button type="button" className="btn btn--sm" onClick={() => void overwrite()}>Overwrite</button></div>
      : (wrong || error) && <div className="pipe-issue" role="alert"><Icon name="alert" />{wrong?.text || error}</div>}
    <div className="pipe-split" inert={waiting}>
      <div className="pipe-map">
        <div className="pipe-bar"><span><Icon name="branch" />Workflow</span></div>
        <Drawing map={map} start={starting} starts active={sel} plus={plus} onPick={pick}
          line={({ key, gate: g }) => {
            const { step: s } = picked(draft, key);
            return g || !s ? "Approval" : <WhoLine who={whoOf(loc, s.harness, s.model)} />;
          }}
          chip={({ key }) => chips[key] && <span className={`chip${chips[key] === "New" ? " chip--done" : ""}`}>{chips[key]}</span>} />
      </div>
      <aside className={`pipe-inspect${sheet ? " show" : ""}`} aria-label="Step details">
        <button type="button" className="btn btn--sm pipe-back" onClick={() => setSheet(false)}><Icon name="back" />Map</button>
        {sel === "start" ? <StartPanel {...props} fixed={fixed} nameOf={(id) => p?.automations?.find((a) => a.id === id)?.name || title(id)}
            reads={`Starts the newest commit unattended. ${kinds.join(" and ")} can read uncommitted changes and use configured tools.`} />
          : gate ? <GatePanel key={sel} {...props} step={step} gate={gate} />
            : <StepPanel key={sel} {...props} step={step} />}
      </aside>
    </div>
    {asks.foot}
    <Dialog label="Discard" className="pipe-dialog" open={asking} onClose={() => setAsking(false)}>
      <div className="pipe-form">
        <div className="pipe-tools">
          <h2>Discard {plural(n, "change")}?</h2>
          <button type="button" className="btn btn--sm btn--ghost" aria-label="Close" title="Close" onClick={() => setAsking(false)}><Icon name="x" /></button>
        </div>
        <button type="button" className="btn btn--red" onClick={discard}>Discard</button>
      </div>
    </Dialog>
  </section>;
}
