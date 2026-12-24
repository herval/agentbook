// On a task's page, what it ships, in its Links (Links.tsx): how much of it landed, a row for each pull request and
// branch with what's in its way and its next step, in its landing order when it has one (with Land in order); its
// Changes (what each of them changes); and what happened to them, for its History (setStory).
import { useEffect, useState, type DragEvent, type ReactNode } from "react";
import { create } from "zustand";
import { onGitHub, ordinal, threadName, workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { ago, plural, webUrl } from "../../lib/format.ts";
import { go } from "../../lib/route.ts";
import { toast } from "../../lib/toast.ts";
import type { ChangedFile, TaskRow } from "../../lib/types.ts";
import { Icon, type IconName } from "../Icon.tsx";
import { DONE, landWord, partRef, partStatus, partTitle, partUrl, setGoFile, setParts, setQueue, wipItemOf, type ShipPart, type TaskShip } from "../worktrees/ship.ts";
import { ChgSize, WipWho, WipWord } from "../worktrees/WipRow.tsx";
import { ghName, gitKey, PR_ASK, prAt, prKey, prLaunch, WIP_ASK, wipHref, wipLaunch, wipWhy, wipWs, type Wip, type WipSt } from "../worktrees/wips.ts";
import { SetBar } from "./Ship.tsx";
import { me } from "./tasks.ts";
import { canEdit, isOwner } from "../../lib/may.ts";

// Changing a task's landing order: which task, and its parts' ids in the order you're putting them in (S.setOrder).
const useSetOrder = create<{ id: string | null; keys: string[] }>(() => ({ id: null, keys: [] }));
const setOrderMove = (id: string, before: string | null) => {
  const keys = useSetOrder.getState().keys.filter((k) => k !== id);
  const at = before == null ? keys.length : keys.indexOf(before);
  keys.splice(at < 0 ? keys.length : at, 0, id);
  useSetOrder.setState({ keys });
};

// What a task ships, as rows of its Links: once it has two or more, how much of it landed and what's done with its
// landing order; then a row each, the ones in the landing order first, numbered, each saying what it waits for.
// `onOut`: taking one out, for an Editor.
export function ShipRows({ t, x, onOut }: { t: TaskRow; x: TaskShip; onOut: (p: ShipPart) => void }) {
  const ordering = useSetOrder((s) => s.id === x.id);
  const c = x.ss.counts;
  const parts = setParts(x);
  const queue = setQueue(x);
  const rest = parts.filter((p) => !queue.includes(p));
  const next = queue.findIndex((p) => !DONE.has(partStatus(p).k));
  const waits = (p: ShipPart, i: number) => (i === next ? setNextNote(x, p) : next >= 0 && i > next && !DONE.has(partStatus(p).k) ? `waits for ${partRef(queue.slice(0, i).findLast((q) => !DONE.has(partStatus(q).k)))}` : "");
  // What it ships and its order are its Editors' to change, and landing it an Owner's: a Viewer only sees them.
  const edits = canEdit(t);
  return (
    <>
      {c.total >= 2 || c.closed || ordering ? (
        <li className="lk-ship">
          <SetBar x={x} titles />
          <b>
            {c.landed} of {c.total} {landWord(x)}
          </b>
          {edits ? <SetOrderActs x={x} queue={queue} next={next} lands={isOwner(t)} /> : null}
        </li>
      ) : null}
      {ordering ? (
        <li>
          <ul className="wp-parts">
            <SetOrderRows x={x} />
          </ul>
        </li>
      ) : (
        <>
          <SetLandingLine x={x} />
          {[...queue, ...rest].map((p, i) => (
            <PartRow key={p.id} x={x} p={p} n={i < queue.length ? i + 1 : 0} wait={i < queue.length ? waits(p, i) : ""} onOut={edits && p.item ? () => onOut(p) : null} />
          ))}
        </>
      )}
    </>
  );
}

// One thing in it, as a thread's row is: what it is (in its landing order, its place, `n`), its title, its #number or
// branch, what it waits for (`wait`) and the reason for its word; then who's on it, when that's a thread that isn't in
// the task's Links itself, its next step, its word and when.
// × takes it out (one that came with a thread goes when the thread does).
function PartRow({ x, p, n, wait, onOut }: { x: TaskShip; p: ShipPart; n: number; wait: string; onOut: (() => void) | null }) {
  const st = partStatus(p);
  const done = DONE.has(st.k);
  const isPr = p.w?.kind === "pr" || p.item?.kind === "pr";
  // A pull request's #number goes straight to GitHub, as on a thread's cards; the rest of the row to its page (its
  // title's link, stretched over the row).
  const gh = isPr ? webUrl(partUrl(p)) : null;
  const on = new Set((x.task?.posts || []).map((e) => e.post));
  const title = <b>{partTitle(p)}</b>;
  return (
    <li className="tk-thread">
      <div className={`act-row act-row--on lk-part${done ? " act-row--read" : ""}`}>
        {n ? (
          <span className="pg-ico lk-ico lk-n" title={`${ordinal(n)} to land`}>
            {n}
          </span>
        ) : (
          <span className="pg-ico lk-ico">
            <Icon name={isPr ? "pr" : "worktree"} />
          </span>
        )}
        <span>
          {/* One on a task shared with you (sharedWips) has its page; its #number goes to GitHub. */}
          {!p.w || (p.w.shared && !p.w.work) ? (
            title
          ) : (
            <a className="act-row-t" href={wipHref(p.w)} title={wipWhy(p.w)}>
              {title}
            </a>
          )}
          <small className="lk-sub">
            {gh ? (
              <a className="pr-gh" href={gh} target="_blank" rel="noopener" title="Open on GitHub">
                {partRef(p)}
                <Icon name="external" />
              </a>
            ) : (
              <span className={isPr ? "" : "wl-br"}>{partRef(p)}</span>
            )}
            {wait ? <span className="wp-wait">{wait}</span> : null}
            {p.via ? <span className="wp-via">with {threadName(p.via)}</span> : null}
            {st.why ? <span className={`wl-why${st.tone ? ` is-${st.tone}` : ""}`}>{st.why}</span> : null}
          </small>
        </span>
        {p.w && !p.via && p.w.posts.some((s) => !on.has(s.id)) ? <WipWho x={p.w} /> : null}
        {p.w && !done ? <SetStep x={x} w={p.w} st={st} /> : null}
        <WipWord st={st} />
        <time>{p.w?.at ? ago(p.w.at) : ""}</time>
      </div>
      {onOut ? <UnlinkX onClick={onOut} /> : null}
    </li>
  );
}
// × at the end of a row of a task's Links.
export const UnlinkX = ({ onClick }: { onClick: () => void }) => (
  <button className="icon-btn" type="button" title="Unlink" aria-label="Unlink" onClick={onClick}>
    <Icon name="x" />
  </button>
);

// What the next one to land says: that it's next, or, while they land in order, that its thread was asked to land
// it (or that none is on it).
function setNextNote(x: TaskShip, p: ShipPart) {
  if (!x.landing) return "next to land";
  const url = partUrl(p)?.toLowerCase();
  const asked = [...(x.events || [])].reverse().find((e) => e.kind === "asked" && e.at >= x.landing.at && (e.item === p.id || e.item === p.item?.id || (url && String(e.item).toLowerCase() === url))) as { waits?: string; post?: string } | undefined;
  if (asked?.waits) return asked.waits === me() ? "next: yours to ask" : `next: @${asked.waits}'s to ask`;
  return !asked ? "next to land" : asked.post ? "asked to land" : "next, on no thread";
}
// The buttons for the order: Landing order, to put them in one; with one, Land in order (or Stop, while they do) and
// Reorder; changing it, Save, Cancel and No order.
function SetOrderActs({ x, queue, next, lands }: { x: TaskShip; queue: ShipPart[]; next: number; lands: boolean }) {
  const ordering = useSetOrder((s) => s.id === x.id);
  const [busy, setBusy] = useState(false);
  // Changing it: what's in it that hasn't landed (and what the order had).
  const start = () => {
    const rest = setParts(x).filter((p) => !queue.includes(p) && !DONE.has(partStatus(p).k));
    useSetOrder.setState({ id: x.id, keys: [...queue, ...rest].map((p) => p.id) });
  };
  // Saving it, or taking it off.
  const save = async (off: boolean) => {
    const order = off
      ? []
      : useSetOrder
          .getState()
          .keys.map((id) => x.parts.find((p) => p.id === id))
          .filter(Boolean)
          .map((p) => (p.w ? wipItemOf(p.w) : p.item));
    setBusy(true);
    const r = await post(`/api/tasks/${encodeURIComponent(x.id)}/order`, { order });
    setBusy(false);
    if (!r.ok) return;
    useSetOrder.setState({ id: null, keys: [] });
    toast(order.length ? `Landing order: ${order.map((o) => o.ref).join(", then ")}.` : "Landing order removed.");
  };
  // Landing them in order, or stopping.
  const landing = async (on: boolean) => {
    setBusy(true);
    const r = await post(`/api/tasks/${encodeURIComponent(x.id)}/landing`, { on });
    setBusy(false);
    if (r.ok) toast(on ? `Landing in order, ${partRef(queue[next])} first.` : "Stopped landing in order.");
  };
  if (ordering)
    return (
      <span className="gate-btns">
        <button className="btn btn--dark btn--sm" type="button" disabled={busy} onClick={() => void save(false)}>
          Save
        </button>
        <button className="btn btn--line btn--sm" type="button" onClick={() => useSetOrder.setState({ id: null, keys: [] })}>
          Cancel
        </button>
        {x.order ? (
          <button className="wp-h-btn" type="button" disabled={busy} onClick={() => void save(true)}>
            No order
          </button>
        ) : null}
      </span>
    );
  const open = x.parts.filter((p) => !DONE.has(partStatus(p).k)).length;
  if (!queue.length)
    return open >= 2 ? (
      <button className="wp-h-btn" type="button" onClick={start}>
        <Icon name="steps" />
        Landing order
      </button>
    ) : null;
  return (
    <span className="gate-btns">
      <button className="wp-h-btn" type="button" onClick={start}>
        <Icon name="steps" />
        Reorder
      </button>
      {next < 0 || !lands ? null : x.landing ? (
        <button className="btn btn--line btn--sm" type="button" disabled={busy} onClick={() => void landing(false)}>
          <Icon name="stop" />
          Stop
        </button>
      ) : (
        <button className="btn btn--dark btn--sm" type="button" disabled={busy} title={`Asks the thread on ${partRef(queue[next])} to merge now, then each next thread in turn`} onClick={() => void landing(true)}>
          <Icon name="merge" />
          Land in order
        </button>
      )}
    </span>
  );
}
// While they land in order, what it did last: asked a thread, found none on the next one, couldn't ask.
function SetLandingLine({ x }: { x: TaskShip }) {
  if (!x.landing) return null;
  const e = [...(x.events || [])].reverse().find((y) => (y.kind === "asked" || y.kind === "landing") && y.at >= x.landing.at);
  const u = me();
  const text = e ? (u && e.text.startsWith(`${u} `) ? `You ${e.text.slice(u.length + 1)}` : e.text) : "Starting…";
  return (
    <li className="lk-landing">
      <Icon name="merge" />
      <b>Landing in order</b>
      <span>{text}</span>
      {e ? <time title={new Date(e.at).toLocaleString()}>{ago(e.at)}</time> : null}
    </li>
  );
}
// Changing the order: what's in it that hasn't landed (and what the order had), a row each with its place, a handle to
// drag it by, and ↑ ↓.
function SetOrderRows({ x }: { x: TaskShip }) {
  const all = useSetOrder((s) => s.keys);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; edge: string } | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  const keys = all.filter((id) => x.parts.some((p) => p.id === id));
  // Moving one a place up or down, with its button keeping the focus.
  const mv = (id: string, by: number) => {
    const k = [...useSetOrder.getState().keys];
    const i = k.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= k.length) return;
    [k[i], k[j]] = [k[j], k[i]];
    useSetOrder.setState({ keys: k });
  };
  const edge = (e: DragEvent<HTMLLIElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientY < r.top + r.height / 2 ? "top" : "bottom";
  };
  return (
    <>
      {keys.map((id, i) => {
        const p = x.parts.find((y) => y.id === id);
        const st = partStatus(p);
        return (
          <li
            key={id}
            className={`wp-ord-edit${drag === id ? " is-dragging" : ""}${over?.id === id ? ` is-over-${over.edge}` : ""}`}
            draggable={armed === id}
            onDragStart={(e) => {
              setDrag(id);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", partTitle(p));
            }}
            onDragOver={(e) => {
              if (!drag || drag === id) return setOver(null);
              e.preventDefault();
              setOver({ id, edge: edge(e) });
            }}
            onDrop={(e) => {
              setOver(null);
              if (!drag || drag === id) return;
              e.preventDefault();
              const k = useSetOrder.getState().keys.filter((y) => y !== drag);
              const at = k.indexOf(id) + (edge(e) === "top" ? 0 : 1);
              setOrderMove(drag, k[at] ?? null);
            }}
            onDragEnd={() => (setDrag(null), setOver(null), setArmed(null))}
          >
            <span className="wp-grip" title="Drag to move" onMouseDown={() => setArmed(id)}>
              <Icon name="grip" />
            </span>
            <span className="wp-ord">{i + 1}</span>
            <WipWord st={st} />
            <span className="wl-t">{partTitle(p)}</span>
            <span className={`wl-ref${partUrl(p) ? "" : " wl-br"}`}>{partRef(p)}</span>
            <span className="wp-mv">
              <button className="icon-btn" type="button" aria-label="Earlier" title="Earlier" disabled={!i} onClick={() => mv(id, -1)}>
                <Icon name="up" />
              </button>
              <button className="icon-btn" type="button" aria-label="Later" title="Later" disabled={i >= keys.length - 1} onClick={() => mv(id, 1)}>
                <Icon name="down" />
              </button>
            </span>
          </li>
        );
      })}
    </>
  );
}
// Its next step, the one its own page has: Fix the checks, Address the review, Rebase, Merge, Open a pull request.
// It asks the thread going on it, or starts one on the task.
function SetStep({ x, w, st }: { x: TaskShip; w: Wip; st: WipSt }) {
  const [busy, setBusy] = useState(false);
  if (w.shared || !w.posts.every((s) => s.mine !== false)) return null;
  const going = w.posts.find((s) => s.state !== "done" && s.mine !== false);
  let step: [string, IconName, string] | null = null;
  if (w.kind === "pr") {
    const p = w.pr;
    if (p.checks?.fail) step = ["checks", "check", "Fix the checks"];
    else if (p.review === "changes") step = ["review", "comment", "Address the review"];
    else if (p.mergeable === "conflicts" || p.merge_state === "behind") step = ["rebase", "down", `Rebase from ${p.base}`];
    else if (st.k === "ready") step = ["merge", "merge", "Merge"];
  } else if (st.k === "branch") {
    const ws = workspaces().find((y) => y.id === wipWs(w));
    if (w.ahead || w.dirty) step = onGitHub(ws) ? ["pr", "pr", "Open a pull request"] : ["land", "up", `Land on ${w.base}`];
  }
  if (!step) return null;
  const [k, ico, text] = step;
  const task = x.task;
  // It asks the thread going on it; else a thread started for it is on the task: the task's sent list keeps its
  // launch, as Send does.
  const ask = async () => {
    const prompt = w.kind === "pr" ? PR_ASK[k](prAt(w)) : WIP_ASK[k](w);
    setBusy(true);
    if (going) {
      const r = await post(`/api/sessions/${encodeURIComponent(going.id)}/messages`, { text: prompt, files: [] });
      if (r.ok) toast(`Sent to ${threadName(going)}.`);
    } else {
      const r = await (w.kind === "pr" ? prLaunch(w, prompt, { task: task.text }) : wipLaunch(w, prompt, { task: task.text }));
      const lid = (r.data as { lid?: string } | undefined)?.lid;
      if (r.ok && lid) void post(`/api/tasks/${encodeURIComponent(task.id)}/send`, { launch: lid, agent: r.agent || null });
    }
    setBusy(false);
  };
  return (
    <button className="btn btn--line btn--sm lk-step" type="button" disabled={busy} title={going ? `Asks ${threadName(going)}` : "Starts a thread"} onClick={() => void ask()}>
      <Icon name={ico} />
      {text}
    </button>
  );
}
// A line of a History: when, how it shows (`cls`), and what it says.
export interface HistEvent {
  at: string;
  cls?: string;
  node: ReactNode;
}
// Text with its `code` as code.
const codes = (s: string) => s.split(/`([^`]+)`/g).map((x, i) => (i % 2 ? <code key={i}>{x}</code> : x));
// What happened to what it ships, for its History: what went in and out, its order, landing in order, what GitHub
// said of each pull request (failing, approved, ready), and each opening, merging or closing, tagged with which.
export function setStory(x: TaskShip): HistEvent[] {
  const ev: HistEvent[] = [];
  const u = me();
  const lane = (n: string | number | undefined) => (n ? <span className="lane wp-lane">#{n}</span> : null);
  for (const e of x.events || []) {
    const ee = e as typeof e & { pr?: string; url?: string; post?: string };
    if (ee.kind === "pr") {
      if (["merged", "closed", "opened"].includes(ee.pr)) continue;
      ev.push({
        at: ee.at,
        cls: ee.pr === "fail" ? "err" : ee.pr === "good" ? "ok" : "",
        node: (
          <span>
            {lane(/\/pull\/(\d+)/.exec(ee.url || "")?.[1])}
            {codes(ee.text)}
          </span>
        ),
      });
      continue;
    }
    ev.push({ at: ee.at, cls: ee.kind === "asked" ? (ee.post ? "ok" : /^Couldn't/.test(ee.text) ? "err" : "") : "", node: <span>{u && ee.text.startsWith(`${u} `) ? `You ${ee.text.slice(u.length + 1)}` : ee.text}</span> });
  }
  for (const p of x.parts) {
    const pr = p.w?.kind === "pr" ? p.w.pr : null;
    if (!pr) continue;
    if (pr.created)
      ev.push({
        at: pr.created,
        node: (
          <span>
            {lane(pr.number)}
            {ghName(pr.author, p.w.me)} opened it{pr.state === "draft" ? " as a draft" : ""}
          </span>
        ),
      });
    if (pr.closed && (pr.state === "merged" || pr.state === "closed"))
      ev.push({
        at: pr.closed,
        cls: pr.state === "merged" ? "landed" : "",
        node: (
          <span>
            {lane(pr.number)}
            {pr.state === "merged" ? (
              <>
                merged into <code>{pr.base}</code>
              </>
            ) : (
              "closed without merging"
            )}
          </span>
        ),
      });
  }
  return ev.filter((e) => e.at);
}

// Its Changes: what's in it, each with its files under its title, read from GitHub (a pull request's) or git (a
// branch's, committed and not), when you open the tab and again once one moves. A file two of them change says so;
// each opens its diff on its own page.
const setChgKey = (w: Wip) => (w.kind === "pr" ? prKey(w) : gitKey(w));
type ChgFile = ChangedFile & { scope?: string; untracked?: boolean; binary?: boolean };
interface Chg {
  key: string;
  loading?: boolean;
  files?: ChgFile[];
  more?: number;
  url?: string | null;
  error?: string;
}
const useSetChg = create<Record<string, Chg>>(() => ({}));
// What's in it that has files to show: not the closed ones, nor the ones gone.
export const setChgParts = (x: TaskShip) => {
  const queue = setQueue(x);
  return [...queue, ...setParts(x).filter((p) => !queue.includes(p))].filter((p) => !["closed", "gone"].includes(partStatus(p).k));
};
function loadSetChanges(x: TaskShip) {
  for (const p of x.parts) {
    const w = p.w;
    if (!w || ["closed", "gone"].includes(partStatus(p).k)) continue;
    const had = useSetChg.getState()[w.id];
    if (had && (had.loading || had.key === setChgKey(w))) continue;
    useSetChg.setState({ [w.id]: { ...had, loading: true, key: setChgKey(w) } });
    const url = w.kind === "pr" ? `/api/pulls?${new URLSearchParams({ workspace: w.ws.id, number: String(w.number) })}` : `/api/wip?${new URLSearchParams({ root: w.root, branch: w.branch, ...(w.machine ? { machine: w.machine } : {}) })}`;
    fetch(url)
      .then(async (res) => {
        const d = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(d.error || (w.kind === "pr" ? "Couldn't read it from GitHub." : "Couldn't read this branch from git."));
        const files = w.kind === "pr" ? d.files_list.map((f) => ({ ...f, scope: "pr" })) : [...d.uncommitted.map((f) => ({ ...f, scope: "uncommitted" })), ...d.committed.filter((f) => !d.uncommitted.some((u) => u.path === f.path)).map((f) => ({ ...f, scope: "committed" }))];
        useSetChg.setState({ [w.id]: { key: setChgKey(w), files, more: d.files_more || 0, url: d.url || null } });
      })
      .catch((e) => useSetChg.setState({ [w.id]: { key: setChgKey(w), error: e.message } }));
  }
}
const PathOf = ({ p }: { p: string }) => {
  const i = String(p).lastIndexOf("/");
  return i < 0 ? (
    <b>{p}</b>
  ) : (
    <>
      <span className="dir">{p.slice(0, i + 1)}</span>
      <b>{p.slice(i + 1)}</b>
    </>
  );
};
// The tab's count: how many files they change, read so far.
export function setChangesCount(x: TaskShip) {
  const chg = useSetChg.getState();
  return setChgParts(x).reduce((n, p) => n + ((p.w && chg[p.w.id]?.files?.length) || 0), 0);
}
// The tab, read when it opens and again once one of them moves.
export function SetChanges({ x }: { x: TaskShip }) {
  const chg = useSetChg();
  useEffect(() => loadSetChanges(x));
  const parts = setChgParts(x);
  const by = new Map<string, ShipPart[]>();
  for (const p of parts) for (const f of (p.w && chg[p.w.id]?.files) || []) by.set(f.path, [...(by.get(f.path) || []), p]);
  const both = [...by.values()].filter((l) => l.length > 1).length;
  return (
    <>
      {both ? (
        <p className="wp-chg-note">
          <Icon name="alert" />
          <span>
            {plural(both, "file")} {both === 1 ? "is" : "are"} changed by more than one of them: whichever lands second may need a rebase.
          </span>
        </p>
      ) : null}
      {parts.map((p) => {
        const st = partStatus(p);
        const c = p.w ? chg[p.w.id] : null;
        const h = (
          <>
            <WipWord st={st} />
            <b>{partTitle(p)}</b>
            <span className={`wl-ref${partUrl(p) ? "" : " wl-br"}`}>{partRef(p)}</span>
          </>
        );
        const head = (
          <p className="wp-chg-h">
            {p.w ? (
              <a href={wipHref(p.w)} title={wipWhy(p.w)}>
                {h}
              </a>
            ) : (
              <span>{h}</span>
            )}
            {c?.files?.length ? <span className="muted">{plural(c.files.length, "file")}</span> : null}
          </p>
        );
        const say = (text: string) => (
          <section className="wp-chg" key={p.id}>
            {head}
            <p className="muted wip-none">{text}</p>
          </section>
        );
        if (!p.w) return say(`Can't read it now: ${st.why || "its machine is off"}.`);
        if (!c || (c.loading && !c.files && !c.error)) return say(p.w.kind === "pr" ? "Reading GitHub…" : "Reading git…");
        if (c.error) return say(c.error);
        if (!c.files.length) return say(p.w.kind === "pr" ? "It doesn't change any files." : "Nothing on it that isn't on its base.");
        return (
          <section className="wp-chg" key={p.id}>
            {head}
            <ul className="chg-files">
              {c.files.map((f) => {
                const also = (by.get(f.path) || []).filter((q) => q !== p);
                const kind = f.untracked ? "new, untracked" : f.kind === "create" ? "new" : f.kind === "delete" ? "deleted" : f.kind === "rename" ? "renamed" : "";
                return (
                  <li key={`${f.scope}|${f.path}`}>
                    <a
                      className="chg-row"
                      href={wipHref(p.w)}
                      title={`Diff, on ${partRef(p)}'s page`}
                      onClick={(e) => {
                        e.preventDefault();
                        setGoFile({ id: p.w.id, key: `${f.scope}|${f.path}`, scope: f.scope });
                        go(wipHref(p.w));
                      }}
                    >
                      <span className="chg-path">
                        <PathOf p={f.path} />
                      </span>
                      {f.scope === "uncommitted" ? <span className="tag">not committed</span> : null}
                      {kind ? <span className="tag">{kind}</span> : null}
                      {also.length ? (
                        <span className="tag tag--main" title={`${also.map(partRef).join(" and ")} ${also.length === 1 ? "changes" : "change"} it too: whichever lands second may need a rebase`}>
                          also {also.map(partRef).join(", ")}
                        </span>
                      ) : null}
                      {f.binary ? <small className="chg-n">binary</small> : <ChgSize add={f.add} del={f.del} />}
                      <Icon name="next" />
                    </a>
                  </li>
                );
              })}
            </ul>
            {c.more ? (
              <p className="muted wip-none">
                And {plural(c.more, "more file")}
                {webUrl(c.url) ? (
                  <>
                    ,{" "}
                    <a href={`${c.url}/files`} target="_blank" rel="noopener">
                      on GitHub
                    </a>
                  </>
                ) : null}
                .
              </p>
            ) : null}
          </section>
        );
      })}
    </>
  );
}
