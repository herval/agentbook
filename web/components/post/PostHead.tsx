// The head of a thread's card (postHead): its name ("Claude firecrest": its agent's and its own), what it's doing,
// and its chips (the machine it runs on, its project and branch, the page, group, tasks and note it's on, the thread
// that started it, when, its status, where it runs, its loops, its guests, its routine), and who can see it in its
// corner.
import { agentWhere, atNames, inCloud, machineInfo, machineOf, many, postOwner, repoName, threadLabelled, threadName, tildeOn, verb, workspaceIds, workspaces, wsWhere } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { ROLE_WORDS, threadRoleOf } from "../../../plugin/shared/roles.ts";
import { PHONE, useMedia } from "../../lib/chrome.ts";
import { setDraft } from "../../lib/hooks.ts";
import { canEdit } from "../../lib/may.ts";
import { markRead, markUnread } from "../../lib/read.ts";
import { agentHref, go, groupHref, noteHref, pageHref, personHref, taskHref, threadHref, threadOwnHref, workspaceHref } from "../../lib/route.ts";
import { agentOf, calledBy, getApp, personOf, threadRow, useApp } from "../../lib/store.ts";
import { statusSubOf } from "../../lib/sub-status.ts";
import { statusSubVerb } from "../../lib/subs.ts";
import { useContext, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ThemedThread } from "../thread/page-ui.ts";
import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { toast } from "../../lib/toast.ts";
import type { GroupRow, NoteRow, PageRow, TaskRow, Thread, WorkspaceRow } from "../../lib/types.ts";
import { ago, groupStyle, hueVars, pageStyle, plural } from "../../lib/format.ts";
import { Avatar, PersonAvatar, ThingFace } from "../Avatar.tsx";
import { MachineChip, StatusChip, WhereChip } from "../Chips.tsx";
import { CopyLink } from "../CopyLink.tsx";
import { Icon } from "../Icon.tsx";
import { MenuPick } from "../MenuPick.tsx";
import type { MenuRow } from "../MenuPick.tsx";
import { RoleAsk, roleOpens } from "../people/RolePick.tsx";
import { contactsOf, rolesFor, share, whoIs } from "../people/Sharing.tsx";
import { ThreadShare } from "../people/Share.tsx";
import { agentRoutineHref } from "../routines/routines.ts";
import { LoopChip } from "./Loops.tsx";
import type { BranchWip } from "./parts.ts";
import { pipelineHref, stepNamed } from "../pipelines/RunRow.tsx";
import { prMeta, wipHref, wipOfPost, wipWhy } from "../worktrees/wips.ts";
import { openNewGroup } from "../groups/groups.ts";
import { addWorkspace } from "../workspaces/addws.ts";
import { Hl, myRoutineHref, seen, useStartedFrom, useThreadGroup, useThreadNote, useThreadPage } from "./util.tsx";

// A thread's guests still in it: not one that was to take it over and couldn't start, which only its box shows
// (Fallback.tsx's FallbacksRefused).
export const guestsOn = (s: Thread | null | undefined) => (s?.guests || []).filter((g) => !seen(g).removed && !(g.over && g.effective === "failed"));
// Who's in a thread's conversation: its own agent first, then its guests, each by its thread's whole name (threadName),
// with what else an @ there can call it (`aka`).
export function together(s: Thread) {
  // A thread of yours has no agent of its own: only its guests.
  const all = [...(s.talk ? [] : [{ id: s.id, agent: s.agent, label: s.label, host: true, effective: s.effective }]), ...guestsOn(s).filter((g) => g.label)];
  return all.map((x) => ({ ...x, name: threadName(x), aka: atNames(x, all) }));
}
// Its page: none for one that's starting or couldn't start, which is no thread yet.
export const guestHref = (g: Pick<Thread, "id" | "label">) => (g.label ? threadHref(g.id) : undefined);
export const guestWords = (g: Thread) => (g.effective === "starting" ? "starting" : g.effective === "failed" ? "couldn't start" : g.effective === "working" ? "working" : g.effective === "needs" ? "needs you" : g.finished ? "done" : g.effective === "done" ? "ended" : "idle");

