// What's at an address someone adds on Connectors, and signing in to it (server/api/connect.ts), as MCP's July 2026
// authorization pages say. An MCP server that wants a sign-in names, in a document of its own, whose sign-in it takes
// (its issuer, often the server itself), and the issuer's document says where that is and how agentbook may ask:
//
// - with agentbook's public document (`doc`): its client ID is that document's address, on agentbook-relay;
// - registering itself there (`reg`), once per person and issuer;
// - with an app the person made there by hand (`hand`): Google, Slack, GitHub. Theirs is kept with the server it was
//   made for, and used again for another only when agentbook knows that one too, with the same issuer (Gmail's for
//   Google Calendar), or it's the same server's: any other that names Google's sign-in would get a Google token.
//
// The person signs in on the company's own page, with PKCE, and comes back with a code only this server can trade for
// their tokens. They come back by way of agentbook-relay (its PROTOCOL.md, "MCP sign-ins"), as companies send people only
// to the addresses an app names, and a page can be at any (a tailnet name, another port): the relay seals this page's
// address and the sign-in's state into the state the company gets, and opens it again when they're back. It never has
// the verifier, so the code is no use to it. With no relay, a page at https or localhost is an address of its own.
//
// A server that takes no sign-in may take a token someone pastes (`token`), or want nothing at all (`none`).

import crypto from "node:crypto";
import { mcpClient } from "../../plugin/shared/mcp-client.ts";
import type { McpError } from "../../plugin/shared/mcp-client.ts";
import { KNOWN_MCPS, OWN_MCPS, knownAt } from "../../plugin/shared/mcp-servers.ts";
import type { KnownMcp } from "../../plugin/shared/mcp-servers.ts";
import { SIGNIN_RELAY } from "../config.ts";
import { askText, mcpFetch, refusal, trusted } from "./mcp-fetch.ts";
import { relayNames } from "./relay-apps.ts";

const PATH = "/api/connect/callback";
const DOC_MS = 10e3;
const TOKEN_MS = 30e3;
// A refresh the issuer turned down for good: its person signs in again.
export const ENDED = "signed_out";

export type McpWay = "none" | "token" | "doc" | "reg" | "hand";
type Method = "none" | "post" | "basic"; // how a client says its secret to the issuer
// How a connector's server is signed in to, kept with the keys that gave it (connectors.ts): the access token, or the one
// that was pasted (api_key), the refresh token, and the app's secret (app_key). `ended`: when the server stopped taking
// them.
export interface McpSignin {
  way: McpWay;
  account: string | null;
  ended: string | null;
  issuer: string | null;
  token: string | null; // where tokens are traded
  resource: string | null;
  scopes: string[];
  client_id: string | null;
  method: Method;
  redirect_uri: string | null;
}
const EMPTY: McpSignin = { way: "none", account: null, ended: null, issuer: null, token: null, resource: null, scopes: [], client_id: null, method: "none", redirect_uri: null };
export const signinBy = (way: "none" | "token", account: string | null = null): McpSignin => ({ ...EMPTY, way, account });
const text = (v: unknown, max = 2000): string | null => (typeof v === "string" && v ? v.slice(0, max) : null);
const list = (v: unknown): string[] => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === "string" && !!x);
// One as it came (a row, another hub), checked; null when it isn't one.
export function signinOf(v: unknown): McpSignin | null {
  const o = v as Partial<McpSignin> | null;
  if (!o || typeof o !== "object" || !["none", "token", "doc", "reg", "hand"].includes(o.way)) return null;
  return { way: o.way, account: text(o.account, 200), ended: text(o.ended, 40), issuer: text(o.issuer), token: text(o.token), resource: text(o.resource), scopes: list(o.scopes).slice(0, 500), client_id: text(o.client_id), method: o.method === "post" || o.method === "basic" ? o.method : "none", redirect_uri: text(o.redirect_uri) };
}

const wrong = (status: number, message: string, more: Record<string, unknown> = {}) => Object.assign(new Error(message), { status, ...more });
const hostOf = (u: string) => new URL(u).host;

