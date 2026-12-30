// A task on the feed: one card per task, which moves up each time the task changes (task-changes.ts says what
// does: added, sent, a thread on it, a page, someone joining it, a pull request, ticked off, reopened). Its head says
// the latest change and who made it; under the title, its body, what it ships, its threads (each keeps its own card
// too) and what happened to it, newest at the bottom. Compact, it's one row (TaskRowLine).
import { useState, type ReactNode } from "react";
import { agentName, threadLabelled, threadName, workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { ago, agoText, hueVars } from "../../lib/format.ts";
import { agentHref, taskHref, threadHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { canEdit } from "../../lib/may.ts";
import { toast } from "../../lib/toast.ts";
import type { TaskRow, Thread } from "../../lib/types.ts";
import { taskChanges, type TaskChange } from "../../../plugin/shared/task-changes.ts";
import { Avatar, PersonAvatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { LaunchRow, ThreadRow } from "../ThreadRow.tsx";
import { WsChip } from "../tasks/Chips.tsx";
import { BrandIcon } from "../tasks/connectors.tsx";
import { SetBar, ships } from "../tasks/Ship.tsx";
import { TaskTick } from "../tasks/TaskRow.tsx";
import { connectorName, me, pageById, sendTask, sentOn, taskGoing, taskLaunches, taskMine, taskStatus, threadsOnTask, tickTask } from "../tasks/tasks.ts";
import { linked } from "../thread/Plain.tsx";
import { sessionById } from "../worktrees/wips.ts";
import { landWord, setRest, shipOfTask } from "../worktrees/ship.ts";
import { Hl } from "./util.tsx";

// Who made a change, as the card's head and its History say it: a thread (its agent's face), a person, or the
// connector or GitHub that did it.
type Who = { name: string; thread?: Thread | null; user?: string | null; brand?: string | null };
// What each change says: on the card's head, of "a task"; in its History, of "it", a link to the thread it went to
// (`to`) once there's one.
type Said = { who: Who; head: string; line: string; cls?: string; to?: string | null };

// A pull request as "#123": from its link, else from what was said of it ("You put #123 … in.").
const prRef = (url?: string, text?: string) => (url?.match(/\/pull\/(\d+)/) ? `#${url.match(/\/pull\/(\d+)/)[1]}` : text?.match(/#\d+/)?.[0] || "a pull request");
const personWho = (u: string | null | undefined): Who => ({ name: !u || u === me() ? "You" : `@${u}`, user: u || null });
const threadWho = (id: string | null | undefined): Who => {
  const s = id ? sessionById(id) : null;
  return { name: threadLabelled(s) || "An agent", thread: s || null };
};

export function saysOf(t: TaskRow, c: TaskChange): Said {
  const owner = t.owner_name;
  const src = (t.source || {}) as { connector?: string; kind?: string };
  const srcWho: Who = { name: connectorName(src), brand: src.kind || "plug" };
  const to = c.to === me() ? "you" : `@${c.to}`;
  switch (c.kind) {
    case "added":
      if (c.by === "agent" && (t.lead || c.to)) return { who: threadWho(c.post), head: `booked a task${c.to ? ` for ${to}` : ""}`, line: `booked the task${c.to ? ` for ${to}` : ""}` };
      if (c.by === "agent") {
        const whom = taskMine(t) ? "you" : `@${owner}`;
        return { who: threadWho(c.post), head: `left ${whom} a task`, line: `left it for ${whom}` };
      }
      if (c.by === "sync") return { who: srcWho, head: `brought in ${t.source?.key || "an issue"}`, line: `brought it in${t.source?.key ? ` (${t.source.key})` : ""}` };
      if (c.to) return { who: personWho(owner), head: `added a task for ${to}`, line: `added the task for ${to}` };
      return { who: personWho(owner), head: "added a task", line: "added it" };
    case "given":
      return { who: c.by === "agent" ? threadWho(c.post) : personWho(owner), head: `gave ${to} a task`, line: `gave ${to} the task` };
    case "sent": {
      const to = agentName(c.agent) || "an agent";
      return { who: personWho(c.user || owner), head: `sent a task to ${to}`, line: `sent it to ${to}`, to: c.post && sessionById(c.post) ? c.post : null };
    }
    case "started":
      return { who: threadWho(c.post), head: "started on a task", line: "started on it" };
    case "linked":
      return c.by === "agent" ? { who: threadWho(c.post), head: "took up a task", line: "linked its thread" } : { who: personWho(c.user || owner), head: "linked a thread to a task", line: `linked ${sessionById(c.post)?.title || "a thread"}` };
    case "page": {
      const p = pageById(c.page);
      const on = p?.title || "a page";
      return { who: c.by === "agent" ? { name: "An agent" } : personWho(owner), head: `put a task on ${on}`, line: `put it on ${on}` };
    }
    case "joined":
      return { who: personWho(c.user), head: "joined a task", line: "joined it" };
    case "pr": {
      const ref = prRef(c.url, c.text);
      if (c.pr === "in") return { who: personWho(owner), head: `put ${ref} in a task`, line: `put ${ref} in it` };
      const who = c.post ? threadWho(c.post) : { name: "GitHub", brand: "github" };
      const what = c.pr === "opened" ? `opened ${ref}` : c.pr === "merged" ? `merged ${ref}` : `closed ${ref}`;
      return { who, head: what, line: what, cls: c.pr === "merged" ? "landed" : undefined };
    }
    case "done":
      if (c.by === "agent") return { who: threadWho(c.post), head: "ticked off a task", line: "ticked it off", cls: "landed" };
      if (c.by === "sync") return { who: srcWho, head: "closed a task", line: "closed it", cls: "landed" };
      return { who: personWho(c.user || owner), head: "ticked off a task", line: "ticked it off", cls: "landed" };
    case "reopened":
      if (c.by === "agent") return { who: threadWho(c.post), head: "reopened a task", line: "reopened it" };
      if (c.by === "sync") return { who: srcWho, head: "reopened a task", line: "reopened it" };
      return { who: personWho(c.user || owner), head: "reopened a task", line: "reopened it" };
  }
}

function WhoFace({ who }: { who: Who }) {
  if (who.thread)
    return (
      <a href={agentHref(who.thread.agent)} aria-label={who.name} title={who.name}>
        <Avatar agent={who.thread.agent} on={who.thread.effective === "working"} />
      </a>
    );
  if (who.user) return <PersonAvatar who={who.user} size="" letter={who.user[0].toUpperCase()} />;
  return (
    <span className="av av--brand">
      <BrandIcon kind={who.brand || "plug"} />
    </span>
  );
}

// Where it stands, in a chip: Needs you, Live, Starting, Couldn't start, With an agent, Done (To do says nothing).
export function StatusChip({ t }: { t: TaskRow }) {
  useApp((s) => s.data?.launches);
  const st = taskStatus(t);
  // Sent, and its newest launch has no thread yet: it's starting, or it couldn't.
  const l = st.k === "with" ? taskGoing(t)?.l : null;
  if (l?.error) return <span className="chip chip--off">Couldn't start</span>;
  if (l && !l.waiting)
    return (
      <span className="chip chip--live">
        <i className="pulse" />
        Starting
      </span>
    );
  if (st.k === "needs") return <span className="chip chip--sun">Needs you</span>;
  if (st.k === "live")
    return (
      <span className="chip chip--live">
        <i className="pulse" />
        Live
      </span>
    );
  if (st.k === "done")
    return (
      <span className="chip chip--landed">
        <Icon name="check" />
        Done
      </span>
    );
  if (st.k === "with") return <span className="chip">With an agent</span>;
  return null;
}

// Its body, its first lines.
function noteHead(note: string, cut = 240) {
  let head = note.trim().split("\n").slice(0, 3).join("\n").trimEnd();
  if (head.length > cut * 1.2) {
    const at = head.lastIndexOf(" ", cut);
    head = `${head.slice(0, at > cut * 0.6 ? at : cut).replace(/[\s,;:(–—-]+$/, "")}…`;
  }
  return head;
}

// What it ships, once that's two things or more: the strip, "1 of 4 merged", and where the rest stand.
function ShipLine({ t }: { t: TaskRow }) {
  if (!ships(t)) return null;
  const x = shipOfTask(t);
  const c = x.ss.counts;
  if (c.total < 2) return null;
  const rest = setRest(x);
  return (
    <div className="wp-prog">
      <SetBar x={x} titles />
      <b>
        {c.landed} of {c.total} {landWord(x)}
      </b>
      {rest ? <span className="muted">{rest}</span> : null}
    </div>
  );
}

// Its threads, as its page has them: the ones it just went out as (starting, or that couldn't start), then the ones
// that need you, the ones working, the latest; three, then how many more. The thread that left it for you only once
// the head stops naming it.
function TaskThreads({ t, named }: { t: TaskRow; named?: string | null }) {
  const launches = taskLaunches(t, useApp((s) => s.data?.launches));
  const threads = threadsOnTask(t).filter((s) => !(s.id === t.from && s.id === named));
  const rows = [...launches.map((l) => ({ key: l.id, row: <LaunchRow launch={l} /> })), ...threads.map((s) => ({ key: s.id, row: <ThreadRow thread={s} /> }))];
  if (!rows.length) return null;
  const more = rows.length - 3;
  return (
    <>
      <ul className="act-list tk-threads tkf-threads">
        {rows.slice(0, 3).map((r) => (
          <li className="tk-thread" key={r.key}>
            {r.row}
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <p className="tkf-more">
          <a href={taskHref(t)}>and {more === 1 ? "1 more thread" : `${more} more threads`}</a>
        </p>
      ) : null}
    </>
  );
}

// What happened to it, oldest first: the newest three, and Show all over them.
function TaskCardHistory({ said }: { said: { c: TaskChange; s: Said }[] }) {
  const [all, setAll] = useState(false);
  if (said.length < 2) return null;
  const shown = all ? said : said.slice(-3);
  return (
    <div className="tkf-hist">
      {said.length > shown.length ? (
        <div className="post-fold-top">
          <button className="md-fold post-fold-btn" type="button" onClick={() => setAll(true)}>
            Show all {said.length}
            <Icon name="up" />
          </button>
        </div>
      ) : null}
      <ol className="tk-hist">
        {shown.map(({ c, s }, i) => (
          <li key={i} className={s.cls}>
            <span>
              <b>{s.who.thread ? <a href={threadHref(s.who.thread.id)}>{s.who.name}</a> : s.who.name}</b> {s.to ? <a href={threadHref(s.to)}>{s.line}</a> : s.line}
            </span>
            <time title={new Date(c.at).toLocaleString()}>{agoText(c.at)}</time>
          </li>
        ))}
      </ol>
    </div>
  );
}

const OFF_FEED = "Done: its card is under Archived now, till it's reopened.";

// Archiving a task's card is yours alone: it goes under Archived until the task changes again. The task stays on
// your Tasks as it is. A ticked-off one is under Archived already, till it's reopened.
function TaskArchiveBtn({ t }: { t: TaskRow }) {
  const [busy, setBusy] = useState(false);
  const off = !!t.feed_archived;
  return (
    <button
      className={off ? "is-on" : undefined}
      type="button"
      title={off ? "Put it back on your feed" : "Off your feed until the task changes again. The task itself stays as it is."}
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const res = await post("/api/feed/archive", { task: t.id, archived: !off });
        setBusy(false);
        if (res.ok) toast(off ? "It's back on your feed." : "Archived: it's back on your feed when the task changes. Until then, pick Archived under Threads to find it.");
      }}
    >
      <Icon name="archive" />
      {off ? "Unarchive" : "Archive"}
    </button>
  );
}

export function TaskFeedCard({ task: t }: { task: TaskRow }) {
  useApp((s) => s.rows);
  useApp((s) => s.me);
  const said = taskChanges(t).map((c) => ({ c, s: saysOf(t, c) }));
  const last = said.at(-1);
  const head: Said = last?.s || { who: personWho(t.owner_name), head: "added a task", line: "added it" };
  const ws = t.workspace ? workspaces().find((w) => w.id === t.workspace) : null;
  const thread = head.who.thread;
  const at = t.moved || last?.c.at || t.at;
  return (
    <article className={`card post tk-post${t.done ? " is-done" : ""}`}>
      <header className="post-head" style={thread ? hueVars(thread.agent) : undefined}>
        <WhoFace who={head.who} />
        <div className="post-who">
          <b>{head.who.name}</b> <span className="verb">{head.head}</span>
          <div className="post-meta">
            <span className="chip chip--task">
              <Icon name="tasks" />
              Task
            </span>
            <StatusChip t={t} />
            {ws ? <WsChip w={ws} /> : null}
            {thread ? (
              <a className="chip" href={threadHref(thread.id)}>
                {threadName(thread)}
              </a>
            ) : null}
            {taskMine(t) ? null : <span>@{t.owner_name}'s</span>}
            <span>{ago(at)}</span>
          </div>
        </div>
      </header>
      <h2 className="post-title tkf-title">
        <TaskTick t={t} title doneSays={OFF_FEED} />
        <a href={taskHref(t)}>
          <Hl text={t.text} />
        </a>
      </h2>
      <div className="tkf-in">
        {t.note?.trim() ? <p className="post-text tkf-note">{linked(noteHead(t.note))}</p> : null}
        <ShipLine t={t} />
        <TaskThreads t={t} named={thread?.id} />
        <TaskCardHistory said={said} />
      </div>
      <TaskActs t={t} />
    </article>
  );
}

function TaskActs({ t }: { t: TaskRow }): ReactNode {
  if (!canEdit(t)) return null;
  return (
    <div className="post-acts">
      {t.done ? null : (
        <button type="button" className={sentOn(t) ? undefined : "is-go"} title="Fills the post box above, for an agent to start a thread on it" onClick={() => sendTask(t)}>
          <Icon name="send" />
          Assign agent
        </button>
      )}
      {t.done ? (
        <button type="button" onClick={() => void tickTask(t, false)}>
          <Icon name="undo" />
          Reopen
        </button>
      ) : null}
      {t.done ? null : <TaskArchiveBtn t={t} />}
    </div>
  );
}

// Compact: one row, the tick box, its title, what last changed, and when.
export function TaskRowLine({ task: t }: { task: TaskRow }) {
  useApp((s) => s.rows);
  const last = taskChanges(t).at(-1);
  const s = last ? saysOf(t, last) : null;
  const at = t.moved || last?.at || t.at;
  return (
    <div className={`act-row tkf-row${t.done ? " is-done" : ""}`}>
      <TaskTick t={t} doneSays={OFF_FEED} />
      <a className="tkf-row-t" href={taskHref(t)}>
        <b>
          <Hl text={t.text} />
        </b>
        <small>
          <span className="chip chip--task">Task</span> {s ? `${s.who.name} ${s.line}` : ""}
        </small>
      </a>
      <time>{ago(at)}</time>
    </div>
  );
}
