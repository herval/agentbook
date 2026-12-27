// A thread's subthreads on the page (lib/subs.ts has what they are): those it has now (useSubs), Stop and Bring back, the
// line under what you sent on the side while it starts (SideMark), and the side column's list (SubsCard). A thread of its
// own opens in a tab over its thread's conversation (SubTabs.tsx, SubPane.tsx), a background task in that conversation
// (BgTasks.tsx), where that's on screen; else on its page: a thread of its own on its own, a subagent, a command or a
// process on one under its parent (SubPage).
import { useMemo, useState } from "react";
import { threadLabelled, threadName, waits } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { ago, hueVars } from "../../lib/format.ts";
import { threadPageHref } from "../../lib/route.ts";
import { agentOf, threadRow, useApp, type AppState } from "../../lib/store.ts";
import { useShallow } from "zustand/react/shallow";
import { SUB_KINDS, fullName, hrefOf, inBackground, listOrder, parentOf, runs, settledAt, stateWord, subLine, subsOf } from "../../lib/subs.ts";
import { guestsOn } from "../post/PostHead.tsx";
import { rowsKin } from "./guest-rows.ts";
import type { Sub, SubKind } from "../../lib/subs.ts";
import { toast } from "../../lib/toast.ts";
import type { LaunchRow, Message, PersonSaid, Thread, ThreadDetail } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { Since } from "../Time.tsx";
import { StartError } from "../StartError.tsx";
import { ArchiveLaunch } from "../ThreadRow.tsx";
import { sideOk } from "./Bubble.tsx";
import { sayToThread } from "./send.ts";
import { openInConvo } from "./BgTasks.tsx";
import { openInTab } from "./SubTabs.tsx";
import type { ThreadX } from "./types.ts";

// A thread's subthreads as the page has them now: on its own page, the threads it started with their replies
// (overlaid with their rows, which change live), and the rows of those it started since; anywhere else, the rows the
// page has. Those its subthreads started are its own too, and a subthread's own are `above`: over its parent. Its guests: its roster (on its page and its feed card), with their rows, and the rows that say they're in
// it (where it has no roster). A thread of a person's own has none: its guests are its agents, each with its line
// there (GuestLive).
//
// It reads only the rows it shows (each kept while the rows are shallow-equal), so a card draws again when one of them
// changes, not on every update of the rows as it did on every card.
export function useSubs(s: Thread): Sub[] {
  const detail = useApp((st) => (st.open?.detail?.id === s.id ? (st.open.detail as ThreadDetail) : null));
  const launches = useApp((st) => st.data?.launches);
  const roster = s.talk ? NONE : guestsOn(detail || s);
  const rowOf = (st: AppState, id: string) => st.rows[id] || st.more[id];
  const read = detail?.startedThreads || NONE;
  const started = useApp(useShallow((st) => read.map((r) => rowOf(st, r.id))));
  const kin = useApp(useShallow((st) => [...(rowsKin(st).started.get(s.id) || NONE), ...(rowsKin(st).below.get(s.id) || NONE)]));
  const rostered = useApp(useShallow((st) => roster.map((g) => rowOf(st, g.id))));
  const hosted = useApp(useShallow((st) => (s.talk ? NONE : rowsKin(st).guests.get(s.id) || NONE)));
  return useMemo(() => {
    const live = read.map((r, i) => ({ ...r, ...(started[i] || {}), reply: r.reply }) as Thread);
    // One that started since its page read them is only among the rows, until it reads them again (sidesMoved).
    for (const r of kin) if (!live.some((x) => x.id === r.id)) live.push(r);
    const messages = detail ? detail.messages : (s.last_messages as Message[] | undefined) || [];
    const guests = roster.map((g, i) => ({ ...g, ...(rostered[i] || {}), live: g.live, at: (g as { at?: string }).at }) as Thread);
    for (const r of hosted) if (!guests.some((g) => g.id === r.id)) guests.push(r);
    // What people elsewhere wrote on it: all of it on its page; on a card, only what's held for you.
    const people = detail?.people_said || s.people_said || heldNotes(s);
    return subsOf(s, { started: live, launches, messages, guests, agentName: (id) => agentOf(id).name, people });
  }, [s, detail, launches, started, kin, rostered, hosted]); // read and roster come from s and detail
}
// The thread a subthread that's a thread of its own is under, from the rows, with the agents just brought into it, which
// have no row yet. Null for any other thread, and where you don't see its parent.
export function useParent(s: Thread): Thread | null {
  const id = useApp((st) => parentOf(threadRow(s.id, st) || s));
  const row = useApp((st) => (id && threadRow(id, st)) || null);
  const coming = useApp(useShallow((st) => (id && st.data?.launches?.filter((l) => l.guest_of === id && !l.post && !l.archived)) || NONE));
  return useMemo(() => row && (coming.length ? { ...row, guests: coming.map((l) => ({ id: l.id, agent: l.agent, effective: l.error ? "failed" : "starting", error: l.error, at: l.at }) as unknown as Thread) } : row), [row, coming]);
}
// A card's: what's held for you, as its row has it.
export const heldNotes = (s: Thread): PersonSaid[] => (s.held_people || []).map((h) => ({ id: h.id, who: h.who, handle: null, name: null, from: "them", text: h.text, at: h.at, passed: null, held: true }));
const NONE: never[] = [];

