// A full agent thread (#/threads/:id). The main column holds the title, work, conversation and reply box.
// SubTabs can swap in a subthread; a subthread's own page has its parent's tabs too (ParentTabs). Details, results, time,
// steps, files and tasks stay in the side column so the conversation stays near the top. A conversation you start with
// people has a separate TalkPage.
// It opens on the tab with the latest message (lib/subs.ts latestTab), scrolled to the end, where its box is. Back and a
// reload go back to the tab and the place it had.
// ?changes=<turn> opens its Changes on that turn (&at=, &file=: Changes.tsx); ?ask=<id> scrolls to that question, in its
// subthread's tab when one asked it;
// ?messages=all shows its whole conversation and scrolls to it; ?tab=<subthread> opens that one's tab.
import { useEffect, useLayoutEffect, useRef } from "react";
import { agentName, postOwner, threadLabelled, threadName } from "../../lib/agents.ts";
import { NARROW, useMedia } from "../../lib/chrome.ts";
import { hueVars } from "../../lib/format.ts";
import { newOn, useReadInView } from "../../lib/read.ts";
import { postPics } from "../../lib/markdown.ts";
import { agentHref, aimed, keepTab, tabKept, threadOwnHref, useRoute } from "../../lib/route.ts";
import { startAtEnd } from "../../lib/scroll.ts";
import { getApp, useApp } from "../../lib/store.ts";
import { currentEdition } from "../../lib/theme.ts";
import { leaveTerminal, preloadTerminal, resumeTerminal } from "../../lib/terminal.ts";
import { useOpenThread } from "../../lib/thread.ts";
import type { Thread, ThreadDetail } from "../../lib/types.ts";
import { Icon } from "../../components/Icon.tsx";
import { Markdown } from "../../components/Markdown.tsx";
import { Loading } from "../../components/Loading.tsx";
import { ShellMsg } from "../../components/Shell.tsx";
import { InConvo, WaitingElsewhere, threadQs, waitsElsewhere } from "../../components/post/Ask.tsx";
import { FallbackLive, showsFallback } from "../../components/post/Fallback.tsx";
import { GroupRef, NoteRef, PageRef, PostHead } from "../../components/post/PostHead.tsx";
import { Hl, myRoutineHref } from "../../components/post/util.tsx";
import { Actions, PostTasks, ThreadTodos } from "../../components/thread/Actions.tsx";
import { ROUTINE_HEAD, peekOf, startedFrom, typedText } from "../../components/thread/Bubble.tsx";
import "../../components/thread/card-parts.tsx";
import { ChangesSection } from "../../components/thread/Changes.tsx";
import { Convo, ConvoOpts, useThinking } from "../../components/thread/Convo.tsx";
import { writable } from "../../components/thread/diff-view.tsx";
import { FileChip } from "../../components/thread/FileChip.tsx";
import { GoalBar } from "../../components/thread/GoalBar.tsx";
import { WithRow } from "../../components/thread/Guests.tsx";
import { LiveLine, showsLive } from "../../components/thread/Live.tsx";
import { BgTasks } from "../../components/thread/BgTasks.tsx";
import { SubBody, SubFoot, SubHead } from "../../components/thread/SubPane.tsx";
import { useParent, useSubs } from "../../components/thread/Subs.tsx";
import { ParentTabs, SubTabs, leaveTabs, pickTab, useSubTabs } from "../../components/thread/SubTabs.tsx";
import { setThreadUi, resetThreadUi, ThemedThread } from "../../components/thread/page-ui.ts";
import { plainParts } from "../../components/thread/Plain.tsx";
import { QueueTray, ReplyBox, WaitTray, useGoneFolder } from "../../components/thread/ReplyBox.tsx";
import { PlanSection, PrsSection, ResultsSection } from "../../components/thread/Results.tsx";
import { Sec, resetSecs } from "../../components/thread/Sec.tsx";
import { ImagesSection, MachineOff, StepsSection, TimeSection } from "../../components/thread/Sections.tsx";
import { ThreadSide } from "../../components/thread/Side.tsx";
import { TermDock } from "../../components/thread/TermDock.tsx";
import { saidShort } from "../../lib/said.ts";
import type { ThreadX } from "../../components/thread/types.ts";
import { isRun } from "../../components/pipelines/RunRow.tsx";
import { RunThread } from "./RunThread.tsx";
import { TalkPage } from "./TalkPage.tsx";
import { Keyed } from "../../components/Keyed.tsx";

