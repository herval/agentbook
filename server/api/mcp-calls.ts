// Agents and the MCP servers on their person's Connectors page (ab_mcp), as their machine's CLI asks for them (cli.ts):
// the servers and tools a thread may use, a call to one, and the names its brief gives it. Who asks, on which machine and in
// which workspace, is worked out here; what they may do is the service's (integrations/mcp.ts).
//
// A spoke's own page keeps no sign-in of your hubs' (design/hubs-and-spokes.md), so it answers for the servers added on it, and
// asks the hub acting as your primary for the rest: the ones ticked for this machine. The hub goes by the machine that
// asks, whatever it says.

import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import type { McpAsker } from "../integrations/mcp.ts";
import type { McpAppCall } from "../../plugin/shared/mcp-apps.ts";
import type { McpServerListed } from "../../plugin/shared/mcp-servers.ts";
import { mcpNamed, mcpSlug } from "../../plugin/shared/mcp-servers.ts";
import { LOCAL_ENDS } from "../../plugin/shared/mcp-local.ts";
import type { Asker, Reply } from "../core/types.ts";
import { hubMachine, machineOfDevice } from "../core/machines.ts";
import { isSpokePage } from "../core/commands.ts";
import { str } from "../core/http.ts";
import { log, state } from "../core/state.ts";
import { connectors, mcp } from "../core/services.ts";
import { workspacesIn } from "./tasks.ts";

type Body = Record<string, unknown>;
// How this page asks one of your hubs, as this machine (mesh.ts says): what askFor answers there.
let hub: ((what: string, body: Body, ms: number) => Promise<Reply>) | null = null;
export const sayHubAsk = (f: typeof hub) => void (hub = f);
const asksHub = () => isSpokePage() && !!hub;

// What a machine is called in a server's Machines: its id on your account, or this page's for one that has none.
export const machineKey = (D: Device): string => machineOfDevice(D) || D.id;

const asker = (D: Device, o: User, me: Asker, b: Body): McpAsker => ({
  post: me.post,
  agent: me.agent,
  workspaces: workspacesIn(o, me),
  machine: machineKey(D),
  hub: hubMachine(D),
  plan: !!b.post && D.store.state.sessions[String(b.post)]?.mode === "plan",
});
const failed = (e: Error & { status?: number }): Reply => ({ error: e.message, status: e.status || 400 });

export async function mcpList(D: Device, o: User, me: Asker, b: Body): Promise<Reply> {
  const q = { server: str(b.server, 200) || null, tool: str(b.tool, 200) || null, search: str(b.search, 300) || null };
  const here = mcp.list(o.id, asker(D, o, me, b), q).then((r): Reply => ({ ...r }), failed);
  if (!asksHub()) return here;
  const [mine, theirs] = await Promise.all([here, hub("mcp/list", { ...b }, 60e3).catch(failed)]);
  // What the hub has can't be said now: said beside what this page has.
  if (mine.error) return theirs;
  if (theirs.error) return q.server || q.tool ? mine : { ...mine, note: theirs.error };
  // The same name on both: this page's own.
  const own = (mine.servers || []) as McpServerListed[];
  return { servers: [...own, ...((theirs.servers || []) as McpServerListed[]).filter((s) => !own.some((x) => mcpSlug(x.server) === mcpSlug(s.server)))] };
}
export async function mcpCall(D: Device, o: User, me: Asker, b: Body): Promise<Reply> {
  const server = str(b.server, 200);
  if (asksHub() && !mcpNamed(connectors.mcps(o.id), server)) return hub("mcp/call", { ...b }, 150e3).catch(failed);
  try {
    return { ...(await mcp.call(o.id, asker(D, o, me, b), { server, tool: str(b.tool, 200), args: b.args && typeof b.args === "object" && !Array.isArray(b.args) ? (b.args as Body) : {}, approved: b.approved ? str(b.approved, 100) : null, asked: b.asked ? str(b.asked, 100) : null, runs: Array.isArray(b.runs) ? b.runs.map((r) => str(r, 40)) : null })) };
  } catch (e) {
    return failed(e);
  }
}
// Only the owner command post.mcp_app on the thread's machine asks here. No server, URI,
// credential or original result crosses from the frame to the connector.
export async function mcpApp(D: Device, o: User, me: Asker, b: Body): Promise<Reply> {
  if (!me.post || typeof b.id !== "string" || !b.id || b.id.length > 100) return { error: "Choose an app in the thread.", status: 400 };
  try {
    const r = await mcp.app(o.id, asker(D, o, me, b), b.id, b.call as McpAppCall | undefined);
    if (r) return r;
    if (asksHub()) return hub("mcp/app", { ...b }, 85e3).catch(failed);
    return { error: "The original connector call is unavailable.", status: 404 };
  } catch (e) {
    return failed(e);
  }
}
// How a call that machine made itself ended (a program's: plugin/shared/mcp-local.ts): one from here, or from the hub.
export async function mcpRan(D: Device, o: User, me: Asker, b: Body): Promise<Reply> {
  const end = LOCAL_ENDS.find((x) => x === b.end);
  if (!end) return { error: "How did it end?", status: 400 };
  const ms = Math.min(Math.max(Math.round(Number(b.ms)) || 0, 0), 3600e3);
  if (mcp.ran(o.id, me, { call: str(b.call, 100), end, ms, asked: b.asked ? str(b.asked, 100) : null })) return { ok: true };
  return asksHub() ? hub("mcp/ran", { ...b }, 10e3).catch(failed) : { error: "No such call.", status: 404 };
}
// The servers a thread may use, by name, for what its agent is told as it starts. A hub that doesn't say soon isn't waited for.
export async function mcpNames(D: Device, o: User, me: Asker, b: Body): Promise<{ name: string; server: string | null }[]> {
  const mine = mcp.names(o.id, asker(D, o, me, b));
  if (!asksHub()) return mine;
  const theirs = await hub("mcp/names", { ...b }, 3e3).catch((e) => (log(`mcp: ${e.message}`), null));
  return [...mine, ...((theirs?.names || []) as typeof mine).filter((s) => !mine.some((x) => mcpSlug(x.name) === mcpSlug(s.name)))];
}
