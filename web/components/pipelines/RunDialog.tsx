// Starting a run: what to type, which steps never ask, and where it runs. From the list, from the editor, which saves
// what's changed first, and again from a run that's over.
import { useEffect, useState } from "react";
import { draftOf, type Draft } from "../../../plugin/shared/pipeline-draft.ts";
import type { PipelineCard, PipelineCheckout, PipelineRun } from "../../../plugin/shared/pipelines.ts";
import { machineOf } from "../../lib/agents.ts";
import { getJSON } from "../../lib/api.ts";
import { go, threadHref } from "../../lib/route.ts";
import { getApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import { Dialog } from "../Dialog.tsx";
import { Icon } from "../Icon.tsx";
import { endpoint, href, located, request, runId, useCommand, type Defined, type Location } from "./data.ts";
import type { Run } from "./RunRow.tsx";
import { doerOf, lacks } from "./who.tsx";

// What a run starts with. `asks`: what to type. `full`: the steps with Full access. `missing`: why nobody would do one of
// them. `who`: who does each, by the step, or by its worker on a machine whose agentbook-cli is from before that.
export type Ready = {
  name: string; path: string; revision: string; asks: string; full: string[]; missing: string;
  who: { agent: string; picks?: Record<string, string>; agents?: Record<string, string> };
};

// Of one on the list, as its machine says.
export function readyCard({ source }: Location, { name, path, revision, asks = "", steps, start, missing = "" }: PipelineCard): Ready {
  const picks = Object.fromEntries(steps.map((s) => [s.stage, s.agent]));
  return { name, path, revision, asks, full: steps.filter((s) => s.mode === "full").map((s) => s.name), missing: missing.replace("this machine", source.machine), who: { agent: picks[start], picks } };
}
// Of one that's read, or being changed. `given`: who has each step, as its machine says.
export function readyDraft(loc: Location, d: Draft, { path, revision }: { path: string; revision: string }, given: Record<string, string> = {}): Ready {
  const has = new Map(d.steps.map((s) => [s, doerOf(loc, s, given)?.id || ""]));
  const lost = d.steps.find((s) => !has.get(s));
  const by = (key: "id" | "worker") => Object.fromEntries(d.steps.map((s) => [s[key], has.get(s)]));
  const first = d.steps.find((s) => s.id === d.start);
  const agents = by("worker");
  return {
    path, revision, name: d.name.trim(), asks: first.inputs.trim(), full: d.steps.filter((s) => s.mode === "full").map((s) => s.name.trim()), missing: lost ? lacks(loc, lost) : "",
    who: { agent: has.get(first), ...(!loc.source.older ? { picks: by("id") } : Object.keys(agents).length > 1 ? { agents } : {}) },
  };
}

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
type Starting = { loc: Location; ready: Ready; branch?: string };
// `input`: what's typed there. `before`: saves what's changed, and gives back what to start then, or nothing where that
// couldn't be.
function RunDialog({ loc, ready, branch, input, setInput, before, onClose }: Starting & { input: string; setInput: (input: string) => void; before?: () => Promise<Ready | null>; onClose: () => void }) {
  // Open once it's there, so that its box has the focus. `id` is the run's, so one press too many starts nothing more.
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(true), []);
  const [id] = useState(runId);
  const [saving, setSaving] = useState(false);
  const { send, busy: sending, error } = useCommand(loc);
  const busy = saving || sending;
  const close = () => !busy && onClose();
  async function start() {
    let at: Ready | null = ready;
    if (before) {
      setSaving(true);
      at = await before();
      setSaving(false);
      if (!at) return onClose();
    }
    // A new pipeline's page takes this one's place once it's saved, so why it didn't start is said over either.
    const sent = await send({ action: "run", id, version: 0, input, path: at.path, revision: at.revision, ...at.who }, before && toast);
    // A machine with an agentbook-cli from before a run had a thread has its page.
    if (sent) go(sent.thread ? threadHref(sent.thread) : href(loc, { run: id }));
    else if (before) onClose();
  }
  return (
    <Dialog label={`Run ${ready.name}`} className="pipe-dialog" open={open} onClose={close}>
      <form
        className="pipe-form pw-start-form"
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
      >
        <div className="pipe-tools">
          <h2>{ready.name}</h2>
          <button type="button" className="icon-btn" aria-label="Close" title="Close" disabled={busy} onClick={close}>
            <Icon name="x" />
          </button>
        </div>
        <textarea
          // React's own autoFocus comes before the dialog is open.
          ref={(el) => el?.setAttribute("autofocus", "")}
          rows={4} maxLength={INPUT} aria-label="Input" placeholder={ready.asks || "What to work on"} value={input} onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.currentTarget.form.requestSubmit()}
        />
        <FullAccess steps={ready.full} />
        {(ready.missing || error) && <div role="alert" className="pipe-error">{ready.missing || error}</div>}
        <div className="pw-foot">
          <span className="launch-opts chips">
            <span className="opt opt--static">
              <Icon name="folder" />
              <span className="opt-v opt-v--strong">{loc.label}</span>
              {branch && <span className="opt-v">{branch}</span>}
            </span>
          </span>
          <button type="submit" className="btn btn--dark" disabled={busy || !!ready.missing}>
            <Icon name="play" />
            {busy ? "Starting…" : before ? "Save and start" : "Start"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function RunButton({ before, ...at }: Starting & { before?: () => Promise<Ready | null> }) {
  const [open, setOpen] = useState(false);
  // What's typed is still there after the dialog was closed.
  const [input, setInput] = useState("");
  return (
    <>
      <button type="button" className="btn btn--dark" onClick={() => setOpen(true)}>
        <Icon name="play" />
        Run
      </button>
      {open && <RunDialog {...at} before={before} input={input} setInput={setInput} onClose={() => setOpen(false)} />}
    </>
  );
}

// Of a run that's over: its pipeline as that is now, with what the run was given.
export function RunAgain({ s }: { s: Run }) {
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState<Starting | null>(null);
  const [input, setInput] = useState("");
  async function open() {
    const { run, workspace, folder, path, name } = s.pipeline;
    const machine = machineOf(s);
    const loc = located(getApp().data.workspaces.find((w) => w.id === workspace), (await getJSON<{ checkouts: PipelineCheckout[] }>(endpoint(workspace)))?.checkouts)
      .find(({ source }) => source.machine === machine && source.folder === folder);
    if (!loc) return toast(`${name}'s folder isn't in a workspace on ${machine} any more.`);
    const [had, now] = await Promise.all([getJSON<{ run: PipelineRun }>(request(loc, "run", { id: run })), getJSON<Defined>(request(loc, "definition", { path }))]);
    if (!now || !had) return toast(`Couldn't read ${name}: ${loc.source.online ? `${machine} didn't answer` : `${machine} is offline`}.`);
    const p = now.definition;
    // Its page says what's wrong with it.
    if (!p?.graph || p.problems.length || p.needs.length) return go(href(loc, { path }));
    setInput(had.run.input || "");
    setAt({ loc, branch: now.branch, ready: readyDraft(loc, draftOf(p, now.picks), p, now.agents) });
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