// How many of its steps its side column shows until you ask for all.
const SIDE_STEPS = 6;

// Who asked for a thread: you, its owner, the routine it's a run of, or the thread that started it (a Claude Desktop
// session that started another).
function AskedBy({ s }: { s: ThreadX }) {
  if (s.routine)
    return (
      <>
        <a href={myRoutineHref(s.routine.id)}>
          <Icon name="repeat" />
          {s.routine.name}
        </a>{" "}
        asked
      </>
    );
  const from = startedFrom(s);
  if (from && !s.side_at)
    return (
      <>
        <a href={threadOwnHref(from.id)} title={from.title || ""}>
          {threadLabelled(from) || "Another thread"}
        </a>{" "}
        asked
      </>
    );
  return <>{s.mine === false ? `@${postOwner(s)} asked` : "You asked"}</>;
}
// What it was asked, as you typed it (a routine's run without the routine's head).
const promptText = (s: ThreadX) => saidShort(typedText(s.routine ? s.prompt.replace(ROUTINE_HEAD, "") : s.prompt));

export function ThreadPage() {
  const route = useRoute();
  const themed = useApp((st) => !!currentEdition(st));
  const narrow = useMedia(NARROW);
  const id = route.name === "session" ? route.id : null;
  const around = route.name === "session" ? route.msg || undefined : undefined;
  const open = useOpenThread(id, { around });
  const detail = open?.detail || null;
  const rowUnread = useApp((s) => newOn(s, id));
  const isUnread = !!(detail?.unread || rowUnread);
  // Another thread: its sections fold as they do by default, and each list is back to its cut. ?messages=all shows
  // its whole conversation, and scrolls to it once it's drawn; ?ask= scrolls to that question; ?msg= jumps to a message.
  const toConvo = useRef(false);
  const toAsk = useRef<string | null>(null);
  const toMsg = useRef<string | null>(null);
  const toTab = useRef(false); // the tab it's in, once
  useLayoutEffect(() => {
    resetSecs();
    resetThreadUi();
    if (id) leaveTabs(id);
  }, [id]);
  useLayoutEffect(() => {
    if (route.name !== "session") return;
    if (route.convo || route.msg) {
      setThreadUi({ convoAll: true });
      if (route.convo) toConvo.current = true;
    }
    toAsk.current = route.ask || null;
    toMsg.current = route.msg || null;
    toTab.current = !!(route.ask || route.msg);
    if (!id) return;
    // Its Changes and its whole conversation are in its own tab; a question or a message, in the one found as it's read.
    if (aimed(route)) return pickTab(id, "");
    const tab = tabKept() ?? route.tab;
    if (tab != null) pickTab(id, tab === id ? "" : tab);
  }, [id, route.name === "session" && route.convo, route.name === "session" && route.ask, route.name === "session" && route.msg, route.name === "session" && route.changes, route.name === "session" && route.tab]);
  useEffect(() => {
    if (!detail) return;
    // A guest's question or message isn't in the thread's own conversation, but in its tab.
    if (toTab.current) {
      toTab.current = false;
      const askedBy = getApp().data?.questions?.find((q) => q.id === toAsk.current)?.post;
      const saidTo = detail.messages?.find((m) => m.id === toMsg.current)?.guest;
      const tab = saidTo || askedBy;
      pickTab(detail.id, tab && tab !== detail.id ? tab : "");
    }
    if (toMsg.current) {
      const target = toMsg.current;
      requestAnimationFrame(() => {
        const el = document.querySelector<HTMLElement>(`[data-msg="${CSS.escape(target)}"]`);
        if (!el) return;
        toMsg.current = null;
        el.scrollIntoView({ block: "center" });
        el.classList.remove("is-flash");
        void el.offsetWidth;
        el.classList.add("is-flash");
        setTimeout(() => el.classList.remove("is-flash"), 2000);
      });
    }
    if (toAsk.current) {
      const asked = CSS.escape(toAsk.current);
      toAsk.current = null;
      requestAnimationFrame(() => document.querySelector(`[data-ask="${asked}"]`)?.scrollIntoView({ block: "center" }));
    }
    if (toConvo.current) {
      toConvo.current = false;
      requestAnimationFrame(() => document.getElementById("convo")?.scrollIntoView({ block: "start" }));
    }
  }, [detail]);
  // Its terminal, when one of yours is still open there (and xterm.js, ready for when you open one). A thread's
  // terminal is on its page only; its shell stays on its machine meanwhile.
  const mine = !!detail && detail.mine !== false && !detail.talk;
  useEffect(() => {
    if (!mine || !detail) return;
    preloadTerminal();
    resumeTerminal(detail);
  }, [mine, detail?.id]);
  useEffect(() => () => leaveTerminal(), [id]);

  if (!detail)
    return open?.gone ? (
      <ShellMsg>
        <p>This thread isn't on agentbook.</p>
      </ShellMsg>
    ) : (
      <Loading />
    );
  if (detail.talk)
    return (
      <>
        <ReadHere id={id} unread={isUnread} />
        <TalkPage key={detail.id} detail={detail} />
      </>
    );
  return (
    <>
      <ThemedThread.Provider value={themed ? (narrow ? "phone" : "desktop") : null}>
        {isRun(detail) ? <RunThread key={detail.id} detail={detail} unread={isUnread} /> : <ThreadBody key={detail.id} detail={detail} unread={isUnread} />}
      </ThemedThread.Provider>
      <TermDock />
    </>
  );
}

