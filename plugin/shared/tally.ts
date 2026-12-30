// What a thread comes to: how many steps it took and how many of them failed, how long it worked (ms), and how often it
// used each skill and each MCP server's tools. agentbook-cli's digest of a thread counts them from where it began to read
// it; what came before that is counted apart (plugin/cli/counts.ts), and the two add up.

import type { Session } from "./types.ts";

export interface Tally {
  steps: number;
  errors: number;
  worked: number;
  skills: Record<string, number>;
  mcps: Record<string, number>;
}
// The counts a digest keeps (plugin/cli/transcript.ts, plugin/cli/runtimes/kit/steps.ts).
export interface Counting {
  tools: number;
  errors: number;
  worked: number;
  skill_uses: Record<string, number>;
  mcp_uses?: Record<string, number>;
}

export const NONE: Tally = { steps: 0, errors: 0, worked: 0, skills: {}, mcps: {} };
export const tallyOf = (d: Counting): Tally => ({ steps: d.tools, errors: d.errors, worked: d.worked, skills: { ...d.skill_uses }, mcps: { ...d.mcp_uses } });
// What a thread says it comes to.
export const saidOf = (s: Pick<Session, "stats" | "skill_uses" | "mcp_uses">): Tally => ({ steps: s.stats?.steps || 0, errors: s.stats?.errors || 0, worked: s.stats?.worked_ms || 0, skills: { ...s.skill_uses }, mcps: { ...s.mcp_uses } });

type Count = (a: number, b: number) => number;
const each = (a: Record<string, number>, b: Record<string, number>, f: Count) =>
  Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map((k): [string, number] => [k, f(a[k] || 0, b[k] || 0)]).filter(([, n]) => n > 0));
const both = (a: Tally, b: Tally, f: Count): Tally => ({ steps: f(a.steps, b.steps), errors: f(a.errors, b.errors), worked: f(a.worked, b.worked), skills: each(a.skills, b.skills, f), mcps: each(a.mcps, b.mcps, f) });
export const plus = (a: Tally, b: Tally): Tally => both(a, b, (x, y) => x + y);
// What `a` has beyond `b`: what came before a digest, as far as the thread itself says.
export const beyond = (a: Tally, b: Tally): Tally => both(a, b, (x, y) => Math.max(0, x - y));
