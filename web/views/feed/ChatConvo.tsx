// The thread you opened beside the chat (Chat.tsx), as a chat: who said what, and when, in the order it was said
// (lib/chat.ts chatLines). Its agent's replies are as it wrote them, whole: nothing folds and nothing is drawn as a
// card, whatever Raw output says. Someone who goes on speaking does it under their name; what isn't said in it (a
// subagent, a routine's run, a permission you gave) is one quiet line. So is a thread of its own under it: an agent you
// brought in, a side thread, one it started. Their words never mix with its own: a click opens theirs here, as a chat.
//
// What its page has besides (its diffs, its steps, the cards, checks and charts agentbook draws for a reply) is a
// click away: a reply that has some says which, as a link there. Two things keep their buttons, since they wait for
// you: a question still open, and a message that couldn't be delivered. The replies it suggests are over the box, in a
// row that stays put as you scroll, and go once you've answered.
import type { ReactNode } from "react";
import { agentName, pingFrom } from "../../lib/agents.ts";
import { chatLines, drawnFor, saysOf } from "../../lib/chat.ts";
import type { ChatLine } from "../../lib/chat.ts";
import { clock, plural } from "../../lib/format.ts";
import { postPics } from "../../lib/markdown.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { threadHref, toPage } from "../../lib/route.ts";
import { agentOf, useApp } from "../../lib/store.ts";
import { hrefOf, inCards, runs, STATE_WORDS } from "../../lib/subs.ts";
import type { Sub } from "../../lib/subs.ts";
import { loadOlder } from "../../lib/thread.ts";
import type { Message, Question, Thread, ThreadDetail } from "../../lib/types.ts";
import { HOOK_HEADER } from "../../../plugin/shared/hooks.ts";
import { PersonAvatar, YouAvatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { IconName } from "../../components/Icon.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { askerOf, AskBlock, askSpot, threadQs, WaitingElsewhere, waitsElsewhere } from "../../components/post/Ask.tsx";
import { Bubble, peekOf, quickOk, ROUTINE_HEAD, routineOfMsg, sentVia, writerOf } from "../../components/thread/Bubble.tsx";
import { saidWhileWorking, useThinking } from "../../components/thread/Convo.tsx";
import { closedBy } from "../../components/thread/guest-convo.tsx";
import { goingNow, showsLive, stoppable, StopButton } from "../../components/thread/Live.tsx";
import { foldPics, knownFiles } from "../../components/thread/msg-pics.ts";
import { QueueTray, ReplyBox, WaitTray } from "../../components/thread/ReplyBox.tsx";
import { QuickRow } from "../../components/thread/ReplyShape.tsx";
import { KIND_ICON, useSubs } from "../../components/thread/Subs.tsx";
import { SwitchChips } from "../../components/thread/Switch.tsx";
import type { SaidMsg, ThreadX } from "../../components/thread/types.ts";
import { dayName, DoingNow, Dots, Face, hueOf, Tag, useKeptAtEnd } from "./chat-parts.tsx";

const NONE: Question[] = [];
// A click that goes to its page, not to the thread open here.
const onPage = (e: React.MouseEvent) => void (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && toPage());
const firstLine = (text: string) => text.split("\n").find((l) => l.trim())?.trim() || "";
const isNote = (m: Message, t: Thread) => !!m.hook || !!routineOfMsg(m, t);
// Nothing to say: a reply that's only the replies it suggests.
const isEmpty = (m: Message) => !m.text?.trim() && !m.file_id && !m.files?.length && !m.failed && !m.shape?.verdict?.line && !drawnFor(m).length;

export function ChatConvo({ detail }: { detail: ThreadDetail }) {
  const steps = useApp((st) => (st.open?.id === detail.id ? st.open.steps : null));
  const all = useApp((st) => st.data?.questions) || NONE;
  const me = useApp((st) => st.me?.username);
  const [thinking] = useThinking();
  const said = detail.messages || [];
  const s: ThreadDetail = { ...detail, messages: said.filter((m) => !m.queued), files: detail.files || [] };
  const t = s as unknown as ThreadX;
  const queue = said.filter((m) => m.queued);
  const subs = useSubs(t);
  // A guest's question, here only while it waits for you: once answered, it's in its own thread with the rest it said.
  const qs = threadQs(t, all).filter((q) => q.post === s.id || !q.answered);
  const asked = qs.some((q) => !q.answered && q.post === s.id);
  // What's another thread's, a guest's or what started a side thread, is in that thread, which has a line here. What a
  // person elsewhere wrote that you sent on is this one's own.
  const theirs = inCards(subs.filter((x) => x.kind !== "person"));
  const own = s.messages.filter((m) => !theirs.has(m.id));
  const shown = foldPics(own, knownFiles(s, s.files));
  const messages = shown.filter((m) => !isEmpty(m));
  const whoOf = (m: Message) => {
    if (isNote(m, t)) return null;
    if (m.ping) return `ping:${m.ping.from_post}`;
    const w = writerOf(m, s, me);
    if (w.by) return `by:${w.by.id}`;
    return w.you ? `you${w.sender ? `@${w.sender}` : ""}${w.g ? `>${w.g.id}` : ""}` : w.g ? w.g.id : "";
  };
  const says = thinking ? saidWhileWorking(s, { steps: steps?.steps, turn: steps?.turn }) : [];
  const lines = chatLines({ id: s.id, messages, says, questions: qs, subs, at: (q) => askSpot(q, own), whoOf });
  const { scroller, inner, onScroll } = useKeptAtEnd(s.id, messages[0]?.id || "");
  const last = messages.at(-1)?.id;
  // What its latest reply suggests you say, even one that's nothing else.
  const latest = shown.at(-1) as SaidMsg | undefined;
  const picks = (latest && quickOk(latest, t) && latest.shape?.replies) || [];
  // The to-dos it left you are on its page too: its latest reply says so while any is open.
  const todos = useApp((st) => (st.data?.todos || []).filter((x) => x.from === detail.id && !x.done && !x.removed).length);
  const reply = messages.findLast((m) => m.from !== "human")?.id;
  const helping = subs.filter((x) => x.kind === "subagent" && runs(x)).length;
  return (
    <>
      <div className="cm-convo" ref={scroller} onScroll={onScroll}>
        <div ref={inner}>
          {detail.older ? (
            <button className="cm-more" type="button" data-older onClick={() => loadOlder()}>
              Show earlier messages
            </button>
          ) : null}
          {lines.length ? lines.map((l) => <Line key={l.key} l={l} s={s} last={l.m?.id === last} todos={l.m?.id === reply ? todos : 0} />) : <p className="cm-none">{s.rt?.syncing ? `Copying its conversation from ${s.rt.name}…` : "No messages yet."}</p>}
          {!asked && !showsLive(t) && waitsElsewhere(t) ? (
            <Said by={agentSpeaks(t)}>
              <WaitingElsewhere thread={t} />
            </Said>
          ) : null}
          {queue.length || s.waiting?.length ? (
            <div className="cm-trays comments">
              <WaitTray s={t} list={s.waiting} />
              <QueueTray s={t} queue={queue} />
            </div>
          ) : null}
        </div>
      </div>
      {showsLive(t) && (helping || !goingNow(t)) ? (
        <p className="cm-now">
          <Dots />
          <DoingNow t={t} said={thinking} subagents={helping} />
          {stoppable(t) ? <StopButton s={t} className="cm-stop" /> : null}
        </p>
      ) : null}
      {latest && picks.length ? <QuickRow s={t} m={latest} picks={picks} /> : null}
      <div className="wb-reply">
        <div className="wb-replycard comments">
          <ReplyBox s={t} wide />
          <SwitchChips s={t} />
        </div>
      </div>
    </>
  );
}

// Who speaks, as a message starts: their face and their name.
interface Speaker {
  face: ReactNode;
  name: ReactNode;
}
// A thread's agent, as the channel has it: its bird in its colour, and its agent.
const agentSpeaks = (t: Pick<Thread, "agent" | "label">): Speaker => ({
  face: <Face t={t} />,
  name: t.label ? (
    <>
      <b className="cm-nm" style={hueOf(t)}>
        {t.label}
      </b>
      <Tag agent={t.agent} />
    </>
  ) : (
    <b>{agentOf(t.agent).name}</b>
  ),
});
const personSpeaks = (who: string | null): Speaker => (who ? { face: <PersonAvatar who={who} size="" />, name: <b>@{who}</b> } : { face: <YouAvatar size="" />, name: <b>You</b> });

// Something said: under who says it, or, going on from what they said a moment ago, with its time where their face is.
function Said({ by, at, via, more = false, id, children }: { by: Speaker; at?: string; via?: ReactNode; more?: boolean; id?: string; children: ReactNode }) {
  const time = at ? (
    <time dateTime={at} title={new Date(at).toLocaleString()}>
      {clock(at)}
    </time>
  ) : null;
  return (
    <div className={`cm-say${more ? " is-more" : ""}`} data-chat-said={id}>
      {more ? time : by.face}
      <div className="cm-body">
        {more ? null : (
          <p className="cm-by">
            {by.name}
            {time}
            {via ? <span className="cm-via">{via}</span> : null}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}
// What isn't anyone's words, in a line.
const Note = ({ icon, children, needs = false }: { icon: IconName; children: ReactNode; needs?: boolean }) => (
  <p className={`cm-note${needs ? " is-needs" : ""}`}>
    <Icon name={icon} />
    <span>{children}</span>
  </p>
);

function Line({ l, s, last, todos }: { l: ChatLine; s: ThreadDetail; last: boolean; todos: number }) {
  const t = s as unknown as ThreadX;
  return (
    <>
      {l.day ? (
        <p className="cm-day">
          <span>{dayName(l.at)}</span>
        </p>
      ) : null}
      {l.subs ? (
        <SubNote t={t} list={l.subs} />
      ) : l.q ? (
        <Asked l={l} q={l.q} t={t} />
      ) : l.say ? (
        <Said by={agentSpeaks(t)} at={l.at} more={l.more} id={l.key}>
          <Markdown text={l.say.text || ""} peek={peekOf(t)} pics={postPics(t)} from={s.id} className="md cm-words" />
        </Said>
      ) : l.m ? (
        <MessageLine l={l} m={l.m} s={s} last={last} todos={todos} />
      ) : null}
    </>
  );
}

function MessageLine({ l, m, s, last, todos }: { l: ChatLine; m: SaidMsg; s: ThreadDetail; last: boolean; todos: number }) {
  const t = s as unknown as ThreadX;
  const me = useApp((st) => st.me?.username);
  // A run of a routine, or a hook of its own that woke it: not anyone's words to it.
  const rt = routineOfMsg(m, t);
  if (rt)
    return (
      <Note icon="repeat">
        <b>{rt.name}</b> {"why" in rt && rt.why === "api" ? "ended" : "ran"}: {plainMentions(firstLine(m.text.replace(ROUTINE_HEAD, "")))}
      </Note>
    );
  if (m.hook)
    return (
      <Note icon={m.hook.expired ? "clock" : "bell"}>
        {m.hook.expired ? "What it waited for didn't happen in time" : "What it waited for happened"}: {plainMentions(firstLine(m.text.replace(HOOK_HEADER, "")))}
      </Note>
    );
  const { by, you, g, aid, sender } = writerOf(m, s, me);
  const who = m.ping ? { ...agentSpeaks({ agent: aid, label: m.ping.from_label }), name: <b>{pingFrom(m.ping)}</b> } : you ? personSpeaks(sender) : agentSpeaks(by || (g ? { agent: aid, label: g.label || "" } : t));
  const to = g ? g.label || agentName(g.agent) : "";
  const via = m.ping ? (to ? `to ${to}` : "from another thread") : by ? "started this thread" : m.via === "side" ? "on the side" : you && g ? `to ${to}` : m.command && !you ? `/${m.command} printed` : sentVia(m, t);
  const drawn = you ? [] : [...(todos ? [`${plural(todos, "to-do")} for you`] : []), ...drawnFor(m)];
  return (
    <Said by={who} at={l.at} via={via} more={l.more} id={m.id}>
      <Bubble m={m} s={s} quick={last} chat />
      {drawn.length ? (
        <a className="cm-drawn" href={threadHref(g && !you ? g.id : s.id)} onClick={onPage}>
          See {drawn.join(", ")}
        </a>
      ) : null}
    </Said>
  );
}

// A question: with its buttons while it's open, and then as what was asked and what you said to it, two messages.
function Asked({ l, q, t }: { l: ChatLine; q: Question; t: ThreadX }) {
  if (l.reply)
    return (
      <Said by={personSpeaks(t.mine === false ? t.owner || null : null)} at={l.at} more={l.more} id={l.key}>
        <p className="plain cm-words">{q.value}</p>
      </Said>
    );
  const asker = askerOf(q, t);
  const guest = q.post === t.id ? null : (t.guests || []).find((g) => g.id === q.post);
  if (q.kind === "permission" && q.answered) {
    const how = q.value === "allow" ? (q.by === "mode" ? "allowed, as it moved to Full access" : "you allowed it") : q.value === "deny" ? "you denied it" : closedBy(q, asker).toLowerCase();
    return (
      <Note icon="lock">
        {guest?.label || "It"} wanted to use {q.tool_name || "a tool"}: {how}
      </Note>
    );
  }
  return (
    <Said by={agentSpeaks(guest ? { agent: guest.agent, label: guest.label || "" } : t)} at={q.asked} more={l.more} id={l.key}>
      {q.answered ? (
        <div className="cm-words">
          <p className="plain">{plainMentions(q.title)}</p>
          {q.detail ? <p className="plain">{plainMentions(q.detail)}</p> : null}
          {q.value == null ? <p className="cm-aside">{closedBy(q, asker)}</p> : q.by === "default" ? <p className="cm-aside">It went with “{q.value}” when time ran out</p> : null}
        </div>
      ) : (
        <AskBlock q={q} />
      )}
    </Said>
  );
}

// A subthread, or subagents that ended one after another: what it is, what it's called, and how it goes.
const KIND_SAYS: Record<Sub["kind"], string> = { side: "Side thread", task: "Started a thread", guest: "Joined", subagent: "Subagent", command: "Command", monitor: "Watching", process: "Left running", person: "wrote on it" };
function SubNote({ t, list }: { t: ThreadX; list: Sub[] }) {
  const x = list[0];
  if (x.thread) return <ThreadNote x={x} r={x.thread} href={hrefOf(t.id, x)} />;
  const toIts = (text: string) => (
    <a href={threadHref(t.id)} onClick={onPage}>
      {text}
    </a>
  );
  const name = (y: Sub) => (y.can.open ? <a href={hrefOf(t.id, y)}>{y.title}</a> : <b>{y.title}</b>);
  if (list.length > 1) {
    const bad = list.filter((y) => y.state === "failed").length;
    return (
      <Note icon={KIND_ICON.subagent}>
        {plural(list.length, "subagent")} finished{bad ? ` (${bad} failed)` : ""}:{" "}
        {list.map((y, i) => (
          <span key={y.id}>
            {i ? ", " : ""}
            {name(y)}
          </span>
        ))}
      </Note>
    );
  }
  // Someone elsewhere: what they wrote, and your answer to them, are on its page.
  if (x.kind === "person")
    return (
      <Note icon={KIND_ICON.person} needs={x.state === "needs"}>
        {toIts(x.name)} {KIND_SAYS.person}
        {x.state === "needs" ? ", and it waits for you" : ""}
      </Note>
    );
  // What you sent on the side, right over this, until it's a thread. One that couldn't start has its error; its page
  // has what to do about it.
  if (x.launch)
    return (
      <Note icon={KIND_ICON.side} needs={x.state === "needs"}>
        {KIND_SAYS.side}, {x.launch.error ? <>couldn't start: {x.launch.error} {toIts("Open its page")}</> : STATE_WORDS[x.state].toLowerCase()}
      </Note>
    );
  const how = ["command", "monitor", "process"].includes(x.kind) ? "" : `, ${STATE_WORDS[x.state].toLowerCase()}`;
  return (
    <Note icon={KIND_ICON[x.kind]} needs={x.state === "needs"}>
      {KIND_SAYS[x.kind]}: {name(x)}
      {how}
    </Note>
  );
}
// A thread of its own under this one: its bird, and what it last said, or what it's on.
function ThreadNote({ x, r, href }: { x: Sub; r: Thread; href: string }) {
  const last = (x.said || []).filter((m) => m.from !== "human" && m.text).at(-1);
  const says = last ? saysOf(last) : null;
  const said = x.kind === "guest" ? says?.line || firstLine(says?.text || "") || x.result || KIND_SAYS.guest : `${KIND_SAYS[x.kind]}: ${x.title}`;
  return (
    <a className={`cm-note cm-note--thread${x.state === "needs" ? " is-needs" : ""}`} href={href} data-chat-under={r.id} title={x.title}>
      <Face t={r} size="av--xs" />
      <span>
        <b className={r.label ? "cm-nm" : undefined} style={hueOf(r)}>
          {x.name}
        </b>{" "}
        <Tag agent={r.agent} /> {plainMentions(said.replace(/\*\*|`/g, ""))}
        {runs(x) ? <em> {x.state === "needs" ? "Needs you" : "Working"}</em> : null}
      </span>
    </a>
  );
}
