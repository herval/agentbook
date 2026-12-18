#!/usr/bin/env node
// The bot server alone (plugin/botserver/): what it answers and what it doesn't, with this test in agentbook-cli's place
// on the pipe. Only a key it was given gets through, as a hash; MCP and plain requests reach the same tools; a file
// comes in and goes out; past a limit it says so; every route agentbook has is a 404; and the process can't read or
// write outside its folder, start a program or a worker, make code from a string, or see agentbook's environment.
// Run: node test/bot-server.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { atMost, botScript, botServerArgs, spawnBotServer } from "../plugin/botserver/spawn.ts";
import { BOT_TOOLS, INSTRUCTIONS } from "../plugin/botserver/tools.ts";
import { AT_ONCE, CALLS_A_MINUTE, hashKey, OUT_AT_ONCE, TAKE_MS } from "../plugin/botserver/wire.ts";
import type { FromBotServer } from "../plugin/botserver/wire.ts";
import type { Json } from "./harness-types.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-bot-server-")));
const dir = path.join(BASE, "server");
const KEY = "abb_one";
const OLD = "abb_old";
const GONE = "abb_gone";
const OTHER = "abb_other";
const SLOW = "abb_slow";
const lines: string[] = [];
const undelivered: number[] = [];
const calls: Extract<FromBotServer, { t: "call" }>[] = [];
let uploaded = "";
let port = 0;
const server = spawnBotServer({
  dir,
  log: (line) => void lines.push(line),
  heard: (m) => {
    if (m.t === "up") port = m.port;
    if (m.t === "undelivered") undelivered.push(m.id);
    if (m.t !== "call") return;
    calls.push(m);
    if (m.upload) uploaded = fs.readFileSync(path.join(dir, "in", m.upload.stored), "utf8");
    if (m.args.text === "silence") return;
    if (m.args.text === "later") return void setTimeout(() => server.tell({ t: "answer", id: m.id, text: "Later." }), 400);
    server.tell({ t: "answer", id: m.id, text: m.args.text === "bad" ? "No." : `${m.bot} ${m.tool}`, ...(m.args.text === "bad" ? { error: true } : {}) });
  },
});
server.tell({ t: "start", port: 0, tools: BOT_TOOLS, instructions: INSTRUCTIONS, version: "9.9", script: botScript() });
server.tell({ t: "keys", keys: [{ hash: hashKey(KEY), bot: "b1" }, { hash: hashKey(OLD), bot: "b1", until: Date.now() + 60e3 }, { hash: hashKey(GONE), bot: "b1", until: Date.now() - 1 }, { hash: hashKey(OTHER), bot: "b2" }, { hash: hashKey(SLOW), bot: "b3" }] });
for (let i = 0; i < 100 && !port; i++) await new Promise((r) => setTimeout(r, 50));
const URL = `http://127.0.0.1:${port}`;
const req = (method: string, p: string, { key = KEY as string | null, body, type = "application/json" }: { key?: string | null; body?: RequestInit["body"]; type?: string } = {}) =>
  fetch(URL + p, { method, body, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body !== undefined ? { "content-type": type } : {}) } });
