// An agent's fallbacks: the agents and models that take over its threads, in order, when it can't go on: it's out of
// usage, signed out, its API stays down, or it's stuck. The list is the agent's, on its machine (agent.fallbacks), and
// with `auto` its machine switches by itself (cli/fallbacks.ts), except when it's signed out: signing in again is what
// that needs. Then, and without `auto`, its thread's Continue button does.
//
// A thread keeps who took it over (`fallback`, session.fallback) until its person switches it back:
// - the same agent on another model: the thread goes on in its own session, with all of its context;
// - any other: a thread of its own (`lid`, the start of it; `post`, once it's there) in the same folder, which the
//   server shows in this one as a guest's (server/api/guests.ts).
// `out`: none of them could take it, so it needs its person, until `resets` at the soonest.

import type { Iso, State } from "./types.ts";

export interface FallbackPick {
  agent: string;
  model?: string;
  effort?: string;
}
export interface Fallbacks {
  list: FallbackPick[];
  auto: boolean;
}
export type FallbackWhy = "usage" | "login" | "account" | "down" | "stuck";
// A fallback that couldn't start. `error`: why, when no start of it is there to say so.
export interface Refusal {
  agent: string;
  error?: string;
}
export interface Fallback {
  why: FallbackWhy;
  at: Iso;
  agent?: string;
  model?: string;
  effort?: string;
  lid?: string;
  post?: string;
  // The limit that was hit ("5-hour", "Week"), and when it resets, when its machine could read them.
  limit?: string;
  resets?: Iso;
  // What it ran on, to switch back to: the same agent's.
  was?: { model?: string; effort?: string };
  // The fallbacks tried since its person last wrote, so none is tried twice.
  tried?: FallbackPick[];
  // Those of them that couldn't start.
  refused?: Refusal[];
  out?: boolean;
}

export const MAX_FALLBACKS = 3;
export const samePick = (a: FallbackPick, b: FallbackPick): boolean => a.agent === b.agent && (a.model || "") === (b.model || "");
// Whether another agent, or another model, has the thread now.
export const tookOver = (f: Fallback | null | undefined): f is Fallback & { agent: string } => !!f?.agent && !f.out;
// Whether that's in a thread of its own, which has what its person writes.
export const elsewhere = (f: Fallback | null | undefined): f is Fallback & { agent: string; lid: string } => tookOver(f) && !!f.lid;

// Whether its own agent has nothing to do on it: another is being picked (no `agent` yet), or has it.
export const held = (f: Fallback | null | undefined): boolean => !!f && !f.out && (!f.agent || !!f.lid);

// Whether thread `id` took another over that has gone on without it since: with a later fallback, or its own agent again.
export function relieved(state: Pick<State, "sessions" | "launches">, id: string): boolean {
  const l = Object.values(state.launches).find((x) => x.over && !x.resume && x.post === id);
  const host = l && state.sessions[l.over!];
  return !!host && !(elsewhere(host.fallback) && host.fallback.lid === l.id);
}

// Why an agent can't go on, from the error that ended its turn (Session.failed); null for one that's about the request
// itself, which another agent would only repeat.
const WHY: Record<string, FallbackWhy> = {
  rate_limit: "usage",
  billing_error: "usage",
  authentication_failed: "login",
  oauth_org_not_allowed: "account",
  account_on_hold: "account",
  verification_required: "account",
  server_error: "down",
  overloaded: "down",
};
export const whyStopped = (error: string | null | undefined): FallbackWhy | null => (error && Object.hasOwn(WHY, error) ? WHY[error] : null);
// Which of a thread's fallbacks couldn't start, by their names; "" when that's none of them.
export function refusedWords(f: Fallback | null | undefined, name: (agent: string) => string): string {
  const all = f?.refused || [];
  const plain = all.filter((x) => !x.error).map((x) => name(x.agent));
  const why = all.filter((x) => x.error).map((x) => `Couldn't start ${name(x.agent)}: ${x.error!.replace(/\.$/, "")}.`);
  return [...(plain.length ? [`Couldn't start ${plain.join(" or ")}.`] : []), ...why].join(" ");
}

/* ---------- usage limits ---------- */

interface Window {
  label: string;
  used: number;
  resets?: Iso | null;
}
export interface Limit {
  windows?: Window[];
  blocked?: boolean;
}
// The model a limit is for ("Opus, week" -> "Opus"); null for one that covers them all.
const modelOf = (w: Window): string | null => (w.label.includes(",") ? w.label.slice(0, w.label.lastIndexOf(",")).trim() : null);
const covers = (w: Window, model: string | null | undefined): boolean => {
  const of = modelOf(w);
  if (!of) return true;
  // Its own default model: any of them.
  const plain = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");
  return !!model && plain(model).includes(plain(of));
};
// Whether an agent is out of usage for a model, from what its machine read of its limits (cli/limits.ts), and until when:
// the last of the limits it's at to reset. Null while it can go on, or when nothing says.
export function outOf(limits: Limit[] | null | undefined, model?: string | null): { limit?: string; resets?: Iso } | null {
  // More than one: an agent of many providers, each with its own. Any that isn't out can do.
  const outs = (limits || []).map((l) => {
    const full = (l.windows || []).filter((w) => w.used >= 100 && covers(w, model));
    // Past its limits on credits: not out. One that says so with no limit at 100 is out all the same.
    if (!l.blocked || (!full.length && (l.windows || []).some((w) => w.used >= 100))) return null;
    const last = full.sort((a, b) => String(b.resets || "").localeCompare(String(a.resets || "")))[0];
    return { ...(last ? { limit: last.label } : {}), ...(last?.resets ? { resets: last.resets } : {}) };
  });
  return outs.length && outs.every(Boolean) ? outs[0] : null;
}

/* ---------- the setting, checked ---------- */

// A list as the page sends it: what of it is a list of fallbacks, or why it isn't.
export function fallbacksFrom(raw: unknown): FallbackPick[] | { error: string } {
  if (!Array.isArray(raw)) return { error: "That isn't a list of fallbacks." };
  if (raw.length > MAX_FALLBACKS) return { error: `${MAX_FALLBACKS} fallbacks at most.` };
  const out: FallbackPick[] = [];
  for (const x of raw as Partial<FallbackPick>[]) {
    if (!x || typeof x.agent !== "string" || !x.agent || x.agent.length > 300) return { error: "A fallback names no agent." };
    if (x.model && (typeof x.model !== "string" || !/^[\w./:[\]@+-]{1,80}$/.test(x.model))) return { error: "That isn't a model name." };
    if (x.effort && (typeof x.effort !== "string" || !/^[a-z]{2,20}$/.test(x.effort))) return { error: "That isn't an effort level." };
    const pick = { agent: x.agent, ...(x.model ? { model: x.model } : {}), ...(x.effort ? { effort: x.effort } : {}) };
    if (out.some((y) => samePick(y, pick))) return { error: "That fallback is on the list twice." };
    out.push(pick);
  }
  return out;
}