/* ---------- where a server signs people in ---------- */

// A server's sign-in, as its documents say: whose it is, where it is, what it takes, and what to ask it for.
export interface Found {
  resource: string;
  issuer: string;
  authorize: string;
  token: string;
  register: string | null;
  docs: boolean; // it takes agentbook's public document
  methods: string[];
  says_iss: boolean; // it says who it is as it sends someone back
  userinfo: string | null;
  scopes: string[];
  // Asked for on top, to know the account's name: left out if it won't have them.
  names: string[];
}
type Doc = Record<string, unknown>;

async function docAt(url: string): Promise<Doc | null> {
  try {
    const r = await askText(url, { headers: { accept: "application/json" }, timeout: DOC_MS });
    const v = r.status === 200 ? JSON.parse(r.text) : null;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Doc) : null;
  } catch {
    return null;
  }
}
// What a 401 says of the sign-in it wants: name="value" pairs.
export function challengeOf(header: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of String(header || "").matchAll(/([\w-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,"]+))/g)) out[m[1].toLowerCase()] ??= (m[2] ?? m[3]).replace(/\\(.)/g, "$1");
  return out;
}
const bare = (u: string) => u.replace(/\/+$/, "");
// A document is this server's own only when it says so: one that names another server's address would have someone's
// sign-in to that one sent here.
function names(resource: unknown, url: URL): resource is string {
  try {
    const r = new URL(String(resource));
    const path = bare(r.pathname);
    return r.origin === url.origin && (!path || url.pathname === path || url.pathname.startsWith(`${path}/`) || bare(url.pathname) === path);
  } catch {
    return false;
  }
}
const okEndpoint = (v: unknown): string | null => {
  try {
    return typeof v === "string" && !refusal(new URL(v)) ? v : null;
  } catch {
    return null;
  }
};

// `challenge`: what the server's 401 said, when it gave one. Null when it names no sign-in agentbook can use.
export async function findSignin(url: string, challenge: string | null, known: KnownMcp | null = knownAt(url)): Promise<Found | null> {
  const at = new URL(url);
  const said = challengeOf(challenge);
  const about = "/.well-known/oauth-protected-resource";
  const places = new Set([said.resource_metadata, `${at.origin}${about}${at.pathname === "/" ? "" : at.pathname}`, `${at.origin}${about}${bare(at.pathname)}`, `${at.origin}${about}`].filter((u) => okEndpoint(u)));
  let doc: Doc | null = null;
  for (const u of places) {
    const d = await docAt(u);
    if (d && names(d.resource, at)) {
      doc = d;
      break;
    }
  }
  // Atlassian's has none: it signs people in at its own address.
  const issuers = doc ? list(doc.authorization_servers) : [];
  if (!issuers.length && (doc || challenge !== null)) issuers.push(at.origin);
  for (const issuer of issuers.slice(0, 5)) {
    const m = await issuerDoc(issuer);
    const authorize = okEndpoint(m?.authorization_endpoint);
    const token = okEndpoint(m?.token_endpoint);
    if (!m || !authorize || !token) continue;
    if (!list(m.code_challenge_methods_supported).includes("S256")) throw wrong(400, `${hostOf(issuer)} has no PKCE, which agentbook signs in with.`);
    const has = list(m.scopes_supported);
    const wanted = known?.scopes || (said.scope ? said.scope.split(/\s+/).filter(Boolean) : list(doc?.scopes_supported));
    return {
      resource: doc ? String(doc.resource) : bare(url),
      issuer: String(m.issuer),
      authorize,
      token,
      register: okEndpoint(m.registration_endpoint),
      docs: m.client_id_metadata_document_supported === true,
      methods: list(m.token_endpoint_auth_methods_supported),
      says_iss: m.authorization_response_iss_parameter_supported === true,
      userinfo: okEndpoint(m.userinfo_endpoint),
      // Without it, some give no refresh token, and a sign-in ends within the hour.
      scopes: [...new Set([...wanted, ...(has.includes("offline_access") ? ["offline_access"] : [])])],
      names: has.includes("openid") && has.includes("email") ? ["openid", "email"].filter((s) => !wanted.includes(s)) : [],
    };
  }
  return null;
}
// An issuer's document, which has to say it's that issuer's.
async function issuerDoc(issuer: string): Promise<Doc | null> {
  if (!okEndpoint(issuer)) return null;
  const u = new URL(issuer);
  const path = bare(u.pathname);
  const places = [`${u.origin}/.well-known/oauth-authorization-server${path}`, `${u.origin}/.well-known/openid-configuration${path}`, ...(path ? [`${u.origin}${path}/.well-known/openid-configuration`] : [])];
  for (const p of places) {
    const d = await docAt(p);
    // Google's servers name it with a slash at the end, which its own document hasn't.
    if (d && typeof d.issuer === "string" && bare(d.issuer) === bare(issuer)) return d;
  }
  return null;
}

/* ---------- what's at an address ---------- */

export interface Looked {
  url: string;
  known: KnownMcp | null;
  title: string | null; // what it calls itself, when it says so to someone who isn't signed in
  wants: "nothing" | "signin" | "token";
  found: Found | null;
}
// An address as someone typed or pasted it.
export function addressOf(typed: string): URL {
  const t = typed.trim();
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    throw wrong(400, "Paste a web address.");
  }
  // (A word on its own is a name someone searched for, not an address.)
  if (!u.hostname || (!/[.:]/.test(u.hostname) && u.hostname !== "localhost" && !trusted(u))) throw wrong(400, "Paste a web address.");
  const why = refusal(u);
  if (why) throw wrong(400, why);
  u.hash = "";
  return u;
}
// Where one agentbook knows is: at its own address, unless `AGENTBOOK_GMAIL_MCP_URL` (and so on) names another, a gateway of
// yours or a test's stand-in.
export const placeOf = (k: KnownMcp): string => process.env[`AGENTBOOK_${k.id.toUpperCase()}_MCP_URL`] || k.url;
const knownHere = (url: string): KnownMcp | null => KNOWN_MCPS.find((k) => placeOf(k) === url) || knownAt(url);
// Ask it: who it is, and what it wants of someone who isn't signed in. One given by its host alone is looked for at
// /mcp too, where most are.
export async function lookAt(address: URL): Promise<Looked> {
  const known = knownHere(address.href);
  const places = known ? [placeOf(known)] : [address.href, ...(address.pathname === "/" && !address.search ? [new URL("/mcp", address).href] : [])];
  let first: Error | null = null;
  for (const url of places) {
    try {
      return await look(url, known);
    } catch (e) {
      first ||= e;
      if (e.status !== 404 && e.status !== 400) break;
    }
  }
  throw first;
}
async function look(url: string, known: KnownMcp | null): Promise<Looked> {
  const at = new URL(url);
  const where = `${at.host}${at.pathname === "/" ? "" : at.pathname}`;
  try {
    const t = await mcpClient({ name: at.host, url, fetch: mcpFetch }).hello();
    // Google's servers say hello to anyone, and want a sign-in for every call: what they name says so.
    const found = await findSignin(url, null, known);
    return { url, known, title: t.title, wants: found ? "signin" : "nothing", found };
  } catch (e) {
    const x = e as McpError;
    if (x.code === "unauthorized") {
      const found = await findSignin(url, x.challenge || "", known);
      return { url, known, title: null, wants: found ? "signin" : "token", found };
    }
    if (x.code === "not_mcp" && (x.type === "text/html" || x.status === 502)) throw wrong(400, `${where} is a web page, not an MCP server.`);
    if (x.code === "rpc" && x.rpc === undefined && x.status < 500) throw wrong(x.status === 404 ? 404 : 400, `No MCP server at ${where}.`);
    if (x.code === "unreachable" && x.status !== 403) throw wrong(502, /ENOTFOUND|EAI_AGAIN/.test(x.message) ? `No such address: ${at.host}.` : /ECONNREFUSED/.test(x.message) ? `${at.host} isn't answering.` : x.message);
    throw x.status ? x : wrong(502, x.message);
  }
}

/* ---------- where they come back to ---------- */

// The address the company sends someone back to, and how its state is made: the relay's, or this page's own. `origin`: where
// the page is, as its person's browser has it.
export interface Return {
  redirect_uri: string;
  document: string | null; // agentbook's public document, for `doc`
  seal: string | null; // the relay's, which makes the state
}
export async function returnTo(origin: string, relay = SIGNIN_RELAY): Promise<Return> {
  const named = (relay && ((await relayNames(relay))?.connect as { redirect_uri?: unknown; client_id?: unknown; state?: unknown } | undefined)) || null;
  const onRelay = (u: unknown) => {
    try {
      return typeof u === "string" && new URL(u).origin === new URL(relay).origin ? u : null;
    } catch {
      return null;
    }
  };
  const back = onRelay(named?.redirect_uri);
  const seal = onRelay(named?.state);
  if (back && seal) return { redirect_uri: back, document: onRelay(named.client_id), seal };
  const u = new URL(origin);
  if (u.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)) return { redirect_uri: `${u.origin}${PATH}`, document: null, seal: null };
  throw wrong(503, relay ? `${new URL(relay).host} isn't answering. Try again in a minute.` : "Open this page at https or localhost to sign in.");
}
// The state as the company gets it: the relay's, with this page's address and state sealed in it, or just the state.
async function sealed(to: Return, origin: string, state: string): Promise<string> {
  if (!to.seal) return state;
  const r = await askRelay(to.seal, { origin, state });
  if (typeof r.state !== "string" || !r.state) throw wrong(503, `${hostOf(to.seal)} didn't start the sign-in. Try again in a minute.`);
  return r.state;
}
// The relay is agentbook's own, at the address the server is set up with, so it may be anywhere (the tests' is here).
async function askRelay(url: string, body: unknown): Promise<Doc> {
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(DOC_MS) });
    const v = await r.json();
    if (r.ok && v && typeof v === "object") return v as Doc;
    throw new Error(`HTTP ${r.status}`);
  } catch {
    throw wrong(503, `${hostOf(url)} isn't answering. Try again in a minute.`);
  }
}

