// Talking to an MCP server over HTTP: agentbook-server does, to the servers on Connectors (server/integrations/mcp.ts),
// and so does a routine's code, to the ones Claude Code is set up with (plugin/cli/mcp-client.ts).
//
// MCP has two ways of talking, and this speaks both. Since July 2026 (2026-07-28) every request stands on its own: it
// says its version and who's asking, in its body and its headers. Before that (up to 2025-11-25) a client says hello
// first (initialize), and the server may give it a session to name each time. A server is asked which it speaks once,
// with server/discover, which only the new way has. Never with a tool's call: asked again the old way, it would run
// twice. For the same reason a call is only sent again when the server says it didn't run the first one: its session
// had lapsed (404), or its headers didn't match its tool (-32020).
//
// Streamable HTTP only: each request is a POST, and the answer is JSON or a stream of events, read until the answer is
// in it. Servers can't ask the client for anything mid-call (a model's answer, the person's): agentbook says it can't.
// The `fetch` it's given makes the requests, so the server's own can refuse addresses that aren't on the public internet.

import type { JsonSchema } from "./apis.ts";
import { appVisible, isObject, object, validUri } from "./mcp-app-resource.ts";

export const MCP_NOW = "2026-07-28";
const BEFORE = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const MCP_CALL_MS = 60e3;
const HELLO_MS = 15e3;
const MAX_BYTES = 32 * 1048576; // the most an answer may be
const PAGES_MAX = 50; // of a list of tools
const TOOLS_MAX = 2000;
const ROUNDS_MAX = 5; // times a server may have the same call sent back to it (requestState)

export interface McpResponse {
  status: number;
  headers: { get(name: string): string | null };
  body: AsyncIterable<Uint8Array> | null;
}
export type McpFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => Promise<McpResponse>;

// Why a request failed. `code`: unauthorized (no sign-in, or one that ended: `challenge` is what the server said about
// it), forbidden (it's signed in, but not for this), timeout, unreachable, not_mcp (something answered, not an MCP
// server), or rpc (the server's own error: `rpc` is its number, `data` what came with it).
export type McpFailure = "unauthorized" | "forbidden" | "timeout" | "unreachable" | "not_mcp" | "rpc";
export type McpError = Error & { code: McpFailure; status: number; challenge?: string; rpc?: number; data?: unknown; type?: string; lapsed?: boolean };
export const mcpError = (code: McpFailure, status: number, message: string, more: Partial<McpError> = {}): McpError => Object.assign(new Error(message), { code, status, ...more });

export interface McpTool {
  name: string;
  title?: string;
  description: string;
  readOnly: boolean; // the server marks it read-only
  schema: JsonSchema; // what it takes
  ui?: { uri?: string; model: boolean; app: boolean; provider?: string };
}

// Retain only the routing fields. A server can give a model-only tool a view,
// and can expose helpers exclusively to views without giving them to the model.
function toolUi(value: unknown): Pick<McpTool, "ui"> {
  const meta = object(value);
  const ui = object(meta.ui);
  const uri = ui.resourceUri ?? meta["ui/resourceUri"] ?? meta["openai/outputTemplate"];
  const provider = meta.connector_id ?? meta.connectorId;
  if (!validUri(uri) && ui.visibility === undefined && provider == null) return {};
  return { ui: {
    ...(validUri(uri) ? { uri } : {}),
    model: ui.visibility === undefined || (Array.isArray(ui.visibility) && ui.visibility.includes("model")),
    app: appVisible(ui),
    ...(typeof provider === "string" && provider ? { provider } : {}),
  } };
}
// A piece of a tool's answer: text, a picture or sound (`data`, base64), a link, or a file (`resource`).
export interface McpContent {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
  uri?: string;
  name?: string;
  title?: string;
  description?: string;
  resource?: { uri?: string; mimeType?: string; text?: string; blob?: string };
}
export interface McpAnswer {
  content: McpContent[];
  isError: boolean;
  structured: unknown;
  _meta?: Record<string, unknown>;
}
// How a server talks, once it's been asked: the new way (`now`) or the old one, in which version, with which session,
// and what it calls itself.
export interface McpTalk {
  now: boolean;
  version: string;
  session: string | null;
  title: string | null;
}

interface Rpc {
  id?: number | string | null;
  method?: string;
  result?: RpcResult;
  error?: { code?: number; message?: string; data?: unknown };
}
interface RpcResult {
  resultType?: string;
  content?: McpContent[];
  isError?: boolean;
  structuredContent?: unknown;
  tools?: { name?: unknown; title?: unknown; description?: unknown; inputSchema?: JsonSchema; annotations?: { readOnlyHint?: unknown; title?: unknown }; _meta?: unknown }[];
  contents?: unknown[];
  nextCursor?: string;
  protocolVersion?: string;
  supportedVersions?: unknown;
  serverInfo?: { name?: string; title?: string };
  inputRequests?: object;
  requestState?: string;
  _meta?: Record<string, { name?: string; title?: string } | undefined>;
}

