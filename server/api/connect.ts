// MCP servers on the Connectors page (integrations/mcp.ts, integrations/mcp-signin.ts): adding one, signing in to it on its
// company's own page, and what its panel shows and sets. Each is one person's own, as every connector is.
//
// Someone picks one agentbook knows or pastes an address. agentbook asks the address what it is, and then either connects
// at once (it wants no sign-in), sends them to sign in, or asks them for what it needs from them: a token, or the keys of an
// app they make at the company (Google, Slack), which that company's other servers use too (Gmail's app, Google Calendar).
// They come back to /api/connect/callback, by way of agentbook-relay, and what came of it is said once on Connectors
// (/api/connect/note).

import { uuidv7 } from "../../plugin/shared/ids.ts";
import { mcpClient } from "../../plugin/shared/mcp-client.ts";
import type { McpError } from "../../plugin/shared/mcp-client.ts";
import { KNOWN_MCPS, OWN_MCPS, freeName, knownMcp, mcpSlug, newMcp, onMachine } from "../../plugin/shared/mcp-servers.ts";
import type { KnownMcp, McpSwitch } from "../../plugin/shared/mcp-servers.ts";
import { SWITCHES } from "../../plugin/shared/apis.ts";
import { mcpFetch } from "../integrations/mcp-fetch.ts";
import { addressOf, appOf, exchange, fromIssuer, handClient, lookAt, ownClient, placeOf, returnTo, signedInBy, signinBy, start, stranger, whoIs } from "../integrations/mcp-signin.ts";
import type { Client, Found, McpSignin, Return } from "../integrations/mcp-signin.ts";
import type { McpConn } from "../integrations/connectors.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req } from "../core/http.ts";
import { isOwner, postRef } from "../core/refs.ts";
import { hubMachine } from "../core/machines.ts";
import { log, relay, state } from "../core/state.ts";
import { connectors, mcp, pushLive } from "../core/services.ts";
import { titleOf } from "./cli.ts";
import { connectorsMine } from "./connectors.ts";
import { originOf } from "./github.ts";
import { machineKey } from "./mcp-calls.ts";
import { callsEverywhere } from "./mesh.ts";

const WAIT_MS = 3600e3;
const AT_ONCE = 5; // sign-ins under way a person has
// A sign-in under way, until its company sends its person back: whose, which server and what for (`id`: one of theirs signed
// in to again), and what the code they come back with is traded with.
interface Pending {
  uid: string;
  by: string;
  id: string | null;
  url: string;
  known: KnownMcp | null;
  name: string;
  found: Found;
  client: Client;
  verifier: string;
  origin: string;
  to: Return;
  names: boolean; // it asked for the account's name too
  scopes: string[];
  at: number;
}
const signins = new Map<string, Pending>();
const notes = new Map<string, { note: string; id: string | null }>(); // uid -> what came of their sign-in, and the server when it's new

const wrong = (status: number, message: string) => Object.assign(new Error(message), { status });
// What a server is called before anyone names it: as agentbook knows it, or its address, as one it doesn't know could call
// itself anything.
const calledAt = (url: string, known: KnownMcp | null) => known?.name || new URL(url).host.replace(/^www\./, "");
// The name one new to a person gets: its own when it has one fit to show and no server agentbook knows is called that.
function nameFor(uid: string, url: string, known: KnownMcp | null, title: string | null): string {
  const own = !known && title && /[A-Z ]/.test(title) && ![...KNOWN_MCPS, ...OWN_MCPS].some((k) => mcpSlug(k.name) === mcpSlug(title) || k.id === mcpSlug(title)) ? title : null;
  return freeName(own || calledAt(url, known), connectors.mcps(uid).map((c) => c.name));
}
// What a server says once it's asked with a key: its own name. Throws `refused` when it doesn't take the key.
async function tryKey(url: string, name: string, key: string): Promise<string | null> {
  try {
    const client = mcpClient({ name, url, fetch: mcpFetch, headers: () => ({ authorization: `Bearer ${key}` }) });
    await client.tools();
    return (await client.hello()).title;
  } catch (e) {
    if ((e as McpError).code === "unauthorized" || (e as McpError).code === "forbidden") throw wrong(400, `${name} doesn't take that token.`);
    throw e;
  }
}
// A server kept as someone's: `id`, one of theirs signed in to again; or one of theirs at the same address, as the same
// account; or a new one.
function keep(p: Pick<Pending, "uid" | "by" | "id" | "url" | "known">, title: string | null, signin: McpSignin, keys: { api_key: string | null; refresh_token?: string | null; app_key?: string | null }, expires_at: string | null = null): { conn: McpConn; made: boolean } {
  const all = connectors.mcps(p.uid).filter((c) => c.kind === "mcp");
  const was = p.id ? all.find((c) => c.id === p.id) : all.find((c) => c.conf.url === p.url && (signin.way === "none" ? c.signin?.way === "none" : !!signin.account && c.account === signin.account));
  if (p.id && !was) throw wrong(404, "That connector was removed.");
  const id = was?.id || uuidv7();
  const conn = connectors.putMcp(p.uid, p.by, { id, name: was?.name || nameFor(p.uid, p.url, p.known, title), mcp: was?.conf || newMcp(p.url, p.known?.id || null), signin, keys: { api_key: keys.api_key || "", refresh_token: keys.refresh_token || null, app_key: keys.app_key || "" }, expires_at });
  mcp.signedIn(p.uid, id);
  pushLive();
  return { conn, made: !was };
}

