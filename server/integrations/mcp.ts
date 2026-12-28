// What a person's agents do with the MCP servers on their Connectors page (ab_mcp, through agentbook-cli and api/cli.ts):
// which tools a thread may use, a call to one, and the log of them. The server is asked from here, with the sign-in
// kept here (connectors.ts), so no machine but a hub ever has it.
//
// Every call goes by the same rules, in this order: the server is one of the person's, for this machine and the
// thread's workspace; the tool is there, and isn't Off; a thread in Plan mode only reads; and one at Ask first runs once
// its person said yes to that very call (its arguments are in the question's key). These switches are the only check
// there is: agentbook's own tools run without their agent asking.
//
// What a tool says it does decides nothing. Whether it's one of the server's Reads does, and that takes the server's
// mark now and as this page first saw the tool (storage/mcp.ts), so a server can't turn a change into a read later.
//
// A call's arguments and its answer pass through and aren't kept: the log says when, which thread, which tool, how long
// and how it ended.
//
// One that's a program (Browser MCP: plugin/shared/mcp-local.ts) isn't asked from here, as this server starts none. The
// rules are the same, and then the call goes back to the thread's machine to be made there, which says how it ended.

import crypto from "node:crypto";
import { answerPieces } from "../../plugin/shared/mcp-answer.ts";
import { APP_CALL_BYTES, type McpAppCall } from "../../plugin/shared/mcp-apps.ts";
import { AppError, appResource, isObject, MAX_RESULT, size, toolResult, validUri } from "../../plugin/shared/mcp-app-resource.ts";
import { mcpClient } from "../../plugin/shared/mcp-client.ts";
import type { McpAnswer, McpClient, McpError } from "../../plugin/shared/mcp-client.ts";
import { LOCAL_LOST_MS, localMcp } from "../../plugin/shared/mcp-local.ts";
import type { LocalEnd } from "../../plugin/shared/mcp-local.ts";
import { isApart, mcpNamed, mcpSlug, onMachine, setMachine, setTool, toolSwitch } from "../../plugin/shared/mcp-servers.ts";
import type { McpCall, McpMark, McpReply, McpServerListed, McpSwitch, McpToolListed } from "../../plugin/shared/mcp-servers.ts";
import { canonical } from "../../plugin/shared/signed.ts";
import type { Storage } from "../../plugin/shared/storage.ts";
import { uuidv7 } from "../../plugin/shared/ids.ts";
import { McpTables } from "../storage/mcp.ts";
import type { McpCallRow, McpOutcome, McpToolRow } from "../storage/mcp.ts";
import type { McpConn, createConnectors } from "./connectors.ts";
import { mcpFetch } from "./mcp-fetch.ts";
import { challengeOf } from "./mcp-signin.ts";

// Who's asking: the thread (the page's id for it) and its agent, the workspaces it works in (their ids), the machine
// it's on (its id on the account) and whether that's one of your hubs, and whether it's in Plan mode.
export interface McpAsker {
  post: string | null;
  agent: string | null;
  workspaces: string[];
  machine: string;
  hub: boolean;
  plan: boolean;
}
export interface McpCallReq {
  server: string;
  tool: string;
  args: Record<string, unknown>;
  // The Ask first question that was answered yes, for this call (agentbook-cli checks the answer): its key, and the id it
  // carries of the call it was asked for.
  approved?: string | null;
  asked?: string | null;
  // The programs the thread's machine runs for it, by id: none for an agent that isn't on it, null from an agentbook-cli
  // that runs none.
  runs?: string[] | null;
}
export interface McpHost {
  connectors: ReturnType<typeof createConnectors>;
  storage: Storage;
  // A workspace's name, for an agent told it's left out; and what the question a thread asked for that call came to
  // (null: closed without an answer, or gone).
  workspace: (id: string) => string | null;
  answered: (post: string, call: string) => "yes" | "no" | "open" | null;
  log: (line: string) => void;
}
// A tool of a server's, as the page shows it.
export interface McpToolView extends McpMark {
  title: string | null;
  does: string;
  switch: McpSwitch;
  apart: boolean; // set apart from its group
  changed: boolean; // what it says it does changed lately
}

