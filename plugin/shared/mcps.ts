// A thread's MCP servers, the same for every runtime: each runtime lists the servers a thread has as
// McpServerSeen (session.mcps), and its steps count the calls to each one's tools (mcp_uses), by the server's key.
// Where a runtime's list comes from is its caps.mcps (runtimes.ts): what each server did (Claude Code's transcript,
// Codex's app-server), what its settings list for the thread's folder (Grok, Antigravity), or only what agentbook
// hands it (an ACP agent, Hermes, dsh, OpenClaw, Claude Agent).

import type { McpServerSeen } from "./types.ts";
import { knownNamed, mcpSlug } from "./mcp-servers.ts";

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

// A call to a tool: counted under its server, when it's an MCP server's. `input`: what the call sent (an object, or its
// JSON), as one with ab_mcp is counted under the server that names.
export function countMcp(uses: Record<string, number>, name: unknown, input?: unknown) {
  const m = mcpTool(name);
  if (!m) return;
  const key = connectorCall(name, input)?.key || m.key;
  uses[key] = (uses[key] || 0) + 1;
}

// A call with agentbook's ab_mcp (plugin/cli/tools/mcp.ts) to a server on its person's Connectors page: the server, by the
// name agentbook knows it by or else as the agent typed it, and the tool. Null for any other tool's, and for a list of
// what's there. Such a call is a step on the thread and counts under its server, as one to a server of the agent's own
// does; `key` is one no server of its own has (mcpKey never makes a colon).
export const connectorKey = (server: string) => `ab:${mcpSlug(server)}`;
export function connectorCall(name: unknown, input: unknown): { server: string; tool: string; key: string } | null {
  if (!/(?:^|_)ab_mcp$/.test(String(name ?? ""))) return null;
  let a = input as { action?: unknown; server?: unknown; tool?: unknown } | null;
  if (typeof input === "string") {
    try {
      a = JSON.parse(input);
    } catch {
      return null;
    }
  }
  if (!a || typeof a !== "object" || a.action === "list" || !a.server || !a.tool) return null;
  const server = knownNamed(a.server)?.name || String(a.server).slice(0, 60);
  return { server, tool: String(a.tool).slice(0, 80), key: connectorKey(server) };
}
// What ab_mcp answers when a call waits for its person's yes, by how it starts.
export const NOT_RUN = "Not run yet:";
// What ab_mcp marks around a server's answer (plugin/cli/context.ts, fromTool), taken off.
export const answerIn = (text: string): string => /^<mcp-answer [^>\n]*>\n([\s\S]*?)\n<\/mcp-answer>/.exec(text)?.[1] ?? text;

// A thread's list as kept: by name, each server once (the first said wins).
export function mcpSorted(list: McpServerSeen[]): McpServerSeen[] {
  const seen = new Set<string>();
  return list.filter((m) => m?.key && !seen.has(m.key) && seen.add(m.key)).sort((a, b) => a.name.localeCompare(b.name));
}

// agentbook's own server, as a runtime that's handed it lists it: on, with the tools it serves that thread.
export const bookMcp = (tools: number): McpServerSeen => ({ name: "agentbook", key: "agentbook", tools, state: "on" });
