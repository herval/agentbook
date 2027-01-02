// The Board mode (lib/app-mode.ts, mocked in mockups/feed-board): To do, which has your
// open tasks with no thread on them still going (herval, 2026-12-27: the others are chips on their threads' cards), then its threads in four columns, the Status filter's own (so the board has no Status menu: herval, 2026-12-31): Idle, Running, Needs you and Done
// (herval's order, 2026-12-16). A card says who and where, the
// groups, tasks and pages its thread is on (changed only on the thread it opens, with + and ×: herval, 2026-12-23),
// the thread's title, and one thing more by its column: what it asks you (answered right there when it's a button's
// worth), what it's doing, what it last said, or what it finished with; and its pull request. In a column the feed's
// sort decides the order. Idle shows 8 and then Show N more; Done shows the past week and then the older ones too, once you ask. Threads
// still starting are on top of Running. Pages and posts have no status, so they stay in Cards and Compact.
// Archived, at the bar's end, adds a last column with the archived ones, each with Unarchive (herval, 2026-12-31).
// To do's cards are the Tasks board's (components/tasks/Board.tsx): dragged up and down To do and nowhere else. One you tick leaves at once, with Undo for a few seconds (herval, 2026-12-28).
// No dragging a thread (herval, 2026-12-13): a card's column is its thread's state, set by its agent; you move a thread by
// answering it, writing to it or archiving it (its corner, on hover).
// A click anywhere on a card opens its thread or its task over the board (BoardThread.tsx, BoardTask.tsx), which the
// address has (&open=<thread>, &open=task:<id>).
import { useCallback, useEffect, useRef, useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { agentName, threadLabelled, threadName } from "../../lib/agents.ts";
import { useArchived } from "../../lib/archived.ts";
import { useChrome } from "../../lib/chrome.ts";
import { nowOf } from "../../lib/feed.ts";
import { ago, hueVars, plural } from "../../lib/format.ts";
import { openHref, openOn, parseRoute, pushHash, taskOn, threadHref, useRoute } from "../../lib/route.ts";
import { useDraft } from "../../lib/hooks.ts";
import { getApp, threadRow, useApp } from "../../lib/store.ts";
import type { AppState } from "../../lib/store.ts";
import { showsAsLive, showsAsNeeds } from "../../lib/sub-status.ts";
import { plainMentions } from "../../lib/mentions.tsx";
import { lastSaid } from "../../../plugin/shared/last-said.ts";
import type { FeedList, LaunchRow as Launch, Question, Scope, TaskRow, Thread } from "../../lib/types.ts";
import { Avatar } from "../../components/Avatar.tsx";
import { Icon } from "../../components/Icon.tsx";
import { useBarSet } from "../../components/ScopeBar.tsx";
import { dropBoxPicks } from "../../components/bar/compose.ts";
import type { HereName } from "../../components/bar/scope.ts";
import { FeedMore } from "../../components/ThreadCard.tsx";
import { StartError } from "../../components/StartError.tsx";
import { TaskAdd } from "../../components/TasksCard.tsx";
import { TaskCard, taskLane } from "../../components/tasks/Board.tsx";
import { SharedTaskCard } from "../../components/tasks/SharedTask.tsx";
import { forgetTicked, inHand, inScope, oneOf, openTasks, pageById, setUi, taskGroups, taskLaunches, tasksLens, theirTasks, useTasksUi } from "../../components/tasks/tasks.ts";
import { sessionById } from "../../components/worktrees/wips.ts";
import { ArchiveLaunch } from "../../components/ThreadRow.tsx";
import type { AskingThread } from "../../components/bar/bell.ts";
import { answerQ, choicesOf, threadQs, useCovers } from "../../components/post/Ask.tsx";
import { PutChips } from "../../components/post/PostHead.tsx";
import { Hl } from "../../components/post/util.tsx";
import { archivable, archiveThread } from "../../components/thread/Actions.tsx";
import { DismissAsk } from "../../components/thread/DismissAsk.tsx";
import { Coded } from "../../components/thread/Plain.tsx";
import { BoardPr, whereOf, Who } from "./board-parts.tsx";
import { BoardTask } from "./BoardTask.tsx";
import { BoardThread } from "./BoardThread.tsx";

type Lane = "needs" | "running" | "idle" | "done";
const LANES: [Lane, string, string][] = [
  ["idle", "Idle", "Nothing idle."],
  ["running", "Running", "Nothing running."],
  ["needs", "Needs you", "Nothing waits for you."],
  ["done", "Done", "Nothing done this week."],
];
const SHOWN = 8; // in To do and Idle, until Show N more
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

// The thread open over it (&open=<thread>): a card's, or any thread's address while Board is the mode (route.ts inMode).
export function BoardOpen() {
  const route = useRoute();
  const asked = openOn(route);
  const task = taskOn(route);
  const close = useCallback(() => pushHash(openHref(getApp().route)), []);
  if (task) return <BoardTask key={task} id={task} close={close} />;
  // A start, or a new thread being written (the Workbench's and the chat's), isn't a thread to open here.
  return asked && asked !== "new" && !asked.startsWith("launch:") ? <BoardThread id={asked} close={close} /> : null;
}

// A task's link on the board, a card's or a chip's on a thread's card, opens over it. The link stays the task's page, for
// a new tab.
function openTask(e: MouseEvent) {
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const href = (e.target as Element).closest("a[href]")?.getAttribute("href") || "";
  const r = href.startsWith("#/tasks/") ? parseRoute(href) : null;
  if (r?.name !== "task") return;
  e.preventDefault();
  pushHash(openHref(getApp().route, `task:${r.id}`));
}

// Archived, in the board's bar: its column shown or not. There once something is archived.
export function ArchivedToggle({ feed: F, on, set }: { feed: FeedList | null; on: boolean; set: (on: boolean) => void }) {
  if (!on && !F?.counts.states.archived) return null;
  return (
    <div className={`fb-f fb-archived${on ? " is-set" : ""}`}>
      <button className="fb-opt" type="button" aria-pressed={on} aria-label="Archived" title="Archived" onClick={() => set(!on)}>
        <Icon name="archive" />
        <span className={on ? "fb-v" : undefined}>Archived</span>
      </button>
    </div>
  );
}

// `none`: what the page says with no threads, shown once there's nothing to do either. `archived`: with its column.
export function FeedBoard({ name = "feed", id = "", feed: F, none: nothing = null, archived = false }: { name?: "feed" | HereName; id?: string; feed: FeedList | null; none?: ReactNode; archived?: boolean }) {
  const { scope } = useBarSet(name);
  // A group's, a workspace's or an agent's page has the tasks of that one.
  const tasksIn: Scope = name === "feed" || name === "people" ? scope : { ...scope, [name]: [id] };
  const todo = useTodo(tasksIn);
  const [more, setMore] = useState(false);
  const [old, setOld] = useState(false);
  const threads = threadsOf(F);
  useApp((st) => st.data?.workspaces); // its cards' workspace names
  // A question asked or answered, or a subthread needing you or working, moves a thread between columns, and back.
  useApp((st) => threads.map((t) => `${t.id}:${boardLane(t, st)}`).join());
  if (!F) return null;
  if (nothing && !archived && !todo.tasks.length && !todo.theirs.length) return nothing;
  const starting = F.list.filter((k) => k.startsWith("launch:")).map((k) => F.records[k] as unknown as Launch | undefined).filter((l): l is Launch => !!l && !l.post);
  const by: Record<Lane, Thread[]> = { needs: [], running: [], idle: [], done: [] };
  for (const t of threads) by[boardLane(t)].push(t);
  const week = by.done.filter((t) => old || Date.now() - Date.parse(latest(t)) < WEEK);
  const older = by.done.length - week.length;
  const col = (k: Lane, name: string, none: string) => {
    const list = k === "done" ? week : k === "idle" && !more ? by.idle.slice(0, SHOWN) : by[k];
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
            <button className="link-btn" type="button" onClick={() => setOld(true)}>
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
      <div className={`board fboard${archived ? " has-archived" : ""}`} onClick={openTask}>
        <TodoColumn {...todo} scope={tasksIn} />
        {LANES.map(([k, name, none]) => col(k, name, none))}
        {archived && F.ask ? <ArchivedColumn ask={F.ask} count={F.counts.states.archived || 0} /> : null}
      </div>
      <FeedMore feed={F} />
    </>
  );
}

// The archived ones, as the bar and the search narrow the board. Where the columns scroll sideways, it comes into view.
function ArchivedColumn({ ask, count }: { ask: string; count: number }) {
  const { shelf, more, showMore, back } = useArchived(ask, count);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const board = ref.current?.closest(".board");
    board?.scrollTo({ left: board.scrollWidth });
  }, []);
  return (
    <section ref={ref} className="board-col" data-board-lane="archived" aria-label="Archived">
      <h2 className="board-h">
        <span className="fb-mark">
          <Icon name="archive" />
        </span>
        <span>Archived</span>
        {shelf && <span className="n">{shelf.total}</span>}
      </h2>
      {shelf?.threads.map((t) => (
        <BoardCard key={t.id} t={t} lane={t.finished ? "done" : "idle"} back={() => back(t.id)} />
      ))}
      {more > 0 && (
        <button className="fcol-more" type="button" onClick={showMore}>
          Show {more} more
        </button>
      )}
      {shelf && !shelf.threads.length ? <p className="board-empty">Nothing archived.</p> : null}
    </section>
  );
}