const rpc = async (method: string, params: object = {}, key: string | null = KEY) => {
  const r = await req("POST", "/mcp", { key, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  return { status: r.status, body: (await r.json().catch(() => null)) as Json };
};

try {
  check(port > 0, "it answers on a port of this machine's");

  /* ---------- who gets in ---------- */
  const none = await rpc("initialize", {}, null);
  check(none.status === 401 && /needs a bot's key/.test(none.body?.error), "with no key, nothing", none);
  const asSent = async (authorization: string) => (await fetch(`${URL}/mcp`, { method: "POST", headers: { authorization, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) })).status;
  check((await asSent(`Bearer Bearer ${KEY}`)) === 200 && (await asSent(KEY)) === 200, "a key sent with Bearer twice, or without, is the same key");
  check((await asSent("Bearer")) === 401 && (await asSent("Bearer Bearer abb_wrong")) === 401, "and a wrong one is no better for it");
  check((await rpc("initialize", {}, "abb_wrong")).status === 401 && (await rpc("initialize", {}, GONE)).status === 401, "nor with a wrong one, or one that ran out");
  check((await rpc("ping", {}, OLD)).status === 200, "a key that was just replaced works a while longer");
  check(!calls.length, "and none of it reached agentbook");

  /* ---------- MCP ---------- */
  const init = await rpc("initialize", { protocolVersion: "2025-06-18" });
  check(init.body?.result?.serverInfo?.name === "agentbook" && /Call set_up first/.test(init.body.result.instructions), "MCP: it says what it is, and what to do first");
  const list = (await rpc("tools/list")).body?.result?.tools.map((t: { name: string }) => t.name);
  check(JSON.stringify(list) === JSON.stringify(["set_up", "check_in", "post", "open_thread", "say", "ask", "send_file", "list", "read", "comment"]), "MCP: ten tools, and none of agentbook's own", list);
  const said = await rpc("tools/call", { name: "say", arguments: { bot: "B", thread: "t", text: "hi" }, _meta: { "gen_ai.conversation.id": "conv1" } });
  check(said.body?.result?.content?.[0]?.text === "b1 say" && calls.at(-1)?.conv === "conv1" && calls.at(-1)?.args.text === "hi", "MCP: a call reaches agentbook as that key's bot, with its arguments");
  check((await rpc("tools/call", { name: "say", arguments: { text: "bad" } })).body?.result?.isError === true, "MCP: a refusal says it's one");
  const n = calls.length;
  check((await rpc("tools/call", { name: "ab_vault", arguments: {} })).body?.result?.isError && calls.length === n, "MCP: a tool it doesn't have never reaches agentbook");
  check((await req("POST", "/mcp", { body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) })).status === 202, "MCP: a notification has no answer");
  check((await req("GET", "/mcp")).status === 405 && (await req("DELETE", "/mcp")).status === 405, "MCP: no stream, and no session to end");
  check((await req("POST", "/mcp", { body: "{" })).status === 400, "MCP: what isn't JSON is refused");

  /* ---------- plain requests, files ---------- */
  const form = new URLSearchParams([["bot", "B"], ["question", "Ok?"], ["choices", "Yes"], ["choices", "No"], ["secret", "x"]]);
  const asked = await req("POST", "/v1/ask", { body: form, type: "application/x-www-form-urlencoded" });
  check(asked.status === 200 && (await asked.text()) === "b1 ask\n" && JSON.stringify(calls.at(-1)?.args) === JSON.stringify({ bot: "B", question: "Ok?", choices: ["Yes", "No"] }), "a form reaches the same tool, with only the fields it has", calls.at(-1));
  check((await req("POST", "/v1/say", { body: JSON.stringify({ text: "bad" }) })).status === 400, "and a refusal is a 400");
  check((await req("POST", "/v1/say", { key: null, body: "{}" })).status === 401, "not without a key");
  const up = await req("PUT", `/v1/files?bot=B&thread=t1&name=${encodeURIComponent("a b.md")}`, { body: "# Hello", type: "application/octet-stream" });
  check(up.status === 200 && uploaded === "# Hello" && calls.at(-1)?.tool === "send_file" && calls.at(-1)?.args.name === "a b.md" && calls.at(-1)?.upload?.size === 7, "a file's bytes come in for a thread");
  check(!fs.readdirSync(path.join(dir, "in")).length, "and aren't kept in the bot server's folder");
  const sent = '{"type":"item","seq":1}\n{"type":"item","seq":2}\n';
  const st = await req("POST", "/v1/steps?bot=B&agent=agent-1&session=s1&secret=x", { body: sent, type: "application/x-ndjson" });
  check(st.status === 200 && calls.at(-1)?.tool === "steps" && JSON.stringify(calls.at(-1)?.args) === JSON.stringify({ bot: "B", agent: "agent-1", session: "s1", lines: sent }), "a session's lines come in as they are, with which session they're of", calls.at(-1));
  const n0 = calls.length;
  check((await req("GET", "/v1/steps")).status === 405 && (await req("POST", "/v1/steps", { key: null, body: sent })).status === 401 && (await req("POST", "/v1/steps", { body: " " })).status === 400 && calls.length === n0, "not another way, not without a key, and not empty");
  check((await rpc("tools/call", { name: "steps", arguments: { sent } })).body?.result?.isError && calls.length === n0, "and a bot's model is never offered that as a tool");
  // A disk that takes nothing.
  fs.chmodSync(path.join(dir, "in"), 0o500);
  const unkept = await req("PUT", "/v1/files?bot=B&thread=t1&name=x", { key: OTHER, body: "x", type: "application/octet-stream" }).catch(() => null);
  fs.chmodSync(path.join(dir, "in"), 0o700);
  check(unkept?.status === 500 && (await rpc("ping", {}, OTHER).catch(() => null))?.status === 200, "one the disk doesn't take fails, and nothing else does", unkept?.status);
  fs.writeFileSync(path.join(dir, "out", "abc"), "for the bot");
  const token = "t".repeat(40);
  server.tell({ t: "files", files: [{ token, bot: "b1", stored: "abc", name: "note é.txt", until: Date.now() + 60e3 }, { bot: "b1", token: "o".repeat(40), stored: "abc", name: "old", until: 1 }] });
  await new Promise((r) => setTimeout(r, 100));
  const got = await req("GET", `/f/${token}`, { key: null });
  check(got.status === 200 && (await got.text()) === "for the bot" && /attachment/.test(got.headers.get("content-disposition") || ""), "a file sent to a bot is at its own address, as a download");
  check((await req("GET", `/f/${"o".repeat(40)}`)).status === 404 && (await req("GET", `/f/${"x".repeat(40)}`)).status === 404 && (await req("GET", "/f/../in")).status === 404, "gone once its day is over, and nothing at another");
  check(/^#!\/bin\/sh/.test(await (await req("GET", "/bot", { key: null })).text()), "the command-line tool is at /bot");

  /* ---------- nothing else ---------- */
  // Every address agentbook's page and its agentbook-cli answer at, from their own code.
  const routes = new Set<string>();
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      if (f.isDirectory()) walk(path.join(d, f.name));
      else if (f.name.endsWith(".ts")) for (const m of fs.readFileSync(path.join(d, f.name), "utf8").matchAll(/route\(\s*"([A-Z]+)",\s*["`](\/[^"`]*)["`]/g)) routes.add(`${m[1]} ${m[2].replace(/\$\{[^}]*\}/g, "x").replace(/:\w+/g, "x")}`);
    }
  };
  walk(path.join(REPO, "server"));
  walk(path.join(REPO, "plugin", "cli"));
  const before = calls.length;
  const open: string[] = [];
  // Straight over http, so a path with .. goes as it is.
  const status = (method: string, p: string) => new Promise<number>((resolve) => http.request({ host: "127.0.0.1", port, method, path: p, headers: { authorization: `Bearer ${KEY}` } }, (r) => (r.resume(), resolve(r.statusCode || 0))).on("error", () => resolve(0)).end());
  for (const r of [...routes, "GET /", "GET /app.js", "GET /api/live/ws", "GET /v1/../api/auth/me", "POST /mcp/../api/cli/hello", "GET /%2e%2e/api/auth/me", "GET /.well-known/oauth-authorization-server", "POST /v1/ab_show", "POST /v1/"]) {
    const [method, p] = r.split(" ");
    if ((await status(method, p)) !== 404) open.push(r);
  }
  check(routes.size > 300 && !open.length && calls.length === before, `each of agentbook's ${routes.size} own addresses is a 404, with a key or not`, open);

  /* ---------- what a stranger, or a bot gone wrong, might try ---------- */
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  // A connection written by hand: what's sent, and what came back so far.
  const raw = (text: string) => {
    const s = net.connect(port, "127.0.0.1", () => void s.write(text));
    const c = { s, got: "", closed: false };
    s.on("data", (d) => (c.got += d)).on("error", () => {}).on("close", () => (c.closed = true));
    return c;
  };
  const odd = Array.from({ length: 200 }, () => raw("GET // HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n"));
  for (let i = 0; i < 60 && odd.some((c) => !c.closed); i++) await sleep(50);
  check(odd.some((c) => /^HTTP\/1\.1 404/.test(c.got)) && !odd.some((c) => /^HTTP\/1\.1 500/.test(c.got)) && !lines.some((l) => /GET/.test(l)), "an address that isn't one is a 404, and says nothing in the log", [odd.find((c) => c.got)?.got.slice(0, 80), lines.slice(0, 3)]);
  const kept: string[] = [];
  const log = atMost((l) => void kept.push(l), 5);
  for (let i = 0; i < 1000; i++) log("x");
  check(kept.length === 5, "and the log takes only so many of its lines a minute");
  const n2 = calls.length;
  const many = await req("POST", "/mcp", { body: JSON.stringify(Array.from({ length: 20 }, (_, i) => ({ jsonrpc: "2.0", id: i, method: "tools/call", params: { name: "say", arguments: { text: "x" } } }))) });
  check(many.status === 400 && calls.length === n2, "a list of calls isn't a way to make many as one");

  const call = (key: string, body: string, length = Buffer.byteLength(body)) => `POST /mcp HTTP/1.1\r\nhost: x\r\nauthorization: Bearer ${key}\r\ncontent-type: application/json\r\ncontent-length: ${length}\r\n\r\n${body}`;
  const gone = raw(call(OTHER, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "check_in", arguments: { text: "later" } } })));
  for (let i = 0; i < 40 && calls.at(-1)?.bot !== "b2"; i++) await sleep(25);
  const lost = calls.at(-1)!.id;
  gone.s.destroy();
  for (let i = 0; i < 60 && !undelivered.length; i++) await sleep(25);
  check(undelivered.length === 1 && undelivered[0] === lost, "an answer that never got out is said back to agentbook", undelivered);

  // One bot with every connection it can open, each with a call it never finishes.
  const slow = Array.from({ length: AT_ONCE + 4 }, () => raw(call(SLOW, "{", 500)));
  await sleep(400);
  check(slow.filter((c) => /^HTTP\/1\.1 429/.test(c.got)).length === 4, `a bot has ${AT_ONCE} calls going at most`, slow.map((c) => c.got.slice(0, 20)));
  check((await rpc("ping", {}, OTHER)).status === 200, "and others still get through");
  for (const c of slow) c.s.destroy();

  fs.writeFileSync(path.join(dir, "out", "big1"), Buffer.alloc(24 * 1024 * 1024));
  server.tell({ t: "files", files: [{ token: "b".repeat(40), bot: "b3", stored: "big1", name: "big.bin", until: Date.now() + 600e3 }] });
  await sleep(100);
  for (let i = 0; i < 8; i++) {
    const c = raw(`GET /f/${"b".repeat(40)} HTTP/1.1\r\nhost: x\r\n\r\n`);
    for (let k = 0; k < 40 && !c.got; k++) await sleep(10);
    c.s.destroy();
  }
  await sleep(500);
  const lsof = spawnSync("lsof", ["-p", String(server.pid)], { encoding: "utf8" });
  if (!lsof.error && /main\.ts|node/.test(lsof.stdout)) check(!/big1/.test(lsof.stdout), "a download that's dropped leaves no file open", lsof.stdout.split("\n").filter((l) => /big1/.test(l)).length);

  // Downloads it opens and never reads.
  const unread = Array.from({ length: 10 }, () => raw(`GET /f/${"b".repeat(40)} HTTP/1.1\r\nhost: x\r\n\r\n`));
  for (const c of unread) c.s.once("data", () => c.s.pause());
  const opened = Date.now();
  await sleep(500);
  check(unread.filter((c) => /^HTTP\/1\.1 200/.test(c.got)).length === OUT_AT_ONCE && unread.filter((c) => /^HTTP\/1\.1 429/.test(c.got)).length === 10 - OUT_AT_ONCE, `nor more than ${OUT_AT_ONCE} downloads`, unread.map((c) => c.got.slice(0, 12)));
  check((await rpc("ping", {}, OTHER)).status === 200, "and others still get through");

  /* ---------- limits ---------- */
  check((await req("POST", "/mcp", { body: "x".repeat(200 * 1024) }).catch(() => ({ status: 413 }))).status === 413, "a call that's too big is refused");
  let last = 0;
  for (let i = 0; i < CALLS_A_MINUTE + 5 && last !== 429; i++) last = (await rpc("ping")).status;
  check(last === 429, `past ${CALLS_A_MINUTE} calls in a minute, a key waits`);
  const wait = Date.now();
  while (last === 429 && Date.now() - wait < 65e3) {
    last = (await rpc("ping")).status;
    await sleep(500);
  }
  check(last === 200, "and gets through again, though it kept trying meanwhile");
  for (let i = 0; i < 10; i++) await rpc("ping", {}, "abb_wrong");
  const t = Date.now();
  await rpc("ping", {}, "abb_wrong");
  check(Date.now() - t > 1500, "and wrong keys are answered slowly after a few");

  /* ---------- what the process may do ---------- */
  const secret = path.join(BASE, "secret.txt");
  fs.writeFileSync(secret, "agentbook's");
  fs.mkdirSync(path.join(BASE, "probe"), { recursive: true });
  const p = spawnSync(process.execPath, [...botServerArgs(path.join(BASE, "probe")), "--probe", secret], { env: { PATH: process.env.PATH, LANG: "C" }, encoding: "utf8" });
  const may = JSON.parse(p.stdout || "{}");
  check(may.read === "denied" && may.write === "denied", "it can't read or write outside its folder", p.stdout + p.stderr);
  check(may.spawn === "denied" && may.worker === "denied" && may.eval === "denied", "or start a program or a worker, or make code from a string", may);
  check(may.own === "allowed", "only use its own folder");
  const src = fs.readFileSync(path.join(REPO, "plugin", "botserver", "spawn.ts"), "utf8");
  check(/env: NodeJS\.ProcessEnv = \{ PATH: process\.env\.PATH, TMPDIR: process\.env\.TMPDIR, LANG: process\.env\.LANG \}/.test(src), "and it's started with nothing of agentbook's environment");
  // What it doesn't take is dropped, and its place is free again.
  await sleep(Math.max(0, opened + 2 * TAKE_MS + 1500 - Date.now()));
  const free = raw(`GET /f/${"b".repeat(40)} HTTP/1.1\r\nhost: x\r\n\r\n`);
  for (let i = 0; i < 40 && !free.got; i++) await sleep(25);
  check(/^HTTP\/1\.1 200/.test(free.got), "a download nobody takes is let go", free.got.slice(0, 20));
  for (const c of [...unread, free]) c.s.destroy();
} finally {
  await server.stop();
  fs.rmSync(BASE, { recursive: true, force: true });
}
check((await fetch(URL).catch(() => null)) === null, "it stops with agentbook");
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
