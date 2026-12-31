// Tasks: your to-do list (app.ts "tasks: your to-do list" and "a task's page"), as logic: which tasks are open and
// done, what a task is on and who it's for, the filter bar's lens, and what ticking, sending, editing, moving,
// sharing and deleting one does. The components beside this file draw them.
import { create } from "zustand";
import { agentName, hiddenAgent, seniority, startable, workspaces } from "../../lib/agents.ts";
import { post } from "../../lib/api.ts";
import { listText } from "../../lib/format.ts";
import { getDraft, setDraft } from "../../lib/hooks.ts";
import { go, groupHref, NO_SCOPE, SCOPE_KEYS, scopeHref } from "../../lib/route.ts";
import { agentOf, allRows, getApp } from "../../lib/store.ts";
import { canEdit } from "../../lib/may.ts";
import { roleOf } from "../../../plugin/shared/roles.ts";
import { sharedIn } from "../../lib/shared.ts";
import { toast } from "../../lib/toast.ts";
import type { GroupRow, LaunchRow, PageRow, Scope, TaskRow, Thread } from "../../lib/types.ts";
import { goalRuns, leads } from "../../../plugin/shared/goals.ts";
import { dropBoxPicks, GATEWAY_WS, setBoxPicks } from "../bar/compose.ts";
import { sessionById } from "../worktrees/wips.ts";
import type { TaskPicks } from "./picks.tsx";

// What the Tasks page and its rows keep while you're on them (the old S.justDone, S.taskOpen, S.taskEdit, …).
// Something you tick stays where it was, crossed out, until you leave the page, so a slip is easy to undo.
interface TasksUi {
  justDone: Set<string>;
  taskOpen: Set<string>;
  // The task being edited in place, and which of its boxes to start in ("note": its body).
  taskEdit: string | null;
  taskEditAt: string | null;
  taskNew: boolean;
  tasksDone: boolean;
  tasksPageDone: boolean;
  pageTasksDone: Set<string>;
  // A dragged task (by its handle, in a list) and a dragged card (on the board).
  taskDrag: string | null;
  cardDrag: string | null;
  // A task's History, all of it.
  wipAll: boolean;
}
export const useTasksUi = create<TasksUi>(() => ({ justDone: new Set(), taskOpen: new Set(), taskEdit: null, taskEditAt: null, taskNew: false, tasksDone: false, tasksPageDone: false, pageTasksDone: new Set(), taskDrag: null, cardDrag: null, wipAll: false }));
const ui = () => useTasksUi.getState();
export const setUi = (p: Partial<TasksUi>) => useTasksUi.setState(p);
export const forgetTicked = () => setUi({ justDone: new Set() });

// Sending a task to an agent fills the composer (sendTask): the task it's for, and the workspace, agent and group
// (pagePick, "group:<id>") it picks. The composer (core's) reads these, shows "For task" (ForTaskChip) and, once it
// starts the thread, tells the task (POST /api/tasks/:id/send { launch, agent }). One that says how it starts picks all
// of that at once instead (picks.tsx), in `box`: the composer it goes to, by its draft, whether the task's group is one it
// can start in, and the workspace the feed there is narrowed to.
export const useSendTask = create<{ forTask: string | null; wsPick: string | null; agentPick: string | null; pagePick: string | null; box: { draft: string; inGroup: boolean; ws: string | null } | null }>(() => ({ forTask: null, wsPick: null, agentPick: null, pagePick: null, box: null }));

const data = () => getApp().data;
const tasksOf = () => (data()?.tasks || []) as TaskRow[];

// Your tasks, in your order: the ones you added, the ones connectors brought in, and the to-dos agents left you
// (ab_todo), which go on top. Something you tick stays where it was, crossed out, until you leave the page, so
// a slip is easy to undo.
export const ticked = (t: TaskRow) => !t.done || ui().justDone.has(t.id);
export const openTasks = () => tasksOf().filter(ticked).sort((a, b) => a.rank - b.rank);
export const doneTasks = () => tasksOf().filter((t) => !ticked(t)).sort((a, b) => b.done_at.localeCompare(a.done_at));
export const openTaskCount = () => tasksOf().filter((t) => !t.done).length;
export const taskById = (id: string | null | undefined): TaskRow | undefined => (id ? tasksOf().find((t) => t.id === id) || ((data()?.todos || []) as TaskRow[]).find((t) => t.id === id) : undefined);
export const pageById = (id: string | null | undefined): PageRow | undefined => (id ? (data()?.pages || []).find((p) => p.id === id) : undefined);
export const groupById = (id: string | null | undefined): GroupRow | undefined => (id ? (data()?.groups || []).find((g) => g.id === id) : undefined);
export const groupMine = (g: GroupRow | null | undefined) => g?.mine !== false;
export const taskPageIds = (t: TaskRow) => (Array.isArray(t.pages) ? t.pages.map((e) => e.page) : t.page ? [t.page] : []);
export const taskPagesOf = (t: TaskRow) => taskPageIds(t).map(pageById).filter(Boolean);

