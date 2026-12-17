#!/usr/bin/env node
// Full access where nobody accepted Claude Code's warning about it: a thread that won't start, wake or resume says so,
// with Accept and retry, which accepts it for that agent as "Yes, I accept" in Claude Code would, and goes on.
// Run: node test/full-access.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGate } from "../plugin/cli/gate.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-full-access-"));
const PORT = testPort(5130);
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
  AGENTBOOK_SLEEP_AFTER_MIN: "0",
  AGENTBOOK_MAX_AWAKE: "0",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
const CLAUDE = env.CLAUDE_CONFIG_DIR;
const WORK = path.join(HOME, "claude-work"); // the folder of an agent of its own
const project = path.join(HOME, "dev", "app");
for (const d of [project, CLAUDE, WORK]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(FAKE, "asks-full"), "");
createGate({ home: HOME }).allow(project);
fs.writeFileSync(path.join(WORK, "settings.json"), JSON.stringify({ theme: "dark", permissions: { deny: ["Bash(rm:*)"] } }));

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
const settingsIn = (dir: string): Json => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "settings.json"), "utf8"));
  } catch {
    return {};
  }
};
const acceptedIn = (dir: string) => settingsIn(dir).skipDangerousModePermissionPrompt === true;
const REFUSED = /--bg with bypassPermissions requires accepting the disclaimer first/;
const resumes = (id, mark) => calls().slice(mark).filter((c) => c.args.includes("--resume") && c.args[c.args.indexOf("--resume") + 1] === id);
const thread = (id) => get(`/api/sessions/${id}`);