/* ---------- starting ---------- */

// What agentbook signs in as.
export interface Client {
  way: "doc" | "reg" | "hand";
  client_id: string;
  secret: string | null;
  method: Method;
  redirect_uri: string;
}
const NAME = "agentbook";
const SITE = "https://useagentbook.com";
const methodFor = (f: Found): Method => (!f.methods.length || f.methods.includes("client_secret_basic") ? "basic" : "post");
export const handClient = (f: Found, client_id: string, secret: string, redirect_uri: string): Client => ({ way: "hand", client_id, secret, method: f.methods.includes("client_secret_post") ? "post" : methodFor(f), redirect_uri });

// The client agentbook has there without its person making one, or null when there's no such way in. `kept`: the one it
// registered before, for the same address to come back to.
export async function ownClient(f: Found, to: Return, kept: Omit<Client, "way"> | null): Promise<Client | null> {
  if (f.docs && to.document) return { way: "doc", client_id: to.document, secret: null, method: "none", redirect_uri: to.redirect_uri };
  if (!f.register) return null;
  if (kept && kept.redirect_uri === to.redirect_uri) return { way: "reg", ...kept };
  const open = f.methods.includes("none") || !f.methods.length;
  const r = await askText(f.register, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ client_name: NAME, client_uri: SITE, redirect_uris: [to.redirect_uri], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: open ? "none" : f.methods.includes("client_secret_post") ? "client_secret_post" : "client_secret_basic", application_type: to.redirect_uri.startsWith("https:") ? "web" : "native" }),
    timeout: TOKEN_MS,
  }).catch((e) => {
    throw wrong(502, `Couldn't reach ${hostOf(f.register)}: ${e.message}`);
  });
  const d = parsed(r.text, r.type);
  const client_id = text(d.client_id);
  if (r.status >= 300 || !client_id) throw wrong(502, `${hostOf(f.issuer)} won't register agentbook: ${text(d.error_description, 300) || text(d.error, 100) || `HTTP ${r.status}`}`);
  const secret = text(d.client_secret, 4000);
  const says = text(d.token_endpoint_auth_method, 60);
  return { way: "reg", client_id, secret, method: !secret || says === "none" ? "none" : says === "client_secret_basic" || (!says && !open && !f.methods.includes("client_secret_post")) ? "basic" : "post", redirect_uri: to.redirect_uri };
}

