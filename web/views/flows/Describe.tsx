import { useRef, useState } from "react";
import type { Reading } from "../../../server/flow-reader.ts";
import type { Draft, DraftStep } from "../../../plugin/shared/pipeline-draft.ts";
import { scheduleFrom } from "../../../plugin/shared/routines.ts";
import { useRead, useSend, type Location } from "../../components/pipelines/data.ts";
import { stepFields } from "../../components/pipelines/EditForm.tsx";
import { SayBox, type Ref, type SayCatalog } from "../../components/routines/SayBox.tsx";
import { flowSchedule, type SchedForm } from "../../components/routines/SchedulePicker.tsx";

const triage = "Every 30 minutes, read the build checks. If any fail, have @Codex explain the failures. Ask me for approval. Then have @Claude draft a fix.";
const checks = `export default async function (ctx) {
  const result = await ctx.sh("gh", ["pr", "checks", "--json", "name,bucket"]);
  if (![0, 1, 8].includes(result.code) || !result.stdout) {
    throw Error(result.stderr || "Couldn’t read pull request checks.");
  }
  const checks = JSON.parse(result.stdout);
  if (!Array.isArray(checks) || checks.some(c => !c.name || !c.bucket)) {
    throw Error("Invalid pull request checks.");
  }
  const names = checks.filter(c => ["fail", "cancel"].includes(c.bucket)).map(c => c.name);
  if (result.code === 1 && !names.length) throw Error("Couldn’t read failures.");
  return { summary: names.length + " failed", output: { failed: names.length, names } };
}`;

function proposal(read: Reading, choices: Record<number, string>, loc: Location, draft: Draft): Draft {
  const rows = read.phrases.filter((p) => p.kind !== "trigger");
  const taken = new Set(draft.steps.map((s) => s.id));
  let counter = 0;
  const steps = rows.map((p, i): DraftStep => {
    const a = loc.source.agents.find((x) => x.page === (choices[p.from] || p.agent));
    const old = draft.steps[i];
    const keep = p.kind === "approval" ? old?.approval : p.kind === "checks" ? old?.script?.code === checks :
      a && a.id === old?.agent && p.prompt === old?.prompt;
    if (keep) return { ...old, gates: [] };
    let id: string;
    do { id = "step" + ++counter; } while (taken.has(id));
    const step: DraftStep = { id, name: p.name, agent: a?.id, worker: "", harness: a?.harness || "codex", mode: "plan",
      model: "", effort: "", prompt: p.prompt || "", to: [], inputs: "", outputs: "", gates: [] };
    if (p.kind === "checks") return { ...step, ...stepFields("code", loc), name: p.name, outputType: "json",
      script: { code: checks, reach: { commands: ["gh"], tools: [] } } };
    if (p.kind === "approval") return { ...step, ...stepFields("approval", loc) };
    const prompt = step.prompt[0]?.toUpperCase() + step.prompt.slice(1);
    return { ...step, name: prompt?.slice(0, 64) || "Agent" };
  });
  for (let i = 0; i < steps.length; i++) {
    const when = rows[i + 1]?.condition;
    steps[i].to = [{ stage: steps[i + 1]?.id || "end", when: when || "" }, ...(when ? [{ stage: "end", when: "failed = 0" }] : [])];
  }
  const name = draft.name || (rows[0]?.kind === "checks" ? "Build triage" : steps[0]?.name || "");
  return { name, start: steps[0]?.id, steps, schedules: [] };
}

type Use = (draft: Draft, when: SchedForm, read: Reading, place: Location) => void;

