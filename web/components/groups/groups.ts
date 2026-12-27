// Groups: a space many agents share. What the group screens and the notes' chips say of a group:
// its colour, whose it is, who's in it, its threads, and its files' addresses. Ported from the old page's groups
// section as they were.
import { typeOfPage } from "../../lib/artifacts.ts";
import type { ArtType } from "../../lib/artifacts.ts";
import type React from "react";
import { create } from "zustand";
import type { By } from "../../../plugin/shared/types.ts";
import { agentName, threadLabelled } from "../../lib/agents.ts";
import { getJSON, loader, post } from "../../lib/api.ts";
import { ago } from "../../lib/format.ts";
import { allRows, getApp, takeRows, threadRow } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { GroupRow, GroupView, NoteRow, PageRow, Thread } from "../../lib/types.ts";
import { go, noteHref, pageHref } from "../../lib/route.ts";
import { wipItemOf } from "../worktrees/ship.ts";
import { allWips, wipById, wipPutIn, wipWsName } from "../worktrees/wips.ts";
import type { Wip } from "../worktrees/wips.ts";

export const groupById = (id: string | null | undefined): GroupRow | undefined => (getApp().data?.groups || []).find((g) => g.id === id);
export const groupMine = (g: GroupRow | null | undefined) => g?.mine !== false;
// You're in it: yours, or someone else's that you were put in. Then you see all of it, every thread in it; as an Editor you
// add your own threads and agents, files and its brief, and as an Owner change who's in it and its
// name, and archive it (lib/may.ts).
export const groupIn = (g: (GroupRow & { in?: boolean }) | null | undefined) => groupMine(g) || !!g?.in;
// The people in it besides its owner, by username.
export const groupPeople = (g: GroupRow | null | undefined) => (g?.members || []).filter((m) => m.user).map((m) => m.user);
// A group's threads: its open ones (the chrome's rows) and, once its own answer is in, the archived ones too.
export const groupThreads = (g: { id: string }, rows: Thread[] = allRows()) => rows.filter((s) => s.group === g.id);
// Who did something in a group, in words: a thread (by its name), a person, or this machine.
export function groupBy(by: By | null | undefined): string {
  if (!by) return "someone";
  if (by.post) return threadLabelled(threadRow(by.post)) || agentName(by.agent) || "a thread";
  if (by.user) return by.user === getApp().me?.username ? "you" : `@${by.user}`;
  if (by.machine) return `something on ${by.machine}`;
  return agentName(by.agent) || "someone";
}
export const fileBase = (p: string) => p.slice(p.lastIndexOf("/") + 1);
export const fileDir = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
export const fileUrl = (g: { id: string }, p: string, v: string | number | null = null, download = false) => `/api/groups/${encodeURIComponent(g.id)}/file?${new URLSearchParams({ path: p, ...(v ? { v: String(v) } : {}), ...(download ? { download: "1" } : {}) })}`;
export const isImage = (n: string) => /\.(png|jpe?g|gif|webp|svg)$/i.test(n);
export const isMarkdown = (name: string) => /\.(md|markdown|mdx)$/i.test(name);
// When exactly, for a title: "Today, 10:30", else the day and time.
export const when = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? `Today, ${time}` : `${d.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
};
export const GROUP_FILTERS: [string, string][] = [["all", "All"], ["mine", "Yours"], ["shared", "Shared with you"], ["archived", "Archived"]];
// Shared with you: someone else's that you're in.
export const inGroupFilter = (g: GroupRow & { in?: boolean }, f: string) => (f === "archived") === !!g.archived && (f === "all" || f === "archived" || (f === "mine" ? groupMine(g) : !groupMine(g) && !!g.in));
// When anything last happened in it: it changed, a file did, or one of its threads.
export const groupAt = (g: GroupRow, rows?: Thread[]) => [g.updated, g.last_file?.at, ...groupThreads(g, rows).map((s) => s.updated)].filter(Boolean).sort().at(-1) || "";

// What the group screens keep while you go between them: the new-group form (open, the thread it starts
// with), which groups Groups shows, a group's files by folder or newest first, which groups show their tasks and
// WIP done, the person its owner is about to put in it (with what they'd see), and the open group as
// /api/groups/:id has it, or the id of one it says isn't there (`missing`).
export interface GroupUi {
  groupNew: boolean;
  groupNewPost: string | null;
  groupsFilter: string;
  groupNewest: boolean;
  tasksDone: Record<string, boolean>;
  wipsDone: Record<string, boolean>;
  group: GroupView | null;
  missing: string | null;
  // One of yours going in a group others are in: who'll see it is said first (groupAsk).
  ask: { gid: string; kind: "page" | "note" | "task"; title: string; readers: string[]; run: () => void } | null;
}
export const useGroupUi = create<GroupUi>(() => ({ groupNew: false, groupNewPost: null, groupsFilter: "all", groupNewest: false, tasksDone: {}, wipsDone: {}, group: null, missing: null, ask: null }));
export const useGroupData = (id: string) => useGroupUi((s) => (s.group?.id === id ? s.group : null));

// The open group: it, its folder, files, notes and threads (whose rows join the page's).
export const loadGroup = loader(async () => {
  const r = getApp().route;
  if (r.name !== "group") return;
  const id = r.id;
  const d = await getJSON<GroupView>(`/api/groups/${encodeURIComponent(id)}`);
  const now = getApp().route;
  if (now.name !== "group" || now.id !== id) return;
  useGroupUi.setState(d ? { group: d, missing: null } : { missing: id });
  takeRows(d?.threads);
});

// Its WIP: the branches and pull requests you put in it (`wips`, which a branch's id still finds once it's a pull
// request), and the ones its threads work on.
export function groupWips(g: GroupRow) {
  const list = allWips().filter((x) => wipPutIn(x)?.g.id === g.id || x.posts.some((s) => s.group === g.id));
  // One you put in it that isn't WIP anywhere now (its branch cleaned up, its pull request closed long ago).
  const gone = (g.wips || []).filter((w) => !wipById(w.id));
  // The pull requests its threads linked (archived ones too) that aren't WIP here: in a repo that isn't a workspace,
  // merged or closed long ago, or not read from GitHub yet. Each once, with the thread that linked it last.
  const have = new Set([...list.filter((x) => x.kind === "pr").map((x) => String(x.pr?.url || "").toLowerCase()), ...gone.map((w) => String(w.url || "").toLowerCase())]);
  const linked = new Map<string, GroupPr>();
  for (const s of groupThreads(g))
    for (const p of Object.values(s.prs || {})) {
      const url = typeof p?.url === "string" ? p.url : "";
      if (!url || p.off || have.has(url.toLowerCase())) continue;
      const was = linked.get(url.toLowerCase());
      if (was && String(was.at) >= String(p.at || "")) continue;
      const title = p.gh?.title || (p as { title?: string }).title || "";
      linked.set(url.toLowerCase(), { url, number: p.number, repo: p.repo, title, state: p.gh?.state || null, at: p.gh?.updated || p.at || "", post: s });
    }
  const prs = [...linked.values()].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { list, gone, prs };
}
// A pull request a thread in a group linked, as the thread has it: where it stands is what GitHub last said (null: not
// read yet).
export interface GroupPr {
  url: string;
  number: number;
  repo: string;
  title: string;
  state: string | null;
  at: string;
  post: Thread;
}
// Whether one is still open (or not read from GitHub yet, so maybe).
export const groupPrOpen = (p: GroupPr) => p.state !== "merged" && p.state !== "closed";
// The ones to add: any not in it yet, open ones first, then newest first.
export function wipsToAdd(g: GroupRow) {
  const here = new Set(groupWips(g).list.map((x) => x.id));
  return allWips()
    .filter((x) => !here.has(x.id))
    .sort((a, b) => Number(a.state === "clear") - Number(b.state === "clear") || b.at.localeCompare(a.at));
}
export const wipWhere = (x: Wip) => [wipWsName(x), x.kind === "pr" ? `#${x.number}` : x.branch, wipPutIn(x) ? `in ${wipPutIn(x).g.name}` : ""].filter(Boolean).join(" · ");
// The page says what it is, for its threads to be told: the server can't work it out.
export async function groupWipPut(g: GroupRow, x: Wip) {
  const was = wipPutIn(x)?.g;
  const wip = wipItemOf(x);
  if ((await post(`/api/groups/${encodeURIComponent(g.id)}/wips`, { wip })).ok) toast(`In ${g.name}${was && was.id !== g.id ? `, out of ${was.name}` : ""}. The group's threads hear about it with their next message.`);
}
// New group, from anywhere (a thread's Group card, a card's + menu, the composer): Groups with its form open, with
// that thread going in it, named as you typed in the menu's find box (`name`, the form's draft).
export function openNewGroup(post: string | null = null) {
  useGroupUi.setState({ groupNew: true, groupNewPost: post });
  if (getApp().route.name !== "groups") location.hash = "#/groups";
}

