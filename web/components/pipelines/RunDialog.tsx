// Starting a run: what to type, which steps never ask, and where it runs. From the list, from the editor, which saves
// what's changed first, and again from a run that's over.
import { useEffect, useState } from "react";
import type { Draft, DraftStep } from "../../../plugin/shared/pipeline-draft.ts";
import type { PipelineRow, PipelineRun, PipelineWhole } from "../../../plugin/shared/pipelines.ts";
import { PIPELINE_AGENT } from "../../../plugin/shared/pipelines.ts";
import { machineOf } from "../../lib/agents.ts";
import { getJSON } from "../../lib/api.ts";
import { runRoutine } from "../routines/routines.ts";
import { go, pipelinesHref, threadHref } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { cantRun, isAt, kept, located, placeFor, request, runId, useCommand, type Location } from "./data.ts";
import type { Run } from "./RunRow.tsx";
import { doerOf, lacks } from "./who.tsx";

// What a run starts with at a place. `asks`: what to type. `full`: the steps with Full access. `missing`: why nobody would
// do one of them. `who`: who does each, by the step.
export type Ready = { name: string; asks: string; full: string[]; missing: string; who: { agent: string; picks: Record<string, string> } };
type Step = Pick<DraftStep, "id" | "name" | "harness" | "agent" | "mode">;
function readyAt(loc: Location, { name, asks, start, steps }: { name: string; asks: string; start: string; steps: Step[] }): Ready {
  const local = (s: Step) => s.harness === "code" || s.harness === "approval";
  const lost = steps.find((s) => !local(s) && !doerOf(loc, s));
  const picks = Object.fromEntries(steps.map((s) => [s.id, local(s) ? PIPELINE_AGENT : doerOf(loc, s)?.id]));
  return { name, asks, full: steps.filter((s) => s.mode === "full").map((s) => s.name.trim()), missing: lost ? lacks(loc, lost) : "", who: { agent: picks[start], picks } };
}
// Of one as it's kept, and of one that's being changed at that place.
export const readyRow = (p: PipelineRow, loc: Location): Ready => {
  const picked = p.picks?.[loc.source.machine] || {};
  return readyAt(loc, { name: p.name, asks: p.asks || "", start: p.start, steps: p.steps.map(({ stage: id, name, harness, mode }) => ({ id, name, harness, mode, agent: picked[id] })) });
};
export const readyDraft = (d: Draft, loc: Location): Ready => readyAt(loc, { ...d, name: d.name.trim(), asks: d.steps.find((s) => s.id === d.start).inputs.trim() });

export const FullAccess = ({ steps }: { steps: string[] }) =>
  steps.length > 0 && (
    <p className="pw-full">
      <Icon name="unlock" />
      <b>Full access</b>
      <span>{steps.join(", ")}</span>
    </p>
  );

