// A thread's subthreads on the page (lib/subs.ts has what they are): one row for every kind (SubRow), a card under
// the conversation, or among its messages once it's over (settledAt), that opens in place (SubMarks, SideMark, SubCard.tsx),
// the Subthreads dock by the reply box for those with no card (SubDock), the line on a card (SubsLine), and the side
// column's list (SubsCard). A row opens its card when the conversation shows it, else the subthread's page: a thread of its own opens its page, a subagent, a
// command or a process its page under its parent (SubPage).
import { useMemo, useState } from "react";
import { threadLabelled, threadName, waits } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { ago, clock, hueVars, plural } from "../../lib/format.ts";
import { agentOf, threadRow, useApp, type AppState } from "../../lib/store.ts";
import { useShallow } from "zustand/react/shallow";
import { SUB_KINDS, dockOrder, fullName, hasCard, hrefOf, runs, settledAt, stateWord, subLine, subsOf } from "../../lib/subs.ts";
import { guestsOn } from "../post/PostHead.tsx";
import { rowsKin } from "./guest-rows.ts";
import type { Sub, SubKind } from "../../lib/subs.ts";
import { toast } from "../../lib/toast.ts";
import type { Message, PersonSaid, Thread, ThreadDetail } from "../../lib/types.ts";
import { Avatar, PersonAvatar } from "../Avatar.tsx";
import { ErrorBox } from "../ErrorBox.tsx";
import { Icon } from "../Icon.tsx";
import type { IconName } from "../Icon.tsx";
import { Since } from "../Time.tsx";
import { TrustButton, untrustedStart } from "../ThreadRow.tsx";
import { sideOk, untrustedIn } from "./Bubble.tsx";
import { sayToThread } from "./send.ts";
import { SubCard, openSubCard } from "./SubCard.tsx";
import type { ThreadX } from "./types.ts";

// A thread's subthreads as the page has them now: on its own page, the threads it started with their replies
// (overlaid with their rows, which change live); anywhere else, the rows the page has. Its guests: its roster (on its
// page and its feed card), with their rows, and the rows that say they're in it (where it has no roster). A thread
// of a person's own has none: its guests are its agents, each with its line there (GuestLive).
//
// It reads only the rows it shows (each kept while the rows are shallow-equal), so a card draws again when one of them
// changes, not on every update of the rows as it did on every card.
export function useSubs(s: Thread): Sub[] {
  const detail = useApp((st) => (st.open?.detail?.id === s.id ? (st.open.detail as ThreadDetail) : null));
  const launches = useApp((st) => st.data?.launches);
  const roster = s.talk ? NONE : guestsOn(detail || s);
  const rowOf = (st: AppState, id: string) => st.rows[id] || st.more[id];
  const started = useApp(useShallow((st) => (detail ? detail.startedThreads.map((r) => rowOf(st, r.id)) : rowsKin(st).started.get(s.id) || NONE)));
  const rostered = useApp(useShallow((st) => roster.map((g) => rowOf(st, g.id))));
  const hosted = useApp(useShallow((st) => (s.talk ? NONE : rowsKin(st).guests.get(s.id) || NONE)));
  return useMemo(() => {
    const live = detail ? detail.startedThreads.map((r, i) => ({ ...r, ...(started[i] || {}), reply: r.reply })) : (started as Thread[]);
    const messages = detail ? detail.messages : (s.last_messages as Message[] | undefined) || [];
    const guests = roster.map((g, i) => ({ ...g, ...(rostered[i] || {}), live: g.live, at: (g as { at?: string }).at }) as Thread);
    for (const r of hosted) if (!guests.some((g) => g.id === r.id)) guests.push(r);
    // What people elsewhere wrote on it: all of it on its page; on a card, only what's held for you.
    const people = detail?.people_said || s.people_said || heldNotes(s);
    return subsOf(s, { started: live, launches, messages, guests, agentName: (id) => agentOf(id).name, people });
  }, [s, detail, launches, started, rostered, hosted]); // roster comes from s and detail
}
// A card's: what's held for you, as its row has it.
export const heldNotes = (s: Thread): PersonSaid[] => (s.held_people || []).map((h) => ({ id: h.id, who: h.who, handle: null, name: null, from: "them", text: h.text, at: h.at, passed: null, held: true }));
const NONE: never[] = [];

export const KIND_ICON: Record<SubKind, IconName> = { side: "side", task: "next", guest: "agents", subagent: "bot", command: "terminal", monitor: "eye", process: "gauge", person: "comment" };
export const dotOf = (x: Sub) => (x.state === "needs" ? "wait" : runs(x) ? "run" : x.state === "done" ? "ok" : x.state === "failed" ? "error" : "off");

