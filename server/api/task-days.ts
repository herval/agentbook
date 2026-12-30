// The day a task is booked for (plugin/shared/days.ts, design/goals.md): at 9:00 where this runs, or as soon as it's up
// after that, whoever has to do something hears, once. The lead, of one for an agent or for nobody, which it starts itself:
// nothing starts here. The person, of one that's theirs, on their Needs you; and the lead again, the morning after, when
// that isn't done. With no lead to hear, the task's owner has it on Needs you. Nobody, of one an agent is on already. What
// each heard is kept on the task (`told`).
//
// And what a lead's bookings wait for next goes to its machine (post.booked), so its goal can sleep until then: and that
// there's nothing any more, or it would sleep for good.
//
// Only your primary hub does either (design/primary-hub.md).

import { dayOf, dayWords, dueWords } from "../../plugin/shared/days.ts";
import { goalRuns } from "../../plugin/shared/goals.ts";
import type { BookedNext } from "../../plugin/shared/goals.ts";
import { effectiveOf } from "../../plugin/shared/store.ts";
import { plural } from "../../plugin/shared/text.ts";
import type { Task } from "../../plugin/shared/types.ts";
import type { Device } from "../relay.ts";
import { bellSources } from "../core/bell.ts";
import { signedOnly } from "../core/commands.ts";
import { liveAccount } from "../core/follows.ts";
import { primaryHere } from "../core/machines.ts";
import { goalsOwn, hasGoal, isLead, leadsThing } from "../core/reach.ts";
import { agentRef, allPosts, ownerOf, postRef, threadNameOf } from "../core/refs.ts";
import { accounts, commit, log, relay, state, store } from "../core/state.ts";
import { cloud } from "../core/services.ts";
import type { PostRef } from "../core/types.ts";
import { tellLead } from "./goals.ts";
import { hasIt } from "./guests.ts";
import { forWhom, onTask } from "./tasks.ts";

// The hour, as `agentbook` counts a routine's: where the hub runs.
const hour = Number(process.env.AGENTBOOK_DAYS_AT || NaN);
export const DAYS_AT = hour >= 0 && hour < 24 ? hour : 9;
const SWEEP_MS = Number(process.env.AGENTBOOK_DAYS_SWEEP_MS) || 60e3;
// How many of them one message says, how long a thread that's on its way counts as there, and how often a machine that
// sleeps in a cloud sandbox is woken for a lead of its that has something to hear.
const SAID = 10;
const STARTS_MS = 15 * 60e3;
const WAKES_MS = 30 * 60e3;

const opened = (t: Task): boolean => !t.removed && !t.done && !t.scope;
// The thread that hears of a task: the one that booked it, or made it, while its goal goes on (or one that stands in for
// it); else the first, by when its goal was set, that leads where the task is. Of the person whose task it is alone.
export function leadFor(t: Task): PostRef | null {
  const goes = (p: PostRef | null): p is PostRef => isLead(p) && goalRuns(p!.s.goal) && !p!.s.archived && !signedOnly(p!.D) && ownerOf(p!.D)?.id === t.owner;
  for (const id of [t.lead, t.from]) {
    const p = id ? postRef(id) : null;
    const now = p && hasIt(p);
    if (goes(now)) return now;
  }
  return [...allPosts()].filter((p) => goes(p) && leadsThing(p, "task", t.id)).sort((a, b) => a.s.goal!.at.localeCompare(b.s.goal!.at))[0] || null;
}
// Whether an agent is on it, or was: a thread it was sent to that day or since, whatever became of that, or one that's on
// its way; and one from before, while it's still at work, or waits for its person. (That it was once sent somewhere is no
// word that it's being done.)
const underWay = (t: Task): boolean =>
  t.sent.some((e) => {
    if (!e.post) return Date.now() - Date.parse(e.at) < STARTS_MS;
    if (t.day && dayOf(Date.parse(e.at)) >= t.day) return true;
    const p = postRef(e.post);
    return !!p && !p.s.archived && !p.s.off && ["working", "needs"].includes(effectiveOf(p.D.store.state, p.local) || "");
  });
// Whether the lead that was told of one does nothing about it any more: its goal is over, or the thread is away. One that
// never had a goal, on Admin, was told as it booked that: it has as long as a start takes.
const leftBy = (t: Task): boolean => {
  if (!t.told?.lead || t.told.bell) return false;
  const p = postRef(t.told.lead);
  return !p || !!p.s.archived || (p.s.goal ? !hasGoal(p) : Date.now() - Date.parse(t.told.at) > STARTS_MS);
};
// The person it's for, while they're there to do it: on the task, with an account that's in use.
const personFor = (t: Task): string | null => (t.for && liveAccount(t.for) && onTask(t, t.for) ? t.for : null);

