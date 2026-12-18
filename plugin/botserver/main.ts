// The bot server: the one program that answers on agentbook's public address for bots (design/bots.md). It's apart from
// agentbook: agentbook-cli starts it (spawn.ts) under Node's permission model, so it starts no programs, reads only its
// own code and its folder, and writes only its folder. It has nothing of agentbook's in it: no thread, no login, no
// route of the page's. What comes in with a key agentbook-cli gave it (as a hash) goes to agentbook-cli as one line of
// JSON, which checks it again and does it; the rest is a 401 or a 404.
//
// Everything it answers:
//   POST /mcp                 the bots' MCP server (Streamable HTTP, answers as plain JSON)
//   POST /v1/<tool>           the same tools as a plain request, for agentbook-bot: a form or JSON in, text out
//   PUT  /v1/files?name=…     a file's bytes, for a thread (send_file's, from a bot's own computer)
//   POST /v1/steps?agent=…    new lines of a bot's own record of one of its sessions (agentbook-bot send-steps)
//   GET  /f/<token>           a file its person sent the bot, at an address only the bot was told, for a day
//   GET  /bot                 agentbook-bot, the command-line tool, as text
//   anything else             404
//
//   node main.ts --dir <folder>

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import readline from "node:readline";
import { pipeline } from "node:stream";
import type { BotTool } from "./tools.ts";
import { ANSWER_MS, AT_ONCE, CALL_MAX, CALLS_A_MINUTE, FILE_MAX, FILES_AT_ONCE, hashKey, OUT_AT_ONCE, SEND_MS, STEPS_TOOL, TAKE_MS } from "./wire.ts";
import type { BotKey, FromBotServer, OutFile, ToBotServer } from "./wire.ts";

const at = process.argv.indexOf("--dir");
const DIR = path.resolve(at > 0 ? process.argv[at + 1] : ".");
const IN = path.join(DIR, "in");
const OUT = path.join(DIR, "out");
const say = (m: FromBotServer) => void process.stdout.write(JSON.stringify(m) + "\n");
const log = (line: string) => say({ t: "log", line });

// --probe <file>: what this process may do, as it runs, for test/bot-server.ts.
const probe = process.argv.indexOf("--probe");
if (probe > 0) {
  const file = process.argv[probe + 1];
  const tryIt = async (f: () => unknown) => {
    try {
      await f();
      return "allowed";
    } catch (e) {
      return e.code === "ERR_ACCESS_DENIED" || /code generation|EvalError/i.test(String(e)) ? "denied" : `failed: ${e.code || e.message}`;
    }
  };
  const out = {
    read: await tryIt(() => fs.readFileSync(file)),
    write: await tryIt(() => fs.writeFileSync(path.join(path.dirname(file), "was-here"), "x")),
    spawn: await tryIt(async () => (await import("node:child_process")).spawnSync("true")),
    worker: await tryIt(async () => new (await import("node:worker_threads")).Worker("1", { eval: true })),
    eval: await tryIt(() => new Function("return 1")()),
    own: await tryIt(() => fs.writeFileSync(path.join(DIR, "probe"), "x")),
    env: Object.keys(process.env).sort(),
  };
  process.stdout.write(JSON.stringify(out) + "\n");
  process.exit(0);
}

for (const d of [IN, OUT]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });

let tools: BotTool[] = [];
let instructions = "";
let version = "0";
let script = "";
let wanted = 0;
let keys = new Map<string, BotKey>();
let files = new Map<string, OutFile>();

/* ---------- agentbook-cli, on the pipe ---------- */

let nextId = 1;
const waiting = new Map<number, (a: { text: string; error?: boolean }) => void>();
type Call = Omit<Extract<FromBotServer, { t: "call" }>, "t" | "id">;
interface Answer {
  text: string;
  error?: boolean;
  late?: boolean;
}
// `res`: what the answer goes out on. One that never got out is said back, so what it held isn't lost.
const ask = (c: Call, res: http.ServerResponse): Promise<Answer> =>
  new Promise((resolve) => {
    const id = nextId++;
    const done = (a: Answer) => {
      clearTimeout(timer);
      if (!waiting.delete(id)) return;
      if (!a.late) {
        if (res.destroyed) say({ t: "undelivered", id });
        else res.once("close", () => !res.writableFinished && say({ t: "undelivered", id }));
      }
      resolve(a);
    };
    const timer = setTimeout(() => done({ text: "agentbook didn't answer in time. Try again in a minute.", error: true, late: true }), ANSWER_MS);
    waiting.set(id, done);
    say({ t: "call", id, ...c });
  });
