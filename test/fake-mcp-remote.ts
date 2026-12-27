// A stand-in for a company's MCP server, with its sign-in, for tests: what a server on Connectors is (Gmail, Linear,
// Notion). It speaks MCP as of July 2026 ("now"), the way before that, with a hello and sessions ("before"), or both,
// and is strict about each: a request that says the wrong thing in its headers is turned down as MCP has it.
//
// `signin` is how it lets a client in: "none", a "token" someone pastes, "open" (Google's way: it lists its tools to
// anyone and wants a sign-in for a call), or a sign-in page, for a client that names a public document ("doc"), that
// registers itself ("reg"), or that someone made an app for by hand ("hand": hand-client, hand-secret). Its sign-in
// page says yes at once, as `signinAs` ("deny" says no; "stay" leaves the browser on the page it came from, as agentbook
// for Mac does, which opens the company's elsewhere). A refresh token works once: used again, the whole sign-in is
// cancelled, as real services do.

import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeTool {
  name: string;
  _meta?: Record<string, unknown>;
  title?: string;
  description?: string;
  readOnly?: boolean;
  schema?: Record<string, unknown>;
  // What a sign-in has to cover for it (a scope), more than the server's documents say.
  needs?: string;
  // What it goes wrong with, in its own words, once it's called.
  fails?: string;
  // What it answers: text, or a whole result. `who` is whoever is signed in.
  run?: (args: Record<string, unknown>, who: string) => unknown;
}
export interface FakeRemote {
  speaks?: "now" | "before" | "both";
  signin?: "none" | "token" | "open" | "doc" | "reg" | "hand";
  events?: boolean; // answers as a stream of events, not JSON
  page?: number; // tools to a page of its list
  tools?: FakeTool[];
  resource?: (uri: string) => object;
  expires?: number; // seconds a sign-in's token lasts
  secret?: boolean; // a client that registers gets a secret too (Figma, Supabase)
  title?: string;
  issuer?: string; // whose sign-in it says it takes: its own, or another server's
  shy?: boolean; // it says it can tell an account's name (openid, email), and turns down a client that asks
}
const token = (p: string) => `${p}_${crypto.randomBytes(12).toString("hex")}`;
type Sent = { method: string; params: Record<string, unknown>; headers: http.IncomingHttpHeaders; who: string | null };