// A server that asks for a sign-in to another company's: with one that didn't look which server it's for, that company's
// token would reach this one. One that signs in with an app made by hand (Google's, GitHub's) is its person's own
// business: they give it one of theirs, for that server (connect.ts).
export function stranger(url: string, f: Found): string | null {
  const k = [...KNOWN_MCPS, ...OWN_MCPS].find((x) => !x.app && x.id !== "github" && x.issuer === bare(f.issuer));
  return k && hostOf(k.url) !== hostOf(url) ? `${hostOf(url)} asks for your ${k.name} sign-in, so agentbook didn't connect.` : null;
}

export interface Started {
  url: string; // the company's page, for the person's browser
  state: string; // what they come back with
  verifier: string;
}
export async function start(f: Found, c: Client, to: Return, origin: string, { names: withNames = true, scopes = f.scopes }: { names?: boolean; scopes?: string[] } = {}): Promise<Started> {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const state = crypto.randomBytes(16).toString("hex");
  const ask = [...scopes, ...(withNames ? f.names : [])];
  const google = f.issuer === "https://accounts.google.com";
  const u = new URL(f.authorize);
  const q: Record<string, string> = {
    response_type: "code",
    client_id: c.client_id,
    redirect_uri: c.redirect_uri,
    state: await sealed(to, origin, state),
    code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: f.resource,
    ...(ask.length ? { scope: ask.join(" ") } : {}),
    // Google gives a refresh token only when it's asked this way.
    ...(google ? { access_type: "offline", prompt: "consent" } : ask.includes("offline_access") ? { prompt: "consent" } : {}),
  };
  for (const [k, v] of Object.entries(q)) u.searchParams.set(k, v);
  return { url: u.href, state, verifier };
}