// ---------- adding one, and signing in ----------

async function begin(req: Req, b: Record<string, unknown>): Promise<Record<string, unknown>> {
  const uid = req.user.id;
  const cant = connectors.cantKeep();
  if (cant) throw wrong(503, cant);
  const was = b.id ? connectors.mcp(uid, str(b.id, 100)) : null;
  if (b.id && was?.kind !== "mcp") throw wrong(404, "No such connector.");
  const picked = b.server ? knownMcp(str(b.server, 40)) : null;
  if (b.server && !picked) throw wrong(404, `No connector named ${str(b.server, 40)}.`);
  // A program on each machine: there's no address to look at, and nobody to sign in to.
  const local = picked?.local ? picked : was && knownMcp(was.conf.server)?.local ? knownMcp(was.conf.server) : null;
  if (local) return { connector: view(keep({ uid, by: req.user.username, id: was?.id || null, url: local.url, known: local }, null, signinBy("none"), { api_key: null }).conn) };
  const address = was ? new URL(was.conf.url) : addressOf(picked ? placeOf(picked) : str(b.url, 2000));
  const at = await (async () => {
    // Linear and GitHub have connectors of their own, which their agents' tools come with.
    const own = OWN_MCPS.find((k) => new URL(k.url).host === address.host);
    return own ? { own: own.id } : lookAt(address);
  })();
  if ("own" in at) return { kind: at.own };
  const { url, known, found, wants } = at;
  const name = was?.name || calledAt(url, known);
  const one = { uid, by: req.user.username, id: was?.id || null, url, known };
  const token = str(b.token, 8000).trim();
  if (token) {
    const title = await tryKey(url, name, token);
    return { connector: view(keep(one, title, signinBy("token"), { api_key: token }).conn) };
  }
  if (wants === "nothing") return { connector: view(keep(one, at.title, signinBy("none"), { api_key: null }).conn) };
  if (wants === "token" || (was?.signin?.way === "token" && !b.client_id)) return { needs: "token", name };
  const not = known ? null : stranger(url, found);
  if (not) throw wrong(400, not);
  const origin = originOf(req);
  const to = await returnTo(origin);
  const client_id = str(b.client_id, 500).trim();
  const secret = str(b.client_secret, 2000).trim();
  let client: Client | null = null;
  if (client_id && secret) client = handClient(found, client_id, secret, to.redirect_uri);
  else {
    if (!known?.app) client = await ownClient(found, to, connectors.mcpApp(uid, found.issuer, "reg"));
    // The app they made there before: for this server, or, when agentbook knows whose this one is, for another with the
    // same sign-in (Gmail's, for Google Calendar). A server nobody knows can say it signs in with Google too, and would be
    // sent a Google token got with that app: it's used there only once its person gives it by hand.
    const made = client ? null : connectors.mcpApp(uid, found.issuer, "hand", known ? null : url);
    if (made?.redirect_uri === to.redirect_uri) client = { way: "hand", ...made };
    if (!client) return { needs: "app", name, ...appOf(known, found), redirect: to.redirect_uri, token: !known?.app };
  }
  // Signing in again: what it had, and what the server has asked for since.
  const scopes = [...new Set([...found.scopes, ...(was ? mcp.lacks(was.id) : [])])];
  return { url: await go({ ...one, name, found, client, origin, to, names: true, scopes }) };
}
// Off to the company's page: its address, and the sign-in kept until they're back.
async function go(p: Omit<Pending, "verifier" | "at">): Promise<string> {
  const s = await start(p.found, p.client, p.to, p.origin, { names: p.names, scopes: p.scopes });
  const theirs = [...signins].filter(([, v]) => v.uid === p.uid).sort((a, b) => b[1].at - a[1].at);
  for (const [k, v] of signins) if (Date.now() - v.at > WAIT_MS) signins.delete(k);
  for (const [k] of theirs.slice(AT_ONCE - 1)) signins.delete(k);
  signins.set(s.state, { ...p, verifier: s.verifier, at: Date.now() });
  return s.url;
}
const view = (c: McpConn) => ({ id: c.id, kind: c.kind, name: c.name, account: c.account });

