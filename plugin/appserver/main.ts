// The app server: the one program that answers on agentbook's public address for the apps you connect, Claude and
// ChatGPT (design/connected-apps.md). It's apart from agentbook, as the bot server is: agentbook-cli starts it under
// Node's permission model (../apart/spawn.ts), and it has nothing of agentbook's in it. It decides nothing: a sign-in, a
// token and a call each go to the page as one line of JSON (server/connected-apps.ts), which checks them and answers.
//
// Everything it answers, while sign-in is open or an app is connected (all of it a 404 otherwise):
//   GET  /.well-known/oauth-protected-resource[/mcp]   where to sign in (RFC 9728)
//   GET  /.well-known/oauth-authorization-server       how (RFC 8414)
//   GET  /authorize                                    an app's sign-in, while that's open: on to your agentbook
//   POST /token                                        a code, or a refresh token, for new tokens
//   POST /mcp                                          the MCP server (Streamable HTTP, answers as plain JSON)
//   anything else                                      404
//
//   node main.ts --dir <folder>

import http from "node:http";
import https from "node:https";
import { probed } from "../apart/probe.ts";
import { bodyOf, DIR, hear, mcp, nothing, over, say as sayIt, send, serve, take } from "../apart/serve.ts";
import { ANSWER_MS, APP_HOSTS, appOf, AT_ONCE, backOk, CALL_MAX, CALLS_A_MINUTE, CHALLENGE, FORM_MAX, hashToken, SIGNIN_MS } from "../shared/connected-apps/wire.ts";
import type { AccessToken, Answer, AppAsk, AppTool, FromAppServer, ToAppServer, TokenAsk } from "../shared/connected-apps/wire.ts";

const say = (m: FromAppServer) => sayIt(m);
await probed(DIR);

let tools: AppTool[] = [];
let instructions = "";
let version = "0";
let standins: Record<string, string> = {};
let base: string | null = null;
let signin = 0;
let apps = false;
let tokens = new Map<string, AccessToken>();

/* ---------- the page, on the pipe ---------- */

let nextId = 1;
const waiting = new Map<number, (a: Answer) => void>();
type Ask<T> = T extends { id: number } ? Omit<T, "id"> : never;
const ask = (m: Ask<AppAsk>, ms: number): Promise<Answer | null> =>
  new Promise((resolve) => {
    const id = nextId++;
    const done = (a: Answer | null) => {
      clearTimeout(timer);
      waiting.delete(id);
      resolve(a);
    };
    const timer = setTimeout(() => done(null), ms);
    waiting.set(id, done);
    say({ ...m, id } as AppAsk);
  });
hear<ToAppServer>((m) => {
  if (m.t === "start") {
    ({ tools, instructions, version } = m);
    standins = m.standins || {};
    serve(m.port, handle);
  } else if (m.t === "state") {
    ({ base, signin, apps } = m);
    tokens = new Map(m.tokens.map((t) => [t.hash, t]));
  } else if (m.t === "answer") waiting.get(m.id)?.(m);
});

/* ---------- signing in ---------- */