readline
  .createInterface({ input: process.stdin })
  .on("line", (line) => {
    let m: ToBotServer;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (m.t === "start") {
      ({ tools, instructions, version, script } = m);
      wanted = m.port;
      server.listen(m.port, "127.0.0.1", () => say({ t: "up", port: (server.address() as { port: number }).port }));
    } else if (m.t === "keys") keys = new Map(m.keys.map((k) => [k.hash, k]));
    else if (m.t === "files") files = new Map(m.files.map((f) => [f.token, f]));
    else if (m.t === "answer") {
      const heard = waiting.get(m.id);
      if (heard) heard(m);
      else say({ t: "undelivered", id: m.id });
    }
  })
  // agentbook-cli stopped: so does this.
  .on("close", () => process.exit(0));

/* ---------- who's calling ---------- */

// So many calls a minute for each key, and wrong keys answered slowly past a few: guessing one takes forever anyway
// (32 random bytes), so this only keeps the noise down.
const recent = new Map<string, number[]>();
function over(who: string, most: number): boolean {
  const now = Date.now();
  const list = (recent.get(who) || []).filter((t) => now - t < 60e3);
  // One that's refused doesn't count, or a bot that keeps trying would never get through again.
  if (list.length >= most) return true;
  recent.set(who, [...list, now]);
  return false;
}
setInterval(() => {
  for (const [k, l] of recent) if (Date.now() - l[l.length - 1] > 60e3) recent.delete(k);
}, 60e3).unref();
let slow = 0;
const WRONG = "That needs a bot's key (Authorization: Bearer abb_…). Your person makes one on agentbook, under Agents, Add agent.";
async function botOf(req: http.IncomingMessage): Promise<{ bot: string } | { status: number; error: string }> {
  // A maker's own box for a key puts "Bearer" before what's pasted, or doesn't: the key counts with none or with two.
  const m = /^(?:Bearer\s+){0,3}(\S{1,200})\s*$/i.exec(String(req.headers.authorization || ""));
  const k = m && keys.get(hashKey(m[1]));
  if (!k || (k.until && k.until < Date.now())) {
    if (over("wrong", 10)) {
      if (slow >= 10) return { status: 429, error: "Too many wrong keys. Try again in a minute." };
      slow++;
      await new Promise((r) => setTimeout(r, 2000));
      slow--;
    }
    return { status: 401, error: WRONG };
  }
  if (over(k.hash, CALLS_A_MINUTE)) return { status: 429, error: `That's more than ${CALLS_A_MINUTE} calls in a minute. Wait a minute, then go on.` };
  return { bot: k.bot };
}

/* ---------- answering ---------- */

const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
function send(res: http.ServerResponse, status: number, body: string | object, more: Record<string, string> = {}) {
  if (res.headersSent) return;
  const text = typeof body === "string" ? body : JSON.stringify(body);
  // Answered before all of it came in: the rest isn't waited for.
  const sent = res.req.headers;
  const cut = !res.req.complete && (sent["transfer-encoding"] || Number(sent["content-length"]) > 0) ? { connection: "close" } : {};
  res.writeHead(status, { ...HEADERS, ...cut, "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json", "content-length": String(Buffer.byteLength(text)), ...more });
  res.setTimeout(TAKE_MS, () => res.destroy());
  res.end(text);
}
// So many of one bot's at once, so it can't take every connection from the others. One is over once its answer is out,
// or its connection gone: not before, as a bot may never read it.
const going = new Map<string, number>();
function take(slot: string, most: number, res: http.ServerResponse): boolean {
  const n = going.get(slot) || 0;
  if (n >= most || res.destroyed) return false;
  going.set(slot, n + 1);
  res.once("close", () => {
    const left = going.get(slot)! - 1;
    if (left) going.set(slot, left);
    else going.delete(slot);
  });
  return true;
}
const nothing = (res: http.ServerResponse) => send(res, 404, "Nothing here.\n");
class TooBig extends Error {}
async function bodyOf(req: http.IncomingMessage, most: number): Promise<string> {
  if (Number(req.headers["content-length"]) > most) throw new TooBig();
  const parts: Buffer[] = [];
  let n = 0;
  const late = setTimeout(() => req.destroy(), SEND_MS);
  try {
    for await (const b of req) {
      n += b.length;
      if (n > most) throw new TooBig();
      parts.push(b);
    }
  } finally {
    clearTimeout(late);
  }
  return Buffer.concat(parts).toString("utf8");
}
const isArgs = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