/* ---------- what a tool wants in headers ---------- */

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const PRIMITIVE = new Set(["string", "integer", "boolean"]);
const DATA = new Set(["enum", "const", "default", "examples"]); // values in a schema, not schemas

// The arguments a tool wants as headers too (`x-mcp-header` in its schema): where each is, and its header's name. Null
// when what it says there is wrong: MCP has such a tool left out of the list.
export function headerParams(schema: unknown): { path: string[]; header: string }[] | null {
  const out: { path: string[]; header: string }[] = [];
  const seen = new Set<string>();
  // `path` is null anywhere but down a chain of `properties`, where a header isn't allowed.
  const walk = (node: unknown, path: string[] | null, deep: number): boolean => {
    if (!node || typeof node !== "object") return true;
    if (deep > 60) return false;
    if (Array.isArray(node)) return node.every((x) => walk(x, null, deep + 1));
    const s = node as Record<string, unknown>;
    if ("x-mcp-header" in s) {
      const header = s["x-mcp-header"];
      const types = [s.type].flat().filter((t) => t !== "null");
      if (!path?.length || typeof header !== "string" || !TOKEN.test(header) || seen.has(header.toLowerCase()) || !types.length || !types.every((t) => PRIMITIVE.has(String(t)))) return false;
      seen.add(header.toLowerCase());
      out.push({ path, header });
    }
    for (const [k, v] of Object.entries(s)) {
      if (DATA.has(k)) continue;
      if (k === "properties" && v && typeof v === "object") {
        for (const [name, child] of Object.entries(v)) if (!walk(child, path && [...path, name], deep + 1)) return false;
      } else if (!walk(v, null, deep + 1)) return false;
    }
    return true;
  };
  return walk(schema, [], 0) ? out : null;
}

// A value as a header may carry it: as it is when it's plain, else in base64 between MCP's marks.
export function headerValue(v: string): string {
  const plain = /^$|^[\x21-\x7e]([\x20-\x7e\t]*[\x21-\x7e])?$/.test(v) && !/^=\?base64\?.*\?=$/.test(v);
  return plain ? v : `=?base64?${Buffer.from(v, "utf8").toString("base64")}?=`;
}
function paramHeaders(schema: unknown, args: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const { path, header } of headerParams(schema) || []) {
    const v = path.reduce<unknown>((at, k) => (at && typeof at === "object" ? (at as Record<string, unknown>)[k] : undefined), args);
    if (typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isSafeInteger(v))) out[`mcp-param-${header.toLowerCase()}`] = headerValue(String(v));
  }
  return out;
}

/* ---------- reading an answer ---------- */