// An app's document about itself, at its client id: https, from the app's own host, never anywhere it sends us on to.
const DOC_MAX = 32 * 1024;
const DOC_MS = 5e3;
function documentAt(id: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const u = new URL(id);
    const at = standins[u.hostname] ? new URL(u.pathname, standins[u.hostname]) : u;
    const req = (at.protocol === "http:" ? http : https).get(at, { headers: { accept: "application/json", "user-agent": "agentbook" }, signal: AbortSignal.timeout(DOC_MS) }, (res) => {
      if (res.statusCode !== 200 || !/^application\/json\b/i.test(String(res.headers["content-type"] || ""))) {
        res.destroy();
        return reject(new Error(`answered ${res.statusCode}`));
      }
      const parts: Buffer[] = [];
      let n = 0;
      res.on("data", (b: Buffer) => {
        n += b.length;
        if (n > DOC_MAX) return void res.destroy(new Error("too big"));
        parts.push(b);
      });
      res.on("error", reject);
      res.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(parts).toString("utf8")));
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on("error", reject);
  });
}
// The addresses an app says its sign-ins come back to, for five minutes. Its document names itself, or it's not its.
const known = new Map<string, { at: number; back: string[] }>();
async function backsOf(id: string): Promise<string[] | null> {
  const had = known.get(id);
  if (had && Date.now() - had.at < 5 * 60e3) return had.back;
  try {
    const d = (await documentAt(id)) as { client_id?: unknown; redirect_uris?: unknown } | null;
    if (d?.client_id !== id || !Array.isArray(d.redirect_uris)) return null;
    const back = d.redirect_uris.filter((x): x is string => typeof x === "string");
    if (known.size >= 20) known.clear();
    known.set(id, { at: Date.now(), back });
    return back;
  } catch (e) {
    say({ t: "log", line: `couldn't read ${id.slice(0, 120)}: ${e.message}` });
    return null;
  }
}
// A field sent once, or null. One sent twice is refused (RFC 6749, 3.1).
class Twice extends Error {}
function once(q: URLSearchParams, name: string, most = 2000): string | null {
  const all = q.getAll(name);
  if (all.length > 1 || (all[0] && all[0].length > most)) throw new Twice(name);
  return all[0] || null;
}
const CLOSED = "Sign-in is closed. On agentbook, open Settings, Connected apps, and press Add.\n";
async function authorize(res: http.ServerResponse, q: URLSearchParams) {
  const no = (why: string, status = 400) => send(res, status, `${why}\n`);
  if (signin <= Date.now()) return send(res, 404, CLOSED);
  if (over("authorize", 20)) return no("Too many sign-ins. Try again in a minute.", 429);
  let f: Record<"client_id" | "redirect_uri" | "response_type" | "code_challenge" | "code_challenge_method" | "state" | "resource", string | null>;
  try {
    f = { client_id: once(q, "client_id"), redirect_uri: once(q, "redirect_uri"), response_type: once(q, "response_type"), code_challenge: once(q, "code_challenge"), code_challenge_method: once(q, "code_challenge_method"), state: once(q, "state", 4000), resource: once(q, "resource") };
  } catch {
    return no("That sign-in isn't one agentbook can read.");
  }
  // Until the app and the address to go back to are known good, nothing is sent back there.
  const app = f.client_id && appOf(f.client_id);
  if (!app) return no(`agentbook connects ${Object.values(APP_HOSTS).map((a) => a.name).join(" and ")}, and no other app.`);
  const backs = await backsOf(f.client_id!);
  if (!backs) return no(`Couldn't read ${app.name}'s client document. Try again in a minute.`, 502);
  if (!f.redirect_uri || !backs.includes(f.redirect_uri) || !backOk(app, f.redirect_uri)) return no(`That isn't an address of ${app.name}'s.`);
  const refuse = (error: string, why: string) => {
    const to = new URL(f.redirect_uri!);
    for (const [k, v] of Object.entries({ error, error_description: why, state: f.state, iss: base })) if (v) to.searchParams.set(k, v);
    redirect(res, to.href);
  };
  if (f.response_type !== "code") return refuse("unsupported_response_type", "Only response_type=code.");
  if (f.code_challenge_method !== "S256" || !CHALLENGE.test(f.code_challenge || "")) return refuse("invalid_request", "PKCE with S256 is required.");
  if (f.resource && f.resource !== `${base}/mcp`) return refuse("invalid_target", `The resource here is ${base}/mcp.`);
  const a = await ask({ t: "signin", client: f.client_id!, redirect: f.redirect_uri, challenge: f.code_challenge!, state: f.state }, SIGNIN_MS);
  if (!a?.to) return refuse(a ? "access_denied" : "temporarily_unavailable", a?.text || "agentbook didn't answer.");
  redirect(res, a.to);
}
const redirect = (res: http.ServerResponse, to: string) => send(res, 302, "", { location: to });