// Stop, on the row and on its page: a thread of its own stops as any thread does, a command, a monitor or a process
// through its parent's machine. Stopped, its row goes (or ends) when that machine next says so.
export function SubStop({ parent, x, big = false }: { parent: Thread; x: Sub; big?: boolean }) {
  const [stopping, setStopping] = useState(false);
  if (!x.can.stop || !runs(x)) return null;
  const at = `/api/sessions/${encodeURIComponent(parent.id)}`;
  const url = x.thread ? `/api/sessions/${encodeURIComponent(x.thread.id)}/stop` : x.worker ? `${at}/workers/${encodeURIComponent(x.worker.id)}/stop` : `${at}/going/${encodeURIComponent((x.going || x.left)?.id || "")}/stop`;
  return (
    <button
      className={`btn btn--line btn--sm sr-stop${big ? "" : " btn--ic"}`}
      type="button"
      data-sub-stop={x.id}
      disabled={stopping}
      title={x.thread ? `Stop ${x.name}` : x.left ? "Stop it, and everything it started. The agent hears you stopped it." : x.worker ? "Stop this subagent after the step it's on. The agent hears you stopped it." : "Stop it. The agent hears you stopped it."}
      aria-label={stopping ? "Stopping" : "Stop"}
      onClick={async (e) => {
        e.preventDefault();
        setStopping(true);
        const r = await post<{ queued?: boolean }>(url, {});
        if (r.ok) toast(r.data?.queued ? waits(r.data, "it stops") : x.thread ? "Stopped." : x.worker ? "It stops after the step it's on. The agent hears you stopped it." : "Stopped. The agent hears you stopped it.");
        else setStopping(false);
      }}
    >
      <Icon name="stop" />
      {big && <span>{stopping ? "Stopping…" : "Stop"}</span>}
    </button>
  );
}

// A side thread's latest reply, brought back to the thread it went on from: as a message from you, which waits for a
// turn that's running to end.
export async function bringBack(side: Thread, to: string, b?: HTMLButtonElement) {
  if (!side?.reply) return;
  const text = `From my side thread ${threadName(side)}${side.title && side.title !== side.label ? ` ("${side.title}")` : ""}, which went on from this conversation:\n\n${side.reply.text}`.slice(0, 12000);
  if (b) b.disabled = true;
  const t = threadRow(to) as ThreadX;
  const r = await sayToThread(to, text, { queue: !!t && !!(t.busy || t.going?.length) && t.state !== "done" && !t.asleep && t.rt?.kind !== "cloud" && !t.rt?.remote, toastIt: false });
  if (b) b.disabled = false;
  if (!r.ok) return;
  toast(r.data.queued ? waits(r.data, "it gets the reply") : `Sent ${threadName(side)}'s reply to ${threadLabelled(threadRow(to)) || "this thread"}.`);
}
export function BringBack({ parent, x }: { parent: Thread; x: Sub }) {
  if (!x.can.back || !x.thread || !sideOk(parent)) return null;
  return (
    <button className="btn btn--sm" type="button" data-side-back={x.thread.id} title="Send this thread its reply, as a message from you" onClick={(e) => bringBack(x.thread, parent.id, e.currentTarget)}>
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

// One subthread's row, the same wherever it shows: its state, its kind, its name, what it's on or how it ended, how
// long, and Stop.
export function SubRow({ parent, x }: { parent: Thread; x: Sub }) {
  const line = subLine(x);
  const kind = SUB_KINDS[x.kind];
  const href = x.can.open ? hrefOf(parent.id, x) : null;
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
        <a className="sr-btn" href={href} onClick={(e) => openSubCard(x.id) && e.preventDefault()}>
          {head}
        </a>
      ) : (
        <div className="sr-btn">{head}</div>
      )}
      <SubStop parent={parent} x={x} />
    </li>
  );
}

// The Subthreads dock, by the reply box: what runs with no card in the conversation (one with no start to place it
// by), during its turn too, then those that ended, folded. A subthread with a card has its Stop there, so it isn't
// here twice. With none running it's gone: the side column lists them all.
export function SubDock({ s }: { s: Thread }) {
  const subs = useSubs(s);
  const [open, setOpen] = useState(false);
  const list = dockOrder(subs.filter((x) => !hasCard(x)));
  const on = list.filter(runs);
  if (!on.length) return null;
  const off = list.filter((x) => !runs(x));
  const head = (
    <>
      <span>Subthreads</span>
      {on.length > 0 && <span className="n">· {on.length} running</span>}
      {off.length > 0 && <span className="subs-off">{off.length} ended</span>}
      {off.length > 0 && <Icon name="down" />}
    </>
  );
  return (
    <div className="subs" data-subs={s.id} style={hueVars(s.agent)}>
      {off.length ? (
        <button className="subs-h" type="button" aria-expanded={open} data-subs-ended onClick={() => setOpen(!open)} title={open ? "Hide the ones that ended" : "Show the ones that ended"}>
          {head}
        </button>
      ) : (
        <p className="subs-h">{head}</p>
      )}
      <ul>
        {(open ? list : on).map((x) => (
          <SubRow key={x.id} parent={s} x={x} />
        ))}
      </ul>
    </div>
  );
}