// A workspace as a chip, with the icon the sidebar gives it, going to its page; `name` says it otherwise, as a
// thread's header does with its project's folder. No workspace: the folder alone, `where` it is.
export function WsChip({ ws, name, where = "" }: { ws: WorkspaceRow | null | undefined; name?: React.ReactNode; where?: string }) {
  if (!ws)
    return (
      <span className="chip chip--ws" title={where || undefined}>
        <Icon name="folder" />
        <span>{name}</span>
      </span>
    );
  return (
    <a className="chip chip--ws" href={workspaceHref(ws.id)} title={`The workspace ${ws.name}\n${wsWhere(ws)}`}>
      <Icon name={ws.repo ? "repo" : "folder"} />
      <span>{name ?? ws.name}</span>
    </a>
  );
}

// A thread's folder can be added as a workspace from its chip: a thread of yours, on a machine of yours (not in a cloud,
// nor on an OpenClaw gateway agentbook reaches through one).
const trackable = (s: Thread) => s.mine !== false && !s.talk && !!s.root && !inCloud(s) && !agentWhere(s.agent).via && !!machineInfo(machineOf(s)).mine;
// A thread's folder that isn't one of your workspaces: its chip opens a menu that adds it as one, as Add a workspace's
// Pick a folder does (a clone of a repo is added as that repo, found on your other machines too), and you stay on the
// thread, whose chip then goes to it.
function TrackChip({ thread: s }: { thread: Thread }) {
  const machine = machineOf(s);
  const where = `${tildeOn(machine, s.root)}${many() ? ` on ${machine}` : ""}`;
  // The repo it's a clone of, if any: only that, as its folder's row is new on every turn of its threads.
  const [remote, url] = useApp(
    useShallow((st) => {
      const f = (st.data?.folders || []).find((x) => x.root === s.root && machineOf(x) === machine);
      return [f?.remote || "", f?.url || ""];
    }),
  );
  const rows: MenuRow[] = [
    { divider: `${where}: not a workspace yet` },
    remote
      ? { value: "add", text: `Add ${repoName(remote)} as a workspace`, face: <Icon name="repo" />, title: `It's a clone of ${repoName(remote)}, so it's added as that repo, and found on your other machines too` }
      : { value: "add", text: "Add it as a workspace", face: <Icon name="plus" />, title: `${where} in your sidebar, with its threads and worktrees` },
  ];
  const face = (
    <>
      <Icon name="folder" />
      <span>
        <Hl text={s.repo} />
      </span>
    </>
  );
  return <MenuPick id={`track:${s.id}`} label="Add it as a workspace" title={`${where}: not a workspace yet. Add it as one`} face={face} rows={rows} none btnClass="chip chip--ws chip--track" menuClass="track-menu" onPick={() => void addWorkspace({ folder: { machine, path: s.root }, ...(remote ? { repo: remote, url: url || undefined } : {}) }, undefined, { stay: true })} />;
}

// A thread's worktree (wipOfPost: the pull request it worked on, else its branch), as its branch chip says it.
function branchWip(s: Thread): BranchWip | null {
  const w = wipOfPost(s);
  if (!w) return null;
  return { href: wipHref(w), why: wipWhy(w), kind: w.kind, prState: w.pr?.state, prMeta: w.kind === "pr" && w.pr ? prMeta(w.pr, w.state) : "", dirty: w.dirty, ahead: w.ahead, worked: w.worked };
}
// A post's branch, and whether its work is on main yet: green with a check once it all landed (a branch
// cleaned up that way too), purple once its pull request merged, crossed out when that was closed or the branch
// was deleted. Until then it ends with what the sidebar's WIP row says: "4 ±" files not committed, "↑2"
// commits not on main, or how its pull request stands.
export function BranchChip({ thread: s }: { thread: Thread }) {
  // What it says of its worktree, field by field, and whether its branch is gone from its folder: it draws again when
  // those change, not on every update of the rows or the folders (whose rows change on every turn).
  const w = useApp(useShallow(() => (s.mine !== false ? branchWip(s) : null)));
  const gone = useApp((st) => {
    const f = s.mine !== false && s.root ? (st.data?.folders || []).find((x) => x.root === s.root && machineOf(x) === machineOf(s)) : null;
    return !!f && Array.isArray(f.branches) && f.branch !== s.branch && !f.branches.some((b) => b.name === s.branch);
  });
  const name = <Hl text={s.branch} />;
  if (!w) {
    if (gone && s.landed === s.branch)
      return (
        <span className="chip chip--branch chip--landed" title={`${s.branch}, cleaned up once everything on it was on main`}>
          <Icon name="check" />
          {name}
        </span>
      );
    if (gone)
      return (
        <span className="chip chip--branch chip--gone" title={`${s.branch} was deleted`}>
          <s>{name}</s>
        </span>
      );
    return <span className="chip chip--branch">{name}</span>;
  }
  const chip = (cls: string, inner: React.ReactNode) => (
    <a className={`chip chip--branch${cls}`} href={w.href} title={`Worktree: ${w.why}`}>
      {inner}
    </a>
  );
  if (w.kind === "pr") {
    if (w.prState === "merged")
      return chip(
        " chip--merged",
        <>
          <Icon name="merge" />
          {name}
        </>,
      );
    if (w.prState === "closed")
      return chip(
        " chip--gone",
        <>
          <Icon name="x" />
          <s>{name}</s>
        </>,
      );
    return chip(
      "",
      <>
        {name}
        <span className="chip-x">{w.prMeta}</span>
      </>,
    );
  }
  const left = [w.dirty ? `${w.dirty} ±` : "", w.ahead ? `↑${w.ahead}` : ""].filter(Boolean).join(" ");
  if (left)
    return chip(
      "",
      <>
        {name}
        <span className="chip-x">{left}</span>
      </>,
    );
  return w.worked
    ? chip(
        " chip--landed",
        <>
          <Icon name="check" />
          {name}
        </>,
      )
    : chip("", name);
}

