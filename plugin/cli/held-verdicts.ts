// A verdict that says its agent needs you (ab_verdict's needs_you) is kept off the turn's shape until there's
// something to answer: a question it left open (ab_ask), a to-do with buttons (ab_todo), or something on the reply
// itself (toAnswer: lines to tick, steps, cards…). Agents send these in any order, so one that comes first waits
// here, and goes on as soon as the rest is there. One nothing followed never shows: a yellow Needs you with no way to
// answer only said that you were needed, not for what (Hermes, 2026-12-24: the approval was on another thread).
import { unanswered } from "../shared/goals.ts";
import type { Op, OpOf } from "../shared/ops.ts";
import { toAnswer } from "../shared/shapes.ts";
import type { State, TurnShape, Verdict } from "../shared/types.ts";

// What its agent hears instead of "It shows on the reply".
export const HELD_SAYS =
  "Not on your reply yet: needs_you puts the thread on their Needs you list, and there's nothing there for them to answer. Before you reply, send what they answer with: ab_ask for a decision, an OK, words or a file; ab_move for steps with a Done button. Your verdict then shows, with no need to send it again. For what's next, call ab_verdict again with open: lines of yours (whose: me) for them to tick. If another thread is the one asking them, or you can go on without them, call ab_verdict again with done, found or partly.";

export function createHeldVerdicts({ state, commit }: { state: Pick<State, "sessions" | "questions">; commit(op: OpOf<"session.shape">): unknown }) {
  const held = new Map<string, Verdict>();
  const todos = new Set<string>(); // posts whose turn left a to-do with buttons
  const answerable = (post: string, shape: TurnShape | null | undefined) => toAnswer(shape) || todos.has(post) || state.questions.some((q) => q.post === post && unanswered(q));
  const release = (post: string) => {
    const verdict = held.get(post);
    if (!verdict || !answerable(post, state.sessions[post]?.shape)) return;
    held.delete(post);
    commit({ t: "session.shape", post, shape: { verdict } });
  };
  return {
    // What of `shape`, as its agent just sent it, goes on the turn now: all of it, or all but a verdict that waits.
    take(post: string, shape: TurnShape): { shape: TurnShape; held: boolean } {
      const { verdict, ...rest } = shape;
      if (!verdict) return { shape, held: false };
      held.delete(post);
      if (verdict.kind !== "needs_you" || answerable(post, { ...state.sessions[post]?.shape, ...shape })) return { shape, held: false };
      held.set(post, verdict);
      return { shape: rest, held: true };
    },
    // Its turn left a to-do with buttons (kept on the server, so no op here says so).
    todo(post: string) {
      todos.add(post);
      release(post);
    },
    // After each op: what may have given it something to answer; and the reply that ends the turn, or the next turn,
    // which it's too late for (the store's session.shape goes the same way).
    after(op: Op) {
      if (op.t === "session.shape" || op.t === "question.ask") release(op.post);
      else if (op.t === "message.add" && op.from === "agent" && !op.command && !op.file_id) held.delete(op.post);
      else if (op.t === "session.status" && op.turn === "start") {
        held.delete(op.post);
        todos.delete(op.post);
      }
    },
  };
}