/* ---------- on the day ---------- */

// Whether a day has come: 9:00 on it, where this runs. (Someone whose clock is behind this one's picks tomorrow, and that's
// today here.) One before today's was missed with nobody up to say so: that's said right away.
export function dayCame(day: string, now = new Date()): boolean {
  const today = dayOf(now);
  return day < today || (day === today && now.getHours() >= DAYS_AT);
}
// A task that's told about, with the day it had as that began: it can have another by the time it's heard.
interface Told {
  t: Task;
  day: string;
}
const telling = new Set<string>();
// A machine that's off: its lead hears once that's back. One in a cloud sandbox comes back only when it's woken.
const waked = new Map<string, number>();
function wakeFor(D: Device): void {
  if (Date.now() - (waked.get(D.id) || 0) < WAKES_MS) return;
  waked.set(D.id, Date.now());
  cloud?.held(D);
}
export function sweepDays(now = new Date()): void {
  if (!primaryHere()) return;
  const today = dayOf(now);
  const news = new Map<string, { p: PostRef; due: Told[]; late: Told[] }>();
  const forLead = (p: PostRef, what: "due" | "late", t: Task) => {
    if (!relay.online(p.D)) return wakeFor(p.D);
    if (telling.has(p.id)) return;
    const had = news.get(p.id) || { p, due: [], late: [] };
    had[what].push({ t, day: t.day! });
    news.set(p.id, had);
  };
  for (const t of Object.values(state.tasks)) {
    if (!opened(t) || !t.day || !dayCame(t.day, now)) continue;
    const who = personFor(t);
    const lead = leadFor(t);
    if (t.told && !leftBy(t)) {
      // Theirs since a day before today's, and still open.
      if (who && lead && t.day < today && dayOf(Date.parse(t.told.at)) < today && !t.told.late && now.getHours() >= DAYS_AT) forLead(lead, "late", t);
    } else if (who) commit({ t: "task.told", tid: t.id, day: t.day, bell: who });
    else if (underWay(t)) commit({ t: "task.told", tid: t.id, day: t.day });
    else if (lead) forLead(lead, "due", t);
    else commit({ t: "task.told", tid: t.id, day: t.day, bell: t.owner });
  }
  for (const { p, due, late } of news.values()) {
    telling.add(p.id);
    void tellLead(p, dayNews(due.map((x) => x.t), late.map((x) => x.t), today), 30e3)
      .then((heard) => {
        if (!heard) return;
        const still = ({ t, day }: Told) => !!state.tasks[t.id] && opened(state.tasks[t.id]) && state.tasks[t.id].day === day;
        for (const x of due) if (still(x)) commit({ t: "task.told", tid: x.t.id, day: x.day, lead: goalsOwn(p).id });
        for (const x of late) if (still(x) && state.tasks[x.t.id].told) commit({ t: "task.told", tid: x.t.id, day: x.day, late: true });
      })
      .finally(() => telling.delete(p.id));
  }
  tellNext();
}
const quoted = (t: Task): string => `"${t.text.length > 120 ? `${t.text.slice(0, 119)}…` : t.text}" (${t.id})`;
const listed = (all: Task[], says: (t: Task) => string): string[] => [...all.slice(0, SAID).map((t) => `- ${says(t)}`), ...(all.length > SAID ? [`- ${all.length - SAID} more: ab_tasks lists them`] : [])];
function dayNews(due: Task[], late: Task[], today: string): string {
  const since = (t: Task) => (t.day! < today ? `, since ${dayWords(t.day!, today)}` : "");
  const start = (id: string) => `ab_threads({ do: "start", task: "${id}" })`;
  const out: string[] = [];
  if (due.length)
    out.push(
      `${due.length === 1 ? "A task on Tasks is" : `${plural(due.length, "task")} on Tasks are`} for today, ${dayWords(today, today)}:`,
      ...listed(due, (t) => `${quoted(t)}, for ${forWhom(t) || "nobody yet"}${since(t)}`),
      `Nothing started by itself: start ${due.length === 1 ? "it" : "each"} with ${start(due[0].id)}, or book another day (ab_tasks, book).`,
    );
  if (late.length) out.push(`Not done yet, though its day has passed:`, ...listed(late, (t) => `${quoted(t)}, for ${forWhom(t)}, ${dayWords(t.day!, today)}`));
  return out.join("\n");
}

