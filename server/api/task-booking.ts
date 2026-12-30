// Booking work on Tasks (ab_tasks book, design/goals.md): what a thread that leads by a goal can't start yet, or that a
// person has to do, written down where its person sees it anyway. Each is for an agent, a person or nobody, and may have a
// day (plugin/shared/days.ts); who's told on it is ./task-days.ts's.
//
// Below Admin it books by itself what's its own to make or change: tasks it made or booked before, for an agent or for its
// person. Before it changes one that isn't, whatever its agent may do there, or anyone else gets work by it or other words or
// another day for theirs, its person is asked (./lead-asks.ts), once for all of a call. And on any level nobody comes to see
// a thread by it that they don't see already: only its person shares those.

import { DAY_FORMS, dayAfter, dayOf, dayRead, dayWords } from "../../plugin/shared/days.ts";
import { atLeast } from "../../plugin/shared/roles.ts";
import { BODY_MAX, plural, titled } from "../../plugin/shared/text.ts";
import type { Group, Task } from "../../plugin/shared/types.ts";
import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import { accounts, commit, state } from "../core/state.ts";
import { elsewhere } from "../core/elsewhere.ts";
import { str } from "../core/http.ts";
import type { Asker, PostRef, Reply } from "../core/types.ts";
import { agentSeesTask, personOf } from "../core/acting.ts";
import { liveAccount, notContact } from "../core/follows.ts";
import { taskMay } from "../core/may.ts";
import { goalsOwn, hasGoal, heldTo, isLead, leadsThing, onAdmin } from "../core/reach.ts";
import { postRef } from "../core/refs.ts";
import { agentsHere } from "./admin-threads.ts";
import { groupOwner, groupUids, whoOf } from "./groups.ts";
import { asksFirst, covers, digest, leadDid, leadMay } from "./lead-asks.ts";
import { pageOwner } from "./pages.ts";
import { DAYS_AT } from "./task-days.ts";
import { flagsSoon } from "./task-ship.ts";
import { bookedWords, forWhom, given, inWorkspace, newTo, onTask, openTasks, peopleOn, rankFor, taskId } from "./tasks.ts";

// How many in one call, how many open ones a thread may have booked, and how far ahead a day may be.
const AT_ONCE = 20;
const OPEN_MAX = 100;
const DAYS_MAX = 2 * 366;
// And how much of a task's note the question shows.
const NOTE_SHOWN = 1000;

type Refused = { error: string; status: number };
type For = Pick<Task, "agent" | "for">;
interface Booking {
  // The one it changes; none, a new one.
  t: Task | null;
  text?: string;
  note?: string | null;
  // Who it's for, and the day, when that's said: null for nobody, and for no day.
  to?: For;
  day?: string | null;
  // Its person is asked first.
  asks: boolean;
}
const nameOf = (o: User): string => o.display_name || o.username || "your person";
const called = (s: string): string => `"${s.length > 100 ? `${s.slice(0, 99)}…` : s}"`;
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

