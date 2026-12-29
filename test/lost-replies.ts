#!/usr/bin/env node
// A reply that ended a Claude Code turn gets onto its thread once, whatever went wrong on the way: agentbook-cli too
// busy to answer the Stop hook, off as the turn ended, the hook killed before it sent anything, or its answer lost.
// agentbook-cli adds it from the session's transcript: in its own turn, when it was said, with its verdict and pictures.
// Run: node test/lost-replies.ts [another checkout's root, to run its agentbook]

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cliKey, freePort, halves, spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(process.argv[2] || path.join(TEST, ".."));
const ROOT = path.join(REPO, "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-lost-replies-"));
const PORT = testPort(5700);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300",
  AGENTBOOK_SLEEP_AFTER_MIN: "0",
  AGENTBOOK_MAX_AWAKE: "0",
  AGENTBOOK_TURN_LOST_MS: "1500",
  AGENTBOOK_REPLY_WAIT_MS: "2500",
  AGENTBOOK_NEWS_TURN_MS: "1500",
  AGENTBOOK_NEWS_MS: "300",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
const projects = path.join(HOME, "claude", "projects", "-app");
fs.mkdirSync(projects, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 12000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};
const now = () => new Date().toISOString();

// A Claude Code session as its hooks and transcript have it. Its hooks go to `to` (agentbook unless a test says).
let COOKIE = "";
const get = async (p: string): Promise<Json> => (await fetch(URL + p, { headers: { cookie: COOKIE } })).json();
const rows: Json[] = [];
let pids = 7000;
function session(id: string) {
  const pid = ++pids;
  const file = path.join(projects, `${id}.jsonl`);
  const write = (e: object) => fs.appendFileSync(file, JSON.stringify({ uuid: crypto.randomUUID(), timestamp: now(), sessionId: id, cwd: project, entrypoint: "cli", version: "2.1.358", ...e }) + "\n");
  const args = (event: string) => [path.join(ROOT, "hooks", "hook.ts"), event];
  const envTo = (to: string) => ({ ...env, AGENTBOOK_URL: to, AGENTBOOK_PID: String(pid), CLAUDE_JOB_DIR: path.join(HOME, "claude", "jobs", id) });
  const input = (o: object) => JSON.stringify({ session_id: id, transcript_path: file, cwd: project, ...o });
  const hook = (event: string, o: object = {}, to = URL) => spawnSync(process.execPath, args(event), { input: input(o), env: envTo(to), encoding: "utf8", timeout: 20000 });
  const proc = `${os.hostname().split(".")[0]}-${pid}`;
  const call = (route: string, body: object) => fetch(`http://127.0.0.1:${halves(PORT).cli}/api/procs/${encodeURIComponent(proc)}/${route}`, { method: "POST", headers: { "content-type": "application/json", ...cliKey(HOME) }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<Json>);
  rows.push({ id, sessionId: id, kind: "background", state: "working", status: "idle", pid: process.pid, cwd: project, startedAt: Date.now() });
  fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify(rows));
  const s = {
    id, file, write, hook, call,
    // What `claude agents` lists it as: busy while its turn goes on.
    listed(status: "busy" | "idle") {
      rows.find((r) => r.id === id).status = status;
      fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify(rows));
    },
    start: () => hook("SessionStart", { source: "startup" }),
    // What Claude Code writes as a prompt comes, and its hook.
    typed: (text: string) => write({ type: "user", message: { role: "user", content: text } }),
    prompt(text: string) {
      s.typed(text);
      return hook("UserPromptSubmit", { prompt: text });
    },
    tool: () => write({ type: "assistant", message: { id: crypto.randomUUID(), role: "assistant", model: "claude-opus-5-6", stop_reason: "tool_use", content: [{ type: "text", text: "Looking at the cart." }, { type: "tool_use", id: crypto.randomUUID(), name: "Bash", input: { command: "ls" } }] } }),
    // Its closing words, as the transcript has them before the Stop hook runs: when they were said.
    says(text: string, more: object = {}) {
      const at = now();
      write({ type: "assistant", timestamp: at, message: { id: crypto.randomUUID(), role: "assistant", model: "claude-opus-5-6", stop_reason: "end_turn", content: [{ type: "text", text }] }, ...more });
      return at;
    },
    over: () => write({ type: "system", subtype: "stop_hook_summary", hookCount: 2, hookErrors: [], preventedContinuation: false }),
    stop: (text: string, to = URL) => hook("Stop", { stop_hook_active: false, last_assistant_message: text }, to),
    stopSoon: (text: string, to: string) =>
      new Promise<void>((resolve) => {
        const c = spawn(process.execPath, args("Stop"), { env: envTo(to), stdio: ["pipe", "ignore", "ignore"] });
        c.on("exit", () => resolve());
        c.stdin.end(input({ stop_hook_active: false, last_assistant_message: text }));
      }),
    thread: () => get(`/api/sessions/${id}`),
    said: async (): Promise<Json[]> => (await s.thread()).messages || [],
    texts: async () => (await s.said()).map((m) => m.text),
  };
  return s;
}
const inOrder = (texts: string[], ...want: string[]) => want.every((w, i) => texts.filter((t) => t === w).length === 1 && (!i || texts.indexOf(want[i - 1]) < texts.indexOf(w)));