// A task shared with others: who's on it (its owner first, by username), whether it's
// yours, and the faces of everyone else on it, with whose it is on one that isn't yours. Nothing on one only you're on.
export const taskPeople = (t: TaskRow) => [t.owner_name, ...(t.people || []).map((p) => p.user)].filter(Boolean);
export const taskMine = (t: TaskRow) => t.mine !== false;
export const atNames = (list: string[]) => list.map((u) => `@${u}`).join(", ");
export const me = () => getApp().me?.username;

// One that a thread with a goal booked for an agent, or for nobody yet: that thread starts it, so it's nothing you do. It's
// yours to send again once the thread leads no more.
export const inHand = (t: TaskRow): boolean => !!t.in_hand && !t.done && !t.for;
// What a thread with a goal booked: the open ones, the soonest first, then the ones with no day in your order; and the done
// ones, the latest first.
export function bookedBy(post: string, all: TaskRow[] = tasksOf()): { open: TaskRow[]; done: TaskRow[] } {
  const its = all.filter((t) => t.lead === post || t.from === post);
  const day = (t: TaskRow) => t.day || "9";
  return {
    open: its.filter(ticked).sort((a, b) => day(a).localeCompare(day(b)) || a.rank - b.rank),
    done: its.filter((t) => !ticked(t)).sort((a, b) => (b.done_at || "").localeCompare(a.done_at || "")),
  };
}

export const sentOn = (t: TaskRow) => !!t.sent?.length || (t.posts || []).some((e) => e.post !== t.from && sessionById(e.post));
export const taskThreads = (t: TaskRow) => [t.from, ...(t.posts || []).map((e) => e.post), t.done_post].map((id) => id && sessionById(id)).filter(Boolean);
export const taskAgentIds = (t: TaskRow) => [t.agent, ...(t.sent || []).map((e) => e.agent), ...taskThreads(t).map((s) => s.agent)].filter((a) => a != null);
export const TASK_STATES = { all: () => true, todo: (t: TaskRow) => ticked(t) && !sentOn(t), with: (t: TaskRow) => ticked(t) && sentOn(t), done: (t: TaskRow) => !ticked(t) };
// The tasks of people on other agentbooks that you're on (SharedTask.tsx), in a status: To do or Done, as no agent of yours
// has one. They're on no page, in no group or workspace, and for no agent of yours, so a narrowed list has none.
export const theirTasks = (f = "all", scope: Scope = NO_SCOPE) => (scopeSet(scope) || f === "with" ? [] : sharedIn(data(), "tasks").filter((x) => f === "all" || !!x.done === (f === "done")));
// How the filter bar reads the Tasks page (app.ts's LENS.tasks): its items, each one's agents, workspaces, pages and
// groups, and its statuses, the first being what it shows with none picked.
export const tasksLens = {
  items: () => tasksOf(),
  also: (f: string, scope: Scope) => theirTasks(f, scope).length,
  of: { agent: taskAgentIds, workspace: (t: TaskRow) => [t.workspace], page: (t: TaskRow) => [...taskPageIds(t), ...taskThreads(t).map((s) => s.page)], group: (t: TaskRow) => [t.group, ...taskThreads(t).map((s) => s.group)] },
  keys: Object.keys(TASK_STATES),
  states: () => [["all", "Any status"], ["todo", "To do"], ["with", "Sent to an agent"], ["done", "Done"]],
  is: (t: TaskRow, f: string) => (TASK_STATES[f] || TASK_STATES.all)(t),
};
// Whether something passes the bar's narrowing: each of agent, workspace, page and group either isn't picked, or
// the thing has one of the picks.
export const inScope = <T>(of: Record<string, (x: T) => unknown[]>, x: T, scope: Scope = NO_SCOPE, except: string | null = null) => SCOPE_KEYS.every((k) => k === except || !scope[k]?.length || of[k](x).some((v) => scope[k].includes(v as string)));
export const scopeSet = (scope: Scope = NO_SCOPE) => SCOPE_KEYS.some((k) => scope[k]?.length);
export const oneOf = (scope: Scope | undefined, k: (typeof SCOPE_KEYS)[number]) => (scope?.[k]?.length === 1 ? scope[k][0] : null);
// The screens the bar narrows (the feed's right column, Tasks, Worktrees).
export const SCOPED = { feed: true, tasks: true, worktrees: true };

