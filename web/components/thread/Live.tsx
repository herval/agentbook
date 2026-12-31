// What a thread is doing right now, at the end of its conversation by the reply box (its live line, Stop, its latest
// steps over it once opened), and what a subthread's page reads from its machine: a subagent's steps, the end of what
// a command printed (Subs.tsx has the rows).
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { goalSleeps } from "../../../plugin/shared/goals.ts";
import { drivenBy, waits } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { NARROW, setChrome } from "../../lib/chrome.ts";
import { clock, plural } from "../../lib/format.ts";
import { getApp, useApp } from "../../lib/store.ts";
import { reloadThread } from "../../lib/thread.ts";
import { toast } from "../../lib/toast.ts";
import type { LiveLine as Live, Printed, Step, Steps, StepsRead, Thread, Worker } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { Since } from "../Time.tsx";
import { RunLive } from "../pipelines/RunConvo.tsx";
import { isRun } from "../pipelines/RunRow.tsx";
import { setThreadUi } from "./page-ui.ts";
import { unfoldSec } from "./Sec.tsx";
import { StepThumb, StepWords } from "./StepName.tsx";
import type { Going, ThreadX } from "./types.ts";

// What's open here (a worker's steps `w:`, all of them `wa:`, the live line's `l:`, a command's output `g:`), what was
// read for them, and the threads whose Stop didn't stop them: until they've stopped, their button is Force stop,
// which ends the process.
interface LiveUi {
  open: Set<string>;
  gout: Record<string, Printed>;
  wsteps: Record<string, StepsRead>;
  lsteps: Record<string, StepsRead>;
  unstopped: Set<string>;
}
export const useLiveUi = create<LiveUi>(() => ({ open: new Set(), gout: {}, wsteps: {}, lsteps: {}, unstopped: new Set() }));
const L = useLiveUi.getState;
export const toggleOpen = (k: string) =>
  useLiveUi.setState((s) => {
    const open = new Set(s.open);
    if (open.has(k)) open.delete(k);
    else open.add(k);
    return { open };
  });
const useIsOpen = (k: string) => useLiveUi((s) => s.open.has(k));
const putIn = <K extends "gout" | "wsteps" | "lsteps">(k: K, key: string, v: LiveUi[K][string]) => useLiveUi.setState((s) => ({ [k]: { ...s[k], [key]: v } }) as Partial<LiveUi>);

// What a thread is doing now, as the page has it: a card's on the list on screen, the open thread's, or that of the
// thread behind the post whose page is open.
export const nowOf = (id: string, s = getApp()): Live | null => (s.feed?.records[`thread:${id}`] ? s.feed.live[id] || null : s.open?.detail?.id === id ? s.open.detail.live || null : s.behind?.id === id ? s.behind.live || null : null);
const useNowOf = (id: string) => useApp((s) => nowOf(id, s));
// The same for the open thread, by its steps: those come as they happen, what its machine says of it once a second. The
// step it's on, as its machine picks it (liveOf): a tool still running, or the last of its turn.
export function stepNow(live: Live | null, got: Pick<Steps, "steps" | "turn"> | null): Live | null {
  if (!live || !got?.steps?.length) return live;
  const turn = got.steps.filter((x) => x.turn === got.turn && !x.aside);
  const step = turn.findLast((x) => x.kind === "tool" && !x.done) || turn.at(-1);
  if (!step || (live.step ? (step.at || "") < (live.step.at || "") : live.turn_start && live.turn_start > (step.at || ""))) return live;
  return { ...live, step, steps: Math.max(live.steps || 0, got.steps.filter((x) => x.kind === "tool").length) };
}