route("POST", "/api/connect", async (req, res) => {
  if (!connectorsMine(req, res)) return;
  try {
    ok(res, await begin(req, await readBody<Record<string, unknown>>(req)));
  } catch (e) {
    fail(res, e.status || 500, e.message);
  }
});

// Whether a request is someone back from a company's page in a browser that isn't signed in to agentbook (agentbook for
// Mac opens those pages in the browser). Whose sign-in it is can't be told there, so nothing is connected: they get the
// page, to sign in, and whoever started it hears why on Connectors.
const BACK = "/api/connect/callback";
export function backSignedOut(req: Req, url: URL): boolean {
  if (req.method !== "GET" || url.pathname !== BACK) return false;
  const s = signins.get(url.searchParams.get("state") || "");
  if (s) notes.set(s.uid, { note: `${s.name} isn't connected: the browser wasn't signed in to agentbook.`, id: null });
  return true;
}
// The company sends them back with a code and the state, or with why not: either way, back to Connectors.
route("GET", BACK, async (req, res, { query }) => {
  if (!connectorsMine(req, res)) return;
  const to = (location: string) => {
    res.writeHead(302, { location, "cache-control": "no-store" });
    res.end();
  };
  const back = (note: string, id: string | null = null) => {
    notes.set(req.user.id, { note, id });
    to("/#/connectors");
  };
  const key = String(query.get("state") || "");
  const s = signins.get(key);
  if (!s || s.uid !== req.user.id || Date.now() - s.at > WAIT_MS) return back("That sign-in is over an hour old, or didn't start here. Sign in again.");
  signins.delete(key);
  if (!fromIssuer(s.found, query.get("iss"))) return back(`${s.name} isn't connected: the answer didn't come from ${new URL(s.found.issuer).host}.`);
  const error = query.get("error");
  try {
    // One that won't tell the account's name to agentbook: signed in to without.
    if (error === "invalid_scope" && s.names && s.found.names.length) return to(await go({ ...s, names: false }));
    if (error) return back(error === "access_denied" ? `${s.name} isn't connected: you pressed Deny.` : `${s.name} isn't connected: ${str(query.get("error_description") || error, 300)}`);
    const t = await exchange(s.found, s.client, str(query.get("code"), 4000), s.verifier);
    t.account ||= await whoIs(s.found, t.access_token);
    // What it calls itself, for one agentbook doesn't know; and that it takes what its sign-in gave.
    const title = s.known || s.id ? null : await tryKey(s.url, s.name, t.access_token).catch(() => null);
    const { conn, made } = keep(s, title, signedInBy(s.found, s.client, t), { api_key: t.access_token, refresh_token: t.refresh_token, app_key: s.client.secret }, t.expires_at);
    if (made) back(`${conn.name} connected${conn.account ? ` as ${conn.account}` : ""}.`, conn.id);
    else back(`Signed in to ${conn.name}.`);
  } catch (e) {
    log(`mcp: ${s.name}: sign-in: ${e.message}`);
    back(`${s.name} isn't connected: ${e.message}`);
  }
});
// Said once: what came of it, and a new server's id, whose panel opens.
route("GET", "/api/connect/note", (req, res) => {
  if (!connectorsMine(req, res)) return;
  const n = notes.get(req.user.id);
  notes.delete(req.user.id);
  ok(res, { note: n?.note || null, id: n?.id || null });
});

