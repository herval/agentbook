// A Codex thread's goal (thread/goal/*). Codex starts its rounds by itself, each as a turn of its own, for as long as
// the goal is active, and its agent says when the goal is met, or can't be. So a turn that ends with an active goal isn't
// the thread's turn over: the next one starts within moments (between), and till then Codex calls the thread idle.
//
// Held means paused. That has to be said before the turn it's on ends, or one more starts first. Active again on an idle
// thread starts a round, and in the middle of a turn has the next one follow. Codex says of any pause only that it's
// paused, so one made here is kept apart (held): told as such, it would read as its person's. Its agent hears of what's
// said to be its person's doing ("User set goal status: paused"), and of nothing "automatic", so a hold is that, unless
// its person paused the goal.
//
// Codex gives no reason for a check of its own: what its agent said last in the round is that.

import { goalOpen } from "../../../shared/goals.ts";
import type { GoalDriver, GoalSeen } from "../../goals.ts";
import type { RuntimeContext } from "../runtime.ts";
import type { CodexGoal } from "./items.ts";

// How long after a round the next one has to start, before the turn is taken as over.
const BETWEEN_MS = Number(process.env.AGENTBOOK_CODEX_BETWEEN_MS || 5000);
// How long after it's set going again Codex may still say that it's held.
const ECHO_MS = 3000;
const STATE: Record<string, GoalSeen["state"]> = { active: "on", paused: "paused", blocked: "blocked", usageLimited: "blocked", budgetLimited: "over", complete: "done" };

interface GoalsHost {
  ctx: () => RuntimeContext;
  call: <T = unknown>(method: string, params?: unknown) => Promise<T>;
  // A thread it follows, loaded in Codex's daemon, and whether one is.
  follow: (id: string) => Promise<unknown>;
  loaded: (id: string) => boolean;
}
interface Known {
  goal: CodexGoal;
  // When it was set, as far as that's known; and since when it stands as it does, when that was heard and isn't from here.
  set: string;
  at: string;
  checks: GoalSeen["checks"];
}
const ended = (g: CodexGoal): boolean => g.status === "complete" || g.status === "blocked";
// Codex keeps its times in whole seconds: the last moment each can be.
const iso = (secs: number | undefined): string | null => (Number(secs) > 0 ? new Date(Number(secs) * 1000 + 999).toISOString() : null);