// Who can stop it from here, and how: a background session stops through Claude Code, a driver's through its driver.
// While the live line shows, Stop sits on it, next to the step it stops.
// A pipeline's run stops while it waits for you too.
export const stoppable = (s: Thread) => s.mine !== false && !s.asleep && (s.pipeline ? s.pipeline.status === "running" || s.pipeline.status === "waiting" : s.rt?.kind === "background" ? s.busy || ["working", "waiting"].includes(s.state) : !!drivenBy(s) && s.busy);
// One whose goal sleeps until there's news works on nothing now: its goal's bar says what it waits for (GoalBar.tsx).
export const showsLive = (s: Thread) => s.effective === "working" && !s.offline && !(goalSleeps(s) && !s.waking && !goingNow(s));
export function StopButton({ s, className = "btn btn--line btn--sm" }: { s: Thread; className?: string }) {
  const force = useLiveUi((u) => u.unstopped.has(s.id));
  return (
    <button
      className={className || undefined}
      type="button"
      data-stop={s.id}
      onClick={async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        const r = await post<{ force?: boolean }>(`/api/sessions/${encodeURIComponent(s.id)}/stop`, force ? { force: true } : {});
        const un = new Set(L().unstopped);
        if (r.ok) {
          un.delete(s.id);
          useLiveUi.setState({ unstopped: un });
          const on = s.left?.length ? " What the turn left running goes on: stop that below." : "";
          // A run says so itself.
          if (r.data.queued) toast(waits(r.data, "the turn stops"));
          else if (!s.pipeline) toast(force ? `Stopped. Write to the thread to go on.${on}` : `Stopped.${on}`);
        } else {
          b.disabled = false;
          if (r.data?.force) useLiveUi.setState({ unstopped: un.add(s.id) });
          // Nothing changed, so nothing tells the page: it reads the thread again, without the Stop it saw on its way.
          if (getApp().open?.id === s.id) reloadThread();
        }
      }}
    >
      <Icon name="stop" />
      {force ? "Force stop" : "Stop"}
    </button>
  );
}

// Its turn is over, but something it started runs on (a subagent, a shell watching a CI run, a monitor): it hears back
// when that finishes.
export const goingNow = (s: Thread) => (!s.busy && (s as ThreadX).going?.length ? (s as ThreadX).going : null);
export const workerGoing = (w: Worker) => w.state === "running" || w.state === "queued";
// What one of them printed, its end, as its machine read it when you opened it; Refresh reads it again.
export function readGoing(post: string, id: string) {
  const key = `${post}|${id}`;
  if (L().gout[key]?.loading) return;
  putIn("gout", key, { ...L().gout[key], loading: true });
  fetch(`/api/sessions/${encodeURIComponent(post)}/going/${encodeURIComponent(id)}/output`)
    .then(async (res) => {
      const body = await res.json().catch(() => ({}));
      putIn("gout", key, res.ok ? { text: body.text || "", cut: !!body.cut, at: body.at, stopping: L().gout[key]?.stopping } : { ...L().gout[key], loading: false, error: body.error || "Couldn't read the output." });
    })
    .catch(() => putIn("gout", key, { ...L().gout[key], loading: false, error: "Couldn't read the output." }));
}
export function GoingOut({ s, g }: { s: Thread; g: Going }) {
  const got = useLiveUi((u) => u.gout[`${s.id}|${g.id}`]);
  if (!got || (got.loading && got.text == null && !got.error)) return <p className="wk-note muted">Reading the output…</p>;
  if (got.error && got.text == null) return <p className="wk-note muted">{got.error}</p>;
  return (
    <div className="wk-out">
      {got.text && (
        <div className="wk-out-box">
          <pre>{got.text}</pre>
        </div>
      )}
      <p className="wk-out-note muted">
        <span>
          {got.text ? `${got.cut ? "End of the output" : "Output"}, last at ${clock(got.at)}` : "No output yet."}
          {got.error ? ` · ${got.error}` : ""}
        </span>
        <button className="wk-again" type="button" data-going-read={g.id} disabled={got.loading} onClick={() => readGoing(s.id, g.id)}>
          {got.loading ? "Reading…" : "Refresh"}
        </button>
      </p>
    </div>
  );
}
// Steps in a short list, as the conversation shows them (a worker's, or the latest of its agent's over its live line):
// what it said, and each tool, the one still going with how long so far: the file or page it names by name, the
// picture it saw small at its end (StepName.tsx), when `thread` (whose they are) and `all` (its steps) are given.
export function StepLi({ st, going, thread, all }: { st: Step; going: boolean; thread?: string; all?: Step[] }) {
  if (st.kind === "say")
    return (
      <li className="say">
        <span>{st.text.split("\n")[0]}</span>
        <time>{clock(st.at)}</time>
      </li>
    );
  const run = going && !st.done && !st.error;
  const thumb = all && thread && st.images ? <StepThumb thread={thread} st={st} all={all} /> : null;
  return (
    <li className={[st.error ? "err" : run ? "run" : "", thumb ? "has-thumb" : ""].filter(Boolean).join(" ")}>
      <span>
        <StepWords thread={thread} st={st} all={all} />
        {st.error && <small>{st.error}</small>}
      </span>
      {thumb}
      {run ? <Since since={st.at} /> : <time>{clock(st.at)}</time>}
    </li>
  );
}

