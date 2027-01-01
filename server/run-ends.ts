// How the turn an agent's run started went, from the thread that turn was in. Apart from server/api/run-ends.ts, which
// finds the thread and saves the answer, so a test can ask without a server.
import { elsewhere, held, type Fallback } from "../plugin/shared/fallbacks.ts";
import { PASSING_ERRORS } from "../plugin/shared/store.ts";
import type { Iso, Session } from "../plugin/shared/types.ts";

type Turned = Pick<Session, "id" | "busy" | "turn_over" | "failed">;
// "done": a turn since the run began ended well. "later": something is about to go on with the thread. Null: nothing
// to say yet, or nothing about this run.
export type Ending = { error: string } | "done" | "later" | null;

// How long a fallback that was picked can take to be there.
const PICKED_MS = 3600e3;

// `at`: when the run began. `host`: the thread the run is in. `stands`: the threads that took that one over, newest
// first. `retries`: whether the machine is about to try the host's turn again by itself.
export function endingOf(at: Iso, host: Turned & { fallback?: Fallback }, stands: Turned[], { retries = false, now = Date.now() } = {}): Ending {
  const all = [host, ...stands];
  if (all.some((x) => x.turn_over >= at)) return "done";
  const f = host.fallback;
  // Who has the thread: nobody, while another is being picked.
  const on = elsewhere(f) ? stands.find((x) => x.id === f.post) : held(f) ? null : host;
  if (on?.busy) return null;
  const stopped = all.filter((x) => x.failed && x.failed.at >= at).sort((a, b) => a.failed!.at.localeCompare(b.failed!.at)).at(-1);
  if (!stopped) return null;
  const error = { error: stopped.failed!.text || stopped.failed!.error };
  if (stopped === host && retries && PASSING_ERRORS.has(host.failed!.error)) return "later";
  // Another agent is being picked, or hasn't started. One that started and stopped too, with nobody after, is how the
  // run ended.
  if (on !== stopped && held(f)) return now - Date.parse(stopped.failed!.at) < PICKED_MS ? "later" : error;
  return error;
}
