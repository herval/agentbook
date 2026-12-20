// A thread's background tasks: what its agent runs beside its turn that isn't a thread to write to (a subagent, a command
// or a monitor it left running, a process it set running on its own). While one runs it's a row at the end of the
// conversation, over the box, wherever that shows (BgTasks): that it works, what it's on, for how long, and Stop. A row
// with something to show opens in place: a subagent's own words with the tool steps between them folded, what a command
// printed, what runs in a process. None has a tab or a box. A subagent that ended is a line where that happened
// (SubLines in SubTabs.tsx), which opens the same way; the rest just go.
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { create } from "zustand";
import { NARROW, setChrome } from "../../lib/chrome.ts";
import { clock, hueVars } from "../../lib/format.ts";
import { SUB_KINDS, backgroundOf, saidRuns } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import type { Step, StepsRead, Thread } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { GoingOut, StepLi, readGoing, useWorkerSteps, workerGoing } from "./Live.tsx";
import { KIND_ICON, SubMeta, SubStop, useSubs } from "./Subs.tsx";

// Those you opened, by their thread and address: one you're reading as it ends stays open on its line.
const useBg = create<{ open: Record<string, boolean> }>(() => ({ open: {} }));
const keyOf = (thread: string, x: Sub) => `${thread}|${x.id}`;
const setOpen = (key: string, on: boolean) => useBg.setState((s) => ({ open: { ...s.open, [key]: on } }));
export function useBgOpen(thread: string, x: Sub): [boolean, () => void] {
  const key = keyOf(thread, x);
  const open = useBg((s) => !!s.open[key]);
  return [open, () => setOpen(key, !open)];
}

// From the chat, which has a subagent but none of its steps: its row in the Workbench, open.
export const openBg = (thread: string, x: Sub) => {
  if (x.can.open) setOpen(keyOf(thread, x), true);
};