export function guestHostId(s: { guest_of?: Thread["guest_of"] } | null | undefined): string | null {
  if (!s?.guest_of) return null;
  if (typeof s.guest_of === "string") return s.guest_of;
  return s.guest_of.removed ? null : s.guest_of.id;
}
export function GuestOfChip({ hostId }: { hostId: string | null | undefined }) {
  const host = useApp((st) => (hostId ? threadRow(hostId, st) : null));
  if (!host) return null;
  if (host.talk) {
    const title = host.title || "your thread";
    const short = title.length > 36 ? `${title.slice(0, 35)}…` : title;
    return (
      <a className="chip chip--from" href={threadHref(host.id)} title={`In thread: ${title}`}>
        in {short}
      </a>
    );
  }
  return (
    <a className="chip chip--from" href={threadOwnHref(host.id)} title={`A guest in ${host.label ? threadName(host) : "a thread"}${host.title ? `: ${host.title}` : ""}`}>
      guest in {host.label ? threadName(host) : "a thread"}
    </a>
  );
}

// The thread it's a subthread of: the topmost, for one that another subthread started (`under`).
export function FromChip({ thread: s }: { thread: Thread }) {
  const from = useStartedFrom(s);
  const top = useApp((st) => threadRow(threadRow(s.id, st)?.under || s.under, st));
  const f = from && (top || from);
  if (!f) return null;
  return (
    <a className="chip chip--from" href={threadOwnHref(f.id)} title={f.title || undefined}>
      {s.side_at && <Icon name="side" />}
      subthread of {threadName(f)}
    </a>
  );
}

