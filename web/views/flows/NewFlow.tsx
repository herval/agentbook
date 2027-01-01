// One editor for a prompt, a script and a routine that gains steps. The selected
// step owns its launch choices. Review uses the same payload as Apply.
import { useState } from "react";
import { draftOf, fault, readDraft, type Draft, type DraftStep } from "../../../plugin/shared/pipeline-draft.ts";
import { localStep, type PipelineList } from "../../../plugin/shared/pipelines.ts";
import { Icon } from "../../components/Icon.tsx";
import { Loading } from "../../components/Loading.tsx";
import { MenuPick } from "../../components/MenuPick.tsx";
import { LIST, located, placeFor, useRead, useSend, type Location } from "../../components/pipelines/data.ts";
import { addChoices, NameBox, stepFields, StepForm, type Change } from "../../components/pipelines/EditForm.tsx";
import { NewPipeline, templateHref } from "../../components/pipelines/New.tsx";
import { FolderWarnings } from "../../components/pipelines/StepOptions.tsx";
import { addStep, type Edited } from "../../components/pipelines/steps.ts";
import { templates } from "../../components/pipelines/templates.ts";
import { doerOf } from "../../components/pipelines/who.tsx";
import { flowSchedule, intervalMs, SchedulePicker, type SchedForm } from "../../components/routines/SchedulePicker.tsx";
import { Describe } from "./Describe.tsx";
import { Watch } from "./Watch.tsx";
import { StartReview, type Review } from "./StartReview.tsx";
import { base, bumpRoutines, formSchedule, routineAgents, scheduleOfForm } from "../../components/routines/routines.ts";
import { LinkChip } from "../../components/routines/parts.tsx";
import { machineOf, threadName } from "../../lib/agents.ts";
import { go, routineHref, useRoute } from "../../lib/route.ts";
import { agentOf, getApp, threadRow, useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { RoutineForm, RoutineView } from "../../lib/types.ts";
import "./flows.css";

type Version = { v: number; live: number; generation: number; revision: string };
type State = Edited & { said?: string; links: RoutineForm["links"]; into: string; location: string; feed: boolean; feedEdited?: boolean; when: SchedForm; watch?: RoutineView["watch"]; changed?: boolean; startNew?: boolean; base?: Version };
const at = (l: Location) => JSON.stringify([l.workspace, l.source.machine, l.source.root]);
const tools = (r?: RoutineView) => r?.versions?.find((v) => v.live) || r?.versions?.[0];

function initial(list: PipelineList, workspace: string, code: boolean, r?: RoutineView, pre: Record<string, string> = {}) {
  const v = tools(r);
  const flow = v?.flow;
  const thread = !r && !code && pre.thread || "";
  const doc = !r && !code && pre.note && getApp().data?.notes?.find((n) => n.id === pre.note && !n.archived && n.can_edit !== false);
  const who = r?.runs_as || r?.agent || (thread && threadRow(thread)?.agent) || (!r ? routineAgents()[0]?.id : "");
  const target = flow?.machine || r?.target || (who && machineOf(agentOf(who)));
  const places = list.workspaces.filter((w) => w.id === w.same).flatMap((w) => located(w, w.checkouts));
  const machines = (list.machines || []).map((source): Location => ({
    workspace: "", source, label: source.machine, place: source.machine,
  }));
  const root = flow?.workspace === "flows" ? "" : flow?.root || v?.root || r?.root || "";
  const all = [...places, ...machines];
  const original = all.find((l) => l.source.root === root && l.source.machine === target && (!workspace || l.workspace === workspace));
  let loc = original
    || places.find((l) => l.workspace === workspace && !r)
    || machines.find((l) => l.source.online) || all[0];
  if (r && root && !all.some((l) => l.source.root === root && l.source.machine === target)) {
    const m = machines.find((l) => l.source.machine === target);
    if (m) {
      loc = { ...m, label: root + " · " + target, source: { ...m.source, root } };
      all.unshift(loc);
    }
  }
  if (!loc) return { all, state: null };
  const available = !r || !!original || (target && loc.source.root === root && loc.source.machine === target);
  const a = loc.source.agents.find((a) => a.page === who) || (!r && loc.source.agents[0]);
  const s: DraftStep = {
    id: "first", name: code ? "Code" : "Agent", worker: "", harness: a?.harness || "codex", agent: a?.id || (r && !code ? "__unavailable" : undefined),
    model: v?.model || "", mode: v?.mode || "plan", effort: v?.effort || "", prompt: v?.prompt || (doc ? "Update the doc using the saved instructions." : ""),
    inputs: "", outputs: "", gates: [], to: [{ stage: "end", when: "" }],
    ...(code ? stepFields("code", loc) : {}),
    ...(code && v?.code ? { script: { code: v.code, reach: v.reach || { commands: [], tools: [] }, timeout: r.timeout,
      ...(r.page && r.keeps.length ? { dashboard: { page: r.page, keeps: r.keeps } } : {}) } } : {}),
    ...(v?.worktree ? { worktree: true } : {}),
  };
  const draft = flow ? draftOf(flow.definition, flow.picks) : { name: r?.name || (doc ? `Update “${doc.title}”` : ""), start: s.id, steps: [s], schedules: [] };
  const state: State = {
    said: r?.said || "",
    links: r?.attached || (["thread", "page", "note"] as const).filter((kind) => !!pre[kind]).map((kind) => ({ kind, id: pre[kind] })),
    into: r?.kind === "agent" && !flow ? r.thread || "" : thread,
    draft, sel: draft.start, location: available ? at(loc) : "", when: flowSchedule(r?.every || (doc ? null : { kind: "manual" })), feed: r?.feed ?? !code,
    ...(r?.every?.kind === "watch" ? { when: { ...formSchedule(null), how: "watch" }, watch: r.watch } : {}),
    ...(r ? { base: { v: r.code_v, live: r.live_v, generation: r.generation || 0, revision: r.revision } } : {}),
  };
  return { all, state };
}

// A second schedule must be an explicit choice. A dashboard slot, a
// continuing conversation or a watch cursor belongs to the original.
export function canCopyFlow(r: RoutineView) {
  const v = tools(r);
  return !!r.live_v && !r.archived && !r.waiting && !r.page && !r.thread && !r.keeps?.length &&
    r.every?.kind !== "live" && r.every?.kind !== "watch" && !r.watch &&
    !!(v?.flow || v?.code || v?.prompt);
}

export function EditFlow({ r, copy = false }: { r: RoutineView; copy?: boolean }) {
  const { data, error } = useRead<PipelineList>(LIST + "?flows", () => 0, true);
  return error ? <p role="alert">{error}</p> : <NewFlow list={data} r={r} copy={copy} />;
}

export function NewFlow({ list, r, copy = false }: { list?: PipelineList; r?: RoutineView; copy?: boolean }) {
  const route = useRoute();
  const close = r ? routineHref(r.id) : "#/flows";
  if (!list) return <Loading />;
  const { all, state } = initial(list, route.workspace, r ? r.kind === "code" : route.type === "code", r, r ? {} : route.filters);
  if (copy && state) {
    state.draft.name = ("Copy of " + r.name).slice(0, 80);
    state.when = formSchedule({ kind: "manual" });
    state.said = "";
    state.feedEdited = true;
    delete state.base;
  }
  if (state && !r && route.type === "watch") state.when.how = "watch";
  const template = !r && route.filters?.template;
  const places = all.filter((l) => l.workspace);
  const checkout = template && placeFor({ on: [] }, places.filter((l) => l.workspace === route.workspace), route.filters);
  return <section className="flow-library pipes">
    <div className="flow-head">
      <p className="crumbs"><a href="#/flows">Flows</a><span className="sep">/</span>{copy ? "Copy as flow" : r?.name || "New flow"}</p>
      <a href={close} className="icon-btn" aria-label="Close" title="Close"><Icon name="x" /></a>
    </div>
    {template ? <NewPipeline places={places} loc={checkout} from={template} /> : !state ? <p>No machines connected.</p> :
      <FlowForm key={copy ? "copy:" + r.id : r?.id || JSON.stringify(route.filters)} all={all} start={state}
        r={copy ? undefined : r} source={copy ? r : undefined} older={list.blocked} />}
  </section>;
}

function FlowForm({ all, start, r, source, older }: { older?: string; all: Location[]; start: State; r?: RoutineView; source?: RoutineView }) {
  const key = `agentbook.flow:${getApp().me?.id}:${source ? "copy:" + source.id : r?.id || (start.links.length ? JSON.stringify(start.links) : "new")}`;
  const [describing, describe] = useState(false);
  const [restored] = useState<State>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key)) as State;
      if (saved?.draft && saved.when?.how && Array.isArray(saved.links) && saved.draft.steps.some((s) => s.id === saved.sel)) {
        const draft = readDraft(saved.draft);
        return { ...start, ...saved, draft };
      }
    } catch {}
    return start;
  });
  const [stored, markSaved] = useState(restored !== start);
  const [value, update] = useState(restored);
  const [history, keep] = useState<State[]>([]);
  const [review, showReview] = useState<{ summary: Review; payload: object } | null>(null);
  const { send, error, busy, setError } = useSend();
  const { draft, when, feed, sel } = value;
  const loc = all.find((l) => at(l) === value.location);
  // Templates keep their own input prompts, gates and per-checkout schedules.
  // Only offer a fresh start from a blank form, never over an unsaved draft.
  const blank = !r && !source && !older && !stored && !history.length && !start.links.length && start.when.how === "manual" && !draft.steps[0].script;
  const place = blank && (loc?.workspace ? loc : placeFor({ on: [] }, all.filter((l) => l.workspace)));
  const step = draft.steps.find((s) => s.id === sel) || draft.steps[0];
  const first = draft.steps.find((s) => s.id === draft.start);
  const many = draft.steps.length > 1 || !!first.decide || !!first.approval || !!first.gates.length || first.to.some((e) => e.stage !== "end" || e.when) || !!first.outputType || !!first.inputKey || !!first.inputFrom || !!tools(r || source)?.flow || when.how === "watch" && !!first.worktree;
  const into = !many && !step.script && value.into;
  const live = r?.every?.kind === "live";
  const watch = when.how === "watch";
  const auto = watch || (!live && when.how !== "manual");
  const interval = when.how === "every" ? intervalMs(when) : null;
  const stale = JSON.stringify(value.base) !== JSON.stringify(start.base);
  function saveDraft() {
    try { localStorage.setItem(key, JSON.stringify(value)); markSaved(true); toast("Draft saved."); }
    catch { setError("No browser storage for the draft."); }
  }
  function clearDraft() { try { localStorage.removeItem(key); } catch {} markSaved(false); }
  function reset() { clearDraft(); update(start); keep([]); setError(""); }
  function edit(p: Partial<State>, undo = true) {
    setError("");
    if (undo) keep((all) => [...all.slice(-99), value]);
    update({ ...value, ...p });
  }
  const change: Change = (next) => {
    const e = "draft" in next ? next : { draft: next };
    if ("sel" in e && !e.draft.steps.some((s) => s.id === e.sel)) e.sel = e.draft.start;
    edit(!r && !value.feedEdited ? { ...e, feed: e.draft.steps.some((s) => !localStep(s)) } : e);
  };
  const changeKind = (code: boolean) => {
    if (code === !!step.script) return;
    const info = stepFields(code ? "code" : "step", loc);
    const fresh = { ...step, script: undefined, prompt: "", name: code ? "Code" : "Agent", ...info };
    edit({ draft: { ...draft, steps: [fresh] }, feed: value.feedEdited ? feed : !code });
  };
  function move(next: Location) {
    const steps = draft.steps.map((s) => {
      if (localStep(s) || next.source.machine === loc?.source.machine) return s;
      const a = next.source.agents.find((a) => a.harness === s.harness);
      return { ...s, agent: a?.id };
    });
    edit({ location: at(next), draft: { ...draft, steps } });
  }
  const missing = !into && loc && draft.steps.find((s) => !localStep(s) && !doerOf(loc, s));
  const noFolder = !into && draft.steps.some((s) => s.worktree) && !loc?.source.git;
  const needsFolder = many && draft.steps.some((s) => !localStep(s)) && !loc?.workspace;
  const feedOnly = r?.live_v && value.said === start.said && !stale && !value.changed && !value.startNew && value.into === start.into && value.location === start.location &&
    JSON.stringify(value.links) === JSON.stringify(start.links) && JSON.stringify(draft) === JSON.stringify(start.draft);
  const needsReview = !feedOnly && (auto || !!into || draft.steps.some((s) => s.decide || s.mode === "full" ||
    s.script?.reach.commands.length || s.script?.reach.tools.length || s.script?.dashboard));
  const action = r ? "Apply" : auto ? "Save and enable" : "Save";
  const blocked = r?.away ? "Apply on the page that runs the flow." : feedOnly ? "" : older ? `Update agentbook on ${older} before applying.` : r?.waiting ? "Review the waiting version first." : stale ? "The saved flow changed. Discard the draft to reload." :
    !loc ? "Choose a connected machine." : !loc.source.online ? `${loc.source.machine} is offline.` :
    interval != null && !(interval >= 60e3) ? "Enter an interval of at least one minute." :
    interval != null && !Number.isFinite(new Date(Date.now() + interval).getTime()) ? "Choose a shorter interval." :
    ["daily", "weekdays", "weekly"].includes(when.how) && !when.time ? "Choose a time." :
    watch && !value.watch?.check && !value.watch?.query.trim() ? "Choose a connector and enter a search." :
    draft.steps.some((s) => s.decide && !loc.source.deciders?.some((d) => d.id === s.decide.connector)) ? "Choose an enabled Decide connector." :
    missing ? `Choose an agent for ${missing.name}.` : noFolder ? "Choose a Git checkout for the worktree." :
    needsFolder ? "Choose a workspace for the agent steps." :
    (many || first.worktree) && !loc.source.flows ? `Update agentbook-cli on ${loc.source.machine}.` :
    many && r?.thread && !value.startNew ? "Choose Start new runs to keep the original thread separate." : "";
  async function apply() {
    if (feedOnly) {
      if (feed !== start.feed && !(await send(base(r.id) + "/feed", { on: feed, revision: value.base.revision }))) return;
      clearDraft();
      bumpRoutines();
      go(routineHref(r.id));
      return;
    }
    const wrong = many && fault(draft);
    if (wrong) { setError(wrong.text); if (wrong.step) update({ ...value, sel: wrong.step }); return; }
    const schedule = r && !value.changed ? undefined : watch ? "watch" : interval != null ? `${interval / 1000}s` : scheduleOfForm(when as RoutineForm);
    const agent = localStep(first) ? null : doerOf(loc, first);
    const { machine, folder, root } = loc.source;
    const payload = {
      ...(value.said !== start.said ? { said: value.said } : {}),
      flows: true, base: value.base, name: draft.name, schedule, feed: live ? undefined : feed,
      ...(watch && (value.changed || !r) ? { watch: value.watch } : {}),
      ...(value.startNew ? { thread: null } : many || first.script ? {} : { thread: into || null }),
      // Prefilled links already belong to an existing version only when editing.
      ...(r && JSON.stringify(value.links) === JSON.stringify(start.links) ? {} : { links: value.links }),
      ...(many ? { flow: { workspace: loc.workspace, machine, folder, draft } } :
        { kind: first.script ? "code" : "agent", root, target: machine, worktree: !into && !!first.worktree,
          ...(first.script ? { ...first.script, timeout: (first.script.timeout ?? 60000) / 1000 } : { agent: agent?.page, prompt: first.prompt, model: first.model, effort: first.effort, mode: first.mode }) }),
    };
    if (needsReview) {
      const summary = await send<Review>("/api/flow-review" + (r ? "?id=" + encodeURIComponent(r.id) : ""), payload);
      if (summary) showReview({ summary, payload });
      return;
    }
    await save(payload);
  }
  async function save(payload: object) {
    const saved = await send<{ id: string }>(r ? base(r.id) : "/api/routines", payload);
    if (!saved) return;
    clearDraft();
    bumpRoutines();
    go(routineHref(saved.id));
  }
  const enabled = !blocked && !!draft.name.trim() && draft.steps.every((s) => (s.script?.code ?? s.prompt).trim());
  if (describing && loc) return <section className="card pw-editor flow-edit">
    <Describe loc={loc} draft={draft} current={when} said={value.said} all={all} close={() => describe(false)}
      apply={(next, when, read, place) => {
        const links = [...value.links];
        for (const link of read.links) if (!links.some((l) => l.id === link.id && l.kind === link.kind)) links.push(link);
        edit({ draft: next, when, links, location: at(place), said: read.text, changed: !!(read.schedule || read.watch) || value.changed,
          watch: read.watch || value.watch, sel: next.start, ...(!r && !value.feedEdited ? { feed: next.steps.some((s) => !localStep(s)) } : {}) });
        describe(false);
      }} />
  </section>;
  return <section className="card pw-editor flow-edit" inert={busy}>
    <header className="pw-ehead">
      <NameBox className="pw-title" name={draft.name} f="flow" set={(name) => edit({ draft: { ...draft, name } })} />
      <span className="pw-acts">
        {place && <MenuPick id="flow-template" label="Template" btnClass="btn btn--ghost" face="Template"
          rows={templates().filter((t) => t.id !== "blank").map((t) => ({ value: t.id, text: t.draft.name }))}
          onPick={(id) => go(templateHref(place, id))} />}
        {!!history.length && <button type="button" className="icon-btn" aria-label="Undo" title="Undo" onClick={() => { update(history.at(-1)); keep(history.slice(0, -1)); }}><Icon name="undo" /></button>}
        {loc && !into && !live && !r?.page && r?.every.kind !== "at" && <button className="btn btn--ghost" type="button" onClick={() => describe(true)}>Describe</button>}
        <button className="btn btn--line" type="button" onClick={saveDraft}>Save draft</button>
        <button type="button" className="btn btn--dark" disabled={!enabled} onClick={apply}>{needsReview ? "Review" : action}</button>
      </span>
    </header>
    <div className="flow-start">
      {value.said && <details className="flow-intent"><summary>Original request</summary><p>{value.said}</p></details>}
      {live || r?.every?.kind === "at" ? <strong>{r.when}</strong> :
        <SchedulePicker f={when} flow set={(p) => edit({ when: { ...when, ...p }, changed: true })} />}
      {watch && <Watch value={value.watch} set={(watch) => edit({ watch, changed: true })} rid={r?.id} batch={!many && !!first.script} />}
      <div className="flow-where">
        {!into && <select aria-label="Workspace" value={value.location} onChange={(e) => move(all.find((l) => at(l) === e.target.value))}>
          {!loc && <option value={value.location}>Unavailable</option>}
          {all.map((l) => <option key={at(l)} value={at(l)}>{l.label}{l.source.online ? "" : " · Offline"}</option>)}
        </select>}
        {!live && <label className="switch switch--sm"><input type="checkbox" name="feed" checked={feed} onChange={(e) => edit({ feed: e.target.checked, feedEdited: true })} /><span className="track" />Post to feed</label>}
        {many && r?.thread && <label className="switch switch--sm"><input type="checkbox" checked={!!value.startNew} onChange={(e) => edit({ startNew: e.target.checked })} /><span className="track" />Start new runs</label>}
      </div>
      {!live && <FlowLinks value={value} edit={edit} many={many || !!step.script} all={all} />}
    </div>
    {loc && <>
      <div className="flow-steps">
        {!r && !many ? <>{["Agent", "Code"].map((kind) => <button key={kind} type="button" className="pill" aria-pressed={(kind === "Code") === !!step.script} onClick={() => changeKind(kind === "Code")}>{kind}</button>)}</> :
          draft.steps.map((s) => <button key={s.id} className="pill" type="button" aria-pressed={step.id === s.id} onClick={() => edit({ sel: s.id }, false)}>
            <Icon name={s.approval ? "hand" : s.decide ? "branch" : s.script ? "code" : "agents"} />{s.name || "Step"}
          </button>)}
        {!live && (older || !loc.source.flows) && <button className="btn btn--line btn--sm" type="button" disabled>Add step</button>}
        {!live && !older && loc.source.flows && <MenuPick id="new-step" label="Add step" none btnClass="btn btn--line btn--sm" face={<><Icon name="plus" />Add step</>}
          rows={addChoices(loc)} onPick={(kind) => change(addStep(draft, { step: step.id, to: 0 }, null, stepFields(kind, loc, step)))} />}
      </div>
      <StepForm key={step.id} loc={loc} draft={draft} step={step} was={r ? start.draft : null} change={change} single={!many} fixed={live || !!older || !loc.source.flows} continuing={!!into} />
      {!into && <FolderWarnings steps={draft.steps} automatic={auto} />}
    </>}
    <footer>
      {!review && (blocked || error) && <span className="pipe-error" role="alert">{error || blocked}</span>}
      {(stale || stored) && <button type="button" className="btn btn--ghost" onClick={reset}>Discard draft</button>}
    </footer>
    {review && <StartReview name={draft.name} summary={review.summary} action={action} busy={busy}
      error={error || blocked} close={() => { if (!busy) { showReview(null); setError(""); } }}
      save={() => save(review.payload)} />}
  </section>;
}