// Where they started, in the conversation: a line each, a link to it, under what started them.
export function SubMark({ parent, x }: { parent: Thread; x: Sub }) {
  const href = x.can.open ? hrefOf(parent.id, x) : null;
  // Short: what it's on while it runs, else how it is (its reply, if any, shows under it, or on its row).
  const say = runs(x) ? subLine(x) : x.thread?.reply && x.state === "idle" ? "Replied" : x.state === "failed" && x.result ? `Failed · ${x.result}` : stateWord(x);
  const body = (
    <>
      <span className="sub-mark-arr" aria-hidden="true">
        ↳
      </span>
      <span className={`rt-dot rt-dot--${dotOf(x)}`} />
      <b title={fullName(x)}>{x.name}</b>
      <small className={x.state === "failed" ? "err" : undefined} title={say}>
        {x.thread ? `${SUB_KINDS[x.kind]} · ${say}` : say}
      </small>
    </>
  );
  return href ? (
    <a className="sub-mark" href={href} data-sub-mark={x.id}>
      {body}
    </a>
  ) : (
    <span className="sub-mark" data-sub-mark={x.id}>
      {body}
    </span>
  );
}
// Those its agent started, under its avatar: a card each. A guest's is under its own agent's. `start`: whether they start open (SubCard).
export function SubMarks({ parent, list, more, at, start }: { parent: Thread; list: Sub[]; more?: boolean; at: string; start?: boolean }) {
  const agent = list[0]?.kind === "guest" ? list[0].thread?.agent || parent.agent : parent.agent;
  // A person's card is theirs: their picture by it, not the agent's.
  const person = list[0]?.kind === "person" ? list[0].person : null;
  return (
    <div className={`cmt cmt-agent cmt-marks${more && !person ? " is-more" : ""}${person ? " cmt-person" : ""}`} style={person ? undefined : hueVars(agent)}>
      {person ? <PersonAvatar who={person.who} /> : <Avatar agent={agent} size="av--sm" />}
      <div className="cmt-wide">
        <div className="subx-list">
          {list.map((x) => (
            <SubCard key={x.id} parent={parent} x={x} start={start} />
          ))}
        </div>
        <div className="cmt-meta">
          <span>{clock(at)}</span>
        </div>
      </div>
    </div>
  );
}

// What you sent on the side, under it: the subthread it started, as a card with its messages once it's a thread,
// else a line while it starts, or why it couldn't start.
export function SideMark({ m, s }: { m: Message; s: Thread }) {
  const subs = useSubs(s);
  const x = subs.find((y) => y.kind === "side" && (y.from === m.id || (!!m.launch && (y.launch?.id === m.launch || y.thread?.launch === m.launch))));
  if (!x) return null;
  const l = x.launch;
  const untrusted = !!l && untrustedStart(l);
  return (
    <div className="side-mark">
      {x.thread ? (
        <SubCard parent={s} x={x} skip={m.text} />
      ) : (
        <div className="sub-marks">
          <SubMark parent={s} x={x} />
        </div>
      )}
      {untrusted ? (
        <ErrorBox
          className="err-box--compact"
          icon="lock"
          title="Folder isn't trusted in Claude Code"
          text={
            <>
              Claude Code won't start a subthread in <span className="path">{untrustedIn(l.error) || l.cwd || l.root}</span> until you trust it.
            </>
          }
          actions={s.mine !== false ? <TrustButton launch={l} /> : undefined}
        />
      ) : l?.error ? (
        <ErrorBox className="err-box--compact" title="Couldn't start the subthread" text={l.error} />
      ) : null}
    </div>
  );
}

// On a card (the feed's, a page's threads bar): one line for those running, and for those of its own that replied
// since you last looked (their cards are under this one now), but those with a card on it (`skip`). One of them opens
// it; more open its parent's page.
export function SubsLine({ s, skip }: { s: Thread; skip?: Sub[] }) {
  const subs = useSubs(s).filter((x) => !skip?.some((y) => y.id === x.id));
  const on = subs.filter(runs);
  const fresh = subs.filter((x) => !runs(x) && x.kind !== "guest" && x.thread?.unread);
  if (!on.length && !fresh.length) return null;
  const name = (x: Sub) => x.name;
  const one = on.length + fresh.length === 1 ? on[0] || fresh[0] : null;
  const head = on.length ? `${plural(on.length, "subthread")} running` : `${fresh.map(name).join(", ")} replied`;
  const rest = [on.map(name).join(", "), on.length && fresh.length ? `${fresh.map(name).join(", ")} replied` : ""].filter(Boolean).join(" · ");
  return (
    <a className="subs-line" href={one?.can.open ? hrefOf(s.id, one) : `#/threads/${encodeURIComponent(s.id)}`} data-subs-line={s.id} style={hueVars(s.agent)}>
      <span className={`rt-dot rt-dot--${on.length ? "run" : "ok"}`} />
      <b>{head}</b>
      {rest && <span title={rest}>{rest}</span>}
    </a>
  );
}

// The side column's list: all of them, running first.
export function SubsCard({ s }: { s: Thread }) {
  const list = dockOrder(useSubs(s));
  if (!list.length) return null;
  return (
    <section className="card rail-card" data-subs-card style={hueVars(s.agent)}>
      <h3 className="rail-h">
        Subthreads <span className="n">{list.length}</span>
      </h3>
      <ul className="subs-rail">
        {list.map((x) => (
          <SubRow key={x.id} parent={s} x={x} />
        ))}
      </ul>
    </section>
  );
}