export function bookForAgent(D: Device, o: User, me: Asker, b: Record<string, unknown>): Reply {
  const here = me.post ? postRef(me.post) : null;
  if (!here || here.D !== D) return { error: "ab_tasks books from a thread.", status: 400 };
  const person = nameOf(o);
  if (!isLead(here) && !onAdmin(here))
    return { error: hasGoal(here) ? `${person} paused this thread's goal, so it books nothing until they resume that.` : `Only a thread that ${person} gave a goal, or put on Admin, books work. Leave ${person} a to-do with ab_todo.`, status: 403 };
  const book = (Array.isArray(b.book) ? b.book : [b.book]).filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
  if (!book.length || book.length > AT_ONCE) return { error: `book is a list of 1 to ${AT_ONCE}: { text, for, on } for a new task, { task, for, on } for one that's there.`, status: 400 };

  // All of them are looked at before any is written.
  const own = goalsOwn(here).id;
  const where = placeFor(here, o);
  const items: Booking[] = [];
  for (const [i, x] of book.entries()) {
    const r = x.task ? changed(D, o, here, own, x) : added(D, o, where, x, items);
    if ("error" in r) return { ...r, error: book.length > 1 ? `Nothing was booked. The ${i + 1}${["st", "nd", "rd"][i] || "th"}: ${r.error}` : r.error };
    items.push(r);
  }
  const has = Object.values(state.tasks).filter((t) => !t.removed && !t.done && !t.scope && (t.lead === own || t.from === own)).length;
  if (has + items.filter((x) => !x.t).length > OPEN_MAX) return { error: `This thread has ${has} open tasks on ${person}'s Tasks, and ${OPEN_MAX} is the most. Tick off what's done, or book fewer.`, status: 409 };

  // (With the words each has then, said again or not: a yes is for those.)
  const target = digest(JSON.stringify(items.map((x) => [x.t?.id, ...Object.values(wordsThen(x)), x.to?.agent, x.to?.for, x.day])));
  if (asksFirst(here) && items.some((x) => x.asks)) {
    const asked = leadMay(here, "book", target, { ...wordsOf(items, o.id), detail: covers(here, "task") });
    if (asked) return asked;
  }
  const done = items.map((x) => written(o, me, here, own, where, x));
  leadDid(here, "book", target);
  return { text: [...done.map((x) => x.line), ...hints(o, here, where, done)].join("\n"), tasks: done.map((x) => x.id) };
}

/* ---------- what one says ---------- */

// Where a new one goes: the group it leads, when its person's own (a task is in a group of its maker's); else the artifact
// it leads; else on its person's Tasks alone. `not`: a group it leads that's someone else's.
interface Place {
  group: Group | null;
  page: string | null;
  not: Group | null;
}
function placeFor(here: PostRef, o: User): Place {
  const at = heldTo(here);
  const groups = at.flatMap((x) => (x.kind === "group" && state.groups[x.id] && !state.groups[x.id].archived ? [state.groups[x.id]] : []));
  const group = groups.find((g) => groupOwner(g) === o.id) || null;
  const page = at.find((x) => x.kind === "page" && !state.pages[x.id]?.archived && pageOwner(state.pages[x.id]) === o.id)?.id || null;
  return { group, page: group ? null : page, not: group ? null : groups[0] || null };
}
// The day it says, not past: undefined when it says none.
function dayIn(x: Record<string, unknown>): { day?: string | null } | Refused {
  if (x.on === undefined) return {};
  const today = dayOf();
  const day = dayRead(x.on, today);
  if (day === undefined) return { error: `${called(str(x.on, 200))} is no day. on takes ${DAY_FORMS}.`, status: 400 };
  if (day && day < today) return { error: `${dayWords(day)} has passed: today is ${dayWords(today)}.`, status: 400 };
  if (day && day > dayAfter(today, DAYS_MAX)) return { error: `${dayWords(day)} is over two years off.`, status: 400 };
  return { day };
}
// Who it names: an agent of its person's on this machine, its person, or someone on the task or in its group.
function whoIn(D: Device, o: User, here: PostRef, x: Record<string, unknown>, t: Task | null, where: Place): { to?: For } | Refused {
  if (x.for === undefined) return {};
  const want = str(x.for, 200).trim();
  if (!want || /^(nobody|no one|none|anyone)$/i.test(want)) return { to: { agent: null, for: null } };
  const byAgent = /^@?agent:/.test(want);
  const bare = want.replace(/^@/, "").replace(/^agent:/, "").toLowerCase();
  const is = (...names: (string | null | undefined)[]) => names.some((n) => n?.toLowerCase() === bare);
  const agents = agentsHere(D, o);
  const those = bare === "me" ? agents.filter((a) => a.local === here.s.agent) : want.startsWith("@") && !byAgent ? [] : agents.filter((a) => is(a.id, a.local, a.a.name));
  if (those.length > 1) return { error: `${those.length} agents on ${D.name} are called ${called(want)}: say which, by its id (${those.map((a) => `agent:${a.local}`).join(", ")}).`, status: 400 };
  if (those.length) return { to: { agent: those[0].id, for: null } };
  const g = t ? (t.group ? state.groups[t.group] : null) : where.group;
  const people = byAgent ? [] : [...new Set([o.id, ...(t ? peopleOn(t) : []), ...(g ? groupUids(g) : [])])].filter(liveAccount).map((id) => accounts.byId(id)!);
  const who = people.filter((u) => is(u.username, u.display_name));
  if (who.length !== 1) {
    const other = !t && where.not && uidIn(where.not, is) ? ` The group ${called(where.not.name)} isn't ${nameOf(o)}'s own, so what you book is on their Tasks alone, for their agents or for them.` : "";
    return { error: `Nobody called ${called(want)} to give work to here. Agents on ${D.name}: ${agents.map((a) => a.a.name).join(", ") || "none"}. People: ${people.map((u) => `@${u.username}`).join(", ") || "none"}.${other}`, status: 404 };
  }
  const [u] = who;
  if (u.id === o.id || (t && t.owner === u.id)) return { to: { agent: null, for: u.id } };
  if (elsewhere.remote(u.id)) return { error: `@${u.username} is on another agentbook, and only ${nameOf(o)} gives them a task.`, status: 403 };
  if (!t || !onTask(t, u.id)) {
    const not = notContact(o.id, u);
    if (not) return { error: not, status: 409 };
    // Being on a task shows them the threads on it.
    if (t && newTo(t, u).length) return { error: `${called(t.text)} has threads on it that @${u.username} can't see, and only ${nameOf(o)} shares those, by putting them on the task.`, status: 403 };
  }
  return { to: { agent: null, for: u.id } };
}
const uidIn = (g: Group, is: (...names: (string | null | undefined)[]) => boolean): boolean => groupUids(g).some((id) => is(accounts.byId(id)?.username, accounts.byId(id)?.display_name));

