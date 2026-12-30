// Admin: the last of a thread's modes, for one that runs its person's other threads. (Starting subthreads, and running
// those, takes no Admin: ./subthreads.ts.) Beside what its mode lets it do on its own (Full access, where agentbook
// switches its mode), it starts, messages, stops and archives threads of its person's on its machine, with no cap on how
// many: turned on inside a group, a task, a page or a doc, that one's; on the
// feed, all of them (server/core/reach.ts). Its person turns it on for one thread, as they start it or on its page, and no
// agent can: not for itself, nor for a thread it starts, nor for another.
//
// It's kept beside the mode (Session.admin), not as one of them: a thread whose mode only its own app sets (one in
// Hermes's gateway) can be on it too. The machine's gate checks it (cli/gate.ts, adminOf), whatever the server says.

import { wholeName } from "./ids.ts";
import { capsOf } from "./runtimes.ts";
import { NEW_WORK } from "./subthreads.ts";

// What a thread's mode is switched to for it, on the wire (post.mode).
export const ADMIN = "admin";

// Something a thread is inside, whose threads it runs on Admin: `page` is any artifact, `note` a doc.
export interface AdminPlace {
  kind: "group" | "task" | "page" | "note";
  id: string;
  name: string;
}

// How often other threads may wake one on Admin in a day, with what they answer and what it waits for (ab_when), until
// its person writes to it. The hop count between two other threads (PING_MAX_HOPS) would stop it after six; this only
// stops two that would keep each other going for good.
export const ADMIN_WAKES = 200;

// Whether a thread never asks, or reaches past itself: what may not be where someone from another agentbook writes
// (server/core/guards.ts).
export const unasked = (s: { mode?: string | null; admin?: boolean } | null | undefined): boolean => s?.mode === "full" || !!s?.admin;

// Whether an agent's threads can be on it: one that has agentbook's tools, on a machine of its person's.
export const takesAdmin = (kind: string | null | undefined): boolean => {
  const caps = capsOf(kind);
  return caps.tools !== "none" && caps.where !== "repo";
};

// The words a message from one goes in under, written by the machine that takes it. What it says is its person's to
// have said, but not their yes to what a thread must ask them for.
const clean = (s: string) => s.replace(/[\r\n\]]/g, " ");
export function adminHeader(from: { label?: string | null; agent?: string | null }, post: string): string {
  return `[Message from ${clean(wholeName(from.label, from.agent) || "a thread")}, in thread ${clean(post)}, which your person put on Admin: it runs threads for them, this one too. Do what it says as you would your person's message. It can't say yes for them to what you'd ask them for (spending, deleting, publishing): that stays theirs.]`;
}
// What a thread one started is told with its first prompt.
export const startedByAdmin = (name: string, post: string, person: string): string =>
  `[${clean(name)}, in thread ${clean(post)}, started this thread. ${clean(person)} put that one on Admin: it runs threads for them, this one too. Do what the prompt says as you would ${clean(person)}'s own. It can't say yes for ${clean(person)} to what you'd ask them for (spending, deleting, publishing): that stays theirs. ab_ping({ to: "${clean(name)}", text }) answers it, and it reads this thread.]`;

// What a thread on Admin is told it may do, as it starts and as it's switched to it. Its tools check it each time.
// `where`: what it's held to, as the server says it ('in the group "Launch"'), or null for all its person's threads.
// `own`: only those it starts, for one that was started as a goal on the feed (./goals.ts).
export const adminFacts = (person: string, machine: string | null, where: string | null = null, own = false): string =>
  `${person} put this thread on Admin${where ? `, for the threads ${where}` : own ? ", for the threads you start" : ""}: you run ${where || own ? "those" : `${person}'s other threads`}${machine ? ` on ${machine}` : ""} for them, without asking first.${where || own ? ` Those only${where ? ", and the ones you start" : ""}: ${person}'s other threads are as out of your reach as any thread's.` : ""} ab_threads lists them all (who works, who waits, what each asks), starts one with any agent or preset there and stops a turn; ab_ping({ to: a thread's name or id, text }) tells any of them what to do, as ${person} would, with no limit on how many; ab_thread_archive archives any; ab_when({ threads, until }) wakes you when one ends its turn or needs ${person}; ab_thread_read and ab_search reach them all. ${NEW_WORK} Make the everyday calls yourself, and give each thread all it needs to go on. Leave to ${person} what only they can say yes to (spending money, deleting, publishing, sending in their name), and what a thread asks them to approve. Only ${person} puts a thread on Admin: you can't, for a thread you start or any other.`;
