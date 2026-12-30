// A Claude Code session's goal (/goal). Its rounds go on inside one turn: each time Claude stops, Claude Code has a
// small model read the conversation and say whether the goal is met, and when it isn't, Claude goes on with that reason.
// Nothing runs as the next round starts, and the check comes seconds after the Stop hook. So the Stop hook's word that
// the turn is over isn't taken as that while there's a goal: the thread is at work until its transcript says how the
// check went (saveGoal).
//
// Holding the rounds is the Stop hook's to do, asked as each one ends (roundOver): its answer ends the turn whatever the
// check says, and the goal stays, so whatever is said next goes on with it.
//
// A side thread is a copy of a session, its goal included. That goal is still the other thread's, which goes on with it,
// so the side thread's rounds are held for good (lent), and nothing here says it has one.

import type { OpOf } from "../../../shared/ops.ts";
import type { Session } from "../../../shared/types.ts";
import { didSteps } from "../../goals.ts";
import type { ClaudeHost } from "./host.ts";

// How long the check of a round may take before its turn is taken as over: 3 to 5 seconds, on a busy machine more.
const CHECK_MS = Number(process.env.AGENTBOOK_GOAL_CHECK_MS || 30e3);

export type GoalRounds = ReturnType<typeof createGoalRounds>;
export function createGoalRounds(h: ClaudeHost) {
  const { state, commit, transcripts, claude, log } = h;
  // The rounds that ended and whose check hasn't come: when, whether another is to follow, and the turn's end if not.
  const checking = new Map<string, { at: string; held: boolean; end: () => void }>();

  // Its Stop hook, as a turn or a round of one ends. Null when it has no goal that goes on: its turn is over. `end`:
  // what says so on the thread, once it is.
  function roundOver(s: Session, end: () => void): { hold: string | null } | null {
    const g = transcripts.goal(s);
    if (g?.state !== "on") return null;
    const from = [g.checks.at(-1)?.at || "", s.turn_started || "", g.set].sort().at(-1);
    const hold = h.goals().holding(s.id, { did: didSteps(transcripts.digest(s)?.steps, from), since: from });
    const at = new Date().toISOString();
    checking.set(s.id, { at, held: !!hold, end });
    setTimeout(() => void late(s.id, at), CHECK_MS).unref?.();
    return { hold };
  }
  // Why a side thread's turn ends where it would go on with the goal of the thread it was made from, or null.
  function lent(s: Session): string | null {
    if (!s.side_at || !transcripts.lent(s)) return null;
    return `the goal is ${state.sessions[s.started_from || ""]?.label || "another thread"}'s to go on with, not this thread's`;
  }
  function over(post: string): void {
    const c = checking.get(post);
    checking.delete(post);
    if (state.sessions[post]?.busy) c?.end();
  }
  // No word of how the check went. One Claude Code has at work is at work; any other's turn is over.
  async function late(post: string, at: string): Promise<void> {
    if (checking.get(post)?.at !== at) return;
    await claude.refresh().catch(() => {});
    if (checking.get(post)?.at !== at) return;
    if (claude.info(state.sessions[post]?.session_id)?.status === "busy") return void checking.delete(post);
    log(`${state.sessions[post]?.label}: no check of its goal in ${Math.round(CHECK_MS / 1e3)} s, so its turn is over`);
    over(post);
  }

  // What its transcript says of its goal now: the record's, and whether its turn goes on.
  function saveGoal(s: Session): void {
    const g = s && transcripts.goal(s);
    if (!g) return;
    // (One it was made with a copy of is the other thread's.)
    h.goals().seen(s.id, { text: g.text, set: g.set, state: g.state, ...(g.at ? { at: g.at } : {}), checks: g.checks, rounds: g.rounds });
    const last = g.checks.at(-1);
    const c = checking.get(s.id);
    if (c) {
      if ((g.over || "") > c.at) return over(s.id);
      if (!last || last.at <= c.at) return;
      if (last.met || g.state !== "on") return over(s.id);
      // Not met, and nothing holds it: the next round is on. One that's held is over a moment from now (`over`).
      if (!c.held) checking.delete(s.id);
      return;
    }
    // A round nobody was told of the start of: agentbook-cli was away as the one before it ended, or took it as over.
    const went = g.state === "on" && last && !last.met && last.at > (s.turn_ended || "") && last.at > (g.over || "") && Date.now() - Date.parse(last.at) < 120e3;
    if (went && !s.busy && s.state !== "done" && !s.asleep) commit({ t: "session.status", post: s.id, state: "working", text: "Going on with the goal", turn: "start" });
  }

  return { roundOver, lent, saveGoal, checking: (post: string) => checking.has(post) };
}