const up = () => until(() => fetch(URL + "/api/health").then((r) => r.ok, () => false), 20000);
const ended = (c: ChildProcess) => new Promise<void>((r) => (c.exitCode !== null || c.signalCode ? r() : c.once("exit", () => r())));
let server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" }, REPO);

// Takes what a hook sends and never answers: agentbook-cli too busy to.
const deaf = net.createServer((c) => c.on("error", () => {}));
const DEAF = await freePort(5800);
await new Promise<void>((r) => deaf.listen(DEAF, "127.0.0.1", r));
// Passes what a hook sends on, and keeps the answer to what it says: agentbook-cli took it, too late for the hook.
let took = 0; // the messages it took
const mute = http.createServer((req, res) => {
  const body: Buffer[] = [];
  req.on("data", (c) => body.push(c));
  req.on("end", () => {
    const on = http.request({ host: "127.0.0.1", port: halves(PORT).cli, method: req.method, path: req.url, headers: { ...req.headers, host: `127.0.0.1:${halves(PORT).cli}` } }, (r) => {
      if (req.url?.endsWith("/messages")) {
        if (r.statusCode === 200) took++;
        return void r.resume();
      }
      res.writeHead(r.statusCode || 500, r.headers);
      r.pipe(res);
    });
    on.on("error", () => res.destroy());
    on.end(Buffer.concat(body));
  });
  res.on("error", () => {});
});
const MUTE = await freePort(5800);
await new Promise<void>((r) => mute.listen(MUTE, "127.0.0.1", r));