export const KIND_ICON: Record<SubKind, IconName> = { side: "side", task: "next", guest: "agents", subagent: "bot", command: "terminal", monitor: "eye", process: "gauge", person: "comment" };
export const dotOf = (x: Sub) => (x.state === "needs" ? "wait" : runs(x) ? "run" : x.state === "done" ? "ok" : x.state === "failed" ? "error" : "off");

// Stop, on the row and on its page: a thread of its own stops as any thread does, a command, a monitor or a process
// through its parent's machine. Stopped, its row goes (or ends) when that machine next says so. An icon on the row, a
// button on its page (`as`), and one of its tab's buttons there.
export function SubStop({ parent, x, as = "icon" }: { parent: Thread; x: Sub; as?: "icon" | "button" | "act" }) {
  const [stopping, setStopping] = useState(false);
  if (!x.can.stop || !runs(x)) return null;
  const at = `/api/sessions/${encodeURIComponent(parent.id)}`;
  const url = x.thread ? `/api/sessions/${encodeURIComponent(x.thread.id)}/stop` : x.worker ? `${at}/workers/${encodeURIComponent(x.worker.id)}/stop` : `${at}/going/${encodeURIComponent((x.going || x.left)?.id || "")}/stop`;
  return (
    <button
      className={as === "act" ? undefined : `btn btn--line btn--sm sr-stop${as === "icon" ? " btn--ic" : ""}`}
      type="button"
      data-sub-stop={x.id}
      disabled={stopping}
      title={as === "icon" ? "Stop" : undefined}
      aria-label={stopping ? "Stopping" : "Stop"}
      onClick={async (e) => {
        e.preventDefault();
        setStopping(true);
        const r = await post<{ queued?: boolean }>(url, {});
        if (r.ok) toast(r.data?.queued ? waits(r.data, `${x.name} stops`) : x.worker ? "Stops after this step." : "Stopped.");
        else setStopping(false);
      }}
    >
      <Icon name="stop" />
      {as !== "icon" && <span>{stopping ? "Stopping…" : "Stop"}</span>}
    </button>
  );
}

// A side thread's latest reply, brought back to the thread it went on from: as a message from you, which waits for a
// turn that's running to end.
export async function bringBack(side: Thread, to: string, b?: HTMLButtonElement) {
  if (!side?.reply) return;
  const own = `From my side thread ${threadName(side)}`;
  const text = `${own}${side.title && side.title !== side.label ? ` ("${side.title}")` : ""}, which went on from this conversation:\n\n${side.reply.text}`.slice(0, 12000);
  if (b) b.disabled = true;
  const t = threadRow(to) as ThreadX;
  const r = await sayToThread(to, text, { queue: !!t && !!(t.busy || t.going?.length) && t.state !== "done" && !t.asleep && t.rt?.kind !== "cloud" && !t.rt?.remote, toastIt: false, own });
  if (b) b.disabled = false;
  if (!r.ok) return;
  toast(r.data.queued ? waits(r.data, "the reply arrives") : `Sent ${threadName(side)}'s reply to ${threadLabelled(threadRow(to)) || "this thread"}.`);
}
export function BringBack({ parent, x }: { parent: Thread; x: Sub }) {
  // The thread it went on from: its parent, or another subthread of that one, whose row doesn't say its session (it has
  // one: this went on from it).
  const id = x.thread?.started_from;
  const row = useApp((st) => (id && id !== parent.id ? threadRow(id, st) : undefined));
  const from = id === parent.id ? parent : row && { ...row, session_id: row.session_id || row.id };
  if (!x.can.back || !from || !sideOk(from)) return null;
  return (
    <button className="btn btn--sm" type="button" data-side-back={x.thread.id} onClick={(e) => bringBack(x.thread, from.id, e.currentTarget)}>
      <Icon name="undo" />
      Bring back
    </button>
  );
}

// How long it's run, or how it ended and when, or when it was archived.
export function SubMeta({ x }: { x: Sub }) {
  // A person's: when they (or you) last wrote, not how long it's been going.
  if (x.person) return <span className="sr-m">{x.at ? ago(x.at) : null}</span>;
  if (x.state === "starting") return <span className="sr-m">{x.launch?.at ? <Since since={x.launch.at} /> : "Starting"}</span>;
  if (runs(x))
    return (
      <span className="sr-m">
        {x.steps ? `step ${x.steps} · ` : ""}
        {x.started ? <Since since={x.started} /> : null}
      </span>
    );
  const at = settledAt(x) || x.ended || x.thread?.updated || x.started;
  return (
    <span className="sr-m">
      {stateWord(x)}
      {at ? ` · ${ago(at)}` : ""}
    </span>
  );
}