export function Describe({ draft, loc, all, said, current, apply, close }: {
  draft: Draft; loc: Location; all: Location[]; said?: string; current: SchedForm; apply: Use; close: () => void;
}) {
  const [text, type] = useState(said || "");
  const [refs, mention] = useState<Ref[]>([]);
  const [read, show] = useState<Reading>();
  const [choices, choose] = useState<Record<number, string>>({});
  const [index, pick] = useState(0);
  const [confirmed, confirm] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { data } = useRead<SayCatalog>("/api/watchers/setup");
  const { send, busy, error, setError } = useSend(false);
  const place = read?.workspace ? all.find((l) => l.workspace === read.workspace && l.source.machine === loc.source.machine) : loc;
  const agents = place?.source.agents || [];
  const selected = read?.phrases[index];
  const onPage = (id: string) => agents.find((a) => a.page === id);
  const unresolved = read?.phrases.some((p) => p.problem || p.kind === "agent" && !onPage(choices[p.from] || p.agent));
  const changed = draft.steps.length > 1 || draft.steps.some((s) => s.script || s.gates.length || s.prompt || s.worktree || s.mode !== "plan");
  function edit() {
    show(undefined);
    requestAnimationFrame(() => {
      const area = box.current?.querySelector("textarea");
      area?.focus();
      if (selected) area?.setSelectionRange(selected.from, selected.to);
    });
  }
  async function preview() {
    const result = await send<Reading>("/api/flows/preview", { text, refs, machine: loc.source.machine });
    if (!result) return;
    if (result.schedule) {
      try { scheduleFrom(result.schedule); } catch { result.problem = "Choose a schedule in the editor."; }
    }
    show(result);
    choose({});
    confirm(false);
    pick(Math.max(0, result.phrases.findIndex((p) => !!p.problem)));
  }
  function useSteps() {
    const when = read.watch ? { ...current, how: "watch" } : read.schedule ? flowSchedule(scheduleFrom(read.schedule)) : current;
    apply(proposal(read, choices, place, draft), when, read, place);
  }
  return <section ref={box} className="flow-describe" inert={busy}>
    <div className="flow-where">
      <strong>Describe a flow</strong>
      {!read && <button className="pill" type="button" onClick={() => { type(triage); mention([]); setError(""); }}>Build triage</button>}
      <button className="btn btn--ghost btn--sm" type="button" onClick={close}>Back to editor</button>
    </div>
    {read ? <>
      <p className="flow-quote">{selected ? <>{text.slice(0, selected.from)}<mark>{text.slice(selected.from, selected.to)}</mark>{text.slice(selected.to)}</> : text}</p>
      <ol>{read.phrases.map((p, i) => {
        const a = p.kind === "agent" && onPage(choices[p.from] || p.agent);
        return <li key={p.from}>
          <button className="pill" type="button" aria-pressed={i === index} onClick={() => pick(i)}>
            {a ? a.name : p.name}
          </button>
          {p.kind === "agent" && (!a || choices[p.from]) && <select aria-label={`Agent for ${p.name}`} value={choices[p.from] || ""}
            onChange={(e) => { choose({ ...choices, [p.from]: e.target.value }); pick(i); confirm(false); }}>
            <option value="">Choose an agent</option>
            {agents.map((a) => <option key={a.page} value={a.page}>{a.name}</option>)}
          </select>}
          {p.condition && <code>{p.condition} → {p.prompt || p.name} · failed = 0 → End</code>}
          {!p.condition && p.prompt && <span>{p.prompt}</span>}
          {p.kind === "checks" && <code>gh pr checks</code>}
          {p.problem && <span className="pipe-error">{p.problem}</span>}
        </li>;
      })}</ol>
      {changed && <label className="flow-confirm"><input type="checkbox" checked={confirmed} onChange={(e) => confirm(e.target.checked)} />
        Replace steps, routes and permissions for {draft.steps.map((s) => [s.name, ...s.gates.map((g) => g.name)].join(", ")).join(" → ")}
      </label>}
      {(!place || read.problem) && <p role="alert">{read.problem || "No checkout on the selected machine."}</p>}
      <div className="flow-where">
        <button className="btn btn--line" type="button" onClick={edit}>Edit text</button>
        <button className="btn btn--dark" type="button" disabled={!place || !!read.problem || unresolved || changed && !confirmed} onClick={useSteps}>Use steps</button>
      </div>
    </> : <>
      <div className="wch-say"><SayBox value={text} refs={refs} cat={data} label="Request" placeholder="Every weekday at 9, have @Claude summarize yesterday’s changes."
        onChange={(value, refs) => { type(value); mention(refs); setError(""); }} autoFocus /></div>
      {(error || text.length > 600) && <p role="alert">{error || "Limit the request to 600 characters."}</p>}
      <button className="btn btn--dark" type="button" onClick={preview} disabled={busy || !text.trim() || text.length > 600}>{busy ? "Reading…" : "Preview"}</button>
    </>}
  </section>;
}