try {
  await up();
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  // ---------- nothing goes wrong ----------
  const fine = session("fine");
  fine.start();
  fine.prompt("Fix the cart");
  fine.says("Fixed the cart.");
  fine.stop("Fixed the cart.");
  fine.over();
  await sleep(3500);
  check(inOrder(await fine.texts(), "Fix the cart", "Fixed the cart."), "a reply its hook got here shows once, transcript or not");

  // ---------- agentbook-cli is up, and too busy to answer ----------
  const busy = session("busy");
  const shot = path.join(HOME, "shot.png");
  fs.writeFileSync(shot, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));
  busy.start();
  busy.listed("busy");
  busy.prompt("Move the tax");
  await busy.call("shape", { verdict: "done", line: "Tax is in the cart" });
  await sleep(1600);
  const REPLY = `Moved the tax into the cart.\n\n![The cart](${shot})`;
  const at = busy.says(REPLY);
  busy.stop(REPLY, `http://127.0.0.1:${DEAF}`);
  busy.over();
  busy.listed("idle");
  // From the feed: opening the thread would keep its turn off the bell.
  const card = async () => (await stateOf(get)).sessions.find((s: Json) => s.id === "busy");
  const m = await until(async () => (await card())?.last_messages?.find((x: Json) => x.text === REPLY));
  check(!!m, "agentbook-cli too busy to answer: the reply is on its thread");
  check(m?.at === at, `when it was said (${m?.at}, said ${at})`);
  check(m?.shape?.verdict?.line === "Tax is in the cart", "with its turn's verdict");
  const bell = await until(async () => (await get("/api/q/side")).data?.added?.find((x: Json) => x.kind === "news" && x.id === "busy"));
  check(bell?.text === "Tax is in the cart", `the bell rings for it (${bell?.text})`);
  await sleep(500);
  fs.rmSync(shot);
  const pic = await fetch(`${URL}/api/sessions/busy/picture?url=${encodeURIComponent(shot)}`, { headers: { cookie: COOKIE } });
  check(pic.status === 200, `and its picture is kept, its file gone since (${pic.status})`);
  busy.prompt("And the total?");
  busy.says("The total follows.");
  busy.stop("The total follows.");
  busy.over();
  await sleep(1500);
  const after = await busy.said();
  check(inOrder(after.map((x) => x.text), "Move the tax", REPLY, "And the total?", "The total follows."), "what's said next comes after it, and nothing twice");
  check(!after.find((x) => x.text === "The total follows.")?.shape?.verdict, "and the verdict isn't on the next reply");

  // ---------- the hook is killed before it sends anything ----------
  const killed = session("killed");
  killed.start();
  killed.prompt("Run the tests");
  await killed.call("shape", { verdict: "done", line: "All green" });
  killed.tool();
  killed.says("Done.");
  check(!!(await until(async () => (await killed.texts()).includes("Done."))), "a hook killed before it sent anything: the reply is there");
  check(!(await killed.texts()).includes("Looking at the cart."), "but not what Claude said on its way to it");
  killed.prompt("Again");
  const again = killed.says("Done.");
  killed.prompt("And once more"); // at once: the reply before it isn't waited for
  const twice = await killed.said();
  check(twice.map((x) => x.text).join("|") === "Run the tests|Done.|Again|Done.|And once more" && twice[3].at === again, `one lost right before the next prompt goes before it, the same words too (${twice.map((x) => x.text).join("|")})`);
  check(twice[1]?.shape?.verdict?.line === "All green" && !twice[3]?.shape?.verdict, "the verdict on the reply of its own turn");
  killed.says("Done.");
  killed.stop("Done.");
  killed.over();
  await sleep(3500);
  check((await killed.texts()).join("|") === "Run the tests|Done.|Again|Done.|And once more|Done.", "and the same words from the hook of a later turn are that turn's");

  // ---------- agentbook-cli took it, and its answer came too late ----------
  const late = session("late");
  late.start();
  late.prompt("Sort the list");
  late.says("Sorted the list.");
  await late.stopSoon("Sorted the list.", `http://127.0.0.1:${MUTE}`);
  late.over();
  await sleep(3500);
  check(took === 1 && inOrder(await late.texts(), "Sort the list", "Sorted the list."), "agentbook-cli took it but its answer never came: once");
  // The other way round: heard only once its transcript had it added.
  late.prompt("Reverse it");
  late.says("Reversed.");
  const sent = now();
  late.over();
  await until(async () => (await late.texts()).includes("Reversed."));
  late.prompt("Thanks");
  const dup = await late.call("messages", { from: "agent", via: "terminal", at: sent, text: "Reversed." });
  check(!!dup.skipped && inOrder(await late.texts(), "Reverse it", "Reversed.", "Thanks"), "and heard after its transcript had it added, past the next prompt: once");

  // ---------- what never was a reply ----------
  const quiet = session("quiet");
  quiet.start();
  quiet.prompt("Look around");
  quiet.tool(); // a turn that ends with nothing said
  quiet.over();
  quiet.typed("Try the API");
  quiet.says("API Error: Overloaded", { isApiErrorMessage: true });
  quiet.typed("In a script");
  quiet.says("Said to a script.", { entrypoint: "sdk-cli" });
  quiet.says("A subagent's words.", { isSidechain: true });
  quiet.over();
  quiet.prompt("Answer there");
  await quiet.call("messages", { from: "agent", text: "Answered on agentbook." });
  quiet.says("I answered on agentbook.");
  quiet.over();
  await sleep(3500);
  const none = (await quiet.said()).filter((x) => x.from === "agent").map((x) => x.text);
  check(none.join("|") === "Answered on agentbook.", `nothing said, an API error, a headless run, a subagent and a reply left out on purpose stay out (${none.join("|")})`);

  // ---------- agentbook-cli is off as turns end ----------
  const away = session("away");
  away.start();
  away.prompt("Ship the page");
  await away.call("shape", { verdict: "done", line: "The page is live" });
  await sleep(500);
  server.kill();
  await ended(server);
  const one = away.says("Shipped the page.");
  away.stop("Shipped the page.");
  away.over();
  await sleep(50);
  away.typed("And the docs?"); // typed in a terminal, with agentbook off
  away.hook("UserPromptSubmit", { prompt: "And the docs?" });
  const two = away.says("Shipped the docs.");
  away.stop("Shipped the docs.");
  away.over();
  const before = { fine: 2, late: 5 };
  await sleep(1000);
  server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" }, REPO);
  await up();
  await until(async () => (await away.texts()).includes("Shipped the docs."), 20000);
  const back = (await away.said()).filter((x) => x.from === "agent");
  check(back.map((x) => x.text).join("|") === "Shipped the page.|Shipped the docs." && back[0].at === one && back[1].at === two, `agentbook-cli off as two turns ended: both replies are there when it's back, when they were said (${back.map((x) => x.text).join("|")})`);
  check(back[0]?.shape?.verdict?.line === "The page is live" && !back[1]?.shape, "the verdict on the one it was for");
  await sleep(3000);
  check((await fine.texts()).length === before.fine && (await late.texts()).length === before.late && (await away.said()).filter((x) => x.from === "agent").length === 2, "and a restart adds nothing twice");

  // ---------- a thread off agentbook ----------
  const off = session("off");
  off.start();
  off.prompt("Something private");
  await off.call("off", {});
  off.says("Kept to myself.");
  off.over();
  await sleep(3000);
  await fetch(`${URL}/api/sessions/off/off`, { method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify({ off: false }) });
  await until(async () => !(await off.thread()).off);
  off.typed("Back");
  off.says("Back again.");
  off.over();
  check(!!(await until(async () => (await off.texts()).includes("Back again."))) && !(await off.texts()).includes("Kept to myself."), "what was said while a thread was off agentbook stays off, followed again or not");
} finally {
  server.kill();
  deaf.close();
  mute.closeAllConnections();
  mute.close();
}
console.log(failures ? `\n${failures} check(s) failed\n(test data in ${HOME}, kept a day)` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
