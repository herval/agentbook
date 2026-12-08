// The MCP servers of a thread whose runtime is handed agentbook's (caps.mcps "handed" or "configured",
// shared/mcps.ts): agentbook's, with the tools it serves that thread, and what else the runtime's settings have
// (`own`). A thread's own "agentbook" server replaces one of the same name its settings have (Grok's from Claude
// Code's plugins, Antigravity's), so agentbook's goes first.

import fs from "node:fs";
import path from "node:path";
import { bookMcp, mcpKey, mcpSorted } from "../../../shared/mcps.ts";
import type { McpServerSeen } from "../../../shared/types.ts";
import type { RuntimeContext } from "../runtime.ts";

export async function handedMcps(ctx: Pick<RuntimeContext, "mcpCall" | "state">, id: string, own: McpServerSeen[] = []): Promise<McpServerSeen[] | null> {
  const proc = ctx.state.sessions[id]?.proc;
  if (!proc) return null;
  const r = await ctx.mcpCall({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, { proc });
  return mcpSorted([bookMcp(r?.result?.tools?.length ?? 0), ...own]);
}

// A server a runtime's settings have, which it doesn't say connected: "set", or "off" when they turn it off. `tools`:
// how many it gave when it last did, where the runtime keeps them.
export const setMcp = (name: string, { off = false, tools = 0 }: { off?: boolean; tools?: number } = {}): McpServerSeen => ({ name, key: mcpKey(name), tools, state: off ? "off" : "set" });

// The servers of an `mcpServers` JSON file (Antigravity's mcp_config.json, an ACP agent's .mcp.json), with each one's
// `disabled`.
export function mcpServersIn(file: string): { name: string; off: boolean }[] {
  try {
    const servers = JSON.parse(fs.readFileSync(file, "utf8"))?.mcpServers;
    if (!servers || typeof servers !== "object") return [];
    return Object.entries(servers).map(([name, v]) => ({ name, off: !!(v as { disabled?: boolean })?.disabled }));
  } catch {
    return [];
  }
}

// How many tools a runtime keeps for a server, one file each in its folder (Antigravity's mcp/<server>/<tool>.json).
export function toolFiles(dir: string, name: string): number {
  try {
    return fs.readdirSync(path.join(dir, name)).filter((f) => f.endsWith(".json")).length;
  } catch {
    return 0;
  }
}
