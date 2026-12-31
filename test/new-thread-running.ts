#!/usr/bin/env node
// A thread you start shows as working from Start until its first turn begins, never as idle in between. Claude Code says
// it's idle as it opens, waiting for a prompt, seconds before it takes the one it was started with; and its session can
// say hello before Claude Code has named it, when nothing says yet whose it is. One whose turn never comes is idle a
// minute after its session was there.
// Run: node test/new-thread-running.ts

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import { WAKE_SHOWN_MS, wakes } from "../plugin/shared/reducers/launches.ts";
import { effectiveOf, emptyState, publicState } from "../plugin/shared/store.ts";
import type { Launch, Message, Session } from "../plugin/shared/types.ts";
import { Touched } from "../plugin/shared/touched.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-new-running-"));
const PORT = testPort(5760);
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
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(path.join(HOME, "cli"));
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 10000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(50);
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
// A background session's (`job`: Claude Code gives it a folder of its own), or one in a terminal.
const hook = (event: string, input: { session_id: string; [k: string]: unknown }, pid: number, job = true) =>
  new Promise<void>((done, fail) => {
    const dir = path.join(HOME, "claude", "jobs", input.session_id);
    if (job) fs.mkdirSync(dir, { recursive: true });
    const child = spawn(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { env: { ...env, AGENTBOOK_PID: String(pid), ...(job ? { CLAUDE_JOB_DIR: dir } : {}) }, stdio: ["pipe", "ignore", "ignore"], timeout: 15000 });
    child.on("error", fail).on("close", () => done());
    child.stdin.end(JSON.stringify({ cwd: project, ...input }));
  });
const state = () => stateOf(get);
const thread = async (id: string): Promise<Json> => (await state()).sessions.find((s: Json) => s.id === id) || null;
const how = (s: Json) => JSON.stringify(s && { effective: s.effective, waking: s.waking, busy: s.busy, state: s.state });
// The next session Claude Code starts, and how long it takes to say it did.
const next = (id: string, slow = 0) => {
  fs.writeFileSync(path.join(FAKE, "next.txt"), id);
  if (slow) fs.writeFileSync(path.join(FAKE, "slow.txt"), String(slow));
};
const starting = (prompt: string) => fs.existsSync(path.join(FAKE, "calls.jsonl")) && fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").includes(JSON.stringify(prompt));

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

  // ---------- Claude Code named it, then it opens ----------
  next("new-a");
  const a = await post("/api/launch", { prompt: "Fix the flaky test", root: project, agent: "claude" });
  await until(async () => (await state()).launches.find((l: Json) => l.id === a.lid)?.session);
  await hook("SessionStart", { session_id: "new-a", source: "startup" }, 940001);
  // As it's first there: idle for even a moment would show.
  let s = await until(() => thread("new-a"));
  check(s?.effective === "working" && s.waking, `its thread shows as working from the first moment it's there (${how(s)})`);
  s = await until(async () => { const x = await thread("new-a"); return x?.doing && x; });
  check(s?.state === "idle" && !s.busy && s.doing === "Started, waiting for a prompt", `Claude Code opens, and says it waits for a prompt (${how(s)})`);
  check(s?.effective === "working" && s.waking, `and its thread still shows as working (${how(s)})`);
  const running = await get("/api/q/feed?filter=working&n=50");
  const idle = await get("/api/q/feed?filter=idle&n=50");
  check(running.list?.includes("thread:new-a") && !idle.list?.includes("thread:new-a"), "in the feed's Running, not its Idle");
  check(!s?.unread, "and isn't unread, as a thread whose turn just ended is");
  await hook("UserPromptSubmit", { session_id: "new-a", prompt: "Fix the flaky test" }, 940001);
  s = await until(async () => { const x = await thread("new-a"); return x?.busy && x; });
  check(s?.busy && s.effective === "working" && !s.waking, `then its first turn starts, as any other (${how(s)})`);
  await hook("Stop", { session_id: "new-a", stop_hook_active: false, last_assistant_message: "Fixed." }, 940001);
  s = await until(async () => { const x = await thread("new-a"); return x && !x.busy && x; });
  check(s?.effective === "idle" && !s.waking, `and once that ends it's idle, well within the minute (${how(s)})`);

  // ---------- it opens before Claude Code named it ----------
  next("new-b", 4000);
  const b = post("/api/launch", { prompt: "Explain pause", root: project, agent: "claude" });
  await until(() => starting("Explain pause"));
  await hook("SessionStart", { session_id: "new-b", source: "startup" }, 940002);
  s = await until(() => thread("new-b"));
  const early = (await state()).launches.find((l: Json) => l.prompt === "Explain pause");
  check(s && !s.launch && early && !early.session, "a session can open before Claude Code says which one it started");
  check(s?.effective === "working" && s.waking, `its thread shows as working then too (${how(s)})`);
  const { lid } = await b;
  s = await until(async () => { const x = await thread("new-b"); return x?.launch === lid && x; });
  check(s?.effective === "working" && s.waking, `and still does once it's known whose it is (${how(s)})`);

  // It ends before a turn: nothing's on its way any more. (One that said nothing leaves no thread.)
  await hook("SessionEnd", { session_id: "new-b", reason: "other" }, 940002);
  const over = await until(async () => { const x = await thread("new-b"); return (!x || x.effective !== "working") && { x }; });
  check(over, `one that ends before its first turn doesn't (${how(over && over.x)})`);

  // ---------- one nobody started from here ----------
  await hook("SessionStart", { session_id: "typed", source: "startup" }, 940003, false);
  s = await thread("typed");
  check(!s || s.effective === "idle", `a session agentbook didn't start is idle until its first prompt (${how(s)})`);
} finally {
  server.kill("SIGTERM");
  await sleep(300);
}

