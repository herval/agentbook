// What the programs that answer the internet (../botserver/main.ts, ../appserver/main.ts) share: the line to
// agentbook-cli, limits on who's calling, and reading and answering a request. It runs in those programs, held to their
// folders (spawn.ts), so it imports only Node's own modules.

import fs from "node:fs";
import http from "node:http";
import path from "node:path";

// How long a call has to come in whole.
export const SEND_MS = 30e3;
// How long an answer, or a file, waits for a caller that isn't taking it: up to twice this, as Node counts one that took
// some of it as still going the first time.
export const TAKE_MS = 15e3;

// --dir <folder>: the program's own.
const at = process.argv.indexOf("--dir");
export const DIR = path.resolve(at > 0 ? process.argv[at + 1] : ".");

// --probe <file>: what this process may do, as it runs, for the tests. It says so and stops.
export async function probed(): Promise<void> {
  const n = process.argv.indexOf("--probe");
  if (n < 0) return;
  const file = process.argv[n + 1];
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

/* ---------- agentbook-cli, on the pipe ---------- */

// A JSON line each way. When agentbook-cli stops, so does this. Lines end at \n alone: readline ends one at U+2028 too,
// which JSON may have in a string, as what someone wrote in a thread does.
export const say = (m: object) => void process.stdout.write(JSON.stringify(m) + "\n");
export function hear<To>(heard: (m: To) => void): void {
  let rest = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (s: string) => {
    const all = (rest + s).split("\n");
    rest = all.pop()!;
    for (const line of all) {
      let m: To;
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      heard(m);
    }
  });
  process.stdin.on("close", () => process.exit(0));
  process.stdin.on("end", () => process.exit(0));
}

/* ---------- who's calling ---------- */

// So many calls a minute for each key.
const recent = new Map<string, number[]>();
export function over(who: string, most: number): boolean {
  const now = Date.now();
  const list = (recent.get(who) || []).filter((t) => now - t < 60e3);
  // One that's refused doesn't count, or a caller that keeps trying would never get through again.
  if (list.length >= most) return true;
  recent.set(who, [...list, now]);
  return false;
}
setInterval(() => {
  for (const [k, l] of recent) if (Date.now() - l[l.length - 1] > 60e3) recent.delete(k);
}, 60e3).unref();
// Wrong keys are answered slowly past a few: guessing one takes forever anyway (32 random bytes), so this only keeps
// the noise down. -> false when too many wait already.
let slow = 0;
export async function slowly(): Promise<boolean> {
  if (!over("wrong", 10)) return true;
  if (slow >= 10) return false;
  slow++;
  await new Promise((r) => setTimeout(r, 2000));
  slow--;
  return true;
}
// So many of one caller's at once, so it can't take every connection from the others. One is over once its answer is
// out, or its connection gone: not before, as a caller may never read it.
const going = new Map<string, number>();
export function take(slot: string, most: number, res: http.ServerResponse): boolean {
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

/* ---------- a request and its answer ---------- */

export const HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
export function send(res: http.ServerResponse, status: number, body: string | object, more: Record<string, string> = {}) {
  if (res.headersSent) return;
  const text = typeof body === "string" ? body : JSON.stringify(body);
  // Answered before all of it came in: the rest isn't waited for.
  const sent = res.req.headers;
  const cut = !res.req.complete && (sent["transfer-encoding"] || Number(sent["content-length"]) > 0) ? { connection: "close" } : {};
  res.writeHead(status, { ...HEADERS, ...cut, "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json", "content-length": String(Buffer.byteLength(text)), ...more });
  res.setTimeout(TAKE_MS, () => res.destroy());
  res.end(text);
}
export const nothing = (res: http.ServerResponse) => send(res, 404, "Nothing here.\n");
export class TooBig extends Error {}
export async function bodyOf(req: http.IncomingMessage, most: number): Promise<string> {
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
export const isArgs = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);

// The server, on this machine only: each request to `handle`, an address that isn't one a 404, and what went wrong in
// the log and nowhere else. It says {t: "up", port} once it listens, and {t: "down", error} when it can't.
export function serve(port: number, handle: (req: http.IncomingMessage, res: http.ServerResponse, url: URL) => Promise<void>): void {
  const server = http.createServer({ maxHeaderSize: 16 * 1024, requestTimeout: 120e3, headersTimeout: 15e3, keepAliveTimeout: 5e3 }, (req, res) => {
    let url: URL;
    try {
      url = new URL(req.url || "/", "http://public.agentbook");
    } catch {
      return nothing(res);
    }
    handle(req, res, url).catch((e) => {
      if (e instanceof TooBig) {
        send(res, 413, "That's too big.\n", { connection: "close" });
        req.resume();
        return;
      }
      if (!req.destroyed && !over("log", 10)) say({ t: "log", line: `${req.method} ${url.pathname.slice(0, 60)}: ${e.message}` });
      send(res, 500, "That didn't work.\n");
    });
  });
  server.maxConnections = 100;
  server.on("error", (e) => {
    say({ t: "down", error: (e as { code?: string }).code === "EADDRINUSE" ? `Port ${port} is in use by another program.` : e.message });
    setTimeout(() => process.exit(1), 50);
  });
  server.listen(port, "127.0.0.1", () => say({ t: "up", port: (server.address() as { port: number }).port }));
}

/* ---------- MCP ---------- */

export interface Rpc {
  id?: string | number | null;
  method?: string;
  params?: { protocolVersion?: string; name?: string; arguments?: unknown; _meta?: Record<string, unknown> };
}
interface McpServer {
  tools: { name: string }[];
  instructions: string;
  version: string;
  call(name: string, args: Record<string, unknown>, params: NonNullable<Rpc["params"]>): Promise<{ text: string; error?: boolean }>;
}
async function rpc(m: Rpc, { tools, instructions, version, call }: McpServer): Promise<object | null> {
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
      const a = await call(name, isArgs(params?.arguments) ? params.arguments : {}, params!);
      return reply({ content: [{ type: "text", text: a.text }], ...(a.error ? { isError: true } : {}) });
    }
    default:
      return id === undefined ? null : { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${String(method).slice(0, 60)}` } };
  }
}
// One message of an MCP client's (Streamable HTTP, answered as plain JSON): `most`, the longest it may be.
export async function mcp(req: http.IncomingMessage, res: http.ServerResponse, most: number, server: McpServer): Promise<void> {
  let body: unknown;
  try {
    body = JSON.parse(await bodyOf(req, most));
  } catch (e) {
    if (e instanceof TooBig) throw e;
    return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "That isn't JSON." } });
  }
  // One at a time, as MCP has it since 2025-06-18: a list would be many calls counted as one.
  if (Array.isArray(body)) return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Send one message at a time." } });
  const answer = await rpc(body as Rpc, server);
  if (!answer) return void res.writeHead(202, HEADERS).end();
  send(res, 200, answer);
}
