#!/usr/bin/env node
// A thread open in Claude Desktop switches its model, effort and mode only there, so its chips on agentbook were
// static, and the mode they said was wrong: Desktop resumed a thread in Auto, but Claude Code went on writing the Full
// access agentbook had last given it, and agentbook read that. Now the mode is each prompt's, and taking a thread over
// ends Desktop's process for it between its turns, so the thread ends here and what you send next resumes it, on what
// you pick. Not while it works, not a process whose record names another session, not one Desktop starts again at
// once, and not one in a terminal.
// Run: node test/take-over.ts

import { execFileSync, spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ClaudeAgentRow } from "../plugin/cli/drivers/claude.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-take-over-"));
const PORT = testPort(6700);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
const CLAUDE_DIR = path.join(HOME, "claude");
fs.mkdirSync(FAKE);
fs.mkdirSync(path.join(CLAUDE_DIR, "sessions"), { recursive: true });
const env = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: CLAUDE_DIR,
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "200",
  AGENTBOOK_API_MS: "10000",
  AGENTBOOK_TAKEOVER_WATCH_MS: "1500",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PROC", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 8000) => {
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
  const r = await call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, ...data };
};

// Real processes, as Claude Desktop's are: agentbook signals them, and looks at whether they're there.
const DESK = "desk-session"; // open in Desktop, taken over
const AGAIN = "again-session"; // open in Desktop, which starts it again at once
const TERM = "term-session"; // in a terminal
const procs: Record<string, ChildProcess> = {};
const alive = (p: ChildProcess) => p.exitCode === null && p.signalCode === null;
// Claude Code's record of a session's process, as `claude agents` lists it from: sessions/<pid>.json.
function record(id: string, sessionId = id) {
  const pid = procs[id].pid;
  const procStart = execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: { ...process.env, TZ: "UTC", LC_ALL: "C" } }).trim();
  fs.writeFileSync(path.join(CLAUDE_DIR, "sessions", `${pid}.json`), JSON.stringify({ pid, sessionId, cwd: project, procStart, kind: "interactive", entrypoint: id === TERM ? "cli" : "claude-desktop" }));
}
// As `claude agents --json --all` has them: a session in Desktop or a terminal only while its process runs. AGAIN was
// once agentbook's in the background too, so its stopped job is listed after its process.
function list() {
  const rows: (Omit<ClaudeAgentRow, "id"> & { id?: string; cwd: string })[] = [];
  for (const [id, p] of Object.entries(procs)) if (alive(p)) rows.push({ pid: p.pid, cwd: project, kind: "interactive", status: "idle", startedAt: Date.now(), sessionId: id, name: id });
  rows.push({ id: AGAIN.slice(0, 8), cwd: project, kind: "background", state: "stopped", startedAt: Date.now() - 3600e3, sessionId: AGAIN, name: AGAIN });
  const tmp = path.join(FAKE, "agents.tmp");
  fs.writeFileSync(tmp, JSON.stringify(rows));
  fs.renameSync(tmp, path.join(FAKE, "agents.json"));
}
function start(id: string) {
  procs[id] = spawn("sleep", ["600"], { stdio: "ignore" });
  procs[id].on("exit", () => list());
  record(id);
  list();
}
for (const id of [DESK, AGAIN, TERM]) start(id);

// Its transcript: agentbook last ran it in Full access, Desktop resumed it in Auto, and Claude Code goes on writing
// the Full access it had before.
const transcript = (id: string) => path.join(HOME, `${id}.jsonl`);
const line = (e: object) => JSON.stringify({ timestamp: new Date().toISOString(), sessionId: DESK, ...e }) + "\n";
fs.writeFileSync(
  transcript(DESK),
  [
    line({ type: "permission-mode", permissionMode: "bypassPermissions" }),
    line({ type: "user", uuid: "u1", message: { role: "user", content: "Ship it" }, permissionMode: "bypassPermissions" }),
    line({ type: "permission-mode", permissionMode: "bypassPermissions" }),
    line({ type: "user", uuid: "u2", message: { role: "user", content: "Rebase it" }, permissionMode: "auto" }),
    line({ type: "permission-mode", permissionMode: "bypassPermissions" }),
    line({ type: "assistant", uuid: "a2", message: { role: "assistant", model: "claude-fable-5-2", content: [{ type: "text", text: "Rebased." }] } }),
    line({ type: "permission-mode", permissionMode: "bypassPermissions" }),
  ].join(""),
);
for (const id of [AGAIN, TERM]) fs.writeFileSync(transcript(id), line({ type: "user", uuid: "u1", sessionId: id, message: { role: "user", content: "Tidy up" }, permissionMode: "default" }));