// The thread that has a task now: one of them that needs you, else the newest one working on it (not the one that
// left it to you), or the launch it just went out as, while that starts. How many threads have worked on it, too.
export function taskGoing(t: TaskRow) {
  const posts = (t.posts || []).filter((e) => e.post !== t.from && sessionById(e.post));
  const needs = posts.find((e) => sessionById(e.post).effective === "needs");
  // Not a thread someone started themselves (a talk): no agent works in it, so it's "done" from the start.
  const newest = needs || posts.filter((e) => !sessionById(e.post).talk).at(-1);
  const starting = t.sent?.filter((e) => !e.post).at(-1);
  const e = !needs && starting && (!newest || starting.at > newest.at) ? starting : newest;
  if (!e) return null;
  const s = e.post && sessionById(e.post);
  const l = !s && (data()?.launches || []).find((x) => x.id === (e as { launch?: string }).launch);
  return { s, l, agent: s?.agent ?? l?.agent ?? (e as { agent?: string }).agent, n: posts.length };
}
// Its threads, the page has a row of each: the ones that need you first, then the ones working, then the latest.
const WIP_FIRST = { needs: 0, working: 1 };
export function threadsOnTask(t: TaskRow): Thread[] {
  const list = [...new Set((t.posts || []).map((e) => e.post))].map(sessionById).filter(Boolean);
  return list.sort((a, b) => (WIP_FIRST[a.effective] ?? 2) - (WIP_FIRST[b.effective] ?? 2) || (b.updated || b.started || "").localeCompare(a.updated || a.started || ""));
}
// The launches it went out as that have no thread yet: starting, waiting for their machine, or that couldn't start.
export const taskLaunches = (t: TaskRow, launches: LaunchRow[] | null | undefined): LaunchRow[] =>
  (t.sent || [])
    .filter((e) => !e.post)
    .map((e) => (launches || []).find((l) => l.id === e.launch))
    .filter(Boolean);
// Where it stands, in a word, as the board's lanes say it: To do, With an agent (Live while one works on it, Needs
// you when one waits for you), Done.
export const TASK_WORDS = { todo: ["To do", "tasks"], with: ["With an agent", "send"], live: ["Live", ""], needs: ["Needs you", "hand"], done: ["Done", "check"] } as const;
export function taskStatus(t: TaskRow) {
  const threads = threadsOnTask(t);
  const k = t.done ? "done" : threads.some((s) => s.effective === "needs") ? "needs" : threads.some((s) => s.effective === "working") ? "live" : sentOn(t) ? "with" : "todo";
  return { k, word: TASK_WORDS[k][0], icon: TASK_WORDS[k][1] };
}

