#!/usr/bin/env node
// Claude Code's list of what a background session has going can be out of date: one that hit its usage limit went on
// naming a command that had failed two days before, so its thread said it was working, with a Stop that found nothing
// to stop. What the session's transcript says ended isn't shown as going, doesn't hold what you queue, and doesn't keep
// the session up. A subagent that ended can go on (it's sent a message), so for those the list stands.
// Run: node test/ended-going.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-ended-going-"));
const PORT = testPort(4700);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300",
  // Asleep after nine seconds without a turn.
  AGENTBOOK_SLEEP_AFTER_MIN: "0.15",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 6000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};
let COOKIE = "";
const call = (p: string, opts: RequestInit & { headers?: Record<string, string> } = {}) => fetch(URL + p, { ...opts, headers: { ...(opts.headers || {}), cookie: COOKIE } });
const get = async (p: string): Promise<Json> => (await call(p)).json();
const post = async (p: string, body?: unknown) => {
  const r = await call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const session = async (id: string) => (await stateOf(get)).sessions.find((s) => s.id === id);
const calls = () => (fs.existsSync(path.join(FAKE, "calls.jsonl")) ? fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const stopped = (id: string) => calls().some((c) => c.args[0] === "stop" && c.args[1] === id);

// Background sessions, idle between turns, each with its saved state naming what it has going.
const AGO = new Date(Date.now() - 3600e3).toISOString();
const shell = (id: string, label: string) => ({ id, kind: "shell", label, startedAt: Date.parse(AGO) });
const fans = {
  "bg-stale": [shell("bmerge1", "wait for the merge queue"), shell("bdev2", "npm run dev")],
  "bg-mixed": [shell("bpush1", "git push"), shell("bwatch2", "gh run watch 9")],
  "bg-queue": [shell("btest1", "make test")],
  "bg-agent": [{ id: "a5ub1", kind: "agent", label: "Read the logs", startedAt: Date.parse(AGO) }],
};
const ids = Object.keys(fans);
fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify(ids.map((id, i) => ({ id, sessionId: id, kind: "background", state: "working", status: "idle", cwd: project, pid: 5600 + i, name: id }))));
for (const id of ids) {
  const job = path.join(HOME, "claude", "jobs", id);
  fs.mkdirSync(job, { recursive: true });
  fs.writeFileSync(path.join(job, "state.json"), JSON.stringify({ state: "blocked", tempo: "blocked", respawnFlags: [], sessionId: id, inFlight: { tasks: fans[id].length, queued: 0, kinds: [id === "bg-agent" ? "local_agent" : "local_bash"] }, fan: fans[id] }));
}
const file = (id: string) => path.join(HOME, `${id}.jsonl`);
const write = (id: string, ...entries: Json[]) => fs.appendFileSync(file(id), entries.map((e) => JSON.stringify({ sessionId: id, cwd: project, timestamp: AGO, ...e }) + "\n").join(""));
const notice = (task: string, status: string, timestamp = AGO) => ({ type: "queue-operation", operation: "enqueue", timestamp, content: `<task-notification>\n<task-id>${task}</task-id>\n${status ? `<status>${status}</status>\n` : ""}<summary>Background command</summary>\n</task-notification>` });
const hook = (event: string, id: string, input: object) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ cwd: project, session_id: id, transcript_path: file(id), ...input }), env: { ...env, AGENTBOOK_PID: String(7600 + ids.indexOf(id)) }, encoding: "utf8", timeout: 15000 });
for (const id of ids) write(id, { type: "user", message: { role: "user", content: "Ship it" } });
// The first's commands both ended, one on its own and one stopped by the session: neither's start is in what's read.
write("bg-stale", notice("bmerge1", "failed"));
write(
  "bg-stale",
  { type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id: "tu1", name: "TaskStop", input: { task_id: "bdev2" } }] } },
  { type: "user", toolUseResult: { message: "Stopped", task_id: "bdev2" }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "ok" }] } },
);
// The second's push ended; its watch has only had news.
write("bg-mixed", notice("bpush1", "completed"), notice("bwatch2", ""));
write("bg-queue", notice("btest1", "completed"));
write("bg-agent", notice("a5ub1", "completed"));

const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
try {
  await until(async () => (await fetch(URL + "/api/health").catch(() => null))?.ok, 8000);
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];
  for (const id of ids) {
    hook("SessionStart", id, { source: "startup" });
    hook("UserPromptSubmit", id, { prompt: "Ship it" });
    hook("Stop", id, { stop_hook_active: false, last_assistant_message: "Waiting." });
  }

  // ---------- what the thread shows ----------
  const mixed = await until(async () => {
    const s = await session("bg-mixed");
    return s?.going?.length === 1 && s;
  });
  check(mixed?.going?.[0]?.id === "bwatch2" && mixed?.effective === "working", "of two commands listed, only the one that hasn't ended shows as going");
  const stale = await until(async () => {
    const s = await session("bg-stale");
    return s && !s.busy && !s.going?.length && s;
  });
  check(stale && stale.effective !== "working", "with both ended, though Claude Code lists them, the thread isn't working on anything");
  check((await session("bg-agent"))?.going?.[0]?.id === "a5ub1", "a subagent Claude Code lists shows as going, though it had ended once");

  // ---------- what you queue ----------
  const now = await post("/api/sessions/bg-queue/messages", { text: "then the notes", queue: true });
  check(now.status === 200 && !now.held && (await until(() => calls().some((c) => c.args.includes("--resume") && c.args[0] === "then the notes"), 8000)) === true, "what you queue doesn't wait for a command that ended");
  const held = await post("/api/sessions/bg-agent/messages", { text: "then the notes", queue: true });
  check(held.status === 200 && held.held, "and does wait for the subagent");

  // ---------- one whose command just ended is about to hear so ----------
  await sleep(4000);
  write("bg-mixed", notice("bwatch2", "completed", new Date().toISOString()));
  check((await until(async () => !(await session("bg-mixed"))?.going?.length)) === true, "once the watch ends too, nothing's going");

  // ---------- what it's idle for ----------
  await until(async () => (await session("bg-stale"))?.asleep, 15000);
  check(stopped("bg-stale") && /^Idle for/.test((await session("bg-stale"))?.sleep_reason), "commands that ended don't keep a session up: it sleeps once it's idle long enough");
  check(!stopped("bg-mixed"), "one whose command just ended isn't put to sleep before it can hear so");
  check((await until(() => stopped("bg-mixed"), 15000)) === true, "and sleeps later, when it's been idle as long since");
  check(!stopped("bg-agent"), "one with a subagent going stays up");
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} check(s) failed\n(test data in ${HOME}, kept a day)` : "\nAll checks passed");
if (!failures) fs.rmSync(HOME, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
