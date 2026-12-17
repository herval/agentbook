// A subthread in the conversation (SubMarks, SideMark), as a card that opens in place, so what it's doing and what it
// said read there without its own page. Open, it has a subagent's own words with the tool steps between them folded,
// what a command printed, what runs in a process, or a thread of its own's latest messages (a guest's: what it said
// in the conversation, and what you said to it) with its question still open; and the box, which writes to it when
// it takes messages, else to its parent about it. A thread of its own's starts open while it's going or has the latest
// message (startsOpen), as does one with a question for you; the rest start closed, a line with its state, Stop while it runs and how it ended, and a click opens them. Its
// own page (SubPage, or a thread's) is a link away for all of it. A person's card (someone elsewhere who wrote on the
// thread) is what they wrote and what you wrote back, each message of theirs held until you send it on to the agent or
// take it down, and once sent on, the agent's answer; its box replies to them.
import { useEffect, useState } from "react";
import { create } from "zustand";
import { post, query } from "../../lib/api.ts";
import { clock } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import { threadHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { SUB_KINDS, firstPara, fullName, hrefOf, runs, saidRuns, settledAt, subLine, talks } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import type { LiveLine, Message, PersonSaid, Question, Step, StepsRead, Thread, ThreadDetail } from "../../lib/types.ts";
import { PING_HEAD } from "../../../plugin/shared/guests.ts";
import { passedFrom } from "../../../plugin/shared/people-said.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { enterSends } from "../MsgBox.tsx";
import { Markdown } from "../Markdown.tsx";
import { Since } from "../Time.tsx";
import { AskBlock } from "../post/Ask.tsx";
import { typedText } from "./Bubble.tsx";
import { FileChip } from "./FileChip.tsx";
import { GoingOut, StepLi, readGoing, useWorkerSteps, workerGoing } from "./Live.tsx";
import { knownFiles } from "./msg-pics.ts";
import { ReplyBox, queues } from "./ReplyBox.tsx";
import { SwitchChips } from "./Switch.tsx";
import { sayToThread } from "./send.ts";
import { BringBack, SubMeta, SubStop, dotOf } from "./Subs.tsx";
import { threadName, threadLabelled, pingFrom } from "../../lib/agents.ts";

// Which cards you opened or closed (the rest are as they start), and what was read of each thread of its own: its
// latest messages, and its record in full (`rec`), which its box and its model and effort chips read (its row has only
// what lists read: no rt, effort or picks). And what you're writing in each bare box, by its subthread, so a card that
// moves as it's over (settledAt) keeps it.
interface SideRead {
  v?: string;
  rec?: Thread;
  messages?: Message[];
  earlier?: number;
  live?: LiveLine | null;
  error?: string | null;
}
const useCards = create<{ open: Record<string, boolean>; side: Record<string, SideRead>; drafts: Record<string, string> }>(() => ({ open: {}, side: {}, drafts: {} }));
const cards = useCards.getState;
const setOpen = (id: string, on: boolean) => useCards.setState((s) => ({ open: { ...s.open, [id]: on } }));

// From a row in the Subthreads dock or the side column: its card, opened, in view. False when it has none on screen,
// for its row to open its page instead.
export function openSubCard(id: string): boolean {
  const el = document.querySelector<HTMLElement>(`[data-sub-card="${CSS.escape(id)}"]`);
  if (!el) return false;
  setOpen(id, true);
  requestAnimationFrame(() => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  return true;
}

// Its line on the card, by its name: its kind, and what it's on while it runs (when what it's on isn't under it), or
// that a thread of its own replied. How it ended is beside it (SubMeta), and under it.
function lineOf(x: Sub, open: boolean, parent: Thread): string {
  if (x.person) return personLine(x, parent);
  const kind = SUB_KINDS[x.kind];
  const replied = x.kind === "guest" ? !!x.result : !!x.thread?.reply;
  const say = runs(x) ? (open && x.state !== "starting" ? null : subLine(x)) : replied && x.state === "idle" ? "Replied" : null;
  return say && say !== kind ? `${kind} · ${say}` : kind;
}

// The questions a thread of its own has open, which its card answers in place.
const NO_QS: Question[] = [];
function useOpenQs(id: string | undefined): Question[] {
  const all = useApp((st) => st.data?.questions);
  return id && all ? all.filter((q) => q.post === id && !q.answered) : NO_QS;
}

// `skip`: what you sent on the side, shown over it already, which its thread starts with. `start`: whether it starts
// open (else a thread of its own's does). Started open, it stays open while it's on screen, so its parent's next
// message doesn't fold what you're reading, or writing in its box. Archived, it folds, unless you opened it yourself.
export function SubCard({ parent, x, skip, start }: { parent: Thread; x: Sub; skip?: string; start?: boolean }) {
  const asks = useOpenQs(x.thread?.id);
  const starts = start ?? talks(x);
  const [began, setBegan] = useState(starts);
  if (starts && !began) setBegan(true);
  // A person's with a message held for you starts open, even on a card.
  const open = useCards((s) => s.open[x.id]) ?? (asks.length > 0 || (x.person && x.state === "needs") || starts || (began && !settledAt(x)));
  const href = x.can.open ? hrefOf(parent.id, x) : null;
  const toggle = () => setOpen(x.id, !open);
  return (
    <div className={`subx${runs(x) ? " is-on" : ""}${open ? " is-open" : ""}`} data-sub-card={x.id}>
      <div className="subx-h">
        <button className="subx-t" type="button" aria-expanded={open} data-sub-toggle={x.id} onClick={toggle} title={open ? "Close it" : "Open it here"}>
          <span className={`rt-dot rt-dot--${dotOf(x)}`} />
          <b title={fullName(x)}>{x.name}</b>
          <small>{lineOf(x, open, parent)}</small>
          <SubMeta x={x} />
        </button>
        <SubStop parent={parent} x={x} big={open} />
        {href && (
          <a className="subx-open btn btn--ic btn--sm" href={href} title={x.thread ? `Open ${x.name}` : "Open it on its own page"} aria-label="Open it on its own page">
            <Icon name="external" />
          </a>
        )}
        <button className="subx-chev" type="button" tabIndex={-1} aria-hidden="true" onClick={toggle}>
          <Icon name="down" />
        </button>
      </div>
      {!open && !runs(x) && x.result && <p className={`subx-res q-clamp${x.state === "failed" ? " err" : ""}`}>{x.result}</p>}
      {open && <SubOpen parent={parent} x={x} skip={skip} />}
    </div>
  );
}

function SubOpen({ parent, x, skip }: { parent: Thread; x: Sub; skip?: string }) {
  const toParent = x.can.say === "parent" && parent.mine !== false;
  return (
    <div className="subx-body">
      {x.worker ? (
        <SubSaid t={parent} x={x} />
      ) : x.kind === "guest" ? (
        <GuestConvo parent={parent} x={x} />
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
      ) : x.thread ? (
        <SideConvo x={x} skip={skip} />
      ) : null}
      {!x.thread && !x.person && x.result && runs(x) && <p className="subx-res">{x.result}</p>}
      {toParent && <SubAsk t={parent} x={x} compact />}
      {x.thread && x.can.say === "direct" && (x.kind === "guest" ? <SubBox to={x.thread} label={x.name} placeholder={`Write to ${x.name}`} compact /> : <SideBox r={x.thread} />)}
      {x.can.back && (
        <div className="st-acts">
          <BringBack parent={parent} x={x} />
        </div>
      )}
    </div>
  );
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
  if (!got?.steps) return <p className="wk-note muted">{got?.error || "Reading its steps…"}</p>;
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
            Show what it did earlier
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

// Its latest messages, read when its card opens, and again when its row says it wrote or changed.
function useSideRead(r: Thread): SideRead | undefined {
  const v = `${typeof r.messages === "number" ? r.messages : ""}|${r.updated || ""}|${!!r.busy}|${r.effective || ""}`;
  useEffect(() => {
    if (cards().side[r.id]?.v === v) return;
    const put = (x: SideRead) => useCards.setState((s) => ({ side: { ...s.side, [r.id]: x } }));
    put({ ...cards().side[r.id], v });
    query("/api/q/thread/:id", { id: r.id, n: 3 }).then((q) => {
      const was = cards().side[r.id];
      if (was?.v !== v) return;
      put(q ? { v, rec: q.records[q.thread] as Thread, messages: q.messages.map((k) => q.records[k] as Message), earlier: q.earlier || 0, live: q.live || null } : { ...was, error: was?.messages ? null : "Couldn't read its messages." });
    });
  }, [r.id, v]);
  return useCards((s) => s.side[r.id]);
}

const MSGS_SHOWN = 3;
function SideConvo({ x, skip }: { x: Sub; skip?: string }) {
  const r = x.thread;
  const read = useSideRead(r);
  const qs = useOpenQs(r.id);
  if (!read?.messages) return <p className="wk-note muted">{read?.error || "Reading its messages…"}</p>;
  // What you sent on the side starts it, and shows over its card already.
  const said = read.messages.filter((m) => !m.queued && !m.poll && !(m.from === "human" && skip && m.text.trim() === skip.trim()));
  const shown = said.slice(-MSGS_SHOWN);
  const total = typeof r.messages === "number" ? r.messages : 0;
  const hidden = (read.earlier || 0) + said.length - shown.length;
  const working = runs(x) && x.state !== "needs";
  const step = read.live?.step;
  return (
    <div className="subx-chat">
      {hidden > 0 && (
        <a className="more-c" href={threadHref(r.id)} data-sub-all={r.id}>
          View all {total || hidden + shown.length} messages
        </a>
      )}
      {shown.map((m, i) => (
        <SideMsg key={m.id} m={m} r={r} old={i < shown.length - 1} />
      ))}
      {!shown.length && !working && !qs.length && <p className="wk-note muted">No messages yet.</p>}
      <ChatTail qs={qs} working={working} step={read.live?.step} />
    </div>
  );
}

// A thread of its own's box: the one on its page, with its model, effort and mode under it, once its card has read its
// record (its row, which changes live, over it). A pick bumps its row, so the card reads it again and the chips say so.
function SideBox({ r }: { r: Thread }) {
  const rec = useCards((st) => st.side[r.id]?.rec);
  if (!rec) return null;
  const s = { ...rec, ...r } as Thread;
  return (
    <div className="comments subx-reply">
      <ReplyBox s={s} />
      <SwitchChips s={s} />
    </div>
  );
}

// A guest's: what you said to it and what it said, which its parent's conversation has (its latest few; the rest a
// click away, here), its question still open, and what it's on while it works.
function GuestConvo({ parent, x }: { parent: Thread; x: Sub }) {
  const [all, setAll] = useState(false);
  const r = x.thread;
  const qs = useOpenQs(r.id);
  const said = x.said || [];
  const shown = all ? said : said.slice(-MSGS_SHOWN);
  const known = knownFiles(parent, Array.isArray((parent as ThreadDetail).files) ? (parent as ThreadDetail).files : null);
  const working = runs(x) && x.state !== "needs" && x.state !== "starting";
  return (
    <div className="subx-chat">
      {said.length > shown.length && (
        <button className="more-c" type="button" data-sub-all={r.id} onClick={() => setAll(true)}>
          View all {said.length} messages
        </button>
      )}
      {shown.map((m, i) => (
        <SideMsg key={m.id} m={m} r={r} old={!all && i < shown.length - 1} known={known} />
      ))}
      {x.state === "starting" && <p className="wk-note muted">{x.now || "Starting…"}</p>}
      {!shown.length && !working && !qs.length && x.state !== "starting" && <p className="wk-note muted">No messages yet.</p>}
      <ChatTail qs={qs} working={working} step={r.live?.step} />
    </div>
  );
}

// Under a thread of its own's messages: its questions still open, answered in place, and what it's on while it works.
function ChatTail({ qs, working, step }: { qs: Question[]; working: boolean; step?: LiveLine["step"] | null }) {
  return (
    <>
      {qs.map((q) => (
        <AskBlock key={q.id} q={q} />
      ))}
      {working && (
        <p className="subx-now">
          <i className="pulse" />
          <span>{step ? (step.kind === "say" ? firstPara(step.text) : step.title) || "Working" : "Working"}</span>
          {step?.at && <Since since={step.at} />}
        </p>
      )}
    </>
  );
}

// One of its messages, small: who (a ping, from whom), what (the older ones cut to a few lines, whole on a click),
// its files, when. `known`: the files its parent's page knows of, for their names.
function SideMsg({ m, r, old, known }: { m: Message; r: Thread; old: boolean; known?: Map<string, { name?: string; title?: string }> }) {
  const [whole, setWhole] = useState(false);
  const you = m.from === "human" && !m.ping;
  const cut = old && !whole;
  const files = [...(m.files || []), ...(m.file_id && !m.files?.some((f) => f.id === m.file_id) ? [{ id: m.file_id, name: known?.get(m.file_id)?.name || "A file" }] : [])];
  const text = m.ping ? String(m.text || "").replace(PING_HEAD, "") : you ? typedText(m.text) : m.text;
  return (
    <div className={`subx-msg${you ? " you" : ""}${cut ? " is-old" : ""}`} data-sub-msg={m.id}>
      {you ? <YouAvatar /> : m.ping ? (
        <span className="av av--sm av--rt">
          <Icon name="send" />
        </span>
      ) : (
        <Avatar agent={r.agent} size="av--sm" />
      )}
      <div className="subx-bub" onClick={cut ? () => setWhole(true) : undefined} title={cut ? "Show all of it" : undefined}>
        <b className="who">
          {m.ping ? `${pingFrom(m.ping)} → ${threadName(r)}` : you ? "You" : threadName(r)} <time>{clock(m.at)}</time>
        </b>
        {text ? you || m.ping ? <p className="plain">{text}</p> : <Markdown text={text} from={r.id} /> : null}
        {files.length > 0 && (
          <div className="msg-files">
            {files.map((f) => (
              <FileChip key={f.id} f={{ ...f, title: known?.get(f.id)?.title || f.name, from: m.from } as Parameters<typeof FileChip>[0]["f"]} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- a person's: what they wrote, held for you, and what you wrote back ---------- */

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
  const held = p.notes.filter((n) => n.held);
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
          <SideMsg key={it.m.id} m={it.m} r={parent} old={false} known={known} />
        ),
      )}
      {mine && <PersonBox t={parent} p={p} held={held} to={to} />}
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
                <button className="btn btn--sm btn--line" type="button" disabled={busy} data-person-dismiss={n.id} title="Take it down: it goes from everyone who got it" onClick={() => act("delete")}>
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
        You sent it to {to || "its agent"}
        {note ? <>: “{note}”</> : null}
      </span>
      <time>{clock(m.at)}</time>
    </p>
  );
}
// Reply to them: everyone who sees the thread reads it, its agent doesn't. With one of theirs held, what you write can
// go with it to the agent instead, as your note.
function PersonBox({ t, p, held, to }: { t: Thread; p: Sub["person"]; held: PersonSaid[]; to: string | null }) {
  const [text, setText] = useState("");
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
  const placeholder = held.length && to ? `Reply to ${name}, or write a note for ${to}` : `Reply to ${name}`;
  return (
    <form
      className="cmt-form sub-ask subx-box person-box"
      data-person-box={p.who}
      onSubmit={(e) => {
        e.preventDefault();
        void reply();
      }}
    >
      <div className="cmt-in">
        <div className="text-box">
          <textarea
            rows={1}
            value={text}
            placeholder={placeholder}
            aria-label={placeholder}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && enterSends(e)) {
                e.preventDefault();
                void reply();
              }
            }}
          />
          <button className="btn btn--dark reply-send" type="submit" aria-label={`Reply to ${name}`} title={`Reply to ${name}: everyone who sees this thread reads it, ${to || "its agent"} doesn't`} disabled={!text.trim() || sending}>
            <Icon name="arrowUp" />
          </button>
        </div>
      </div>
      {held.length > 0 && to && text.trim() && (
        <p className="person-note-go">
          <button className="btn btn--sm btn--line" type="button" disabled={sending} data-person-note onClick={() => void withNote()}>
            <Icon name="send" />
            Send it to {to} with this note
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
export function SubAsk({ t, x, compact = false }: { t: Thread; x: Sub; compact?: boolean }) {
  const what = SUB_KINDS[x.kind].toLowerCase();
  const live = x.kind === "subagent" && runs(x);
  if (live) return <SubBox to={t} label={t.label} id={x.id} wrap={(said) => `For your subagent "${x.title}", which is still running: pass this on to it.\n\n${said}`} queue={false} placeholder={`Write to this subagent, through ${threadName(t)}`} note={compact ? null : `Goes to ${threadName(t)} now, which passes it on to this subagent.`} compact={compact} />;
  return <SubBox to={t} label={t.label} id={x.id} wrap={(said) => `About your ${what} "${x.title}":\n\n${said}`} placeholder={`Ask ${t.label} about this ${what}`} note={compact ? null : `Goes to ${t.label}, quoting this ${what}.`} compact={compact} />;
}

// `queue`: whether it waits for the thread's turn to end; by default, while it works.
export function SubBox({ to, label, id, wrap = (said) => said, queue, placeholder, note = null, compact = false }: { to: Thread; label: string; id?: string; wrap?: (said: string) => string; queue?: boolean; placeholder: string; note?: string | null; compact?: boolean }) {
  const key = id || to.id;
  const text = useCards((s) => s.drafts[key]) || "";
  const setText = (v: string) => useCards.setState((s) => ({ drafts: { ...s.drafts, [key]: v } }));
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
      className={`cmt-form sub-ask${compact ? " subx-box" : ""}`}
      data-sub-ask={key}
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div className="cmt-in">
        {!compact && <YouAvatar />}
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