// From a row in the side column: its line in the conversation, opened, in view. False when that isn't on screen, for the
// row to open its page instead.
export function openInConvo(thread: string, x: Sub): boolean {
  const id = CSS.escape(x.id);
  const el = document.querySelector<HTMLElement>(`[data-sub-line="${id}"], [data-bg-task="${id}"]`);
  if (!el) return false;
  setOpen(keyOf(thread, x), true);
  if (matchMedia(NARROW).matches) setChrome({ drawer: null });
  requestAnimationFrame(() => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  return true;
}

// More than MOST at once, the oldest few and how many more.
const MOST = 5;
const FEW = 4;
export function useFew(on: Sub[]): { shown: Sub[]; more: number; showAll: () => void } {
  const [all, setAll] = useState(false);
  const shown = all || on.length <= MOST ? on : on.slice(0, FEW);
  return { shown, more: on.length - shown.length, showAll: () => setAll(true) };
}
export function BgTasks({ s }: { s: Thread }) {
  const on = backgroundOf(useSubs(s));
  const { shown, more, showAll } = useFew(on);
  if (!on.length) return null;
  return (
    <ul className="bgt" aria-label="Background tasks" data-bg={s.id} style={hueVars(s.agent)}>
      {shown.map((x) => (
        <BgTask key={x.id} s={s} x={x} />
      ))}
      {more > 0 && (
        <li>
          <button className="bgt-more" type="button" data-bg-more onClick={showAll}>
            {more} more
          </button>
        </li>
      )}
    </ul>
  );
}

function BgTask({ s, x }: { s: Thread; x: Sub }) {
  const [open, toggle] = useBgOpen(s.id, x);
  const opens = !!x.can.open;
  const head = (
    <>
      <i className="pulse" />
      <Icon name={KIND_ICON[x.kind]} />
      <b>{x.title}</b>
      {x.now && x.now !== x.title && !open && <small title={x.now}>{x.now}</small>}
      {opens && <Icon name="down" className="chev" />}
      <SubMeta x={x} />
    </>
  );
  const title = `${SUB_KINDS[x.kind]}: ${x.title}`;
  return (
    <li className={`bgt-i${open && opens ? " is-open" : ""}`} data-bg-task={x.id}>
      <div className="bgt-h">
        {opens ? (
          <button className="bgt-t" type="button" aria-expanded={open} data-bg-toggle={x.id} title={title} onClick={toggle}>
            {head}
          </button>
        ) : (
          <div className="bgt-t" title={title}>
            {head}
          </div>
        )}
        <SubStop parent={s} x={x} />
      </div>
      {open && opens && (
        <div className="bgt-b">
          <BgBody s={s} x={x} />
        </div>
      )}
    </li>
  );
}

// What's in one that's open.
export function BgBody({ s, x }: { s: Thread; x: Sub }) {
  let body: ReactNode = null;
  if (x.worker) body = x.worker.n == null ? null : <SubSaid t={s} x={x} />;
  else if (x.going) body = <SubOutput t={s} x={x} />;
  else if (x.left)
    body = (
      <div className="wk-out">
        <div className="wk-out-box">
          <pre>{x.left.now}</pre>
        </div>
      </div>
    );
  return (
    <>
      {body}
      {x.result && <p className={`bgt-res${x.state === "failed" ? " err" : ""}`}>{x.result}</p>}
    </>
  );
}

/* ---------- a subagent: its words, with the steps between them folded ---------- */

function SubSaid({ t, x }: { t: Thread; x: Sub }) {
  const w = x.worker;
  return <SaidSteps x={x} got={useWorkerSteps(t, w, true)} going={workerGoing(w)} thread={t.id} />;
}

const RUNS_SHOWN = 6;
// `thread`: whose steps they are, for the files and pages they name.
function SaidSteps({ x, got, going, thread }: { x: Sub; got: StepsRead | null | undefined; going: boolean; thread?: string }) {
  const [all, setAll] = useState(false);
  const [unfolded, setUnfolded] = useState<Set<number>>(() => new Set());
  if (!got?.steps) return <p className="wk-note muted">{got?.error || "Reading the steps…"}</p>;
  if (!got.steps.length) return <p className="wk-note muted">{got.gone ? "The history is gone: OpenClaw doesn't keep it anymore." : "No steps yet."}</p>;
  const list = saidRuns(got.steps, going);
  const from = all ? 0 : Math.max(0, list.length - RUNS_SHOWN);
  const before = (got.n || 0) - got.steps.filter((st) => st.kind === "tool").length; // its machine keeps its latest only
  const unfold = (i: number) => setUnfolded((u) => new Set(u).add(i));
  return (
    <ol className="steps wk-steps subx-steps">
      {from > 0 ? (
        <li className="more">
          <button type="button" data-sub-earlier={x.id} onClick={() => setAll(true)}>
            Show earlier steps
          </button>
        </li>
      ) : before > 0 ? (
        <li className="more">{before === 1 ? "1 earlier step" : `${before} earlier steps`} not kept</li>
      ) : null}
      {list.slice(from).map((r, j) => {
        const i = from + j;
        if ("said" in r) return <Said key={r.said.id || `s${i}`} st={r.said} />;
        const last = i === list.length - 1;
        // A run of one shows as it is; so does one with an error in it, and one you opened.
        if (r.tools.length === 1 || unfolded.has(i) || r.tools.some((st) => st.error)) return r.tools.map((st, k) => <StepLi key={st.id || `${i}.${k}`} st={st} going={going && last && k === r.tools.length - 1} thread={thread} />);
        return (
          <li key={`f${i}`} className="more subx-fold">
            <button type="button" data-sub-fold={i} onClick={() => unfold(i)} title={r.tools.map((st) => st.title).join("\n")}>
              <Icon name="down" />
              {r.tools.length} steps
            </button>
          </li>
        );
      })}
    </ol>
  );
}
function Said({ st }: { st: Step }) {
  return (
    <li className="said">
      <span>{st.text}</span>
      <time>{clock(st.at)}</time>
    </li>
  );
}

// The end of what a command or a monitor printed, read when it opens; Refresh reads it again.
export function SubOutput({ t, x }: { t: Thread; x: Sub }) {
  const g = x.going;
  useEffect(() => {
    if (g.out) readGoing(t.id, g.id);
  }, [t.id, g.id, g.out]);
  if (!g.out) return <p className="muted sub-note">The machine can't read the output.</p>;
  return <GoingOut s={t} g={g} />;
}