function FlowLinks({ value, edit, many, all }: {
  value: State; edit: (change: Partial<State>) => void; many: boolean; all: Location[];
}) {
  const data = useApp((s) => s.data);
  const rows = useApp((s) => s.rows);
  const { links, into } = value;
  const has = (kind: string, id: string) => links.some((l) => l.id === id && l.kind === kind);
  const pages = (data.pages || []).filter((p) => p.mine && !p.archived && !has("page", p.id));
  const docs = (data.notes || []).filter((n) => n.can_edit !== false && !n.archived && !has("note", n.id));
  const threads = Object.values(rows).filter((s) => s.mine !== false && !s.archived && !s.pipeline && !has("thread", s.id))
    .sort((a, b) => b.started.localeCompare(a.started)).slice(0, 40);
  const linked = links.filter((l) => l.kind === "thread");
  if (into && !has("thread", into)) linked.push({ kind: "thread", id: into });
  if (!pages.length && !docs.length && !threads.length && !links.length && !into) return null;
  return <div className="flow-links">
    {links.map((l, i) => <LinkChip key={l.kind + l.id} link={l} onUnlink={() =>
      edit({ links: links.filter((_, k) => i !== k), ...(l.kind === "thread" && into === l.id ? { into: "" } : {}) })} />)}
    {!!(pages.length || docs.length || threads.length) &&
      <select value="" aria-label="Link" onChange={(e) => {
        const [kind, ...rest] = e.target.value.split(":");
        if (kind) edit({ links: [...links, { kind: kind as "thread" | "page" | "note", id: rest.join(":") }] });
      }}>
        <option value="">Add link</option>
        {!!pages.length && <optgroup label="Artifacts">{pages.map((p) => <option key={p.id} value={"page:" + p.id}>{p.title}</option>)}</optgroup>}
        {!!docs.length && <optgroup label="Docs">{docs.map((n) => <option key={n.id} value={"note:" + n.id}>{n.title}</option>)}</optgroup>}
        {!!threads.length && <optgroup label="Threads">{threads.map((s) => <option key={s.id} value={"thread:" + s.id}>{s.title || threadName(s)}</option>)}</optgroup>}
      </select>}
    {!many && !!linked.length && <select name="into" aria-label="Destination" value={into} onChange={(e) => {
      const id = e.target.value;
      const agent = id && threadRow(id)?.agent;
      const machine = agent && machineOf(agentOf(agent));
      const loc = all.find((l) => !l.workspace && l.source.machine === machine);
      edit({ into: id, ...(loc ? { location: at(loc) } : {}) });
    }}>
      <option value="">New thread</option>
      {linked.map(({ id }) => <option key={id} value={id}>{rows[id]?.title || id}</option>)}
    </select>}
  </div>;
}
