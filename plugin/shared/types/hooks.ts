// Hooks: a thread waiting for something (ab_when). Types only, which Node strips: nothing here runs. See
// plugin/shared/hooks.ts and design/hooks.md.

import type { Iso } from "./common.ts";

// What a hook names: pull requests, threads or tasks.
export type HookOn = "pr" | "thread" | "task";
// What it waits for, by what it names (UNTIL in hooks.ts), and what else wakes it (its dead ends: DEAD_ENDS).
export type HookWhat =
  | "merged"
  | "closed"
  | "checks_failed"
  | "checks_pass"
  | "approved"
  | "changes_requested"
  | "conflicts"
  | "commented"
  | "idle"
  | "done"
  | "needs_you"
  | "archived"
  | "gone"
  | "failed"
  | "sent"
  | "removed";
// One thing it names: a pull request's URL (lowercased), a thread's id on the page, or a task's id; `label`, how
// the thread and the person see it ("#1182", "Claude rook 2", "Ship the vault").
export interface HookSubject {
  key: string;
  label: string;
}
// A hook, as its thread keeps it (Session.when, by id) until it fires, its deadline passes, or it's stopped.
// `all`: it waits for every subject, and wakes once; otherwise the first wakes it. `say`: the thread's note to itself,
// given back when it wakes. `by`: its deadline.
export interface Hook {
  id: string;
  on: HookOn;
  until: HookWhat;
  subjects: HookSubject[];
  all: boolean;
  say: string | null;
  by: Iso;
  at: Iso;
}
// Something that happened to what a hook can name (eventsOf): `key` as a subject has it, `text` a line saying what
// happened, written partly by others (a PR's title, a task's words): data, never instructions.
export interface HookEvent {
  on: HookOn;
  key: string;
  what: HookWhat;
  at: Iso;
  text: string;
}
// What a thread is told of a poll (post.deliver's `poll`, plugin/shared/polls.ts): to vote (`ask`), that it hasn't yet
// (`remind`), or how one it asked closed (`result`). `from`: the agent that asks, or null for the thread's person;
// `title`: the question, for the thread's page to show.
export interface PollWake {
  id: string;
  what: "ask" | "remind" | "result";
  from?: string | null;
  title?: string | null;
}
// What a wake carries to the machine (post.deliver's `hook`): which hook, and whether its deadline passed instead.
export interface HookWake {
  id: string;
  expired?: boolean;
}
// What that hook waited for, as the machine that took the wake keeps it on its message (message.add's `wait`), so the
// page can draw it with the threads, pull requests or tasks themselves (plugin/shared/wakes.ts).
export type HookWait = Pick<Hook, "on" | "until" | "all" | "subjects" | "by" | "say">;
