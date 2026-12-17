// A subthread open in its tab (SubTabs.tsx), in place of its thread's conversation and box: what it's about, and its
// buttons (SubHead); what's in it (SubBody): a subagent's own words with the tool
// steps between them folded, what a command printed, what runs in a process, or a thread of its own's conversation as
// its page has it, its latest messages with its question still open; and its box (SubFoot), which writes to it when it
// takes messages, else to its parent about it. A person's (someone elsewhere who wrote on the thread) is what they wrote
// and what you wrote back, each message of theirs held until you send it on to the agent or take it down, and once sent
// on, the agent's answer; its box replies to them. On a thread of a person's own, theirs is a card among its messages
// (PersonCard).
import { Fragment, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { create } from "zustand";
import { post, query } from "../../lib/api.ts";
import { clock } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import { threadHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { useReadInView } from "../../lib/read.ts";
import { SUB_KINDS, firstPara, hrefOf, runs, saidRuns, talks } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import type { LiveLine, Message, PersonSaid, Question, Step, StepsRead, Thread, ThreadDetail } from "../../lib/types.ts";
import { PING_HEAD } from "../../../plugin/shared/guests.ts";
import { passedFrom } from "../../../plugin/shared/people-said.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { CONVO_PX, Fold } from "../Fold.tsx";
import { Icon } from "../Icon.tsx";
import { enterSends } from "../MsgBox.tsx";
import { Markdown } from "../Markdown.tsx";
import { Since } from "../Time.tsx";
import { AskBlock, InConvo, WaitingElsewhere, waitsElsewhere } from "../post/Ask.tsx";
import { Bubble, typedText } from "./Bubble.tsx";
import { FileChip } from "./FileChip.tsx";
import { GoingOut, StepLi, readGoing, useWorkerSteps, workerGoing } from "./Live.tsx";
import { foldPics, knownFiles } from "./msg-pics.ts";
import { QueueTray, ReplyBox, WaitTray, queues } from "./ReplyBox.tsx";
import { archivable, archiveThread } from "./Actions.tsx";
import { SwitchChips } from "./Switch.tsx";
import { sayToThread } from "./send.ts";
import { BringBack, SubMeta, SubStop, dotOf } from "./Subs.tsx";
import { pickTab } from "./SubTabs.tsx";
import { threadName, threadLabelled, pingFrom } from "../../lib/agents.ts";

// What was read of each thread of its own: its latest messages (`n` of them), and its record in full (`rec`), which its
// box and its model and effort chips read (its row has only what lists read: no rt, effort or picks). What you're
// writing in each bare box, by its subthread, so it's there when you come back to its tab. And the people's cards you
// opened or closed (PersonCard).
interface SideRead {
  v?: string;
  rec?: Thread;
  messages?: Message[];
  earlier?: number;
  live?: LiveLine | null;
  error?: string | null;
}
const usePanes = create<{ open: Record<string, boolean>; side: Record<string, SideRead>; n: Record<string, number>; drafts: Record<string, string> }>(() => ({ open: {}, side: {}, n: {}, drafts: {} }));
const panes = usePanes.getState;

// The questions a thread of its own has open, which its tab answers in place.
const NO_QS: Question[] = [];
function useOpenQs(id: string | undefined): Question[] {
  const all = useApp((st) => st.data?.questions);
  return id && all ? all.filter((q) => q.post === id && !q.answered) : NO_QS;
}

// Over what's in it: what it's about (its tab has only its name), and how long it's run or how it ended. Under that, its
// buttons, as the thread's own tab has that one's, but only what a subthread takes: Watch (its page), Stop while it runs,
// and, on a thread of its own, Archive. Not Pin or Hide, which say where a thread's card goes in the feed: a subthread
// has none there. Archived, it's a line in the conversation, so its tab closes.
export function SubHead({ parent, x }: { parent: Thread; x: Sub }) {
  if (x.person) return null;
  const href = x.can.open ? hrefOf(parent.id, x) : null;
  const own = x.can.open === "thread" && x.thread && archivable(x.thread) ? x.thread : null;
  return (
    <>
      <div className="spane-h" data-sub-head={x.id}>
        {x.thread && x.title === x.name ? null : <b>{x.title}</b>}
        <SubMeta x={x} />
      </div>
      {(href || own || (x.can.stop && runs(x))) && (
        <div className="post-acts" data-sub-acts={x.id}>
          {href && (
            <a href={href}>
              <Icon name="eye" />
              Watch
            </a>
          )}
          <SubStop parent={parent} x={x} as="act" />
          {own && (
            <button
              type="button"
              data-flag="archived"
              className={own.archived ? "is-on" : ""}
              onClick={async () => {
                const on = !own.archived;
                if ((await archiveThread(own.id, on, true)) && on) pickTab(parent.id, "");
              }}
            >
              <Icon name="archive" />
              {own.archived ? "Unarchive" : "Archive"}
            </button>
          )}
        </div>
      )}
    </>
  );
}

// What's in it. `whole`: a thread of its own's latest hundred messages, as the Workbench shows a thread; else its last
// three under View all, as a thread's page does. `card`: on a feed card, folded from its end as that card's own are.
export function SubBody({ parent, x, whole = false, card = false }: { parent: Thread; x: Sub; whole?: boolean; card?: boolean }) {
  const thread = !!x.thread && x.can.open === "thread";
  if (thread) return <ThreadConvo key={x.id} parent={parent} x={x} whole={whole} card={card} />;
  const body = x.worker ? (
    <SubSaid t={parent} x={x} />
  ) : x.person ? (
    <PersonConvo parent={parent} x={x} />
  ) : x.going ? (
    <SubOutput t={parent} x={x} />
  ) : x.left ? (
    <div className="wk-out">
      <div className="wk-out-box">
        <pre>{x.left.now}</pre>
      </div>
    </div>
  ) : runs(x) ? (
    <p className="wk-note muted">{x.now || "Starting…"}</p>
  ) : null;
  return (
    <InFold x={x} card={card}>
      <div className="spane-b">{body}</div>
      {x.result && !x.person && <p className={`spane-res${x.state === "failed" ? " err" : ""}`}>{x.result}</p>}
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

// The box under it: the one its own page has, for a thread of its own; a reply to a person; else one that writes to its
// parent about it. None where it takes no messages.
export function SubFoot({ parent, x }: { parent: Thread; x: Sub }) {
  if (x.person) return mayAct(parent) ? <PersonBox t={parent} p={x.person} held={x.person.notes.filter((n) => n.held)} to={agentTo(parent)} /> : null;
  if (x.can.say === "direct") return <SideBox r={x.thread} name={x.name} />;
  return x.can.say === "parent" && parent.mine !== false ? <SubAsk t={parent} x={x} /> : null;
}

/* ---------- a subagent: its words, with the steps between them folded ---------- */

function SubSaid({ t, x }: { t: Thread; x: Sub }) {
  const w = x.worker;
  const got = useWorkerSteps(t, w, w.n != null);
  if (w.n == null) return <p className="muted sub-note">The steps aren't kept where agentbook can read them.{x.now ? ` It's on: ${x.now}` : ""}</p>;
  return <SaidSteps x={x} got={got} going={workerGoing(w)} thread={t.id} />;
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
  if (!g.out) return <p className="muted sub-note">The machine can't read what it prints.</p>;
  return <GoingOut s={t} g={g} />;
}

/* ---------- a thread of its own: its latest messages, its question, what it's on ---------- */

const MSGS_SHOWN = 3;
const MSGS_MOST = 200; // as many as q/thread gives at once
// Its latest messages, read when its tab opens, and again when its row says it wrote or changed.
function useSideRead(r: Thread, least: number): SideRead | undefined {
  const n = usePanes((s) => Math.max(least, s.n[r.id] || 0));
  const v = `${n}|${typeof r.messages === "number" ? r.messages : ""}|${r.updated || ""}|${!!r.busy}|${r.effective || ""}`;
  useEffect(() => {
    if (panes().side[r.id]?.v === v) return;
    const put = (x: SideRead) => usePanes.setState((s) => ({ side: { ...s.side, [r.id]: x } }));
    put({ ...panes().side[r.id], v });
    query("/api/q/thread/:id", { id: r.id, n }).then((q) => {
      const was = panes().side[r.id];
      if (was?.v !== v) return;
      put(q ? { v, rec: q.records[q.thread] as Thread, messages: q.messages.map((k) => q.records[k] as Message), earlier: q.earlier || 0, live: q.live || null } : { ...was, error: was?.messages ? null : "Couldn't read the messages." });
    });
  }, [r.id, v]);
  return usePanes((s) => s.side[r.id]);
}

// Its conversation, as its own page has it: its messages, its questions answered in place, what it's on while it works,
// what waits to go in, and Bring back. A guest's are what its parent's conversation has of it until they're read.
function ThreadConvo({ parent, x, whole, card }: { parent: Thread; x: Sub; whole: boolean; card: boolean }) {
  const r = x.thread;
  const read = useSideRead(r, whole ? 100 : MSGS_SHOWN);
  const all = usePanes((s) => whole || !!s.n[r.id]);
  const qs = useOpenQs(r.id);
  useReadInView(card ? null : r.id, !!r.unread);
  if (!read?.messages && !x.said?.length) return <p className="wk-note muted">{read?.error || "Reading the messages…"}</p>;
  const s = { ...(read?.rec || r), ...r } as Thread;
  const own = read?.messages || x.said;
  const said = foldPics(own.filter((m) => !m.queued && !m.poll), knownFiles(s));
  const shown = all ? said : said.slice(-MSGS_SHOWN);
  const hidden = (read?.earlier || 0) + said.length - shown.length;
  const total = Math.max(typeof r.messages === "number" ? r.messages : 0, hidden + shown.length);
  const words = `View all ${total} messages`;
  const more =
    hidden <= 0 ? null : all ? (
      <a className="more-c" href={threadHref(r.id, "messages=all")}>
        {words}
      </a>
    ) : (
      <button className="more-c" type="button" data-sub-all={r.id} onClick={() => usePanes.setState((st) => ({ n: { ...st.n, [r.id]: MSGS_MOST } }))}>
        {words}
      </button>
    );
  const step = read?.live?.step;
  const back = x.can.back;
  return (
    <>
      <InFold x={x} card={card} top={more}>
        {shown.map((m, i) => (
          <Bubble key={m.id} m={m} s={read?.messages ? s : parent} last={i === shown.length - 1} quick={i === shown.length - 1} card={card} tab />
        ))}
        {!shown.length && !runs(x) && !qs.length && <p className="wk-note muted">No messages yet.</p>}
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
      {x.state === "running" && (
        <div className="cmt cmt-now" data-sub-now={x.id}>
          <Avatar agent={r.agent} size="av--sm" />
          <div className="live">
            <i className="pulse" />
            <b>{(step && (step.kind === "say" ? firstPara(step.text) : step.title)) || "Working"}</b>
            {step?.at && !step.done && <Since since={step.at} />}
          </div>
        </div>
      )}
      <WaitTray s={s} list={s.waiting} compact={card} />
      <QueueTray s={s} queue={own.filter((m) => m.queued)} compact={card} />
    </>
  );
}

// A thread of its own's box: the one on its page, with its model, effort and mode under it, once its tab has read its
// record (its row, which changes live, over it). A pick bumps its row, so the tab reads it again and the chips say so.
function SideBox({ r, name }: { r: Thread; name: string }) {
  const rec = usePanes((st) => st.side[r.id]?.rec);
  if (!rec) return null;
  const s = { ...rec, ...r } as Thread;
  return (
    <>
      <ReplyBox s={s} name={name} />
      <SwitchChips s={s} />
    </>
  );
}

/* ---------- a person's: what they wrote, held for you, and what you wrote back ---------- */

// Its agent's answer to one you sent on, beside theirs: what it said, its files, when. `known`: the files the thread's
// page knows of, for their names.
function Answer({ m, r, known }: { m: Message; r: Thread; known: Map<string, { name?: string; title?: string }> }) {
  const files = [...(m.files || []), ...(m.file_id && !m.files?.some((f) => f.id === m.file_id) ? [{ id: m.file_id, name: known.get(m.file_id)?.name || "A file" }] : [])];
  const you = m.from === "human" && !m.ping;
  const text = m.ping ? String(m.text || "").replace(PING_HEAD, "") : you ? typedText(m.text) : m.text;
  return (
    <div className={`subx-msg${you ? " you" : ""}`} data-sub-msg={m.id}>
      {you ? <YouAvatar /> : m.ping ? (
        <span className="av av--sm av--rt">
          <Icon name="send" />
        </span>
      ) : (
        <Avatar agent={r.agent} size="av--sm" />
      )}
      <div className="subx-bub">
        <b className="who">
          {m.ping ? `${pingFrom(m.ping)} → ${threadName(r)}` : you ? "You" : threadName(r)} <time>{clock(m.at)}</time>
        </b>
        {text ? you || m.ping ? <p className="plain">{text}</p> : <Markdown text={text} from={r.id} /> : null}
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
const agentTo = (t: Thread) => (t.talk ? null : threadLabelled(t) || "its agent");
const mayAct = (t: Thread) => t.mine !== false;
function personLine(x: Sub, t: Thread): string {
  const notes = x.person.notes;
  const held = notes.filter((n) => n.held).length;
  if (held) return held === 1 ? "Held for you" : `${held} held for you`;
  const last = notes.at(-1);
  if (last?.from === "you") return "You replied";
  if (last?.passed) return `Sent to ${agentTo(t) || "its agent"}`;
  return SUB_KINDS.person;
}
// What you did with one, said: it goes to everyone who got it once taken down; it goes to the agent once sent on.
async function personAct(t: Thread, n: PersonSaid, what: "pass" | "delete", body: Record<string, unknown> = {}): Promise<boolean> {
  const r = await post(`/api/threads/${encodeURIComponent(t.id)}/people/${encodeURIComponent(n.id)}/${what}`, body);
  if (!r.ok) return false;
  toast(what === "pass" ? `Sent to ${agentTo(t)}.` : "Taken down.");
  return true;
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
// for you says so under it, with Send to (the agent gets it as your message, wrapped as theirs) and Dismiss.
function PersonConvo({ parent, x }: { parent: Thread; x: Sub }) {
  const [all, setAll] = useState(false);
  const p = x.person;
  const to = agentTo(parent);
  const mine = mayAct(parent);
  const known = knownFiles(parent, Array.isArray((parent as ThreadDetail).files) ? (parent as ThreadDetail).files : null);
  const items = [...p.notes.map((n) => ({ at: n.at, n })), ...(x.said || []).map((m) => ({ at: m.at, m }))].sort((a, b) => a.at.localeCompare(b.at));
  const shown = all ? items : items.slice(-6);
  // One you sent on whose message is in the card says so there, with your note: not under theirs too.
  const sent = new Set(p.notes.filter((n) => n.passed && (x.said || []).some((m) => m.from === "human" && passedFrom(m.text, p.who, n.text))).map((n) => n.id));
  return (
    <div className="subx-chat person-chat">
      {items.length > shown.length && (
        <button className="more-c" type="button" data-sub-all={x.id} onClick={() => setAll(true)}>
          View all {items.length} messages
        </button>
      )}
      {shown.map((it) =>
        "n" in it ? (
          <PersonNote key={it.n.id} t={parent} p={p} n={it.n} to={to} mine={mine} sentBelow={sent.has(it.n.id)} />
        ) : it.m.from === "human" ? (
          <SentOn key={it.m.id} m={it.m} to={to} />
        ) : (
          <Answer key={it.m.id} m={it.m} r={parent} known={known} />
        ),
      )}
    </div>
  );
}
// Their words as text: no pictures that load from an address they picked.
const theirText = (t: string) => t.replace(/!\[/g, "[");
function PersonNote({ t, p, n, to, mine, sentBelow }: { t: Thread; p: Sub["person"]; n: PersonSaid; to: string | null; mine: boolean; sentBelow: boolean }) {
  const [busy, setBusy] = useState(false);
  const you = n.from === "you";
  const act = async (what: "pass" | "delete") => {
    setBusy(true);
    await personAct(t, n, what, what === "pass" ? { queue: queues(t) } : {});
    setBusy(false);
  };
  return (
    <div className={`subx-msg${you ? " you" : ""}${n.held ? " is-held" : ""}`} data-person-msg={n.id}>
      {you ? <YouAvatar /> : <PersonAvatar who={p.who} />}
      <div className="subx-bub">
        <b className="who">
          {you ? "You" : p.name || `@${p.who}`} <time>{clock(n.at)}</time>
        </b>
        <Markdown text={theirText(n.text)} />
        {n.passed && !sentBelow && <p className="person-state">Sent to {to || "its agent"} · {clock(n.passed)}</p>}
        {n.held && (
          <div className="person-held">
            <p>
              <Icon name="hand" />
              {to ? `Held: ${to} hasn't seen this.` : "Held for you."}
            </p>
            {mine && (
              <div className="person-acts">
                {to && (
                  <button className="btn btn--sm" type="button" disabled={busy} data-person-pass={n.id} title={`${to} gets it as your next message, quoted as @${p.who}'s`} onClick={() => act("pass")}>
                    <Icon name="send" />
                    Send to {to}
                  </button>
                )}
                <button className="btn btn--sm btn--line" type="button" disabled={busy} data-person-dismiss={n.id} title="Deletes this message for everyone who got one" onClick={() => act("delete")}>
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
// The message you sent on, which quotes theirs above it: a line saying so, with the note you added.
function SentOn({ m, to }: { m: Message; to: string | null }) {
  const note = String(m.text || "").split(/\n\n/).slice(1).join("\n\n").replace(/^[^\n]*? adds: /, "").trim();
  return (
    <p className="person-sent" data-sub-msg={m.id}>
      <Icon name="send" />
      <span>
        Sent to {to || "the agent"}
        {note ? <>: “{note}”</> : null}
      </span>
      <time>{clock(m.at)}</time>
    </p>
  );
}
// Reply to them: everyone who sees the thread reads it, its agent doesn't. With one of theirs held, what you write can
// go with it to the agent instead, as your note.
function PersonBox({ t, p, held, to }: { t: Thread; p: Sub["person"]; held: PersonSaid[]; to: string | null }) {
  const key = `${t.id}:${p.who}`;
  const text = usePanes((s) => s.drafts[key]) || "";
  const setText = (v: string) => usePanes.setState((s) => ({ drafts: { ...s.drafts, [key]: v } }));
  const [sending, setSending] = useState(false);
  const latest = p.notes.filter((n) => n.from === "them").at(-1);
  const name = `@${p.who}`;
  const reply = async () => {
    const said = text.trim();
    if (!said || sending || !latest) return;
    setSending(true);
    const r = await post(`/api/threads/${encodeURIComponent(t.id)}/people/${encodeURIComponent(latest.id)}/reply`, { text: said });
    setSending(false);
    if (r.ok) setText("");
  };
  const withNote = async () => {
    const n = held.at(-1);
    if (!n || sending) return;
    setSending(true);
    const ok = await personAct(t, n, "pass", { note: text.trim(), queue: queues(t) });
    setSending(false);
    if (ok) setText("");
  };
  return (
    <form
      className="cmt-form sub-ask person-box"
      data-person-box={p.who}
      onSubmit={(e) => {
        e.preventDefault();
        void reply();
      }}
    >
      <div className="cmt-in">
        <YouAvatar />
        <div className="text-box">
          <textarea
            rows={1}
            value={text}
            placeholder={`Reply to ${name}`}
            aria-label={`Reply to ${name}`}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && enterSends(e)) {
                e.preventDefault();
                void reply();
              }
            }}
          />
          <button className="btn btn--dark reply-send" type="submit" aria-label={`Reply to ${name}`} title={`Reply to ${name}: everyone who sees this thread reads it, ${to || "the agent"} doesn't`} disabled={!text.trim() || sending}>
            <Icon name="arrowUp" />
          </button>
        </div>
      </div>
      {held.length > 0 && to && text.trim() && (
        <p className="person-note-go">
          <button className="btn btn--sm btn--line" type="button" disabled={sending} data-person-note onClick={() => void withNote()}>
            <Icon name="send" />
            Send to {to} with this note
          </button>
        </p>
      )}
    </form>
  );
}

/* ---------- the box ---------- */

// To its parent, about it, as a message from you (which waits for a turn that's running to end): what the box under
// a subagent, a command or a process writes, since those hear only from their parent.
// A subagent still running is only reached through its parent, which passes what you wrote on to it (its machine tells
// it which of its subagents are running and how to reach each), so it goes now rather than waiting for the parent's
// turn, and for that subagent, to end. About anything else, it waits for the parent's turn as any message does.
export function SubAsk({ t, x, note = false }: { t: Thread; x: Sub; note?: boolean }) {
  const what = SUB_KINDS[x.kind].toLowerCase();
  const live = x.kind === "subagent" && runs(x);
  if (live) return <SubBox to={t} label={t.label} id={x.id} wrap={(said) => `For your subagent "${x.title}", which is still running: pass this on to it.\n\n${said}`} queue={false} placeholder="Write to this subagent" note={note ? `Goes to ${threadName(t)} now, which passes it on to this subagent.` : null} />;
  return <SubBox to={t} label={t.label} id={x.id} wrap={(said) => `About your ${what} "${x.title}":\n\n${said}`} placeholder={`Ask ${t.label} about this ${what}`} note={note ? `Goes to ${t.label}, quoting this ${what}.` : null} />;
}

// `queue`: whether it waits for the thread's turn to end; by default, while it works.
export function SubBox({ to, label, id, wrap = (said) => said, queue, placeholder, note = null }: { to: Thread; label: string; id?: string; wrap?: (said: string) => string; queue?: boolean; placeholder: string; note?: string | null }) {
  const key = id || to.id;
  const text = usePanes((s) => s.drafts[key]) || "";
  const setText = (v: string) => usePanes.setState((s) => ({ drafts: { ...s.drafts, [key]: v } }));
  const [sending, setSending] = useState(false);
  const send = async () => {
    const said = text.trim();
    if (!said || sending) return;
    setSending(true);
    const r = await sayToThread(to.id, wrap(said), { queue: queue ?? queues(to), own: said });
    setSending(false);
    if (r.ok) setText("");
  };
  return (
    <form
      className="cmt-form sub-ask"
      data-sub-ask={key}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="cmt-in">
        <YouAvatar />
        <div className="text-box">
          <textarea
            rows={1}
            value={text}
            placeholder={placeholder}
            aria-label={placeholder}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              // Enter sends, but on a phone or a tablet it's a new line, as Shift+Enter is.
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && enterSends(e)) {
                e.preventDefault();
                void send();
              }
            }}
          />
          <button className="btn btn--dark reply-send" type="submit" aria-label={`Send to ${label}`} title={`Send to ${label}`} disabled={!text.trim() || sending}>
            <Icon name="arrowUp" />
          </button>
        </div>
      </div>
      {note && <p className="sub-ask-note muted">{note}</p>}
    </form>
  );
}