/* ---------- tokens ---------- */

export interface McpTokens {
  access_token: string;
  refresh_token: string | null;
  expires_at: string | null;
  account: string | null;
  scopes: string[] | null;
}
function parsed(body: string, type: string): Doc {
  try {
    const v = JSON.parse(body);
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Doc;
  } catch {}
  return type === "application/x-www-form-urlencoded" ? Object.fromEntries(new URLSearchParams(body)) : {};
}
// The answers to a refresh that mean it's over, not that something went wrong: OAuth's, Slack's and GitHub's.
const OVER = new Set(["invalid_grant", "invalid_client", "unauthorized_client", "invalid_refresh_token", "bad_refresh_token", "token_revoked", "token_expired", "account_inactive"]);

async function trade(where: string, who: string, c: Pick<Client, "client_id" | "secret" | "method">, params: Record<string, string>): Promise<McpTokens> {
  const body = new URLSearchParams(params);
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
  if (c.method === "basic" && c.secret) headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(c.client_id)}:${encodeURIComponent(c.secret)}`).toString("base64")}`;
  else {
    body.set("client_id", c.client_id);
    if (c.secret && c.method !== "none") body.set("client_secret", c.secret);
  }
  const r = await askText(where, { method: "POST", headers, body: body.toString(), timeout: TOKEN_MS }).catch((e) => {
    throw wrong(502, e.name === "TimeoutError" || e.name === "AbortError" ? `${who} didn't answer in ${TOKEN_MS / 1000} s.` : `Couldn't reach ${who}: ${e.message}`);
  });
  const d = parsed(r.text, r.type);
  // Slack's come one level down when it's a person's, not an app's.
  const inner = d.authed_user as Doc | undefined;
  const at = d.access_token ? d : inner?.access_token ? inner : d;
  const access_token = text(at.access_token, 20000);
  if (r.status < 300 && access_token) {
    const lasts = Number(at.expires_in);
    return { access_token, refresh_token: text(at.refresh_token, 20000), expires_at: lasts > 0 ? new Date(Date.now() + lasts * 1000).toISOString() : null, account: accountIn(d), scopes: text(at.scope) ? String(at.scope).split(/[\s,]+/).filter(Boolean) : null };
  }
  const error = text(d.error, 100);
  throw wrong(502, `${who} said ${text(d.error_description, 300) || error || `HTTP ${r.status}`}`, { code: error && OVER.has(error) ? ENDED : error });
}