const AT_ONCE = 4;
export const DAY_MAX = Number(process.env.AGENTBOOK_MCP_DAY_MAX || 1000);
const KEEP_MS = 30 * 86400e3;
const FRESH_MS = 10 * 60e3; // a list this old is asked for again before a call
const SEEN_MS = 60e3; // and one this old when its person looks at it
const AGAIN_MS = 5e3; // but not twice in this long
const CHANGED_MS = 7 * 86400e3;
const ASKED_MAX = 6000; // characters of a call's arguments a question shows
const FULL_MAX = 8; // tools a search shows whole
const err = (status: number, message: string, more: Record<string, unknown> = {}) => Object.assign(new Error(message), { status, ...more });
const today = () => new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
const isRead = (r: Pick<McpToolRow, "reads" | "first">) => !!r.reads && !!r.first;
const markOf = (r: McpToolRow): McpMark => ({ name: r.name, reads: isRead(r) });
const anyOn = (c: McpConn) => c.conf.reads !== "off" || c.conf.changes !== "off" || Object.values(c.conf.tools).some((x) => x !== "off");

// A call's arguments as a question shows them: all of them, long text cut once it's too much to show.
function shownArgs(args: Record<string, unknown>): { args: Record<string, unknown>; more: number } {
  let left = ASKED_MAX;
  let more = 0;
  const cut = (v: unknown, deep: number): unknown => {
    if (typeof v === "string") {
      const take = Math.max(0, Math.min(v.length, left));
      left -= take;
      more += v.length - take;
      return take < v.length ? `${v.slice(0, take)}…` : v;
    }
    if (!v || typeof v !== "object") {
      left -= 8;
      return v;
    }
    const s = JSON.stringify(v);
    if (deep > 8) return cut(s, 0);
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      for (const [i, x] of v.entries()) {
        if (left <= 0) {
          more += JSON.stringify(v.slice(i)).length;
          break;
        }
        out.push(cut(x, deep + 1));
      }
      return out;
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      left -= k.length;
      if (left <= 0) more += JSON.stringify(x ?? null).length + k.length;
      else out[k] = cut(x, deep + 1);
    }
    return out;
  };
  return { args: cut(args, 0) as Record<string, unknown>, more };
}
const firstSentence = (s: string) => {
  const line = s.replace(/\s+/g, " ").trim();
  const end = line.search(/[.!?](\s|$)/);
  const one = end > 0 ? line.slice(0, end + 1) : line;
  return one.length > 160 ? `${one.slice(0, 159)}…` : one;
};
export function createMcp({ connectors, storage, workspace, answered, log }: McpHost) {
  const tables = storage.use(McpTables);
  const clients = new Map<string, { url: string; client: McpClient; key: string | null }>();
  const looking = new Map<string, Promise<void>>();
  // Why a server's tools couldn't be listed last time, and when it was asked.
  const looked = new Map<string, { at: number; error: string | null }>();
  // What a server wants signed in for that the sign-in it has doesn't cover, as it last said.
  const lacking = new Map<string, string[]>();
  const busy = new Map<string, number>();
  const waiting = new Map<string, (() => void)[]>();

  // A few calls at a time per server; the rest wait their turn.
  async function turn<T>(id: string, fn: () => Promise<T>): Promise<T> {
    while ((busy.get(id) || 0) >= AT_ONCE) await new Promise<void>((r) => (waiting.get(id) || waiting.set(id, []).get(id)).push(r));
    busy.set(id, (busy.get(id) || 0) + 1);
    try {
      return await fn();
    } finally {
      busy.set(id, busy.get(id) - 1);
      waiting.get(id)?.shift()?.();
    }
  }

  /* ---------- asking a server ---------- */

  // One client a server, kept between calls: it knows by then how the server talks. Each request takes the key of the
  // moment.
  function clientOf(c: McpConn, key: string | null): McpClient {
    let had = clients.get(c.id);
    if (!had || had.url !== c.conf.url) {
      const one = { url: c.conf.url, key, client: null as McpClient };
      one.client = mcpClient({ name: c.name, url: c.conf.url, apps: true, fetch: mcpFetch, headers: () => (one.key ? { authorization: `Bearer ${one.key}` } : {}) });
      clients.set(c.id, (had = one));
    }
    had.key = key;
    return had.client;
  }
  // A request to a server, signed in: with new keys, once, when it turns down the ones there are.
  async function asked<T>(uid: string, c: McpConn, fn: (client: McpClient) => Promise<T>): Promise<T> {
    const key = await connectors.mcpKey(uid, c.id);
    try {
      return await fn(clientOf(c, key));
    } catch (e) {
      const x = e as McpError;
      if (x.code === "forbidden") {
        const said = challengeOf(x.challenge);
        if (said.error === "insufficient_scope" && c.kind === "mcp") {
          lacking.set(c.id, (said.scope || "").split(/\s+/).filter(Boolean));
          throw err(403, `${c.name}'s sign-in doesn't cover that. Its owner signs in again on the Connectors page, for the access ${c.name} asks for.`);
        }
      }
      if (x.code !== "unauthorized") throw e;
      const next = await connectors.mcpKey(uid, c.id, key ?? "");
      if (next === key) throw err(502, `${c.name}'s MCP server doesn't take this connector's key.`, { refused: true });
      return await fn(clientOf(c, next));
    }
  }

  /* ---------- its tools ---------- */

  // A server's tools, asked for: what each was first seen as stays.
  async function listed(uid: string, c: McpConn): Promise<void> {
    try {
      const local = localMcp(c.server);
      const [list, talk] = local ? [local.tools, { title: local.name }] : await asked(uid, c, async (client) => [await client.tools(), await client.hello()] as const);
      const at = new Date().toISOString();
      const was = new Map(tables.tools(c.id).map((r) => [r.name, r]));
      const names = new Set(list.map((t) => t.name));
      const rows = list.map((t, ord): McpToolRow => {
        const w = was.get(t.name);
        return { connector: c.id, name: t.name, title: t.title || null, does: t.description, takes: JSON.stringify(t.schema), reads: Number(t.readOnly), first: w ? w.first : Number(t.readOnly), changed: w && w.does !== t.description ? at : w?.changed || null, ord, gone: 0, ui: t.ui };
      });
      tables.setTools(c.id, at, talk.title, [...rows, ...[...was.values()].filter((r) => !names.has(r.name)).map((r) => ({ ...r, gone: 1 }))]);
      looked.set(c.id, { at: Date.now(), error: null });
    } catch (e) {
      looked.set(c.id, { at: Date.now(), error: e.message });
      throw e;
    }
  }
  // Coalesce simultaneous requests. An app needs a current descriptor before releasing
  // the original result or executing a helper, even if the last list was seconds ago.
  function refresh(uid: string, c: McpConn): Promise<void> {
    if (!looking.has(c.id)) looking.set(c.id, listed(uid, c).finally(() => looking.delete(c.id)));
    return looking.get(c.id);
  }
  function look(uid: string, c: McpConn, old = 0): Promise<void> {
    const at = tables.list(c.id)?.at;
    if (at && Date.now() - Date.parse(at) < Math.max(old, AGAIN_MS)) return Promise.resolve();
    return refresh(uid, c);
  }
  const toolsOf = (c: McpConn) => tables.tools(c.id).filter((r) => !r.gone);
  const modelTools = (c: McpConn) => toolsOf(c).filter((r) => r.ui?.model !== false);
  // The one an agent named: as the server has it, or the only one that's the same but for its dashes and capitals.
  function toolNamed(rows: McpToolRow[], name: string): McpToolRow | null {
    const exact = rows.find((r) => r.name === name);
    if (exact) return exact;
    const slug = mcpSlug(name);
    const like = slug ? rows.filter((r) => mcpSlug(r.name) === slug) : [];
    return like.length === 1 ? like[0] : null;
  }
  // Tools that would do for one that isn't there: those with a word of its name.
  function near(rows: McpToolRow[], name: string): string[] {
    const words = mcpSlug(name).split("-").filter((w) => w.length > 2);
    return rows.map((r) => ({ name: r.name, n: words.filter((w) => mcpSlug(r.name).includes(w)).length })).filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 8).map((x) => x.name);
  }

  // The tool a call names, from the list as it is now: a mark that changed counts from the next call. A list that can't be
  // had leaves what there was, unless the sign-in ended; a tool that isn't in it is looked for in a new one.
  async function toolFor(uid: string, c: McpConn, name: string): Promise<McpToolRow> {
    await look(uid, c, FRESH_MS).catch((e) => {
      if (e.signed_out || !toolsOf(c).length) throw e;
    });
    let t = toolNamed(modelTools(c), name);
    if (!t) {
      await look(uid, c);
      t = toolNamed(modelTools(c), name);
    }
    if (t) return t;
    const like = near(modelTools(c), name);
    throw err(404, `${c.name} has no tool called "${name.slice(0, 200)}".${like.length ? ` Near: ${like.join(", ")}.` : ""}`);
  }

  /* ---------- who may use what ---------- */

  const leftOut = (c: McpConn, who: McpAsker) => who.workspaces.find((w) => c.conf.leave_out.includes(w)) || null;
  const forWho = (c: McpConn, who: McpAsker) => onMachine(c.conf, who.machine, who.hub) && !leftOut(c, who);
  // The servers a thread may use: one with every tool Off isn't.
  const mine = (uid: string, who: McpAsker) => connectors.mcps(uid).filter((c) => forWho(c, who) && anyOn(c));
  function serverFor(uid: string, who: McpAsker, ref: string): McpConn {
    const c = mcpNamed(mine(uid, who), ref);
    if (c) return c;
    const any = mcpNamed(connectors.mcps(uid), ref);
    const out = any && leftOut(any, who);
    const others = mine(uid, who).map((x) => x.name);
    if (!any) throw err(404, `No MCP server called "${ref}" on the person's Connectors page. ${others.length ? `There: ${others.join(", ")}.` : "There are none."}`);
    if (out) throw err(403, `${any.name} leaves the workspace ${workspace(out) || out} out, so threads there can't use it.`);
    if (!onMachine(any.conf, who.machine, who.hub)) throw err(403, `${any.name} isn't on for this machine. Its owner ticks the machine on the Connectors page.`);
    throw err(403, `Every tool of ${any.name}'s is off. Its owner switches them on on the Connectors page.`);
  }
  // What a thread may do with a tool: in Plan mode, what changes something is out.
  const forThread = (c: McpConn, who: McpAsker, r: McpToolRow): McpSwitch => (who.plan && !isRead(r) ? "off" : toolSwitch(c.conf, markOf(r)));

  /* ---------- what an agent sees ---------- */

  const brief = (c: McpConn, who: McpAsker, r: McpToolRow): McpToolListed => ({ tool: r.name, does: firstSentence(r.does || r.title || ""), ...(forThread(c, who, r) === "ask" ? { asks: true as const } : {}) });
  const whole = (c: McpConn, who: McpAsker, r: McpToolRow): McpToolListed => ({ ...brief(c, who, r), does: r.does || r.title || "", takes: JSON.parse(r.takes) });
  const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  // How well a tool answers a search: a word in its name counts for more than one in what it says it does.
  function score(c: McpConn, r: McpToolRow, want: string[]): number {
    const name = `${r.name} ${r.title || ""}`.toLowerCase();
    const does = r.does.toLowerCase();
    const server = c.name.toLowerCase();
    return want.reduce((n, w) => n + (name.includes(w) ? 4 : 0) + (does.includes(w) ? 1 : 0) + (server.includes(w) ? 2 : 0), 0);
  }
  // The servers a thread may use and their tools: each tool's name and what it does in a sentence. With a tool named,
  // or `search` (words), only those, with all each says of itself and what it takes. One that can't be used now (signed
  // out) says why, in place of its tools. Throws when there's none of that name.
  async function list(uid: string, who: McpAsker, { server = null, tool = null, search = null }: { server?: string | null; tool?: string | null; search?: string | null } = {}): Promise<{ servers: McpServerListed[] }> {
    const some = server ? [serverFor(uid, who, server)] : mine(uid, who);
    // Lists not there yet, or old, are asked for first; one that fails leaves what there was.
    await Promise.all(some.filter((c) => !c.why).map((c) => look(uid, c, FRESH_MS).catch(() => {})));
    const now = some.map((c) => connectors.mcp(uid, c.id)).filter(Boolean);
    const rows = new Map(now.map((c) => [c.id, modelTools(c).filter((r) => forThread(c, who, r) !== "off")]));
    const about = (c: McpConn) => ({ server: c.name, account: c.account, ...(c.why || (!rows.get(c.id).length && looked.get(c.id)?.error) ? { why: c.why || looked.get(c.id).error } : {}) });
    if (tool) {
      const found = now.map((c) => ({ c, r: toolNamed(rows.get(c.id), tool) })).filter((x) => x.r);
      if (!found.length) {
        const like = now.flatMap((c) => near(rows.get(c.id), tool).map((n) => `${c.name} ${n}`)).slice(0, 8);
        throw err(404, `No tool called "${tool}"${server ? ` on ${now[0]?.name || server}` : ""}.${like.length ? ` Near: ${like.join(", ")}.` : ""}`);
      }
      return { servers: found.map(({ c, r }) => (c.why ? { ...about(c), tools: [] } : { ...about(c), tools: [whole(c, who, r)], more: rows.get(c.id).length - 1 })) };
    }
    const want = search ? [...new Set(words(search))] : [];
    if (!want.length) return { servers: now.map((c) => ({ ...about(c), tools: c.why ? [] : rows.get(c.id).map((r) => brief(c, who, r)) })) };
    const hits = now.flatMap((c) => rows.get(c.id).map((r) => ({ c, r, n: score(c, r, want) }))).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
    const best = hits.slice(0, 24).map((x, i) => ({ ...x, i }));
    const from = now.filter((c) => best.some((x) => x.c === c)).sort((a, b) => best.findIndex((x) => x.c === a) - best.findIndex((x) => x.c === b));
    return { servers: from.map((c) => (c.why ? { ...about(c), tools: [] } : { ...about(c), tools: best.filter((x) => x.c === c).map((x) => (x.i < FULL_MAX ? whole : brief)(c, who, x.r)), more: rows.get(c.id).length - best.filter((x) => x.c === c).length })) };
  }

  /* ---------- a call ---------- */

  // The key a yes to Ask first carries: the server, the tool and what the call sends, hashed, so it's for that call only.
  const keyFor = (c: McpConn, tool: string, args: Record<string, unknown>) => `mcp:${crypto.createHash("sha256").update(`${c.id}\0${tool}\0${canonical(args)}`).digest("hex").slice(0, 32)}`;

  // Bind the call to the view and account originally advertised. A new account or a changed URI
  // must never receive a previous tool result, even when the connector has kept the same name.
  const binding = (c: McpConn, t: McpToolRow) => crypto.createHash("sha256").update(JSON.stringify([c.id, c.conf.url, c.account, t.name, t.ui?.uri, t.ui?.provider])).digest("hex");

  // Only app() below supplies reviewed, after an owner command for the exact call. Never read
  // an approval flag from a model request. Both paths share the same limits, switches and log.
  async function run(uid: string, who: McpAsker, req: McpCallReq, reviewed?: { connector: McpConn; tool: McpToolRow }): Promise<McpReply> {
    const c = reviewed?.connector ?? serverFor(uid, who, req.server);
    const args = req.args && typeof req.args === "object" && !Array.isArray(req.args) ? req.args : {};
    const note = (tool: string, outcome: McpOutcome, ms = 0, app: string | null = null): string => {
      const id = uuidv7();
      tables.addCall({ id, owner: uid, connector: c.id, at: new Date().toISOString(), tool, post: who.post, agent: who.agent, ms, outcome }, app);
      return id;
    };
    if (c.why) {
      if (c.signed_out) note(req.tool.slice(0, 200), "signed_out");
      throw err(409, c.why);
    }
    const t = reviewed?.tool ?? await toolFor(uid, c, req.tool).catch((e) => {
      if (e.signed_out) note(req.tool.slice(0, 200), "signed_out");
      throw err(e.status || 502, e.message);
    });
    const sw = toolSwitch(c.conf, markOf(t));
    if (sw === "off") {
      note(t.name, "off");
      throw err(403, `${t.name} is off on ${c.name}. Its owner switches it on on the Connectors page.`);
    }
    if (who.plan && !isRead(t)) throw err(403, `This thread is in Plan mode, where it only reads, and ${t.name} isn't one of ${c.name}'s read-only tools.`);
    const made = tables.made(c.id, today());
    const local = localMcp(c.server);
    if (local && !req.runs?.includes(local.id)) throw err(409, req.runs ? `${c.name} runs on the agent's own machine, and this thread's agent isn't on the machine agentbook has for it.` : `agentbook on this thread's machine is too old to run ${c.name}: its owner updates it there.`);
    if (made >= DAY_MAX) throw err(429, `${c.name} has had ${made.toLocaleString("en")} calls from here today, the most agentbook makes to a server in a day. There are more tomorrow.`);
    // The yes this call runs on, by its question's id for it: good for one call.
    let yes: string | null = null;
    if (sw === "ask" && !reviewed) {
      const key = keyFor(c, t.name, args);
      if (req.approved !== key) {
        const shown = shownArgs(args);
        return { server: c.name, tool: t.name, ask: { title: `Allow ${t.name} on ${c.name}?`, key, mcp: { call: note(t.name, "asked"), connector: c.id, name: c.name, server: c.server, account: c.account, tool: t.name, args: shown.args, ...(shown.more ? { more: shown.more } : {}) } } };
      }
      if (!req.asked) throw err(400, "approved is the id of the question ab_mcp asked for this call.");
      yes = req.asked;
      // (An id starts with its time, so they sort by it. Past the log's 30 days, whether it was used isn't known.)
      if (yes < uuidv7(Date.now() - KEEP_MS)) throw err(409, "That yes is over 30 days old. To make the call, call without approved: it asks again.");
      if (!tables.use({ id: yes, owner: uid, connector: c.id, at: new Date().toISOString(), tool: t.name, post: who.post, agent: who.agent })) throw err(409, "That yes was for one call, and it's been made. To make another, call without approved: it asks again.");
    }
    if (local) return { server: c.name, tool: t.name, run: { local: local.id, call: note(t.name, "sent") } };
    let started = Date.now();
    let out: McpAnswer;
    try {
      out = await turn(c.id, () => {
        started = Date.now();
        return asked(uid, c, (client) => client.call(t.name, args, { schema: JSON.parse(t.takes) }));
      });
    } catch (e) {
      const x = e as McpError & { signed_out?: boolean };
      note(t.name, x.signed_out ? "signed_out" : x.code === "timeout" ? "timeout" : "error", Date.now() - started);
      // Turned away before it ran (the sign-in, or too many at once): the yes still holds. Anything else, and it may have run.
      if (yes && (x.signed_out || [401, 403, 429].includes(x.status))) tables.unuse(yes);
      // Arguments it doesn't take: what it does take comes with that, for the next try.
      const takes = x.rpc === -32602 ? ` ${t.name} takes: ${t.takes.slice(0, 6000)}` : "";
      throw err(x.status && x.status >= 400 && x.status < 600 ? x.status : 502, `${x.message}${takes}`);
    }
    const ms = Date.now() - started;
    const opens = !reviewed && !out.isError && !!who.post && validUri(t.ui?.uri);
    const id = note(t.name, out.isError ? "failed" : "ok", ms, opens ? binding(c, t) : null);
    const reply: McpReply = { server: c.name, tool: t.name, ms };
    if (opens || reviewed) {
      const result = toolResult({ ...out, structuredContent: out.structured });
      if (size(result) <= MAX_RESULT) reply.app = { id, ...(t.title ? { title: t.title } : {}), result };
    }
    if (reviewed) return reply;
    return { ...reply, ...answerPieces(t.name, out), ...(out.isError ? { failed: true } : {}) };
  }

  // A shared connector's view, or an action the owner confirmed in the sandbox host. Resolve
  // everything from the logged call. Missing here can mean the call ran on the primary hub.
  async function app(uid: string, who: McpAsker, id: string, request?: McpAppCall) {
    const row = who.post && tables.appCall(uid, who.post, id);
    if (!row) return null;
    const original = () => {
      const c = connectors.mcp(uid, row.connector);
      if (!c || c.why || localMcp(c.server) || !forWho(c, who)) throw err(403, "The original connector is unavailable.");
      return c;
    };
    const first = original();
    await refresh(uid, first).catch(() => { throw err(502, "Couldn't check the connector's tools."); });
    const c = original();
    const rows = toolsOf(c).filter((r) => forThread(c, who, r) !== "off");
    const t = rows.find((r) => r.name === row.tool);
    if (!t?.ui?.model || !validUri(t.ui.uri) || binding(c, t) !== row.app) throw err(403, "The original app is no longer available.");
    const uri = t.ui.uri;
    const allowed = rows.filter((r) => r.ui?.app !== false && r.ui?.provider === t.ui.provider);
    if (request !== undefined) {
      const tool = allowed.find((r) => r.name === request?.name);
      if (!tool || !isObject(request.arguments) || size(request) > APP_CALL_BYTES) throw err(403, "The app cannot make the requested call.");
      const reply = await run(uid, who, { server: c.id, tool: tool.name, args: request.arguments }, { connector: c, tool })
        .catch((e) => { throw err(e.status || 502, "The connector call failed. Check the result before retrying."); });
      if (!reply.app) throw err(502, "The tool result exceeds 2 MB. Check before retrying.");
      return { result: reply.app.result };
    }
    try {
      const contents = await turn(c.id, () => asked(uid, c, (client) => client.appContents(uri)));
      return { view: {
        ...appResource(contents, uri),
        tool: { name: t.name, ...(t.title ? { title: t.title } : {}), inputSchema: JSON.parse(t.takes), _meta: { ui: { resourceUri: uri } } },
        tools: allowed.map((r) => r.name),
      } };
    } catch (e) {
      throw e instanceof AppError ? e : err(502, "Couldn't load the connector's app.");
    }
  }

  // How a call the thread's machine made ended, as that machine says: once, and only of a call handed to that thread. One
  // the program never got leaves the yes it was made on (`asked`) good. False when there's no such call here.
  function ran(uid: string, who: Pick<McpAsker, "post">, r: { call: string; end: LocalEnd; ms: number; asked: string | null }): boolean {
    const row = tables.ended({ id: r.call, owner: uid, post: who.post, outcome: r.end === "unsent" ? "error" : r.end, ms: r.ms });
    if (row && r.end === "unsent" && r.asked) tables.unuse(r.asked, row);
    return !!row;
  }

  /* ---------- for the page ---------- */

  // How a call in the log ended. One that asked: as its question came to. One that was allowed isn't there twice: the call
  // it was allowed for is its own row.
  function howOf(r: McpCallRow): McpCall["how"] | null {
    if (r.outcome === "used") return null;
    // One handed to its thread's machine, which hasn't said how it ended: it's at it, or it never will.
    if (r.outcome === "sent") return Date.now() - Date.parse(r.at) < LOCAL_LOST_MS ? "running" : "error";
    if (r.outcome !== "asked") return r.outcome;
    const a = r.post ? answered(r.post, r.id) : null;
    return a === "yes" ? null : a === "no" ? "denied" : a === "open" ? "waiting" : "unanswered";
  }
  const views = (c: McpConn): McpToolView[] => toolsOf(c).map((r) => ({ ...markOf(r), title: r.title, does: r.does, switch: toolSwitch(c.conf, markOf(r)), apart: isApart(c.conf, markOf(r)), changed: !!r.changed && Date.now() - Date.parse(r.changed) < CHANGED_MS }));

  function drop(id: string) {
    tables.drop(id);
    for (const m of [clients, looked, lacking]) m.delete(id);
  }
  // Lists not here yet: asked for soon after a connector comes (from another of your hubs, or as this page starts), so
  // what each tool was first seen as is from before any agent uses it. And what's kept of one removed on another hub goes.
  const first = setInterval(() => {
    const all = connectors.mcpAll();
    if (!all) return;
    for (const id of tables.connectors()) if (!all.some((c) => c.id === id)) drop(id);
    for (const { uid, id } of all) {
      const c = connectors.mcp(uid, id);
      if (!c || c.why || !anyOn(c) || tables.list(id) || Date.now() - (looked.get(id)?.at || 0) < FRESH_MS) continue;
      look(uid, c).catch((e) => log(`mcp: ${c.name}'s tools: ${e.message}`));
    }
  }, 30e3);
  first.unref();
  const prune = () => tables.prune(new Date(Date.now() - KEEP_MS).toISOString());
  prune();
  const pruner = setInterval(prune, 3600e3);
  pruner.unref();

  return {
    list,
    call: (uid: string, who: McpAsker, req: McpCallReq) => run(uid, who, req),
    app,
    ran,
    // The servers a thread may use now, for what its agent is told as it starts: their names, and the ones agentbook knows
    // by their ids too.
    names: (uid: string, who: McpAsker): { name: string; server: string | null }[] => mine(uid, who).filter((c) => !c.why).map((c) => ({ name: c.name, server: c.server })),
    // One of a person's servers, for its panel: `fresh`, once its tools are as they are now. `error`: why they couldn't be.
    async view(uid: string, id: string, { fresh = false }: { fresh?: boolean } = {}) {
      const c = connectors.mcp(uid, id);
      if (!c) return null;
      if (fresh && !c.why) await look(uid, c, SEEN_MS).catch(() => {});
      const now = connectors.mcp(uid, id) || c;
      const at = tables.list(id);
      return { id: now.id, kind: now.kind, name: now.name, server: now.server, url: now.conf.url, way: now.signin?.way || null, client_id: now.signin?.way === "hand" ? now.signin.client_id : null, account: now.account, signed_out: now.signed_out, lacks: lacking.has(id), error: now.signed_out ? null : looked.get(id)?.error || null, reads: now.conf.reads, changes: now.conf.changes, leave_out: now.conf.leave_out, machines: now.conf.machines, tools: views(now), listed: at?.at || null };
    },
    // Each of theirs in short, for the list: how many of its tools are on, or ask, and what's wrong with it.
    summary: (uid: string) => connectors.mcps(uid).map((c) => ((tools) => ({ id: c.id, server: c.server, account: c.account, signed_out: c.signed_out, lacks: lacking.has(c.id), error: c.signed_out ? null : looked.get(c.id)?.error || null, on: tools.filter((t) => t.switch !== "off").length, tools: tools.length, listed: !!tables.list(c.id) }))(views(c))),
    // What its person sets: its Reads or its Changes, one tool, a workspace or a machine (`hub`: whether that's one of
    // your hubs, or this page's own).
    set(uid: string, id: string, to: { group: "reads" | "changes"; is: McpSwitch } | { tool: string; is: McpSwitch } | { workspace: string; on: boolean } | { machine: string; on: boolean; hub: boolean }): McpConn {
      const marks = tables.tools(id).filter((r) => !r.gone).map(markOf);
      return connectors.setMcp(uid, id, (conf) => {
        if ("group" in to) return { ...conf, [to.group]: to.is };
        if ("workspace" in to) return { ...conf, leave_out: [...conf.leave_out.filter((w) => w !== to.workspace), ...(to.on ? [] : [to.workspace])] };
        if ("machine" in to) return setMachine(conf, to.machine, to.on, to.hub);
        const mark = marks.find((m) => m.name === to.tool);
        if (!mark) throw err(404, `No tool called ${to.tool}.`);
        return setTool(conf, mark, to.is);
      });
    },
    // Its calls, newest first, and how many reached the server today.
    calls: (uid: string, id: string, limit = 200): { calls: McpCall[]; today: number } => ({
      calls: tables.calls(uid, id, limit).map((r) => ({ id: r.id, at: r.at, tool: r.tool, post: r.post, ms: r.ms, how: howOf(r) })).filter((r): r is McpCall => !!r.how),
      today: tables.made(id, today()),
    }),
    // What it wants signed in for besides what it has, for the next sign-in; and one signed in to again.
    lacks: (id: string): string[] => lacking.get(id) || [],
    signedIn(uid: string, id: string) {
      clients.delete(id);
      looked.delete(id);
      lacking.delete(id);
      const c = connectors.mcp(uid, id);
      if (c && !c.why) look(uid, c).catch((e) => log(`mcp: ${c.name}'s tools: ${e.message}`));
    },
    drop,
    stop() {
      clearInterval(first);
      clearInterval(pruner);
    },
  };
}
export type Mcp = ReturnType<typeof createMcp>;
