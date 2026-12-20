// Stand-ins for Claude and ChatGPT as apps that connect to an MCP server over OAuth, as each does it: from the server's
// address alone, a call with no token says where to sign in, the two discovery documents say how, the browser goes to
// /authorize and comes back with a code, and tokens follow. The client documents are as claude.ai and chatgpt.com served
// them on 2026-12-19. `reach`: where the public address is really answered in a test.

import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { Json } from "./harness-types.ts";

export const DOCS: Record<"claude" | "chatgpt", Json> = {
  claude: { client_id: "https://claude.ai/oauth/mcp-oauth-client-metadata", client_name: "Claude", client_uri: "https://claude.ai", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"], grant_types: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"], response_types: ["code"], token_endpoint_auth_method: "none" },
  chatgpt: { client_id: "https://chatgpt.com/oauth/client.json", client_uri: "https://chatgpt.com/", redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"], client_name: "ChatGPT", token_endpoint_auth_method: "private_key_jwt", token_endpoint_auth_methods_supported: ["none", "private_key_jwt"], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], jwks_uri: "https://chatgpt.com/oauth/jwks.json" },
};

// A host that serves client documents (claude.ai's and chatgpt.com's, for AGENTBOOK_APPS_STANDINS): each path its JSON,
// or a function that answers itself. `asked`: the paths it was asked for.
type Answer = object | ((req: http.IncomingMessage, res: http.ServerResponse) => void);
export async function docHost(docs: Record<string, Answer>) {
  const asked: string[] = [];
  const s = http.createServer((req, res) => {
    asked.push(String(req.url));
    const d = docs[String(req.url)];
    if (typeof d === "function") return d(req, res);
    if (!d) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(d));
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, asked, docs, close: () => (s.close(), s.closeAllConnections()) };
}

export interface Tokens {
  access_token: string;
  refresh_token: string;
  token_type: string;
  expires_in: number;
}
export type FakeApp = ReturnType<typeof oauthApp>;
export function oauthApp(kind: "claude" | "chatgpt", { address, reach }: { address: () => string; reach: string }) {
  const doc = DOCS[kind];
  const at = (url: string) => {
    const u = new URL(url);
    if (u.origin !== new URL(address()).origin) throw new Error(`${kind} was sent to ${u.origin}`);
    return reach + u.pathname + u.search;
  };
  const get = async (url: string) => {
    const r = await fetch(at(url), { redirect: "manual" });
    return { status: r.status, headers: r.headers, body: (await r.json().catch(() => null)) as Json };
  };
  const form = async (url: string, fields: Record<string, string>) => {
    const r = await fetch(at(url), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields) });
    return { status: r.status, headers: r.headers, body: (await r.json().catch(() => null)) as Json };
  };
  const call = async (token: string | null, method: string, params: object = {}) => {
    const r = await fetch(at(address()), { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-11-25", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    return { status: r.status, headers: r.headers, body: (await r.json().catch(() => null)) as Json };
  };
  // What it learns from the address alone.
  async function discover() {
    const r = await call(null, "initialize");
    const from = /resource_metadata="([^"]+)"/.exec(r.headers.get("www-authenticate") || "")?.[1];
    if (r.status !== 401 || !from) return null;
    const resource = (await get(from)).body;
    if (resource?.resource !== address()) throw new Error(`the resource is ${resource?.resource}`);
    const issuer = resource.authorization_servers[0];
    const as = (await get(`${issuer}/.well-known/oauth-authorization-server`)).body;
    if (as?.issuer !== issuer || !as.client_id_metadata_document_supported || !as.code_challenge_methods_supported.includes("S256") || !as.token_endpoint_auth_methods_supported.includes("none")) throw new Error(`${kind} can't use ${JSON.stringify(as)}`);
    // ChatGPT uses its client document only with a server that says who answers (RFC 9207).
    if (kind === "chatgpt" && !as.authorization_response_iss_parameter_supported) throw new Error("ChatGPT wants iss");
    return { resource: resource.resource as string, as };
  }
  type Found = NonNullable<Awaited<ReturnType<typeof discover>>>;
  // A sign-in begun: the address its person's browser opens.
  function begin({ resource, as }: Found, over: Record<string, string> = {}) {
    const verifier = crypto.randomBytes(32).toString("base64url");
    const state = crypto.randomBytes(16).toString("base64url");
    const q = new URLSearchParams({ response_type: "code", client_id: doc.client_id, redirect_uri: doc.redirect_uris[0], code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state, resource, ...over });
    return { verifier, state, as, resource, url: `${as.authorization_endpoint}?${q}` };
  }
  type Begun = ReturnType<typeof begin>;
  // Where that address sends the browser.
  const browse = async (url: string) => {
    const r = await fetch(at(url), { redirect: "manual" });
    return { status: r.status, to: r.headers.get("location"), text: await r.text() };
  };
  // Its person is back, at its callback: the code in it, once the state and who answered are right.
  function back(b: Begun, to: string): { code: string | null; error: string | null } {
    const u = new URL(to);
    if (u.origin + u.pathname !== doc.redirect_uris[0]) throw new Error(`back at ${u.origin}${u.pathname}`);
    if (u.searchParams.get("state") !== b.state) throw new Error("that isn't its state");
    if (u.searchParams.get("iss") !== b.as.issuer) throw new Error(`iss is ${u.searchParams.get("iss")}`);
    return { code: u.searchParams.get("code"), error: u.searchParams.get("error") };
  }
  const trade = (b: Begun, code: string, over: Record<string, string> = {}) => form(b.as.token_endpoint, { grant_type: "authorization_code", code, redirect_uri: doc.redirect_uris[0], client_id: doc.client_id, code_verifier: b.verifier, resource: b.resource, ...over });
  const refresh = (b: Begun, refresh_token: string, over: Record<string, string> = {}) => form(b.as.token_endpoint, { grant_type: "refresh_token", refresh_token, client_id: doc.client_id, resource: b.resource, ...over });
  return { doc, call, discover, begin, browse, back, trade, refresh, form, at };
}