// A new one.
function added(D: Device, o: User, where: Place, x: Record<string, unknown>, before: Booking[]): Booking | Refused {
  const { text, note } = titled(str(x.text, BODY_MAX), str(x.note, BODY_MAX));
  if (!text) return { error: "Say what the task is (text), or which one you change (task).", status: 400 };
  const at = where.group?.id || null;
  const had = openTasks(o.id).find((t) => same(t.text, text) && (t.group || null) === at && agentSeesTask(o, t));
  if (had) return { error: `${called(text)} is on Tasks already, as ${had.id}${bookedWords(had) ? ` (${bookedWords(had)})` : ""}. Change that one: { task: "${had.id}", … }.`, status: 409 };
  if (before.some((y) => !y.t && same(y.text!, text))) return { error: `${called(text)} is in this list twice.`, status: 400 };
  const day = dayIn(x);
  if ("error" in day) return day;
  const who = whoIn(D, o, postRef(o.as!.post!)!, x, null, where);
  if ("error" in who) return who;
  return { t: null, text, note: note || null, to: who.to || { agent: null, for: null }, day: day.day ?? null, asks: !!who.to?.for && who.to.for !== o.id };
}
// One that's there.
function changed(D: Device, o: User, here: PostRef, own: string, x: Record<string, unknown>): Booking | Refused {
  const id = str(x.task, 100).trim();
  const t = state.tasks[id];
  if (!t || t.removed || !onTask(t, o.id) || !agentSeesTask(o, t)) return { error: `No task ${called(id)} that you can see. ab_tasks lists them.`, status: 404 };
  if (t.scope) return { error: `${called(t.text)} is a to-do its thread keeps, not one on Tasks.`, status: 409 };
  if (t.done) return { error: `${called(t.text)} is ticked off. Put it back first: undone: ["${t.id}"].`, status: 409 };
  const person = nameOf(o);
  const maker = `@${accounts.byId(t.owner)?.username || "someone"}`;
  const words = x.text !== undefined || x.note !== undefined;
  const mine = t.from === own || t.from === here.id;
  if (words && !mine) return { error: `You didn't make ${called(t.text)}, so its words stay as they are. Its day and who it's for are yours to change.`, status: 403 };
  const day = dayIn(x);
  if ("error" in day) return day;
  if (x.for !== undefined && t.owner !== o.id) return { error: `${maker} made ${called(t.text)}, so only they say who it's for.`, status: 403 };
  const who = whoIn(D, o, here, x, t, { group: null, page: null, not: null });
  if ("error" in who) return who;
  if (!words && day.day === undefined && !who.to) return { error: `Say what changes on ${called(t.text)}: for, on${mine ? ", text or note" : ""}.`, status: 400 };
  if (!atLeast(taskMay(personOf(o), t), "edit")) return { error: `${person} is a Viewer of ${called(t.text)}: ${maker} changes it.`, status: 403 };
  // Its agent's to change, or where it leads.
  if (!atLeast(taskMay(o, t), "edit") && !leadsThing(here, "task", t.id)) return { error: `${called(t.text)} isn't yours to change: it's not where you lead, and you're not on it.`, status: 403 };
  const split = words ? titled(x.text === undefined ? t.text : str(x.text, BODY_MAX), x.note === undefined ? t.note : str(x.note, BODY_MAX)) : null;
  if (split && !split.text) return { error: "A task needs its words (text).", status: 400 };
  // Below Admin its person is asked, but for what's its own: one it made or booked, that whoever it's for had from it. And
  // whenever someone else gets that, or other words or another day for what they have.
  const its = (mine || t.lead === own) && (!who.to || !t.for || t.given?.post === own);
  const to = who.to ? who.to.for : t.for;
  const reaches = !!to && to !== o.id && (to !== t.for || words || day.day !== undefined);
  return { t, ...(split ? { text: split.text, note: split.note || null } : {}), ...who, ...day, asks: !its || reaches };
}