// One subthread's row in the side column: its state, its kind, its name, what it's on or how it ended, how long, and
// Stop.
export function SubRow({ parent, x }: { parent: Thread; x: Sub }) {
  const line = subLine(x);
  const kind = SUB_KINDS[x.kind];
  const href = x.can.open ? hrefOf(parent.id, x) : null;
  const here = () => (inBackground(x) ? openInConvo(parent.id, x) : openInTab(parent.id, x.id));
  const head = (
    <>
      <span className={`rt-dot rt-dot--${dotOf(x)}`} />
      <span className="sr-t">
        <b title={fullName(x)}>{fullName(x)}</b>
        <small className={x.state === "failed" ? "err" : undefined} title={line}>
          {line === kind ? kind : `${kind} · ${line}`}
        </small>
      </span>
      <SubMeta x={x} />
    </>
  );
  return (
    <li className={`sr${runs(x) ? " is-on" : " is-ended"}`} data-sub={x.id}>
      {href ? (
        <a className="sr-btn" href={href} onClick={(e) => !e.metaKey && !e.ctrlKey && !e.shiftKey && here() && e.preventDefault()}>
          {head}
        </a>
      ) : (
        <div className="sr-btn">{head}</div>
      )}
      <SubStop parent={parent} x={x} />
    </li>
  );
}

// Under what you sent on the side, while it starts: how that goes ("Starting", its step, the machine it waits for), not
// its name, which is your words until it's a thread.
export function SubMark({ x }: { x: Sub }) {
  return (
    <span className="sub-mark" data-sub-mark={x.id}>
      <span className="sub-mark-arr" aria-hidden="true">
        ↳
      </span>
      <span className={`rt-dot rt-dot--${dotOf(x)}`} />
      <b>{subLine(x)}</b>
    </span>
  );
}
// What you sent on the side, under it: a line while it starts, or why it couldn't start. Once it's a thread of its own,
// it's in that one's tab, which it starts; from a subthread, whose parent has that tab, it stays, with a link to it.
export function SideMark({ m, s }: { m: Message; s: Thread }) {
  const subs = useSubs(s);
  const x = subs.find((y) => y.kind === "side" && (y.from === m.id || (!!m.launch && (y.launch?.id === m.launch || y.thread?.launch === m.launch))));
  if (!x) return null;
  const l = x.launch;
  return (
    <div className="side-mark">
      {!x.thread && runs(x) ? <SubMark x={x} /> : null}
      {x.thread && x.above ? (
        <a className="sline" href={threadPageHref(x.thread.id)} title={x.title} data-sub-above={x.id}>
          <Icon name={KIND_ICON.side} />
          <span>{fullName(x)}</span>
        </a>
      ) : null}
      {l && <StartError className="err-box--compact" launch={l} title="Couldn't start the subthread" may={s.mine !== false} />}
    </div>
  );
}

// Why an agent brought into a thread, or a side thread, couldn't start, with what starts it again, and Archive, which
// takes it out of the thread. `id`: its start's. Past two days the page has only its error (launches lists it no more),
// which its machine can still put right.
export function FailedStart({ id, agent, error, title = "Couldn't start the subthread", may }: { id: string; agent: string; error: string; title?: string; may: boolean }) {
  const l = useApp((st) => (st.data?.launches || []).find((x) => x.id === id)) || ({ id, agent, error, named: true } as LaunchRow);
  return (
    <StartError
      launch={l}
      title={title}
      may={may}
      more={
        may && (
          <ArchiveLaunch launch={l} className="btn btn--sm btn--line">
            Archive
          </ArchiveLaunch>
        )
      }
    />
  );
}
export const SubFailed = ({ parent, x }: { parent: Thread; x: Sub }) => <FailedStart id={x.launch?.id || x.id} agent={x.launch?.agent || x.thread?.agent} error={x.result} may={parent.mine !== false} />;

// The side column's lists: those that are over, which are only a line in the conversation, its subthreads and its
// background tasks apart. On a background task's own page (`all`), every one, running first.
export function SubsCard({ s, all = false }: { s: Thread; all?: boolean }) {
  const list = listOrder(useSubs(s)).filter((x) => all || !!settledAt(x));
  const card = (what: string, rows: Sub[]) =>
    rows.length > 0 && (
      <section className="card rail-card" data-subs-card={what} style={hueVars(s.agent)}>
        <h3 className="rail-h">
          {all ? "" : "Ended "}
          {all ? what[0].toUpperCase() + what.slice(1) : what} <span className="n">{rows.length}</span>
        </h3>
        <ul className="subs-rail">
          {rows.map((x) => (
            <SubRow key={x.id} parent={s} x={x} />
          ))}
        </ul>
      </section>
    );
  return (
    <>
      {card("subthreads", list.filter((x) => !inBackground(x)))}
      {card("background tasks", list.filter(inBackground))}
    </>
  );
}