export type CodexGoals = ReturnType<typeof createCodexGoals>;
export function createCodexGoals(h: GoalsHost) {
  const known = new Map<string, Known>();
  // Threads whose goal is being set from here: what Codex says of the one before meanwhile is out of date.
  const setting = new Map<string, number>();
  // Those held from here, until when: for good (Infinity), or till Codex's last word of it is through. And those of
  // them their person paused.
  const held = new Map<string, number>();
  const theirs = new Set<string>();
  // Threads in a turn.
  const running = new Set<string>();
  const ends = new Map<string, { timer: NodeJS.Timeout; end: () => void }>();
  const recorded = (id: string) => h.ctx().state.sessions[id]?.goal || null;

  function say(id: string, state?: GoalSeen["state"], since?: string): void {
    const k = known.get(id);
    if (!k?.goal.objective || !h.ctx().state.sessions[id]) return;
    const why = k.goal.status === "usageLimited" ? "Out of usage." : undefined;
    const now = k.goal.status === "paused" && held.has(id) ? "on" : STATE[k.goal.status || ""] || "on";
    h.ctx().emit({ e: "goal", thread: id, goal: { text: k.goal.objective, set: k.set, state: state || now, ...(since || k.at ? { at: since || k.at } : {}), checks: k.checks, tokens: Number(k.goal.tokensUsed) || undefined, ms: (Number(k.goal.timeUsedSeconds) || 0) * 1000 || undefined, ...(why ? { why } : {}) } });
  }
  // What Codex says it is (thread/goal/updated, or an answer). `ours`: an answer to what was set from here, words too
  // (`words`). `quiet`: only to know it.
  function heard(id: string, goal: CodexGoal | null | undefined, { ours = false, words = false, quiet = false }: { ours?: boolean; words?: boolean; quiet?: boolean } = {}): void {
    if (!goal?.objective || (setting.has(id) && !ours)) return;
    const until = held.get(id) || 0;
    if (until !== Infinity && until < Date.now()) held.delete(id);
    else if (until !== Infinity && goal.status === "paused" && !ours) return;
    const was = known.get(id);
    const now = new Date().toISOString();
    // Set again, in the same words too: after it was met, or from here.
    const fresh = words || was?.goal.objective !== goal.objective || (was.goal.status === "complete" && goal.status !== "complete");
    known.set(id, {
      goal,
      set: !fresh ? was.set : ours || was ? now : iso(goal.updatedAt) || iso(goal.createdAt) || now,
      at: ours || !was ? (fresh ? "" : was.at) : !fresh && was.goal.status === goal.status ? was.at : now,
      checks: fresh ? [] : was.checks,
    });
    // Its agent ends the goal a moment before it says why: that's told as the round is over.
    if (!quiet && (!running.has(id) || !ended(goal))) say(id);
  }
  function cleared(id: string): void {
    if (setting.has(id)) return;
    say(id, "cleared", new Date().toISOString());
    known.delete(id);
  }
  async function load(id: string, { quiet = false }: { quiet?: boolean } = {}): Promise<CodexGoal | null> {
    const g = (await h.call<{ goal?: CodexGoal }>("thread/goal/get", { threadId: id }))?.goal || null;
    if (g) heard(id, g, { quiet });
    else known.delete(id);
    return g;
  }
  // While it's set from here, what Codex says of it meanwhile is of before that.
  async function meanwhile<T>(id: string, f: () => Promise<T>): Promise<T> {
    setting.set(id, (setting.get(id) || 0) + 1);
    try {
      return await f();
    } finally {
      const more = (setting.get(id) || 1) - 1;
      if (more) setting.set(id, more);
      else setting.delete(id);
    }
  }
  async function put(id: string, what: { objective?: string; status: string }, origin: "user" | "automatic" = "user"): Promise<CodexGoal | null> {
    if (what.status === "paused") held.set(id, Infinity);
    const g = await meanwhile(id, async () => (await h.call<{ goal?: CodexGoal }>("thread/goal/set", { threadId: id, ...what, origin }))?.goal || null);
    if (what.status !== "paused" && held.has(id)) held.set(id, Date.now() + ECHO_MS);
    heard(id, g, { ours: true, words: !!what.objective });
    return g;
  }

  // A turn started: what was to end the one before it doesn't.
  function started(id: string): void {
    const e = ends.get(id);
    if (e) clearTimeout(e.timer);
    ends.delete(id);
    running.add(id);
    if (recorded(id) && !known.has(id)) load(id).catch(() => {});
  }
  // A turn is over: a round of its goal, with what its agent said last. `end` says the thread's turn is, which waits for
  // another round to start while the goal is active.
  function over(id: string, said: string | null, { cut, end }: { cut: boolean; end: () => void }): void {
    running.delete(id);
    const k = known.get(id);
    const g = recorded(id);
    const status = k?.goal.status || "";
    const its = !!k && ended(k.goal);
    // A turn after the goal is over is no round of it, nor is one its person asks for while they hold it, unless that ends
    // the goal; and one of the goal it had before the words that are on their way to it says nothing of this.
    const round = !g || (k?.set >= (g.set || g.at) && (g.state === "on" || (its && goalOpen(g))));
    if (k && !cut && round) {
      const why = String(said || "").trim().split(/\n\s*\n/)[0] || null;
      k.checks = [...k.checks, { at: new Date().toISOString(), met: status === "complete", why }].slice(-20);
      say(id);
    } else if (its) say(id);
    if (cut || status !== "active") return end();
    const timer = setTimeout(() => {
      ends.delete(id);
      end();
    }, BETWEEN_MS);
    ends.set(id, { timer, end });
  }
  // Whether a thread is between two rounds: Codex has no turn of its then, and one is about to start.
  const between = (id: string): boolean => ends.has(id);
  // Its turn is over there after all, as its goal is held by now. False when it wasn't between two.
  function rest(id: string): boolean {
    const e = ends.get(id);
    if (!e) return false;
    clearTimeout(e.timer);
    ends.delete(id);
    e.end();
    return true;
  }

  const driver: GoalDriver = {
    met: "call update_goal with status complete",
    // (Asked again as each turn starts: one that's paused from here already stays that.)
    hold: async (s) => {
      if (!h.loaded(s.id)) return;
      const user = s.goal?.state === "paused" && !theirs.has(s.id);
      if (user) theirs.add(s.id);
      if (!user && held.get(s.id) === Infinity && known.get(s.id)?.goal.status === "paused") return;
      await put(s.id, { status: "paused" }, theirs.has(s.id) ? "user" : "automatic");
    },
    // (Codex tells how the goal stood as the thread is loaded: that's of before this too.)
    go: (s) =>
      meanwhile(s.id, async () => {
        await h.follow(s.id);
        await put(s.id, { status: "active" }, theirs.delete(s.id) ? "user" : "automatic");
        return true;
      }),
    has: (s) =>
      meanwhile(s.id, () => h.follow(s.id)).then(async () => {
        const g = await load(s.id, { quiet: true });
        return g && g.status !== "complete" ? { text: g.objective, set: known.get(s.id)?.set || "" } : null;
      }),
  };
  return {
    heard, cleared, started, over, between, rest, driver,
    set: (id: string, text: string) => put(id, { objective: text, status: "active" }),
    async clear(id: string) {
      await h.call("thread/goal/clear", { threadId: id, origin: "user" });
      known.delete(id);
    },
  };
}