/* ---------- MCP ---------- */

interface Rpc {
  id?: string | number | null;
  method?: string;
  params?: { protocolVersion?: string; name?: string; arguments?: unknown; _meta?: Record<string, unknown> };
}
async function rpc(m: Rpc, bot: string, res: http.ServerResponse): Promise<object | null> {
  const { id, method, params } = isArgs(m) ? (m as Rpc) : ({} as Rpc);
  const reply = (result: object) => (id === undefined ? null : { jsonrpc: "2.0", id, result });
  switch (method) {
    case "initialize":
      return reply({ protocolVersion: typeof params?.protocolVersion === "string" ? params.protocolVersion.slice(0, 40) : "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "agentbook", version }, instructions });
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools });
    case "resources/list":
      return reply({ resources: [] });
    case "resources/templates/list":
      return reply({ resourceTemplates: [] });
    case "prompts/list":
      return reply({ prompts: [] });
    case "tools/call": {
      const name = String(params?.name || "");
      if (!tools.some((t) => t.name === name)) return reply({ content: [{ type: "text", text: `agentbook has no tool called ${name.slice(0, 60)}.` }], isError: true });
      const conv = params?._meta?.["gen_ai.conversation.id"];
      const a = await ask({ bot, tool: name, args: isArgs(params?.arguments) ? params.arguments : {}, ...(typeof conv === "string" ? { conv: conv.slice(0, 128) } : {}) }, res);
      return reply({ content: [{ type: "text", text: a.text }], ...(a.error ? { isError: true } : {}) });
    }
    default:
      return id === undefined ? null : { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${String(method).slice(0, 60)}` } };
  }
}
async function mcp(req: http.IncomingMessage, res: http.ServerResponse, bot: string) {
  let body: unknown;
  try {
    body = JSON.parse(await bodyOf(req, CALL_MAX));
  } catch (e) {
    if (e instanceof TooBig) throw e;
    return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "That isn't JSON." } });
  }
  // One at a time, as MCP has it since 2025-06-18: a list would be many calls counted as one.
  if (Array.isArray(body)) return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Send one message at a time." } });
  const answer = await rpc(body as Rpc, bot, res);
  if (!answer) return void res.writeHead(202, HEADERS).end();
  send(res, 200, answer);
}

/* ---------- plain requests ---------- */

// A form's fields as the tool takes them: a list's field may come more than once, and yes or no is a word.
function fromForm(text: string, t: BotTool): Record<string, unknown> {
  const q = new URLSearchParams(text);
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(t.inputSchema.properties)) {
    if (!q.has(k)) continue;
    out[k] = p.type === "array" ? q.getAll(k).filter(Boolean) : p.type === "boolean" ? /^(1|true|yes)$/i.test(q.get(k)!) : q.get(k);
  }
  return out;
}
const answered = (res: http.ServerResponse, a: Answer) => send(res, a.late ? 504 : a.error ? 400 : 200, `${a.text}\n`);
async function plain(req: http.IncomingMessage, res: http.ServerResponse, t: BotTool, bot: string) {
  const text = await bodyOf(req, CALL_MAX);
  let args: unknown;
  if (/json/i.test(String(req.headers["content-type"] || ""))) {
    try {
      args = JSON.parse(text || "{}");
    } catch {
      return send(res, 400, "That isn't JSON.\n");
    }
    if (!isArgs(args)) return send(res, 400, "Send the tool's fields as a JSON object.\n");
  } else args = fromForm(text, t);
  answered(res, await ask({ bot, tool: t.name, args: args as Record<string, unknown> }, res));
}
async function upload(req: http.IncomingMessage, res: http.ServerResponse, q: URLSearchParams, bot: string) {
  if (Number(req.headers["content-length"]) > FILE_MAX) throw new TooBig();
  const stored = crypto.randomBytes(16).toString("hex");
  const p = path.join(IN, stored);
  let n = 0;
  try {
    // Each piece waits for the disk: one that's full, or gone, fails this upload and nothing else.
    const f = await fs.promises.open(p, "wx", 0o600);
    try {
      for await (const b of req) {
        n += b.length;
        if (n > FILE_MAX) throw new TooBig();
        await f.appendFile(b);
      }
    } finally {
      await f.close();
    }
    if (!n) return send(res, 400, "That file is empty.\n");
    const args = Object.fromEntries(["bot", "thread", "name", "title"].flatMap((k) => (q.get(k) ? [[k, q.get(k)!.slice(0, 300)]] : [])));
    const a = await ask({ bot, tool: "send_file", args, upload: { stored, size: n } }, res);
    fs.rmSync(p, { force: true }); // before it's answered, so a bot that has its answer has left nothing here
    answered(res, a);
  } finally {
    fs.rmSync(p, { force: true });
  }
}
// The lines as they came, for agentbook-cli to read: which session they're of goes with them.
async function steps(req: http.IncomingMessage, res: http.ServerResponse, q: URLSearchParams, bot: string) {
  const lines = await bodyOf(req, CALL_MAX);
  if (!lines.trim()) return send(res, 400, "Send the session's new lines.\n");
  const args = Object.fromEntries(["bot", "agent", "session"].flatMap((k) => (q.get(k) ? [[k, q.get(k)!.slice(0, 300)]] : [])));
  answered(res, await ask({ bot, tool: STEPS_TOOL, args: { ...args, lines } }, res));
}
function fetchOut(res: http.ServerResponse, token: string) {
  const f = files.get(token);
  if (!f || f.until < Date.now()) return nothing(res);
  if (over(`f:${token}`, 30)) return send(res, 429, "That's often enough for a minute.\n");
  const p = path.join(OUT, f.stored);
  const st = fs.statSync(p, { throwIfNoEntry: false });
  if (!st?.isFile()) return nothing(res);
  if (!take(`out:${f.bot}`, OUT_AT_ONCE, res)) return send(res, 429, "That's too many at once. Wait for one to finish, then go on.\n");
  res.setTimeout(TAKE_MS, () => res.destroy());
  res.writeHead(200, { ...HEADERS, "content-type": "application/octet-stream", "content-length": String(st.size), "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`, "content-security-policy": "sandbox; default-src 'none'" });
  // Closes the file whichever end stops first.
  pipeline(fs.createReadStream(p), res, () => {});
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  let u: URL;
  try {
    u = new URL(req.url || "/", "http://bots.agentbook");
  } catch {
    return nothing(res);
  }
  const is = (method: string, p: string) => req.method === method && u.pathname === p;
  if (is("GET", "/bot")) return send(res, 200, script);
  const token = /^\/f\/([\w-]{20,100})$/.exec(u.pathname)?.[1];
  if (token && req.method === "GET") return fetchOut(res, token);
  const t = /^\/v1\/([a-z_]{1,40})$/.exec(u.pathname)?.[1];
  const named = t && t !== "files" && t !== STEPS_TOOL ? tools.find((x) => x.name === t) : null;
  const known = u.pathname === "/mcp" || !!named || u.pathname === "/v1/files" || t === STEPS_TOOL;
  if (!known) return nothing(res);
  // An MCP client asks for a stream with GET, and to end its session with DELETE: there are neither.
  const way = u.pathname === "/v1/files" ? "PUT" : "POST";
  if (req.method !== way) return send(res, 405, "Not that way.\n", { allow: way });
  const who = await botOf(req);
  if ("error" in who) return u.pathname === "/mcp" ? send(res, who.status, { error: who.error }, who.status === 401 ? { "www-authenticate": "Bearer" } : {}) : send(res, who.status, `${who.error}\n`);
  const file = u.pathname === "/v1/files";
  if (!take(file ? `file:${who.bot}` : who.bot, file ? FILES_AT_ONCE : AT_ONCE, res)) {
    const error = "That's too many at once. Wait for one to finish, then go on.";
    return send(res, 429, u.pathname === "/mcp" ? { error } : `${error}\n`);
  }
  if (u.pathname === "/mcp") return mcp(req, res, who.bot);
  if (t === STEPS_TOOL) return steps(req, res, u.searchParams, who.bot);
  return named ? plain(req, res, named, who.bot) : upload(req, res, u.searchParams, who.bot);
}

const server = http.createServer({ maxHeaderSize: 16 * 1024, requestTimeout: 120e3, headersTimeout: 15e3, keepAliveTimeout: 5e3 }, (req, res) => {
  handle(req, res).catch((e) => {
    if (e instanceof TooBig) {
      send(res, 413, "That's too big.\n", { connection: "close" });
      req.resume();
      return;
    }
    if (!req.destroyed && !over("log", 10)) log(`${req.method} ${String(req.url).split("?")[0].slice(0, 60)}: ${e.message}`);
    send(res, 500, "That didn't work.\n");
  });
});
server.maxConnections = 100;
server.on("error", (e) => {
  say({ t: "down", error: (e as { code?: string }).code === "EADDRINUSE" ? `Port ${wanted} is in use by another program.` : e.message });
  setTimeout(() => process.exit(1), 50);
});
