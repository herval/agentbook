// The thread open in the chat (Chat.tsx): one conversation, as a messages app has it (lib/chat.ts chatLines). What you
// said is in bubbles on the right, what its agent said on the left, whole and as it wrote it: nothing folds and nothing
// is drawn as a card, whatever Raw output says. A long reply is two bubbles, cut where its agent would have folded it.
// Anyone else who speaks in it has their name over theirs. The one box under it writes to its agent.
//
// What its agent asks you is a bubble too, with its answers as buttons over the box, where the replies it suggests go
// when nothing's asked; one to answer in your own words, you answer in the box. Only a question with more to it than
// that (several to tick, a file, a key) keeps its card.
//
// Nothing here is about the work: its steps, changes, branch, pull request, subagents and what it ran are in the
// Workbench, a button away. A reply agentbook draws more for (checks, a chart) has a link there that says which.
import { useState } from "react";
import type { ReactNode } from "react";
import { pingFrom, threadName, workspaces } from "../../lib/agents.ts";
import { answersBy, askWords, chatLines, drawnFor, firstOpen, routineRun, saysOf } from "../../lib/chat.ts";
import type { ChatLine } from "../../lib/chat.ts";
import { openInWorkbench } from "../../lib/feed-view.ts";
import { clock, plural } from "../../lib/format.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { threadHref, toPage } from "../../lib/route.ts";
import { agentOf, useApp } from "../../lib/store.ts";
import { hrefOf, inCards, runs } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import { loadOlder } from "../../lib/thread.ts";
import type { FPostRow, Message, Question, Thread, ThreadDetail } from "../../lib/types.ts";
import { HOOK_HEADER } from "../../../plugin/shared/hooks.ts";
import { Icon } from "../../components/Icon.tsx";
import type { IconName } from "../../components/Icon.tsx";
import { answerQ, askerOf, AskBlock, AskPreview, askSpot, choicesOf, threadQs, useAllowAuto, WaitingElsewhere, waitsElsewhere } from "../../components/post/Ask.tsx";
import { postHref } from "../../components/post/FeedPostCard.tsx";
import { Poll } from "../../components/post/Poll.tsx";
import { Bubble, pollShown, pollTold, quickOk, routineOfMsg, writerOf } from "../../components/thread/Bubble.tsx";
import { closedBy } from "../../components/thread/guest-convo.tsx";
import { showsLive, stoppable, StopButton } from "../../components/thread/Live.tsx";
import { foldPics, knownFiles } from "../../components/thread/msg-pics.ts";
import { QueueTray, ReplyBox, WaitTray } from "../../components/thread/ReplyBox.tsx";
import { splitReply } from "../../components/thread/reply-split.ts";
import { QuickRow } from "../../components/thread/ReplyShape.tsx";
import { KIND_ICON, useSubs } from "../../components/thread/Subs.tsx";
import type { SaidMsg, ThreadX } from "../../components/thread/types.ts";
import { dayName, DoingNow, Dots, Face, useKeptAtEnd } from "./chat-parts.tsx";

const NONE: Question[] = [];
const firstLine = (text: string) => text.split("\n").find((l) => l.trim())?.trim() || "";
const isNote = (m: Message, t: Thread) => !!m.hook || !!m.poll || !!routineOfMsg(m, t) || (m.from === "human" && !!routineRun(m.text));
// Nothing to say: a reply that's only the replies it suggests.
const isEmpty = (m: Message) => !m.text?.trim() && !m.file_id && !m.files?.length && !m.failed && !m.shape?.verdict?.line && !drawnFor(m).length;
// Where it is, under its name: its agent, and its workspace.
export function whereIs(t: Thread): string {
  const names = new Map(workspaces().map((w) => [w.id, w.name]));
  const ws = (t.workspaces || []).map((id) => names.get(id)).find(Boolean);
  const who = t.label ? `${t.label}, ${agentOf(t.agent).name}` : agentOf(t.agent).name;
  return `${who}${ws ? ` in ${ws}` : ""}${t.offline ? ", offline" : ""}`;
}