/* ---------- what a lead sleeps until ---------- */

// By lead: a person who has something it booked for them now, or the nearest day one of its tasks is for, today until it's
// told of that. Not a day a person has something it didn't book, which it isn't told of, nor what it was told of already.
function nexts(): Map<string, BookedNext> {
  const today = dayOf();
  const out = new Map<string, BookedNext>();
  for (const t of Object.values(state.tasks)) {
    if (!opened(t) || !(t.day || t.for)) continue;
    const p = leadFor(t);
    if (!p) continue;
    const who = personFor(t);
    if (who && t.lead !== goalsOwn(p).id) continue;
    const text = t.text.slice(0, 200);
    const next: BookedNext | null = t.day && (t.day > today || (t.day === today && !t.told)) ? { day: t.day, text } : who && !t.told?.late ? { for: accounts.byId(who)!.username, text } : null;
    const had = out.get(p.id);
    if (next && (!had || (!had.for && (!!next.for || next.day! < had.day!)))) out.set(p.id, next);
  }
  return out;
}
const until = (a: BookedNext | null | undefined, b: BookedNext | null | undefined): boolean => (a?.day || "") === (b?.day || "") && (a?.for || "") === (b?.for || "");
const same = (a: BookedNext | null | undefined, b: BookedNext | null | undefined): boolean => until(a, b) && (a?.text || "") === (b?.text || "");
const sent = new Map<string, { next: BookedNext | null; at: number }>();
// Only what isn't what its machine has (which says so: session.booked), and only while that's on: nothing for this is to
// pile up for one that's off, or to wake one that sleeps. (A secret in a task's words comes back from it as [redacted]: those
// words aren't sent again.)
function tellNext(): void {
  const all = nexts();
  for (const p of allPosts()) {
    const next = all.get(p.id) || null;
    if (same(p.s.booked, next) || !hasGoal(p) || signedOnly(p.D) || !relay.online(p.D)) continue;
    const last = sent.get(p.id);
    if (last && same(last.next, next) && (until(p.s.booked, next) || Date.now() - last.at < 5 * 60e3)) continue;
    sent.set(p.id, { next, at: Date.now() });
    relay.command(p.D, "post.booked", { post: p.local, next }, { by: ownerOf(p.D)?.username || null, wait: 15e3 }).catch((e) => log(`days: ${p.D.name} wasn't told: ${(e as Error).message}`));
  }
}
let soon: ReturnType<typeof setTimeout> | null = null;
function tellNextSoon(): void {
  if (soon || !primaryHere()) return;
  soon = setTimeout(() => {
    soon = null;
    tellNext();
  }, 300);
  soon.unref?.();
}
store.onChange((op) => {
  if (op.t.startsWith("task.") || op.t.startsWith("group.")) tellNextSoon();
});
// A machine's op: a goal set, held or over, or a thread put away, which leaves what it booked to another.
export function daysHear(_D: Device, op: { t?: string } | null | undefined): void {
  if (op?.t === "session.goal" || op?.t === "session.flag") tellNextSoon();
}

/* ---------- on Needs you ---------- */

bellSources.push((u, _since, cleared) =>
  Object.values(state.tasks).flatMap((t) => {
    if (!opened(t) || t.told?.bell !== u.id || !(Date.parse(t.told.at) > cleared) || (!t.for && underWay(t))) return [];
    // Theirs to do: with no agent on it, by its owner.
    const mine = !t.agent;
    const by = t.lead ? postRef(t.lead) : null;
    const lead = by && ownerOf(by.D)?.id === u.id ? threadNameOf(by) : null;
    const who = lead || (t.owner !== u.id && accounts.byId(t.owner) ? `@${accounts.byId(t.owner)!.username}` : "");
    const agent = t.agent && (agentRef(t.agent) ? `. ${forWhom(t)} hasn't started.` : ". The agent picked is gone.");
    const text = !t.day ? `${who || "Someone"} gave you a task` : `${dueWords(t.day)}${agent || (who ? `, from ${who}` : "")}`;
    return [{ kind: "day", id: t.id, title: t.text, emoji: null, by: null, at: t.told.at, text, mine, needs: true }];
  }),
);

/* ---------- the clock ---------- */

let timer: ReturnType<typeof setInterval> | null = null;
export function startDays(): void {
  timer ||= setInterval(() => {
    try {
      sweepDays();
    } catch (e) {
      log(`days: ${(e as Error).message}`);
    }
  }, SWEEP_MS);
  timer.unref?.();
}
