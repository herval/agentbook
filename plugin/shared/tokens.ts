// The tokens a thread used, by the hour (UTC) and the model: counted from its agent's own records (Claude Code's
// transcript, Codex's running total), kept with the rest of its work (plugin/cli/work.ts, server/work.ts), and added up
// on Settings › Stats (server/stats.ts). By the hour, so each person's days can be made from it wherever they are.
// Summarizing a long conversation (compaction) isn't in it: Claude Code doesn't write what that used.

import { BIGGER, FAST, plainModel } from "./prices.ts";

// Read by the model (without what came from its cache), written by it (its reasoning too), read from its cache, and
// written to its cache: for the usual time, and for the longer one some models charge more for.
export type Tokens = [input: number, output: number, cached: number, kept: number, keptLong: number];
// { "2026-12-25T19": { "claude-opus-5-6": [...] } }. The model is as it was charged for (chargedAs).
export type Spent = Record<string, Record<string, Tokens>>;
// What a thread spent, as its machine keeps it. `totals`: for an agent that says a running total, the last one it said
// of the thread and of each of its subagents. `told`: a hash of the hours as its server was last told them, and `toldAt`,
// when (ms). `logs`: what its agent's logs say from before its machine began to count is in it.
export interface SpentKept {
  hours: Spent;
  totals?: Record<string, Tokens>;
  told?: string;
  toldAt?: number;
  logs?: boolean;
}

const num = (v: unknown): number => Math.max(0, Math.round(Number(v) || 0));
export const sum = (n: readonly number[]): number => n.reduce((a, b) => a + b, 0);
export const hourOf = (at: string | number): string => new Date(at).toISOString().slice(0, 13);
export const hourAt = (hour: string): number => Date.parse(`${hour}:00:00Z`);

// The model a request is charged as: "claude-haiku-5-5", with "+fast" in fast mode, and "+long" when its prompt was
// over the size its price goes up at. `prompt`: all it read, from its cache too.
export function chargedAs(model: string, prompt: number, fast = false): string {
  const name = plainModel(model);
  return `${name}${fast && FAST[name] ? "+fast" : ""}${prompt > (BIGGER[name]?.over ?? Infinity) ? "+long" : ""}`;
}

export function addTokens(to: Spent, hour: string, as: string, n: readonly number[]): void {
  const row = ((to[hour] ||= {})[as] ||= [0, 0, 0, 0, 0]);
  n.forEach((x, i) => (row[i] += x));
}
// Two counts of the same thread as one: the greater of each, since one that began partway through its records (a long
// transcript's newest part, after a restart) has less of an hour, never more.
export function mergeSpent(a: Spent, b: Spent): Spent {
  const out = structuredClone(a);
  for (const [hour, models] of Object.entries(b))
    for (const [as, n] of Object.entries(models)) {
      const had = out[hour]?.[as];
      (out[hour] ||= {})[as] = had ? (had.map((x, i) => Math.max(x, n[i])) as Tokens) : [...n];
    }
  return out;
}

// What Claude Code's transcript says one of Claude's messages used (its `usage`).
export interface ClaudeUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_1h_input_tokens?: number } | null;
  speed?: string | null;
  // Its parts. Now and then only they say what was used, and the rest says 0.
  iterations?: ClaudeUsage[] | null;
}
export function claudeTokens(u: ClaudeUsage): Tokens {
  const parts = u.iterations || [];
  if (parts.length && !u.input_tokens && !u.output_tokens && !u.cache_read_input_tokens && !u.cache_creation_input_tokens) {
    return parts.map((p) => claudeTokens({ ...p, iterations: null })).reduce((a, b) => a.map((x, i) => x + b[i]) as Tokens);
  }
  const kept = num(u.cache_creation_input_tokens);
  const long = Math.min(kept, num(u.cache_creation?.ephemeral_1h_input_tokens));
  return [num(u.input_tokens), num(u.output_tokens), num(u.cache_read_input_tokens), kept - long, long];
}
// What Codex says a thread used (thread/tokenUsage/updated): its input counts what came from the cache and what went
// to it, and its output counts its reasoning.
export interface CodexUsage {
  inputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens?: number;
}
export function codexTokens(u: CodexUsage): Tokens {
  const cached = num(u.cachedInputTokens);
  const kept = num(u.cacheWriteInputTokens);
  return [Math.max(0, num(u.inputTokens) - cached - kept), num(u.outputTokens), cached, kept, 0];
}
// What was used since the last total Codex said (`had`), from the one it says now and its last request's. A thread
// first heard of partway counts from its running request on (`busy`): what it used before isn't counted, and nor is
// a total Codex says again as it loads one.
export function usedSince(had: Tokens | undefined, total: Tokens, last: Tokens, busy: boolean): Tokens | null {
  if (had && total.every((x, i) => x >= had[i])) return sum(total) > sum(had) ? (total.map((x, i) => x - had[i]) as Tokens) : null;
  return busy || sum(total) === sum(last) ? last : null;
}