// Whether a thread is on a task and not in Done: starting, running, waiting for you or idle. Not the one that left you the
// task, which is yours to do, nor one that's archived or couldn't start.
function going(t: TaskRow, st: AppState): boolean {
  const threads = (t.posts || []).filter((e) => e.post !== t.from).map((e) => sessionById(e.post));
  return threads.some((s) => s && !s.archived && !s.talk && boardLane(s, st) !== "done") || taskLaunches(t, st.data?.launches).some((l) => !l.error);
}
// Your open tasks with none going, in your order, as the bar and the search narrow them, then the ones of contacts you're on.
// Not what a thread with a goal booked and starts itself.
function useTodo(scope: Scope) {
  useApp((s) => s.data);
  useApp((s) => s.rows);
  const words = useChrome((c) => c.q).toLowerCase().split(/\s+/).filter(Boolean);
  const said = (...text: (string | null | undefined)[]) => words.every((w) => text.join(" ").toLowerCase().includes(w));
  return {
    tasks: openTasks().filter((t) => !t.done && !inHand(t) && !going(t, getApp()) && inScope(tasksLens.of, t, scope) && said(t.text, t.note, t.source?.key)),
    theirs: theirTasks("todo", scope).filter((x) => said(x.title)),
  };
}
function TodoColumn({ tasks, theirs, scope }: ReturnType<typeof useTodo> & { scope: Scope }) {
  const [more, setMore] = useState(false);
  const [draft] = useDraft("task-new");
  // What you tick here isn't kept, crossed out, on the Tasks page's list.
  useEffect(() => forgetTicked, []);
  const adding = useTasksUi((s) => s.taskNew) || !!draft;
  const n = tasks.length + theirs.length;
  const mine = more ? tasks : tasks.slice(0, SHOWN);
  const others = more ? theirs : theirs.slice(0, SHOWN - mine.length);
  const hidden = n - mine.length - others.length;
  // The + opens the box for a new task, or closes the box when nothing is in it.
  const plus = () => {
    if (!adding) dropBoxPicks("task-new");
    setUi({ taskNew: !adding || !!draft });
  };
  const group = oneOf(scope, "group");
  return (
    <section className="board-col" data-board-lane="todo" aria-label="To do" {...taskLane("todo", (t) => (t.done ? "done" : "todo"))}>
      <h2 className="board-h">
        <span className="fb-mark">
          <Icon name="tasks" />
        </span>
        <span>To do</span>
        <span className="n">{n}</span>
        <button className="icon-btn" type="button" data-task-new aria-label="New task" title="New task" onClick={plus}>
          <Icon name="plus" />
        </button>
      </h2>
      {adding && (
        <div className="bcard is-editing">
          <TaskAdd page={pageById(oneOf(scope, "page")) || null} ws={oneOf(scope, "workspace")} agent={oneOf(scope, "agent")} group={taskGroups().find((g) => g.id === group)?.id || null} />
        </div>
      )}
      {mine.map((t) => (
        <TaskCard key={t.id} t={t} feed />
      ))}
      {others.map((x) => (
        <SharedTaskCard key={`${x.by}/${x.id}`} x={x} feed />
      ))}
      {hidden > 0 && (
        <button className="fcol-more" type="button" onClick={() => setMore(true)}>
          Show {hidden} more
        </button>
      )}
      {!n && !adding ? <p className="board-empty">Nothing to do.</p> : null}
    </section>
  );
}

