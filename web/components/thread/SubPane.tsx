// A subthread open in its tab (SubTabs.tsx), in place of its thread's conversation and box: what it's about, and its
// buttons (SubHead); what's in it (SubBody): its conversation as its page has it, its latest messages with its question
// still open; and its box (SubFoot), which writes to it. A person's (someone elsewhere who wrote on the thread) is what
// they wrote and what you wrote back, each message of theirs held until you send it on to the agent or reject it, and
// once sent on, the agent's answer; its box replies to them. On a thread of a person's own, theirs is a card among its
// messages (PersonCard). Its agent's background tasks aren't threads, so none opens here: BgTasks.tsx has them.
import { useState } from "react";
import type { ReactNode } from "react";
import { create } from "zustand";
import { post } from "../../lib/api.ts";
import { clock } from "../../lib/format.ts";
import { useDraft } from "../../lib/hooks.ts";
import { toast } from "../../lib/toast.ts";
import { threadHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { useReadInView } from "../../lib/read.ts";
import { SUB_KINDS, failedStart, hrefOf, runs } from "../../lib/subs.ts";
import { firstPara } from "../../../plugin/shared/last-said.ts";
import type { Sub } from "../../lib/subs.ts";
import type { Message, PersonSaid, Question, Thread } from "../../lib/types.ts";
import { pingWords } from "../../../plugin/shared/guests.ts";
import { passedFrom, passedNote } from "../../../plugin/shared/people-said.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { CONVO_PX, Fold } from "../Fold.tsx";
import { Icon } from "../Icon.tsx";
import { Markdown } from "../Markdown.tsx";
import { SendBox, SendButton } from "../SendBox.tsx";
import { WordsBox } from "../WordsBox.tsx";
import { Since } from "../Time.tsx";
import { AskBlock, InConvo, WaitingElsewhere, waitsElsewhere } from "../post/Ask.tsx";
import { Bubble, typedText } from "./Bubble.tsx";
import { FileChip } from "./FileChip.tsx";
import { BgTasks } from "./BgTasks.tsx";
import { StopButton, goingNow, stoppable } from "./Live.tsx";
import { foldPics, knownFiles } from "./msg-pics.ts";
import { QueueTray, ReplyBox, WaitTray, queues, sendAbout, sendWords, useSending } from "./ReplyBox.tsx";
import { archivable, archiveThread } from "./Actions.tsx";
import { useSideRead, useSides } from "./side-read.ts";
import type { SideRead } from "./side-read.ts";
import { StagedChips } from "./staged.tsx";
import { BringBack, SubFailed, SubMeta, SubStop, dotOf } from "./Subs.tsx";
import { PingFace, PingName } from "./WakeCard.tsx";
import { pickTab } from "./SubTabs.tsx";
import { threadName, threadLabelled } from "../../lib/agents.ts";

// How many of each thread of its own's messages you asked for (View all); what was read of it is side-read.ts's. The
// people's cards you opened or closed (PersonCard), and the held messages you ticked.
const usePanes = create<{ open: Record<string, boolean>; n: Record<string, number>; picked: Record<string, boolean> }>(() => ({ open: {}, n: {}, picked: {} }));

// The questions a thread of its own has open, which its tab answers in place.
const NO_QS: Question[] = [];
function useOpenQs(id: string | undefined): Question[] {
  const all = useApp((st) => st.data?.questions);
  return id && all ? all.filter((q) => q.post === id && !q.answered) : NO_QS;
}

// A thread of its own, in full: its row, which changes live, over the record read of it (a row doesn't say what runs it,
// `rt`, which Stop goes by), but for its files, which a row only counts.
const fullOf = (r: Thread, read: SideRead | undefined) => ({ ...(read?.rec || r), ...r, files: read?.rec?.files ?? r.files }) as Thread;
// Whether it shows what it's on at the end of its messages, by its box: its live line. Stop is on that line, next to the
// step it stops, and over the messages only while there's no such line (it asks you something, or isn't read yet).
const hasLine = (x: Sub) => x.state === "running" && !goingNow(x.thread);
const stopOnLine = (x: Sub, read: SideRead | undefined) => x.can.open === "thread" && hasLine(x) && !!(read?.messages || x.said?.length) && stoppable(fullOf(x.thread, read));

// Over what's in it: what it's about (its tab has only its name), and how long it's run or how it ended. Under that, its
// buttons, as the thread's own tab has that one's, but only what a subthread takes: Watch (its page), Stop while it runs
// and its live line hasn't one, and, on a thread of its own, Archive. Not Pin or Hide, which say where a thread's card
// goes in the feed: a subthread has none there. Archived, it's a line in the conversation, so its tab closes.
export function SubHead({ parent, x }: { parent: Thread; x: Sub }) {
  const read = useSides((st) => (x.thread ? st.side[x.thread.id] : undefined));
  if (x.person) return null;
  const href = x.can.open ? hrefOf(parent.id, x) : null;
  const own = x.can.open === "thread" && x.thread && archivable(x.thread) ? x.thread : null;
  const stops = x.can.stop && runs(x) && !stopOnLine(x, read);
  return (
    <>
      <div className="spane-h" data-sub-head={x.id}>
        {x.thread && x.title === x.name ? null : <b>{x.title}</b>}
        <SubMeta x={x} />
      </div>
      {(href || own || stops) && (
        <div className="post-acts" data-sub-acts={x.id}>
          {href && (
            <a href={href}>
              <Icon name="eye" />
              Watch
            </a>
          )}
          {stops && <SubStop parent={parent} x={x} as="act" />}
          {own && (
            <button
              type="button"
              data-flag="archived"
              className={own.archived ? "is-on" : ""}
              onClick={() => {
                const on = !own.archived;
                void archiveThread(own.id, on, true);
                if (on) pickTab(parent.id, "");
              }}
            >
              <Icon name="archive" />
              {own.archived ? "Unarchive subthread" : "Archive subthread"}
            </button>
          )}
        </div>
      )}
    </>
  );
}

type FollowUps = { after: string; before?: string };

// The report already appears on the run. Keep the exchange that starts
// with a person's follow-up. A return to the step can queue behind a
// reply in progress, so stop at the next instruction, not the clock.
function discussion(messages: Message[], { after, before }: FollowUps) {
  const start = messages.findIndex((m) => m.at >= after && m.from === "human" && !m.ping && !m.poll && !m.hook && !m.routine && !m.goal);
  if (start < 0) return [];
  const end = before ? messages.findIndex((m) => m.from === "human" && (m.queuedAt || m.at) >= before) : -1;
  return messages.slice(start, end < 0 ? undefined : end);
}

// What's in it. `whole`: a thread of its own's latest hundred messages, as the Workbench shows a thread; else its last
// three under View all, as a thread's page does. `card`: on a feed card, folded from its end as that card's own are.
// `act`: whether its latest reply takes an answer. Not where there's no box under it, which is what an answer goes in.
export function SubBody({ parent, x, whole = false, card = false, act = true, replies }: { parent: Thread; x: Sub; whole?: boolean; card?: boolean; act?: boolean; replies?: FollowUps }) {
  const thread = !!x.thread && x.can.open === "thread";
  if (thread) return <ThreadConvo key={x.id} parent={parent} x={x} whole={whole} card={card} act={act && x.can.say === "direct"} replies={replies} />;
  const body = x.person ? (
    <PersonConvo parent={parent} x={x} />
  ) : runs(x) ? (
    <p className="wk-note muted">{x.now || "Starting…"}</p>
  ) : null;
  return (
    <InFold x={x} card={card}>
      <div className="spane-b">{body}</div>
      {failedStart(x) ? <SubFailed parent={parent} x={x} /> : x.result && !x.person ? <p className={`spane-res${x.state === "failed" ? " err" : ""}`}>{x.result}</p> : null}
    </InFold>
  );
}
const InFold = ({ x, card, top, children }: { x: Sub; card: boolean; top?: ReactNode; children: ReactNode }) =>
  card ? (
    <Fold id={`${x.id}:convo`} end max={CONVO_PX} top={top}>
      {children}
    </Fold>
  ) : (
    <>
      {top}
      {children}
    </>
  );

// The box under it: the one its own page has, for a thread of its own; a reply to a person. None where it takes no
// messages.
export function SubFoot({ parent, x }: { parent: Thread; x: Sub }) {
  if (x.person) return mayAct(parent) ? <PersonBox t={parent} p={x.person} held={x.person.notes.filter((n) => n.held)} to={agentTo(parent)} /> : null;
  return x.can.say === "direct" ? <SideBox r={x.thread} name={x.name} /> : null;
}

/* ---------- a thread of its own: its latest messages, its question, what it's on ---------- */

const MSGS_SHOWN = 3;
// How many it reads for those: the files its agent sent on their own show in the reply after them (msg-pics.ts), so
// up to twelve of those too, as many as a card has.
const MSGS_READ = MSGS_SHOWN + 12;
const MSGS_MOST = 200; // as many as q/thread gives at once
// Its conversation, as its own page has it: its messages, its questions answered in place, what it's on while it works,
// what waits to go in, its own background tasks, and Bring back. A guest's are what its parent's conversation has of it
// until they're read.
function ThreadConvo({ parent, x, whole, card, act, replies }: { parent: Thread; x: Sub; whole: boolean; card: boolean; act: boolean; replies?: FollowUps }) {
  const r = x.thread;
  const asked = usePanes((st) => st.n[r.id] || 0);
  const read = useSideRead(r, Math.max(whole ? 100 : MSGS_READ, asked));
  const all = whole || !!asked;
  const qs = useOpenQs(r.id);
  useReadInView(card ? null : r.id, !!r.unread);
  if (replies && !read?.messages) return null;
  if (!read?.messages && !x.said?.length) return <p className="wk-note muted">{read?.error || "Reading the messages…"}</p>;
  const s = fullOf(r, read);
  const messages = read?.messages || x.said;
  const own = replies ? discussion(messages, replies) : messages;
  // A previous visit may have fallen entirely outside the latest page.
  const clipped = replies && read.earlier > 0 && messages[0]?.at >= replies.after;
  if (replies && !clipped && !own.length && (replies.before || !qs.length)) return null;
  // Whose messages those are, and whose files they name: its own, or its parent's while it isn't read.
  const whose = read?.messages ? s : parent;
  const said = foldPics(own.filter((m) => !m.queued && !m.poll), knownFiles(whose));
  const shown = all ? said : said.slice(-MSGS_SHOWN);
  const hidden = (replies ? 0 : read?.earlier || 0) + said.length - shown.length;
  const total = replies ? said.length : Math.max(typeof r.messages === "number" ? r.messages : 0, hidden + shown.length);
  const words = clipped ? "Show earlier messages" : `View all ${total} messages`;
  const more =
    !clipped && hidden <= 0 ? null : all ? (
      <a className="more-c" href={threadHref(r.id, "messages=all")}>
        {words}
      </a>
    ) : (
      <button className="more-c" type="button" data-sub-all={r.id} onClick={() => usePanes.setState((st) => ({ n: { ...st.n, [r.id]: MSGS_MOST } }))}>
        {words}
      </button>
    );
  const step = read?.live?.step;
  // A later visit to the same thread owns the live controls and the draft.
  if (replies?.before) return <>{more}{shown.map((m) => <Bubble key={m.id} m={m} s={whose} card tab />)}</>;
  const back = x.can.back;
  return (
    <>
      <InFold x={x} card={card} top={more}>
        {shown.map((m, i) => (
          <Bubble key={m.id} m={m} s={whose} last={i === shown.length - 1} quick={act && i === shown.length - 1} card={card} tab />
        ))}
        {!replies && !shown.length && !runs(x) && !qs.length && <p className="wk-note muted">No messages yet.</p>}
        {back && (
          <div className="st-acts spane-acts">
            <BringBack parent={parent} x={x} />
          </div>
        )}
      </InFold>
      {qs.map((q) => (
        <InConvo key={q.id} thread={s}>
          <AskBlock q={q} />
        </InConvo>
      ))}
      {!qs.length && read?.rec && waitsElsewhere(s) && (
        <InConvo thread={s}>
          <WaitingElsewhere thread={s} />
        </InConvo>
      )}
      {hasLine(x) && (
        <div className="cmt cmt-now" data-sub-now={x.id}>
          <Avatar agent={r.agent} size="av--sm" />
          <div className="live">
            <i className="pulse" />
            <b>{(step && (step.kind === "say" ? firstPara(step.text) : step.title)) || "Working"}</b>
            {step?.at && !step.done && <Since since={step.at} />}
            {stopOnLine(x, read) && (
              <span className="live-acts">
                <StopButton s={s} />
              </span>
            )}
          </div>
        </div>
      )}
      <WaitTray s={s} list={s.waiting} compact={card} />
      <QueueTray s={s} queue={own.filter((m) => m.queued)} compact={card} />
      <BgTasks s={s} />
    </>
  );
}

// A thread of its own's box: the one on its page, there to write in as soon as its tab opens. Its model, effort and mode
// come under it once the tab has read its record (its row, which changes live, over it). A pick bumps its row, so the
// tab reads it again and the chips say so.
export function SideBox({ r, ...box }: { r: Thread; name?: string; stepName?: string; wide?: boolean; of?: string; onSent?: () => void }) {
  const rec = useSides((st) => st.side[r.id]?.rec);
  return <ReplyBox s={{ ...rec, ...r } as Thread} reading={!rec} {...box} />;
}

/* ---------- a person's: what they wrote, held for you, and what you wrote back ---------- */

// Its agent's answer to one you sent on, beside theirs: what it said, its files, when. `known`: the files the thread's
// page knows of, for their names.
function Answer({ m, r, known }: { m: Message; r: Thread; known: Map<string, { name?: string; title?: string }> }) {
  const files = [...(m.files || []), ...(m.file_id && !m.files?.some((f) => f.id === m.file_id) ? [{ id: m.file_id, name: known.get(m.file_id)?.name || "A file" }] : [])];
  const you = m.from === "human" && !m.ping;
  const text = m.ping ? pingWords(m.text) : you ? typedText(m.text) : m.text;
  return (
    <div className={`subx-msg${you ? " you" : ""}`} data-sub-msg={m.id}>
      {you ? <YouAvatar /> : m.ping ? <PingFace ping={m.ping} /> : (
        <Avatar agent={r.agent} size="av--sm" />
      )}
      <div className="subx-bub">
        <b className="who">
          {m.ping ? <PingName ping={m.ping} /> : you ? "You" : threadName(r)} <time>{clock(m.at)}</time>
        </b>
        {text ? you ? <p className="plain">{text}</p> : <Markdown text={text} from={r.id} /> : null}
        {files.length > 0 && (
          <div className="msg-files">
            {files.map((f) => (
              <FileChip key={f.id} f={{ ...f, title: known.get(f.id)?.title || f.name, from: m.from } as Parameters<typeof FileChip>[0]["f"]} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// Who a person's messages go to once you send them on: the thread's agent, by its name; none on a thread of your own.
const agentTo = (t: Thread) => (t.talk ? null : threadLabelled(t) || "the agent");
const mayAct = (t: Thread) => t.mine !== false;
function personLine(x: Sub, t: Thread): string {
  const notes = x.person.notes;
  const held = notes.filter((n) => n.held).length;
  if (held) return held === 1 ? "Held for you" : `${held} held for you`;
  const last = notes.at(-1);
  if (last?.from === "you") return "You replied";
  if (last?.passed) return `Sent to ${agentTo(t) || "the agent"}`;
  if (last?.rejected) return "Rejected";
  return SUB_KINDS.person;
}
// What you do with theirs, said: sent on to the agent, several as one message; rejected, which Undo puts back; or
// deleted for everyone who got one. A message sent can't come back, so that has no Undo.
const peopleAt = (t: Thread) => `/api/threads/${encodeURIComponent(t.id)}/people`;
const countOf = (list: PersonSaid[]) => (list.length > 1 ? ` ${list.length}` : "");
// Which of theirs a button for several takes: the ones you ticked, or all that are held while none is.
const batchOf = (held: PersonSaid[], picked: Record<string, boolean>) => {
  const some = held.filter((n) => picked[n.id]);
  return { list: some.length ? some : held, n: some.length ? String(some.length) : `all ${held.length}` };
};
const pick = (list: PersonSaid[], on: boolean) => usePanes.setState((s) => ({ picked: { ...s.picked, ...Object.fromEntries(list.map((n) => [n.id, on])) } }));
// Those that don't fit in one message go in the next (`rest`), once the agent is done with the first.
async function sendOn(t: Thread, list: PersonSaid[], note = ""): Promise<boolean> {
  let queue = queues(t);
  for (let left = list; left.length; queue = true) {
    const r = await post<{ rest?: string[] }>(`${peopleAt(t)}/pass`, { ids: left.map((n) => n.id), queue, ...(note ? { note } : {}) });
    if (!r.ok) return false;
    const rest = left.filter((n) => r.data.rest?.includes(n.id));
    pick(left.filter((n) => !rest.includes(n)), false);
    left = rest;
  }
  toast(`Sent${countOf(list)} to ${agentTo(t)}.`);
  return true;
}
async function reject(t: Thread, list: PersonSaid[]): Promise<boolean> {
  const ids = list.map((n) => n.id);
  const r = await post(`${peopleAt(t)}/reject`, { ids });
  if (r.ok) {
    pick(list, false);
    toast(`Rejected${countOf(list)}.`, { label: "Undo", run: () => void post(`${peopleAt(t)}/reject`, { ids, undo: true }) });
  }
  return r.ok;
}
async function deleteSaid(t: Thread, n: PersonSaid): Promise<boolean> {
  const r = await post(`${peopleAt(t)}/${encodeURIComponent(n.id)}/delete`, {});
  if (r.ok) toast("Deleted for everyone.");
  return r.ok;
}
// Someone's on a thread of a person's own, a card among its messages: a line with who and what's held, open to all of
// theirs and the box to reply. `start`: whether it starts open; one with a message held for you does anywhere.
export function PersonCard({ parent, x, at, start }: { parent: Thread; x: Sub; at: string; start: boolean }) {
  const open = usePanes((s) => s.open[x.id]) ?? (start || x.state === "needs");
  return (
    <div className="cmt cmt-agent cmt-person">
      <PersonAvatar who={x.person.who} />
      <div className="cmt-wide">
        <div className={`subx${runs(x) ? " is-on" : ""}${open ? " is-open" : ""}`} data-sub-card={x.id}>
          <button className="subx-t" type="button" aria-expanded={open} data-sub-toggle={x.id} onClick={() => usePanes.setState((s) => ({ open: { ...s.open, [x.id]: !open } }))}>
            <span className={`rt-dot rt-dot--${dotOf(x)}`} />
            <b>{x.name}</b>
            <small>{personLine(x, parent)}</small>
            <SubMeta x={x} />
            <Icon name="down" />
          </button>
          {!open && x.result && <p className="subx-res q-clamp">{x.result}</p>}
          {open && (
            <div className="subx-body">
              <PersonConvo parent={parent} x={x} />
              <SubFoot parent={parent} x={x} />
            </div>
          )}
        </div>
        <div className="cmt-meta">
          <span>{clock(at)}</span>
        </div>
      </div>
    </div>
  );
}
// Theirs, yours back, and what you sent on with its agent's answer, in the order they came. A message of theirs held
// for you says so under it, with Send to (the agent gets it as your message, wrapped as theirs) and Reject; with more
// than one held, each has a tick, and both for the ones you ticked (all of them, until you tick one) are at the top.
// Every one held shows, however far back: you don't send one you can't see.
function PersonConvo({ parent, x }: { parent: Thread; x: Sub }) {
  const [all, setAll] = useState(false);
  const p = x.person;
  const to = agentTo(parent);
  const mine = mayAct(parent);
  const known = knownFiles(parent);
  const items = [...p.notes.map((n) => ({ at: n.at, n })), ...(x.said || []).map((m) => ({ at: m.at, m }))].sort((a, b) => a.at.localeCompare(b.at));
  const held = p.notes.filter((n) => n.held);
  const oldest = items.findIndex((it) => "n" in it && it.n.held);
  const from = Math.max(0, items.length - 6);
  const shown = all ? items : items.slice(oldest < 0 ? from : Math.min(from, oldest));
  const several = !!to && mine && held.length > 1;
  // One you sent on says so under it. A card on the feed knows only what's held, so there the message you sent says so.
  const marked = (m: Message) => p.notes.some((n) => n.passed && passedFrom(m.text, p.who, n.text));
  return (
    <div className="subx-chat person-chat">
      {several && <HeldAll t={parent} p={p} held={held} />}
      {items.length > shown.length && (
        <button className="more-c" type="button" data-sub-all={x.id} onClick={() => setAll(true)}>
          View all {items.length} messages
        </button>
      )}
      {shown.map((it) =>
        "n" in it ? (
          <PersonNote key={it.n.id} t={parent} p={p} n={it.n} to={to} mine={mine} several={several} />
        ) : it.m.from === "human" ? (
          <SentOn key={it.m.id} m={it.m} to={to} said={marked(it.m)} />
        ) : (
          <Answer key={it.m.id} m={it.m} r={parent} known={known} />
        ),
      )}
    </div>
  );
}
// Their words as text: no pictures that load from an address they picked.
const theirText = (t: string) => t.replace(/!\[/g, "[");
// Several of theirs at once: the ones you ticked, or all that are held.
function HeldAll({ t, p, held }: { t: Thread; p: Sub["person"]; held: PersonSaid[] }) {
  const [busy, act] = useActing();
  const { list, n } = batchOf(held, usePanes((s) => s.picked));
  return (
    <div className="held-head" data-person-held={p.who}>
      <PersonAvatar who={p.who} />
      <b>{p.name || `@${p.who}`}</b>
      <div className="person-acts">
        <button className="btn btn--sm btn--dark" type="button" disabled={busy} data-person-pass-all onClick={() => act(() => sendOn(t, list))}>
          <Icon name="send" />
          Send {n}
        </button>
        <button className="btn btn--sm btn--line" type="button" disabled={busy} data-person-reject-all onClick={() => act(() => reject(t, list))}>
          Reject {n}
        </button>
      </div>
    </div>
  );
}
// A button's work, one at a time.
function useActing(): [boolean, (run: () => Promise<unknown>) => void] {
  const [busy, setBusy] = useState(false);
  return [busy, (run) => (setBusy(true), void run().finally(() => setBusy(false)))];
}
function PersonNote({ t, p, n, to, mine, several }: { t: Thread; p: Sub["person"]; n: PersonSaid; to: string | null; mine: boolean; several: boolean }) {
  const ticked = usePanes((s) => !!s.picked[n.id]);
  const [busy, act] = useActing();
  const you = n.from === "you";
  return (
    <div className={`subx-msg${you ? " you" : ""}${n.held ? " is-held" : n.rejected ? " is-rejected" : ""}`} data-person-msg={n.id}>
      {you ? <YouAvatar /> : <PersonAvatar who={p.who} />}
      <div className="subx-bub">
        <b className="who">
          {you ? "You" : p.name || `@${p.who}`} <time>{clock(n.at)}</time>
        </b>
        <Markdown text={theirText(n.text)} />
        {n.passed && (
          <p className="held-done is-sent">
            <Icon name="check" />
            Sent to {to || "the agent"} · {clock(n.passed)}
          </p>
        )}
        {n.rejected && (
          <p className="held-done">
            <Icon name="x" />
            Rejected · {clock(n.rejected)}
            {mine && (
              <button type="button" disabled={busy} data-person-delete={n.id} title="Delete for everyone" aria-label="Delete for everyone" onClick={() => act(() => deleteSaid(t, n))}>
                Delete
              </button>
            )}
          </p>
        )}
        {n.held && (
          <div className="person-held">
            {several ? (
              <label className="held-mark">
                <input type="checkbox" checked={ticked} data-person-pick={n.id} aria-label={`Select “${n.text.slice(0, 80)}”`} onChange={(e) => pick([n], e.currentTarget.checked)} />
                <Icon name="hand" />
                Held
              </label>
            ) : (
              <p className="held-mark">
                <Icon name="hand" />
                Held
              </p>
            )}
            {mine && (
              <div className="person-acts">
                {to ? (
                  <>
                    <button className="btn btn--sm btn--dark" type="button" disabled={busy} data-person-pass={n.id} onClick={() => act(() => sendOn(t, [n]))}>
                      <Icon name="send" />
                      Send to {to}
                    </button>
                    <button className="btn btn--sm btn--line" type="button" disabled={busy} data-person-reject={n.id} onClick={() => act(() => reject(t, [n]))}>
                      Reject
                    </button>
                  </>
                ) : (
                  <button className="btn btn--sm btn--line" type="button" disabled={busy} data-person-delete={n.id} title="Delete for everyone" onClick={() => act(() => deleteSaid(t, n))}>
                    Delete
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
// The message you sent on: the note you added; and that you sent one, where theirs isn't there to say so (`said`).
function SentOn({ m, to, said }: { m: Message; to: string | null; said: boolean }) {
  const note = passedNote(m.text);
  if (said && !note) return null;
  return (
    <p className="person-sent" data-sub-msg={m.id}>
      <Icon name="send" />
      <span>
        {said ? "Your note" : `Sent to ${to || "the agent"}`}
        {note ? <>: “{note}”</> : null}
      </span>
      <time>{clock(m.at)}</time>
    </p>
  );
}
// Reply to them: everyone who sees the thread reads it, its agent doesn't. With any of theirs held, what you write can
// go with those (the ones you ticked, or all) to the agent instead, as your note.
function PersonBox({ t, p, held, to }: { t: Thread; p: Sub["person"]; held: PersonSaid[]; to: string | null }) {
  const key = `to:${t.id}:${p.who}`;
  const [text] = useDraft(key);
  const { list, n } = batchOf(held, usePanes((s) => s.picked));
  const latest = p.notes.filter((x) => x.from === "them").at(-1);
  const name = `@${p.who}`;
  return (
    <WordsBox
      className="sub-ask person-box"
      data-person-box={p.who}
      draft={key}
      placeholder={`Reply to ${name}…`}
      label={`Reply to ${name}`}
      to={name}
      send={async (said) => (latest ? post(`${peopleAt(t)}/${encodeURIComponent(latest.id)}/reply`, { text: said }) : { ok: false })}
    >
      {held.length > 0 && to && text.trim() && (
        <p className="person-note-go">
          <button className="btn btn--sm btn--line" type="button" data-person-note onClick={() => void sendWords(key, async (note) => ({ ok: await sendOn(t, list, note) }))}>
            <Icon name="send" />
            {held.length > 1 ? `Send ${n} with this note` : `Send to ${to} with this note`}
          </button>
        </p>
      )}
    </WordsBox>
  );
}

/* ---------- the box ---------- */

// To its parent, about it, as a message from you (which waits for a turn that's running to end): what the box on the page
// of a subagent, a command or a process writes (SubPage), since those hear only from their parent.
// A subagent still running is only reached through its parent, which passes what you wrote on to it (its machine tells
// it which of its subagents are running and how to reach each), so it goes now rather than waiting for the parent's
// turn, and for that subagent, to end. About anything else, it waits for the parent's turn as any message does.
export function SubAsk({ t, x }: { t: Thread; x: Sub }) {
  const what = SUB_KINDS[x.kind].toLowerCase();
  const live = x.kind === "subagent" && runs(x);
  if (live) return <SubBox to={t} id={x.id} wrap={(said) => `For your subagent "${x.title}", which is still running: pass this on to it.\n\n${said}`} queue={false} placeholder={`Write to this subagent through ${threadName(t)}`} />;
  return <SubBox to={t} id={x.id} wrap={(said) => `About your ${what} "${x.title}":\n\n${said}`} placeholder={`Ask ${threadName(t)} about this ${what}`} />;
}

// `queue`: whether it waits for the thread's turn to end; by default, while it works.
function SubBox({ to, id, wrap, queue, placeholder }: { to: Thread; id: string; wrap: (said: string) => string; queue?: boolean; placeholder: string }) {
  const key = `about:${id}`;
  const busy = useSending((x) => !!x[key]);
  const send = (typed?: string) => void sendAbout(to, key, wrap, { queue, typed });
  return (
    <form
      className="cmt-form sub-ask"
      data-sub-ask={id}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <SendBox presets draft={key} stageKey={key} placeholder={placeholder} label={placeholder} onSend={send}>
        <SendButton to={to.label} off={busy} />
      </SendBox>
      <StagedChips draftKey={key} />
    </form>
  );
}
