// What Claude's and OpenAI's models cost over their APIs, in US dollars per million tokens, for Settings › Stats: what a
// thread's tokens (tokens.ts) come to at list price. Most agents run on a subscription, so nobody is billed this.
//
// As published on December 25, 2026:
//   https://platform.claude.com/docs/en/about-claude/pricing
//   https://developers.openai.com/api/docs/pricing
// A model that isn't here has no price, and its tokens are shown without one: never a guess from a model like it.

import type { Tokens } from "./tokens.ts";

// A model as its maker's price list names it: with no date, no "[1m]", and not how it was charged (chargedAs).
export const plainModel = (model: string): string => model.replace(/\+.*$/, "").replace(/\[.*\]$/, "").replace(/-20\d{6}$/, "");

// Read, written, read from its cache, and written to its cache (for the usual time, and the longer).
type Price = Tokens;
// Claude's: writing to the cache costs 1.25 times what reading does for 5 minutes, and twice for an hour.
const claude = (input: number, output: number, cached: number): Price => [input, output, cached, input * 1.25, input * 2];
// OpenAI's: 1.25 times for 30 minutes and 2.5 times for 12 hours, on the models that charge for writing.
const openai = (input: number, output: number, cached: number): Price => [input, output, cached, input * 1.25, input * 2.5];
const older = (input: number, output: number, cached: number): Price => [input, output, cached, input, input];

export const PRICES: Record<string, Price> = {
  "claude-fable-5-2": claude(8, 40, 0.2),
  "claude-mythos-5-2": claude(8, 40, 0.2),
  "claude-fable-5-1": claude(10, 50, 0.25),
  "claude-mythos-5-1": claude(10, 50, 0.25),
  "claude-fable-5": claude(10, 50, 1),
  "claude-mythos-5": claude(10, 50, 1),
  "claude-opus-5-6": claude(4, 20, 0.2),
  "claude-opus-5-5": claude(4, 20, 0.2),
  "claude-opus-5": claude(5, 25, 0.5),
  "claude-opus-4-8": claude(5, 25, 0.5),
  "claude-opus-4-7": claude(5, 25, 0.5),
  "claude-opus-4-6": claude(5, 25, 0.5),
  "claude-opus-4-5": claude(5, 25, 0.5),
  "claude-sonnet-5-6": claude(2, 10, 0.1),
  "claude-sonnet-5-5": claude(2, 10, 0.1),
  "claude-sonnet-5": claude(2, 10, 0.2),
  "claude-sonnet-4-6": claude(3, 15, 0.3),
  "claude-sonnet-4-5": claude(3, 15, 0.3),
  "claude-haiku-5-5": claude(0.1, 0.5, 0.01),
  "claude-haiku-4-5": claude(1, 5, 0.1),
  "gpt-6.3-astra": openai(8, 40, 0.4),
  "gpt-6.2-astra": openai(8, 40, 0.4),
  "gpt-6-astra": openai(10, 50, 1),
  "gpt-6.2-sol": openai(2, 10, 0.1),
  "gpt-6.1-sol": openai(2, 10, 0.1),
  "gpt-6-sol": openai(2, 10, 0.2),
  "gpt-6.1-terra": openai(1, 5, 0.05),
  "gpt-6-luna": openai(0.1, 0.5, 0.01),
  "gpt-5.6-sol": openai(5, 30, 0.5),
  "gpt-5.6-terra": openai(2, 12, 0.2),
  "gpt-5.6-luna": openai(0.2, 1.2, 0.02),
  "gpt-5.5": older(5, 30, 0.5),
  "gpt-5.4": older(2.5, 15, 0.25),
  "gpt-5.4-mini": older(0.75, 4.5, 0.075),
  "gpt-5.4-nano": older(0.2, 1.25, 0.02),
  "gpt-5.2": older(1.75, 14, 0.175),
  "gpt-5.1": older(1.25, 10, 0.125),
  "gpt-5.3-codex": older(1.75, 14, 0.175),
};

// A request whose prompt is over so many tokens costs this many times as much: what it reads, and what it writes.
const OPENAI_LONG = { over: 272_000, input: 2, output: 1.5 };
export const BIGGER: Record<string, { over: number; input: number; output: number }> = {
  "claude-haiku-5-5": { over: 100_000, input: 5, output: 5 },
  ...Object.fromEntries(["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-6-sol", "gpt-6.1-terra", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.5", "gpt-5.4"].map((m) => [m, OPENAI_LONG])),
};
// One in fast mode costs this many times as much.
export const FAST: Record<string, number> = {
  ...Object.fromEntries(["claude-fable-5-2", "claude-mythos-5-2", "claude-opus-5-6", "claude-opus-5-5", "claude-opus-5"].map((m) => [m, 2])),
  ...Object.fromEntries(["gpt-6.3-astra", "gpt-6.2-astra", "gpt-6-astra", "gpt-6.2-sol", "gpt-6.1-sol", "gpt-6-sol", "gpt-6.1-terra", "gpt-6-luna", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna", "gpt-5.4", "gpt-5.4-mini", "gpt-5.2", "gpt-5.1", "gpt-5.3-codex"].map((m) => [m, 2])),
  "gpt-5.5": 2.5,
};

// What tokens come to in dollars, for a model as it was charged (tokens.ts's chargedAs), or null when it has no price.
export function priceOf(as: string, n: Tokens): number | null {
  const name = plainModel(as);
  const price = PRICES[name];
  if (!price) return null;
  const long = as.endsWith("+long") ? BIGGER[name] : null;
  const fast = as.includes("+fast") ? FAST[name] || 1 : 1;
  return (n.reduce((total, x, i) => total + x * price[i] * (i === 1 ? (long?.output ?? 1) : (long?.input ?? 1)), 0) * fast) / 1e6;
}