// The longest input a run takes (protocol.ts's post.pipeline).
const INPUT = 6000;
// Which pipeline, and which version of that by its id.
export type Which = { pipeline: string; use: string };
// `places`: where it can run, and `loc` the one that's picked. `before`: saves what's changed, and gives back what to start
// then, or nothing where that couldn't be.
type Starting = { places: Location[]; loc: Location; ready: (loc: Location) => Ready; which?: Which; before?: () => Promise<Which | null> };
function RunDialog({ places, loc, ready, which, before, input, setInput, onClose }: Starting & { input: string; setInput: (input: string) => void; onClose: () => void }) {
  // Open once it's there, so that its box has the focus. `id` is the run's, so one press too many starts nothing more.
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(true), []);
  const [id] = useState(runId);
  const [picked, pick] = useState(loc.source);
  const at = places.find((l) => isAt(l, picked)) || loc;
  // The others that can run one now.
  const all = places.filter((l) => l === at || !cantRun(l));
  const { name, asks, full, missing, who } = ready(at);
  const [saving, setSaving] = useState(false);
  const { send, busy: sending, error } = useCommand(at);
  const busy = saving || sending;
  const why = cantRun(at) || missing;
  const close = () => !busy && onClose();
  async function start() {
    let one = which || null;
    if (before) {
      setSaving(true);
      one = await before();
      setSaving(false);
      if (!one) return onClose();
    }
    // A new pipeline's page takes this one's place once it's saved, so why it didn't start is said over either.
    const sent = await send({ action: "run", id, input, ...one, ...who }, before && toast);
    if (sent) go(threadHref(sent.thread));
    else if (before) onClose();
  }
  return (
    <Dialog label={`Run ${name}`} className="pipe-dialog" open={open} onClose={close}>
      <form
        className="pipe-form pw-start-form"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <div className="pipe-tools">
          <h2>{name}</h2>
          <button type="button" className="icon-btn" aria-label="Close" title="Close" disabled={busy} onClick={close}>
            <Icon name="x" />
          </button>
        </div>
        <textarea
          // React's own autoFocus comes before the dialog is open.
          ref={(el) => el?.setAttribute("autofocus", "")}
          rows={4} maxLength={INPUT} aria-label="Input" placeholder={asks || "What to work on"} value={input} onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.currentTarget.form.requestSubmit()}
        />
        <FullAccess steps={full} />
        {(why || error) && <div role="alert" className="pipe-error">{why || error}</div>}
        <div className="pw-foot">
          {all.length > 1 ? (
            <select aria-label="Machine" value={all.indexOf(at)} disabled={busy} onChange={(e) => pick(all[Number(e.target.value)].source)}>
              {all.map((l, i) => <option key={l.source.machine + l.source.folder} value={i}>{l.place}</option>)}
            </select>
          ) : (
            <span className="launch-opts chips">
              <span className="opt opt--static">
                <Icon name="folder" />
                <span className="opt-v opt-v--strong">{at.label}</span>
              </span>
            </span>
          )}
          <button type="submit" className="btn btn--dark" disabled={busy || !!why}>
            <Icon name="play" />
            {busy ? "Starting…" : before ? "Save and start" : "Start"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function RunButton({ iconLabel, ...starting }: Starting & { iconLabel?: string }) {
  const [open, setOpen] = useState(false);
  // What's typed is still there after the dialog was closed.
  const [input, setInput] = useState("");
  return (
    <>
      <button type="button" className={iconLabel ? "icon-btn" : "btn btn--dark"} aria-label={iconLabel} title={iconLabel} onClick={() => setOpen(true)}>
        <Icon name="play" />
        {!iconLabel && "Run"}
      </button>
      {open && <RunDialog {...starting} input={input} setInput={setInput} onClose={() => setOpen(false)} />}
    </>
  );
}

// Of a run that's over: the version of its pipeline that's in use now, with what the run was given.
export function RunAgain({ s }: { s: Run }) {
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState<Starting | null>(null);
  const [input, setInput] = useState("");
  async function open() {
    const { run, workspace, folder, pipeline, path, name } = s.pipeline;
    if (pipeline?.startsWith("routine:")) {
      await runRoutine({ id: pipeline.slice(8) });
      return;
    }
    const machine = machineOf(s);
    // From before agentbook kept pipelines: the page finds what was imported from that file since, or imports that.
    if (!pipeline) return go(pipelinesHref({ workspace, machine, folder, path }));
    const all = await getJSON<PipelineWhole>(kept(pipeline));
    if (!all) return toast(`${name} was deleted.`);
    const p = all.pipeline;
    const places = located(all.workspace, all.checkouts);
    const loc = placeFor(p, places, { machine, folder });
    if (!loc) return toast(`${all.workspace.name} has no folder on any machine.`);
    // The workspace the run was started from can be gone.
    const had = await getJSON<{ run: PipelineRun }>(request({ workspace: all.workspace.id, source: { machine, folder } }, "run", { id: run }));
    if (!had) return toast(`Couldn't read the run: ${cantRun(loc) || `${machine} didn't answer.`}`);
    setInput(had.run.input || "");
    setAt({ places, loc, ready: (l) => readyRow(p, l), which: { pipeline: p.id, use: p.live } });
  }
  return (
    <>
      <button
        type="button" className="btn btn--line btn--sm" disabled={busy}
        onClick={() => {
          setBusy(true);
          open().catch((e) => toast(e.message)).finally(() => setBusy(false));
        }}
      >
        <Icon name="repeat" />
        Run again
      </button>
      {at && <RunDialog {...at} input={input} setInput={setInput} onClose={() => setAt(null)} />}
    </>
  );
}
