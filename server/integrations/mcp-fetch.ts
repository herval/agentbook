// The requests agentbook-server makes to MCP servers and to where they sign people in (mcp.ts, mcp-signin.ts). Someone
// typed each address, or a server named it, so none is trusted: only https, and only the public internet, however its
// name resolves (plugin/shared/public-net.ts), so an address can't have agentbook-server ask this machine or its network
// for something. `AGENTBOOK_MCP_HOSTS` names exceptions ("mcp.local:8080,10.0.0.7"), which may be plain http too: a
// server on your own network, and the tests' stand-ins.
//
// A request that says who someone is (a key, a code) is never sent on to another address the server names: one that
// moved within its own address is followed there, as it is. A document anyone may read is followed anywhere public.

import http from "node:http";
import https from "node:https";
import net from "node:net";
import { mcpError } from "../../plugin/shared/mcp-client.ts";
import type { McpFetch, McpResponse } from "../../plugin/shared/mcp-client.ts";
import { isPublic, publicLookup } from "../../plugin/shared/public-net.ts";

const HOPS_MAX = 3;
const HOSTS = () => new Set((process.env.AGENTBOOK_MCP_HOSTS || "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean));
export const trusted = (u: URL): boolean => ((h) => h.has(u.host.toLowerCase()) || h.has(u.hostname.toLowerCase()))(HOSTS());

// Kept open between calls: an agent makes several in a row.
const open = new https.Agent({ keepAlive: true, maxSockets: 32, lookup: publicLookup as net.LookupFunction });
const openTrusted = { "https:": new https.Agent({ keepAlive: true }), "http:": new http.Agent({ keepAlive: true }) };

// Why an address isn't one agentbook-server asks, or null when it does.
export function refusal(u: URL): string | null {
  if (trusted(u)) return null;
  if (u.protocol !== "https:") return "Only https addresses work.";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (u.username || u.password) return "Leave the password out of the address.";
  if ((net.isIP(host) && !isPublic(host)) || host === "localhost" || host.endsWith(".localhost")) return `${u.host} isn't on the public internet.`;
  return null;
}

function once(u: URL, init: Parameters<McpFetch>[1]): Promise<McpResponse> {
  const why = refusal(u);
  if (why) return Promise.reject(mcpError("unreachable", 403, why));
  const known = trusted(u);
  const web = u.protocol === "http:" ? http : https;
  return new Promise((resolve, reject) => {
    const req = web.request(u, { method: init.method, signal: init.signal, agent: known ? openTrusted[u.protocol] : open, headers: { "user-agent": "agentbook", ...init.headers, ...(init.body != null ? { "content-length": String(Buffer.byteLength(init.body)) } : {}) } }, (res) => {
      resolve({ status: res.statusCode || 0, headers: { get: (name) => ((v) => (Array.isArray(v) ? v.join(", ") : (v ?? null)))(res.headers[name.toLowerCase()]) }, body: res });
    });
    req.on("error", (e: NodeJS.ErrnoException) => reject(e.code === "ENOTPUBLIC" ? mcpError("unreachable", 403, e.message) : e));
    req.end(init.body);
  });
}

export const mcpFetch: McpFetch = async (url, init) => {
  let at = new URL(url);
  const asks = init.method === "GET" && !Object.keys(init.headers).some((h) => h.toLowerCase() === "authorization");
  for (let hop = 0; ; hop++) {
    const res = await once(at, init);
    const to = (asks ? [301, 302, 303, 307, 308] : [307, 308]).includes(res.status) ? res.headers.get("location") : null;
    if (!to) return res;
    const next = new URL(to, at);
    if (hop >= HOPS_MAX || (!asks && next.origin !== at.origin)) return res;
    // What came with it isn't read, but it's let through, so its connection can be used again.
    if (res.body) for await (const _ of res.body);
    at = next;
  }
};

// Something asked for whole, as text: a document, or what a sign-in's token address answers.
export async function askText(url: string, { method = "GET", headers = {}, body, timeout = 15e3, max = 1048576 }: { method?: string; headers?: Record<string, string>; body?: string; timeout?: number; max?: number } = {}): Promise<{ status: number; type: string; text: string }> {
  const res = await mcpFetch(url, { method, headers, body, signal: AbortSignal.timeout(timeout) });
  const parts: Uint8Array[] = [];
  let size = 0;
  if (res.body)
    for await (const c of res.body) {
      size += c.length;
      if (size > max) throw new Error(`${new URL(url).host} answered with over ${Math.round(max / 1024)} KB.`);
      parts.push(c);
    }
  return { status: res.status, type: (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase(), text: Buffer.concat(parts).toString("utf8") };
}