// A thread's steps, read from its machine while `on`, and again when `v` (what it's doing now) changes.
export function useStepsOf(id: string, v: string, on: boolean): StepsRead | null {
  const got = useLiveUi((u) => u.lsteps[id]);
  useEffect(() => {
    if (!on || L().lsteps[id]?.v === v) return;
    putIn("lsteps", id, { ...L().lsteps[id], v });
    fetch(`/api/sessions/${encodeURIComponent(id)}/steps`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        const was = L().lsteps[id];
        putIn("lsteps", id, res.ok ? { ...body, v } : { ...was, error: was?.steps ? null : body.error || "Couldn't read its steps." });
      })
      .catch(() => {
        const was = L().lsteps[id];
        putIn("lsteps", id, { ...was, error: was?.steps ? null : "Couldn't read its steps." });
      });
  }, [on, v, id]);
  return got || null;
}
export const liveV = (live: Live | null | undefined) => `${live?.steps}|${live?.step?.at || ""}|${!!live?.step?.done}`;
// A card's live line opened to its steps: read from its machine then, and again as it starts another or ends one.
function useCardSteps(s: Thread, on: boolean): StepsRead | null {
  return useStepsOf(s.id, liveV(useNowOf(s.id)), on);
}
// Its latest steps, over its live line once you open it: what you'd see scrolling by in its terminal. On its page
// and in a threads bar, the ones those keep as they come; on a card, read when you open it.
const LIVE_SHOWN = 8;
function LiveSteps({ s }: { s: Thread }) {
  const open = useIsOpen(`l:${s.id}`);
  const page = useApp((st) => st.open?.id === s.id);
  const kept = useApp((st) => (st.open?.id === s.id ? st.open.steps : null));
  const read = useCardSteps(s, open && !page);
  if (!open) return null;
  const got: StepsRead | null = page ? (kept as StepsRead) : read;
  const all = got?.steps || [];
  if (!all.length)
    return (
      <div className="cmt cmt-agent cmt-trail">
        <Avatar agent={s.agent} size="av--sm" />
        <div className="cmt-wide">
          <p className="wk-note muted">{got?.error ? got.error : got?.steps ? "No steps yet." : "Reading its steps…"}</p>
        </div>
      </div>
    );
  const shown = all.slice(-LIVE_SHOWN);
  const n = plural(all.filter((x) => x.kind === "tool").length, "step");
  const more =
    all.length <= shown.length ? null : page ? (
      <button
        type="button"
        data-steps-top
        onClick={() => {
          unfoldSec("steps");
          setThreadUi({ stepsAll: true });
          // Steps is a card in the side column (a drawer on a phone, opened for it): that column scrolls to it, the
          // page stays where you are.
          if (matchMedia(NARROW).matches) setChrome({ drawer: "right" });
          requestAnimationFrame(() => {
            const el = document.querySelector('[data-sec="steps"]');
            const side = el?.closest(".sess-side");
            if (el && side) side.scrollBy({ top: el.getBoundingClientRect().top - side.getBoundingClientRect().top - 6, behavior: "smooth" });
          });
        }}
      >
        All {n}, beside it
      </button>
    ) : (
      <a href={`#/threads/${encodeURIComponent(s.id)}`}>All {n}, on its page</a>
    );
  return (
    <div className="cmt cmt-agent cmt-trail">
      <Avatar agent={s.agent} size="av--sm" />
      <div className="cmt-wide">
        <ol className="steps">
          {more && <li className="more">{more}</li>}
          {shown.map((st, i) => (
            <StepLi key={st.id || i} st={st} going={i === shown.length - 1} thread={s.id} all={all} />
          ))}
        </ol>
      </div>
    </div>
  );
}

