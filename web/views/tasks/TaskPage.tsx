// A task's page (#/tasks/:id): where it stands, its title and all of its body, and its Links (Links.tsx): the threads
// on it (any number: the ones it was sent to, the ones linked to it from here or from a thread, the one that left it to
// you), the branches and pull requests it ships, its group and its pages. You edit, tick, send and delete it here as
// on your list, and link anything to it or unlink it. Clicking a task's title anywhere opens it.
import { useEffect, useState, type ReactNode } from "react";
import { agentName, threadCalled, threadName, workspaces } from "../../lib/agents.ts";
import { dayWords, daysTo } from "../../../plugin/shared/days.ts";
import { agoText } from "../../lib/format.ts";
import { useLoad } from "../../lib/hooks.ts";
import { pageHref, threadHref, useRoute } from "../../lib/route.ts";
import { takeRows } from "../../lib/store.ts";
import type { TaskRow, TaskSeen, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar } from "../../components/Avatar.tsx";
import { Composer } from "../../components/Composer.tsx";
import { CopyLink } from "../../components/CopyLink.tsx";
import { Icon, type IconName } from "../../components/Icon.tsx";
import { Loading } from "../../components/Loading.tsx";
import { Shell, ShellMsg } from "../../components/Shell.tsx";
import { linked } from "../../components/thread/Plain.tsx";
import { WsChip } from "../../components/tasks/Chips.tsx";
import { TaskLinks } from "../../components/tasks/Links.tsx";
import { SetChanges, setChangesCount, setChgParts, setStory, type HistEvent } from "../../components/tasks/ShipCard.tsx";
import { TaskEditForm, TaskSource, TaskSourceNote, TaskTick } from "../../components/tasks/TaskRow.tsx";
import { connectorName, deleteTask, editTask, leaveTask, me, pageById, setUi, taskById, taskMine, taskPeople, taskStatus, threadsOnTask, useTasksUi } from "../../components/tasks/tasks.ts";
import { shipOfTask, type TaskShip } from "../../components/worktrees/ship.ts";
import { sessionById, useWipRows, useWorld } from "../../components/worktrees/wips.ts";
import { usePending } from "../../components/people/AskedElsewhere.tsx";
import { canEdit, isOwner, mayOn } from "../../lib/may.ts";
import { roleOf } from "../../../plugin/shared/roles.ts";
import { Share } from "../../components/people/Share.tsx";
import { Sharing } from "../../components/people/Sharing.tsx";

function Facts({ items, acts = null }: { items: [IconName | "", ReactNode, string?][]; acts?: ReactNode }) {
  const list = items.filter(([, node]) => node);
  if (!list.length && !acts) return null;
  return (
    <div className="wip-facts">
      {list.map(([ico, node, title], i) => (
        <span className="wf" key={i} title={title || undefined}>
          {ico ? <Icon name={ico} /> : null}
          <span>{node}</span>
        </span>
      ))}
      {acts}
    </div>
  );
}
// Its work, in tabs: each [key, label, { n, node }] (or none, to leave one out); the first open unless you picked
// another.
function Tabs({ tabs, on, pick }: { tabs: [string, string, { n?: ReactNode; node: ReactNode } | null][]; on: string; pick: (k: string) => void }) {
  const list = tabs.filter(([, , t]) => t);
  if (!list.length) return null;
  const at = list.find(([k]) => k === on) || list[0];
  return (
    <>
      <nav className="wip-tabs" role="tablist">
        {list.map(([k, label, t]) => (
          <button key={k} type="button" role="tab" className={k === at[0] ? "is-on" : ""} aria-selected={k === at[0]} onClick={() => pick(k)}>
            {label}
            {t.n != null && t.n !== "" && t.n !== 0 ? <span className="n">{t.n}</span> : null}
          </button>
        ))}
      </nav>
      <div className="wip-tab" role="tabpanel">
        {at[2].node}
      </div>
    </>
  );
}

const TaskWord = ({ t }: { t: TaskRow }) => {
  const st = taskStatus(t);
  return (
    <span className={`wst tst--${st.k}`}>
      {st.icon ? <Icon name={st.icon as IconName} /> : <i className="pulse" />}
      {st.word}
    </span>
  );
};