// `back`: on an archived one, whose corner has Unarchive: called once it's back.
function BoardCard({ t, lane, back }: { t: Thread; lane: Lane; back?: () => void }) {
  const where = whereOf(t);
  const unread = !!t.unread && lane !== "needs" && !back;
  const put = back ? "Unarchive" : "Archive";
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
        <Hl text={t.title || threadLabelled(t) || "Untitled thread"} />
      </a>
      {body}
      <BoardPr t={t} />
      {archivable(t) && (
        <button className="fcard-x" type="button" title={put} aria-label={`${put} ${t.title || "this thread"}`} onClick={() => void (back ? archiveThread(t.id, false).then((ok) => ok && back()) : archiveThread(t.id, true, true))}>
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
  // A call to an MCP server is answered where all it would send is, a change to your Vault where its keys are, and a plan
  // where its steps are: in the thread.
  const inline = q.mcp || q.vault || q.goal_steps?.length ? false : q.kind === "permission" || q.kind === "approve" || (q.kind === "choice" && choices.length <= 3 && choices.every((c) => c.label.length <= SHORT));
  return (
    <div className="bcard-ask">
      {q.kind === "permission" ? (
        <p>
          <b>{threadName(asker)}</b> wants to use {q.tool_name || "a tool"}
          {q.preview ? (
            <>
              : <code>{q.preview.slice(0, 80)}</code>
            </>
          ) : null}
        </p>
      ) : asker !== t ? (
        <p>
          <b>{threadName(asker)}</b> asks: <Coded text={plainMentions(q.title)} />
        </p>
      ) : (
        <p>
          <Coded text={plainMentions(q.title)} />
        </p>
      )}
      <div className="bcard-acts">
        {inline ? (
          choices.map((c, i) => (
            <button key={c.value} className={`btn btn--sm${i ? "" : " btn--dark"}`} type="button" onClick={() => answer(c.value)}>
              <Coded text={c.label} />
            </button>
          ))
        ) : (
          <a className="btn btn--dark btn--sm" href={threadHref(t.id, `ask=${encodeURIComponent(q.id)}`)}>
            Answer
          </a>
        )}
      </div>
      <Covers q={q} />
    </div>
  );
}

function Covers({ q }: { q: Question }) {
  const covers = useCovers(q);
  return covers ? <p className="muted">{covers}</p> : null;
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

// A thread still starting, on top of Running: waiting for its machine, starting, or why it couldn't, with the box the
// Cards view's card has for that, and Archive in its corner.
function StartingCard({ l }: { l: Launch }) {
  return (
    <article className="bcard fcard is-starting" data-launch={l.id} style={hueVars(l.agent)}>
      <div className="fcard-top">
        <Avatar agent={l.agent} size="av--xs" />
        <b>{agentName(l.agent) || "The agent"}</b>
        {l.at && <time dateTime={l.at}>{ago(l.at)}</time>}
      </div>
      <span className="bcard-t">{plainMentions(l.prompt.split("\n")[0])}</span>
      {l.error ? (
        <StartError className="err-box--compact" launch={l} />
      ) : (
        <p className="fcard-live">
          {l.waiting ? (
            <span className="chip chip--off">Waits for {l.waiting}</span>
          ) : (
            <>
              <i className="pulse" />
              <span>Starting</span>
            </>
          )}
        </p>
      )}
      {l.error && (
        <ArchiveLaunch launch={l} className="fcard-x" label="Archive">
          <Icon name="archive" />
        </ArchiveLaunch>
      )}
    </article>
  );
}