/* ---------- the question, and the doing ---------- */

const wordsThen = (x: Booking): { text: string; note: string | null } => ({ text: x.text || x.t!.text, note: (x.note !== undefined ? x.note : x.t?.note) || null });
const after = (x: Booking): Pick<Task, "agent" | "for" | "day"> => ({ agent: x.to ? x.to.agent : x.t?.agent, for: x.to ? x.to.for : x.t?.for, day: x.day !== undefined ? x.day : x.t?.day });
// (With its note where that's new to its person, or goes to someone else.)
function wordsOf(items: Booking[], me: string): { title: string; preview: string } {
  const line = (x: Booking) => {
    const to = after(x);
    const { text, note } = wordsThen(x);
    const says = note && (x.text || (to.for && to.for !== me)) ? `\n${note.length > NOTE_SHOWN ? `${note.slice(0, NOTE_SHOWN - 1)}…` : note}` : "";
    return `${text}: ${bookedWords(to) || "for nobody yet"}${x.t && !to.day ? ", no day" : ""}${says}`;
  };
  const [x] = items;
  const name = `“${wordsThen(x).text.slice(0, 200)}”`;
  const title = items.length > 1 ? `Book ${plural(items.length, "task")}?` : x.to?.for && x.to.for !== x.t?.for ? `Give ${name} to ${forWhom(x.to)}?` : `Change ${name}?`;
  return { title, preview: items.map(line).join("\n") };
}