export async function startRemoteMcp(o: FakeRemote = {}) {
  const at = { speaks: "now", signin: "none", events: false, page: 100, expires: 3600, secret: false, title: "Acme", shy: false, ...o };
  let tools: FakeTool[] = o.tools || [{ name: "search", description: "Searches.", readOnly: true }, { name: "send", description: "Sends." }];
  const sent: Sent[] = [];
  const calls: { tool: string; args: Record<string, unknown>; who: string }[] = [];
  const sessions = new Set<string>();
  const oauth = {
    signinAs: "maria@acme.com",
    codes: new Map<string, { who: string; challenge: string; redirect_uri: string; client_id: string; resource: string; scope: string }>(),
    access: new Map<string, { who: string; family: string; until: number; scope: string }>(),
    refresh: new Map<string, { who: string; family: string; client_id: string; scope: string }>(),
    used: new Map<string, string>(), // refresh tokens already traded -> their sign-in
    clients: new Map<string, { secret: string | null; redirect_uris: string[] }>([["hand-client", { secret: "hand-secret", redirect_uris: [] }]]),
    seen: [] as Record<string, string>[], // every token request
    authorized: [] as Record<string, string>[], // every visit to its sign-in page
    issuer: true, // it says who it is when it sends people back (iss)
  };
  let down = 0; // a status it answers everything with, 0 for none
  let hold: Promise<unknown> | null = null; // what an answer waits for
  const give = (who: string, client_id: string, scope: string, family: string = crypto.randomUUID()) => {
    const t = { access_token: token("at"), refresh_token: token("rt"), token_type: "Bearer", expires_in: at.expires, user: { email: who } };
    oauth.access.set(t.access_token, { who, family, scope, until: Date.now() + at.expires * 1000 });
    oauth.refresh.set(t.refresh_token, { who, family, client_id, scope });
    return t;
  };
  const signOut = (family?: string) => {
    for (const m of [oauth.access, oauth.refresh]) for (const [k, v] of m) if (!family || v.family === family) m.delete(k);
  };

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, url);
    let body = "";
    for await (const c of req) body += c;
    const json = (status: number, data: unknown, headers: Record<string, string> = {}) => res.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(data));
    if (down) return res.writeHead(down).end("down");
    const signs = at.signin === "doc" || at.signin === "reg" || at.signin === "hand" || at.signin === "open";
    if (u.pathname === "/.well-known/oauth-protected-resource/mcp" && signs) return json(200, { resource: `${url}/mcp`, authorization_servers: [at.issuer || url], scopes_supported: ["mail.read", "mail.send"] });
    if (u.pathname === "/.well-known/oauth-authorization-server" && signs)
      return json(200, {
        issuer: url,
        authorization_endpoint: `${url}/authorize`,
        token_endpoint: `${url}/token`,
        code_challenge_methods_supported: ["S256"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        scopes_supported: ["mail.read", "mail.send", "offline_access", ...(at.shy ? ["openid", "email"] : [])],
        token_endpoint_auth_methods_supported: at.secret || at.signin === "hand" || at.signin === "open" ? ["client_secret_basic", "client_secret_post"] : ["none"],
        authorization_response_iss_parameter_supported: oauth.issuer,
        ...(at.signin === "doc" ? { client_id_metadata_document_supported: true } : {}),
        ...(at.signin === "reg" ? { registration_endpoint: `${url}/register` } : {}),
      });
    if (u.pathname === "/register" && at.signin === "reg") {
      const b = JSON.parse(body);
      const id = token("client");
      oauth.clients.set(id, { secret: at.secret ? token("secret") : null, redirect_uris: b.redirect_uris });
      return json(201, { client_id: id, ...(at.secret ? { client_secret: oauth.clients.get(id).secret } : {}), redirect_uris: b.redirect_uris });
    }
    if (u.pathname === "/authorize" && signs) {
      const q = Object.fromEntries(u.searchParams);
      oauth.authorized.push(q);
      let client = oauth.clients.get(q.client_id);
      // A client that names itself by its document's address: read there, as MCP has it.
      if (at.signin === "doc" && /^https?:/.test(q.client_id || "")) {
        const doc = await fetch(q.client_id).then((r) => r.json(), () => null);
        if (doc?.client_id === q.client_id) client = { secret: null, redirect_uris: doc.redirect_uris };
      }
      const known = client && (at.signin === "hand" || at.signin === "open" || client.redirect_uris.includes(q.redirect_uri));
      if (!known || q.response_type !== "code" || q.code_challenge_method !== "S256" || !q.code_challenge) return res.writeHead(400).end(`turned down: ${JSON.stringify(q)}`);
      if (oauth.signinAs === "stay") return res.writeHead(204).end();
      const back = new URL(q.redirect_uri);
      const said: Record<string, string> = { state: q.state, ...(oauth.issuer ? { iss: url } : {}) };
      if (oauth.signinAs === "deny") said.error = "access_denied";
      else if (at.shy && /\bopenid\b/.test(q.scope || "")) said.error = "invalid_scope";
      else {
        said.code = token("code");
        oauth.codes.set(said.code, { who: oauth.signinAs, challenge: q.code_challenge, redirect_uri: q.redirect_uri, client_id: q.client_id, resource: q.resource, scope: q.scope || "" });
      }
      for (const [k, v] of Object.entries(said)) back.searchParams.set(k, v);
      return res.writeHead(302, { location: back.href }).end();
    }
    if (u.pathname === "/token" && signs) {
      const b: Record<string, string> = Object.fromEntries(new URLSearchParams(body));
      const basic = /^Basic (.+)$/.exec(req.headers.authorization || "");
      if (basic) {
        const [id, secret] = Buffer.from(basic[1], "base64").toString().split(":").map(decodeURIComponent);
        Object.assign(b, { client_id: id, client_secret: secret, auth: "basic" });
      }
      oauth.seen.push(b);
      const client = oauth.clients.get(b.client_id);
      if (client?.secret && client.secret !== b.client_secret) return json(401, { error: "invalid_client", error_description: "The client secret is wrong." });
      if (b.grant_type === "authorization_code") {
        const c = oauth.codes.get(b.code);
        oauth.codes.delete(b.code);
        const ok = c && c.client_id === b.client_id && c.redirect_uri === b.redirect_uri && c.resource === b.resource && crypto.createHash("sha256").update(b.code_verifier || "").digest("base64url") === c.challenge;
        return ok ? json(200, { ...give(c.who, b.client_id, c.scope), scope: c.scope }) : json(400, { error: "invalid_grant" });
      }
      const again = oauth.used.get(b.refresh_token);
      if (again) signOut(again);
      const r = oauth.refresh.get(b.refresh_token);
      if (!r || r.client_id !== b.client_id) return json(400, { error: "invalid_grant" });
      oauth.refresh.delete(b.refresh_token);
      oauth.used.set(b.refresh_token, r.family);
      return json(200, give(r.who, b.client_id, r.scope, r.family));
    }
    if (u.pathname !== "/mcp") return res.writeHead(404, { "content-type": "text/html" }).end("<!doctype html><h1>Not here</h1>");
    if (req.method !== "POST") return res.writeHead(405).end();
    // ---------- MCP ----------
    const msg = JSON.parse(body || "{}");
    const params = msg.params || {};
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || "")?.[1];
    const signed = bearer && oauth.access.get(bearer);
    const who = at.signin === "none" ? "anyone" : at.signin === "token" ? (bearer === "acme-token" ? "token" : null) : signed && signed.until > Date.now() ? signed.who : null;
    sent.push({ method: msg.method, params, headers: req.headers, who });
    const rpc = (status: number, code: number, message: string, data?: unknown) => json(status, { jsonrpc: "2.0", id: msg.id ?? null, error: { code, message, ...(data ? { data } : {}) } });
    if (!who && !(at.signin === "open" && msg.method !== "tools/call")) return json(401, { error: "invalid_token" }, { "www-authenticate": signs ? `Bearer resource_metadata="${url}/.well-known/oauth-protected-resource/mcp", scope="mail.read mail.send"` : "Bearer" });
    if (hold) await hold;
    const answer = (result: object, headers: Record<string, string> = {}) => {
      const whole = { jsonrpc: "2.0", id: msg.id, result };
      if (!at.events) return json(200, whole, headers);
      // The answer comes after a notice, in two pieces, and the stream stays open after it.
      res.writeHead(200, { "content-type": "text/event-stream", ...headers });
      const text = `: hello\n\nevent: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/message", params: {} })}\n\nevent: message\ndata: ${JSON.stringify(whole)}\n\n`;
      res.write(text.slice(0, -30));
      setTimeout(() => res.write(text.slice(-30)), 10);
    };
    const now = at.speaks !== "before" && !!params._meta;
    if (now) {
      const v = params._meta["io.modelcontextprotocol/protocolVersion"];
      if (req.headers["mcp-protocol-version"] !== v || req.headers["mcp-method"] !== msg.method) return rpc(400, -32020, "Header mismatch");
      if (v !== "2026-07-28") return rpc(400, -32022, "Unsupported protocol version", { supported: ["2026-07-28"] });
      if (msg.method === "server/discover") return answer({ resultType: "complete", supportedVersions: ["2026-07-28"], capabilities: { tools: {} }, _meta: { "io.modelcontextprotocol/serverInfo": { name: "acme", title: at.title, version: "1" } } });
    } else if (at.speaks === "now") return rpc(400, -32020, "Missing required header Mcp-Method");
    else {
      const session = String(req.headers["mcp-session-id"] || "");
      if (msg.method === "initialize") {
        const id: string = crypto.randomUUID();
        sessions.add(id);
        return answer({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "acme", title: at.title, version: "1" } }, { "mcp-session-id": id });
      }
      if (!session) return rpc(400, -32000, "Bad Request: Server not initialized");
      if (!sessions.has(session)) return rpc(404, -32001, "Session not found");
      if (msg.id == null) return res.writeHead(202).end();
    }
    if (msg.method === "tools/list") {
      const from = Number(params.cursor || 0);
      const list = tools.slice(from, from + at.page).map((t) => ({ name: t.name, ...(t.title ? { title: t.title } : {}), description: t.description || "", inputSchema: t.schema || { type: "object" }, ...(t.readOnly ? { annotations: { readOnlyHint: true } } : {}), _meta: t._meta }));
      return answer({ ...(now ? { resultType: "complete" } : {}), tools: list, ...(from + at.page < tools.length ? { nextCursor: String(from + at.page) } : {}) });
    }
    if (msg.method === "resources/read" && at.resource) return answer({ contents: [at.resource(params.uri)] });
    if (msg.method !== "tools/call") return rpc(now ? 404 : 200, -32601, "Method not found");
    const t = tools.find((x) => x.name === params.name);
    if (now && req.headers["mcp-name"] !== params.name) return rpc(400, -32020, "Header mismatch: Mcp-Name");
    if (!t) return rpc(200, -32602, `Unknown tool: ${params.name}`);
    // An argument its tool wants in a header too has to be there, and be the same.
    for (const [k, p] of Object.entries((t.schema?.properties || {}) as Record<string, Record<string, string>>)) {
      const h = p["x-mcp-header"];
      if (now && h && params.arguments?.[k] != null && req.headers[`mcp-param-${h.toLowerCase()}`] !== String(params.arguments[k])) return rpc(400, -32020, `Header mismatch: Mcp-Param-${h}`);
    }
    if (t.needs && !signed?.scope.split(" ").includes(t.needs)) return json(403, { error: "insufficient_scope" }, { "www-authenticate": `Bearer error="insufficient_scope", scope="${t.needs}"` });
    if (!params.requestState) calls.push({ tool: t.name, args: params.arguments || {}, who });
    if (t.fails) return rpc(200, -32000, t.fails);
    const out = t.run ? await t.run({ ...params.arguments, ...(params.requestState ? { requestState: params.requestState } : {}) }, who) : `${t.name} did it for ${who}`;
    answer(typeof out === "string" ? { ...(now ? { resultType: "complete" } : {}), content: [{ type: "text", text: out }] } : (out as object));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    mcp: `${url}/mcp`,
    host: url.slice(7),
    at,
    sent,
    calls,
    oauth,
    signOut,
    forgetSessions: () => sessions.clear(),
    set tools(list: FakeTool[]) {
      tools = list;
    },
    set down(status: number) {
      down = status;
    },
    set hold(p: Promise<unknown> | null) {
      hold = p;
    },
    // Every token it gave runs out now.
    expire: () => {
      for (const v of oauth.access.values()) v.until = 0;
    },
    close: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}
