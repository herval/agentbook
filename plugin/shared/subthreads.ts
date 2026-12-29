// Subthreads an agent starts (ab_threads): threads of their own, under the one that started them. Any thread can start
// them, stop the ones it started and message those; the others of its person's are for one on Admin (./admin.ts).
//
// A machine counts them apart from its person's own starts (cli/gate.ts), so agents that start too many don't keep their
// person from starting one. Nor does one do more without asking than the thread that started it (modeUnder).

import { wholeName } from "./ids.ts";
import { capsOf, MODE_NAMES } from "./runtimes.ts";
import type { Mode } from "./runtimes.ts";
import type { Session, State } from "./types.ts";

// Whether an agent started a thread from another (`started_from`), rather than its person: not one its person said it
// went on from (`from_by`), nor a side thread they started from it.
export const agentStarted = (s: Pick<Session, "started_from" | "from_by" | "side_at">): boolean => !!s.started_from && s.from_by !== "you" && !s.side_at;

// Whether thread `local` is thread `by`, or one it started, on their machine: one an agent started from it (ab_threads,
// or Claude Desktop's start_session), or from one of those.
export function startedBy(st: Pick<State, "sessions">, local: string, by: string): boolean {
  const seen = new Set<string>();
  for (let s: Session | null = st.sessions[local]; s && !seen.has(s.id); s = s.started_from ? st.sessions[s.started_from] : null) {
    if (s.id === by) return true;
    seen.add(s.id);
    if (!agentStarted(s)) return false;
  }
  return false;
}

/* ---------- how much one may do without asking ---------- */

// The modes, from the one that does least on its own.
const LEAST_FIRST: readonly Mode[] = ["plan", "ask", "auto", "full"];
const rank = (m: Mode): number => LEAST_FIRST.indexOf(m);
// The most a thread's subthreads do without asking: what it does itself, by the mode it's in and the one picked for its
// next turn. Auto for one agentbook doesn't know the mode of (its app's own, as in Hermes's gateway).
export function mostUnder(s: Pick<Session, "mode" | "mode_pick">): Mode {
  const known = [s.mode, s.mode_pick].filter((m): m is Mode => !!m && rank(m) >= 0);
  return known.length ? known.reduce((a, b) => (rank(a) <= rank(b) ? a : b)) : "auto";
}
// The mode an agent of `kind` starts in for one that wants `want` (null: its agent's own default) and may have `most`:
// undefined for the agent's own, null when every mode it has does more than that.
export function modeUnder(kind: string | null | undefined, want: Mode | null, most: Mode): Mode | undefined | null {
  const offered = capsOf(kind).modes;
  // One with no modes to pick, and a default its person set up, where this thread does as much as most start with.
  if (!offered.length || (!want && rank(most) >= rank("auto"))) return undefined;
  const upTo = want && rank(want) < rank(most) ? want : most;
  return [...offered].filter((m) => rank(m) <= rank(upTo)).sort((a, b) => rank(b) - rank(a))[0] || null;
}
// The mode of one that takes thread `s` over (cli/fallbacks.ts), which does no more without asking than that thread's own
// agent could. Undefined for one with no modes of its own, which does what it does; `error` when that's more than this.
export function modeOver(s: Pick<Session, "mode" | "mode_pick">, to: { name: string; kind: string }): { mode?: Mode; error?: string } {
  const most = mostUnder(s);
  const mode = modeUnder(to.kind, most, most);
  const none = mode === null || (!capsOf(to.kind).modes.length && rank(most) < rank("auto"));
  return none ? { error: `This thread is in ${MODE_NAMES[most]}, which ${to.name} doesn't have.` } : { mode };
}

/* ---------- in words, for agents ---------- */

const clean = (s: string) => s.replace(/[\r\n\]]/g, " ");
const NOT_THEIR_YES = "It can't say yes for them to what you'd ask them for (spending, deleting, publishing): that stays theirs.";
// What a thread one started is told with its first prompt.
export const startedByThread = (name: string, post: string, person: string): string =>
  `[${clean(name)}, in thread ${clean(post)}, started this thread for work ${clean(person)} gave it: the prompt is that agent's. Do the work it asks for. ${NOT_THEIR_YES.replace("them to", `${clean(person)} to`)} It reads what you say here and sees when your turn ends, so end your turn with the result; ab_ping({ to: "${clean(name)}", text }) is for what it needs to know or answer before that.]`;
// The line a message from the thread that started one goes in under, written by the machine that takes it.
export const starterHeader = (from: { label?: string | null; agent?: string | null }, post: string, hop: number, maxHops: number): string =>
  `[Message from ${clean(wholeName(from.label, from.agent) || "a thread")}, in thread ${clean(post)}, which started this thread (hop ${hop}/${maxHops}). It goes on from the work it started you for: do what it says as part of that. ${NOT_THEIR_YES.replace("them to", "your person to")}]`;

// When to start one, and when to message a thread that's there: said alike wherever an agent hears of it.
export const NEW_WORK = "New work gets a new thread. Message a thread that's there only for more of what it's already on, or when your person says to: one given a second, unrelated job mixes the two up.";