// Its pages and notes (Notes): the ones you put in it (`put`, which its × takes out) and the ones its threads keep (a
// page) or made (a note), newest first; and the ones you put in it that are archived or gone now (`gone`).
export interface GroupThing {
  kind: "page" | "note";
  id: string;
  title: string;
  type: ArtType;
  emoji: string | null;
  picture?: { image: string; type: string } | null;
  at: string;
  put: boolean;
  by: Thread | null;
}
export function groupThings(g: GroupRow) {
  const of = [thingsOf(g, "page"), thingsOf(g, "note")];
  return { list: of.flatMap((x) => x.list).sort((a, b) => b.at.localeCompare(a.at)), gone: of.flatMap((x) => x.gone) };
}
function thingsOf(g: GroupRow, kind: "page" | "note") {
  const d = getApp().data;
  const rows = ((kind === "page" ? d?.pages : d?.notes) || []) as (PageRow | NoteRow)[];
  const put = (kind === "page" ? g.pages : g.docs) || [];
  const ts = groupThreads(g);
  const of = (r: PageRow | NoteRow) => (kind === "page" ? ts.find((s) => s.page === r.id) : ts.find((s) => s.id === r.by?.post)) || null;
  const list: GroupThing[] = rows
    .filter((r) => !r.archived && (put.some((x) => x.id === r.id) || of(r)))
    .map((r) => ({ kind, id: r.id, title: r.title || "Untitled", type: kind === "page" ? typeOfPage(r as PageRow) : "doc", emoji: r.emoji || null, picture: r.picture || null, at: String(r.updated || ""), put: put.some((x) => x.id === r.id), by: of(r) }));
  const gone = put.filter((x) => !list.some((y) => y.id === x.id)).map((x) => ({ ...x, kind }));
  return { list, gone };
}
// Which group one of yours is in now, if any.
export const thingIn = (kind: "page" | "note", id: string) => (getApp().data?.groups || []).find((g) => ((kind === "page" ? g.pages : g.docs) || []).some((x) => x.id === id)) || null;
// The ones of yours to add: any not in it yet, newest first.
export interface ThingToAdd {
  kind: "page" | "note";
  row: PageRow | NoteRow;
}
export const thingsToAdd = (g: GroupRow): ThingToAdd[] => {
  const d = getApp().data;
  const of = (kind: "page" | "note", rows: (PageRow | NoteRow)[], put: { id: string }[]) => rows.filter((r) => r.mine !== false && !r.archived && !put.some((x) => x.id === r.id)).map((row) => ({ kind, row }));
  return [...of("page", d?.pages || [], g.pages || []), ...of("note", d?.notes || [], g.docs || [])].sort((a, b) => String(b.row.updated || "").localeCompare(String(a.row.updated || "")));
};
// Who else sees what's put in a group, by username: the people in it, its owner too.
export const groupReaders = (g: GroupRow) => {
  const me = getApp().me?.username;
  return [...new Set([groupMine(g) ? null : g.owner, ...groupPeople(g)])].filter((u): u is string => !!u && u !== me);
};
// One of yours with other people in the group it's going in: who'll see it is said first, in the group's card, and it
// goes once you say so (SeeFirst.tsx).
export function groupAsk(g: GroupRow, kind: "page" | "note" | "task", title: string, run: () => void) {
  const readers = groupReaders(g);
  if (!readers.length) return run();
  useGroupUi.setState({ ask: { gid: g.id, kind, title, readers, run } });
}
// Putting one of yours in it (moving it out of any other), or taking it out.
export async function groupThingPut(g: GroupRow, kind: "page" | "note", id: string, title: string, remove = false) {
  const was = !remove && thingIn(kind, id);
  const r = await post(`/api/groups/${encodeURIComponent(g.id)}/items`, { kind, id, ...(remove ? { remove: true } : {}) });
  if (r.ok) toast(remove ? `Out of ${g.name}.` : `"${title}" is in ${g.name}${was && was.id !== g.id ? `, out of ${was.name}` : ""}. `);
  return r.ok;
}
// A new one, by its title, in the group: an empty dashboard, or a doc.
export async function groupThingNew(g: GroupRow, kind: "page" | "note", title: string) {
  const r = await post<{ id?: string }>(kind === "page" ? "/api/pages" : "/api/notes", { title });
  if (!r.ok || !r.data.id) return;
  if ((await post(`/api/groups/${encodeURIComponent(g.id)}/items`, { kind, id: r.data.id })).ok) toast(`Made the ${kind === "page" ? "dashboard" : "doc"} "${title}" in ${g.name}.`, { label: "Open", run: () => go(kind === "page" ? pageHref(r.data.id) : noteHref(r.data.id)) });
}