// `first`: what you started it with, shown until its session has it.
export function ChatConvo({ detail, first = "" }: { detail: ThreadDetail; first?: string }) {
  const all = useApp((st) => st.data?.questions) || NONE;
  const me = useApp((st) => st.me?.username);
  const said = detail.messages || [];
  const s: ThreadDetail = { ...detail, messages: said.filter((m) => !m.queued), files: detail.files || [] };
  const t = s as unknown as ThreadX;
  const queue = said.filter((m) => m.queued);
  const subs = useSubs(t);
  // A guest's question, here only while it waits for you: once answered, it's in its own thread with the rest it said.
  const qs = threadQs(t, all).filter((q) => q.post === s.id || !q.answered);
  const open = firstOpen(qs);
  // What's another thread's, a guest's or what started a side thread, is in that thread, which has a line here. What a
  // person elsewhere wrote that you sent on is this one's own.
  const theirs = inCards(subs.filter((x) => x.kind !== "person"));
  const own = s.messages.filter((m) => !theirs.has(m.id) && !pollShown(m, s));
  const polls = (s.polls || []).filter((p) => !detail.older || p.created >= (said[0]?.at || ""));
  const shown = foldPics(own, knownFiles(s, s.files));
  const messages = shown.filter((m) => !isEmpty(m));
  const whoOf = (m: Message) => {
    if (isNote(m, t)) return null;
    if (m.ping) return `ping:${m.ping.from_post}`;
    const w = writerOf(m, s, me);
    if (w.by) return `by:${w.by.id}`;
    return w.you ? `you${w.sender ? `@${w.sender}` : ""}` : w.g ? w.g.id : "";
  };
  const lines = chatLines({ id: s.id, messages, questions: qs, subs, polls, at: (q) => askSpot(q, own), whoOf });
  const { scroller, inner, onScroll } = useKeptAtEnd(s.id, messages[0]?.id || "");
  // What its latest reply suggests you say, even one that's nothing else.
  const latest = shown.at(-1) as SaidMsg | undefined;
  const replies = (!open && latest && quickOk(latest, t) && latest.shape?.replies) || [];
  // The to-dos it left you are in the Workbench too: its latest reply says so while any is open.
  const todos = useApp((st) => (st.data?.todos || []).filter((x) => x.from === detail.id && !x.done && !x.removed).length);
  const reply = messages.findLast((m) => m.from !== "human")?.id;
  const by = open ? answersBy(open) : null;
  return (
    <>
      <div className="cm-convo" ref={scroller} onScroll={onScroll}>
        <div className="cm-in" ref={inner}>
          {detail.older ? (
            <button className="cm-more" type="button" data-older onClick={() => loadOlder()}>
              Show earlier messages
            </button>
          ) : null}
          {lines.length ? lines.map((l) => <Line key={l.key} l={l} s={s} todos={l.m?.id === reply ? todos : 0} />) : s.rt?.syncing ? <p className="cm-when">Copying the conversation from {s.rt.name}</p> : first || t.prompt ? <Said who="you">{plainMentions(first || t.prompt)}</Said> : null}
          {showsLive(t) ? (
            <div className="cm-say cm-typing" data-chat-typing="">
              <span className="cm-bub">
                <Dots />
                <DoingNow t={t} />
              </span>
              {stoppable(t) ? <StopButton s={t} className="cm-stop" /> : null}
            </div>
          ) : !open && waitsElsewhere(t) ? (
            <div className="cm-say cm-card">
              <WaitingElsewhere thread={t} />
            </div>
          ) : null}
          {queue.length || s.waiting?.length ? (
            <div className="cm-trays comments">
              <WaitTray s={t} list={s.waiting} />
              <QueueTray s={t} queue={queue} />
            </div>
          ) : null}
        </div>
      </div>
      {open && by.picks ? <Answers key={open.id} q={open} /> : latest && replies.length ? <QuickRow s={t} m={latest} picks={replies} /> : null}
      <div className="cm-reply">
        <div className="wb-replycard comments">
          <ReplyBox s={t} plain onWords={open && by.words ? (text) => void answerQ(open.id, { value: text }) : undefined} />
        </div>
      </div>
    </>
  );
}

// A bubble of plain words, before the thread has its messages.
export const Said = ({ who, children }: { who: "you" | "agent"; children: ReactNode }) => (
  <div className={`cm-say${who === "you" ? " is-you" : ""}`}>
    <div className="cm-bub">
      <p className="plain">{children}</p>
    </div>
  </div>
);