// Its head: where it stands and where it lives, its title with its tick box, all of its body, and a line of who
// it's from and for, with Delete at its end. Click the title or the body to edit them.
function TaskHead({ t }: { t: TaskRow }) {
  const editing = useTasksUi((s) => s.taskEdit === t.id);
  const ws = t.workspace && workspaces().find((w) => w.id === t.workspace);
  // One you're not on (you see a thread it's in) is only to read.
  const ro = t.on === false;
  // Its title and body are an Editor's to change, and ticking it off.
  const fixed = ro || !canEdit(t);
  const note = t.note?.trim();
  const edit = (at: string | null) => (e: React.MouseEvent) => !(e.target as HTMLElement).closest("a, button") && editTask(taskById(t.id), at);
  const body = editing ? null : note ? (
    <div className="tk-body" onClick={fixed ? undefined : edit("note")}>
      {linked(note)}
    </div>
  ) : t.done || fixed ? null : (
    <div className="tk-body is-empty" onClick={edit("note")}>
      Add details
    </div>
  );
  const title = editing ? (
    <TaskEditForm t={t} />
  ) : (
    <h1 className="wip-title tk-title" title={t.done || fixed ? undefined : "Click to edit"} onClick={t.done || fixed ? undefined : edit(null)}>
      {t.text}
    </h1>
  );
  const from = t.from && sessionById(t.from);
  const by = t.done && t.done_by === "agent" ? sessionById(t.done_post) : null;
  // Its link (not a thread's own to-do's), and for an Owner, Delete.
  const acts =
    editing || t.on === false ? null : (
      <span className="tk-acts">
        {t.scope ? null : <CopyLink kind="task" id={t.id} className="wf-btn wf-btn--plain" words />}
        {isOwner(t) ? (
          <button className="wf-btn" type="button" onClick={() => void deleteTask(t)}>
            <Icon name="x" />
            Delete
          </button>
        ) : null}
      </span>
    );
  // Whose it is, when it isn't yours.
  const who = taskMine(t) ? null : (
    <span>
      <b>@{t.owner_name}</b>'s
    </span>
  );
  const done = t.done ? (
    <>
      Done {agoText(t.done_at)}
      {by ? (
        <>
          , ticked off by{" "}
          <a href={threadHref(by.id)}>
            <b>{threadName(by)}</b>
          </a>
        </>
      ) : t.done_by === "sync" ? (
        `, closed in ${connectorName(t.source || {})}`
      ) : t.done_user && t.done_user !== me() ? (
        <>
          , ticked off by <b>@{t.done_user}</b>
        </>
      ) : null}
    </>
  ) : null;
  return (
    <article className={`card wip-page tk-page${t.done ? " is-done" : ""}`}>
      <div className="wip-ref">
        <TaskWord t={t} />
        <TaskSource t={t} />
        {ws ? <WsChip w={ws} /> : null}
        {t.scope || t.on === false || editing ? null : <TaskShare t={t} />}
      </div>
      <div className="tk-top">
        <TaskTick t={t} title />
        {title}
      </div>
      {body}
      <Facts
        items={[
          ["calendar", t.day && !t.done ? <b className={daysTo(t.day) < 0 ? "is-late" : undefined}>{dayWords(t.day)}</b> : null],
          ["clock", t.at ? `Added ${agoText(t.at)}` : "", t.at ? new Date(t.at).toLocaleString() : ""],
          [
            "",
            from ? (
              <>
                <Avatar agent={from.agent} size="av--xs" />
                <span>
                  from{" "}
                  <a href={threadHref(from.id)}>
                    <b>{threadName(from)}</b>
                  </a>
                </span>
              </>
            ) : null,
          ],
          [
            "",
            (t.agent || t.for) && !t.done ? (
              <>
                {t.for ? <PersonAvatar who={t.for} size="av--xs" /> : <Avatar agent={t.agent} size="av--xs" />}
                <span>
                  for <b>{t.for ? (t.for === me() ? "you" : `@${t.for}`) : agentName(t.agent)}</b>
                </span>
              </>
            ) : null,
          ],
          ["check", done],
          ["", who],
        ]}
        acts={acts}
      />
      <TaskSourceNote t={t} />
    </article>
  );
}