const TOKEN_FIELDS = ["grant_type", "code", "redirect_uri", "client_id", "code_verifier", "refresh_token", "resource"] as const;
async function token(req: http.IncomingMessage, res: http.ServerResponse) {
  const no = (status: number, error: string, why: string) => send(res, status, { error, error_description: why });
  if (!/^application\/x-www-form-urlencoded\b/i.test(String(req.headers["content-type"] || ""))) return no(400, "invalid_request", "Send a form (application/x-www-form-urlencoded).");
  const q = new URLSearchParams(await bodyOf(req, FORM_MAX));
  const f: TokenAsk = {};
  try {
    for (const k of TOKEN_FIELDS) f[k] = once(q, k) ?? undefined;
  } catch {
    return no(400, "invalid_request", "Send each field once.");
  }
  const a = await ask({ t: "token", ask: f }, SIGNIN_MS);
  if (!a?.body) return no(503, "temporarily_unavailable", "agentbook didn't answer.");
  send(res, a.status || 200, a.body);
}

/* ---------- calls ---------- */

async function call(req: http.IncomingMessage, res: http.ServerResponse) {
  const sent = /^Bearer\s+(\S{1,200})\s*$/i.exec(String(req.headers.authorization || ""))?.[1];
  const t = sent ? tokens.get(hashToken(sent)) : null;
  if (!t || t.until <= Date.now()) {
    // Always a 401, and at once, however many come: an app gets its next token on one, so strangers' wrong tokens may
    // not change the answer to an app's that ran out. Guessing one takes forever anyway (32 random bytes).
    const why = sent ? `, error="invalid_token"` : "";
    return send(res, 401, { error: "Sign in first." }, { "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp"${why}` });
  }
  if (over(t.app, CALLS_A_MINUTE)) return send(res, 429, { error: `That's more than ${CALLS_A_MINUTE} calls in a minute. Wait a minute, then go on.` }, { "retry-after": "60" });
  if (!take(t.app, AT_ONCE, res)) return send(res, 429, { error: "That's too many at once. Wait for one to finish, then go on." });
  return mcp(req, res, CALL_MAX, {
    tools,
    instructions,
    version,
    async call(tool, args) {
      const a = await ask({ t: "call", token: t.hash, tool, args }, ANSWER_MS);
      return { text: a?.text ?? "agentbook didn't answer in time. Try again in a minute.", error: !a || a.error };
    },
  });
}

/* ---------- what's where ---------- */

const resource = () => ({ resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ["header"], resource_name: "agentbook" });
const signinServer = () => ({
  issuer: base,
  authorization_endpoint: `${base}/authorize`,
  token_endpoint: `${base}/token`,
  response_types_supported: ["code"],
  response_modes_supported: ["query"],
  grant_types_supported: ["authorization_code", "refresh_token"],
  code_challenge_methods_supported: ["S256"],
  token_endpoint_auth_methods_supported: ["none"],
  client_id_metadata_document_supported: true,
  authorization_response_iss_parameter_supported: true,
});
// What a page in a browser sends with its requests: only these apps' own may call (MCP, "Security Warning").
function originOk(origin: string | undefined): boolean {
  if (!origin) return true;
  return origin === base || Object.values(APP_HOSTS).some((a) => a.back.some((h) => origin === `https://${h}`));
}
async function handle(req: http.IncomingMessage, res: http.ServerResponse, u: URL) {
  if (!base || !(apps || signin > Date.now())) return nothing(res);
  const at = u.pathname;
  const is = (method: string, ...paths: string[]) => req.method === method && paths.includes(at);
  if (is("GET", "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp")) return send(res, 200, resource());
  if (is("GET", "/.well-known/oauth-authorization-server")) return send(res, 200, signinServer());
  if (is("GET", "/authorize")) return authorize(res, u.searchParams);
  if (at !== "/mcp" && at !== "/token") return nothing(res);
  // An MCP client asks for a stream with GET, and to end its session with DELETE: there are neither.
  if (req.method !== "POST") return send(res, 405, "Not that way.\n", { allow: "POST" });
  if (!originOk(req.headers.origin)) return send(res, 403, { error: "agentbook doesn't take calls from that site." });
  return at === "/token" ? token(req, res) : call(req, res);
}
