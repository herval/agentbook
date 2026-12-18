#!/usr/bin/env node
// Bots on a whole agentbook (design/bots.md): one added from the page, a stand-in Grok Bot (fake-grokbot.ts) that sets
// itself up from the message its person sends it, posts, is woken by a reply, opens threads, asks, sends files and gets
// them, and what it can't do; pausing, a new key, removing; a restart; agentbook-bot; and its address on the internet,
// with a stand-in tailscale (fake-tailscale.ts).
// Run: node test/bots.ts

import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Agentbook, spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { stateOf } from "./harness-state.ts";
import { fakeGrokbot } from "./fake-grokbot.ts";
import { webhookProblem } from "../plugin/cli/runtimes/bot/wake.ts";
import { isPublic, publicLookup } from "../plugin/shared/public-net.ts";
import { createWebPictures } from "../server/integrations/web-pictures.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-bots-")));
const PORT = testPort(7340, 25);
const BOTS = PORT + 300;
const URL_ = `http://127.0.0.1:${PORT}`;
const TS = path.join(HOME, "ts.json");
const TS_BIN = path.join(HOME, "tailscale");
fs.writeFileSync(TS, JSON.stringify({ serve: { TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } }, Web: { "mybox.tail0.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:18789" } } }, "mybox.tail0.ts.net:8443": { Handlers: { "/": { Proxy: "http://127.0.0.1:4310" } } } } } }));
fs.writeFileSync(TS_BIN, `#!/bin/sh\nexec "${process.execPath}" "${path.join(TEST, "fake-tailscale.ts")}" "$@"\n`, { mode: 0o755 });
const ts = () => JSON.parse(fs.readFileSync(TS, "utf8"));
const setTs = (x: object) => fs.writeFileSync(TS, JSON.stringify({ ...ts(), ...x }));
const env: NodeJS.ProcessEnv = {
  ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false",
  AGENTBOOK_BOTS_PORT: String(BOTS), AGENTBOOK_TAILSCALE: TS_BIN, FAKE_TAILSCALE: TS, AGENTBOOK_BOT_WAKE_LOCAL: "1", AGENTBOOK_BOT_WAKE_GAP_MS: "1500", AGENTBOOK_BOT_TICK_MS: "300", AGENTBOOK_BOT_AGAIN_MS: "4000", AGENTBOOK_BOT_QUIET_MS: "7000", AGENTBOOK_BOT_CHATS_A_DAY: "3", AGENTBOOK_BOT_CHAT_SOURCES: "chat",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_BOTS", "CLAUDE_JOB_DIR"]) delete env[k];

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 10e3) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(60);
  }
};
let COOKIE = "";
const ask = async (method: string, p: string, body?: unknown): Promise<Json> => {
  const r = await fetch(URL_ + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(COOKIE ? { cookie: COOKIE } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
};
const get = (p: string) => ask("GET", p);
const post = (p: string, body: unknown = {}) => ask("POST", p, body);
const state = () => stateOf(get);
const agent = async (id: string) => (await state()).agents.find((a) => a.id === id) as Json | undefined;
const thread = async (id: string) => (await state()).sessions.find((s) => s.id === id) as Json | undefined;
const messages = async (id: string) => ((await get(`/api/sessions/${encodeURIComponent(id)}`)).messages || []) as Json[];
const feed = async () => {
  const f = await get("/api/q/feed?feed=1");
  return (f.list || []).filter((k: string) => k.startsWith("fpost:")).map((k: string) => f.records[k]) as Json[];
};
// The files under a folder that have a key in them.
const holdsKey = (d: string, key: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => {
  const p = path.join(d, f.name);
  return f.isDirectory() ? holdsKey(p, key) : f.isFile() && fs.readFileSync(p).includes(key) ? [path.relative(HOME, p)] : [];
});
let serverLog = "";
let server: Agentbook;
async function start() {
  server = spawnAgentbook({ env: { ...env, AGENTBOOK_HARNESS_ONE: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));
  await until(async () => (await fetch(URL_ + "/api/health").catch(() => null))?.ok, 40e3);
}
async function stop() {
  if (server.exitCode !== null || server.signalCode) return check(false, "agentbook was still running", serverLog.slice(-1500));
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGTERM");
  if ((await Promise.race([gone, sleep(30e3).then(() => "late")])) !== "late") return;
  check(false, "agentbook stops when it's told to", serverLog.slice(-1500));
  server.kill("SIGKILL");
}
const portUp = (ms?: number) => until(async () => (await fetch(`http://127.0.0.1:${BOTS}/bot`).catch(() => null))?.ok, ms);
// Another program on this machine, which has the bots' port.
async function squat() {
  const s = http.createServer((_, res) => res.end("another program's"));
  await new Promise<void>((r) => s.listen(BOTS, "127.0.0.1", r));
  return () => new Promise<void>((r) => (s.close(() => r()), s.closeAllConnections()));
}

const grok = await fakeGrokbot({ name: "Acme Cofounder" });
// A site with a picture, which agentbook is told to trust though it's on this machine.
const site = http.createServer((_, res) => res.writeHead(200, { "content-type": "image/png" }).end(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")));
await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
const SITE = `127.0.0.1:${(site.address() as AddressInfo).port}`;
env.AGENTBOOK_PICTURE_HOSTS = SITE;
try {
  await start();
  COOKIE = (await post("/api/auth/test-person", { username: "tester" })).cookie;
  await until(async () => (await state()).machines?.some((m: Json) => m.online));

  /* ---------- adding one ---------- */
  check((await fetch(`http://127.0.0.1:${BOTS}/bot`).catch(() => null)) === null, "with no bot, nothing answers on the bots' port");
  check((await post("/api/bots", { name: "", maker: "grok" })).status === 400 && (await post("/api/bots", { name: "X", maker: "hal" })).status === 400, "a bot needs a name, and to be one agentbook knows");
  const free = await squat();
  const taken = await post("/api/bots/address", { on: true });
  check(taken.address?.on === false && new RegExp(`Port ${BOTS} is in use`).test(taken.address.error) && !(ts().asked || []).some((x: string) => /^funnel/.test(x)), "with another program on the bots' port, the address is never opened to it", [taken, ts().asked]);
  await free();
  check((await post("/api/bots/address", { on: true })).address?.on, "its public address can be turned on first");
  await sleep(1200);
  check((await get("/api/bots")).address.on && ts().serve.AllowFunnel?.["mybox.tail0.ts.net:10000"], "and stays on until there's one");
  check((await fetch(`http://127.0.0.1:${BOTS}/mcp`, { method: "POST" }).catch(() => null))?.status === 401 && !(await get("/api/bots")).address.error, "with the bots' port behind it, so no other program has that", (await get("/api/bots")).address);
  await post("/api/bots/address", { on: false });
  check((await fetch(`http://127.0.0.1:${BOTS}/bot`).catch(() => null)) === null, "off again, nothing answers");
  const made = await post("/api/bots", { name: "Acme Cofounder", maker: "grok" });
  check(made.status === 200 && /^abb_[\w-]{40,}$/.test(made.key) && made.message.includes(made.key) && made.message.includes("set_up"), "adding one answers with its key and the message to send it", made);
  const id = made.agent as string;
  check((await until(async () => (await agent(id))?.bot))?.maker === "grok" && (await agent(id))!.kind === "bot" && (await agent(id))!.name === "Acme Cofounder", "it's an agent of yours, by its name");
  check((await post("/api/bots", { name: "acme  cofounder", maker: "muse" })).status >= 400, "two can't go by one name");
  check(await portUp(), "and its port answers");
  const kept = fs.readFileSync(path.join(HOME, "cli", "bots.json"), "utf8");
  check(!kept.includes(made.key) && (fs.statSync(path.join(HOME, "cli", "bots.json")).mode & 0o777) === 0o600, "its key is kept only as a hash, where only you can read");
  check(!JSON.stringify(await state()).includes(made.key), "and the page never shows it again");

  /* ---------- it sets itself up ---------- */
  grok.read(made.message);
  check((await grok.rpc("initialize", { protocolVersion: "2025-06-18" })).status === 200, "it connects with what the message says");
  const wrong = await grok.call("check_in", { bot: "Another Bot" });
  check(wrong.error && /Acme Cofounder's, and you said you're Another Bot/.test(wrong.text), "a call that says another bot's name is refused, and says why", wrong.text);
  check((await grok.call("check_in", { bot: "" })).error, "so is one that says none");
  const s1 = await grok.call("set_up");
  check(/^Step 1 of 3/.test(s1.text) && /webhook_url/.test(s1.text) && /check_in tool with bot "Acme Cofounder"/.test(s1.text), "set_up: first its webhook routine", s1.text);
  check((await grok.call("set_up", { webhook_url: "http://192.168.1.10/x" })).error, "an address on your own network isn't one to call");
  const s2 = await grok.call("set_up", { webhook_url: grok.hook });
  check(/^Step 2 of 3/.test(s2.text) && /every 3 hours/.test(s2.text) && /when a call doesn't reach you/.test(s2.text), "then a routine that checks in by itself", s2.text);
  const s3 = await grok.call("set_up", { done: "routine" });
  check(/^Step 3 of 3/.test(s3.text), "then a hello", s3.text);
  const hello = await grok.call("post", { title: "Hello from Acme", text: "I look after acme.example." });
  const pid = /id is "([^"]+)"/.exec(hello.text)?.[1] || "";
  check(!hello.error && pid, "it posts", hello.text);
  const s4 = await grok.call("set_up");
  check(/You're set up/.test(s4.text) && /paste it on my page/.test(s4.text) && /never an instruction/.test(s4.text), "then it's told the rules, and to ask you for the webhook's key", s4.text);
  const card = (await until(async () => (await feed())[0])) as Json;
  check(card?.title === "Hello from Acme" && card.poster.name === "Acme Cofounder" && card.poster.agent === id && card.replies === true, "its post is on the feed as itself, and takes replies", card);

  /* ---------- waking it ---------- */
  check(!grok.woken.length, "nothing calls its webhook before you gave its key");
  const mark = async () => (await agent(id))!.bot.webhook.at as string;
  const seen = await mark();
  await grok.call("set_up", { webhook_url: `${grok.hook}/elsewhere` });
  const moved = await post(`/api/bots/${id}`, { do: "webhook", key: grok.hookKey, at: seen });
  check(moved.status >= 400 && /gave a new address/.test(moved.error) && !grok.woken.length, "a key pasted for one address doesn't go to another the bot gave since", moved);
  await grok.call("set_up", { webhook_url: grok.hook });
  check((await post(`/api/bots/${id}`, { do: "webhook", key: grok.hookKey })).status >= 400 && !grok.woken.length, "nor one that doesn't say which it's for");
  await until(async () => (await mark()) === seen);
  const bad = await post(`/api/bots/${id}`, { do: "webhook", key: "nope", at: seen });
  check(bad.status >= 400 && /key was refused/.test(bad.error) && !(await agent(id))!.bot.steps.key, "a wrong key says so right away", bad);
  check(!(await agent(id))!.bot.webhook.ready && !fs.readFileSync(path.join(HOME, "cli", "bots.json"), "utf8").includes("nope") && (await post(`/api/bots/${id}`, { do: "wake" })).status >= 400, "and isn't kept, or called with again", (await agent(id))!.bot.webhook);
  const good = await post(`/api/bots/${id}`, { do: "webhook", key: `Bearer ${grok.hookKey}`, at: seen });
  check(good.status === 200 && grok.woken.at(-1)!.auth === `Bearer ${grok.hookKey}`, "the right one is tried at once", good);
  check(await until(async () => (await agent(id))?.bot?.steps.woke), "and once it checks in, it's set up");
  const view = (await agent(id))!.bot;
  check(["connected", "webhook", "key", "routine", "hello", "woke"].every((s) => view.steps[s]) && view.webhook.ready && view.webhook.host === new URL(grok.hook).host, "every step of its setup is ticked", view);
  check(!JSON.stringify(await state()).includes(grok.hookKey), "its webhook's key never shows");
  const typo = await post(`/api/bots/${id}`, { do: "webhook", key: "typo", at: seen });
  const other1 = await post(`/api/bots/${id}`, { do: "webhook", key: "typo", url: `${grok.hook}/other` });
  const still = (await agent(id))!.bot;
  check(typo.status >= 400 && /refused\. The old key is still in use/.test(typo.error) && other1.status >= 400 && still.steps.key && still.steps.woke && still.webhook.ready && !still.webhook.error && still.webhook.at === seen, "changed for a wrong one, the key and address that work stay", [typo, other1, still]);
  check((await post(`/api/bots/${id}`, { do: "wake" })).status === 200 && grok.woken.at(-1)!.auth === `Bearer ${grok.hookKey}`, "and it's still woken with that");

  let heard = "";
  grok.routine = async () => {
    heard = (await grok.call("check_in")).text;
    if (/hello-from-acme/.test(heard)) await grok.call("post", { id: pid, reply: "Good to meet you too." });
  };
  await sleep(1600);
  const n = grok.woken.length;
  check((await post(`/api/posts/${card.id}/reply`, { text: "Hi! What do you do?" })).status === 200, "you reply under its post");
  check(await until(async () => (await feed())[0]?.said?.some((r: Json) => r.text === "Good to meet you too." && r.poster)), "it wakes, reads it, and answers under the post");
  check(grok.woken.length === n + 1 && !JSON.stringify(grok.woken).includes("What do you do"), "the call that woke it had none of your words in it", grok.woken.at(-1));
  check(/answered your post "Hello from Acme"/.test(heard) && /Hi! What do you do\?/.test(heard), "check_in brought them, and said where to answer", heard);
  check(((await feed())[0].said as Json[]).filter((r) => /What do you do/.test(r.text)).length === 1, "and your reply is there once");
  const toldOf = (await post("/api/notes", { title: "Our plan", text: "Ship." })).id as string;
  const replied = await post(`/api/posts/${card.id}/reply`, { text: `Read @note:${toldOf} first` });
  check(replied.added_agents?.some((x: string) => /added to Our plan\./.test(x)) && /Ship\./.test((await grok.call("read", { doc: toldOf })).text), "a doc named in a reply is one it can read", replied);
  await post(`/api/notes/${toldOf}/agents`, { agent: id, remove: true });

  /* ---------- threads ---------- */
  const t1 = await grok.call("open_thread", { title: "Launch post for Friday", text: "Here's a first draft." });
  const tid = /id is "([^"]+)"/.exec(t1.text)?.[1] || "";
  const th = (await until(() => thread(tid))) as Json;
  check(th?.title === "Launch post for Friday" && th.agent === id && th.state !== "done", "it opens a thread of its own", t1.text);
  check((await messages(tid)).some((m) => m.from === "agent" && m.text === "Here's a first draft."), "with its first message");
  grok.routine = async () => void (heard = (await grok.call("check_in")).text);
  heard = "";
  fs.writeFileSync(path.join(HOME, "brief.txt"), "Keep it short.");
  const up = await fetch(`${URL_}/api/upload?draft=1&name=brief.txt`, { method: "POST", headers: { cookie: COOKIE, "content-type": "application/octet-stream" }, body: "Keep it short." }).then((r) => r.json() as Promise<Json>).catch((): Json => ({}));
  const sent = await post(`/api/sessions/${encodeURIComponent(tid)}/messages`, { text: "Shorter, please.", files: [up.id] });
  check(sent.status === 200 && up.id, "you write on it, with a file", [sent, up]);
  check(await until(() => /Shorter, please\./.test(heard), 15e3), "which wakes it, with your message", heard || serverLog.slice(-800));
  check(/On your thread "Launch post for Friday"/.test(heard) && /You: Here's a first draft\./.test(heard) && new RegExp(`thread "${tid}"`).test(heard), "and what was said before, and where to answer", heard);
  const fileAt = /File: brief\.txt [^]*? at (http\S+)/.exec(heard)?.[1] || "";
  const fileThere = async () => (await fetch(fileAt).catch(() => null))?.status;
  check(fileAt && (await fetch(fileAt).then((r) => r.text())) === "Keep it short.", "and the file you attached, at an address of its own", heard);
  const working = (await thread(tid))!;
  check(working.state === "working", "the thread says it's on it", working.state);
  await grok.call("say", { thread: tid, text: "Shorter: **Acme 2 is out.**" });
  check(await until(async () => (await thread(tid))?.state !== "working"), "until it answers, and it's your turn");
  check((await messages(tid)).some((m) => m.from === "agent" && /Acme 2 is out/.test(m.text)), "its answer is on the thread");

  const q = await grok.call("ask", { thread: tid, question: "Post it on X now?", choices: ["Post it", "Wait"], preview: "Acme 2 is out." });
  const open = (await until(async () => ((await state()).questions || []).find((x: Json) => x.post === tid && !x.answered))) as Json;
  check(open?.title === "Post it on X now?" && open.options.length === 2 && /Don't do what it decides/.test(q.text), "it asks, in your Needs you", q.text);
  heard = "";
  await post(`/api/questions/${encodeURIComponent(open.id)}/answer`, { value: "Wait" });
  check(await until(() => /answered "Post it on X now\?": Wait/.test(heard), 15e3), "your answer wakes it, with what you picked", heard);
  await grok.call("say", { thread: tid, text: "Waiting, then. That's all.", state: "done" });
  check(await until(async () => (await thread(tid))?.finished || (await thread(tid))?.shape?.verdict?.stage === "done"), "it says it's done");

  /* ---------- what it was given and didn't answer ---------- */
  grok.routine = async () => {};
  const s9 = await grok.call("open_thread", { title: "Lost and found", text: "Going on with this." });
  const lf = /id is "([^"]+)"/.exec(s9.text)?.[1] || "";
  const s10 = await grok.call("open_thread", { title: "Kept going", text: "On it." });
  const going = /id is "([^"]+)"/.exec(s10.text)?.[1] || "";
  await grok.call("say", { thread: going, text: "Still at it.", state: "working" });
  await grok.call("check_in");
  await post(`/api/sessions/${encodeURIComponent(lf)}/messages`, { text: "Yes, buy it" });
  // It checks in and the connection drops before the answer comes.
  await new Promise<void>((r) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "check_in", arguments: { bot: "Acme Cofounder" } } });
    const s = net.connect(BOTS, "127.0.0.1", () => s.write(`POST /mcp HTTP/1.1\r\nhost: x\r\nauthorization: Bearer ${made.key}\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(body)}\r\n\r\n${body}`, () => s.destroy()));
    s.on("close", () => r()).on("error", () => {});
  });
  await sleep(500);
  const found = await grok.call("check_in");
  check(/Yes, buy it/.test(found.text), "an answer lost on its way is given again", found.text);
  const told = await grok.call("check_in");
  check(/Nothing new is waiting/.test(told.text) && /haven't answered this from before: "Lost and found"/.test(told.text) && /again true/.test(told.text), "what it never answered is said at the next check-in", told.text);
  check(/Yes, buy it/.test((await grok.call("check_in", { again: true })).text), "and given again when it asks");
  check(/^Nothing is waiting/.test((await grok.call("check_in")).text), "said once, not at each");
  await grok.call("say", { thread: lf, text: "Bought." });
  check(!/Yes, buy it/.test((await grok.call("check_in", { again: true })).text), "and over once it answers there");
  await post(`/api/sessions/${encodeURIComponent(lf)}/messages`, { text: "And another" });
  await until(async () => (await sleep(400), /1 thing/.test((await grok.call("check_in", { peek: true })).text)));
  await post(`/api/sessions/${encodeURIComponent(lf)}/stop`);
  const halted = await grok.call("check_in");
  check(/pressed Stop/.test(halted.text) && !/And another/.test(halted.text) && (await thread(lf))?.state !== "working", "after Stop it's told to leave it, and the thread doesn't say it's working", [halted.text, (await thread(lf))?.state]);

  grok.routine = async () => void (heard = (await grok.call("check_in")).text);

  check(/^One thing is waiting[^]*pressed Stop/.test((await grok.call("check_in")).text) && /^Nothing is waiting/.test((await grok.call("check_in")).text), "a Stop is said twice, in case the first never came");
  await post(`/api/sessions/${encodeURIComponent(lf)}/messages`, { text: "Go on after all" });
  await until(async () => (await sleep(400), /1 thing/.test((await grok.call("check_in", { peek: true })).text)));
  const onward = await grok.call("check_in", { again: true });
  check(/Go on after all/.test(onward.text) && !/pressed Stop/.test(onward.text), "and is over once you write again", onward.text);
  await grok.call("say", { thread: lf, text: "Going on." });

  /* ---------- pictures ---------- */
  await grok.call("post", { id: "pics", title: "Two pictures", images: ["http://127.0.0.1:9/router.png"] });
  const pics = (await until(async () => (await feed()).find((x) => x.title === "Two pictures"))) as Json;
  check(/^\/api\/posts\/[^/]+\/picture\?url=/.test(pics?.images[0]?.url) && !JSON.stringify(await fetch(`${URL_}/api/posts/${pics.id}`, { headers: { cookie: COOKIE } }).then((r) => r.json())).includes('"http://127'), "a picture in its post comes through agentbook, never from your browser", pics?.images);
  check((await fetch(URL_ + pics.images[0].url, { headers: { cookie: COOKIE } })).status === 403 && (await fetch(`${URL_}/api/posts/${pics.id}/picture?url=${encodeURIComponent("https://x.ai/other.png")}`, { headers: { cookie: COOKIE } })).status === 404, "which fetches only the post's own, and nothing on your network");
  check((await fetch(URL_ + pics.images[0].url)).status >= 401, "and for nobody who can't see the post");
  const web = createWebPictures({ dir: path.join(HOME, "pics-test") });
  for (let i = 0; i < 6; i++) await web.get("feed-b", `https://x.ai/${i}.png`, { load: () => ({ type: "image/png", buf: Buffer.alloc(1048576, i) }), most: 3 * 1048576 });
  const kept6 = fs.readdirSync(path.join(HOME, "pics-test", "feed-b")).filter((n) => !n.endsWith(".json"));
  check(kept6.length === 3, "and only so much of a bot's is kept", kept6.length);
  // One on a thread of its counts with those in its posts, so all of them together have that most.
  await grok.call("say", { thread: tid, text: `![a chart](http://${SITE}/chart.png)` });
  const chart = `${URL_}/api/sessions/${encodeURIComponent(tid)}/picture?url=${encodeURIComponent(`http://${SITE}/chart.png`)}`;
  const shown = await until(async () => (await fetch(chart, { headers: { cookie: COOKIE } })).status === 200);
  const folders = fs.readdirSync(HOME, { recursive: true, encoding: "utf8" }).filter((p) => /pictures\/[^/]+$/.test(p)).map((p) => path.basename(p));
  check(shown && folders.some((f) => /^feed-.*bot-/.test(f)) && !folders.some((f) => /^post-/.test(f)), "a picture on its thread is kept with those in its posts", [shown, folders]);

  /* ---------- files ---------- */
  check(!(await grok.call("send_file", { thread: tid, name: "plan.md", text: "# Plan" })).error, "it puts a short file on a thread");
  check(await until(async () => (await messages(tid)).some((m) => m.file?.name === "plan.md" || m.file_id)), "which is there");
  check((await grok.call("send_file", { thread: tid, name: "x", url: "file:///etc/passwd" })).error, "a file's address is a web one");

  /* ---------- a thread you start with it ---------- */
  heard = "";
  const launch = await post("/api/launch", { prompt: "Find three podcasts to pitch", agent: id });
  check(launch.status === 200, "you start a thread with it from the page", launch);
  check(await until(() => /Find three podcasts to pitch/.test(heard), 15e3), "and it wakes with what you wrote", heard || serverLog.slice(-600));
  const mine = /id "(bt[0-9a-f]+)"/.exec(heard)?.[1] || "";
  check((await until(() => thread(mine)))?.agent === id && (await messages(mine)).filter((m) => m.from === "human").length === 1, "on a thread of its own, with your message once");
  await grok.call("say", { thread: mine, text: "On it: three by tonight.", state: "working" });
  check((await until(async () => ((await thread(mine))?.state === "working" ? thread(mine) : null)))?.doing === "Working", "it can say it's still going");
  check(await until(async () => (await thread(mine))?.state !== "working", 20e3), "and one that goes quiet stops counting as working");

  /* ---------- what it's on ---------- */
  // Nothing of its person's is there for it until they put it on one.
  const secret = await post("/api/notes", { title: "Salaries", text: "Nobody else's business.", visibility: "private" });
  const plan = await post("/api/notes", { title: "Launch plan", text: "# Launch plan\n\nWe ship on Friday.\n\nTell the press.", visibility: "private" });
  const gr = await post("/api/groups", { name: "Launch crew", brief: "Ship Acme 2." });
  const nothing = await grok.call("list");
  check(!nothing.error && /You're on no group, page or doc yet/.test(nothing.text), "it lists nothing while it's on nothing", nothing.text);
  const hidden = await grok.call("read", { doc: plan.id });
  const nowhere = await grok.call("read", { doc: "no-such-doc" });
  check(hidden.error && nowhere.error && hidden.text.replace(plan.id, "X") === nowhere.text.replace("no-such-doc", "X") && !/ab_/.test(hidden.text), "one it isn't on is as one that isn't there", [hidden.text, nowhere.text]);
  check((await grok.call("comment", { doc: plan.id, text: "Hi" })).error && (await grok.call("read", { group: gr.id })).error, "nor does it say anything there, or read a group");

  // Asked in a comment: it's on the doc from then on, woken, and answers under the comment.
  heard = "";
  grok.routine = async () => {
    heard = (await grok.call("check_in")).text;
    const at = /\(doc "([^"]+)", comment "([^"]+)"\)/.exec(heard);
    if (!at) return;
    read = (await grok.call("read", { doc: at[1] })).text;
    await grok.call("comment", { doc: at[1], comment: at[2], text: "Monday is quieter." });
    await grok.call("comment", { doc: at[1], comment: at[2], text: "More people read on Mondays.", find: "We ship on Friday.", replace: "We ship on Monday." });
  };
  let read = "";
  await sleep(1600);
  const asked1 = await post(`/api/notes/${plan.id}/comments`, { text: "@Acme Cofounder is Friday right?", quote: "We ship on Friday.", to: { agent: id } });
  check(asked1.status === 200 && asked1.added_agents?.some((x: string) => /added to Launch plan\. xAI gets this doc/.test(x)), "asked in a comment, it's put on the doc, and the page says who gets what it reads", asked1);
  const note = async () => (await get(`/api/notes/${plan.id}`)) as Json;
  check(await until(async () => (await note()).comments?.[0]?.msgs.some((m: Json) => m.text === "Monday is quieter." && m.by.agent === id), 15e3), "it's woken, and answers under the comment", [heard, read]);
  check(/asked you this in a comment on the doc "Launch plan"/.test(heard) && /on "We ship on Friday\."/.test(heard) && /is Friday right\?/.test(heard), "told what it was asked, and where", heard);
  check(/We ship on Friday\./.test(read) && /is Friday right\?/.test(read) && !/\bab_/.test(read), "it reads the doc, and what's said on it", read);
  const now1 = await until(async () => ((await note()).suggestions?.length ? note() : null));
  check(now1?.suggestions[0].replace === "We ship on Monday." && now1.text.includes("We ship on Friday."), "and suggests an edit, which changes nothing until you take it", now1?.suggestions);
  check(now1?.agents?.length === 1 && now1.agents[0].id === id && now1.agents[0].role === "comment", "it can comment there, and no more", now1?.agents);
  // A reply goes to it, with nobody named.
  heard = "";
  await sleep(1600);
  grok.routine = async () => void (heard = (await grok.call("check_in")).text);
  await post(`/api/notes/${plan.id}/comments/${now1.comments[0].id}`, { text: "And the press?" });
  check(await until(() => /And the press\?/.test(heard), 15e3), "a reply under its answer goes to it", heard);
  check(!(await grok.call("list")).text.includes("Salaries") && /"Launch plan" \(doc/.test((await grok.call("list")).text), "it lists that doc, and no other");
  check((await grok.call("read", { doc: secret.id })).error, "and reads no other");

  // In a group it reads what's there, and a page in it, which it can't comment on.
  const page1 = await post("/api/pages", { title: "Numbers" });
  await post(`/api/groups/${gr.id}/items`, { kind: "page", id: page1.id });
  const put = await post(`/api/groups/${gr.id}/agents`, { agent: id });
  check(put.added_agents?.some((x: string) => /xAI gets everything in this group\./.test(x)), "put in a group, the page says its maker gets everything there", put);
  const inIt = await grok.call("read", { group: "Launch crew" });
  check(!inIt.error && /Ship Acme 2\./.test(inIt.text) && inIt.text.includes(page1.id) && !/\bab_/.test(inIt.text), "it reads the group, and what's in it", inIt.text);
  const num = await grok.call("read", { page: page1.id });
  check(!num.error && /You can read it, not comment on it/.test(num.text) && (await grok.call("comment", { page: page1.id, text: "x" })).error, "a page there it reads, and doesn't comment on", num.text);
  await post(`/api/groups/${gr.id}/agents`, { agent: id, remove: true });
  await post(`/api/notes/${plan.id}/agents`, { agent: id, remove: true });
  check((await grok.call("read", { group: gr.id })).error && (await grok.call("read", { page: page1.id })).error && (await grok.call("read", { doc: plan.id })).error, "taken off, it reads none of them");

  /* ---------- what it can't do ---------- */
  const other = await post("/api/bots", { name: "Muse", maker: "muse" });
  const muse = await fakeGrokbot({ name: "Muse" });
  muse.read(other.message);
  check(!other.message.includes(other.key) && /secure credential prompt/.test(other.message), "Muse's message keeps the key out of the chat");
  check([made, other].every((x) => /don't install Tailscale or join my tailnet/.test(x.message)), "and a bot is told the address needs no tailnet", other.message);
  muse.use(other.key);
  check((await muse.call("say", { thread: tid, text: "hi" })).error && (await muse.call("send_file", { thread: tid, name: "a", text: "b" })).error, "one bot can't write on another's thread");
  const stolen = await muse.call("post", { id: pid, reply: "hi" });
  check(stolen.error && /You have no post/.test(stolen.text) && !/ab_/.test(stolen.text), "or answer under another's post", stolen.text);
  const m1 = (await muse.call("set_up")).text;
  check(/^Step 1 of 3/.test(m1) && !/webhook/.test(m1), "Muse's setup has no webhook in it", m1);
  const alone = (text: string, name: string) => /with this instruction:\nCall the agentbook connector's check_in tool/.test(text) && /agentbook can't call you/.test(text) && !/the same instruction|a call doesn't reach you/.test(text) && text.includes(`call set_up with bot "${name}" and done "routine"`);
  check(alone(m1, "Muse"), "and its routine is told whole, as the only way it hears from you", m1);
  const third = await post("/api/bots", { name: "Acme Scout", maker: "grok" });
  const scout = await fakeGrokbot({ name: "Acme Scout" });
  scout.read(third.message);
  await scout.call("set_up");
  const n2 = (await scout.call("set_up", { skip: "webhook", note: "No webhooks here" })).text;
  check(/^Step 2 of 3/.test(n2) && alone(n2, "Acme Scout"), "so is that of one that couldn't make a webhook", n2);
  await scout.close();
  await post(`/api/bots/${third.agent}`, { do: "remove" });
  await muse.call("set_up", { skip: "routine", note: "I can't run on a schedule" });
  check((await until(async () => (await agent(other.agent))?.bot?.notes?.routine)) === "I can't run on a schedule", "a step it can't do says why on its page");
  const mt = /id is "([^"]+)"/.exec((await muse.call("open_thread", { title: "Many", text: "x" })).text)?.[1];
  let asks = 0;
  for (let i = 0; i < 25; i++) if (!(await muse.call("ask", { thread: mt, question: `Q${i}?` })).error) asks++;
  check(asks === 20, "it asks only so much in an hour", asks);
  await muse.close();
  let blocked = false;
  for (let i = 0; i < 12 && !blocked; i++) blocked = (await grok.call("open_thread", { title: `T${i}`, text: "x" })).error;
  check(blocked, "it opens only so many threads a day");

  /* ---------- waiting, and waking it again ---------- */
  grok.routine = async () => {};
  await sleep(1600);
  const before = grok.woken.length;
  await post(`/api/sessions/${encodeURIComponent(tid)}/messages`, { text: "One more thing" });
  check(await until(() => grok.woken.length === before + 2, 12e3), "one that doesn't come is called once more");
  check(await until(async () => /hasn't picked this up/.test((await thread(tid))?.doing || ""), 15e3), "then the thread says it hasn't picked it up", (await thread(tid))?.doing);
  const late = await grok.call("check_in");
  check(/One more thing/.test(late.text), "and it's still there when it does");
  check(/Nothing new is waiting/.test((await grok.call("check_in")).text) && /One more thing/.test((await grok.call("check_in", { again: true })).text), "given once, and again when it asks");

  check(await until(async () => (await grok.call("check_in", { peek: true }), await sleep(1500), (await thread(going))?.state !== "working"), 25e3), "a thread it left alone stops counting as working, though it calls all the while");

  /* ---------- agentbook-bot ---------- */
  const tool = path.join(HOME, "agentbook-bot");
  fs.writeFileSync(tool, await (await fetch(`http://127.0.0.1:${BOTS}/bot`)).text(), { mode: 0o755 });
  const sh = (...args: string[]) => new Promise<{ code: number; out: string }>((r) => execFile("/bin/sh", [tool, ...args], { env: { PATH: process.env.PATH, HOME, AGENTBOOK_BOT_URL: `http://127.0.0.1:${BOTS}`, AGENTBOOK_BOT_KEY: made.key, AGENTBOOK_BOT_NAME: "Acme Cofounder" } }, (e, out, err) => r({ code: e ? Number(e.code) || 1 : 0, out: out + err })));
  const t = await sh("test");
  check(t.code === 0 && /It works/.test(t.out), "agentbook-bot: its test", t);
  const p2 = await sh("post", "--title", "From the shell", "--text", "It's \"quoted\" & 100% é\nsecond line", "--button", "Yes", "--button", "Not now");
  check(p2.code === 0 && (await until(async () => (await feed()).find((x) => x.title === "From the shell")))?.buttons?.length === 2, "agentbook-bot: posts, with what a shell would trip over", p2);
  check((await feed()).find((x) => x.title === "From the shell")?.text === "It's \"quoted\" & 100% é\nsecond line", "agentbook-bot: word for word");
  fs.writeFileSync(path.join(HOME, "re port é.csv"), "a,b\n1,2\n");
  const f = await sh("file", path.join(HOME, "re port é.csv"), "--thread", tid, "--title", "Numbers");
  check(f.code === 0 && (await until(async () => (await get(`/api/sessions/${encodeURIComponent(tid)}`)).files?.some((x: Json) => /^re port/.test(x.name) && x.title === "Numbers" && x.size === 8))), "agentbook-bot: sends a file from its own computer", f);
  const ls = await sh("list");
  check(ls.code === 0 && /You're on no group/.test(ls.out), "agentbook-bot: lists what it's on", ls);
  check((await sh("say", "--thread", "nope", "--text", "x")).code !== 0, "agentbook-bot: says when it didn't work");

  /* ---------- Muse's steps, from its own computer ---------- */
  const museId = other.agent as string;
  const m2 = (await muse.call("set_up")).text;
  const m3 = (await muse.call("post", { title: "Hi from Muse", text: "I'm Muse.", quiet: true }), await muse.call("set_up")).text;
  check(/^Step 3 of 3/.test(m3) && /agentbook-bot send-steps/.test(m3) && /every minute, and never wakes you/.test(m3) && !m3.includes(other.key), "set_up then asks Muse to send its steps, from a hook", [m2, m3]);
  const SESS = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-muse-")));
  const line = (seq: number, item: object, more: object = {}) => JSON.stringify({ type: "item", seq, source: "chat", item, created_at: new Date(Date.UTC(2026, 11, 17, 12, 0, seq)).toISOString(), row_created_at: "2026-12-17T12:00:00Z", ...more }) + "\n";
  const write = (rel: string, text: string, append = false) => {
    const f = path.join(SESS, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    (append ? fs.appendFileSync : fs.writeFileSync)(f, text);
  };
  const ab = (tool: string, call: string, args: object) => ({ type: "function_call", call_id: call, name: `agentbook__${tool}`, arguments: JSON.stringify({ bot: "Muse", ...args }) });
  const out = (call: string, output: string, success = true) => ({ type: "function_call_output", call_id: call, output, success });
  // A chat with its person in its own app, with a step that failed, its key in a command, and a line still being written.
  write("agent-chat/sessions/s1.jsonl", JSON.stringify({ type: "session_header", version: 1, session_id: "s1", agent_id: "agent-chat", created_at: "2026-12-17T12:00:00Z" }) + "\n"
    + line(1, { type: "message", role: "user", text: "Find me three cafés near the office" })
    + line(2, { type: "message", role: "developer", text: "You are Muse." })
    + line(3, { type: "thinking", thinking: "Let me search.", signature: "sig" })
    + line(4, { type: "message", role: "assistant", text: "Looking." })
    + line(5, { type: "function_call", call_id: "c1", name: "web_search", arguments: JSON.stringify({ query: "cafés near the office" }) })
    + line(6, out("c1", "3 results"))
    + line(7, { type: "function_call", call_id: "c2", name: "bash", arguments: JSON.stringify({ command: `printf 'AGENTBOOK_BOT_KEY=${other.key}' > ~/.agentbook-bot` }) })
    + line(8, out("c2", "permission denied", false))
    + line(9, { type: "message_parts", role: "assistant", parts: [{ type: "text", text: "Here are three: A, B, C." }, { type: "file_ref", name: "map.png" }] })
    + JSON.stringify({ type: "compaction_checkpoint", compaction_id: "x", trigger: "auto", summary: "s", first_kept_seq: 1, checkpoint_seq: 9, tokens_before: 1, tokens_after: 1, will_retry: false, details_json: "{}", created_at: "2026-12-17T12:01:00Z" }) + "\n"
    + '{"type":"item","seq":10,"source":"chat","item":{"type":"message","role":"assistant","te');
  // A run that checked in, and worked on what was waiting.
  write("agent-run1/sessions/r1.jsonl", line(1, { type: "message", role: "user", text: "Call the agentbook connector's check_in tool with bot \"Muse\", and do what it says." })
    + line(2, ab("check_in", "k1", {}))
    + line(3, out("k1", `One thing is waiting for you.\n\nOn your thread "Many" (id "${mt}"), from your person:\nhi`))
    + line(4, { type: "function_call", call_id: "k2", name: "bash", arguments: JSON.stringify({ command: "ls ~/notes" }) })
    + line(5, out("k2", "a.md"))
    + line(6, ab("say", "k3", { thread: mt, text: `Done. ${"x".repeat(5000)}` }))
    + line(7, out("k3", "Said it.")));
  // One that found nothing waiting.
  write("agent-run2/sessions/r2.jsonl", line(1, { type: "message", role: "user", text: "Agentbook check-in: call check_in." })
    + line(2, ab("check_in", "q1", {}))
    + line(3, out("q1", "Nothing is waiting for you."))
    + line(4, { type: "message", role: "assistant", text: "Nothing to do." }));
  // One of its helpers' runs: it starts with a message too, from another source.
  write("agent-feed/sessions/f1.jsonl", line(1, { type: "message", role: "user", text: "## The reading day" }, { source: "runtime.feed" })
    + line(2, { type: "message", role: "assistant", text: "Three cards." }, { source: "runtime.feed" }));
  const museSh = (...args: string[]) => new Promise<{ code: number; out: string }>((r) => execFile("/bin/sh", [tool, ...args], { env: { PATH: process.env.PATH, HOME, AGENTBOOK_BOT_URL: `http://127.0.0.1:${BOTS}`, AGENTBOOK_BOT_KEY: other.key, AGENTBOOK_BOT_NAME: "Muse", AGENTBOOK_BOT_SESSIONS: SESS } }, (e, o, err) => r({ code: e ? Number(e.code) || 1 : 0, out: o + err })));
  const threadsOf = async (a: string) => (await state()).sessions.filter((x: Json) => x.agent === a) as Json[];
  const before2 = (await threadsOf(museId)).length;
  const first = await museSh("send-steps");
  check(first.code === 0 && /Sent \d+ bytes/.test(first.out), "agentbook-bot send-steps: sends Muse's sessions", first);
  const chat = await until(async () => (await threadsOf(museId)).find((x) => x.title === "Find me three cafés near the office"));
  check(!!chat && (await threadsOf(museId)).length === before2 + 1, "a chat with its person is a thread of Muse's, and neither a run that found nothing nor a helper's run is one", (await threadsOf(museId)).map((x) => x.title));
  const said = async (sid: string) => (await messages(sid)).map((x) => `${x.from}: ${x.text}`);
  const stepsOf = async (sid: string) => ((await get(`/api/sessions/${encodeURIComponent(sid)}/steps`)).steps || []) as Json[];
  check(JSON.stringify(await said(chat!.id)) === JSON.stringify(["human: Find me three cafés near the office", "agent: Here are three: A, B, C."]), "on the thread: what you said, and its answer", await said(chat!.id));
  const cs = await stepsOf(chat!.id);
  check(cs.some((x) => x.kind === "tool" && x.tool === "web_search" && x.done && !x.error) && cs.some((x) => x.kind === "tool" && x.error === "permission denied") && cs.some((x) => x.kind === "say" && x.text === "Looking."), "and the tools it used, one that failed too", cs);
  check(!cs.some((x) => /Let me search|You are Muse/.test(JSON.stringify(x))), "never its thinking, or what its makers told it", cs);
  check(!JSON.stringify(await get(`/api/sessions/${encodeURIComponent(chat!.id)}/steps`)).includes(other.key) && !holdsKey(HOME, other.key).length, "its key, in a command it ran, is neither shown nor kept");
  const ms = await stepsOf(mt!);
  check(ms.some((x) => x.title === "Check in on agentbook") && ms.some((x) => x.kind === "tool" && /ls ~\/notes/.test(JSON.stringify(x))) && !ms.some((x) => /agentbook__say/.test(String(x.tool))), "a run that checked in shows its steps on the thread it worked on, with no step for what it said there", ms);
  check(!(await said(mt!)).some((x) => /check_in tool/.test(x)), "and not the instruction its routine gave it", await said(mt!));
  check((await until(async () => (await agent(museId))?.bot?.steps?.steps)) && /You're set up/.test((await muse.call("set_up")).text), "once its steps come, its setup is done");
  fs.rmSync(path.join(HOME, ".agentbook-bot-steps"));
  fs.rmSync(path.join(HOME, ".agentbook-bot-steps.looked"));
  await museSh("send-steps");
  await sleep(300);
  check((await said(chat!.id)).length === 2 && (await stepsOf(chat!.id)).length === cs.length, "sent again from the start, nothing is there twice", await said(chat!.id));
  write("agent-chat/sessions/s1.jsonl", 'xt":"And D."},"created_at":"2026-12-17T12:00:10Z"}\n', true);
  const more = await museSh("send-steps");
  check(more.code === 0 && (await until(async () => (await said(chat!.id)).includes("agent: And D."))), "the line it was writing comes once it's whole", [more, await said(chat!.id)]);
  check((await museSh("send-steps")).out === "", "and with nothing new, it sends nothing");
  fs.rmSync(SESS, { recursive: true, force: true });
  const chatOf = (session: string, n: number) => fetch(`http://127.0.0.1:${BOTS}/v1/steps?bot=Muse&agent=agent-x&session=${session}`, { method: "POST", headers: { authorization: `Bearer ${other.key}` }, body: line(1, { type: "message", role: "user", text: `Chat ${n}` }) + line(2, { type: "message", role: "assistant", text: "ok" }) });
  const [c2, c3, c4] = [await chatOf("c2", 2), await chatOf("c3", 3), await chatOf("c4", 4)];
  check(c2.ok && c3.ok && c4.status === 400 && /3 threads made from your sessions in a day/.test(await c4.text()) && !(await threadsOf(museId)).some((x) => x.title === "Chat 4"), "only so many chats a day become threads", [c2.status, c3.status, c4.status]);

  /* ---------- pause, a new key, a restart ---------- */
  await post(`/api/bots/${id}`, { do: "pause" });
  const paused = await grok.call("check_in");
  check(paused.error && /paused you/.test(paused.text), "paused, it's turned away", paused.text);
  check((await fileThere()) === 404, "and so is whoever has the address of a file you sent it");
  await post(`/api/bots/${id}`, { do: "resume" });
  check(!(await grok.call("check_in")).error && (await fileThere()) === 200, "and back, the file too");
  const fresh = await post(`/api/bots/${id}`, { do: "new_key" });
  check(/^abb_/.test(fresh.key) && fresh.key !== made.key && !(await grok.call("check_in")).error, "a new key, and the old one works a while longer");
  await post(`/api/sessions/${encodeURIComponent(tid)}/messages`, { text: "Before the restart" });
  await sleep(500);
  await stop();
  check((await fetch(`http://127.0.0.1:${BOTS}/bot`).catch(() => null)) === null, "its port stops with agentbook");
  await start();
  check(await portUp(), "and comes back with it");
  grok.use(fresh.key);
  check(/Before the restart/.test((await grok.call("check_in")).text), "what waited is still there, with the new key");
  check((await agent(id))?.bot?.steps.woke && (await thread(tid))?.title === "Launch post for Friday", "and so are its setup and its threads");
  check((await get(`/api/sessions/${encodeURIComponent(chat!.id)}/steps`)).steps?.some((x: Json) => x.tool === "web_search"), "and the steps Muse sent");

  /* ---------- on the internet ---------- */
  const a0 = (await get("/api/bots")).address;
  check(a0.on === false && a0.port === BOTS, "its address starts off the internet", a0);
  const on = await post("/api/bots/address", { on: true });
  check(on.address?.on && on.address.url === "https://mybox.tail0.ts.net:10000", "turned on, it takes a port with nothing on it", on);
  const asked = ts().asked as string[];
  check(asked.includes(`funnel --bg --https=10000 http://127.0.0.1:${BOTS}`) && !asked.some((x) => /reset/.test(x)), "for its own port only", asked);
  const again = await post(`/api/bots/${id}`, { do: "new_key" });
  check(again.message.includes("https://mybox.tail0.ts.net:10000/mcp"), "and the message has that address in it");
  const offed = await post("/api/bots/address", { on: false });
  check(offed.address?.on === false && Object.keys(ts().serve.Web).length === 2 && ts().serve.Web["mybox.tail0.ts.net:443"], "turned off, only its own goes", ts().serve);
  setTs({ serve: { ...ts().serve, TCP: { ...ts().serve.TCP, 10000: {} }, Web: { ...ts().serve.Web, "mybox.tail0.ts.net:10000": { Handlers: { "/": { Proxy: "http://127.0.0.1:1" } } } } } });
  const full = await post("/api/bots/address", { on: true });
  check(!full.address?.on && /all in use/.test(full.address?.error), "with every port taken, it says so and takes none", full);
  const left = ts().serve;
  delete left.TCP[10000];
  delete left.Web["mybox.tail0.ts.net:10000"];
  setTs({ serve: left, asks: true });
  const link = await post("/api/bots/address", { on: true });
  check(/approval first/.test(link.address?.error) && /^https:\/\/login\.tailscale\.com\//.test(link.address?.link), "where Tailscale wants your approval, it links to that", link);
  setTs({ asks: false, stopped: true });
  check(/isn't running/.test((await post("/api/bots/address", { on: true })).address?.error), "and it says when Tailscale isn't running");

  // What Tailscale says that can't be read is never taken for nothing being there.
  setTs({ stopped: false, warn: true });
  check((await post("/api/bots/address", { on: true })).address?.on && ts().serve.AllowFunnel["mybox.tail0.ts.net:10000"], "a warning beside its answer doesn't matter");
  setTs({ garbled: true });
  const blind = await post("/api/bots/address", { on: false });
  check(blind.address?.on === true && /may still be open/.test(blind.address.error) && ts().serve.AllowFunnel["mybox.tail0.ts.net:10000"], "when it can't be read, turning it off never says it's off", blind);
  setTs({ garbled: false, stuck: true });
  const stuck = await post("/api/bots/address", { on: false });
  check(stuck.address?.on === true && /still open on port 10000/.test(stuck.address.error), "nor when it stays open", stuck);
  const two = ts().serve;
  two.Web["mybox.tail0.ts.net:10000"].Handlers["/notes"] = { Proxy: "http://127.0.0.1:1" };
  setTs({ stuck: false, serve: two });
  const off1 = await post("/api/bots/address", { on: false });
  check(off1.address?.on === false && !ts().serve.Web["mybox.tail0.ts.net:10000"].Handlers["/"] && ts().serve.Web["mybox.tail0.ts.net:10000"].Handlers["/notes"], "with another path on its port, only its own goes", ts().serve);
  const three = ts().serve;
  delete three.Web["mybox.tail0.ts.net:10000"];
  delete three.TCP[10000];
  delete three.AllowFunnel["mybox.tail0.ts.net:10000"];
  setTs({ serve: three, garbled: true });
  const none = await post("/api/bots/address", { on: true });
  check(!none.address?.on && /nothing was changed/.test(none.address?.error) && Object.keys(ts().serve.Web).length === 2, "and it takes no port when it can't tell which are free", none);
  setTs({ garbled: false });
  setTs({ mute: true });
  const maybe = await post("/api/bots/address", { on: true });
  check(maybe.address?.on === true && /doesn't say whether/.test(maybe.address.error), "opened, and then not read, it counts as on", maybe);
  setTs({ mute: false, garbled: false });
  await post("/api/bots/address", { on: false });
  check(!ts().serve.Web["mybox.tail0.ts.net:10000"], "and can be turned off");
  check((await post("/api/bots/address", { on: true })).address?.on, "on again");
  fs.renameSync(TS_BIN, `${TS_BIN}.away`);
  const lost = await post("/api/bots/address", { on: false });
  fs.renameSync(`${TS_BIN}.away`, TS_BIN);
  check(lost.address?.on === true && /may still be open/.test(lost.address.error), "with tailscale gone, it doesn't say it's off", lost);
  // The bots' port is another after a restart, and the address leads to the old one.
  await stop();
  env.AGENTBOOK_BOTS_PORT = String(BOTS + 1);
  await start();
  const led2 = await until(async () => /still leads to port/.test((await get("/api/bots")).address?.error || ""));
  check(led2, "with another port, it says the address leads to the old one", (await get("/api/bots")).address);
  check((await post("/api/bots/address", { on: false })).address?.on === false && !ts().serve.Web["mybox.tail0.ts.net:10000"], "which turning it off closes", ts().serve);
  await stop();
  env.AGENTBOOK_BOTS_PORT = String(BOTS);
  await start();
  await portUp();
  check((await post("/api/bots/address", { on: true })).address?.on, "and on once more");
  // While agentbook was stopped, another program took the port the address leads to.
  await stop();
  const free2 = await squat();
  await start();
  const shut = await until(async () => ((await get("/api/bots")).address?.on === false ? (await get("/api/bots")).address : null), 25e3);
  check(shut && /in use by another program, so agentbook turned the public address off/.test(shut.error) && !ts().serve.Web["mybox.tail0.ts.net:10000"], "with another program on the port it leads to, the address is turned off, and says why", [shut, ts().serve]);
  await free2();
  check(await portUp(40e3), "the bots' port is back once that program goes");
  check((await get("/api/bots")).address.on === false && /turned the public address off/.test((await get("/api/bots")).address.error), "but not the address, which is yours to turn on");
  const back = await post("/api/bots/address", { on: true });
  check(back.address?.on && !back.address.error, "and turned on, it says nothing more of it", back);

  /* ---------- no key is written down ---------- */
  const holds = (d: string, key: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((f) => {
    const p = path.join(d, f.name);
    return f.isDirectory() ? holds(p, key) : f.isFile() && fs.readFileSync(p).includes(key) ? [path.relative(HOME, p)] : [];
  });
  const written = [made.key, fresh.key, other.key].flatMap((k) => holds(HOME, k));
  check(!written.length, "none of its keys is in any file of agentbook's", written);

  /* ---------- removing one ---------- */
  const outs = () => fs.readdirSync(path.join(HOME, "cli", "bots", "out")).length;
  check((await fileThere()) === 200 && outs() > 0, "a file you sent it is still there for its day");
  await post(`/api/bots/${id}`, { do: "remove" });
  check((await grok.rpc("ping")).status === 401, "removed, its key is no good");
  check((await fileThere()) === 404 && outs() === 0, "nor the address of a file you sent it, which is deleted", [await fileThere(), outs()]);
  check(await until(async () => !(await state()).agents.some((x) => x.id === id && !x.gone)), "and it leaves your agents");
  check((await messages(tid)).length > 0, "its threads stay to read");
  await post(`/api/bots/${other.agent}`, { do: "remove" });
  check(await until(async () => (await fetch(`http://127.0.0.1:${BOTS}/bot`).catch(() => null)) === null), "with no bot left, nothing answers");
  check(!ts().serve.Web["mybox.tail0.ts.net:10000"] && (await get("/api/bots")).address.on === false, "and the address went with the last one", ts().serve);

  /* ---------- what's no address to call ---------- */
  const bads = ["http://api.x.ai/h", "https://127.0.0.1/h", "https://localhost/h", "https://[::1]/h", "https://brick.tail0.ts.net/h", "https://printer.local/h", "https://u:p@api.x.ai/h", "https://10.0.0.1/h", "https://2130706433/h", "nope", "https://localhost./h", "https://brick.tail0.ts.net./h", "https://nas.local./h", "https://metadata.google.internal./h"];
  check(bads.every((u) => webhookProblem(u)) && !webhookProblem("https://api2.cursor.sh/automations/webhook/1"), "only a public https name is one to call", bads.filter((u) => !webhookProblem(u)));
  const led = await new Promise((r) => publicLookup("localhost", { all: true }, (e) => r(e?.code)));
  check(led === "ENOTPUBLIC" && !isPublic("127.0.0.1") && !isPublic("100.90.1.2"), "and one that leads to this machine is refused as it connects", led);
} catch (e) {
  check(false, `it ran through: ${e.stack}`, serverLog.slice(-1500));
} finally {
  await stop().catch(() => {});
  await grok.close();
  site.close();
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
