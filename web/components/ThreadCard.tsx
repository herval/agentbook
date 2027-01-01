// app.ts postCard, launchCard and feedItems: a thread's card in a list (the Feed, an agent's, a workspace's or a
// group's threads), a thread still starting, and a list's cards in order with Show more at its end.
import { memo, useState } from "react";
import { useNow } from "../lib/hooks.ts";
import { postOwner, repoName, threadName } from "../lib/agents.ts";
import { feedMore, feedMoreBusy, nowOf } from "../lib/feed.ts";
import { hueVars } from "../lib/format.ts";
import { plainMentions } from "../lib/mentions.tsx";
import { postPics } from "../lib/markdown.ts";
import { flowResultHref, machineHref, threadHref, threadOwnHref } from "../lib/route.ts";
import type { FlowCard } from "../../plugin/shared/api.ts";
import { found, haystack, hits, excerpt } from "../lib/search.ts";
import { serverFound } from "../lib/feed.ts";
import { agentOf, useApp } from "../lib/store.ts";
import type { FeedList, FPostRow, LaunchRow as Launch, PageRow, Question, TaskRow, TheirCard, Thread } from "../lib/types.ts";
import { webUrl, ago } from "../lib/format.ts";
import { Avatar } from "./Avatar.tsx";
import { MachineChip } from "./Chips.tsx";
import { ErrorBox } from "./ErrorBox.tsx";
import { CONVO_PX, Fold } from "./Fold.tsx";
import { Icon } from "./Icon.tsx";
import { Markdown } from "./Markdown.tsx";
import { askerOf, askSpot, AskBlock, InConvo, threadQs, WaitingElsewhere, waitsElsewhere } from "./post/Ask.tsx";
import { FallbackLine, FallbackLive, showsFallback } from "./post/Fallback.tsx";
import { PageFeedCard } from "./post/PageFeedCard.tsx";
import { TaskFeedCard } from "./post/TaskFeedCard.tsx";
import { FeedPostCard } from "./post/FeedPostCard.tsx";
import { TheirFeedCard } from "./people/TheirCard.tsx";
import { GroupChip, GuestOfChip, PageChip, PostHead } from "./post/PostHead.tsx";
import { Hl, marks, myRoutineHref, seen, startedFrom, useSearchTerms, useThreadGroup } from "./post/util.tsx";
import { ArchiveLaunch } from "./ThreadRow.tsx";
import { useChrome } from "../lib/chrome.ts";
import { Bubble, peekOf } from "./thread/Bubble.tsx";
import { StartError } from "./StartError.tsx";
import { GoalBar } from "./thread/GoalBar.tsx";
import { LiveLine } from "./thread/Live.tsx";
import { foldPics, knownFiles } from "./thread/msg-pics.ts";
import { BgTasks } from "./thread/BgTasks.tsx";
import { SubBody, SubFoot, SubHead } from "./thread/SubPane.tsx";
import { useSubs } from "./thread/Subs.tsx";
import { SubTabs, useCardTabs } from "./thread/SubTabs.tsx";
import { showsAsLive, showsAsNeeds } from "../lib/sub-status.ts";
import { inTabs, onCard } from "../lib/subs.ts";
import { QueueTray, ReplyBox, WaitTray } from "./thread/ReplyBox.tsx";
import { PlanBar } from "./visual/PlanBar.tsx";
import { TalkCard } from "../views/thread/TalkPage.tsx";
import { RunCard } from "./pipelines/RunCard.tsx";
import { isRun } from "./pipelines/RunRow.tsx";
import { Actions, FilesRow, Summary, ThreadTodos } from "./thread/Actions.tsx";
import { Attachment, PrCards, Updates } from "./thread/Results.tsx";
import { verdictPin } from "./thread/ReplyShape.tsx";

// Who asked for a thread: you, its owner, the routine it's a run of, or the thread that started it (a Claude Desktop
// session that started another).
function AskedBy({ s }: { s: Thread }) {
  const routine = seen(s).routine;
  if (routine)
    return (
      <>
        <a href={myRoutineHref(routine.id)}>
          <Icon name="repeat" />
          {routine.name}
        </a>{" "}
        asked
      </>
    );
  const from = startedFrom(s);
  if (from && !s.side_at)
    return (
      <>
        <a href={threadOwnHref(from.id)} title={from.title || ""}>
          {from.label ? threadName(from) : "The thread that started it"}
        </a>{" "}
        asked
      </>
    );
  return <>{s.mine === false ? `@${postOwner(s)} asked` : "You asked"}</>;
}