// What a question offers, over the box: a press answers it.
function Answers({ q }: { q: Question }) {
  const auto = useAllowAuto(q);
  const [sent, setSent] = useState(false);
  const answer = (value: string, mode?: "auto") => {
    setSent(true);
    void answerQ(q.id, { value, ...(mode ? { mode } : {}) });
  };
  const [first, ...rest] = choicesOf(q);
  const button = (label: string, value: string, mode?: "auto") => (
    <button className="quick" type="button" key={`${value}${mode || ""}`} disabled={sent} onClick={() => answer(value, mode)}>
      {label}
    </button>
  );
  return (
    <div className="quick-row" data-chat-answers={q.id}>
      {first ? button(first.label, first.value) : null}
      {auto ? button("Allow + Auto", "allow", "auto") : null}
      {rest.map((c) => button(c.label, c.value))}
    </div>
  );
}

// What isn't anyone's words, in a line.
const Note = ({ icon, children }: { icon: IconName; children: ReactNode }) => (
  <p className="cm-note">
    <Icon name={icon} />
    <span>{children}</span>
  </p>
);

function Line({ l, s, todos }: { l: ChatLine; s: ThreadDetail; todos: number }) {
  const t = s as unknown as ThreadX;
  return (
    <>
      {l.when ? (
        <p className="cm-when">
          <time dateTime={l.at}>
            {dayName(l.at)} {clock(l.at)}
          </time>
        </p>
      ) : null}
      {l.poll ? <PollCard p={l.poll} on={s.id} /> : l.sub ? <SubNote t={t} x={l.sub} /> : l.q ? <Asked l={l} q={l.q} t={t} /> : l.m ? <MessageLine l={l} m={l.m} s={s} todos={todos} /> : null}
    </>
  );
}

// A bubble, on the side of who says it. `name`: over it, where that's neither you nor its agent.
function Bub({ l, you, name, children, under, cls = "" }: { l: ChatLine; you: boolean; name?: ReactNode; children: ReactNode; under?: ReactNode; cls?: string }) {
  return (
    <div className={`cm-say${you ? " is-you" : ""}${l.more ? " is-more" : ""}`} data-chat-said={l.key}>
      {name && !l.more ? <p className="cm-by">{name}</p> : null}
      <div className={`cm-bub ${cls}`} title={new Date(l.at).toLocaleString()}>
        {children}
      </div>
      {under}
    </div>
  );
}

// A poll asked in it: who asked (not its own agent, `on`'s), what, and its options.
const PollCard = ({ p, on }: { p: FPostRow; on: string }) => (
  <div className="cm-say cm-card">
    {p.poster.thread === on ? null : <p className="cm-by">{p.poster.user && p.mine ? "You" : p.poster.label ? threadName({ agent: p.poster.agent, label: p.poster.label }) : p.poster.name}</p>}
    <div className="cm-bub cm-poll">
      <p>{p.title}</p>
      <Poll id={p.id} poll={p.poll} />
    </div>
  </div>
);

function MessageLine({ l, m, s, todos }: { l: ChatLine; m: SaidMsg; s: ThreadDetail; todos: number }) {
  const t = s as unknown as ThreadX;
  const me = useApp((st) => st.me?.username);
  // A run of a routine, or a hook of its own that woke it: not anyone's words to it.
  const rt = routineOfMsg(m, t);
  const ran = rt?.name || (m.from === "human" ? routineRun(m.text) : "");
  if (ran)
    return (
      <Note icon="repeat">
        <b>{ran}</b> {rt && "why" in rt && rt.why === "api" ? "ended" : "ran"}
      </Note>
    );
  if (m.poll)
    return (
      <Note icon="bars">
        {pollTold(m)}: <a href={postHref(m.poll.id)}>{m.poll.title || "the poll"}</a>
      </Note>
    );
  if (m.hook)
    return (
      <Note icon={m.hook.expired ? "clock" : "bell"}>
        {m.hook.expired ? "Timed out waiting" : "Done waiting"}: {plainMentions(firstLine(m.text.replace(HOOK_HEADER, "")))}
      </Note>
    );
  const { by, you, g, sender } = writerOf(m, s, me);
  const mine = you && !m.ping && !sender && !by;
  const name = m.ping ? pingFrom(m.ping) : by ? threadName(by) : sender ? `@${sender}` : !you && g ? threadName(g as Thread) : "";
  const drawn = you ? [] : [...(todos ? [`${plural(todos, "to-do")} for you`] : []), ...drawnFor(m)];
  const on = g && !you ? g.id : s.id;
  const link = drawn.length ? (
    <a
      className="cm-drawn"
      href={threadHref(on)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        openInWorkbench(on);
      }}
    >
      See {drawn.join(", ")}
    </a>
  ) : null;
  const cut = you || m.command ? null : splitReply(m.text || "");
  if (!cut)
    return (
      <Bub l={l} you={mine} name={name} under={link}>
        <Bubble m={m} s={s} chat />
      </Bub>
    );
  return (
    <>
      <Bub l={l} you={mine} name={name}>
        <Bubble m={{ ...m, text: cut.lead }} s={s} chat />
      </Bub>
      <Bub l={{ ...l, key: `${l.key}:more`, more: true }} you={mine} under={link}>
        <Bubble m={{ ...m, id: `${m.id}:more`, text: cut.more, shape: undefined, files: undefined, failed: undefined }} s={s} chat />
      </Bub>
    </>
  );
}