interface Done {
  id: string;
  line: string;
  made: boolean;
}
function written(o: User, me: Asker, here: PostRef, own: string, where: Place, x: Booking): Done {
  const what = bookedWords(after(x));
  const by = { who: whoOf(here.id) || undefined, ...(what ? { what } : {}) };
  if (!x.t) {
    const open = openTasks(o.id);
    // A person's goes on top of their list; what's for an agent, or nobody yet, last.
    const rank = !open.length ? 0 : x.to!.for === o.id ? rankFor(open[0], o.id) - 1 : rankFor(open.at(-1)!, o.id) + 1;
    const ws = Object.values(state.workspaces).find((w) => w.owner === o.id && inWorkspace(w, me));
    // (`later`: on Tasks on purpose, not a to-do its thread keeps.)
    const op = commit({ t: "task.add", tid: taskId(), owner: o.id, text: x.text!, note: x.note || undefined, ...x.to!, day: x.day, lead: own, later: true, group: where.group?.id || null, pages: where.page ? [{ page: where.page, by: "agent" }] : [], workspace: ws?.id || null, rank, from: here.id, ...by });
    const t = state.tasks[op.tid!];
    given(t, {}, null);
    knows(t, own);
    flagsSoon(o.id);
    return { id: t.id, made: true, line: `Booked ${t.id} ${called(t.text)}${what ? `, ${what}` : ""}.` };
  }
  const { t } = x;
  const was = { for: t.for, day: t.day };
  // Who it's for is this thread's pick from now on, unless that isn't said and a person picked.
  const lead = t.owner === o.id && (x.to || t.lead) ? { lead: own } : {};
  commit({ t: "task.edit", tid: t.id, by: here.id, ...(x.text ? { text: x.text, note: x.note } : {}), ...(x.to || {}), ...(x.day !== undefined ? { day: x.day } : {}), ...lead, ...by });
  given(state.tasks[t.id], was, null);
  knows(state.tasks[t.id], own);
  flagsSoon(o.id);
  return { id: t.id, made: false, line: `${t.id} ${called(state.tasks[t.id].text)} is ${what || "for nobody yet, with no day"} now.` };
}

// One for today, for an agent or nobody: the thread that says so has heard (./task-days.ts).
function knows(t: Task, own: string): void {
  if (t.day && t.day <= dayOf() && !t.for && !t.told) commit({ t: "task.told", tid: t.id, day: t.day, lead: own });
}

// What it does next, by what it booked.
function hints(o: User, here: PostRef, where: Place, done: Done[]): string[] {
  const person = nameOf(o);
  const today = dayOf();
  const ts = done.map((x) => state.tasks[x.id]);
  const agents = ts.filter((t) => !t.for);
  const now = agents.filter((t) => t.day && t.day <= today);
  const later = agents.filter((t) => t.day && t.day > today);
  const people = ts.filter((t) => t.for);
  const start = (t: Task) => `ab_threads({ do: "start", task: "${t.id}" })`;
  const lead = isLead(here);
  return [
    ...(done.some((x) => x.made) ? [where.group ? `New ones are in the group ${called(where.group.name)}.` : `New ones are on ${person}'s Tasks${where.not ? `, since the group ${called(where.not.name)} isn't their own` : ""}.`] : []),
    `Today is ${dayWords(today)}, ${today}.`,
    ...(now.length ? [`For today: ${now.map((t) => t.id).join(", ")}. Nothing starts by itself, so start ${now.length > 1 ? "each" : "it"} now: ${start(now[0])}.`] : []),
    ...(later.length ? [lead ? `On the day, at ${DAYS_AT}:00, you're told, and start it then: ${start(later[0])}. Nothing starts by itself.` : `Nothing starts by itself, and this thread has no goal that wakes it: on the day ${person} hears, on Needs you.`] : []),
    ...(people.length ? [`${[...new Set(people.map((t) => forWhom(t)))].join(" and ")} ${people.length > 1 ? "have those" : "has it"} on Tasks.${lead ? " You hear once it's ticked off, and the morning after its day if it isn't." : ""}`] : []),
    ...(lead && (later.length || people.length) ? ["With nothing else to do until then, say so in one line and use no tool: your goal sleeps. A look at the files or this list first makes it one more round."] : []),
  ];
}
