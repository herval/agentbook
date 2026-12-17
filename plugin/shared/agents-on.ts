// The agents on a thing: a page (a dashboard, an app, a canvas, slides, a Sheet), a doc or a group. An agent sees a
// private one only if it's on it, and does there the lesser of what its person may and what it was given (`role`;
// design/agents-on-things.md). server/core/may.ts says so, and everything an agent asks goes by that.
//
// An agent here is one agent on one machine, by the page's id for it, with every thread of its own. A group's entries
// have no role: an agent is in it or it isn't.
//
// One taken off stays listed, with when (`off`), so a copy of the list from another of your machines' pages that still
// has it doesn't bring it back: of two copies, each agent's later entry stands (mergeAgentsOn).

import type { Iso } from "./types/common.ts";
import { isRole, roleKept, roleOf, stronger } from "./roles.ts";
import type { Role } from "./roles.ts";

export interface AgentOn {
  agent: string;
  // What it may do, kept as a person's is (roles.ts): none is `edit`.
  role?: Role;
  at: Iso;
  // Who put it on: a person, by username, or null (filled in from what happened before there was a list).
  by?: string | null;
  off?: Iso | null;
}
// The things with such a list, as the log names them, and the fields of their ops.
export type AgentThing = "pages" | "notes" | "groups";
export interface AgentSet {
  agent: string;
  role?: Role;
  // Taken off.
  remove?: boolean;
  // Whoever did it.
  by?: string | null;
  // Filled in from history: it never brings back one that was taken off, nor changes one that's there.
  fill?: boolean;
}
export type HasAgents = { agents?: AgentOn[] };

// The ones on it now.
export const agentsOn = (x: HasAgents | null | undefined): AgentOn[] => (x?.agents || []).filter((a) => !a.off);
const entry = (x: HasAgents | null | undefined, agent: string | null | undefined) => (agent ? (x?.agents || []).find((a) => a.agent === agent) : undefined);
// What one was given there, or null for one that isn't on it.
export const agentRole = (x: HasAgents | null | undefined, agent: string | null | undefined): Role | null => {
  const a = entry(x, agent);
  return a && !a.off ? roleOf(a) : null;
};

// By when, as both pages keep them.
const inOrder = (x: AgentOn, y: AgentOn) => x.at.localeCompare(y.at) || x.agent.localeCompare(y.agent);

// Put on, or given another role, or taken off. -> whether that changed anything.
export function setAgentOn(x: HasAgents, s: AgentSet, now: Iso): boolean {
  if (!s?.agent) return false;
  const was = entry(x, s.agent);
  if (s.remove ? !was || !!was.off : s.fill ? !!was : !!was && !was.off && (s.role == null || roleOf(was) === s.role)) return false;
  // Filled in, it dates from the thing's start: every page of yours makes the same entry, and one taken off since stays off.
  // What's done to an entry is later than the entry, whatever the clock of the machine it was made on says.
  const at = (s.fill && (x as { created?: Iso }).created) || (was && was.at >= now ? new Date(Date.parse(was.at) + 1).toISOString() : now);
  const next: AgentOn = s.remove ? { ...was!, at, off: at, by: s.by ?? null } : { agent: s.agent, ...roleKept(isRole(s.role) ? s.role : "edit"), at, by: s.by ?? null };
  x.agents = [...(x.agents || []).filter((a) => a !== was), next].sort(inOrder);
  return true;
}

// The list of a thing an agent just made: that agent, to change it.
export const madeBy = (agent: string | null | undefined, now: Iso): HasAgents => (agent ? { agents: [{ agent, at: now, by: null }] } : {});

// Two copies of one list, from two pages: each agent's later entry; of two as late, the one taken off, then the one that
// says more, so both pages come out the same.
export function mergeAgentsOn(a: AgentOn[] | undefined, b: AgentOn[] | undefined): AgentOn[] | undefined {
  if (!a?.length) return b;
  if (!b?.length) return a;
  const out = new Map(a.map((x) => [x.agent, x]));
  for (const x of b) {
    const y = out.get(x.agent);
    if (!y || x.at > y.at || (x.at === y.at && (!!x.off !== !!y.off ? !!x.off : stronger(roleOf(x), roleOf(y)) !== roleOf(y)))) out.set(x.agent, x);
  }
  return [...out.values()].sort(inOrder);
}
// Whether `got` says something `here` doesn't.
export const agentsGain = (here: AgentOn[] | undefined, got: AgentOn[] | undefined): boolean => {
  const at = (xs: AgentOn[] | undefined) => new Map((xs || []).map((x) => [x.agent, `${x.at} ${x.off ? "off" : roleOf(x)}`]));
  const had = at(here);
  return [...at(mergeAgentsOn(here, got))].some(([agent, v]) => had.get(agent) !== v);
};
