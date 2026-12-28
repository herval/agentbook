#!/usr/bin/env node
// Claude Code hangs as agentbook wakes a session: your message says how long agentbook waited, and names the Mac's
// keychain when Claude Code waits for that (a prompt open on the Mac's screen). Retry sends the message once Claude
// Code answers again.
// Run: node test/claude-hangs.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-claude-hangs-"));
const PORT = testPort(5100);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300",
  AGENTBOOK_CLAUDE_RUN_MS: "2000",
  AGENTBOOK_SLEEP_AFTER_MIN: "0",
  AGENTBOOK_MAX_AWAKE: "0",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
const idle = path.join(HOME, "dev", "app");
fs.mkdirSync(idle, { recursive: true });
fs.mkdirSync(path.join(HOME, "claude"), { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};
let COOKIE = "";
const call = (p: string, opts: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {}) => fetch(URL + p, { ...opts, headers: { ...(opts.headers || {}), cookie: COOKIE } });
const get = async (p: string): Promise<Json> => (await call(p)).json();
const post = async (p: string, body?: unknown): Promise<Json> => {
  const r = await call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, ...data };
};
const calls = () => (fs.existsSync(path.join(FAKE, "calls.jsonl")) ? fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : []);
const hook = (event, input, pid, cwd) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ cwd, ...input }), env: { ...env, AGENTBOOK_PID: String(pid) }, encoding: "utf8", timeout: 15000 });
const resumes = (id, mark) => calls().slice(mark).filter((c) => c.args.includes("--resume") && c.args[c.args.indexOf("--resume") + 1] === id);
const thread = (id) => get(`/api/sessions/${id}`);

// A background session, idle between turns, the way `claude agents` lists it.
const IDLE = "bg-idle";
fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ id: IDLE, sessionId: IDLE, kind: "background", state: "working", status: "idle", cwd: idle, pid: 5000, name: IDLE }]));
fs.mkdirSync(path.join(HOME, "claude", "jobs", IDLE), { recursive: true });
fs.writeFileSync(path.join(HOME, "claude", "jobs", IDLE, "state.json"), JSON.stringify({ state: "working", tempo: "idle", respawnFlags: [], sessionId: IDLE, inFlight: { tasks: 0, queued: 0, kinds: [] }, fan: [] }));

const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
try {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) break;
    } catch {}
    await sleep(100);
  }
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  hook("SessionStart", { session_id: IDLE, source: "startup" }, 7000, idle);
  hook("UserPromptSubmit", { prompt: "Fix the build" }, 7000, idle);
  hook("Stop", { stop_hook_active: false, last_assistant_message: "Fixed. Commit it?" }, 7000, idle);
  check(!!(await until(async () => (await thread(IDLE)).rt?.kind === "background" && !(await thread(IDLE)).busy, 6000)), "a background session, idle between turns");

  const hangs = path.join(FAKE, "hangs");
  const failed = async (text: string) => (await until(async () => (await thread(IDLE)).messages?.find((m) => m.text === text && m.failed), 15000))?.failed.error || "";

  fs.writeFileSync(hangs, "");
  await post(`/api/sessions/${IDLE}/messages`, { text: "Commit it" });
  const plain = await failed("Commit it");
  check(/Claude Code didn't answer in 2 seconds\.$/.test(plain), `a message Claude Code never took says how long agentbook waited (${plain})`);

  fs.writeFileSync(hangs, "keychain");
  await post(`/api/sessions/${IDLE}/messages`, { text: "Push it" });
  const stuck = await failed("Push it");
  check(/didn't answer in 2 seconds: the keychain on \S+ is stuck\. Answer the keychain prompt on the screen of \S+, then retry\.$/.test(stuck), `one that waits for the keychain says so (${stuck})`);

  fs.rmSync(hangs);
  const mark = calls().length;
  const m = (await thread(IDLE)).messages.find((x) => x.text === "Push it");
  const again = await post(`/api/sessions/${IDLE}/messages/${encodeURIComponent(m.id)}/retry`);
  check(again.status < 300 && !!(await until(() => resumes(IDLE, mark)[0], 8000)), "and Retry wakes the session once Claude Code answers again");
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
