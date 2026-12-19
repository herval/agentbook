// Deactivating an agent, and activating it again.
import { post } from "../../lib/api.ts";
import { agentOf, setApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";

// The stored hidden setting also prevents new threads. Every switch updates both views immediately.
export async function hideAgent(id: string, hidden: boolean, quiet = false) {
  const r = await post(`/api/agents/${encodeURIComponent(id)}/hidden`, { hidden });
  if (r.ok) {
    setApp((s) => s.data?.agents ? { data: { ...s.data, agents: s.data.agents.map((a) => a.id === id ? { ...a, hidden, inactive: hidden } : a) } } : {});
    if (!quiet) toast(hidden ? `${agentOf(id).name} is deactivated. New threads are blocked; existing threads continue.` : `${agentOf(id).name} is active and can start new threads again.`);
  }
  return r;
}