// The code someone came back with, for their tokens.
export const exchange = (f: Pick<Found, "token" | "resource" | "issuer">, c: Client, code: string, verifier: string): Promise<McpTokens> => trade(f.token, hostOf(f.issuer), c, { grant_type: "authorization_code", code, redirect_uri: c.redirect_uri, code_verifier: verifier, resource: f.resource });
// New tokens for old. Throws with code ENDED when there won't be any.
export async function refreshSignin(s: McpSignin, refresh_token: string, secret: string): Promise<McpTokens> {
  if (!s?.token || !s.client_id) throw wrong(400, "Sign in again.", { code: ENDED });
  return trade(s.token, hostOf(s.issuer || s.token), { client_id: s.client_id, secret: secret || null, method: s.method }, { grant_type: "refresh_token", refresh_token, ...(s.resource ? { resource: s.resource } : {}) });
}

// The account someone signed in as, as the issuer's answer names it: the person's email, or the workspace's name.
function accountIn(d: Doc): string | null {
  const of = (o: unknown, k: string) => (o && typeof o === "object" ? text((o as Doc)[k], 200) : null);
  const claims = claimsIn(d.id_token);
  return of(claims, "email") || text(d.email, 200) || text(d.workspace_name, 200) || of(d.team, "name") || of(d.workspace, "name") || of(d.organization, "name") || of(d.user, "email") || of(d.user, "name") || of(claims, "preferred_username") || of(claims, "name");
}
// An id token's own words. It came straight from the issuer over https, so its signature says nothing more.
function claimsIn(token: unknown): Doc | null {
  try {
    const v = JSON.parse(Buffer.from(String(token).split(".")[1], "base64url").toString("utf8"));
    return v && typeof v === "object" ? (v as Doc) : null;
  } catch {
    return null;
  }
}
// The same asked of the issuer, when its answer named nobody and it has somewhere to ask.
export async function whoIs(f: Pick<Found, "userinfo">, access_token: string): Promise<string | null> {
  if (!f.userinfo) return null;
  try {
    const r = await askText(f.userinfo, { headers: { accept: "application/json", authorization: `Bearer ${access_token}` }, timeout: DOC_MS });
    return r.status === 200 ? accountIn(parsed(r.text, r.type)) || text(parsed(r.text, r.type).preferred_username, 200) || text(parsed(r.text, r.type).name, 200) : null;
  } catch {
    return null;
  }
}

// What a connector keeps of a sign-in that worked.
export const signedInBy = (f: Found, c: Client, t: McpTokens): McpSignin => ({ way: c.way, account: t.account, ended: null, issuer: f.issuer, token: f.token, resource: f.resource, scopes: t.scopes || f.scopes, client_id: c.client_id, method: c.method, redirect_uri: c.redirect_uri });
// Whoever came back says they're from who they were sent to: MCP has an answer from anyone else turned down, unread.
export const fromIssuer = (f: Pick<Found, "issuer" | "says_iss">, iss: string | null): boolean => (iss ? iss === f.issuer : !f.says_iss);
// What someone needs to make an app there by hand: whose it is, and where, when agentbook knows.
export const appOf = (known: KnownMcp | null, f: Found): { of: string; get: string | null } => known?.app || { of: known?.name || hostOf(f.issuer), get: null };