// `said`: what it says as it works is in its conversation, over this.
export function LiveLine({ s, said = false }: { s: Thread; said?: boolean }) {
  const now = useNowOf(s.id);
  const got = useApp((st) => (st.open?.id === s.id ? st.open.steps : null));
  const live = useMemo(() => stepNow(now, got), [now, got]);
  const open = useIsOpen(`l:${s.id}`);
  if (!showsLive(s)) return null;
  if (isRun(s)) return <RunLive s={s} />;
  const stop = stoppable(s) ? (
    <span className="live-acts">
      <StopButton s={s} />
    </span>
  ) : null;
  // Its turn is over and only what it started goes on: its background tasks' rows say so (BgTasks.tsx).
  if (goingNow(s)) return null;
  let line;
  if (!live?.step) {
    line = (
      <div className="live">
        <i className="pulse" />
        <b>Working</b>
        {stop}
      </div>
    );
  } else {
    const st = live.step;
    const text = st.kind === "say" ? said ? "Working" : st.text.trim().split("\n")[0].slice(0, 300) : <StepWords thread={s.id} st={st} plain />;
    // A click opens it to its latest steps, over it, as they come.
    line = (
      <div className="live">
        <button className="live-open" type="button" data-live-steps={s.id} aria-expanded={open} title={open ? "Hide its latest steps" : "See its latest steps"} onClick={() => toggleOpen(`l:${s.id}`)}>
          <i className="pulse" />
          <b>{text}</b>
          {!!live.steps && <span className="muted live-n">step {live.steps}</span>}
          <Icon name="down" />
        </button>
        {st.kind === "tool" && <StepThumb thread={s.id} st={st} all={[st]} />}
        {!st.done && <Since since={st.at} />}
        {stop}
      </div>
    );
  }
  return (
    <>
      <LiveSteps s={s} />
      <div className="cmt cmt-now">
        <Avatar agent={s.agent} size="av--sm" />
        {line}
      </div>
    </>
  );
}

/* ---------- a subagent's steps ---------- */
// A subagent its agent handed work to (plugin/cli/workers.ts) isn't a thread of its own: its page (SubPage) reads its
// steps from its machine (useWorkerSteps).

// The steps of a worker you opened, read from its machine: when you open it, and again as it starts another tool or
// ends (what its row says changes with each).
export function useWorkerSteps(s: Thread, w: Worker, on: boolean) {
  const key = `${s.id}|${w.id}`;
  const v = `${w.n}|${w.state}|${w.step?.at || ""}`;
  useEffect(() => {
    if (!on || w.n == null || L().wsteps[key]?.v === v) return;
    putIn("wsteps", key, { ...L().wsteps[key], v });
    fetch(`/api/sessions/${encodeURIComponent(s.id)}/workers/${encodeURIComponent(w.id)}/steps`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        const was = L().wsteps[key];
        putIn("wsteps", key, res.ok ? { ...body, v } : { ...was, error: was?.steps ? null : body.error || "Couldn't read its steps." });
      })
      .catch(() => {
        const was = L().wsteps[key];
        putIn("wsteps", key, { ...was, error: was?.steps ? null : "Couldn't read its steps." });
      });
  }, [on, key, v]);
  return useLiveUi((u) => u.wsteps[key]);
}
const WORKER_SHOWN = 10;
export function WorkerSteps({ s, w, got }: { s: Thread; w: Worker; got: StepsRead | undefined }) {
  const all_ = useIsOpen(`wa:${w.id}`);
  if (!got?.steps) return <p className="wk-note muted">{got?.error ? got.error : "Reading its steps…"}</p>;
  const all = got.steps;
  if (!all.length) return <p className="wk-note muted">{got.gone ? "OpenClaw no longer has the history." : "No steps yet."}</p>;
  const shown = all_ ? all : all.slice(-WORKER_SHOWN);
  const before = (got.n || 0) - all.filter((x) => x.kind === "tool").length; // its machine keeps its latest only
  const going = workerGoing(w);
  return (
    <ol className="steps wk-steps">
      {all.length > shown.length ? (
        <li className="more">
          <button type="button" data-worker-all={w.id} onClick={() => toggleOpen(`wa:${w.id}`)}>
            Show {all.length - shown.length} earlier
          </button>
        </li>
      ) : before > 0 && shown.length === all.length ? (
        <li className="more">{plural(before, "earlier step")} not kept</li>
      ) : null}
      {shown.map((st, i) => (
        <StepLi key={st.id || i} st={st} going={going && i === shown.length - 1} thread={s.id} />
      ))}
    </ol>
  );
}