// A background session, idle between turns, the way `claude agents` lists it, saved in Full access; and one that ran in a
// terminal and ended.
const IDLE = "bg-idle";
const ENDED = "term-ended";
fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ id: IDLE, sessionId: IDLE, kind: "background", state: "working", status: "idle", cwd: project, pid: 5000, name: IDLE }]));
fs.mkdirSync(path.join(CLAUDE, "jobs", IDLE), { recursive: true });
fs.writeFileSync(path.join(CLAUDE, "jobs", IDLE, "state.json"), JSON.stringify({ state: "working", tempo: "idle", respawnFlags: ["--permission-mode", "bypassPermissions"], sessionId: IDLE, inFlight: { tasks: 0, queued: 0, kinds: [] }, fan: [] }));
const transcript = path.join(HOME, `${ENDED}.jsonl`);
fs.writeFileSync(transcript, JSON.stringify({ type: "user", uuid: "u1", sessionId: ENDED, timestamp: new Date().toISOString(), message: { role: "user", content: "Bump the version" }, permissionMode: "bypassPermissions" }) + "\n");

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

  const launches = async (): Promise<Json[]> => (await stateOf(get)).launches || [];

  // ---------- a thread that can't start ----------
  await until(async () => (await get("/api/runtimes?machine=" + encodeURIComponent((await stateOf(get)).machine || ""))).runtimes?.some((r) => r.kind === "claude-code" && r.ok), 8000);
  const work = await post("/api/agents", { kind: "claude-code", name: "Claude work", config_dir: WORK });
  check(work.status === 200, `an agent with a Claude Code folder of its own (${work.error || "added"})`);
  await until(async () => (await stateOf(get)).agents?.some((a) => a.id === work.id));
  const refused = await post("/api/launch", { agent: work.id, root: project, mode: "full", prompt: "Ship it" });
  const card = (await launches()).find((l) => l.agent === work.id && l.error);
  check(refused.status === 500 && REFUSED.test(card?.error || "") && card.error.includes(`CLAUDE_CONFIG_DIR=${work.config_dir} claude`), `Claude Code won't start a thread in Full access there, and its card says why (${refused.status}: ${card?.error})`);
  check(!acceptedIn(WORK) && !acceptedIn(CLAUDE), "and agentbook doesn't accept its warning by itself");
  const stranger = await fetch(`${URL}/api/auth/test-person`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "stranger" }) });
  const theirs = await fetch(`${URL}/api/launches/${encodeURIComponent(card?.id)}/accept`, { method: "POST", headers: { "content-type": "application/json", cookie: (stranger.headers.get("set-cookie") || "").split(";")[0] }, body: "{}" });
  check(theirs.status >= 400 && !acceptedIn(WORK), `nobody else can accept it for its owner (${theirs.status})`);
  let mark = calls().length;
  const accepted = await post(`/api/launches/${encodeURIComponent(card?.id)}/accept`);
  const began = calls().slice(mark).filter((c) => c.args[0] === "Ship it" && c.args.includes("--bg"));
  check(accepted.status === 200 && acceptedIn(WORK) && began.length === 1 && began[0].args.join(" ").includes("--permission-mode bypassPermissions"), "Accept and retry accepts it, and the same thread starts in Full access, once");
  check(!(await launches()).find((l) => l.id === card?.id)?.error, "so its card no longer says it couldn't");
  check(settingsIn(WORK).theme === "dark" && settingsIn(WORK).permissions?.deny?.[0] === "Bash(rm:*)", "the rest of that agent's settings stay as they were");
  check(!acceptedIn(CLAUDE), "and no other agent's are touched");
  check((await post(`/api/launches/${encodeURIComponent(card?.id)}/accept`)).status === 409, "it's done once");
  fs.writeFileSync(path.join(FAKE, "start-fails"), "No space left on device");
  await post("/api/launch", { agent: "claude", root: project, prompt: "Try something else" });
  fs.rmSync(path.join(FAKE, "start-fails"));
  const other = (await launches()).find((l) => /No space left/.test(l.error || ""));
  check((await post(`/api/launches/${encodeURIComponent(other?.id)}/accept`)).status === 409 && !acceptedIn(CLAUDE), "a start that failed for another reason accepts nothing");

  // ---------- a message that can't wake one ----------
  hook("SessionStart", { session_id: IDLE, source: "startup" }, 7000, project);
  hook("UserPromptSubmit", { prompt: "Fix the build" }, 7000, project);
  hook("Stop", { stop_hook_active: false, last_assistant_message: "Fixed. Commit it?" }, 7000, project);
  check(!!(await until(async () => (await thread(IDLE)).rt?.kind === "background" && !(await thread(IDLE)).busy, 6000)), "a background session in Full access, idle between turns");
  mark = calls().length;
  check((await post(`/api/sessions/${IDLE}/messages`, { text: "Commit it" })).status < 300, "you write to it");
  const failed = await until(async () => (await thread(IDLE)).messages?.find((m) => m.text === "Commit it" && m.failed), 10000);
  check(REFUSED.test(failed?.failed.error || "") && resumes(IDLE, mark).length === 1, "Claude Code won't wake it, and your message says it wasn't delivered, and why");
  const reply = (await thread(IDLE)).messages.find((m) => m.from !== "human");
  check((await post(`/api/sessions/${IDLE}/messages/${encodeURIComponent(reply.id)}/accept`)).status === 409 && !acceptedIn(CLAUDE), "only such a message accepts it");
  mark = calls().length;
  const ok = await post(`/api/sessions/${IDLE}/messages/${encodeURIComponent(failed?.id)}/accept`);
  const woke = await until(() => resumes(IDLE, mark)[0], 8000);
  check(ok.status === 200 && acceptedIn(CLAUDE) && woke?.args[0] === "Commit it", "Accept and retry accepts it, and wakes it with what you sent");
  check(await until(async () => !(await thread(IDLE)).messages.find((m) => m.id === failed?.id)?.failed, 4000), "so your message no longer says it wasn't delivered");
  await sleep(800);
  check(resumes(IDLE, mark).length === 1, "and it's sent once");

  // ---------- writing to an ended one ----------
  fs.rmSync(path.join(CLAUDE, "settings.json"));
  const term = { session_id: ENDED, transcript_path: transcript };
  hook("SessionStart", { ...term, source: "startup" }, 7001, project);
  hook("UserPromptSubmit", { ...term, prompt: "Bump the version" }, 7001, project);
  hook("Stop", { ...term, stop_hook_active: false, last_assistant_message: "Bumped." }, 7001, project);
  hook("SessionEnd", { ...term, reason: "prompt_input_exit" }, 7001, project);
  check(!!(await until(async () => (await thread(ENDED)).effective === "done" && (await thread(ENDED)).mode === "full", 6000)), `an ended thread that was in Full access (${(await thread(ENDED)).mode})`);
  mark = calls().length;
  const wrote = await post(`/api/sessions/${ENDED}/messages`, { text: "Tag the release" });
  const l = (await launches()).find((x) => x.resume && x.post === ENDED && x.error);
  check(wrote.status >= 400 && REFUSED.test(l?.error || ""), "writing to it can't resume it, and its thread says why");
  const again = await post(`/api/launches/${encodeURIComponent(l?.id)}/accept`);
  const resumed = await until(() => resumes(ENDED, mark).find((c, n) => n === 1 && c.args[0] === "Tag the release"), 6000);
  check(again.status === 200 && acceptedIn(CLAUDE) && !!resumed, "Accept and retry on it resumes it with what you wrote");
  check((await post(`/api/launches/${encodeURIComponent(l?.id)}/accept`)).status === 409, "and it's done once");
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