export type RemoteMcp = Awaited<ReturnType<typeof startRemoteMcp>>;

// A stand-in for agentbook-relay's part in signing in (its PROTOCOL.md, "MCP sign-ins"): agentbook's public document, a
// state that has the page's address sealed in it, and the way back to the page. The real one asks, the first time,
// whether the page is the person's.
export async function startConnectRelay() {
  const sealed = new Map<string, { origin: string; state: string }>();
  const server = http.createServer(async (q, s) => {
    const u = new URL(q.url, url);
    const json = (v: unknown) => s.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(v));
    if (u.pathname === "/.well-known/agentbook-relay") return json({ issuer: url, connect: { client_id: `${url}/connect/agentbook.json`, redirect_uri: `${url}/connect`, state: `${url}/connect/state` } });
    if (u.pathname === "/connect/agentbook.json") return json({ client_id: `${url}/connect/agentbook.json`, client_name: "agentbook", redirect_uris: [`${url}/connect`], token_endpoint_auth_method: "none" });
    if (u.pathname === "/connect/state") {
      let body = "";
      for await (const c of q) body += c;
      const state = token("s");
      sealed.set(state, JSON.parse(body));
      return json({ state });
    }
    const p = u.pathname === "/connect" && sealed.get(u.searchParams.get("state"));
    if (!p) return s.writeHead(400).end();
    const back = new URL("/api/connect/callback", p.origin);
    for (const [k, v] of u.searchParams) back.searchParams.set(k, k === "state" ? p.state : v);
    s.writeHead(302, { location: back.href }).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", () => r(null)));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, close: () => (server.close(), server.closeAllConnections()) };
}