async function* chunksOf(name: string, res: McpResponse): AsyncGenerator<string> {
  const words = new TextDecoder();
  let got = 0;
  if (res.body)
    for await (const c of res.body) {
      got += c.length;
      if (got > MAX_BYTES) throw mcpError("rpc", 502, `${name} answered with over ${MAX_BYTES / 1048576} MB.`);
      yield words.decode(c, { stream: true });
    }
  yield words.decode();
}
async function textIn(name: string, res: McpResponse): Promise<string> {
  let out = "";
  for await (const c of chunksOf(name, res)) out += c;
  return out;
}
// Each event of a stream: what its data lines say, joined.
async function* eventsIn(name: string, res: McpResponse): AsyncGenerator<string> {
  const dataOf = (block: string) =>
    block
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trimStart())
      .join("\n");
  let rest = "";
  for await (const c of chunksOf(name, res)) {
    const blocks = (rest + c).split(/\r?\n\r?\n/);
    rest = blocks.pop();
    for (const b of blocks) yield dataOf(b);
  }
  yield dataOf(rest);
}
const parsed = (text: string): Rpc | Rpc[] | null => {
  try {
    const v = JSON.parse(text);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
};
const answers = (m: Rpc, id: number) => m.id === id && (m.result !== undefined || !!m.error);
// Whether what came back is JSON-RPC at all: an error page in JSON isn't.
const isRpc = (m: Rpc) => (m as { jsonrpc?: string }).jsonrpc === "2.0" || typeof m.error?.code === "number";

/* ---------- the client ---------- */

export interface McpClientOptions {
  name: string; // what an error calls the server
  url: string;
  headers?: () => Record<string, string> | Promise<Record<string, string>>;
  fetch?: McpFetch;
  version?: string; // agentbook's
  apps?: boolean;
}
export type McpClient = ReturnType<typeof mcpClient>;

export function mcpClient({ name, url, headers = () => ({}), fetch: send = fetch as unknown as McpFetch, version = "0.1.0", apps = false }: McpClientOptions) {
  const me = { name: "agentbook", version };
  const capabilities = apps ? { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } } : {};
  let talking: Promise<McpTalk> | null = null;
  let n = 0;

  async function request(t: McpTalk, method: string, params: Record<string, unknown>, { timeout = MCP_CALL_MS, extra = {}, notify = false, signal }: { timeout?: number; extra?: Record<string, string>; notify?: boolean; signal?: AbortSignal } = {}): Promise<RpcResult | null> {
    const id = ++n;
    const body: Record<string, unknown> = { ...params };
    if (t.now) body._meta = { "io.modelcontextprotocol/protocolVersion": t.version, "io.modelcontextprotocol/clientInfo": me, "io.modelcontextprotocol/clientCapabilities": capabilities };
    const head: Record<string, string> = { ...(await headers()), "content-type": "application/json", accept: "application/json, text/event-stream", ...extra };
    // The hello of the old way doesn't say a version in its headers: it's what the hello is for.
    if (method !== "initialize") head["mcp-protocol-version"] = t.version;
    if (t.now) head["mcp-method"] = method;
    if (t.session) head["mcp-session-id"] = t.session;
    try {
      signal?.throwIfAborted();
      const res = await send(url, { method: "POST", headers: head, body: JSON.stringify({ jsonrpc: "2.0", ...(notify ? {} : { id }), method, params: body }), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout) });
      if (!t.now) t.session = res.headers.get("mcp-session-id") || t.session;
      if (notify) {
        await textIn(name, res);
        return null;
      }
      return await answerOf(t, res, id);
    } catch (e) {
      if (e.code && e.status) throw e;
      const late = e.name === "TimeoutError" || e.name === "AbortError" || e.cause?.name === "TimeoutError";
      if (late) throw mcpError("timeout", 504, `${name} didn't answer in ${Math.round(timeout / 1000)} s.`);
      throw mcpError("unreachable", 502, `Couldn't reach ${name}: ${e.cause?.message || e.message}`);
    }
  }

  async function answerOf(t: McpTalk, res: McpResponse, id: number): Promise<RpcResult> {
    const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    let msg: Rpc | null = null;
    let text = "";
    if (res.status < 300 && type === "text/event-stream") {
      for await (const data of eventsIn(name, res)) {
        for (const m of [data ? parsed(data) : null].flat()) {
          if (!m) continue;
          if (answers(m, id)) msg = m;
          // The old way, a server may check that whoever asked is still there.
          else if (m.method === "ping" && m.id != null) void pong(t, m.id);
        }
        // The answer is what the stream is for: it isn't waited for past that.
        if (msg) break;
      }
    } else {
      text = await textIn(name, res);
      const got = parsed(text);
      msg = Array.isArray(got) ? got.find((m) => answers(m, id)) || null : got && isRpc(got) && (got.result !== undefined || got.error) ? got : null;
    }
    if (res.status === 401) throw mcpError("unauthorized", 401, said(401, text), { challenge: res.headers.get("www-authenticate") || "" });
    if (res.status === 403 && !msg) throw mcpError("forbidden", 403, said(403, text), { challenge: res.headers.get("www-authenticate") || "" });
    const lapsed = !!t.session && (res.status === 404 || (res.status === 400 && /session/i.test(text)));
    if (msg?.error) throw mcpError("rpc", res.status >= 400 ? res.status : 502, `${name}: ${String(msg.error.message || JSON.stringify(msg.error)).slice(0, 500)}`, { rpc: msg.error.code, data: msg.error.data, lapsed });
    if (res.status >= 400) throw mcpError(type === "text/html" ? "not_mcp" : "rpc", res.status, said(res.status, text), { type, lapsed });
    if (!msg) throw mcpError("not_mcp", 502, `${name} didn't answer.`, { type });
    return msg.result;
  }
  const said = (status: number, text: string) => `${name} answered ${status}${text && !/^\s*</.test(text) ? `: ${text.trim().slice(0, 200)}` : ""}`;

  async function pong(t: McpTalk, id: number | string) {
    try {
      const res = await send(url, { method: "POST", headers: { ...(await headers()), "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": t.version, ...(t.session ? { "mcp-session-id": t.session } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id, result: {} }), signal: AbortSignal.timeout(HELLO_MS) });
      await textIn(name, res);
    } catch {}
  }

  // Which way the server talks: asked the new way, and when it doesn't know that, the old one.
  async function hello(): Promise<McpTalk> {
    const now: McpTalk = { now: true, version: MCP_NOW, session: null, title: null };
    let first: McpError;
    try {
      const r = await request(now, "server/discover", {}, { timeout: HELLO_MS });
      if (Array.isArray(r?.supportedVersions) && r.supportedVersions.includes(MCP_NOW)) return { ...now, title: titleOf(r._meta?.["io.modelcontextprotocol/serverInfo"]) };
    } catch (e) {
      if (["unauthorized", "forbidden", "unreachable"].includes(e.code)) throw e;
      first = e;
    }
    const old: McpTalk = { now: false, version: BEFORE[0], session: null, title: null };
    try {
      const r = await request(old, "initialize", { protocolVersion: old.version, capabilities, clientInfo: me }, { timeout: HELLO_MS });
      if (!BEFORE.includes(r?.protocolVersion)) throw mcpError("not_mcp", 502, r?.protocolVersion ? `${name} speaks MCP ${r.protocolVersion}, which agentbook doesn't.` : `${name} didn't answer.`);
      old.version = r.protocolVersion;
      old.title = titleOf(r.serverInfo);
      await request(old, "notifications/initialized", {}, { timeout: HELLO_MS, notify: true });
      return old;
    } catch (e) {
      // A server of the new way only, which doesn't answer server/discover: it says so about the old hello.
      if ([-32020, -32022, -32601].includes(e.rpc) && first?.code === "rpc") return now;
      throw e;
    }
  }
  const titleOf = (s: { name?: string; title?: string } | undefined) => String(s?.title || s?.name || "").trim().slice(0, 60) || null;
  const talk = () =>
    (talking ||= hello().catch((e) => {
      talking = null;
      throw e;
    }));

  // A request, once how the server talks is known: again from the hello when its session had lapsed.
  async function ask(method: string, params: Record<string, unknown>, o: { timeout?: number; extra?: Record<string, string>; signal?: AbortSignal } = {}): Promise<RpcResult> {
    try {
      return await request(await talk(), method, params, o);
    } catch (e) {
      if (!e.lapsed) throw e;
      talking = null;
      return request(await talk(), method, params, o);
    }
  }

  async function tools(): Promise<McpTool[]> {
    const out = new Map<string, McpTool>();
    let cursor: string | undefined;
    for (let page = 0; page < PAGES_MAX && out.size < TOOLS_MAX; page++) {
      const r = await ask("tools/list", cursor ? { cursor } : {});
      for (const t of Array.isArray(r?.tools) ? r.tools : []) {
        const id = typeof t?.name === "string" ? t.name : "";
        if (!id || id.length > 200 || headerParams(t.inputSchema) === null) continue;
        const title = String(t.title || t.annotations?.title || "").trim().slice(0, 100);
        out.set(id, { name: id, ...(title && title !== id ? { title } : {}), description: typeof t.description === "string" ? t.description : "", readOnly: t.annotations?.readOnlyHint === true, schema: t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object" }, ...(apps ? toolUi(t._meta) : {}) });
      }
      if (typeof r?.nextCursor !== "string" || !r.nextCursor || r.nextCursor === cursor) break;
      cursor = r.nextCursor;
    }
    return [...out.values()];
  }

  // Run a tool. `schema` is what the server said it takes, for the arguments that go in headers too.
  async function call(tool: string, args: Record<string, unknown> | null | undefined, { timeout = MCP_CALL_MS, schema, signal }: { timeout?: number; schema?: JsonSchema; signal?: AbortSignal } = {}): Promise<McpAnswer> {
    const params = { name: tool, arguments: args || {} };
    const run = async (takes: unknown) => {
      const t = await talk();
      const extra = t.now ? { "mcp-name": headerValue(tool), ...paramHeaders(takes, params.arguments) } : {};
      let state: string | undefined;
      for (let round = 0; ; round++) {
        const r = await ask("tools/call", { ...params, ...(state ? { requestState: state } : {}) }, { timeout, extra, signal });
        if (r?.resultType !== "input_required") return r;
        if (Object.keys(r.inputRequests || {}).length) throw mcpError("rpc", 502, `${name} asked the person something in the middle of ${tool}, which agentbook can't show them.`);
        if (!r.requestState || round >= ROUNDS_MAX) throw mcpError("rpc", 502, `${name} didn't finish ${tool}.`);
        state = r.requestState;
      }
    };
    let r: RpcResult;
    try {
      r = await run(schema);
    } catch (e) {
      // Its headers didn't match what the tool takes now, so it didn't run: once more, with what the server says now.
      if (e.rpc !== -32020) throw e;
      r = await run((await tools()).find((t) => t.name === tool)?.schema);
    }
    return { content: Array.isArray(r?.content) ? r.content.filter((c) => c && typeof c === "object") : [], isError: !!r?.isError, structured: r?.structuredContent ?? null, ...(apps && isObject(r?._meta) ? { _meta: r._meta } : {}) };
  }

  async function appContents(uri: string) {
    if (!apps || !validUri(uri)) throw mcpError("rpc", 400, "Invalid MCP app resource.");
    return (await ask("resources/read", { uri }))?.contents;
  }

  return { hello: talk, tools, call, appContents };
}