// A post can match on something its card doesn't show: an older message, or its prompt. Then the bit of it
// around the match shows why the post is here.
const isPrompt = (m: { from: string; text?: string }, s: Thread) => m.from === "human" && !!s.prompt && !!m.text?.startsWith(s.prompt);
function HiddenHit({ s }: { s: Thread }) {
  const q = useChrome((c) => c.q);
  const terms = useSearchTerms();
  if (!q || !terms) return null;
  const msgs = s.last_messages || [];
  const shown = haystack([s.title, s.label, s.repo, s.branch, s.text, ...(s.updates || []).slice(-4).map((u) => u.text), ...msgs.map((m) => m.text)].map((x) => x ?? "").join(" "));
  const only = terms.filter((t) => !found(shown, t));
  if (!only.length) return null;
  const hit = serverFound(q)?.posts.get(s.id)?.hit;
  if (hit && !msgs.some((m) => m.id === hit.id)) {
    const who = hit.from === "human" ? (s.mine === false ? `@${postOwner(s)}` : "You") : threadName(s);
    return (
      <div className="post-hit">
        <b>{who}</b> {hit.from === "human" ? marks(hit.text, terms) : <Markdown text={hit.text} pics={postPics(s)} from={s.id} className="md-inline" />}
      </div>
    );
  }
  const first = s.prompt && !msgs.some((m) => isPrompt(m, s)) ? hits(s.prompt, only)[0] : null;
  if (!first) return null;
  return (
    <p className="post-text muted">
      <AskedBy s={s} />: “{marks(plainMentions(excerpt(s.prompt, first)), terms)}”
    </p>
  );
}