export const PageChipOf = ({ page: p }: { page: PageRow }) => (
  <a className="chip chip--page" style={pageStyle(p)} href={pageHref(p)} title={`On the page ${p.title}${p.archived ? ", archived" : ""}`}>
    <ThingFace kind="page" of={p} inline />
    <span>
      <Hl text={p.title} />
    </span>
  </a>
);
export function PageChip({ id }: { id: string | null | undefined }) {
  const p = useThreadPage(id);
  return p ? <PageChipOf page={p} /> : null;
}
export const GroupChip = ({ group: g }: { group: GroupRow }) => (
  <a className="chip chip--group" href={groupHref(g)} style={groupStyle(g)} title={`In the group ${g.name}`}>
    <ThingFace kind="group" of={g} inline />
    <span>{g.name}</span>
  </a>
);
export const NoteChip = ({ note: n }: { note: NoteRow }) => (
  <a className="chip chip--note" href={noteHref(n.id)} title={`About the note ${n.title}`}>
    <ThingFace kind="note" of={n} inline />
    <span>{n.title}</span>
  </a>
);
export function PageRef({ id }: { id: string | null | undefined }) {
  const p = useThreadPage(id);
  if (!p) return null;
  return (
    <a className="pg-ref" href={pageHref(p)} style={pageStyle(p)}>
      <ThingFace kind="page" of={p} className="pg-ico" />
      <span className="pg-ref-in">
        <b>{p.title}</b>
        {p.about && <small>{p.about}</small>}
      </span>
      <span className="pg-ref-v">{p.archived ? "Archived" : `v${p.version}`}</span>
    </a>
  );
}
export function NoteRef({ id }: { id: string | null | undefined }) {
  const n = useThreadNote(id);
  if (!n) return null;
  return (
    <a className="pg-ref nt-ref" href={noteHref(n.id)}>
      <ThingFace kind="note" of={n} className="pg-ico" />
      <span className="pg-ref-in">
        <b>{n.title}</b>
        {n.start && <small>{n.start}</small>}
      </span>
      <span className="pg-ref-v">{n.comments ? plural(n.comments, "comment") : "Note"}</span>
    </a>
  );
}
export function GroupRef({ id }: { id: string | null | undefined }) {
  const g = useThreadGroup(id);
  if (!g) return null;
  const brief = String(g.brief || "").split("\n").find((l) => l.trim()) || "";
  return (
    <a className="pg-ref gr-ref" href={groupHref(g)} style={groupStyle(g)}>
      <ThingFace kind="group" of={g} className="gr-ico" />
      <span className="pg-ref-in">
        <b>{g.name}</b>
        {brief && <small>{brief.replace(/[*`]/g, "")}</small>}
      </span>
      <span className="pg-ref-v">{g.archived ? "Archived" : plural(g.posts, "thread")}</span>
    </a>
  );
}

// The tasks a thread is on: on your Tasks (yours, or shared with you), not the to-dos it left on itself.
const threadTasks = (s: Thread, tasks: TaskRow[] = getApp().data?.tasks || []) => tasks.filter((t) => !t.scope && t.posts?.some((e) => e.post === s.id));
const groupMine = (g: GroupRow | null | undefined) => g?.mine !== false;
const pageById = (id: string | null | undefined) => (getApp().data?.pages || []).find((p) => p.id === id);
const groupById = (id: string | null | undefined) => (getApp().data?.groups || []).find((g) => g.id === id);
const taskById = (id: string | null | undefined) => (getApp().data?.tasks || []).find((t) => t.id === id);

// A thread onto a task (`on`), or off it, from its card; with Undo.
export async function putTask(s: Thread, tid: string, on: boolean) {
  const t = taskById(tid);
  const r = await post(`/api/tasks/${encodeURIComponent(tid)}/link`, { post: s.id, linked: on });
  if (r?.ok) toast(on ? `${threadName(s)} is on ${t?.text || "the task"}.` : `${threadName(s)} is off ${t?.text || "the task"}.`, { label: "Undo", run: () => putTask(threadRow(s.id) || s, tid, !on) });
}
// A new task with the thread on it, named after what you typed in the menu's find box, or after the thread; in its
// workspace, and in its group when that's one of yours.
async function putNewTask(s: Thread, typed: string) {
  const text = typed.trim() || s.title || threadName(s);
  const g = s.group && groupById(s.group);
  // Linked as Link a thread links one (its agent hears of it), not with the task's `posts`.
  const r = await post("/api/tasks", { text, workspace: s.workspace || undefined, group: g && groupMine(g) ? g.id : undefined });
  if (r?.ok && (await post(`/api/tasks/${encodeURIComponent(r.data.id)}/link`, { post: s.id })).ok) toast(`${threadName(s)} is on a new task, “${text}”.`, { label: "Open", run: () => go(taskHref(r.data.id)) });
}
// A thread into one of your groups (`v`: its id), out of the one it's in ("~none"), or into a new one ("~new", or
// "~new:" and its name): from its page's Group card, or its card's + menu.
export async function threadGroupTo(s: Thread, v: string, { undo = false } = {}) {
  // New group, named after what you typed in the menu's find box.
  if (v === "~new" || v.startsWith("~new:")) {
    // Groups, with its New group form open and the thread going in it.
    if (v.length > 5) setDraft("group-name", v.slice(5));
    openNewGroup(s.id);
    return;
  }
  const was = s.group && groupById(s.group);
  const back = undo ? { label: "Undo", run: () => threadGroupTo(threadRow(s.id) || s, was?.id || "~none") } : undefined;
  if (v === "~none") {
    if ((await post(`/api/groups/${encodeURIComponent(s.group)}/threads`, { post: s.id, remove: true })).ok) toast(`${threadName(s)} is out of ${was?.name || "the group"}.`, back);
    return;
  }
  const g = groupById(v);
  if ((await post(`/api/groups/${encodeURIComponent(v)}/threads`, { post: s.id })).ok) toast(`${threadName(s)} is in ${g?.name}${was ? `, out of ${was.name}` : ""}.`, back);
}
// A thread into a group or onto a page (`to`: its id), moving it out of the one of that kind it's in, or out of it
// (`to` null), from its card; with Undo, which puts it back where it was.
export async function putIn(s: Thread, kind: string, to: string | null) {
  if (kind === "group") return threadGroupTo(s, to || "~none", { undo: true });
  const was = s.page && pageById(s.page);
  const undo = { label: "Undo", run: () => putIn(threadRow(s.id) || s, kind, was?.id || null) };
  const p = to && pageById(to);
  const r = to ? await post(`/api/pages/${encodeURIComponent(to)}/threads`, { post: s.id }) : was && (await post(`/api/pages/${encodeURIComponent(was.id)}/threads`, { post: s.id, remove: true }));
  if (r?.ok) toast(to ? `${threadName(s)} is on ${p?.title || "the page"}${was ? `, off ${was.title}` : ""}.` : `${threadName(s)} is off ${was?.title}.`, undo);
}

// + on a card: one menu of your open tasks, your groups, your pages (yours, and the ones you help keep) and your
// contacts, with a tick on what it's in and who's on it. A thread is on any number of tasks, so a task's row adds it to
// that one too; a group's or a page's moves it out of the one of that kind it's in; a contact's puts them on it, to see
// it. A ticked row takes it out, or them off. New task makes one with it on it, and New group one
// with it in, each named after what you typed (a new task, after the thread's title when you typed nothing).
const PUT_TASKS = 5;
function putRows(s: Thread): MenuRow[] {
  const d = getApp().data;
  const g = s.group && groupById(s.group);
  const p = s.page && pageById(s.page);
  // The tasks it's on first, then the top of your open ones in your order; the rest show when you type.
  const on = threadTasks(s);
  const rest = (d?.tasks || []).filter((t) => !t.done && !t.scope && !on.includes(t)).sort((a, b) => a.rank - b.rank).slice(0, 200);
  const tasks = [...on, ...rest];
  const later = rest.length > PUT_TASKS + 1 ? new Set(rest.slice(PUT_TASKS)) : new Set<TaskRow>();
  const groups = (d?.groups || []).filter((y) => !y.archived && canEdit(y));
  const pages = (d?.pages || []).filter((y) => !y.archived && (y.mine || y.can_edit));
  // Your contacts, the ones on it first; then those you invited, who get it once they accept.
  const sees = new Set((s.people || []).map((x) => x.user));
  const people = contactsOf(getApp().people).sort((a, b) => Number(sees.has(b.username)) - Number(sees.has(a.username)));
  const waits = new Set((d?.asked?.[`thread:${s.id}`] || []).map((x) => x.user));
  const invited = (d?.invited || []).map((x) => x.user).filter((u) => !sees.has(u) && !people.some((p) => p.username === u));
  const rows = <Y extends { id: string }>(kind: string, list: Y[], cur: Y | null | undefined, name: (y: Y) => string, face: (y: Y) => React.ReactNode): MenuRow[] =>
    list.map((y) => ({ value: `${kind}|${y.id}`, text: name(y), face: face(y), on: y === cur, title: y === cur ? `Remove from ${name(y)}` : cur ? `Moves the thread out of ${name(cur)}` : "" }));
  return [
    ...(tasks.length ? [{ divider: "Task" }, ...tasks.map((t) => ({ value: `task|${t.id}`, text: t.text, face: <Icon name="tasks" />, note: t.done ? "done" : t.mine !== false ? "" : `@${t.owner_name}`, on: on.includes(t), later: later.has(t), title: on.includes(t) ? `Remove from ${t.text}` : "" })), ...(later.size ? [{ hint: `${later.size} more: type to find one` }] : [])] : []),
    ...(groups.length
      ? [
          { divider: "Group" },
          ...rows("group", groups, g || null, (y) => y.name, (y) => (
            <ThingFace kind="group" of={y} className="gr-ico" style={groupStyle(y)} />
          )),
        ]
      : []),
    ...(pages.length
      ? [
          { divider: "Page" },
          ...rows("page", pages, p || null, (y) => y.title, (y) => (
            <ThingFace kind="page" of={y} className="pg-ico" style={pageStyle(y)} />
          )),
        ]
      : []),
    ...(people.length || invited.length
      ? [
          { divider: "Person" },
          ...people.map((u) => ({ value: `person|${u.username}`, text: u.display_name || u.username, note: `@${u.username}`, face: <PersonAvatar who={u.username} size="av--xs" />, on: sees.has(u.username), title: sees.has(u.username) ? `Remove @${u.username}` : "" })),
          ...invited.map((u) => ({ value: `person|${u}`, text: personOf(u).display_name || u, note: waits.has(u) ? "Pending" : "Invited", face: <PersonAvatar who={u} size="av--xs av--pending" />, on: waits.has(u), title: waits.has(u) ? `Remove ${calledBy(u)}` : "" })),
        ]
      : []),
    { divider: "" },
    { value: "~new-task", text: "New task…", face: <Icon name="plus" />, make: "New task", of: "task" },
    { value: "~new-group", text: "New group…", face: <Icon name="plus" />, make: "New group", of: "group" },
  ];
}
async function putPick(s: Thread, v: string) {
  if (v.startsWith("~new-group")) return threadGroupTo(s, `~new${v.slice(10)}`);
  if (v.startsWith("~new-task")) return putNewTask(s, v.slice(10));
  const [kind, to] = v.split("|");
  if (kind === "task") return putTask(s, to, !threadTasks(s).some((t) => t.id === to));
  const cur = kind === "group" ? s.group : s.page;
  await putIn(s, kind, to === cur ? null : to);
}

// In a card's head, the tasks a thread of yours is on, the page it's on, the group it's in and the people you shared it
// with, each a chip with × over its end (while you point at it) that takes it out, or them off; then + (putMenu), which
// puts it in one, or someone on it; with `edit` off (a card on the board), the chips alone.
// Someone else's: its page and group, as chips.
export function PutChips({ thread: s, edit = true }: { thread: Thread; edit?: boolean }) {
  const mine = s.mine !== false && !s.talk;
  const edits = mine && edit;
  const p = useThreadPage(s.page);
  const g = useThreadGroup(s.group);
  const allTasks = useApp((st) => st.data?.tasks);
  const tasks = mine ? threadTasks(s, allTasks || []).filter((t) => !t.done) : [];
  const out = (title: string, run: () => void) =>
    edits ? (
      <button className="put-x" type="button" title={title} aria-label={title} onClick={run}>
        <Icon name="x" />
      </button>
    ) : null;
  return (
    <>
      {tasks.map((t) => (
        <span className="put-in put-in--set" key={t.id}>
          <a className="chip chip--set" href={taskHref(t)} title={`On the task ${t.text}`}>
            <Icon name="tasks" />
            <span>{t.text}</span>
          </a>
          {out(`Remove from ${t.text}`, () => putTask(s, t.id, false))}
        </span>
      ))}
      {p && (
        <span className="put-in" style={pageStyle(p)}>
          <PageChipOf page={p} />
          {out(`Remove from ${p.title}`, () => putIn(s, "page", null))}
        </span>
      )}
      {g && (
        <span className="put-in" style={groupStyle(g)}>
          <GroupChip group={g} />
          {out(`Remove from ${g.name}`, () => putIn(s, "group", null))}
        </span>
      )}
      {mine &&
        (s.people || []).map((u) => (
          <span className="put-in put-in--person" key={u.user}>
            <a className="chip chip--person" href={personHref(u.user)} title={`@${u.user}: ${ROLE_WORDS[threadRoleOf(u)]}`}>
              <PersonAvatar who={u.user} size="av--xs" />
              <span>{u.display_name}</span>
            </a>
            {out(`Remove @${u.user}`, () => void share({ kind: "thread", id: s.id }, u.user, null, { was: threadRoleOf(u) }))}
          </span>
        ))}
      {edits && <PutMenu thread={s} />}
    </>
  );
}
function PutMenu({ thread: s }: { thread: Thread }) {
  // Only the lists it offers (each kept until its own kind changes): the page's data changes on every update, which
  // drew every card's menu again, up to 200 tasks each, shut.
  const tasks = useApp((st) => st.data?.tasks);
  const groups = useApp((st) => st.data?.groups);
  const pages = useApp((st) => st.data?.pages);
  const people = useApp((st) => st.people);
  const invited = useApp((st) => st.data?.invited);
  const waits = useApp((st) => st.data?.asked?.[`thread:${s.id}`]);
  const rows = useMemo(() => putRows(s), [s, tasks, groups, pages, people, invited, waits]);
  // Someone picked in it gets a role next, in a menu in its place.
  const at = useRef<HTMLSpanElement>(null);
  const [who, setWho] = useState<string | null>(null);
  const it = { kind: "thread" as const, id: s.id };
  const pick = (v: string) => {
    if (!v.startsWith("person|")) return void putPick(s, v);
    const user = v.slice(7);
    const on = s.people?.find((x) => x.user === user);
    const waiting = waits?.find((x) => x.user === user);
    if (on) void share(it, user, null, { was: threadRoleOf(on) });
    else if (waiting) void share(it, user, null, { was: waiting.role, invited: true });
    else setWho(user);
  };
  return (
    <span className="put-at" ref={at}>
      <MenuPick id={`put:${s.id}`} label="Task, group, page or person" title="Add to" face={<Icon name="plus" />} rows={rows} none find what="task, group, page or person" btnClass="put-add" menuClass="put-menu" unpick onPick={pick} />
      {who ? <RoleAsk at={at} who={whoIs(who, people?.find((u) => u.username === who))} roles={rolesFor("thread")} on={null} sure={(r) => roleOpens(calledBy(who), r, null, {})} onGive={(r) => void share(it, who, r, { invited: !!invited?.some((x) => x.user === who) })} onClose={() => setWho(null)} /> : null}
    </span>
  );
}

export function GuestFaces({ thread: s }: { thread: Thread }) {
  const gs = guestsOn(s);
  if (!gs.length) return null;
  return (
    <span className="with-mini" title={`With ${gs.map((g) => threadName(g)).join(", ")}`}>
      with{" "}
      <span className="faces">
        {gs.map((g) => (
          <Avatar key={g.id} agent={g.agent} size="av--xs" />
        ))}
      </span>
    </span>
  );
}

// `page`: its card in a list, which names the note it's about and its guests; its own view shows those in full under
// its title and head. Both have its tasks, page and group as chips, with + to put it in one.
const NO_WS: unknown[] = [];
// A card's chips on a phone, on one line: its pin, where it runs, when and its status (`shown`), then how many more there are,
// which shows them all. The rest are drawn all the same, hidden, and counted there: most draw nothing, or several, and
// only they know. The + that puts the thread on something isn't one.
function ShortMeta({ shown, onAll, children }: { shown: ReactNode; onAll: () => void; children: ReactNode }) {
  const rest = useRef<HTMLSpanElement>(null);
  const [n, setN] = useState(0);
  useLayoutEffect(() => {
    const el = rest.current;
    const count = () => setN(el ? [...el.children].filter((c) => !c.matches(".put-at")).length : 0);
    count();
    const mo = new MutationObserver(count);
    if (el) mo.observe(el, { childList: true });
    return () => mo.disconnect();
  }, []);
  return (
    <div className="post-meta post-meta--short">
      {shown}
      <span className="pm-rest" ref={rest}>
        {children}
      </span>
      {n > 0 && (
        <button className="chip chip--more pm-more" type="button" aria-label={`${n} more`} title={`${n} more`} onClick={onAll}>
          +{n}
        </button>
      )}
    </div>
  );
}

export function PostHead({ thread: s, page = false, tools }: { thread: Thread; page?: boolean; tools?: ReactNode }) {
  const layout = useContext(ThemedThread);
  // Its workspace, as its chip says it (WsChip): a workspace is made anew whenever its folders change, which they do
  // on its threads' turns, and drew every card's head again.
  // A thread's page has the workspaces it's in as it last asked for them, so one of yours falls back to the one whose
  // checkout holds its folder, as the server matches them (feed.ts's workspacesOf): a workspace added from its chip
  // shows at once.
  const holds = (w: ReturnType<typeof workspaces>[number]) => !!s.root && w.checkouts.some((c) => c.machine === machineOf(s) && (s.root === c.root || s.root.startsWith(`${c.root}/`)));
  const wsOf = () => workspaces().find((w) => w.id === workspaceIds(s)[0]) || (s.mine !== false && !s.talk ? workspaces().find(holds) : undefined);
  useApp(
    useShallow(() => {
      const w = wsOf();
      return w ? [w.id, w.name, w.repo, wsWhere(w)] : NO_WS;
    }),
  );
  const ws = wsOf();
  const note = useThreadNote(page ? s.id : null);
  const sub = useApp((st) => statusSubOf(s, st));
  const owner = postOwner(s);
  const phone = useMedia(PHONE);
  const [allChips, setAllChips] = useState(false);
  // Its chips, in their order on a wide screen: that it's pinned, where it runs, what it's on, when, its status, and what
  // else it does.
  const pin = s.pinned ? (
    <span className="pinned" title="Pinned">
      <Icon name="pin" />
    </span>
  ) : null;
  const machine = <MachineChip thread={s} />;
  const where = s.repo ? !ws && trackable(s) ? <TrackChip thread={s} /> : <WsChip ws={ws} name={<Hl text={s.repo} />} where={tildeOn(machineOf(s), s.root || "")} /> : null;
  const on = (
    <>
      <PutChips thread={s} />
      {note && <NoteChip note={note} />}
      {s.branch && s.branch !== "HEAD" && <BranchChip thread={s} />}
      <FromChip thread={s} />
      {page && <GuestOfChip hostId={guestHostId(s)} />}
    </>
  );
  const when = (
    <span className={s.unread ? (s.effective === "needs" ? "time--needs" : "time--unread") : undefined} title={`Started ${new Date(s.started).toLocaleString()}`}>
      {ago(s.state === "done" && s.ended ? s.ended : s.updated)}
    </span>
  );
  // The phone bar already names the state. On desktop keep the owner in "Waiting for @…".
  const waiting = s.effective === "waiting";
  // A pipeline's run has how it's going over its row.
  const status = !s.pipeline && (!layout || (layout === "desktop" && !waiting)) ? <StatusChip thread={s} /> : null;
  const after = (
    <>
      <WhereChip thread={s} />
      <LoopChip thread={s} />
      {page && <GuestFaces thread={s} />}
      {seen(s).routine && (
        <a className="chip chip--loop" href={myRoutineHref(seen(s).routine.id)} title={`A run of the routine ${seen(s).routine.name}`}>
          <Icon name="repeat" />
          {seen(s).routine.name}
        </a>
      )}
      {seen(s).routine_in && seen(s).routine_in.id !== seen(s).routine?.id && (
        <a className="chip chip--loop" href={myRoutineHref(seen(s).routine_in.id)}>
          <Icon name="repeat" />
          {seen(s).routine_in.name}
        </a>
      )}
      {seen(s).cron && s.mine !== false && (
        <a className="chip chip--loop" href={agentRoutineHref(s.agent, seen(s).cron.id)}>
          <Icon name="repeat" />
          {seen(s).cron.name}
        </a>
      )}
    </>
  );
  // A pipeline's run is its pipeline's, which only its owner can open.
  const home = s.pipeline ? pipelineHref(s) || undefined : agentHref(s.agent);
  const whose = s.pipeline?.name || agentOf(s.agent).name;
  return (
    <header className="post-head">
      <a href={home} aria-label={whose} title={whose}>
        <Avatar agent={s.agent} on={!s.pipeline && s.effective !== "done"} />
      </a>
      <div className="post-who">
        {/* Its buttons, at the right of its first line: its chips go under them once its words do, rather than in a
            column beside them, one per line on a phone. */}
        <div className="post-tools">
          {!page && !tools && !s.archived && !s.hidden && (
            <button
              type="button"
              className="read-toggle"
              title={s.unread ? "Mark read" : "Mark unread"}
              onClick={() => void (s.unread ? markRead(s.id) : markUnread(s.id))}
            >
              {s.unread ? (
                <>
                  <Icon name="check" />
                  <span>Mark read</span>
                </>
              ) : (
                <span>Mark unread</span>
              )}
            </button>
          )}
          {tools || (!page && <CopyLink kind="thread" id={s.id} />)}
          <ThreadShare s={s} small={page} />
        </div>
        {s.mine === false && (
          <>
            <a className="on" href={personHref(owner)}>
              @{owner}'s
            </a>{" "}
          </>
        )}
        <a href={home}>
          <b className={s.agent == null ? "redacted" : undefined}>
            <Hl text={threadName(s)} />
          </b>
          {agentOf(s.agent).offline && (
            <>
              {" "}
              <span className="on">offline</span>
            </>
          )}
        </a>{" "}
        {!tools && (!layout || (layout === "desktop" && waiting)) && <span className="verb">{waiting ? `is waiting for @${owner}` : sub ? statusSubVerb(sub, stepNamed(s, sub.id) || threadLabelled(sub)) : verb(s)}</span>}
        {page && phone && !allChips ? (
          <ShortMeta
            shown={
              <>
                {pin}
                {where || machine}
                {when}
                {status}
              </>
            }
            onAll={() => setAllChips(true)}
          >
            {where && machine}
            {on}
            {after}
          </ShortMeta>
        ) : (
          <div className="post-meta">
            {pin}
            {machine}
            {where}
            {on}
            {when}
            {status}
            {after}
          </div>
        )}
      </div>
    </header>
  );
}
export const threadHue = (s: Thread) => hueVars(s.agent);
