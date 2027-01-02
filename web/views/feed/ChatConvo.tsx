// The thread open in the chat (Chat.tsx): one conversation, as a messages app has it (lib/chat.ts chatLines). What you
// said is in bubbles on the right, what its agent said on the left, whole and as it wrote it: nothing folds and nothing
// is drawn as a card, whatever Raw output says. A long reply is two bubbles, cut where its agent would have folded it.
// Anyone else who speaks in it has their face and name over theirs. The one box under it writes to its agent.
//
// What its agent asks you is a bubble too, with its answers as buttons over the box; one to answer in your own words,
// you answer in the box. Only a question with more to it than that (several to tick, a file, a key) keeps its card.
//
// A thread with several agents (views/thread/TalkPage.tsx) is one conversation too: each of them in it by name, what you
// say to one of several says who it went to, and the box writes to the one you're answering.
//
// Little here is about the work: its steps, changes, branch and what it ran are in the Workbench, a button away. On a
// phone its pull requests are a folded line over it (PrsStrip). What a reply has besides its words (a picture, what it decided, what's next) is more messages under it
// (ChatShape.tsx). The subagents it has at work are named at the end while they are, and open there.
import type { ReactNode } from "react";
import { pingFrom, threadName, workspaces } from "../../lib/agents.ts";
import { answersBy, askWords, atWork, chatLines, firstOpen, hasParts, routineRun, saysOf } from "../../lib/chat.ts";
import type { ChatLine } from "../../lib/chat.ts";
import { openInWorkbench } from "../../lib/feed-view.ts";
import { clock, hhmm, listText } from "../../lib/format.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { NARROW, useMedia } from "../../lib/chrome.ts";
import { threadPageHref } from "../../lib/route.ts";
import { threadRow, useApp } from "../../lib/store.ts";
import { failedStart, hrefOf, inTabs, runs } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import { loadOlder } from "../../lib/thread.ts";
import type { FPostRow, Message, Question, Thread, ThreadDetail } from "../../lib/types.ts";
import { HOOK_HEADER } from "../../../plugin/shared/hooks.ts";
import { newsLines } from "../../../plugin/shared/goals.ts";
import { wakeOf } from "../../../plugin/shared/wakes.ts";
import { Avatar, PersonAvatar, YouAvatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { IconName } from "../../components/Icon.tsx";
import { answerInWords, askerOf, AskBlock, AskPreview, askSpot, choicesOf, Detail, threadQs, useAllowAuto, useAnswering, useCovers, WaitingElsewhere, waitsElsewhere } from "../../components/post/Ask.tsx";
import { FallbackLine, showsFallback } from "../../components/post/Fallback.tsx";
import { postHref } from "../../components/post/FeedPostCard.tsx";
import { Poll } from "../../components/post/Poll.tsx";
import { Bubble, pollShown, pollTold, quickOk, routineOfMsg, Undelivered, waitTold, writerOf } from "../../components/thread/Bubble.tsx";
import { openBg, useFew } from "../../components/thread/BgTasks.tsx";
import { closedBy } from "../../components/thread/guest-convo.tsx";
import { guestsOn } from "../../components/thread/Guests.tsx";
import { GoalBar } from "../../components/thread/GoalBar.tsx";
import { Coded } from "../../components/thread/Plain.tsx";
import { goingNow, showsLive, stoppable, StopButton } from "../../components/thread/Live.tsx";
import { foldPics, knownFiles } from "../../components/thread/msg-pics.ts";
import { PrsStrip } from "../../components/thread/Results.tsx";
import { QueueTray, ReplyBox, WaitTray } from "../../components/thread/ReplyBox.tsx";
import { splitReply } from "../../components/thread/reply-split.ts";
import { hasShape, useShape } from "../../components/thread/ReplyShape.tsx";
import { KIND_ICON, SubFailed, useSubs } from "../../components/thread/Subs.tsx";
import { usePinger, WakeCard } from "../../components/thread/WakeCard.tsx";
import type { SaidMsg, ThreadX } from "../../components/thread/types.ts";
import { TalkReplyBox, TalkSentTo } from "../thread/TalkPage.tsx";
import { ChatParts, PicksRoom } from "./ChatShape.tsx";
import { dayName, DoingNow, Dots, Face, useKeptAtEnd } from "./chat-parts.tsx";

const NONE: Question[] = [];
const firstLine = (text: string) => text.split("\n").find((l) => l.trim())?.trim() || "";
const isNote = (m: Message, t: Thread) => !!m.hook || !!m.goal || !!m.poll || !!routineOfMsg(m, t) || (m.from === "human" && !!routineRun(m.text));
// Nothing to say.
const isEmpty = (m: Message) => !m.text?.trim() && !m.file_id && !m.files?.length && !m.failed && !m.shape?.verdict?.line && !hasParts(m);
// How a question is answered here. With several agents the box may write to another than the one asking, so one to
// answer in your own words keeps its card.
const waysTo = (q: Question, t: Thread) => {
  const by = answersBy(q);
  return t.talk && by.words ? { picks: false, words: false } : by;
};
// Where it is, under its name: its agent, and its workspace; or the several agents in it.
export function whereIs(t: Thread): string {
  if (t.talk) return listText(guestsOn(t).map((g) => threadName(g))) || "No agents";
  const names = new Map(workspaces().map((w) => [w.id, w.name]));
  const ws = (t.workspaces || []).map((id) => names.get(id)).find(Boolean);
  return `${threadName(t)}${ws ? ` in ${ws}` : ""}${t.offline ? ", offline" : ""}`;
}

// `first`: what you started it with, shown until its session has it.
export function ChatConvo({ detail, first = "" }: { detail: ThreadDetail; first?: string }) {
  const all = useApp((st) => st.data?.questions) || NONE;
  const me = useApp((st) => st.me?.username);
  // What you started one with several agents with comes apart from the rest.
  const said = detail.talk && detail.first ? [detail.first, ...(detail.messages || [])] : detail.messages || [];
  const s: ThreadDetail = { ...detail, messages: said.filter((m) => !m.queued), files: detail.files || [] };
  const t = s as unknown as ThreadX;
  const queue = t.talk ? [] : said.filter((m) => m.queued);
  const subs = useSubs(t);
  const narrow = useMedia(NARROW);
  // A guest's question, here only while it waits for you: once answered, it's in its own thread with the rest it said.
  // With several agents, what each said is here.
  const qs = threadQs(t, all).filter((q) => t.talk || q.post === s.id || !q.answered);
  const open = firstOpen(qs);
  // What's another thread's, a guest's or what started a side thread, is in that thread, which has a line here. What a
  // person elsewhere wrote that you sent on is this one's own.
  const theirs = inTabs(subs.filter((x) => x.kind !== "person"), true);
  const own = s.messages.filter((m) => !theirs.has(m.id) && !pollShown(m, s));
  const polls = (s.polls || []).filter((p) => !detail.older || p.created >= (said[0]?.at || ""));
  const shown = foldPics(own, knownFiles(s));
  const messages = shown.filter((m) => !isEmpty(m));
  const whoOf = (m: Message) => {
    if (isNote(m, t)) return null;
    if (m.ping) return `ping:${m.ping.from_post}`;
    const w = writerOf(m, s, me);
    if (w.by) return `by:${w.by.id}`;
    return w.you ? `you${w.sender ? `@${w.sender}` : ""}` : w.g ? w.g.id : "";
  };
  const lines = chatLines({ id: s.id, messages, questions: qs, subs, polls, at: (q) => askSpot(q, own), whoOf });
  // While its turn is over and only these go on, they say so, not a typing bubble.
  const helpers = atWork(subs);
  const said1 = lines.findLast((l) => l.who !== null);
  const { scroller, inner, onScroll } = useKeptAtEnd(s.id, messages[0]?.id || "", !said1 || said1.who.startsWith("you") ? null : said1.key);
  const latest = shown.at(-1) as SaidMsg | undefined;
  const act = !open && !!latest && quickOk(latest, t);
  const { cx } = useShape({ m: latest, s: t, act });
  const by = open ? waysTo(open, t) : null;
  return (
    <>
      {narrow ? <PrsStrip t={t} /> : null}
      {t.goal?.text ? (
        <div className="cm-goal">
          <GoalBar s={t} />
        </div>
      ) : null}
      <div className="cm-convo" ref={scroller} onScroll={onScroll}>
        <div className="cm-in" ref={inner}>
          {detail.older ? (
            <button className="cm-more" type="button" data-older onClick={() => loadOlder()}>
              Show earlier messages
            </button>
          ) : null}
          {lines.length ? lines.map((l) => <Line key={l.key} l={l} s={s} last={!!l.m && l.m.id === latest?.id} act={act} />) : s.rt?.syncing ? <p className="cm-when">Copying the conversation from {s.rt.name}</p> : first || t.prompt ? <Said who={t.mine === false && t.owner ? { name: `@${t.owner}`, user: t.owner } : "you"}>{plainMentions(first || t.prompt)}</Said> : showsLive(t) || queue.length || s.waiting?.length ? null : <p className="cm-when">No messages yet.</p>}
          {t.talk ? (
            <AtWork t={t} said={messages} />
          ) : showsLive(t) && !(goingNow(t) && helpers.length) ? (
            <div className="cm-say cm-typing" data-chat-typing="">
              <span className="cm-bub">
                <Dots />
                <DoingNow t={t} said={messages.at(-1)?.text} />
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
          <FallbackLine s={t} />
          {showsFallback(t) && !t.talk ? <AtWork t={{ ...t, guests: (t.guests || []).filter((g) => g.over) }} said={messages} /> : null}
          <Helpers t={t} on={helpers} />
        </div>
      </div>
      {open && by.picks ? <Answers key={open.id} q={open} /> : cx.batch ? <PicksRoom /> : null}
      <div className="cm-reply">
        <div className="wb-replycard comments">
          {t.talk ? <TalkReplyBox s={s} msgs={s.messages} plain /> : <ReplyBox s={t} plain onWords={open && by.words ? (text) => answerInWords(open.id, text) : undefined} />}
        </div>
      </div>
    </>
  );
}

// The subagents its agent has at work: what each is for and what it's on now, gone once it ends. Their steps and Stop are
// in the Workbench, where a click opens the one you picked.
function Helpers({ t, on }: { t: ThreadX; on: Sub[] }) {
  const { shown, more, showAll } = useFew(on);
  if (!on.length) return null;
  return (
    <ul className="cm-helpers" aria-label="Subagents">
      {shown.map((x) => (
        <li key={x.id}>
          <button
            type="button"
            data-chat-helper={x.id}
            title={x.title}
            onClick={() => {
              openBg(t.id, x);
              openInWorkbench(t.id);
            }}
          >
            <Icon name={KIND_ICON.subagent} />
            <b>{x.title}</b>
            {x.state === "starting" ? <small>Starting</small> : x.now && x.now !== x.title ? <small>{x.now}</small> : null}
            <Dots />
          </button>
        </li>
      ))}
      {more > 0 ? (
        <li>
          <button type="button" data-chat-more="" onClick={showAll}>
            {more} more
          </button>
        </li>
      ) : null}
    </ul>
  );
}

// With several agents: each one at work, typing.
function AtWork({ t, said }: { t: ThreadX; said: Message[] }) {
  const going = guestsOn(t).filter((g) => g.effective === "working" || g.effective === "starting");
  return going.map((g) => {
    const row = threadRow(g.id);
    return (
      <div className="cm-say cm-typing" data-chat-typing={g.id} key={g.id}>
        <By by={tellerOf(g)} />
        <span className="cm-bub">
          <Dots />
          {g.effective === "starting" ? "Starting" : <DoingNow t={g} live={g.live} said={said.findLast((m) => (m as SaidMsg).guest === g.id)?.text} />}
        </span>
        {row && stoppable(row) ? <StopButton s={row} className="cm-stop" /> : null}
      </div>
    );
  });
}

// A bubble of plain words, before the thread has its messages: yours, or its owner's.
export const Said = ({ who, children }: { who: "you" | Teller; children: ReactNode }) => (
  <div className={`cm-say${who === "you" ? " is-you" : ""}`}>
    {who === "you" ? null : <By by={who} />}
    <div className="cm-bub">
      <p className="plain">{children}</p>
    </div>
  </div>
);

// What a question offers, over the box: a press answers it.
function Answers({ q }: { q: Question }) {
  const auto = useAllowAuto(q);
  const [sending, send] = useAnswering(q.id);
  const [first, ...rest] = choicesOf(q);
  const button = (label: string, value: string, mode?: "auto") => (
    <button className="quick" type="button" key={`${value}${mode || ""}`} disabled={sending} onClick={() => send({ value, ...(mode ? { mode } : {}) })}>
      <Coded text={label} />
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

// What isn't anyone's words, in a line. `face`: whose it is, in its icon's place.
const Note = ({ icon, face, children }: { icon: IconName; face?: ReactNode; children: ReactNode }) => (
  <p className="cm-note">
    {face || <Icon name={icon} />}
    <span>{children}</span>
  </p>
);

// `last`: the latest message. `act`: that one can be answered now.
function Line({ l, s, last, act }: { l: ChatLine; s: ThreadDetail; last: boolean; act: boolean }) {
  const t = s as unknown as ThreadX;
  return (
    <>
      {l.when ? (
        <p className="cm-when">
          <time dateTime={l.at}>
            {dayName(l.at)} {hhmm(l.at)}
          </time>
        </p>
      ) : null}
      {l.poll ? <PollCard p={l.poll} on={s.id} /> : l.sub ? <SubNote t={t} x={l.sub} /> : l.q ? <Asked l={l} q={l.q} t={t} /> : l.m ? <MessageLine l={l} m={l.m} s={s} last={last} act={act && last} /> : null}
    </>
  );
}

// Who says it, over what's said, where that's neither you nor its agent: their face (none for an agent the page doesn't
// know) and their name.
interface Teller {
  name: string;
  agent?: string | null;
  user?: string | null;
  you?: boolean;
}
const By = ({ by }: { by: Teller }) => (
  <p className="cm-by">
    {by.you ? <YouAvatar size="av--xs" /> : by.user ? <PersonAvatar who={by.user} size="av--xs" /> : by.agent !== undefined ? <Avatar agent={by.agent} size="av--xs" /> : null}
    {by.name}
  </p>
);
const tellerOf = (g: Thread | null | undefined): Teller | null => (g ? { name: threadName(g), agent: g.agent } : null);

// A bubble, on the side of who says it.
function Bub({ l, you, by, children, under, cls = "" }: { l: ChatLine; you: boolean; by?: Teller | null; children: ReactNode; under?: ReactNode; cls?: string }) {
  return (
    <div className={`cm-say${you ? " is-you" : ""}${l.more ? " is-more" : ""}`} data-chat-said={l.key}>
      {by && !l.more ? <By by={by} /> : null}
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
    {p.poster.thread === on ? null : <By by={p.poster.user && p.mine ? { name: "You", you: true } : { name: p.poster.label ? threadName({ agent: p.poster.agent, label: p.poster.label }) : p.poster.name, agent: p.poster.agent ?? undefined, user: p.poster.agent ? null : p.poster.user }} />}
    <div className="cm-bub cm-poll">
      <p>{p.title}</p>
      <Poll id={p.id} poll={p.poll} />
    </div>
  </div>
);

// A message, and under it why it didn't get to its agent, if it didn't.
function MessageLine(x: { l: ChatLine; m: SaidMsg; s: ThreadDetail; last: boolean; act: boolean }) {
  return (
    <>
      <MessageSaid {...x} />
      {x.m.failed ? (
        <div className={`cm-failed${x.l.who === "you" ? " is-you" : ""}`}>
          <Undelivered m={x.m} s={x.s as unknown as ThreadX} boxed />
        </div>
      ) : null}
    </>
  );
}
function MessageSaid({ l, m, s, last, act }: { l: ChatLine; m: SaidMsg; s: ThreadDetail; last: boolean; act: boolean }) {
  const t = s as unknown as ThreadX;
  const me = useApp((st) => st.me?.username);
  const pinger = usePinger(m.ping);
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
  if (m.goal) {
    const news = newsLines(m.text);
    return (
      <Note icon="target">
        {plainMentions(news[0] || "News for the goal")}
        {news.length > 1 ? ` And ${news.length - 1} more.` : ""}
      </Note>
    );
  }
  const woke = m.hook ? wakeOf(m) : null;
  if (woke)
    return (
      <div className="cm-say cm-card" data-chat-said={l.key}>
        <WakeCard m={m} w={woke} s={t} />
      </div>
    );
  if (m.hook)
    return (
      <Note icon={m.hook.expired ? "clock" : "bell"}>
        {waitTold(m)}: {plainMentions(firstLine(m.text.replace(HOOK_HEADER, "")))}
      </Note>
    );
  const { by: from, you, g, sender } = writerOf(m, s, me);
  const mine = you && !m.ping && !sender && !from;
  const by: Teller | null = m.ping ? { name: pingFrom(m.ping), agent: pinger } : from ? tellerOf(from) : sender ? { name: `@${sender}`, user: sender } : !you && g ? tellerOf(g as Thread) : null;
  const parts = you || m.command || !hasShape(m) ? null : <ChatParts m={m} s={t} act={act} last={last} />;
  // Who yours went to, where that could be more than one, or was no one.
  const guests = t.talk ? t.guests || [] : [];
  const went = you && !g && m.to && (guests.length > 1 || (guests.length && !m.to.length)) ? (
    <p className="cm-aside">
      <TalkSentTo m={m} s={t} />
    </p>
  ) : null;
  const cut = you || m.command ? null : splitReply(m.text || "");
  // A reply that's only what's drawn for it has no bubble of words.
  const wordless = !!parts && !m.text?.trim() && !m.file_id && !m.files?.length && !m.shape.verdict?.line;
  if (!cut)
    return (
      <>
        {wordless ? null : (
          <Bub l={l} you={mine} by={by} under={went}>
            <Bubble m={m} s={s} chat />
          </Bub>
        )}
        {parts}
      </>
    );
  return (
    <>
      <Bub l={l} you={mine} by={by}>
        <Bubble m={{ ...m, text: cut.lead }} s={s} chat />
      </Bub>
      <Bub l={{ ...l, key: `${l.key}:more`, more: true }} you={mine}>
        <Bubble m={{ ...m, id: `${m.id}:more`, text: cut.more, shape: undefined, files: undefined, failed: undefined }} s={s} chat />
      </Bub>
      {parts}
    </>
  );
}

// A question: a bubble with all it says, its answers over the box (Answers); and once answered, what you said to it.
function Asked({ l, q, t }: { l: ChatLine; q: Question; t: ThreadX }) {
  const covers = useCovers(q);
  if (l.reply)
    return (
      <Bub l={l} you>
        <p className="plain cm-words">{q.value}</p>
      </Bub>
    );
  const guest = q.post === t.id ? null : (t.guests || []).find((g) => g.id === q.post);
  const from = tellerOf(guest as Thread | null);
  const by = waysTo(q, t);
  if (!q.answered && !by.picks && !by.words)
    return (
      <div className="cm-say cm-card" data-chat-said={l.key}>
        {from ? <By by={from} /> : null}
        <AskBlock q={q} />
      </div>
    );
  const described = !q.answered && q.kind !== "permission" ? choicesOf(q).filter((c) => c.detail) : [];
  return (
    <Bub
      l={l}
      you={false}
      by={from}
      cls={q.answered ? "" : "cm-asks"}
      under={q.answered && q.value == null ? <p className="cm-aside">{closedBy(q, askerOf(q, t))}</p> : q.agent ? <p className="cm-aside">{q.agent} answered “{q.value}”</p> : q.by === "default" ? <p className="cm-aside">Went with “{q.value}” when time ran out</p> : !q.answered && q.default && q.until ? <p className="cm-aside">“{q.default}” at {clock(q.until)} without an answer</p> : !q.answered && q.mcp ? <p className="cm-aside">Always allow covers {q.mcp.tool} for every agent</p> : !q.answered && covers ? <p className="cm-aside">{covers}</p> : null}
    >
      <div className="cm-words" data-ask={q.answered ? undefined : q.id}>
        {/* An open call to an MCP server names its tool with what it would send. */}
        <p className="cm-line">{q.mcp && !q.answered ? `Wants to use ${q.mcp.name}` : <Coded text={plainMentions(askWords(q))} />}</p>
        <Detail q={q} />
        {q.answered ? null : <AskPreview q={q} />}
        {described.length ? (
          <ul>
            {described.map((c) => (
              <li key={c.value}>
                <b>
                  <Coded text={c.label} />
                </b>
                : <Coded text={c.detail} />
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
  if (failedStart(x))
    return (
      <div className="cm-say cm-card">
        <SubFailed parent={t} x={x} />
      </div>
    );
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
      <Note icon={KIND_ICON.person} face={x.person ? <PersonAvatar who={x.person.who} size="av--xs" /> : null}>
        <a href={threadPageHref(t.id)}>
          {x.name} wrote here
        </a>
      </Note>
    );
  return <Note icon={KIND_ICON.side}>Side thread starting</Note>;
}