// Who's on it, each with their role (Sharing). They all see its threads' work.
function TaskShare({ t }: { t: TaskRow }) {
  const full = useLoad<{ task: TaskRow }>(`/api/tasks/${encodeURIComponent(t.id)}`, t.posts.length);
  const agents = full.data?.task.agents;
  const pending = usePending("task", t.id);
  return (
    <Share people={[...(taskMine(t) ? [] : [t.owner_name || "?"]), ...taskPeople(t)].filter((u, i, all) => u !== me() && all.indexOf(u) === i)} pending={pending.map((p) => p.user)} agents={(agents || []).map((a) => a.id)} can={isOwner(t)}>
      {(close) => (
        <Sharing
          kind="task"
          id={t.id}
          may={mayOn(t)}
          owner={t.owner_name || me()}
          people={(t.people || []).map((p) => ({ user: p.user, role: roleOf(p) }))}
          agents={agents}
          most={taskMine(t) ? "own" : full.data?.task.agents_most || null}
          opens={() => ({ threads: threadsOnTask(t).filter((s) => s.mine !== false).map(threadCalled) })}
          leaving={({ agent }) => (agent ? threadsOnTask(t).filter((s) => s.agent === agent).map(threadCalled) : [])}
          leave={() => void leaveTask(t, t.id)}
          onChange={full.reload}
          small
          onClose={close}
        />
      )}
    </Share>
  );
}

// What happened to it, oldest first: added (or left to you, or brought in by a connector), each time it was sent,
// each thread linked to it and by whom, what happened to what it ships (setStory), and ticked off.
function taskHistory(t: TaskRow, x: TaskShip): HistEvent[] {
  const ev = setStory(x);
  const who = (s: Thread | undefined) =>
    s ? (
      <a className="who" href={threadHref(s.id)}>
        {threadName(s)}
      </a>
    ) : (
      "A thread"
    );
  const name = (s: Thread | undefined) => (s ? <a href={threadHref(s.id)}>{s.title || threadName(s)}</a> : "a thread");
  const from = t.from && sessionById(t.from);
  // A person: you, or someone else on a task shared with you; one from before tasks were shared is its owner.
  const person = (u: string | null | undefined) => (!u || u === me() ? "You" : <b>@{u}</b>);
  const given = t.given;
  const to = given?.to ? given.to === me() ? "you" : <b>@{given.to}</b> : null;
  const added = !!to && given!.at === t.at;
  if (t.at)
    ev.push({
      at: t.at,
      node: t.from && (t.lead || added) ? (
        <span>
          {who(from)} booked the task{added ? <> for {to}</> : null}
        </span>
      ) : t.from ? (
        <span>
          {who(from)} left the task for {taskMine(t) ? "you" : <b>@{t.owner_name}</b>}
        </span>
      ) : added ? (
        <span>
          {person(t.owner_name)} added the task for {to}
        </span>
      ) : t.source ? (
        <span>
          It came in from {connectorName(t.source)}
          {t.source.key ? ` (${t.source.key})` : ""}
        </span>
      ) : (
        <span>{person(t.owner_name)} added it</span>
      ),
    });
  if (to && !added)
    ev.push({
      at: given!.at,
      node: (
        <span>
          {given!.post ? who(sessionById(given!.post)) : person(t.owner_name)} gave {to} the task
        </span>
      ),
    });
  for (const e of t.sent || [])
    ev.push({
      at: e.at,
      node: (
        <span>
          {person(e.user || t.owner_name)} sent it to <b>{agentName(e.agent) || "an agent"}</b>
        </span>
      ),
    });
  for (const e of t.posts || []) {
    if (e.post === t.from) continue;
    const s = sessionById(e.post);
    ev.push({
      at: e.at,
      node:
        e.by === "you" ? (
          <span>
            {person(e.user || t.owner_name)} linked {name(s)}
          </span>
        ) : e.by === "agent" ? (
          <span>{who(s)} linked its thread</span>
        ) : (
          <span>{who(s)} started on it</span>
        ),
    });
  }
  for (const e of t.pages || []) {
    const p = pageById(e.page);
    if (!p || !e.at || e.at === t.at) continue;
    ev.push({
      at: e.at,
      node: (
        <span>
          {e.by === "agent" ? "An agent put it" : "You put it"} on <a href={pageHref(p)}>{p.title}</a>
        </span>
      ),
    });
  }
  if (t.done && t.done_at) {
    const by = t.done_by === "agent" ? sessionById(t.done_post) : null;
    ev.push({ at: t.done_at, cls: "landed", node: by ? <span>{who(by)} ticked it off</span> : t.done_by === "sync" ? <span>{connectorName(t.source || {})} closed it</span> : <span>{person(t.done_user || t.owner_name)} ticked it off</span> });
  }
  return ev.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}
