// On a task's page, its Links: everything it's linked to in one list, a row each: the threads on it, the pull requests
// and branches it ships (ShipCard.tsx), its group and its pages. Add finds any of yours and links it; × unlinks one.
import { useEffect, type ReactNode } from "react";
import { threadName } from "../../lib/agents.ts";
import { artType, typeOfPage } from "../../lib/artifacts.ts";
import { ago, groupStyle, pageStyle } from "../../lib/format.ts";
import { canEdit, isOwner } from "../../lib/may.ts";
import { post } from "../../lib/api.ts";
import { groupHref, pageHref, theirThingHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { GroupRow, PageRow, TaskRow, Thread } from "../../lib/types.ts";
import { Avatar, PersonAvatar, ThingFace } from "../Avatar.tsx";
import { groupAsk, groupThreads, useGroupUi } from "../groups/groups.ts";
import { SeeFirst } from "../groups/SeeFirst.tsx";
import { Icon } from "../Icon.tsx";
import { MenuPick, type MenuRow } from "../MenuPick.tsx";
import { useTheirThreads } from "../people/AskedElsewhere.tsx";
import { LaunchRow, ThreadRow } from "../ThreadRow.tsx";
import { shipWips, tasksOfPart, wipItemOf, type TaskShip } from "../worktrees/ship.ts";
import { wipWhy, wipWsName } from "../worktrees/wips.ts";
import { WipDot } from "../worktrees/Timeline.tsx";
import { GrIco, PgIco } from "./Chips.tsx";
import { ShipRows, UnlinkX } from "./ShipCard.tsx";
import { groupById, linkableThreads, linkPage, linkThread, taskGroups, taskLaunches, taskMine, taskMovedText, taskPageIds, taskPagesOf } from "./tasks.ts";

const setGroup = (t: TaskRow, group: string | null) => post(`/api/tasks/${encodeURIComponent(t.id)}`, { group });
const putPart = (t: TaskRow, item: object, remove = false) => post(`/api/tasks/${encodeURIComponent(t.id)}/items`, { item, ...(remove ? { remove: true } : {}) });
// Unlinking one says so, with Undo: its row is gone.
async function unlink(name: string, off: () => Promise<{ ok: boolean }>, on: () => Promise<unknown>) {
  if ((await off()).ok) toast(`Unlinked ${name}.`, { label: "Undo", run: () => void on() });
}

// How many of each kind Add shows before you type.
const TOP = 3;
const section = (divider: string, rows: MenuRow[]): MenuRow[] => {
  if (!rows.length) return [];
  const more = rows.length > TOP + 1 ? rows.length - TOP : 0;
  return [{ divider }, ...rows.map((r, i) => (more && i >= TOP ? { ...r, later: true } : r)), ...(more ? [{ hint: `${more} more: type to find one` }] : [])];
};
// Add: what isn't linked yet, of each kind the newest first. A task is in one group, so another one moves it, and
// that's its creator's to do.
function LinkAdd({ t, x, threads }: { t: TaskRow; x: TaskShip; threads: Thread[] }) {
  const pages = useApp((s) => s.data?.pages);
  const now = groupById(t.group);
  const here = new Set(x.parts.map((p) => p.id));
  const wips = shipWips()
    .filter((w) => !here.has(w.id))
    .sort((a, b) => Number(a.state === "clear") - Number(b.state === "clear") || b.at.localeCompare(a.at))
    .slice(0, 80);
  const on = new Set(taskPageIds(t));
  const rows = [
    ...section("Thread", linkableThreads(new Set(threads.map((s) => s.id))).map((s) => ({ value: `thread|${s.id}`, text: s.title || threadName(s), face: <Avatar agent={s.agent} size="av--xs" />, note: ago(s.updated || s.started) }))),
    ...section(
      "Pull request or worktree",
      wips.map((w) => {
        const other = tasksOfPart(w)[0];
        const pr = w.kind === "pr";
        return { value: `part|${w.id}`, text: w.title, find: [pr ? `#${w.number} ${w.pr.url}` : "", w.branch, w.title, wipWsName(w)].join(" "), face: <WipDot w={w} />, note: pr ? `#${w.number}` : w.worktree ? "worktree" : "branch", title: other ? `Also on ${other.text}` : wipWhy(w) };
      }),
    ),
    ...section("Group", taskMine(t) ? taskGroups().filter((g) => g.id !== t.group).map((g) => ({ value: `group|${g.id}`, text: g.name, face: <GrIco g={g} />, title: now ? `Moves the task out of ${now.name}` : "" })) : []),
    ...section(
      "Page",
      (pages || [])
        .filter((p) => !p.archived && !on.has(p.id))
        .sort((a, b) => Number(!!b.mine) - Number(!!a.mine) || (b.updated || "").localeCompare(a.updated || ""))
        .map((p) => ({ value: `page|${p.id}`, text: p.title, face: <PgIco p={p} />, note: ago(p.updated) })),
    ),
  ];
  if (!rows.length) return null;
  const pick = (v: string) => {
    const at = v.indexOf("|");
    const [kind, id] = [v.slice(0, at), v.slice(at + 1)];
    if (kind === "thread") return void linkThread(t.id, id);
    if (kind === "page") return void linkPage(t.id, id);
    const w = kind === "part" && wips.find((y) => y.id === id);
    if (w) return void putPart(t, wipItemOf(w));
    const g = kind === "group" && groupById(id);
    // Everyone in the group sees the task: who that is comes first (SeeFirst, under the card's head).
    if (g) groupAsk(g, "task", t.text, () => void setGroup(t, g.id).then((r) => r.ok && toast(taskMovedText(t, g.id))));
  };
  return (
    <MenuPick
      id={`task-links:${t.id}`}
      label="Add link"
      title=""
      face={
        <>
          <Icon name="plus" />
          <span className="opt-v">Add</span>
        </>
      }
      rows={rows}
      none
      find
      what="thread, PR, group or page"
      menuClass="put-menu lk-menu"
      onPick={pick}
    />
  );
}

// A group or a page it's in: its face, its name, and what it is.
function ThingLink({ href, style, face, name, sub, end }: { href: string; style: React.CSSProperties; face: ReactNode; name: string; sub: string; end?: ReactNode }) {
  return (
    <a className="act-row" href={href} style={style}>
      {face}
      <span>
        <b>{name}</b>
        <small>{sub}</small>
      </span>
      {end}
    </a>
  );
}
const GroupLink = ({ g }: { g: GroupRow }) => {
  const n = groupThreads(g).length;
  return <ThingLink href={groupHref(g)} style={groupStyle(g)} face={<ThingFace kind="group" of={g} className="pg-ico gr-ico" />} name={g.name} sub={["Group", n ? `${n} ${n === 1 ? "thread" : "threads"}` : ""].filter(Boolean).join(" · ")} end={g.archived ? <span className="chip">Archived</span> : null} />;
};
const PageLink = ({ p }: { p: PageRow }) => (
  <ThingLink
    href={pageHref(p)}
    style={pageStyle(p)}
    face={<ThingFace kind="page" of={p} className="pg-ico" />}
    name={p.title}
    sub={[artType(typeOfPage(p))?.one, p.about || p.last?.summary].filter(Boolean).join(" · ")}
    end={
      <>
        {p.archived ? <span className="chip">Archived</span> : null}
        <time>{ago(p.updated)}</time>
      </>
    }
  />
);

export function TaskLinks({ t, x, threads }: { t: TaskRow; x: TaskShip; threads: Thread[] }) {
  const starting = taskLaunches(t, useApp((s) => s.data?.launches));
  const theirs = useTheirThreads(taskMine(t) ? "task" : null, t.id);
  // The group just picked for it, while who'll see it is said (groupAsk); gone with the page.
  const asked = useGroupUi((s) => (s.ask?.kind === "task" ? groupById(s.ask.gid) : null));
  useEffect(() => () => useGroupUi.setState({ ask: null }), [t.id]);
  const g = groupById(t.group);
  const pages = taskPagesOf(t);
  const edits = canEdit(t);
  const n = starting.length + threads.length + theirs.length + x.parts.length + (g ? 1 : 0) + pages.length;
  return (
    <section className="card tk-sec tk-links">
      <h2 className="tk-h">
        Links
        {n ? <span className="n">{n}</span> : null}
        <span className="tk-h-end">{edits ? <LinkAdd t={t} x={x} threads={threads} /> : null}</span>
      </h2>
      {asked ? <SeeFirst g={asked} kind="task" /> : null}
      {n ? (
        <ul className="act-list tk-threads">
          {starting.map((l) => (
            <li key={l.id}>
              <LaunchRow launch={l} />
            </li>
          ))}
          {threads.map((s) => (
            <li className="tk-thread" key={s.id}>
              <ThreadRow thread={s} />
              {/* Only a thread's owner, or the task's, unlinks it; you link your own threads. */}
              {isOwner(t) || (edits && s.mine !== false) ? <UnlinkX onClick={() => void unlink(s.title || threadName(s), () => linkThread(t.id, s.id, false), () => linkThread(t.id, s.id))} /> : null}
            </li>
          ))}
          {/* Threads people on other agentbooks put on it: their copies here, read only. */}
          {theirs.map((s) => (
            <li key={s.key}>
              <a className="act-row" href={theirThingHref(s.username!, s.key)}>
                <PersonAvatar who={s.username} />
                <span>
                  <b>{s.title || "A thread"}</b>
                  <small>{[`@${s.username}'s`, s.state].filter(Boolean).join(" · ")}</small>
                </span>
                <time>{ago(s.updated)}</time>
              </a>
            </li>
          ))}
          <ShipRows t={t} x={x} onOut={(p) => void unlink(p.item!.ref || p.item!.title, () => putPart(t, { id: p.item!.id }, true), () => putPart(t, p.item!))} />
          {g ? (
            <li className="tk-thread">
              <GroupLink g={g} />
              {taskMine(t) ? <UnlinkX onClick={() => void unlink(g.name, () => setGroup(t, null), () => setGroup(t, g.id))} /> : null}
            </li>
          ) : null}
          {pages.map((p) => (
            <li className="tk-thread" key={p.id}>
              <PageLink p={p} />
              {edits ? <UnlinkX onClick={() => void unlink(p.title, () => linkPage(t.id, p.id, false), () => linkPage(t.id, p.id))} /> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted tk-empty">No links yet.</p>
      )}
    </section>
  );
}