// A question: a bubble with all it says, its answers over the box (Answers); and once answered, what you said to it.
function Asked({ l, q, t }: { l: ChatLine; q: Question; t: ThreadX }) {
  if (l.reply)
    return (
      <Bub l={l} you>
        <p className="plain cm-words">{q.value}</p>
      </Bub>
    );
  const guest = q.post === t.id ? null : (t.guests || []).find((g) => g.id === q.post);
  const name = guest ? threadName(guest as Thread) : "";
  const by = answersBy(q);
  if (!q.answered && !by.picks && !by.words)
    return (
      <div className="cm-say cm-card" data-chat-said={l.key}>
        {name ? <p className="cm-by">{name}</p> : null}
        <AskBlock q={q} />
      </div>
    );
  const described = !q.answered && q.kind !== "permission" ? choicesOf(q).filter((c) => c.detail) : [];
  return (
    <Bub
      l={l}
      you={false}
      name={name}
      cls={q.answered ? "" : "cm-asks"}
      under={q.answered && q.value == null ? <p className="cm-aside">{closedBy(q, askerOf(q, t))}</p> : q.by === "default" ? <p className="cm-aside">Went with “{q.value}” when time ran out</p> : !q.answered && q.default && q.until ? <p className="cm-aside">“{q.default}” at {clock(q.until)} without an answer</p> : null}
    >
      <div className="cm-words" data-ask={q.answered ? undefined : q.id}>
        <p className="cm-line">{plainMentions(askWords(q))}</p>
        {q.detail ? <p className="plain">{plainMentions(q.detail)}</p> : null}
        {q.answered ? null : <AskPreview q={q} />}
        {described.length ? (
          <ul>
            {described.map((c) => (
              <li key={c.value}>
                <b>{c.label}</b>: {c.detail}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Bub>
  );
}

// Someone else under this thread: a thread of its own, which a click opens here, or a person elsewhere, whose words are
// on its page. What you sent on the side, until it has its thread.
const KIND_SAYS: Partial<Record<Sub["kind"], string>> = { side: "Side thread", task: "New thread" };
function SubNote({ t, x }: { t: ThreadX; x: Sub }) {
  if (x.thread) {
    const last = (x.said || []).filter((m) => m.from !== "human" && m.text).at(-1);
    const says = last ? saysOf(last) : null;
    const line = x.kind === "guest" ? says?.line || firstLine(says?.text || "") || x.result || "Joined" : `${KIND_SAYS[x.kind] || "Thread"}: ${x.title}`;
    return (
      <a className="cm-note cm-note--thread" href={hrefOf(t.id, x)} data-chat-under={x.thread.id} title={x.title}>
        <Face t={x.thread} size="av--xs" />
        <span>
          <b>{x.name}</b> {plainMentions(line.replace(/\*\*|`/g, ""))}
        </span>
        {runs(x) ? x.state === "needs" ? <em className="cm-n" title="Needs you">1</em> : <Dots /> : null}
      </a>
    );
  }
  if (x.kind === "person")
    return (
      <Note icon={KIND_ICON.person}>
        <a href={threadHref(t.id)} onClick={() => toPage()}>
          {x.name} wrote here
        </a>
      </Note>
    );
  return <Note icon={KIND_ICON.side}>{x.launch?.error ? `Side thread couldn't start: ${x.launch.error}` : "Side thread starting"}</Note>;
}