const hook = (id: string, event: string, input: object = {}) =>
  spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], {
    input: JSON.stringify({ cwd: project, session_id: id, transcript_path: transcript(id), ...input }),
    env: { ...env, AGENTBOOK_PID: String(procs[id]?.pid ?? ""), CLAUDE_CODE_ENTRYPOINT: id === TERM ? "cli" : "claude-desktop" },
    encoding: "utf8",
    timeout: 30000,
  });
const calls = () => (fs.existsSync(path.join(FAKE, "calls.jsonl")) ? fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
const resumes = (id: string) => calls().filter((c) => c.args.includes("--resume") && c.args.includes(id));
const seen = (id: string) => get(`/api/sessions/${id}`);
const takeOver = (id: string) => post(`/api/sessions/${id}/takeover`);

const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
try {
  await until(async () => (await fetch(URL + "/api/health").catch(() => null))?.ok, 20000);
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  for (const id of [DESK, AGAIN, TERM]) {
    hook(id, "SessionStart", { source: "resume" });
    hook(id, "UserPromptSubmit", { prompt: "Rebase it" });
  }
  check(!!(await until(async () => (await Promise.all([DESK, AGAIN, TERM].map(seen))).every((s) => s.state === "working"))), "three sessions working, two in Desktop and one in a terminal");

  // ---------- the mode it's in ----------
  const desk = await until(async () => {
    const s = await seen(DESK);
    return s.mode && s;
  });
  check(desk?.app === "desktop" && desk?.mode === "auto", `the mode is the one its last prompt ran in, not the one Claude Code goes on writing (${desk?.mode})`);

  // ---------- not while it works ----------
  const working = await takeOver(DESK);
  check(working.status === 409 && /working/.test(working.error) && alive(procs[DESK]), `one that's working isn't taken over (${working.error})`);
  for (const id of [DESK, AGAIN, TERM]) hook(id, "Stop", { stop_hook_active: false, last_assistant_message: "Rebased." });
  check(!!(await until(async () => (await Promise.all([DESK, AGAIN, TERM].map(seen))).every((s) => s.state === "idle"))), "and once their turns end they're idle");

  // ---------- not one in a terminal ----------
  const term = await takeOver(TERM);
  check(term.status === 409 && /Desktop/.test(term.error) && alive(procs[TERM]), `one in a terminal isn't taken over (${term.error})`);

  // ---------- not a process another session's record names ----------
  record(DESK, "someone-else");
  const mismatch = await takeOver(DESK);
  check(mismatch.status === 409 && /record/.test(mismatch.error) && alive(procs[DESK]), `a process whose record names another session is left alone (${mismatch.error})`);
  record(DESK);

  // ---------- taken over ----------
  const before = await post(`/api/sessions/${DESK}/mode`, { mode: "full" });
  check(before.status === 409, "while it's open in Desktop, its mode switches there");
  const taken = await takeOver(DESK);
  check(taken.status === 200 && !taken.error, `taking it over works (${JSON.stringify(taken)})`);
  check(!alive(procs[DESK]), "Desktop's process for it has ended");
  const ended = await seen(DESK);
  check(ended.state === "done" && ended.end_reason === "Taken over from Desktop", `its thread ends here, saying why (${ended.state}, ${ended.end_reason})`);
  hook(DESK, "SessionEnd", { reason: "other" });
  await sleep(300);
  check((await seen(DESK)).end_reason === "Taken over from Desktop", "and the session's own end, heard late, doesn't change that");
  const model = await post(`/api/sessions/${DESK}/model`, { model: "opus" });
  const mode = await post(`/api/sessions/${DESK}/mode`, { mode: "full" });
  check(model.status === 200 && mode.status === 200, `its model and mode switch from here now (${model.status}, ${mode.status})`);
  const sent = await post(`/api/sessions/${DESK}/messages`, { text: "Force-push it" });
  check(sent.status === 200 && sent.resumed === true, `what you send resumes it (${JSON.stringify(sent)})`);
  const resumed = resumes(DESK)[0]?.args.join(" ") || "";
  check(resumed.includes("--bg") && resumed.includes("--model opus") && resumed.includes("--permission-mode bypassPermissions"), `in the background, on the model and mode picked (${resumed.slice(0, 200)})`);

  // ---------- one Desktop starts again at once ----------
  procs[AGAIN].removeAllListeners("exit");
  procs[AGAIN].on("exit", () => start(AGAIN));
  const again = await takeOver(AGAIN);
  check(again.status === 409 && /started again/.test(again.error), `one Desktop starts again at once stays there (${again.error})`);
  const stays = await seen(AGAIN);
  check(stays.state !== "done", `and its thread doesn't end (${stays.state})`);
} finally {
  server.kill();
  for (const p of Object.values(procs)) {
    p.removeAllListeners("exit");
    p.kill();
  }
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
