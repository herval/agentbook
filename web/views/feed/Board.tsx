// The Board mode (lib/app-mode.ts, mocked in mockups/feed-board): its threads in four columns, the
// Status filter's own: Idle, Running, Needs you and Done (herval's order, 2026-12-16). A card says who and where, the
// groups, tasks and pages its thread is on (changed only on the thread it opens, with + and ×: herval, 2026-12-23),
// the thread's title, and one thing more by its column: what it asks you (answered right there when it's a button's
// worth), what it's doing, what it last said, or what it finished with; and its pull request. In a column the feed's
// sort decides the order. Idle shows 8 and then Show N more; Done shows the past week and links the older ones. Threads
// still starting are on top of Running. Only threads: pages, tasks and posts have no status, so they stay in Cards and Compact.
// No dragging (herval, 2026-12-13): a card's column is its thread's state, set by its agent; you move a thread by
// answering it, writing to it or archiving it (its corner, on hover).
// A click anywhere on a card opens its thread over the board (BoardThread.tsx), which the address has (&open=<thread>).
import { useCallback, useState } from "react";
import type { ReactNode } from "react";
import { agentName } from "../../lib/agents.ts";
import { nowOf } from "../../lib/feed.ts";
import { ago, hueVars, plural } from "../../lib/format.ts";
import { go, openHref, openOn, pushHash, scopeHref, threadHref, useRoute } from "../../lib/route.ts";
import { getApp, threadRow, useApp } from "../../lib/store.ts";
import type { AppState } from "../../lib/store.ts";
import { showsAsLive, showsAsNeeds } from "../../lib/sub-status.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { saidShort } from "../../lib/said.ts";
import { firstPara } from "../../lib/subs.ts";
import type { FeedList, LaunchRow as Launch, Question, Thread } from "../../lib/types.ts";
import { Avatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { useBarSet } from "../../components/ScopeBar.tsx";
import { narrowHere } from "../../components/bar/scope.ts";
import type { HereName } from "../../components/bar/scope.ts";
import { FeedMore } from "../../components/ThreadCard.tsx";
import { ArchiveLaunch, RetryLaunch, retriable, TrustButton, untrustedStart } from "../../components/ThreadRow.tsx";
import { untrustedIn } from "../../components/thread/Bubble.tsx";
import type { AskingThread } from "../../components/bar/bell.ts";
import { answerQ, choicesOf, threadQs } from "../../components/post/Ask.tsx";
import { PutChips } from "../../components/post/PostHead.tsx";
import { Hl } from "../../components/post/util.tsx";
import { archivable, archiveThread } from "../../components/thread/Actions.tsx";
import { DismissAsk } from "../../components/thread/DismissAsk.tsx";
import { BoardPr, whereOf, Who } from "./board-parts.tsx";
import { BoardThread } from "./BoardThread.tsx";

type Lane = "needs" | "running" | "idle" | "done";
const LANES: [Lane, string, string][] = [
  ["idle", "Idle", "Nothing idle."],
  ["running", "Running", "Nothing running."],
  ["needs", "Needs you", "Nothing waits for you."],
  ["done", "Done", "Nothing done this week."],
];
const IDLE_SHOWN = 8;
const WEEK = 7 * 864e5;

// Its column, as the Status filter has it (pages.ts inFilter), with a subthread's state on its parent as the feed's
// cards show it (sub-status.ts): Needs you, Running (a turn going, or waiting), Done (its work declared done), Idle.
function boardLane(t: Thread, st: AppState = getApp()): Lane {
  if (showsAsNeeds(t, st) || (t.open_questions || 0) > 0) return "needs";
  if (showsAsLive(t, st) || t.effective === "waiting" || t.effective === "starting") return "running";
  return t.finished ? "done" : "idle";
}
const threadsOf = (F: FeedList | null) => (F?.list || []).filter((k) => k.startsWith("thread:")).map((k) => F.records[k] as Thread | undefined).filter((t): t is Thread => !!t);
const latest = (t: Thread) => t.notable_at || t.updated || t.started || "";
// What it last said: its last reply's verdict line, or the reply itself, or its latest update, as the Inbox's rows.
export function lastSaid(t: Thread): string {
  const m = (t.last_messages || []).filter((x) => x.from === "agent").at(-1);
  return (m?.shape?.verdict?.line ? String(m.shape.verdict.line) : "") || (m?.text ? plainLine(saidShort(m.text)) : "") || t.updates?.at(-1)?.text || t.text || "";
}
// A reply's first paragraph as a line, without its markdown's marks (bold, code, a link's, a heading's or a list's).
export const plainLine = (text: string) =>
  (firstPara(text) || "")
    .replace(/^(#+|>|[-*]|\d+\.)\s+/, "")
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
    .replace(/\*\*|`/g, "");

// The thread open over it (&open=<thread>): a card's, or any thread's address while Board is the mode (route.ts inMode).
export function BoardOpen() {
  const asked = openOn(useRoute());
  const close = useCallback(() => pushHash(openHref(getApp().route)), []);
  // A start, or a new thread being written (the Workbench's and the chat's), isn't a thread to open here.
  return asked && asked !== "new" && !asked.startsWith("launch:") ? <BoardThread id={asked} close={close} /> : null;
}

export function FeedBoard({ name = "feed", feed: F }: { name?: "feed" | HereName; feed: FeedList | null }) {
  const { scope } = useBarSet(name);
  const [more, setMore] = useState(false);
  const threads = threadsOf(F);
  useApp((st) => st.data?.workspaces); // its cards' workspace names
  // A question asked or answered, or a subthread needing you or working, moves a thread between columns, and back.
  useApp((st) => threads.map((t) => `${t.id}:${boardLane(t, st)}`).join());
  if (!F) return null;
  const starting = F.list.filter((k) => k.startsWith("launch:")).map((k) => F.records[k] as unknown as Launch | undefined).filter((l): l is Launch => !!l && !l.post);
  const by: Record<Lane, Thread[]> = { needs: [], running: [], idle: [], done: [] };
  for (const t of threads) by[boardLane(t)].push(t);
  const week = by.done.filter((t) => Date.now() - Date.parse(latest(t)) < WEEK);
  const older = by.done.length - week.length;
  const col = (k: Lane, name: string, none: string) => {
    const list = k === "done" ? week : k === "idle" && !more ? by.idle.slice(0, IDLE_SHOWN) : by[k];
    const n = by[k].length + (k === "running" ? starting.length : 0);
    const hidden = k === "idle" ? by.idle.length - list.length : 0;
    return (
      <section key={k} className="board-col" data-board-lane={k} aria-label={name}>
        <h2 className="board-h">
          <span className="fb-mark">{k === "done" ? <Icon name="check" /> : <i className={`fb-dot fb-dot--${k === "needs" ? "needs" : k === "running" ? "live" : "ring"}`} />}</span>
          <span>{name}</span>
          <span className="n">{n}</span>
        </h2>
        {k === "running" && starting.map((l) => <StartingCard key={l.id} l={l} />)}
        {list.map((t) => (
          <BoardCard key={t.id} t={t} lane={k} />
        ))}
        {hidden > 0 && (
          <button className="fcol-more" type="button" onClick={() => setMore(true)}>
            Show {hidden} more
          </button>
        )}
        {k === "done" && older > 0 ? (
          <p className="board-empty">
            {week.length ? "" : "Nothing done this week. "}
            <button className="link-btn" type="button" onClick={() => (name === "feed" ? go(scopeHref("feed", scope, "done")) : narrowHere(getApp().route, scope, "done"))}>
              {plural(older, "older one")}
            </button>
          </p>
        ) : !n ? (
          <p className="board-empty">{none}</p>
        ) : null}
      </section>
    );
  };
  return (
    <>
      <div className="board fboard">{LANES.map(([k, name, none]) => col(k, name, none))}</div>
      <FeedMore feed={F} />
    </>
  );
}

function BoardCard({ t, lane }: { t: Thread; lane: Lane }) {
  const where = whereOf(t);
  const unread = !!t.unread && lane !== "needs";
  const at = latest(t);
  let body: ReactNode = null;
  if (lane === "needs") body = <BoardAsk t={t} />;
  else if (lane === "running") body = <RunningLine t={t} />;
  else {
    const said = lastSaid(t);
    if (said)
      body =
        lane === "done" ? (
          <p className="fcard-say is-done">
            <Icon name="check" />
            <span>{plainMentions(said)}</span>
          </p>
        ) : (
          <p className="fcard-say">{plainMentions(said)}</p>
        );
  }
  return (
    <article className={`bcard fcard${lane === "needs" ? " is-needs" : ""}${lane === "done" ? " is-finished" : ""}${unread ? " is-unread" : ""}`} data-thread={t.id} style={hueVars(t.agent)}>
      <div className="fcard-top">
        <Who t={t} />
        {where && <span className="where">{where}</span>}
        {at && (
          <time className={unread ? "time--unread" : undefined} dateTime={at}>
            {ago(at)}
          </time>
        )}
      </div>
      <div className="post-meta fcard-on">
        <PutChips thread={t} edit={false} />
      </div>
      <a className="bcard-t" href={threadHref(t.id)}>
        {t.pinned && <Icon name="pin" />}
        <Hl text={t.title || t.label || "Untitled thread"} />
      </a>
      {body}
      <BoardPr t={t} />
      {archivable(t) && (
        <button className="fcard-x" type="button" title="Archive" aria-label={`Archive ${t.title || "this thread"}`} onClick={() => void archiveThread(t.id, true, true)}>
          <Icon name="archive" />
        </button>
      )}
    </article>
  );
}

// What it asks you (or a guest in it asks, by name): a permission's Allow and Deny, an approval's two, or a choice of
// up to three short options, right on the card; anything longer opens the thread at its question. One that asks in its reply (or waits in a prompt of
// its own) says what, and Reply opens it.
const SHORT = 24;
function BoardAsk({ t }: { t: Thread }) {
  const all = useApp((st) => st.data?.questions);
  const row = useApp((st) => threadRow(t.id, st)) as AskingThread | undefined;
  const own = (t as Thread & { questions?: Question[] }).questions;
  const q = threadQs(t, Array.isArray(own) ? own : all || []).find((x) => !x.answered);
  const answer = (value: string) => void answerQ(q.id, { value });
  if (!q)
    return (
      <div className="bcard-ask">
        <p>{plainMentions(row?.asking?.line || lastSaid(t) || "Needs you")}</p>
        <div className="bcard-acts">
          <a className="btn btn--dark btn--sm" href={threadHref(t.id)}>
            Reply
          </a>
          <DismissAsk s={row || t} className="btn btn--sm" />
        </div>
      </div>
    );
  const asker = q.post === t.id ? t : (t.guests || []).find((g) => g.id === q.post) || t;
  const choices = choicesOf(q);
  // A call to an MCP server is answered where all it would send is: in the thread.
  const inline = q.mcp ? false : q.kind === "permission" || q.kind === "approve" || (q.kind === "choice" && choices.length <= 3 && choices.every((c) => c.label.length <= SHORT));
  return (
    <div className="bcard-ask">
      {q.kind === "permission" ? (
        <p>
          <b>{asker.label || agentName(asker.agent)}</b> wants to use {q.tool_name || "a tool"}
          {q.preview ? (
            <>
              : <code>{q.preview.slice(0, 80)}</code>
            </>
          ) : null}
        </p>
      ) : asker !== t ? (
        <p>
          <b>{asker.label || agentName(asker.agent)}</b> asks: {plainMentions(q.title)}
        </p>
      ) : (
        <p>{plainMentions(q.title)}</p>
      )}
      <div className="bcard-acts">
        {inline ? (
          choices.map((c, i) => (
            <button key={c.value} className={`btn btn--sm${i ? "" : " btn--dark"}`} type="button" onClick={() => answer(c.value)}>
              {c.label}
            </button>
          ))
        ) : (
          <a className="btn btn--dark btn--sm" href={threadHref(t.id, `ask=${encodeURIComponent(q.id)}`)}>
            Answer
          </a>
        )}
      </div>
    </div>
  );
}

// What it's doing: its latest step while it runs, else what it last said.
function RunningLine({ t }: { t: Thread }) {
  const live = useApp(() => nowOf(t.id));
  const step = live?.step?.title || live?.step?.text || "";
  const said = step || lastSaid(t);
  return (
    <p className="fcard-live">
      <i className="pulse" />
      <span>{said ? plainMentions(said) : "Working"}</span>
    </p>
  );
}

// A thread still starting, on top of Running: waiting for its machine, starting, or why it couldn't, with what the
// Cards view's card offers for that (ThreadCard.tsx LaunchState): Trust and retry for a folder Claude Code doesn't
// trust yet, else Retry, and Archive in its corner.
function StartingCard({ l }: { l: Launch }) {
  const trust = untrustedStart(l);
  const folder = trust ? untrustedIn(l.error) || l.cwd || l.root || "" : "";
  return (
    <article className="bcard fcard is-starting" data-launch={l.id} style={hueVars(l.agent)}>
      <div className="fcard-top">
        <Avatar agent={l.agent} size="av--xs" />
        <b>{agentName(l.agent) || "The agent"}</b>
        {l.at && <time dateTime={l.at}>{ago(l.at)}</time>}
      </div>
      <span className="bcard-t">{plainMentions(l.prompt.split("\n")[0])}</span>
      <p className="fcard-live">
        {l.error ? (
          <>
            <span className="chip launch-failed">Couldn't start</span>
            <span title={trust ? folder : l.error}>{trust ? `Claude Code doesn't trust ${folder.split("/").filter(Boolean).pop() || folder} yet.` : l.error}</span>
          </>
        ) : l.waiting ? (
          <span className="chip chip--off">Waits for {l.waiting}</span>
        ) : (
          <>
            <i className="pulse" />
            <span>Starting</span>
          </>
        )}
      </p>
      {(trust || retriable(l)) && <div className="bcard-acts">{trust ? <TrustButton launch={l} /> : <RetryLaunch launch={l} />}</div>}
      {l.error && (
        <ArchiveLaunch launch={l} className="fcard-x" label="Archive">
          <Icon name="archive" />
        </ArchiveLaunch>
      )}
    </article>
  );
}