function TaskHistory({ ev }: { ev: HistEvent[] }) {
  const all = useTasksUi((s) => s.wipAll);
  const shown = all ? ev : ev.slice(-20);
  return (
    <ol className="tk-hist">
      {ev.length > shown.length ? (
        <li className="more">
          <button type="button" onClick={() => setUi({ wipAll: true })}>
            Show {ev.length - shown.length} earlier
          </button>
        </li>
      ) : null}
      {shown.map((e, i) => (
        <li key={i} className={e.cls || undefined}>
          {e.node}
          <time title={new Date(e.at).toLocaleString()}>{agoText(e.at)}</time>
        </li>
      ))}
    </ol>
  );
}

// Its page's column and crumbs, or, `over` the board (views/feed/BoardTask.tsx), what's in it alone.
function TaskFrame({ t, over, children }: { t: TaskRow; over: boolean; children: ReactNode }) {
  if (over) return <div className="feed">{children}</div>;
  return (
    <Shell>
      <p className="crumbs">
        <a href="#/tasks">Tasks</a>
        <span className="sep">/</span>
        <span>{t.text}</span>
      </p>
      <div className="feed">{children}</div>
    </Shell>
  );
}

// A task that isn't on your list, opened by its link, as the server has it, with the threads on it you may see; or,
// gone, a word that it is.
function TaskSeenPage({ id, over }: { id: string; over: boolean }) {
  const seen = useLoad<TaskSeen>(`/api/tasks/${encodeURIComponent(id)}`);
  useWorld();
  useWipRows();
  // Its threads as rows the page has, for what it ships to say who's on each.
  useEffect(() => void (seen.data && takeRows(seen.data.threads)), [seen.data]);
  if (seen.loading && !seen.data) return <Loading />;
  if (seen.error || !seen.data?.task)
    return (
      <ShellMsg back={false}>
        <p>This task isn't on your list anymore: it was deleted, or done more than two weeks ago.</p>
        <a className="btn" href="#/tasks">
          Your Tasks
        </a>
      </ShellMsg>
    );
  const t: TaskRow = { ...seen.data.task, on: seen.data.task.on ?? taskMine(seen.data.task) };
  const rows = seen.data.threads || [];
  // What it ships and its History, only to read.
  const x = shipOfTask(t);
  const hist = taskHistory(t, x);
  return (
    <TaskFrame t={t} over={over}>
      <TaskHead t={t} />
      <TaskLinks t={t} x={x} threads={rows} />
      {hist.length ? (
        <section className="card tk-sec">
          <h2 className="tk-h">History</h2>
          <TaskHistory ev={hist} />
        </section>
      ) : null}
    </TaskFrame>
  );
}

export const TaskPage = () => <TaskView id={useRoute().id} />;
export function TaskView({ id, over = false }: { id: string; over?: boolean }) {
  useWorld();
  useWipRows();
  const [tab, setTab] = useState("history");
  const t = taskById(id);
  if (!t) return <TaskSeenPage id={id} over={over} />;
  const x = shipOfTask(t);
  // Its History, and, once it ships two or more, what each of them changes.
  const hist = taskHistory(t, x);
  const chg = setChgParts(x).length >= 2;
  const histTab = hist.length ? { node: <TaskHistory ev={hist} /> } : null;
  return (
    <TaskFrame t={t} over={over}>
      <TaskHead t={t} />
      {/* The feed's composer, for a thread on it, above its links as on the feed (not once it's done). */}
      {t.done || !canEdit(t) ? null : <Composer task={t.id} />}
      <TaskLinks t={t} x={x} threads={threadsOnTask(t)} />
      {chg ? (
        <section className="card tk-sec tk-tabs">
          <Tabs
            on={tab}
            pick={setTab}
            tabs={[
              ["history", "History", histTab],
              ["changes", "Changes", { n: setChangesCount(x) || "", node: <SetChanges x={x} /> }],
            ]}
          />
        </section>
      ) : hist.length ? (
        <section className="card tk-sec">
          <h2 className="tk-h">History</h2>
          <TaskHistory ev={hist} />
        </section>
      ) : null}
    </TaskFrame>
  );
}