// Where and who a task is for, picked under it as you add or edit it (picks.tsx). Sending it picks them in the composer.
// The agents are the ones you can post to, offline ones too (the task may wait for one), and the one it's for. The groups
// and the pages are yours that aren't archived (and the one it's in, if that is), the pages latest changed first.
export const taskAgents = (keep: string) => (data()?.agents || []).filter((a) => a.id === keep || (startable(a) && !hiddenAgent(a))).sort((a, b) => seniority(a).localeCompare(seniority(b)));
export const taskGroups = (keep?: string | null) => (data()?.groups || []).filter((g) => groupMine(g) && (!g.archived || g.id === keep));
export function taskPlaces(keep?: string | null) {
  const at = (p: PageRow) => p.moved || p.updated || "";
  return (data()?.pages || []).filter((p) => p.id === keep || (p.mine && !p.archived)).sort((a, b) => at(b).localeCompare(at(a)));
}
// Where a task is, as its boxes say it: its group ("group:<id>"), else the first of its pages, else your Tasks ("").
export const taskPlace = (t: TaskRow) => (t.group && groupById(t.group) ? `group:${t.group}` : taskPagesOf(t)[0]?.id || "");
// What moving a task from one of those to another says, and putting one in a group.
function movedText(from: string, to: string) {
  const name = (at: string) => (at.startsWith("group:") ? groupById(at.slice(6))?.name || "the group" : pageById(at)?.title || "the page");
  return to ? `In ${name(to)}${from ? `, out of ${name(from)}` : ""}.` : `Out of ${name(from)}.`;
}
export const taskMovedText = (t: TaskRow, group: string) => movedText(t.group && groupById(t.group) ? `group:${t.group}` : "", `group:${group}`);
// What's picked in a box, as the task keeps it: its workspace, its agent and how that one starts, or the person it's for, and
// its day.
export function taskSays(p: Partial<TaskPicks>): Pick<TaskRow, "workspace" | "agent" | "run" | "for" | "day"> {
  const how = Object.entries({ model: p.model, effort: p.effort, mode: p.mode, branch: p.branch }).filter(([, v]) => v);
  return {
    workspace: p.ws && !p.ws.startsWith("~") ? p.ws : null,
    agent: p.agent || null,
    run: p.agent ? { ...Object.fromEntries(how), ...(p.ws === GATEWAY_WS ? { gateway: true as const } : {}) } : null,
    for: p.person || null,
    day: p.day || null,
  };
}

// Connectors: the name of the one a task came in from (its issue's tool).
export { connectorName } from "./connectors.tsx";

// What sending a task to an agent asks of it: its title and its body (one text again where a long title was cut),
// the link to its issue and the page it's on, for the agent to read.
export function taskPrompt(t: TaskRow | null | undefined) {
  if (!t) return "";
  const pgs = taskPagesOf(t);
  const more = [t.source?.url && `${t.source.key ? `${t.source.key}: ` : ""}${t.source.url}`, pgs.length && `It's on the page${pgs.length > 1 ? "s" : ""} ${listText(pgs.map((p) => `"${p.title}" (${p.id.split("~").pop()})`))}.`].filter(Boolean);
  return [taskWhole(t), ...more].join("\n\n");
}
// A task's title and body as one text, as text.ts's untitled() puts them back together.
export function taskWhole(t: TaskRow) {
  if (!t.text.endsWith("…") || !t.note?.startsWith("…")) return [t.text, t.note].filter(Boolean).join("\n\n");
  const head = t.text.slice(0, -1);
  return `${head}${head.includes(" ") ? " " : ""}${t.note.slice(1)}`;
}

/* what you do to a task */

