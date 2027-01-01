/* ---------- mentions: naming a page, or one of its widgets, in a message ---------- */
// What a message names, and how it shows: "@page", "@page/widget", "@ws:<id>", "@task:<id>", "@group:<id>" and
// "@note:<id>" as chips, an agent of a thread's conversation ("@Codex") as one, and another thread named by its name
// ("petrel's branch brings 7 back") as a link to it. They register with <Markdown> (and <Plain>, thread/Plain.tsx) at
// import time (registerInline, lib/markdown.ts); MsgBox imports this file, so they're registered wherever a box is.
// The box's own chips are HTML (a contenteditable box holds HTML, not React): chipHtml and guestChipHtml.
// Ported from the old page (app.ts's mentions section, and "another thread, named in a message").
import type React from "react";
import type { FlowMention } from "../../plugin/shared/api.ts";
import { agentById, unseen } from "../../plugin/shared/mentions.ts";
import { agentName, atNames, hiddenAgent, inactiveAgent, sortAgents, threadName, whereWords, workspaces, wsWhere } from "./agents.ts";
import { pageWhat } from "./artifacts.ts";
import { ago, esc, groupCss, groupStyle, hue, hueCss, hueVars, pageCss, pageStyle, plural, reEsc } from "./format.ts";
import { registerInline } from "./markdown.ts";
import type { MdContext } from "./markdown.ts";
import { agentHref, groupHref, noteHref, personHref, threadHref, taskHref, workspaceHref } from "./route.ts";
import { agentOf, allRows, getApp, threadRecord, threadRow, useApp } from "./store.ts";
import type { AgentRow, GroupRow, NameRef, NoteRow, PageData, PageRow, Person, TaskRow, Thread, Widget, WorkspaceRow } from "./types.ts";
import { AgentFace, Avatar, faceHtml, PersonAvatar, personPic, ThingFace } from "../components/Avatar.tsx";
import { Icon } from "../components/Icon.tsx";
import type { IconName } from "../components/Icon.tsx";

