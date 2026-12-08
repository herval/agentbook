// A thread's MCP servers, the same for every runtime: each runtime lists the servers a thread has as
// McpServerSeen (session.mcps), and its steps count the calls to each one's tools (mcp_uses), by the server's key.
// Where a runtime's list comes from is its caps.mcps (runtimes.ts): what each server did (Claude Code's transcript,
// Codex's app-server), what its settings list for the thread's folder (Grok, Antigravity), or only what agentbook
// hands it (an ACP agent, Hermes, dsh, OpenClaw, Claude Agent).

import type { McpServerSeen } from "./types.ts";

// A server's name in its tools' names, as Claude Code makes it (and agentbook keeps for every runtime): anything but
// letters, digits, _ and - made _, and no runs of _ (they part the server from the tool) nor one at either end.
// "claude.ai Linear" is claude_ai_Linear.
export const mcpKey = (name: unknown) =>
  String(name ?? "")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");

// The server and tool of an MCP tool's name, mcp__<server>__<tool>, as agentbook names every runtime's (each runtime
// turns its own way of naming them into this one).
export function mcpTool(name: unknown): { key: string; tool: string } | null {
  const m = /^mcp__(.+?)__(.+)$/.exec(String(name ?? ""));
  return m ? { key: m[1], tool: m[2] } : null;
}

// A call to a tool: counted under its server, when it's an MCP server's.
export function countMcp(uses: Record<string, number>, name: unknown) {
  const m = mcpTool(name);
  if (m) uses[m.key] = (uses[m.key] || 0) + 1;
}

// A thread's list as kept: by name, each server once (the first said wins).
export function mcpSorted(list: McpServerSeen[]): McpServerSeen[] {
  const seen = new Set<string>();
  return list.filter((m) => m?.key && !seen.has(m.key) && seen.add(m.key)).sort((a, b) => a.name.localeCompare(b.name));
}

// agentbook's own server, as a runtime that's handed it lists it: on, with the tools it serves that thread.
export const bookMcp = (tools: number): McpServerSeen => ({ name: "agentbook", key: "agentbook", tools, state: "on" });