// Ticking it off, or back: one you tick stays where it is, crossed out, till you leave the page.
export function tickTask(t: TaskRow, done: boolean) {
  if (done) setUi({ justDone: new Set(ui().justDone).add(t.id) });
  return post(`/api/tasks/${encodeURIComponent(t.id)}/done`, { done });
}
export const openNote = (id: string) => setUi({ taskOpen: new Set(ui().taskOpen).add(id) });
// Editing it in place: its title (or its body, `at` "note"), with what it says as the box's draft.
export function editTask(t: TaskRow | undefined, at: string | null = null) {
  if (!t || t.done || !canEdit(t)) return;
  setDraft(`task-${t.id}`, t.text);
  setDraft(`task-${t.id}-note`, t.note || "");
  dropBoxPicks(`task-${t.id}`);
  setUi({ taskEdit: t.id, taskEditAt: at });
}
// Leaving the edit as it was.
export function cancelEdit() {
  const id = ui().taskEdit;
  for (const k of ["", "-note"]) setDraft(`task-${id}${k}`, "");
  dropBoxPicks(`task-${id}`);
  setUi({ taskEdit: null, taskEditAt: null });
}
// Saving an edited task: only what changed; saving it empty deletes it. `says`: what its chips have, once you picked
// something there; `place`: where it goes, once you picked that.
export async function saveTaskEdit(id: string, { text, note, says, place }: { text: string; note: string; says?: Partial<TaskPicks>; place?: string }) {
  if (ui().taskEdit !== id) return;
  const task = taskById(id);
  cancelEdit();
  if (!task) return;
  if (!text) return deleteTask(task);
  const from = taskPlace(task);
  const moves = place !== undefined && place !== from;
  const inGroup = (at: string) => at.startsWith("group:");
  const change = {
    ...(text !== task.text ? { text } : {}),
    ...(note !== (task.note || "") ? { note } : {}),
    ...(says ? taskChange(task, says) : {}),
    ...(moves && (inGroup(from) || inGroup(place)) ? { group: inGroup(place) ? place.slice(6) : null } : {}),
  };
  // A page the task's on and one it goes on are links of their own.
  const pages = moves ? [...(from && !inGroup(from) ? [linkPage(id, from, false)] : []), ...(place && !inGroup(place) ? [linkPage(id, place)] : [])] : [];
  const sent = await Promise.all([...(Object.keys(change).length ? [post(`/api/tasks/${encodeURIComponent(id)}`, change)] : []), ...pages]);
  if (moves && sent.every((r) => r.ok)) toast(movedText(from, place));
}
// What a task's workspace, agent and how that one starts, the person it's for and its day become with `says`. The post box on
// the task's own page starts over from them.
function taskChange(task: TaskRow, says: Partial<TaskPicks>) {
  const to = taskSays(says);
  const how = (r: TaskRow["run"]) => JSON.stringify([r?.model, r?.effort, r?.mode, r?.branch, r?.gateway].map((x) => x || ""));
  const agent = to.agent !== (task.agent || null);
  const change = { ...(to.workspace !== (task.workspace || null) ? { workspace: to.workspace } : {}), ...(agent ? { agent: to.agent } : {}), ...(to.agent && (agent || !task.run || how(to.run) !== how(task.run)) ? { run: to.run } : {}), ...(to.for !== (task.for || null) ? { for: to.for } : {}), ...(to.day !== (task.day || null) ? { day: to.day } : {}) };
  if (Object.keys(change).length) dropBoxPicks(task.id);
  return change;
}
// The same for a task that isn't being edited any more.
export function saveTaskPicks(task: TaskRow, says: Partial<TaskPicks>) {
  const change = taskChange(task, says);
  if (Object.keys(change).length) void post(`/api/tasks/${encodeURIComponent(task.id)}`, change);
}
// Alt+↑/↓ while editing: one up or down your list.
export function moveEditing(up: boolean) {
  const id = ui().taskEdit;
  const order = openTasks()
    .filter((t) => !t.done)
    .map((t) => t.id);
  const i = order.indexOf(id);
  if (i < 0) return;
  if (up && i > 0) void post(`/api/tasks/${encodeURIComponent(id)}/move`, { before: order[i - 1] });
  if (!up && i < order.length - 1) void post(`/api/tasks/${encodeURIComponent(id)}/move`, { before: order[i + 2] ?? null });
}
// Moving one before another in your list (null: last).
export const moveTask = (id: string, before: string | null) => post(`/api/tasks/${encodeURIComponent(id)}/move`, { before });
// Undoing a delete: agentbook puts the task back as it was. One that no longer has the task (started again since, or older
// than this page) is given the task anew, with its people.
async function undoDelete(task: TaskRow) {
  const back = await post(`/api/tasks/${encodeURIComponent(task.id)}/restore`, {}, { quiet: !task.source });
  if (back.ok || task.source) return;
  const { text, note, group, rank, workspace, agent, run, for: whose, day, done, sent, posts } = task;
  const anew = await post<{ id: string }>("/api/tasks", { text, note, group, rank, workspace, agent, run, day, done, sent, posts, pages: (task.pages || []).map((e) => e.page) });
  if (!anew.ok) return;
  for (const p of task.people || []) await post(`/api/tasks/${encodeURIComponent(anew.data.id)}/people`, { user: p.user, role: roleOf(p) });
  if (whose) await post(`/api/tasks/${encodeURIComponent(anew.data.id)}`, { for: whose });
}
// Deleting it, with Undo for a few seconds.
export async function deleteTask(task: TaskRow | undefined) {
  if (!task) return;
  const r = await post(`/api/tasks/${encodeURIComponent(task.id)}/delete`, {});
  if (r.ok && getApp().route.name === "task" && getApp().route.id === task.id) go("#/tasks");
  if (r.ok) toast("Deleted.", { label: "Undo", run: () => void undoDelete(task) });
}
// Taking yourself off a task shared with you.
export async function leaveTask(task: TaskRow | undefined, id: string) {
  const r = await post(`/api/tasks/${encodeURIComponent(id)}/leave`, {});
  if (!r.ok) return;
  if (getApp().route.name === "task" && getApp().route.id === task?.id) go("#/tasks");
  toast(task?.text ? `You're off "${task.text}".` : "You're off the task.");
}
// A new task, from a box: on top of your list, for a page, a group, a workspace and an agent (and how that one starts) or a
// person, on a day.
// What was in the box comes back when it didn't go. Who the next one is for, and where, stays picked; its day doesn't.
export async function addTask(key: string, body: { text: string; page?: string | null; group?: string | null } & Partial<ReturnType<typeof taskSays>>) {
  setDraft(key, "");
  if (body.day) setBoxPicks(key, { day: "" });
  const r = await post("/api/tasks", body);
  if (r.ok) return true;
  setDraft(key, body.text);
  if (body.day) setBoxPicks(key, { day: body.day });
  return false;
}
// A thread's to-do onto your Tasks, for when it outlives the thread.
export async function todoLater(id: string) {
  const r = await post(`/api/tasks/${encodeURIComponent(id)}/later`, {});
  if (r.ok) toast("On your Tasks.", { label: "Open", run: () => go(`#/tasks/${encodeURIComponent(id)}`) });
}
export const linkThread = (task: string, postId: string, linked = true) => post(`/api/tasks/${encodeURIComponent(task)}/link`, linked ? { post: postId } : { post: postId, linked: false });
export const linkPage = (task: string, page: string, linked = true) => post(`/api/tasks/${encodeURIComponent(task)}/page`, linked ? { page } : { page, linked: false });

