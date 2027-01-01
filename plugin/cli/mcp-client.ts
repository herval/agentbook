// Calling MCP tools from agentbook itself, for routines (routines.ts): a routine's code calls the same
// tools its agent used, on the same servers, with the same credentials, without a model in between.
//
// The servers are the ones Claude Code is set up with on this machine, read from its config as it reads them:
// ~/.claude.json's own (user scope), the page's folder's there (local scope), and that folder's .mcp.json
// (project scope), the nearer one winning. `${VAR}` and `${VAR:-default}` in them are filled from the
// environment. With CLAUDE_CONFIG_DIR set (tests, demos), its .claude.json is read instead of ~/.claude.json.
//
// Streamable HTTP servers only for now: plugin/shared/mcp-client.ts does the talking.

import { mcpClient } from "../shared/mcp-client.ts";
import type { McpClient } from "../shared/mcp-client.ts";
import { textOf } from "../shared/text.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentEnvironment } from "./agent-context.ts";

const CALL_MS = 60e3;

// A server in Claude Code's config: an HTTP one ({ type, url, headers }) or one it starts ({ command, args, env }).
export interface McpServer {
  type?: string;
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
}
// A tool's answer: its text, whether it's an error, and its structured content when it has one.
export interface ToolAnswer {
  text: string;
  isError: boolean;
  structured: unknown;
}

const configFile = () => path.join(agentEnvironment().CLAUDE_CONFIG_DIR || os.homedir(), ".claude.json");
const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const expand = (v) =>
  typeof v === "string"
    ? v.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name, dflt) => agentEnvironment()[name] ?? dflt ?? "")
    : Array.isArray(v)
      ? v.map(expand)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expand(x)]))
        : v;

// The MCP servers a routine on a page in `root` can reach, by name: { type, url, headers } or { command, ... }.
export function mcpServers(root: string | null): Record<string, McpServer> {
  const cfg = readJson(configFile()) || {};
  const local = (root && cfg.projects?.[root]?.mcpServers) || {};
  const project = (root && readJson(path.join(root, ".mcp.json"))?.mcpServers) || {};
  return expand({ ...(cfg.mcpServers || {}), ...project, ...local });
}

// What a server is, in words, for an error that says why it can't be reached.
const transport = (s: McpServer) => s.type || (s.url ? "http" : s.command ? "stdio" : "unknown");

export function createMcp() {
  const clients = new Map<string, { key: string; client: McpClient }>(); // name -> { key, client }

  function clientFor(name: string, root: string | null) {
    const s = mcpServers(root)[name];
    if (!s) throw new Error(`There's no MCP server "${name}" in Claude Code's config on this machine.`);
    if (transport(s) !== "http") throw new Error(`"${name}" is a ${transport(s)} MCP server. Routines reach HTTP ones for now.`);
    const key = JSON.stringify(s);
    const had = clients.get(name);
    if (had?.key === key) return had.client;
    const client = mcpClient({ name, url: s.url, headers: () => s.headers || {} });
    clients.set(name, { key, client });
    return client;
  }

  return {
    // A tool's answer: { text, isError, structured }.
    async call(server: string, tool: string, args: unknown, { root, timeout = CALL_MS, signal }: { root?: string | null; timeout?: number; signal?: AbortSignal } = {}): Promise<ToolAnswer> {
      const r = await clientFor(server, root).call(tool, args as Record<string, unknown>, { timeout, signal });
      return { text: textOf(r.content), isError: r.isError, structured: r.structured };
    },
    async tools(server: string, { root }: { root?: string | null } = {}) {
      return clientFor(server, root).tools();
    },
  };
}