// A thread's card: its head, title and what it's about, what it's done (plan, updates, pull requests, to-dos,
// attachments, files, its turn's summary and buttons), and its latest messages, with their pictures and a question
// still open among them, what it's doing now, its background tasks, and the box to write to it. Under its title, over all of that, a tab for each
// subthread that runs, needs you or had a message lately (onCard), which shows that one's instead, with the buttons that
// one has, as on its page; the one with the latest message is open, or one that needs you.
export function ThreadCard({ thread: s }: { thread: Thread }) {
  const allQs = useApp((st) => st.data?.questions);
  const live = useApp(() => nowOf(s.id));
  const subs = useSubs(s);
  const shownLive = useApp((st) => showsAsLive(s, st));
  const shownNeeds = useApp((st) => showsAsNeeds(s, st));
  const theirs = inTabs(subs);
  const msgs = foldPics((s.last_messages || []).filter((m) => !theirs.has(m.id)), knownFiles(s));
  const since = msgs[0]?.at || "";
  const tabs = useCardTabs(s, subs, (x) => onCard(x, since));
  const x = tabs.x;
  // A thread of yours has a card of its own kind.
  if (s.talk) return <TalkCard thread={s} />;
  // And so has a pipeline's run.
  if (isRun(s)) return <RunCard s={s} />;
  // A card from the feed's records has its open questions with it; a guest's are in its tab.
  const own = (s as Thread & { questions?: Question[] }).questions;
  const guests = new Set(subs.filter((x) => x.kind === "guest" && !x.above).map((x) => x.thread?.id));
  const open = threadQs(s, Array.isArray(own) ? own : allQs || []).filter((q) => !q.answered);
  const qs = open.filter((q) => !guests.has(q.post));
  const plan = live?.plan || s.plan;
  const showPlan = s.effective !== "done" && plan?.length && plan.some((t) => t.status !== "completed");
  // Its latest messages, with a question still open among them.
  const convo = [
    ...msgs.map((m, i) => ({ at: m.at, key: `m:${m.id}`, el: <Bubble m={m} s={s} quick={i === msgs.length - 1} card /> })),
    ...qs.map((q) => ({
      at: askSpot(q, msgs),
      key: `q:${q.id}`,
      el: (
        <InConvo thread={askerOf(q, s)}>
          <AskBlock q={q} />
        </InConvo>
      ),
    })),
    ...(showsFallback(s) ? [{ at: s.fallback.at, key: "fallback", el: <FallbackLine s={s} /> }] : []),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const waiting = !qs.some((q) => q.post === s.id) && waitsElsewhere(s);
  const n = typeof s.messages === "number" ? s.messages : 0;
  const viewAll =
    n > msgs.length ? (
      <a className="more-c" href={threadHref(s.id, "messages=all")}>
        View all {n} messages
      </a>
    ) : null;
  const isNeeds = qs.length > 0 || shownNeeds || tabs.tabs.some((y) => y.state === "needs");
  const postStateCls = [
    "card post",
    isNeeds ? "post--ask" : "",
    s.unread ? "post--unread" : !shownLive && !isNeeds ? "post--read" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <article className={postStateCls} style={hueVars(s.agent)} data-thread={s.id} ref={tabs.card}>
      <PostHead thread={s} page />
      <h2 className="post-title">
        <a href={threadHref(s.id)}>
          <Hl text={s.title} />
        </a>
      </h2>
      <GoalBar s={s} />
      <SubTabs s={s} on={tabs} className="stabs--card" />
      {x ? (
        <div className="comments spane" style={hueVars(x.thread?.agent || s.agent)} data-sub-pane={x.id}>
          <SubHead parent={s} x={x} />
          <SubBody parent={s} x={x} card />
          <SubFoot parent={s} x={x} />
        </div>
      ) : (
        <>
          <Fold id={s.id}>
            {s.text && <Markdown text={s.text} peek={peekOf(s)} pics={postPics(s)} from={s.id} className="post-text md" />}
            <HiddenHit s={s} />
            {showPlan ? <PlanBar plan={plan} /> : null}
            <Updates thread={s} />
            <PrCards thread={s} feed />
            <ThreadTodos thread={s} card />
            {Object.entries(s.attachments || {}).map(([k, a]) => (
              <Attachment key={k} a={a} s={s} />
            ))}
            <FilesRow thread={s} shown={msgs} />
            <Summary thread={s} />
          </Fold>
          <Actions thread={s} />
          <div className="comments">
            {convo.length ? (
              <Fold id={`${s.id}:convo`} end max={CONVO_PX} top={viewAll} {...verdictPin(msgs, s)}>
                {convo.map((c) => (
                  <Frag key={c.key}>{c.el}</Frag>
                ))}
              </Fold>
            ) : (
              viewAll
            )}
            <LiveLine s={s} />
            <FallbackLive s={s} />
            {waiting && (
              <InConvo thread={s}>
                <WaitingElsewhere thread={s} />
              </InConvo>
            )}
            <WaitTray s={s} list={s.waiting} compact />
            <QueueTray s={s} queue={s.queue} compact />
            <BgTasks s={s} />
            <ReplyBox s={s} name={tabs.tabs.length ? threadName(s) : undefined} />
          </div>
        </>
      )}
    </article>
  );
}
const Frag = ({ children }: { children: React.ReactNode }) => <>{children}</>;

// What a start is doing before its session is up ("Making its worktree"), with how far it got.
function LaunchLive({ l }: { l: Launch }) {
  const p = l.progress;
  const pct = p?.total ? Math.min(100, Math.floor((p.done / p.total) * 100)) : null;
  return (
    <div className="live live--step">
      <i className="pulse" />
      <b>{l.step || (l.cloning ? "Cloning" : "Starting")}</b>
      {pct != null && (
        <>
          <span className="meter">
            <span>
              <b style={{ width: `${pct}%` }} />
            </span>
            <em>{pct}%</em>
          </span>
          <span className="live-n">
            {p.done.toLocaleString()} / {p.total.toLocaleString()} files
          </span>
        </>
      )}
    </div>
  );
}

// A machine of yours that runs in a cloud sandbox, as the server last said (cloud.ts): { waking, error } or null.
const useLaunchCloud = (l: Launch) => useApp((st) => (l.waiting ? (st.data?.machines || []).find((m) => m.name === l.waiting)?.cloud || null : null));
// Where a start is: what it's doing, or why it couldn't start, or the machine it waits for. Under its card's title in
// the feed, and under its first message in the Workbench.
export function LaunchState({ launch: l }: { launch: Launch }) {
  const cloud = useLaunchCloud(l);
  const archiveBtn = (
    <ArchiveLaunch launch={l} className="btn btn--sm btn--line">
      <Icon name="archive" />
      Archive
    </ArchiveLaunch>
  );
  const machine = l.waiting ? <a href={machineHref(l.waiting)}>{l.waiting}</a> : null;
  let body: React.ReactNode;
  if (l.error) body = <StartError launch={l} more={archiveBtn} />;
  else if (l.waiting)
    body =
      !cloud?.waking && cloud?.error ? (
        <ErrorBox
          title={<>Couldn't wake {machine}</>}
          text={cloud.error}
          actions={
            <ArchiveLaunch launch={l} className="btn btn--sm btn--line">
              <Icon name="x" />
              Take it back
            </ArchiveLaunch>
          }
        />
      ) : (
        <>
          {cloud?.waking ? (
            <div className="live live--step">
              <i className="pulse" />
              <b>Waking {machine}</b>
              <span className="live-n">{cloud.error ? cloud.error : "its sandbox was asleep"}</span>
            </div>
          ) : (
            <p className="post-text muted">Waiting for {machine}, which is off. A start waits an hour for it.</p>
          )}
          <div className="post-acts">
            <ArchiveLaunch launch={l}>
              <Icon name="x" />
              Take it back
            </ArchiveLaunch>
          </div>
        </>
      );
  else if (l.teleport)
    body = (
      <>
        <p className="post-text">Finish in the terminal. The new thread replaces this one once it starts.</p>
        <div className="live">
          <i className="pulse" />
          <b>Teleporting</b>
        </div>
      </>
    );
  else body = <LaunchLive l={l} />;
  return body;
}

// A thread still starting: what it's doing, or why it couldn't start, or the machine it waits for.
export function LaunchCard({ launch: l }: { launch: Launch }) {
  const cloud = useLaunchCloud(l);
  const group = useThreadGroup(l.group);
  const where = (l.root || "").split("/").pop();
  const verb = l.error ? "couldn't start" : l.waiting ? (cloud?.waking ? `starts once ${l.waiting} is awake` : `starts when ${l.waiting} is back`) : l.teleport ? "is teleporting from claude.ai" : l.cloning ? `is cloning ${repoName(l.cloning)}` : l.step ? `is ${l.step.replace(/^./, (c) => c.toLowerCase())}` : "is starting";
  return (
    <article className="card post" style={hueVars(l.agent)}>
      <header className="post-head">
        <Avatar agent={l.agent} />
        <div className="post-who">
          <b>{agentOf(l.agent).name}</b>
          {agentOf(l.agent).offline && (
            <>
              {" "}
              <span className="on">offline</span>
            </>
          )}{" "}
          <span className="verb">{verb}</span>
          <div className="post-meta">
            <MachineChip thread={l} />
            <span>{where}</span>
            <PageChip id={l.page} />
            {group && <GroupChip group={group} />}
            {l.branch && <span className="chip chip--branch">{l.branch}</span>}
            {l.guest_of && <GuestOfChip hostId={l.guest_of} />}
            <span>{ago(l.at)}</span>
          </div>
        </div>
      </header>
      <h2 className="post-title">
        {l.teleport ? (
          <a href={webUrl(l.prompt) || "#"} target="_blank" rel="noopener">
            {l.prompt.replace(/^https:\/\//, "")}
          </a>
        ) : (
          plainMentions(l.prompt.split("\n")[0])
        )}
      </h2>
      <LaunchState launch={l} />
    </article>
  );
}

export function CodeResultCard({ row, compact }: { row: FlowCard; compact?: boolean }) {
  return (
    <a className={`act-row fp-row flow-result-card${compact ? "" : " card"}`} href={flowResultHref(row.routine, row.id)}>
      <Icon name="code" />
      <span className="fp-row-t">
        <b>{row.name}</b>
        {row.summary && <small>{row.summary}</small>}
      </span>
      <span className={row.status === "Failed" ? "chip chip--off" : "chip"}>{row.status}</span>
      <time>{ago(row.at)}</time>
    </a>
  );
}

// Memoized: a feed update changes a card or two, and keeps every other record as it was, so only those draw again (each
// card's own store subscriptions still redraw it when what it shows changes).
// `minute` draws every card again once a minute, for what says how long ago (a card used to draw again on each update of
// any card).
export const FeedCard = memo(function FeedCard({ k, record }: { k: string; record: FeedList["records"][string] | undefined; minute?: number }) {
  if (!record) return null;
  if (k.startsWith("thread:")) return <ThreadCard thread={record as Thread} />;
  if (k.startsWith("launch:")) return <LaunchCard launch={record as Launch} />;
  if (k.startsWith("page:")) return <PageFeedCard page={record as PageRow} />;
  if (k.startsWith("their:")) return <TheirFeedCard card={record as TheirCard} />;
  if (k.startsWith("task:")) return <TaskFeedCard task={record as TaskRow} />;
  if (k.startsWith("fpost:")) return <FeedPostCard fpost={record as FPostRow} />;
  if (k.startsWith("result:")) return <CodeResultCard row={record as FlowCard} />;
  return null;
});
// Show more, at a list's end while it has more.
export function FeedMore({ feed }: { feed: FeedList | null }) {
  const [, again] = useState(0);
  if (!feed?.next) return null;
  return (
    <button
      className="feed-more"
      type="button"
      onClick={() => {
        feedMore();
        again((n) => n + 1);
      }}
    >
      {feedMoreBusy() ? "Loading…" : "Show more"}
    </button>
  );
}
// A list's cards (q/feed's records, lib/feed.ts), threads starting on top, and Show more while there's more.
export function FeedCards({ feed }: { feed: FeedList | null }) {
  const minute = useNow(60_000);
  if (!feed) return null;
  const any = feed.list.some((k) => feed.records[k]);
  // Subthreads are on their parent's card: the server's list leaves them out (feed.ts).
  return (
    <>
      {feed.list.map((k) => (
        <FeedCard key={k} k={k} record={feed.records[k]} minute={minute} />
      ))}
      {any && <FeedMore feed={feed} />}
    </>
  );
}
