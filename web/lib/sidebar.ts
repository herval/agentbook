import type { AgentRow, LaunchRow, Thread } from "./types.ts";

// Agents to list under Agents in the sidebar: active ones that have at least one non-archived, non-hidden thread
// (or a thread currently launching), plus whichever agent's profile or thread is currently open. While picking which
// agents are active (`editing`), all of your own agents show as switches regardless of threads.
export function sidebarAgents(
  ordered: AgentRow[],
  rows: Record<string, Pick<Thread, "agent" | "archived" | "hidden">>,
  {
    launches = [],
    editing = false,
    shutAll = false,
    has = () => false,
  }: {
    launches?: Pick<LaunchRow, "agent" | "post" | "error">[];
    editing?: boolean;
    shutAll?: boolean;
    has?: (a: AgentRow) => boolean;
  } = {},
): AgentRow[] {
  const active = new Set<string>();
  for (const s of Object.values(rows)) {
    if (s.agent && !s.archived && !s.hidden) active.add(s.agent);
  }
  for (const l of launches) {
    if (l.agent && !l.post && !l.error) active.add(l.agent);
  }
  const hidden = (a: AgentRow) => a.mine !== false && !!a.hidden;
  return ordered.filter((a) => {
    if (shutAll) return !hidden(a) && has(a);
    if (editing && a.mine !== false) return true;
    if (hidden(a)) return false;
    return active.has(a.id) || !!a.working || has(a);
  });
}
