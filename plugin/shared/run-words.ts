// What a flow's run came to, in a line, as Flows lists it: what the run found, in the flow's own words; that nothing was
// new; or why the run failed, in words instead of the error as it came. Pure: server/api/flow-results.ts finds what each
// run said, and the page (web/views/flows) draws the lines.
import type { Iso } from "./types.ts";

// "new": it found something (`text`). "quiet": nothing new. "missed": its machine was off. "ran": it left no words
// ("No reply").
export type RunKind = "new" | "quiet" | "failed" | "missed" | "skipped" | "running" | "needs" | "ran";
export interface RunLine {
  id: string;
  at: Iso;
  kind: RunKind;
  text?: string;
  // What a run that found something had to do without: "Reddit (404)".
  missing?: string;
  // Where the run left what it found: a dashboard, a post on the feed, its thread; or else the run's own page.
  page?: string;
  fpost?: string;
  post?: string;
  // A picture it ended with: its address.
  pic?: string;
}
export interface FlowResult {
  // The last run that's over, and the last that found something.
  last?: RunLine;
  result?: RunLine;
  // Runs that found nothing new since `result`, and how many runs are kept.
  quiet: number;
  runs: number;
  // What failed in the last seven days: how often, why, from when to when, and the first run that worked after.
  week?: { n: number; why: string[]; from: Iso; to: Iso; since?: Iso };
}

export const LINE_MAX = 220;
const MAX_WHY = 160;
const clip = (t: string, max: number): string => (t.length > max ? `${t.slice(0, max - 1).replace(/\s+\S*$/, "")}…` : t);
// A line's first sentence, when that says enough by itself.
export function sentence(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return clip(/^(.{25,}?[.!?])\s+(?=\S)/.exec(t)?.[1] || t, LINE_MAX);
}

// A result without the flow's own name in front ("AI answers, week of Dec 28: 3 of 16 mention…"), which the row says.
export function withoutName(text: string, name: string): string {
  const at = text.indexOf(": ");
  const rest = at > 0 ? text.slice(at + 2).trim() : "";
  const head = text.slice(0, Math.max(at, 0));
  if (!rest || head.split(/\s+/).length > 7) return text;
  const words = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\d]{4,}|\bai\b/gu) || []);
  const [of, own] = [words(head), words(name)];
  const both = [...of].filter((w) => own.has(w)).length;
  if (!both || both * 2 < of.size) return text;
  return /^v\d/.test(rest) ? rest : rest[0].toUpperCase() + rest.slice(1);
}

// A run that did its work but not all of it: `log`'s last line, as code says it ("partial: Reddit: HTTP 404 | …"), or the
// end of its summary ("… (2 sources failed)"), which goes off the text.
export function without(text: string, log?: string | null): { text: string; missing?: string } {
  const end = / \((\d+ (?:sources?|calls?) failed)\)$/.exec(text);
  const cut = end ? text.slice(0, end.index) : text;
  const partial = /^partial: (.+)$/.exec((log || "").trim().split("\n").at(-1) || "")?.[1].split(" | ")[0];
  const missing = partial ? clip(partial.replace(/: HTTP (\d{3})\b.*/, " ($1)"), 60) : end?.[1];
  return { text: cut, ...(missing ? { missing } : {}) };
}

// An agent's own way of saying there was nothing: "Nothing to do on this run."
export const saysNothing = (text: string): boolean => /^nothing\b.{0,24}\b(new|to do|changed|to report)\b/i.test(text);

// Why a run failed. `agent`: whose limit or sign-in that is, by name. `missed`: its machine was off, so it never ran.
export function whyFailed(error: string | null | undefined, agent = "Claude"): { text: string; missed?: true } {
  const e = String(error || "").trim();
  const off = /^(\S.{0,80}?) (?:is|was) off(?:line)?\b/.exec(e);
  if (off) return { text: `${off[1]} was off`, missed: true };
  const limit = /\b(?:hit|reached) your ((?:[\w-]+ ){0,3}limit)\b/i.exec(e)?.[1] || (/\busage limit reached\b/i.test(e) && "usage limit");
  if (limit) return { text: `${agent} reached the ${/^limit$/i.test(limit) ? "usage limit" : limit}` };
  if (/OAuth session expired|Login expired|Not logged in|run \/login|Failed to authenticate|authentication_failed/i.test(e)) return { text: `${agent}’s sign-in expired` };
  const slow = /^It took longer than (\d+ \w+)/.exec(e);
  if (slow) return { text: `Took longer than ${slow[1]}` };
  return { text: clip(e.split("\n")[0].replace(/\.$/, "").trim(), MAX_WHY) || "No reason given" };
}