// Assigning a task to an agent: the post box of the page you're on, filled with it. On the task's own page, that
// page's box, which is the task's already. On the feed, the feed's, picking the task's group when it's in one of
// yours. Elsewhere (Tasks), the group's page, or the feed. The task's text is the prompt; something you'd started
// writing stays, with the task after it.
const BOX = ".compose:not(.compose--task-new) textarea, .compose:not(.compose--task-new) [contenteditable]";
const focusBox = () =>
  requestAnimationFrame(() => {
    const el = document.querySelector<HTMLElement>(BOX);
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
  });
export function sendTask(task: TaskRow | undefined) {
  if (!task) return;
  const route = getApp().route;
  if (route.name === "task" && route.id === task.id) return focusBox();
  const g = task.group && groupById(task.group);
  const inGroup = !!g && groupMine(g) && !g.archived;
  const onFeed = route.name === "feed";
  const toGroup = inGroup && !onFeed;
  const dk = toGroup ? `group:${g.id}` : "launch";
  const draft = getDraft(dk).trim();
  const st = useSendTask.getState();
  setDraft(dk, !draft || draft === taskPrompt(taskById(st.forTask)) ? taskPrompt(task) : `${draft}\n\n${taskPrompt(task)}`);
  const next: Partial<typeof st> = { forTask: task.id };
  // Its agent, or the one it last went to. One that can't take it now leaves the composer's pick.
  const agent = task.agent || task.sent?.at(-1)?.agent;
  const can = !!agent && (data()?.agents || []).some((a) => a.id === agent && startable(a) && !a.offline && !hiddenAgent(a));
  if (task.agent && !can) toast(`${agentName(task.agent)} ${agentOf(task.agent).offline ? "is offline" : "can't take threads"}: pick another agent.`);
  const scope = SCOPED[route.name] ? route.scope : NO_SCOPE;
  if (can && task.agent && task.run) next.box = { draft: dk, inGroup, ws: toGroup ? null : oneOf(scope, "workspace") };
  else {
    if (task.workspace && workspaces().some((w) => w.id === task.workspace)) next.wsPick = task.workspace;
    if (inGroup && onFeed) next.pagePick = `group:${g.id}`;
    if (can) next.agentPick = agent;
  }
  useSendTask.setState(next);
  const here = toGroup ? route.name === "group" && route.id === g.id && (route.tab || "group") === "group" : onFeed;
  if (!here) go(toGroup ? groupHref(g) : scopeHref("feed", scope));
  focusBox();
}
// Every thread you could link to a task, the newest first.
export const linkableThreads = (linked: Set<string>) =>
  allRows()
    .filter((s) => !s.archived && !linked.has(s.id) && s.mine !== false)
    .sort((a, b) => (b.updated || b.started || "").localeCompare(a.updated || a.started || ""))
    .slice(0, 80);