// "@page" or "@page/widget", by their ids, as the server reads them (server/mentions.mjs). A token is a chip only
// if it names a page you can see (and a widget on it), so an npm scope, a person or an email address stays text.
export const MENTION = /(^|[\s(>*_~])@(?!(?:ws|task|group|note|thread|agent):)([a-z0-9][a-z0-9-]*)(?:\/([A-Za-z0-9_.-]*[A-Za-z0-9_]))?(?![\w/-])/g;
// "@ws:<id>", one of your workspaces, by its id (names change), never a page's.
export const WS_MENTION = /(^|[\s(>*_~])@ws:([a-z0-9]+)(?![\w/-])/g;
// "@task:<id>", one of your tasks, and "@group:<id>", one of your groups: a thread you @ one in goes on it, or in it.
export const TASK_MENTION = /(^|[\s(>*_~])@task:([a-z0-9]+)(?![\w/-])/g;
export const GROUP_MENTION = /(^|[\s(>*_~])@group:([a-z0-9][a-z0-9-]*)(?![\w/-])/g;
// "@note:<id>", one of your notes: its agent is told what it is, and the thread shows on the note.
export const NOTE_MENTION = /(^|[\s(>*_~])@note:([a-z0-9][a-z0-9-]*)(?![\w/-])/g;
// "@thread:<id>" and "@agent:<id>", another thread or an agent named for context.
export const THREAD_MENTION = /(^|[\s(>*_~])@thread:([A-Za-z0-9_.:~-]*[A-Za-z0-9_-])(?![\w/-])/g;
export const AGENT_MENTION = /(^|[\s(>*_~])@agent:([A-Za-z0-9_.:~-]*[A-Za-z0-9_-])(?![\w/-])/g;
// "@handle", a person: a chip only if it's one of your contacts (personNamed). Markdown redraws when they come in.
export const PERSON_MENTION = /(^|[\s(>*_~])@(?!(?:ws|task|group|note|thread|agent):)([a-z0-9][a-z0-9_-]{1,29})(?![\w/-])/gi;
// Text in an HTML attribute, its line breaks too (a workspace's title has its places on lines of their own), so the box's
// text's own breaks, made <br>s, leave them be.
const escAttr = (s: unknown): string => esc(s).replace(/\n/g, "&#10;");
const iconHtml = (name: IconName) => `<svg class="i"><use href="#i-${name}"/></svg>`;

/* ---------- colours ---------- */


/* ---------- what a token names ---------- */

// A workspace as workspaces() (lib/agents.ts) has it: with its checkouts and when it was last worked in.
export type WorkspaceSeen = WorkspaceRow & { checkouts?: unknown[]; used?: string };
// What a token names: { p } a page, { p, w } a widget on it, { p, gone } a widget that's no longer on it.
export interface Named {
  p: PageRow;
  w?: Widget;
  gone?: string;
}
// What a token names, or null.
export function mentioned(pid: string, wid?: string | null, data: PageData | null = getApp().data): Named | null {
  const p = (data?.pages || []).find((x) => x.id === pid);
  if (!p) return null;
  if (!wid) return { p };
  const w = (p.widgets || []).find((x) => x.id === wid);
  return w ? { p, w } : { p, gone: wid };
}
export const mentionRef = (n: Named) => (n.w ? `${n.p.id}/${n.w.id}` : n.gone ? `${n.p.id}/${n.gone}` : n.p.id);
// Where a chip goes: the page, at the widget, with the thread it's in beside it when that thread is on the page.
export function mentionHref(n: Named, thread: string | null) {
  const w = n.w ? `?w=${encodeURIComponent(n.w.id)}` : "";
  const id = encodeURIComponent(n.p.id);
  return thread && threadRow(thread)?.page === n.p.id ? `#/pages/${id}/threads/${encodeURIComponent(thread)}${w}` : `#/pages/${id}${w}`;
}
// A workspace a token names: one of yours, or null.
export const wsNamed = (id: string): WorkspaceSeen | null => (getApp().data ? (workspaces() as WorkspaceSeen[]).find((w) => w.id === id) : null) || null;
// A task a token names: one of yours (your Tasks, or a thread's to-do), or null. A group: one you see, or null.
export const taskNamed = (id: string): TaskRow | null => {
  const d = getApp().data;
  return (d && ((d.tasks || []).find((t) => t.id === id) || (d.todos || []).find((t) => t.id === id))) || null;
};
export const groupNamed = (id: string): GroupRow | null => (getApp().data?.groups || []).find((g) => g.id === id) || null;
// A note a token names: one you see, or null.
export const noteNamed = (id: string): NoteRow | null => (getApp().data?.notes || []).find((n) => n.id === id) || null;
// A thread or an agent a context token names: one you see, or null.
export const threadNamed = (id: string): Thread | null => threadRow(id) || null;
// One named as every page of its person writes it, "<machine>~<id>", is the one this page calls otherwise.
export const agentNamed = (id: string): AgentRow | null => agentById(getApp().data?.agents, id);
// "@handle", one of your contacts (plugin/shared/mentions.ts's PERSON_MENTION), here or elsewhere: as the server
// reads it, a handle that's also a page's id is the page's, and anyone else's is only text.
const yourContacts = (people: Person[] | null, data: PageData | null): Person[] => (people || []).filter((u) => u.contact && !u.deleted && !mentioned(u.username, null, data));
export const personNamed = (h: string): Person | null => {
  const { people, data } = getApp();
  const name = String(h || "").toLowerCase();
  return yourContacts(people, data).find((u) => u.username === name) || null;
};
let contactsMemo: { people: Person[] | null; data: PageData | null; re: RegExp | null } | null = null;
// The pattern that finds your contacts' @handles, or null when you have none.
export function contactsRe(): RegExp | null {
  const { people, data } = getApp();
  if (contactsMemo?.people === people && contactsMemo.data === data) return contactsMemo.re;
  const names = yourContacts(people, data)
    .map((u) => u.username)
    .sort((a, b) => b.length - a.length);
  contactsMemo = { people, data, re: names.length ? new RegExp(`(^|[\\s(>*_~])@(${names.map(reEsc).join("|")})(?![\\w/-])`, "gi") : null };
  return contactsMemo.re;
}

// How a thread or an agent reads on a context chip.
export const threadChipText = (t: Thread): string => {
  const name = t.label ? threadName(t) : "";
  return name && t.title && t.title !== t.label ? `${name} · ${t.title}` : t.title || name || t.id;
};
export const threadChipTip = (t: Thread): string => {
  if (t.talk) return `The thread ${t.title || t.id}`;
  const who = t.agent ? threadName(t) || t.agent : t.label || "";
  return `The thread ${who ? `${who}: ` : ""}${t.title || t.id}`;
};
export const agentChipText = (a: AgentRow): string => {
  const dup = (getApp().data?.agents || []).filter((x) => !hiddenAgent(x) && x.name === a.name).length > 1;
  return dup && a.machine ? `${a.name} @ ${a.machine}` : a.name;
};
export const agentChipTip = (a: AgentRow): string => `The agent ${agentName(a.id)}${a.bio ? `\n${a.bio}` : ""}`;
// No "@" in it: a box's chips are HTML its tokens are found in again (boxHtml).
const personChipTip = (u: Person): string => `${u.display_name || u.username}, your contact`;
const personLetter = (u: Person) => u.avatar?.emoji || (u.display_name || u.username)[0].toUpperCase();
const personFaceHtml = (u: Person) => `<span class="mchip-av">${personPic(u) ? `<img src="${esc(personPic(u))}" alt="" draggable="false">` : esc(personLetter(u))}</span>`;

/* ---------- chips: in a message, links; in a box, pieces of the text that delete whole ---------- */

// A chip: the page's emoji and the widget's (or the page's) title, in the page's color. In a message it's a link.
export function MentionChip({ n, thread = null }: { n: Named; thread?: string | null }) {
  const tip = n.gone ? `No longer on ${n.p.title}` : n.w ? `${n.w.title || n.w.id} (${n.w.id}), on ${n.p.title}` : `The page ${n.p.title}`;
  const face = n.gone ? (
    `@${n.gone}`
  ) : (
    <>
      <ThingFace kind="page" of={n.p} className="mchip-em" />
      <span className="mchip-t">{n.w ? n.w.title || n.w.id : n.p.title}</span>
    </>
  );
  const cls = `mchip${n.gone ? " mchip--gone" : ""}`;
  return n.gone ? (
    <span className={cls} data-ref={mentionRef(n)} style={pageStyle(n.p)} title={tip}>
      {face}
    </span>
  ) : (
    <a className={cls} data-ref={mentionRef(n)} style={pageStyle(n.p)} title={tip} href={mentionHref(n, thread)}>
      {face}
    </a>
  );
}
export function WsChip({ w }: { w: WorkspaceSeen }) {
  return (
    <a className="mchip mchip--ws" data-ref={`ws:${w.id}`} title={`The workspace ${w.name}\n${wsWhere(w)}`} href={workspaceHref(w.id)}>
      <Icon name={w.repo ? "repo" : "folder"} />
      <span className="mchip-t">{w.name}</span>
    </a>
  );
}
export function TaskChip({ t }: { t: TaskRow }) {
  return (
    <a className={`mchip mchip--task${t.done ? " is-done" : ""}`} data-ref={`task:${t.id}`} title={`The task ${t.text}${t.done ? " (done)" : ""}`} href={taskHref(t)}>
      <Icon name="tasks" />
      <span className="mchip-t">{t.text}</span>
    </a>
  );
}
export function GroupChip({ g }: { g: GroupRow }) {
  return (
    <a className="mchip mchip--group" data-ref={`group:${g.id}`} style={groupStyle(g)} title={`The group ${g.name}`} href={groupHref(g)}>
      <ThingFace kind="group" of={g} className="mchip-em" />
      <span className="mchip-t">{g.name}</span>
    </a>
  );
}
export function NoteChip({ n }: { n: NoteRow }) {
  return (
    <a className="mchip mchip--note" data-ref={`note:${n.id}`} title={`The doc ${n.title}`} href={noteHref(n.id)}>
      <ThingFace kind="note" of={n} className="mchip-em" />
      <span className="mchip-t">{n.title}</span>
    </a>
  );
}
export function ThreadChip({ t }: { t: Thread }) {
  return (
    <a className="mchip mchip--thread" data-ref={`thread:${t.id}`} style={t.agent ? hueVars(t.agent) : undefined} title={threadChipTip(t)} href={threadHref(t.id)}>
      <Icon name="comment" />
      <span className="mchip-t">{threadChipText(t)}</span>
    </a>
  );
}
export function AgentChip({ a }: { a: AgentRow }) {
  return (
    <a className="mchip mchip--agent" data-ref={`agent:${a.id}`} style={hueVars(a.id)} title={agentChipTip(a)} href={agentHref(a.id)}>
      <Icon name="bot" />
      <span className="mchip-t">{agentChipText(a)}</span>
    </a>
  );
}
export function PersonChip({ u }: { u: Person }) {
  return (
    <a className="mchip mchip--person" data-ref={u.username} title={personChipTip(u)} href={personHref(u.username)}>
      <span className="mchip-av">{personPic(u) ? <img src={personPic(u)} alt="" draggable={false} /> : personLetter(u)}</span>
      <span className="mchip-t">{u.display_name || u.username}</span>
    </a>
  );
}
// The chip for a row of the @ list (mentionRows): a widget or a page, a note, a workspace, a task, a group, a thread, an
// agent or a person.
export function NamedChip({ x, thread = null }: { x: NamedPick; thread?: string | null }) {
  if (x.person) return <PersonChip u={x.person} />;
  if (x.thread) return <ThreadChip t={x.thread} />;
  if (x.agent) return <AgentChip a={x.agent} />;
  if (x.note) return <NoteChip n={x.note} />;
  if (x.ws) return <WsChip w={x.ws} />;
  if (x.task) return <TaskChip t={x.task} />;
  if (x.group) return <GroupChip g={x.group} />;
  return x.p ? <MentionChip n={{ p: x.p, w: x.w, gone: x.gone }} thread={thread} /> : null;
}

// The same chips in a box, as HTML: a piece of the text that deletes whole, its token in `data-ref`.
export function chipHtml(x: NamedPick): string {
  if (x.person) return `<span class="mchip mchip--person" data-ref="${esc(x.person.username)}" title="${escAttr(personChipTip(x.person))}" contenteditable="false">${personFaceHtml(x.person)}<span class="mchip-t">${esc(x.person.display_name || x.person.username)}</span></span>`;
  if (x.thread) return `<span class="mchip mchip--thread" data-ref="thread:${esc(x.thread.id)}"${x.thread.agent ? ` style="${hueCss(x.thread.agent)}"` : ""} title="${escAttr(threadChipTip(x.thread))}" contenteditable="false">${iconHtml("comment")}<span class="mchip-t">${esc(threadChipText(x.thread))}</span></span>`;
  if (x.agent) return `<span class="mchip mchip--agent" data-ref="agent:${esc(x.agent.id)}" style="${hueCss(x.agent.id)}" title="${escAttr(agentChipTip(x.agent))}" contenteditable="false">${iconHtml("bot")}<span class="mchip-t">${esc(agentChipText(x.agent))}</span></span>`;
  if (x.note) return `<span class="mchip mchip--note" data-ref="note:${esc(x.note.id)}" title="${escAttr(`The doc ${x.note.title}`)}" contenteditable="false">${faceHtml("note", x.note, "mchip-em")}<span class="mchip-t">${esc(x.note.title)}</span></span>`;
  if (x.ws) return `<span class="mchip mchip--ws" data-ref="ws:${esc(x.ws.id)}" title="${escAttr(`The workspace ${x.ws.name}\n${wsWhere(x.ws)}`)}" contenteditable="false">${iconHtml(x.ws.repo ? "repo" : "folder")}<span class="mchip-t">${esc(x.ws.name)}</span></span>`;
  if (x.task) return `<span class="mchip mchip--task${x.task.done ? " is-done" : ""}" data-ref="task:${esc(x.task.id)}" title="${escAttr(`The task ${x.task.text}${x.task.done ? " (done)" : ""}`)}" contenteditable="false">${iconHtml("tasks")}<span class="mchip-t">${esc(x.task.text)}</span></span>`;
  if (x.group) return `<span class="mchip mchip--group" data-ref="group:${esc(x.group.id)}" style="${groupCss(x.group)}" title="${escAttr(`The group ${x.group.name}`)}" contenteditable="false">${faceHtml("group", x.group, "mchip-em")}<span class="mchip-t">${esc(x.group.name)}</span></span>`;
  const n: Named = { p: x.p, w: x.w, gone: x.gone };
  const tip = n.gone ? `No longer on ${n.p.title}` : n.w ? `${n.w.title || n.w.id} (${n.w.id}), on ${n.p.title}` : `The page ${n.p.title}`;
  const face = n.gone ? `@${esc(n.gone)}` : `${faceHtml("page", n.p, "mchip-em")}<span class="mchip-t">${esc(n.w ? n.w.title || n.w.id : n.p.title)}</span>`;
  return `<span class="mchip${n.gone ? " mchip--gone" : ""}" data-ref="${esc(mentionRef(n))}" style="${pageCss(n.p)}" title="${escAttr(tip)}" contenteditable="false">${face}</span>`;
}
// An agent named in a box: a chip that sends what you write to it (`to`: "thread:<id>", "agent:<id>", "preset:<name>" or
// "join:<id>"), or, past where a message says who it's to, only names it. One that shares its name (`byId`) is a chip
// with its id, which says its machine too.
export const guestChipHtml = (r: AgentPick) => r.byId && agentNamed(r.agent) ? chipHtml({ agent: agentNamed(r.agent) }) : `<span class="mchip" contenteditable="false" data-to="${esc(r.to)}" style="${hueCss(r.agent)}">@${esc(r.name)}</span>`;
// Workspaces, tasks, groups, notes, threads and agents, named by their ids, as box chips, in escaped text.
export const wsMentionsHtml = (html: string) =>
  html
    .replace(WS_MENTION, (m: string, pre: string, id: string) => (wsNamed(id) ? pre + chipHtml({ ws: wsNamed(id) }) : m))
    .replace(TASK_MENTION, (m: string, pre: string, id: string) => (taskNamed(id) ? pre + chipHtml({ task: taskNamed(id) }) : m))
    .replace(GROUP_MENTION, (m: string, pre: string, id: string) => (groupNamed(id) ? pre + chipHtml({ group: groupNamed(id) }) : m))
    .replace(NOTE_MENTION, (m: string, pre: string, id: string) => (noteNamed(id) ? pre + chipHtml({ note: noteNamed(id) }) : m))
    .replace(THREAD_MENTION, (m: string, pre: string, id: string) => (threadNamed(id) ? pre + chipHtml({ thread: threadNamed(id) }) : m))
    .replace(AGENT_MENTION, (m: string, pre: string, id: string) => (agentNamed(id) ? pre + chipHtml({ agent: agentNamed(id) }) : m));
/* A message box (components/MsgBox.tsx) is contenteditable, so a page or a widget you name shows as a chip, and it
   keeps a textarea's ways: its text is the chips as their tokens, and setting it makes the chips again, so drafts,
   sending and clearing work as they do for a textarea. */
// Text as a box holds it: escaped, what it names as chips, its lines as <br>s.
export function boxHtml(text: string | null | undefined): string {
  const t = String(text ?? "");
  // People first, while it's still only text: a page's chip may carry a handle in its title.
  const re = contactsRe();
  const people = re ? esc(t).replace(re, (m: string, pre: string, h: string) => (personNamed(h) ? pre + chipHtml({ person: personNamed(h) }) : m)) : esc(t);
  const html = wsMentionsHtml(
    people.replace(MENTION, (m: string, pre: string, pid: string, wid: string) => {
      const n = mentioned(pid, wid);
      return n && !n.gone ? pre + chipHtml(n) : m;
    }),
  );
  return html.replace(/\n/g, "<br>") + (t.endsWith("\n") ? "<br>" : "");
}

// A token that names nothing you see (`m`, its text after `pre`): in words if its id is unique, else as it's written.
const wordsFor = (kind: "page" | "note" | "group", id: string, pre: string, m: string) => {
  const said = unseen(kind, id);
  return said ? pre + said : m;
};
// Text with what it names in words, for where a chip can't go (a title, a link): "why did p95 latency jump?".
export const plainMentions = (text: string | null | undefined) =>
  String(text || "")
    .replace(contactsRe() || /$^/, (m: string, pre: string, h: string) => (personNamed(h) ? pre + (personNamed(h).display_name || h) : m))
    .replace(MENTION, (m: string, pre: string, pid: string, wid: string) => {
      const n = mentioned(pid, wid);
      return n && !n.gone ? pre + (n.w ? n.w.title || n.w.id : n.p.title) : n ? m : wordsFor("page", pid, pre, m);
    })
    .replace(WS_MENTION, (m: string, pre: string, id: string) => (wsNamed(id) ? pre + wsNamed(id).name : m))
    .replace(TASK_MENTION, (m: string, pre: string, id: string) => (taskNamed(id) ? pre + taskNamed(id).text : m))
    .replace(GROUP_MENTION, (m: string, pre: string, id: string) => (groupNamed(id) ? pre + groupNamed(id).name : wordsFor("group", id, pre, m)))
    .replace(NOTE_MENTION, (m: string, pre: string, id: string) => (noteNamed(id) ? pre + noteNamed(id).title : wordsFor("note", id, pre, m)))
    .replace(THREAD_MENTION, (m: string, pre: string, id: string) => {
      const t = threadNamed(id);
      return t ? pre + ((t.label && threadName(t)) || t.title || t.id) : m;
    })
    .replace(AGENT_MENTION, (m: string, pre: string, id: string) => (agentNamed(id) ? pre + agentNamed(id).name : m));

/* ---------- the @ list (bar/mention-pop.tsx draws it) ---------- */

// A row of the @ list that names something as context: a widget or a page, a note, a workspace, a task, a group, a
// thread or an agent.
export interface NamedPick {
  flow?: FlowMention;
  p?: PageRow;
  w?: Widget;
  gone?: string;
  ws?: WorkspaceSeen;
  task?: TaskRow;
  group?: GroupRow;
  note?: NoteRow;
  thread?: Thread;
  agent?: AgentRow;
  person?: Person;
  // In a comment's box, one the comment asks (Asks), rather than one it only names.
  asks?: boolean;
}
// Who an @ in a comment on a doc or a page asks (notes/editor.tsx): agents of yours, each in a new thread, and threads
// of yours that are running.
export interface Asks {
  agent: (a: AgentRow) => boolean;
  thread: (t: Thread) => boolean;
}
// A row that names an agent (a thread's guests): who's in the thread ("in"), who it can
// bring in ("bring"), or a thread of yours that's running, which joins as it is ("join"), or a preset of yours named for
// context ("mention"), which brings nothing in. `to` is who what you write
// goes to; `sub` what it is there; `hay` the words typing finds it by; `aka` what else a name typed by hand can call it
// (atNames).
export interface AgentPick {
  kind: "in" | "bring" | "join" | "mention";
  preset?: boolean;
  used?: string;
  full?: boolean;
  bare?: boolean;
  byId?: boolean;
  to: string;
  agent: string | null;
  name: string;
  aka?: string[];
  sub: string;
  hay?: string;
  machine?: string | null;
  parent?: string | null;
}
export type MentionRow = NamedPick | AgentPick;
export const isAgentPick = (x: MentionRow | null | undefined): x is AgentPick => !!x && "to" in x && !!x.to;
export function mentionKey(x: MentionRow) {
  if (isAgentPick(x)) return [x.kind, x.to, x.name].join(":");
  if (x.flow) return x.flow.key;
  if (x.p) return "page:" + x.p.id + ":" + (x.w?.id || x.gone || "");
  for (const k of ["thread", "agent", "ws", "task", "note", "group"] as const) if (x[k]) return k + ":" + x[k].id;
  return "person:" + x.person?.username;
}
export const WIDGET_ICON: Record<string, IconName> = { metric: "bars", chart: "trend", table: "grid", list: "lines", tasks: "tasks", note: "lines", doc: "lines", link: "link", options: "lines" };
// What else the list holds: `links`, a box that can put its thread in a group or on a task by naming them (canLink:
// the composer, or a thread's reply box, not a thread of yours); `agents`, the agents it can address/bring in;
// `presets`, yours to name for context, where none of `agents` is one; `asks`, who a comment's box can ask, first; `thread`, the current thread id to omit from context-thread suggestions; `extraThreads`, archived/remote matches
// fetched from /api/q/search.
export interface MentionOpts {
  flows?: FlowMention[];
  links?: boolean;
  agents?: ((words: string[]) => AgentPick[]) | null;
  presets?: ((words: string[]) => AgentPick[]) | null;
  asks?: Asks | null;
  thread?: string | null;
  extraThreads?: Thread[];
}

const threadStanding = (t: Thread) => (t.archived ? "archived" : t.effective === "working" ? "working" : t.effective === "needs" ? "needs you" : t.finished ? "done" : t.effective === "done" ? "ended" : "idle");

export function mentionRows(q: string, here: string | null, opts: MentionOpts = {}): MentionRow[] {
  const app = getApp();
  const data = app.data;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (hay: string) => words.every((x) => new RegExp(`(^|[\\s_,(:/.-])${reEsc(x)}`).test(hay.toLowerCase()));
  const at = (p: PageRow) => p.moved || p.updated || "";
  const pages = (data?.pages || []).filter((p) => !p.archived).sort((a, b) => Number(b.id === here) - Number(a.id === here) || Number(!!b.followed) - Number(!!a.followed) || at(b).localeCompare(at(a)));
  const rows: NamedPick[] = [];
  for (const p of pages) {
    const ws = p.widgets || [];
    if (!words.length) rows.push(...(p.id === here ? ws.map((w) => ({ p, w })) : [{ p }]));
    else rows.push(...(hit(p.title) ? [{ p }] : []), ...ws.filter((w) => hit(`${w.title || ""} ${w.id} ${p.title}`)).map((w) => ({ p, w })));
  }
  const open = app.route?.name === "note" ? app.route.id : null;
  const notes = (data?.notes || []).filter((n) => !n.archived && n.id !== open && (!words.length || hit(`${n.title} note`))).sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  const spaces = (data ? (workspaces() as WorkspaceSeen[]) : []).filter((w) => !words.length || hit(`${w.name} ${w.repo || ""} workspace`)).sort((a, b) => (b.used || "").localeCompare(a.used || ""));
  // A thread's groups and tasks: not in a thread of yours, whose agents each have their own.
  const groups = (data?.groups || []).filter((g) => !g.archived && (g.mine !== false || !!(g as GroupRow & { in?: boolean }).in)).sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
  const tasks = (data?.tasks || []).filter((t) => !t.done).sort((a, b) => a.rank - b.rank);
  const links: NamedPick[] =
    data && opts.links
      ? [
          ...groups
            .filter((g) => !words.length || hit(`${g.name} group`))
            .slice(0, 12)
            .map((group) => ({ group })),
          ...tasks
            .filter((t) => !t.scope && (!words.length || hit(`${t.text} task`)))
            .slice(0, words.length ? 20 : 8)
            .map((task) => ({ task })),
        ]
      : [];
  const agents = (opts.agents ? opts.agents(words) : []).filter((r) => !r.hay || hit(r.hay));
  const presets = opts.presets && !agents.some((r) => r.preset) ? opts.presets(words) : [];
  // Context agents: shown right at the top when no guest-addressing agents are offered (post box, or a thread without
  // guest rows), and when searching in reply boxes too, but for the agents the list addresses or brings in as they are:
  // at a message's start an @ is who it's to, and a second row by the same name sent it to the thread's own agent.
  // Further on, the rows are only who's in the thread: with two of an agent there, its name alone is the agent's.
  const only = agents.every((r) => r.kind === "in");
  const offered = new Set(agents.filter((r) => (r.kind === "in" && (!only || !!r.aka?.includes(agentOf(r.agent).name))) || r.to.startsWith("agent:")).map((r) => r.agent));
  const hitsAgent = (a: AgentRow) => !words.length || hit(`${a.name} ${a.id} ${a.kind || ""} ${a.machine || data?.machine || ""} ${a.host || ""} ${a.bio || ""} agent`);
  const hitsThread = (t: Thread) => !words.length || hit(`${t.label || ""} ${t.title || ""} ${t.talk ? "your thread" : agentOf(t.agent).name} ${t.branch || ""} ${t.repo || ""} ${t.machine || ""} thread`);
  const latest = (a: Thread, b: Thread) => String(b.updated || b.started || "").localeCompare(String(a.updated || a.started || ""));
  // In a comment's box, who it can ask comes first; the rest, which it only names, is there once you type.
  const { asks } = opts;
  const asked: NamedPick[] = asks
    ? [
        ...sortAgents((data?.agents || []).filter((a) => asks.agent(a) && hitsAgent(a))).map((agent) => ({ agent, asks: true })),
        ...allRows()
          .filter((t) => asks.thread(t) && hitsThread(t))
          .sort(latest)
          .slice(0, words.length ? 12 : 6)
          .map((thread) => ({ thread, asks: true })),
      ]
    : [];
  const ctxAgents: NamedPick[] =
    data && ((only && !asks) || words.length > 0)
      ? sortAgents((data.agents || []).filter((a) => !offered.has(a.id) && !asks?.agent(a) && !hiddenAgent(a) && !inactiveAgent(a) && (words.length > 0 || a.mine !== false)))
          .filter(hitsAgent)
          .slice(0, words.length ? 12 : 8)
          .map((agent) => ({ agent }))
      : [];
  // Context threads: every visible thread (active, ended, talk, plus FTS5-matched archived threads), excluding the
  // current thread and those in it, which are listed by name. Naming one attaches its context without joining it as a guest.
  const listed = new Set(agents.filter((r) => r.kind === "in").map((r) => r.to.slice("thread:".length)));
  const seenThreads = new Map<string, { t: Thread; searched: boolean }>();
  const feedThreads = Object.entries(app.feed?.records || {})
    .filter(([k]) => k.startsWith("thread:"))
    .map(([, v]) => v as Thread);
  for (const t of [...allRows(), ...feedThreads]) if (t?.id && !seenThreads.has(t.id)) seenThreads.set(t.id, { t, searched: false });
  for (const t of opts.extraThreads || []) if (t?.id && !seenThreads.has(t.id)) seenThreads.set(t.id, { t, searched: true });
  const ctxThreads: NamedPick[] = [...seenThreads.values()]
    .filter(({ t, searched }) => {
      if (t.id === opts.thread || t.hidden || listed.has(t.id) || asks?.thread(t)) return false;
      if (!words.length) return !t.archived && !asks;
      return searched || hitsThread(t);
    })
    .sort((a, b) => Number(!!a.t.archived) - Number(!!b.t.archived) || latest(a.t, b.t))
    .slice(0, words.length ? 12 : 6)
    .map(({ t }) => ({ thread: t }));
  // Your contacts, by their names and handles: their bell rings when a thread they can see names them.
  const people: NamedPick[] = yourContacts(app.people, data)
    .filter((u) => !words.length || hit(`${u.display_name || ""} ${u.username} person contact`))
    .sort((a, b) => (a.display_name || a.username).localeCompare(b.display_name || b.username))
    .slice(0, words.length ? 12 : 6)
    .map((person) => ({ person }));
  const rest = [...rows.slice(0, 40), ...notes.slice(0, words.length ? 20 : 6).map((note) => ({ note })), ...links, ...spaces.slice(0, 20).map((ws) => ({ ws }))];
  const flows = (opts.flows || [])
    .filter((x) => hit(`${x.name} ${x.machine} ${x.place} ${x.code ? "code " : ""}flow flows`))
    .slice(0, words.length ? 24 : 6).map((flow) => ({ flow }));
  return [...agents, ...presets, ...asked, ...flows, ...ctxAgents, ...people, ...ctxThreads, ...rest];
}
export const namedStyle = (x: MentionRow): React.CSSProperties => (isAgentPick(x) ? hueVars(x.agent) : x.agent ? hueVars(x.agent.id) : x.thread ? (x.thread.agent ? hueVars(x.thread.agent) : ({ "--hue": "var(--ink-2)", "--tint": "var(--well)" } as React.CSSProperties)) : x.flow || x.ws || x.task || x.note || x.person ?({ "--hue": "var(--ink-2)", "--tint": "var(--well)" } as React.CSSProperties) : x.group ? groupStyle(x.group) : pageStyle(x.p));
// `s`, with the typed words of `q` bold where they start a word of it.
export function Bold({ q, s }: { q: string; s: string }) {
  const text = String(s ?? "");
  const on: [number, number][] = [];
  for (const x of q.split(/\s+/).filter(Boolean)) {
    const m = new RegExp(`(^|[\\s_,(:/.-])(${reEsc(x)})`, "i").exec(text);
    if (!m) continue;
    const from = m.index + m[1].length;
    const to = from + m[2].length;
    if (!on.some(([a, b]) => from < b && to > a)) on.push([from, to]);
  }
  if (!on.length) return <>{text}</>;
  on.sort((a, b) => a[0] - b[0]);
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const [a, b] of on) {
    if (a > last) out.push(text.slice(last, a));
    out.push(<b key={a}>{text.slice(a, b)}</b>);
    last = b;
  }
  if (last < text.length) out.push(text.slice(last));
  return <>{out}</>;
}
// The machine an agent runs on, by its name in the @ list: two agents can share a name, one on each machine.
export const MachineChip = ({ name, q = "" }: { name: string; q?: string }) => (
  <span className="chip mp-mach" title={`On ${name}`}>
    <Icon name="laptop" />
    <span>
      <Bold q={q} s={name} />
    </span>
  </span>
);
// A row of the @ list, inside its button: a widget, a page, a note, a group, a task, a workspace, or an agent.
// `here`: the box's page; `q`: the typed words, bold.
export function NamedRow({ x, here, q }: { x: MentionRow; here: string | null; q: string }) {
  if (isAgentPick(x))
    return (
      <>
        <span className="mp-k mp-k--av">{x.agent ? <AgentFace agent={x.agent} /> : <Avatar agent={x.agent} size="av--xs" />}</span>
        <span className="mp-t">
          <span className="mp-line">
            <span className="mp-name">
              <Bold q={q} s={x.name} />
            </span>
            {x.full ? (
              <span className="ps-full" title="Full access: never asks">
                <Icon name="hand" />
              </span>
            ) : null}
            {x.machine ? <MachineChip name={x.machine} q={q} /> : null}
            {x.preset && x.used ? <span className="mp-at">{ago(x.used)}</span> : null}
          </span>
          <small>
            <span className="mp-sub">{x.sub}</span>
          </small>
        </span>
      </>
    );
  const { p, w, ws, task, group, note, thread, agent, person, flow } = x;
  if (flow) return <>
    <span className="mp-k"><Icon name="branch" /></span>
    <span className="mp-t">
      <span className="mp-line">
        <span className="mp-name"><Bold q={q} s={flow.name} /></span>
        {flow.full && <span className="ps-full" aria-label="Full access"><Icon name="unlock" /></span>}
        <MachineChip name={flow.machine} q={q} />
      </span>
      <small><span className="mp-sub">
        <Bold q={q} s={[flow.place, flow.code && "Code", plural(flow.steps, "step")].filter(Boolean).join(" · ")} />
      </span></small>
    </span>
  </>;
  if (person)
    return (
      <>
        <span className="mp-k mp-k--av">
          <PersonAvatar who={person} size="av--xs" />
        </span>
        <span className="mp-t">
          <span className="mp-name">
            <Bold q={q} s={person.display_name || person.username} />
          </span>
          <small>
            <span className="mp-sub">
              <Bold q={q} s={`@${person.username} · Contact`} />
            </span>
          </small>
        </span>
      </>
    );
  if (agent) {
    const machine = agent.machine || getApp().data?.machine || null;
    const sub = [agent.mine === false && agent.owner ? `@${agent.owner}'s` : "", agent.kind || "Agent", agent.bio ? agent.bio.split("\n")[0] : ""].filter(Boolean).join(" · ");
    return (
      <>
        <span className="mp-k mp-k--av">
          <Avatar agent={agent.id} size="av--xs" />
        </span>
        <span className="mp-t">
          <span className="mp-line">
            <span className="mp-name">
              <Bold q={q} s={agent.name} />
            </span>
            {machine ? <MachineChip name={machine} q={q} /> : null}
          </span>
          <small>
            <span className="mp-sub">{sub || "Agent"}</span>
          </small>
        </span>
      </>
    );
  }
  if (thread) {
    const name = thread.talk ? "Your thread" : threadName(thread);
    const title = thread.title || (thread.talk ? thread.label : name) || thread.id;
    const sub = [title === name ? "" : name, threadStanding(thread), thread.branch || ""].filter(Boolean).join(" · ");
    return (
      <>
        {thread.agent ? (
          <span className="mp-k mp-k--av">
            <Avatar agent={thread.agent} size="av--xs" />
          </span>
        ) : (
          <span className="mp-k">
            <Icon name="comment" />
          </span>
        )}
        <span className="mp-t">
          <span className="mp-name">
            <Bold q={q} s={title} />
          </span>
          <small>
            <span className="mp-sub">
              <Bold q={q} s={sub} />
            </span>
          </small>
        </span>
      </>
    );
  }
  if (note)
    return (
      <>
        <ThingFace kind="note" of={note} className="mp-k mp-k--page" />
        <span className="mp-t">
          <span className="mp-name">
            <Bold q={q} s={note.title} />
          </span>
          <small>{`Note${note.mine === false ? ` · @${note.owner_name}'s` : ""}${note.start ? ` · ${note.start}` : ""}`}</small>
        </span>
      </>
    );
  if (group)
    return (
      <>
        <ThingFace kind="group" of={group} className="mp-k mp-k--page" />
        <span className="mp-t">
          <span className="mp-name">
            <Bold q={q} s={group.name} />
          </span>
          <small>
            Group · {plural(allRows().filter((s) => s.group === group.id).length, "thread")}
          </small>
        </span>
      </>
    );
  if (task) {
    const g = task.group ? groupNamed(task.group) : null;
    const pages = (Array.isArray(task.pages) ? task.pages.map((e) => e.page) : task.page ? [task.page] : []).map((id) => mentioned(id)?.p).filter(Boolean);
    return (
      <>
        <span className="mp-k">
          <Icon name="tasks" />
        </span>
        <span className="mp-t">
          <span className="mp-name">
            <Bold q={q} s={task.text} />
          </span>
          <small>{`Task${g ? ` · ${g.name}` : ""}${pages.map((pg) => ` · ${pg.title}`).join("")}`}</small>
        </span>
      </>
    );
  }
  if (ws) {
    const where = wsWhere(ws);
    return (
      <>
        <span className="mp-k">
          <Icon name={ws.repo ? "repo" : "folder"} />
        </span>
        <span className="mp-t">
          <span className="mp-name">
            <Bold q={q} s={ws.name} />
          </span>
          <small>{`Workspace${where ? ` · ${where.split("\n")[0]}` : ""}`}</small>
        </span>
      </>
    );
  }
  return (
    <>
      {w ? (
        <span className="mp-k">
          <Icon name={WIDGET_ICON[w.type] || "lines"} />
        </span>
      ) : (
        <ThingFace kind="page" of={p} className="mp-k mp-k--page" />
      )}
      <span className="mp-t">
        <span className="mp-name">
          <Bold q={q} s={w ? w.title || w.id : p.title} />
        </span>
        <small>
          {w ? (
            <>
              {p.id === here ? null : (
                <span className="mp-pg">
                  <ThingFace kind="page" of={p} inline /> {p.title}
                </span>
              )}
              <code>{w.id}</code>
            </>
          ) : (
            pageWhat(p)
          )}
        </small>
      </span>
    </>
  );
}

/* ---------- another thread, named in a message ---------- */
// Agents name each other's threads by their names ("petrel's branch brings 7 back"). In a thread's messages, a
// name is a link to the thread by that name that was around at the same time: a new thread gets a name none of its
// person's threads has ("heron 2", freeName in shared/reducers/sessions.ts), but older threads and other people's repeat
// them. If two fit, the one in the same project, then the one still open, then the latest.
// The server works out which (server/names.ts) and sends them with the thread: a card, the names its words use; a
// thread's page, every name around it.

// A thread a name stands for, as the server sends it (names.ts's NameRef).
export type { NameRef };
// A thread's record as the page has it, with what the server sent around it: the open one, a card in the feed, a row.
function recOf(id: string | null | undefined): (Thread & { names?: Record<string, NameRef | string> }) | null {
  if (!id) return null;
  return threadRecord(id) || null;
}
const nearby = new WeakMap<object, { names: Map<string, NameRef>; re: RegExp | null; data: unknown }>(); // names it came with -> them, with the pattern that finds them (and the agents' names it read them by)
// The names a thread's words may use (`from`: its id), and the pattern that finds them; null when it has none.
export function namesNear(from: string | null | undefined): { names: Map<string, NameRef>; re: RegExp | null } | null {
  const app = getApp();
  const open = from && app.open?.id === from ? (app.open.detail as { names?: Record<string, NameRef | string> }) : null;
  const card = from ? (app.feed?.records[`thread:${from}`] as { names?: Record<string, NameRef | string> }) : null;
  const got = open?.names || card?.names || recOf(from)?.names;
  if (!got || typeof got !== "object") return null;
  let near = nearby.get(got);
  if (near && near.data === app.data) return near;
  const names = new Map<string, NameRef>();
  for (const [name, v] of Object.entries(got)) {
    if (v && typeof v === "object") names.set(name, v);
    else if (typeof v === "string") {
      const r = threadRow(v);
      names.set(name, { id: v, agent: r?.agent ?? null, label: r?.label || name, title: r?.title || "" });
    }
  }
  // Each by its whole name too, its agent's and its own ("Claude firecrest"), as the page names threads: that's the
  // link, rather than the bird after it.
  for (const ref of [...names.values()]) {
    const whole = ref.agent ? threadName(ref) : "";
    if (whole && whole !== ref.label && !names.has(whole)) names.set(whole, ref);
  }
  const re = names.size ? new RegExp(`(^|[^\\w/.@-])(${[...names.keys()].sort((a, b) => b.length - a.length).map(reEsc).join("|")})(?![\\w/-])`, "g") : null;
  near = { names, re, data: app.data };
  nearby.set(got, near);
  return near;
}
// The pattern that finds them in a thread's words, or null.
export const threadNames = (from: string | null | undefined): RegExp | null => namesNear(from)?.re || null;
export function ThreadLink({ s, name }: { s: NameRef; name: string }) {
  return (
    <a className="md-link md-thread" href={threadHref(s.id)} style={hueVars(s.agent)} title={`${threadName(s)}${s.agent && whereWords(s.agent) ? ` on ${whereWords(s.agent)}` : ""}: ${s.title || ""}`}>
      {name}
    </a>
  );
}

/* ---------- the agents of a thread's conversation, named in a message of yours ---------- */

// Each name an @ gives those in a thread's conversation (atNames), whoever has left it too, as a chip draws it.
export interface AgentNames {
  re: RegExp;
  by: Map<string, { agent: string | null; name: string }>;
}
const withAgentsMemo = new WeakMap<object, AgentNames>();
// The agents a message of yours names in a thread's conversation: the pattern that finds them, and each one's agent and
// what its chip says: its thread's whole name, whichever way it was written. Null for a thread with no guests.
export function agentNamesOf(s: Thread | null): AgentNames | null {
  if (!s?.guests?.length) return null;
  const was = withAgentsMemo.get(s);
  if (was) return was;
  // A thread of yours has no agent of its own: only its guests.
  const all: Pick<Thread, "agent" | "label">[] = [...(s.talk ? [] : [s]), ...s.guests];
  const by: AgentNames["by"] = new Map();
  for (const x of all) for (const name of atNames(x, all)) if (!by.has(name)) by.set(name, { agent: x.agent, name: threadName(x) });
  // An agent with several threads in it, named alone: which one isn't said.
  for (const { agent } of all) if (!by.has(agentOf(agent).name)) by.set(agentOf(agent).name, { agent, name: agentOf(agent).name });
  const out = { re: new RegExp(`(^|[\\s(])@(${[...by.keys()].sort((a, b) => b.length - a.length).map(reEsc).join("|")})(?![\\w-])`, "g"), by };
  withAgentsMemo.set(s, out);
  return out;
}
export const agentNamesIn = (from: string | null | undefined): AgentNames | null => agentNamesOf(recOf(from));

/* ---------- what <Markdown> and <Plain> draw of them ---------- */

// A token, drawn live: as the chrome changes (a page renamed, a widget gone), so does its chip; once it names nothing,
// it's its text again.
function PageToken({ pid, wid, thread, text }: { pid: string; wid?: string; thread: string | null; text: string }) {
  const data = useApp((s) => s.data);
  const n = mentioned(pid, wid, data);
  return n ? <MentionChip n={n} thread={thread} /> : <UnseenToken kind="page" id={pid} text={text} />;
}
// One that names nothing you see: its kind, where its id is unique and would tell you nothing, else its text.
function UnseenToken({ kind, id, text }: { kind: string; id: string; text: string }) {
  const said = kind === "page" || kind === "note" || kind === "group" ? unseen(kind, id) : null;
  return said ? <span className="mchip mchip--gone">{said}</span> : <>{text}</>;
}
function PersonToken({ h, text }: { h: string; text: string }) {
  useApp((s) => s.people);
  useApp((s) => s.data);
  const u = personNamed(h);
  return u ? <PersonChip u={u} /> : <>{text}</>;
}
function IdToken({ kind, id, text }: { kind: "ws" | "task" | "group" | "note" | "thread" | "agent"; id: string; text: string }) {
  useApp((s) => s.data);
  useApp((s) => (kind === "thread" ? s.rows : null));
  useApp((s) => (kind === "thread" ? s.more : null));
  const x: NamedPick | null =
    kind === "ws"
      ? wsNamed(id)
        ? { ws: wsNamed(id) }
        : null
      : kind === "task"
        ? taskNamed(id)
          ? { task: taskNamed(id) }
          : null
        : kind === "group"
          ? groupNamed(id)
            ? { group: groupNamed(id) }
            : null
          : kind === "note"
            ? noteNamed(id)
              ? { note: noteNamed(id) }
              : null
            : kind === "thread"
              ? threadNamed(id)
                ? { thread: threadNamed(id) }
                : null
              : agentNamed(id)
                ? { agent: agentNamed(id) }
                : null;
  return x ? <NamedChip x={x} /> : <UnseenToken kind={kind} id={id} text={text} />;
}
// The token's own text, without what came before it.
const tokenText = (m: RegExpExecArray) => m[0].slice((m[1] || "").length);
// Where a chip in a message goes beside: the thread it's in.
const threadOf = (cx: MdContext) => cx.peek || cx.from || null;

registerInline({ name: "mention", re: () => MENTION, render: (m, cx) => (mentioned(m[2], m[3]) || unseen("page", m[2]) ? <PageToken pid={m[2]} wid={m[3]} thread={threadOf(cx)} text={tokenText(m)} /> : null) });
registerInline({ name: "ws-mention", re: () => WS_MENTION, render: (m) => (wsNamed(m[2]) ? <IdToken kind="ws" id={m[2]} text={tokenText(m)} /> : null) });
registerInline({ name: "task-mention", re: () => TASK_MENTION, render: (m) => (taskNamed(m[2]) ? <IdToken kind="task" id={m[2]} text={tokenText(m)} /> : null) });
registerInline({ name: "group-mention", re: () => GROUP_MENTION, render: (m) => (groupNamed(m[2]) || unseen("group", m[2]) ? <IdToken kind="group" id={m[2]} text={tokenText(m)} /> : null) });
registerInline({ name: "note-mention", re: () => NOTE_MENTION, render: (m) => (noteNamed(m[2]) || unseen("note", m[2]) ? <IdToken kind="note" id={m[2]} text={tokenText(m)} /> : null) });
registerInline({ name: "thread-mention", re: () => THREAD_MENTION, render: (m) => (threadNamed(m[2]) ? <IdToken kind="thread" id={m[2]} text={tokenText(m)} /> : null) });
registerInline({ name: "agent-ref-mention", re: () => AGENT_MENTION, render: (m) => (agentNamed(m[2]) ? <IdToken kind="agent" id={m[2]} text={tokenText(m)} /> : null) });
// Only a contact's is a chip: anyone else's stays text, and other tokens (a guest's "@Claude") may still be it.
registerInline({ name: "person-mention", re: () => PERSON_MENTION, render: (m) => (personNamed(m[2]) ? <PersonToken h={m[2]} text={tokenText(m)} /> : null) });
registerInline({
  name: "thread-name",
  re: (cx) => threadNames(cx.from),
  render: (m, cx) => {
    const s = namesNear(cx.from)?.names.get(m[2]);
    return s ? <ThreadLink s={s} name={m[2]} /> : null;
  },
});
registerInline({
  name: "agent-mention",
  re: (cx) => agentNamesIn(cx.from)?.re || null,
  render: (m, cx) => {
    const who = agentNamesIn(cx.from)?.by.get(m[2]);
    return who ? (
      <span className="mchip" style={hueVars(who.agent)}>
        @{who.name}
      </span>
    ) : null;
  },
});
