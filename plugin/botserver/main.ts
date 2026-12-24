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
//   GET  /f/<token>           a file its person sent the bot, at an address only the bot was told, for a day
//   GET  /bot                 agentbook-bot, the command-line tool, as text
//   anything else             404
//
//   node main.ts --dir <folder>

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { pipeline } from "node:stream";
import { probed } from "../apart/probe.ts";
import { bodyOf, DIR, hear, HEADERS, isArgs, mcp, nothing, over, say as sayIt, send, serve, slowly, take, TAKE_MS, TooBig } from "../apart/serve.ts";
import type { BotTool } from "./tools.ts";
import { ANSWER_MS, AT_ONCE, CALL_MAX, CALLS_A_MINUTE, FILE_MAX, FILES_AT_ONCE, hashKey, OUT_AT_ONCE } from "./wire.ts";
import type { BotKey, FromBotServer, OutFile, ToBotServer } from "./wire.ts";

const IN = path.join(DIR, "in");
const OUT = path.join(DIR, "out");
const say = (m: FromBotServer) => sayIt(m);
await probed(DIR);

for (const d of [IN, OUT]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });

let tools: BotTool[] = [];
let instructions = "";
let version = "0";
let script = "";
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
hear<ToBotServer>((m) => {
  if (m.t === "start") {
    ({ tools, instructions, version, script } = m);
    serve(m.port, handle);
  } else if (m.t === "keys") keys = new Map(m.keys.map((k) => [k.hash, k]));
  else if (m.t === "files") files = new Map(m.files.map((f) => [f.token, f]));
  else if (m.t === "answer") {
    const heard = waiting.get(m.id);
    if (heard) heard(m);
    else say({ t: "undelivered", id: m.id });
  }
});

/* ---------- who's calling ---------- */

const WRONG = "That needs a bot's key (Authorization: Bearer abb_…). Your person makes one on agentbook, under Agents, Add agent.";
async function botOf(req: http.IncomingMessage): Promise<{ bot: string } | { status: number; error: string }> {
  // A maker's own box for a key puts "Bearer" before what's pasted, or doesn't: the key counts with none or with two.
  const m = /^(?:Bearer\s+){0,3}(\S{1,200})\s*$/i.exec(String(req.headers.authorization || ""));
  const k = m && keys.get(hashKey(m[1]));
  if (!k || (k.until && k.until < Date.now())) {
    return (await slowly()) ? { status: 401, error: WRONG } : { status: 429, error: "Too many wrong keys. Try again in a minute." };
  }
  if (over(k.hash, CALLS_A_MINUTE)) return { status: 429, error: `That's more than ${CALLS_A_MINUTE} calls in a minute. Wait a minute, then go on.` };
  return { bot: k.bot };
}

/* ---------- MCP ---------- */

const mcpFor = (req: http.IncomingMessage, res: http.ServerResponse, bot: string) =>
  mcp(req, res, CALL_MAX, {
    tools,
    instructions,
    version,
    call(tool, args, params) {
      const conv = params._meta?.["gen_ai.conversation.id"];
      return ask({ bot, tool, args, ...(typeof conv === "string" ? { conv: conv.slice(0, 128) } : {}) }, res);
    },
  });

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

async function handle(req: http.IncomingMessage, res: http.ServerResponse, u: URL) {
  const is = (method: string, p: string) => req.method === method && u.pathname === p;
  if (is("GET", "/bot")) return send(res, 200, script);
  const token = /^\/f\/([\w-]{20,100})$/.exec(u.pathname)?.[1];
  if (token && req.method === "GET") return fetchOut(res, token);
  const t = /^\/v1\/([a-z_]{1,40})$/.exec(u.pathname)?.[1];
  const named = t && t !== "files" ? tools.find((x) => x.name === t) : null;
  const known = u.pathname === "/mcp" || !!named || u.pathname === "/v1/files";
  if (!known) return nothing(res);
  // An MCP client asks for a stream with GET, and to end its session with DELETE: there are neither.
  if (req.method !== (u.pathname === "/v1/files" ? "PUT" : "POST")) return send(res, 405, "Not that way.\n", { allow: u.pathname === "/v1/files" ? "PUT" : "POST" });
  const who = await botOf(req);
  if ("error" in who) return u.pathname === "/mcp" ? send(res, who.status, { error: who.error }, who.status === 401 ? { "www-authenticate": "Bearer" } : {}) : send(res, who.status, `${who.error}\n`);
  const file = u.pathname === "/v1/files";
  if (!take(file ? `file:${who.bot}` : who.bot, file ? FILES_AT_ONCE : AT_ONCE, res)) {
    const error = "That's too many at once. Wait for one to finish, then go on.";
    return send(res, 429, u.pathname === "/mcp" ? { error } : `${error}\n`);
  }
  if (u.pathname === "/mcp") return mcpFor(req, res, who.bot);
  return named ? plain(req, res, named, who.bot) : upload(req, res, u.searchParams, who.bot);
}