// Read after a moment in view, unless you marked it unread.
function ReadHere({ id, unread }: { id: string; unread: boolean }) {
  useReadInView(id, unread);
  return null;
}

function ThreadBody({ detail, unread }: { detail: ThreadDetail; unread: boolean }) {
  const steps = useApp((st) => (st.open?.id === detail.id ? st.open.steps : null));
  const questions = useApp((st) => st.data?.questions);
  const [thinking] = useThinking();
  const said = detail.messages || [];
  const s: ThreadDetail = { ...detail, messages: said.filter((m) => !m.queued), files: detail.files || [] };
  const t = s as unknown as ThreadX;
  const queue = said.filter((m) => m.queued);
  const gone = useGoneFolder(t);
  // Its guests' questions too, in its conversation.
  const qs = threadQs(t, questions || []);
  const openQs = qs.filter((q) => !q.answered && q.post === s.id);
  const plan = detail.live?.plan || steps?.plan || s.plan;
  // Steps, newest last. With Thinking off, without what it said between them.
  const allSteps = steps?.steps || [];
  const shownSteps = allSteps.filter((st) => thinking || st.kind !== "say");
  const canWrite = writable(t, !!gone);
  const waiting = !openQs.length && waitsElsewhere(t);
  // Its subthreads, a tab each under its title; `x`, the one open in place of what's its own.
  const tabs = useSubTabs(t, useSubs(t));
  const x = tabs.x;
  useEffect(() => keepTab(x?.id || ""), [x?.id]);
  const card = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!aimed(getApp().route)) startAtEnd(card.current);
  }, []);
  // And, when it's one itself, the thread it's under, whose tabs show instead.
  const parent = useParent(t);
  useReadInView(s.id, unread && !x);
  // One card per section under Thread details (empty sections are hidden by .rail > div:empty).
  const side = "card rail-card side-sec";
  const details = (
    <>
      <Keyed k="results" className={side}>
        <ResultsSection s={t} />
      </Keyed>
      <Keyed k="time" className={side}>
        <TimeSection s={s} steps={allSteps} />
      </Keyed>
      <Keyed k="steps" className={side}>
        <StepsSection s={s} all={shownSteps} canWrite={canWrite} cut={SIDE_STEPS} />
      </Keyed>
      <Keyed k="files" className={side}>
        {s.files.length > 0 && (
          <Sec k="files" label="Files" count={<span className="muted">{s.files.length}</span>}>
            <div className="files-row">
              {s.files.map((f) => (
                <FileChip key={f.id} f={f} />
              ))}
            </div>
          </Sec>
        )}
      </Keyed>
      <Keyed k="tasks" className={side}>
        <PostTasks s={t} />
      </Keyed>
    </>
  );
  return (
    <div className="sess-shell thread-page">
      <main>
        <p className="crumbs crumbs--thread">
          <a href={agentHref(s.agent)}>{agentName(s.agent)}</a>
          <span className="sep">/</span>
          <a href={agentHref(s.agent)}>Threads</a>
          <span className="sep">/</span>
          <span>{threadName(s)}</span>
        </p>
        <article className="card post post--full" style={hueVars(s.agent)} ref={card}>
          {/* Each part in a box of its own (Keyed), as the stylesheet spaces them. */}
          <Keyed k="head">
            <PostHead thread={t} />
            <WithRow s={t} />
          </Keyed>
          <Keyed k="title">
            <h1 className="post-title post-title--big">
              <Hl text={s.title} />
            </h1>
          </Keyed>
          <Keyed k="goal">
            <GoalBar s={t} />
          </Keyed>
          <Keyed k="prs">
            <PrsSection s={t} />
          </Keyed>
          <Keyed k="subs" data-tabs-of={s.id} />
          {parent ? <ParentTabs s={t} parent={parent} on={tabs} className="stabs--page" /> : <SubTabs s={t} on={tabs} className="stabs--page" />}
          {x ? (
            <Keyed k="convo">
              <div className="comments spane" style={hueVars(x.thread?.agent || s.agent)} data-sub-pane={x.id}>
                <SubHead parent={t} x={x} />
                <SubBody parent={t} x={x} />
              </div>
            </Keyed>
          ) : (
            <>
              <Keyed k="about">
                {s.text && (
                  <div className="post-text md">
                    <Markdown text={s.text} peek={peekOf(t)} pics={postPics(t)} from={s.id} />
                  </div>
                )}
                {s.prompt && s.prompt !== s.title && !(parent?.pipeline && s.messages[0]?.text === s.prompt) && (
                  <p className="post-text muted">
                    <AskedBy s={t} />: “{plainParts(promptText(t).slice(0, 400), { from: s.id })}”
                  </p>
                )}
                <PageRef id={s.page} />
                <GroupRef id={s.group} />
                <NoteRef id={s.id} />
              </Keyed>
              <Keyed k="offline">
                <MachineOff s={s} />
              </Keyed>
              {/* Its bar shows folded too: how far along, at a glance. */}
              <Keyed k="plan">{plan?.length ? <PlanSection s={t} plan={plan} /> : null}</Keyed>
              <Keyed k="images">
                <ImagesSection s={s} all={shownSteps} />
              </Keyed>
              <Keyed k="changes">
                <ChangesSection s={s} canWrite={canWrite} />
              </Keyed>
              <Keyed k="todos">
                <ThreadTodos thread={t} />
              </Keyed>
              {/* Its actions (Pin, Hide, Archive) with its conversation's switches (Thinking, Diffs, Raw output) at the
                  row's end, then its conversation, collapsed to its last three, and the box to reply, in the page, on a
                  phone as on a computer, its actions before the messages. No life strip or steps-and-files line over
                  them, as its card on the feed has: its Changes, and its Steps and Time beside it, say the same. */}
              <Keyed k="acts">
                <Actions thread={t} watch={false} sub={!!parent} opts={<ConvoOpts s={s} steps={allSteps} />} />
              </Keyed>
              <Keyed k="convo">
                <Convo s={s} detail={detail} steps={allSteps} turn={steps?.turn} qs={qs} canWrite={canWrite} opts={false} />
              </Keyed>
              <Keyed k="live">
                {showsLive(t) ? (
                  <div className="comments">
                    <LiveLine s={t} said={thinking} />
                  </div>
                ) : waiting ? (
                  <div className="comments">
                    {/* Waiting in a prompt of its own, with nothing to answer here: said at the end, where the live line goes. */}
                    <InConvo thread={t}>
                      <WaitingElsewhere thread={t} />
                    </InConvo>
                  </div>
                ) : showsFallback(t) ? (
                  <div className="comments">
                    <FallbackLive s={t} />
                  </div>
                ) : null}
              </Keyed>
              <Keyed k="queue">
                {(queue.length > 0 || s.waiting?.length > 0) && (
                  <div className="comments">
                    <WaitTray s={t} list={s.waiting} />
                    <QueueTray s={t} queue={queue} />
                  </div>
                )}
              </Keyed>
            </>
          )}
          <Keyed k="reply">
            <div className="comments">
              {x ? (
                <SubFoot parent={t} x={x} />
              ) : (
                <>
                  <BgTasks s={t} />
                  <ReplyBox s={t} wide name={parent || tabs.tabs.length ? threadName(s) : undefined} />
                </>
              )}
            </div>
          </Keyed>
        </article>
      </main>
      <aside className="rail sess-side">
        <ThreadSide s={t} details={details} />
      </aside>
    </div>
  );
}