// ---------- the minute, and what has no turn to come ----------
const NOW = Date.now();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const session = { id: "s1", agent: "claude", state: "idle", busy: false, asleep: false, started: ago(1000), updated: ago(1000), launch: "l1", updates: [], attachments: {} } as unknown as Session;
const launch = { id: "l1", agent: "claude", post: "s1", resume: false, named: true, session: "s1", arrived: true, at: ago(4000), error: null, prompt: "Go on" } as unknown as Launch;
const of = (was: Partial<Session> = {}, l: Partial<Launch> = {}, now = NOW) => wakes({ ...session, ...was }, { ...launch, ...l }, now);
check(of() && !of({}, {}, NOW + WAKE_SHOWN_MS), "a new thread waits for its first turn a minute at most");
check(of({}, { at: ago(3 * WAKE_SHOWN_MS) }), "from when its session was there, however long that took");
check(!of({ turn_started: ago(500) }) && !of({ failed: { error: "login", text: "", at: ago(500) } as unknown as Session["failed"] }) && !of({ asleep: true }) && !of({ state: "done" }), "not once its turn started, nor when it failed, sleeps or ended");
check(!of({}, { prompt: "/login" }) && !of({}, { teleport: "session_1" }) && !of({}, { error: "no" }) && !of({ id: "s2" }), "nor for a slash command, a cloud session coming here, a start that failed, or another thread's");
check(of({}, { prompt: "/goal The docs build without a warning" }) && !of({}, { prompt: "/goal clear" }), "but for /goal with what to reach, which always starts a turn");
const unnamed = { post: null, session: null, arrived: false } as unknown as Partial<Launch>;
check(of({ launch: null }, unnamed) && !of({ launch: null, started: ago(9000) }, unnamed) && !of({ launch: null, agent: "codex" }, unnamed) && !of({}, unnamed), "one Claude Code hasn't named yet: a session of that agent's that began since, and answers no other start");

// Its row, kept from one list to the next, stops saying so by itself when the minute is over.
const st = emptyState();
Object.defineProperty(st, "touched", { value: new Touched() });
st.sessions.s1 = { ...session };
st.launches.l1 = { ...launch };
const kept = new Map();
const real = Date.now;
const row = () => publicState(st, { kept }).sessions[0];
const during = [row().effective, effectiveOf(st, "s1")];
Date.now = () => NOW + WAKE_SHOWN_MS + 1;
const after = [row().effective, row().waking, effectiveOf(st, "s1")];
Date.now = real;
check(during.join() === "working,working" && after[0] === "idle" && !after[1] && after[2] === "idle", `a list of threads and the thread agree, during the minute and after (${during.join()}; ${after.join()})`);

const told = emptyState();
Object.assign(told, { sessions: { s1: { ...session } }, launches: { l1: { ...launch } }, messages: [{ id: "m1", post: "s1", from: "agent", text: "Fixed.", at: ago(100) } as unknown as Message] });
const said = [publicState(told).sessions[0].effective, effectiveOf(told, "s1")];
check(said.join() === "idle,idle", `one whose agent answered had its turn, though its start was never heard of (${said.join()})`);

fs.rmSync(HOME, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