// ---------- its panel ----------

// One of theirs: the account, what agents may do there, tool by tool, and in which workspaces and on which machines.
// `fresh=1`: once its tools are as the server has them now.
route("GET", "/api/connect/:id", async (req, res, { params, query }) => {
  if (!connectorsMine(req, res)) return;
  const v = await mcp.view(req.user.id, params.id, { fresh: query.get("fresh") === "1" });
  if (!v) return fail(res, 404, "No such connector.");
  const { leave_out, machines: _, ...rest } = v;
  const conf = connectors.mcp(req.user.id, params.id).conf;
  const seen = new Set<string>();
  ok(res, {
    server: {
      ...rest,
      workspaces: Object.values(state.workspaces).filter((w) => w.owner === req.user.id).map((w) => ({ id: w.id, name: w.name, on: !leave_out.includes(w.id) })).sort((a, b) => a.name.localeCompare(b.name)),
      machines: [...relay.devices.values()].filter((D) => isOwner(req, D) && !seen.has(machineKey(D)) && seen.add(machineKey(D))).map((D) => ({ id: machineKey(D), name: D.name, hub: hubMachine(D), on: onMachine(conf, machineKey(D), hubMachine(D)) })).sort((a, b) => Number(b.hub) - Number(a.hub) || a.name.localeCompare(b.name)),
    },
  });
});
const switchIn = (v: unknown): McpSwitch | null => (SWITCHES.includes(v as McpSwitch) ? (v as McpSwitch) : null);
// One thing of it set: Reads or Changes, a tool, a workspace, a machine, or its name.
route("POST", "/api/connect/:id", async (req, res, { params }) => {
  if (!connectorsMine(req, res)) return;
  const b = await readBody<Record<string, unknown>>(req);
  const uid = req.user.id;
  try {
    for (const group of ["reads", "changes"] as const) {
      const is = switchIn(b[group]);
      if (b[group] !== undefined && !is) throw wrong(400, "On, Ask first or Off.");
      if (is) mcp.set(uid, params.id, { group, is });
    }
    if (b.tool !== undefined) {
      const is = switchIn(b.to);
      if (!is) throw wrong(400, "On, Ask first or Off.");
      mcp.set(uid, params.id, { tool: str(b.tool, 200), is });
    }
    if (b.workspace !== undefined) {
      const w = state.workspaces[str(b.workspace, 100)];
      if (w?.owner !== uid) throw wrong(404, "No such workspace.");
      mcp.set(uid, params.id, { workspace: w.id, on: !!b.on });
    }
    if (b.machine !== undefined) {
      const D = [...relay.devices.values()].find((d) => isOwner(req, d) && machineKey(d) === b.machine);
      if (!D) throw wrong(404, "No such machine.");
      mcp.set(uid, params.id, { machine: machineKey(D), on: !!b.on, hub: hubMachine(D) });
    }
    if (b.name !== undefined) connectors.nameMcp(uid, params.id, str(b.name, 200));
    pushLive();
    ok(res);
  } catch (e) {
    fail(res, e.status || 500, e.message);
  }
});
// Its calls in the last 30 days, on every one of your hubs, each with its thread's title, and how many today.
route("GET", "/api/connect/:id/log", async (req, res, { params }) => {
  if (!connectorsMine(req, res)) return;
  if (!connectors.mcp(req.user.id, params.id)) return fail(res, 404, "No such connector.");
  const { calls, today } = await callsEverywhere(req.user.id, params.id);
  const titles = new Map<string, string | null>();
  const titled = (id: string | null) => {
    if (id && !titles.has(id)) titles.set(id, ((p) => (p && isOwner(req, p.D) ? titleOf(p.s) : null))(postRef(id)));
    return id ? titles.get(id) : null;
  };
  ok(res, { calls: calls.map((c) => ({ ...c, thread: titled(c.post) })), today });
});
