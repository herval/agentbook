// A Hermes thread's goal (/goal), as agentbook runs it over ACP. Hermes starts the rounds by itself: the first in the
// prompt that sets the goal, the others as turns of its own, once a judge of its own has read the round before. How it
// stands is a row in its database, "goal:<session>", which moves on with a session it compresses.
//
// Held is `/goal wait <pid>`: the round it's on ends without the judge, and no other follows while that process lives.
// It's agentbook-cli's, so a goal whose agentbook-cli is gone isn't held for good. `/goal unwait` lets it go, and starts
// nothing by itself. Both go in while a round runs. Hermes gives such a wait half an hour, which it looks at only as a
// turn ends, so it's said again before each message a held thread takes.
//
// A round that starts with `/goal <words>` or `/goal resume` does so seconds later. What's said to the thread meanwhile
// would run ahead of it, as a turn of its own that the goal's first round then repeats, so it waits for that (`begun`).
//
// What's steered into a round pauses the goal: Hermes takes that for its person stepping in. It's told as on all the
// same, and resumed once that turn is over (`again`), or once it has nothing to wait for. `/goal resume` starts a round,
// so one is spent on it, a short one when the goal was met by then.

import type { GoalDriver, GoalSeen } from "../../goals.ts";

export const GOAL_COMMAND = { name: "goal", hint: "[<goal>|clear|pause|resume]", description: "Keep going until the goal is met", takes: "opt" as const, from: "built-in" as const };
// What `/goal …` answers itself, which says nothing the thread's bar doesn't.
export const GOAL_SAYS = /^(⊙ Goal set|⏳ Goal parked|▶ (Wait barrier cleared|Goal resumed)|⏸ Goal paused|✓ Goal cleared)/;
// A round Hermes started: its prompt is Hermes's words, not its person's.
export const GOAL_ON = /^\[(Continuing toward your standing goal|Checking the blocker on your paused goal)/;
// How long after a round the next one has to start: the judge takes most of that.
const JUDGE_MS = Number(process.env.AGENTBOOK_HERMES_JUDGE_MS || 30e3);
// How long the first round of one that was just sent may take to start.
const BEGIN_MS = 60e3;
// How long a wait that was said is left as it is: well under the half hour Hermes gives it.
const WAITS_MS = 10 * 60e3;
// How soon after something was steered in Hermes says that this paused the goal.
const STEERED_MS = 15e3;
const STEERED = /^Interrupted by user/;

// The row, as Hermes keeps it (hermes_cli/goals/manager.py, GoalState).
interface GoalRow {
  goal?: string;
  status?: string;
  turns_used?: number;
  created_at?: number;
  last_turn_at?: number;
  last_verdict?: string | null;
  last_reason?: string | null;
  paused_reason?: string | null;
  waiting_on_pid?: number | null;
  waiting_on_session?: string | null;
  waiting_until?: number;
}
interface GoalHost {
  // Its row in the database now, for its newest session.
  row: (id: string) => string | null;
  // Whether its session is open over ACP here; and whether its rounds run in the Hermes that's spoken to over ACP, so it
  // can be opened there: agentbook-cli started again since, say. Not one from Hermes's terminal.
  open: (id: string) => boolean;
  here: (id: string) => boolean;
  // A `/goal …` said to it beside whatever it's on, and one that starts a round. Both open it first.
  say: (id: string, text: string) => Promise<unknown>;
  run: (id: string, text: string) => Promise<unknown>;
  busy: (id: string) => boolean;
  // Whether a prompt from here still runs there, and how many rows of its conversation there are by now.
  prompted: (id: string) => boolean;
  rows: (id: string) => number;
  // Why its rounds are held just now, or null (cli/goals.ts); `now`: as a message goes to it.
  held: (id: string, now?: boolean) => string | null;
  seen: (id: string, goal: GoalSeen) => void;
}
const at = (secs: number | undefined): string => new Date((Number(secs) || 0) * 1000).toISOString();
const parked = (g: GoalRow): boolean => !!g.waiting_on_pid || !!g.waiting_on_session || (Number(g.waiting_until) || 0) * 1000 > Date.now();
// One a person paused there, or stopped; one out of its turns; or one its judge says can't go on.
const stateOf = (g: GoalRow): GoalSeen["state"] =>
  g.status === "done" ? "done"
  : g.status === "cleared" ? "cleared"
  : g.status !== "paused" ? "on"
  : /^turn budget exhausted/.test(g.paused_reason || "") ? "over"
  : /^(user-paused|Interrupted by user)/.test(g.paused_reason || "") || !g.paused_reason ? "paused"
  : "blocked";

export function hermesGoals(h: GoalHost) {
  const last = new Map<string, string>();
  const checks = new Map<string, NonNullable<GoalSeen["checks"]>>();
  // Since when a thread was between two rounds.
  const quiet = new Map<string, number>();
  // Goals Hermes has paused that go on once the turn each is in is over, and since when that's on its way (0: not yet).
  const again = new Map<string, number>();
  // When something was last steered into a round.
  const steered = new Map<string, number>();
  // Threads a round was just asked of, by how many rows each had.
  const fresh = new Map<string, number>();
  // When each was last told to wait.
  const waiting = new Map<string, number>();
  const read = (id: string): GoalRow | null => {
    try {
      return JSON.parse(h.row(id) || "null");
    } catch {
      return null;
    }
  };
  // Looked at with each read of the database: what changed is told.
  function look(id: string, raw: string): void {
    if (last.get(id) === raw) return;
    last.set(id, raw);
    const g = read(id);
    if (!g?.goal) return;
    if (g.status !== "paused") again.delete(id);
    else if (STEERED.test(g.paused_reason || "") && Date.now() - (steered.get(id) || 0) < STEERED_MS && !again.has(id)) again.set(id, 0);
    const all = checks.get(id) || [];
    // Its judge's last word, and when. A round that was held, or waited for its own agents, got none.
    const when = at(g.last_turn_at);
    if (g.last_turn_at && g.last_verdict && g.last_verdict !== "wait" && all.at(-1)?.at !== when) checks.set(id, [...all, { at: when, met: g.last_verdict === "done", why: g.last_reason || null }].slice(-20));
    h.seen(id, { text: g.goal, set: at(g.created_at), state: again.has(id) ? "on" : stateOf(g), checks: checks.get(id) || [], rounds: Number(g.turns_used) || undefined, why: (g.paused_reason || "").replace(/^(judged unachievable|waiting on you): /, "") || undefined });
  }
  // Whether a thread that isn't in a turn is only between two rounds of its goal.
  function between(id: string): boolean {
    const g = h.busy(id) ? read(id) : null;
    if (g?.status === "paused" && again.has(id)) {
      const since = again.get(id);
      // With something to wait for, it goes on once that's over (go).
      if (!since && h.held(id)) return false;
      if (since) return Date.now() - since < JUDGE_MS;
      again.set(id, Date.now());
      void h.run(id, "/goal resume").catch(() => again.delete(id));
      return true;
    }
    if (g?.status !== "active" || parked(g)) return !!quiet.delete(id) && false;
    const since = quiet.get(id) ?? Date.now();
    quiet.set(id, since);
    return Date.now() - since < JUDGE_MS;
  }

  const driver: GoalDriver = {
    // (Asked again as each turn starts: one that waits already isn't told again.)
    hold: async (s, why) => {
      const g = h.open(s.id) || (h.here(s.id) && h.busy(s.id)) ? read(s.id) : null;
      if (g?.status === "active" && !(parked(g) && Date.now() - (waiting.get(s.id) || 0) < WAITS_MS)) await tellToWait(s.id, why);
    },
    go: async (s) => {
      const g = read(s.id);
      if (!h.here(s.id) || !g) return false;
      if (g.status === "paused") {
        // In the middle of a turn, that would only have one more follow what the turn itself brings.
        if (h.busy(s.id)) again.set(s.id, 0);
        else await h.run(s.id, "/goal resume");
        return true;
      }
      if (g.status !== "active") return false;
      if (parked(g)) await h.say(s.id, "/goal unwait");
      return h.busy(s.id);
    },
    has: (s) => {
      const g = read(s.id);
      return g?.goal && g.status !== "cleared" && g.status !== "done" ? { text: g.goal, set: at(g.created_at) } : null;
    },
  };
  const tellToWait = (id: string, why: string) => {
    waiting.set(id, Date.now());
    return h.say(id, `/goal wait ${process.pid} ${why.replace(/\s+/g, " ").slice(0, 200)}`);
  };
  return {
    driver, look, between,
    // It's in a turn, or one failed: the wait for its next round starts over, or is over.
    working: (id: string) => void quiet.delete(id),
    failed: (id: string) => void quiet.set(id, 0),
    // Whether its rounds go on by themselves: what's written to it then steers the one it's on.
    on: (id: string) => h.here(id) && (read(id)?.status === "active" || again.has(id)),
    steers: (id: string) => void steered.set(id, Date.now()),
    // A `/goal …` that starts a round was sent, and once that round runs, or won't.
    sent: (id: string) => void fresh.set(id, h.rows(id)),
    async begun(id: string) {
      for (const end = Date.now() + BEGIN_MS; fresh.has(id) && h.rows(id) === fresh.get(id) && h.prompted(id) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 200));
      fresh.delete(id);
    },
    // Before a message: one that's held stays held, whatever came of the wait it had. One with nothing else to wait for
    // goes on with it, which has to be said before a short turn is over.
    async beforeMessage(id: string) {
      const g = read(id);
      if (g?.status !== "active") return;
      const why = h.held(id, true);
      if (why) await tellToWait(id, why);
      else if (parked(g)) await h.say(id, "/goal unwait");
    },
  };
}
