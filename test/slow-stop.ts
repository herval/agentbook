#!/usr/bin/env node
// Waking an idle background session with what you sent, when Claude Code takes a while to stop it: it lists the
// session as stopped while its process is still on its way out, and a resume meanwhile starts a copy (a conversation
// and a thread of its own, with your message, and both carrying on in the same folder). agentbook waits for the
// process to be gone, so the session continues as itself.
// From the moment you send it, its thread shows as working, until that turn starts or the wake fails.
// Run: node test/slow-stop.ts

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import { WAKE_SHOWN_MS, wakes } from "../plugin/shared/reducers/launches.ts";
import { emptyState, publicState } from "../plugin/shared/store.ts";
import type { Launch, Session } from "../plugin/shared/types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-slow-stop-"));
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
  AGENTBOOK_SLEEP_AFTER_MIN: "0",
  AGENTBOOK_MAX_AWAKE: "0",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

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
// One that hangs is asked again: now and then this process's own connection does, for 20 seconds, which would count as
// agentbook's time here.
const get = async (p: string, tries = 4): Promise<Json> => {
  try {
    return await (await call(p, { signal: AbortSignal.timeout(1000) })).json();
  } catch (e) {
    if (tries <= 1) throw e;
    return get(p, tries - 1);
  }
};
const post = async (p: string, body?: unknown): Promise<Json> => {
  const r = await call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, ...data };
};
const calls = () => (fs.existsSync(path.join(FAKE, "calls.jsonl")) ? fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : []);
const agents = () => JSON.parse(fs.readFileSync(path.join(FAKE, "agents.json"), "utf8"));
// Not spawnSync: while that blocks this process, the connection its requests share goes stale, and the next one hangs on it
// for 20 seconds.
const hook = (event, input, pid) =>
  new Promise<string>((done, fail) => {
    const child = spawn(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { env: { ...env, AGENTBOOK_PID: String(pid) }, stdio: ["pipe", "pipe", "ignore"], timeout: 15000 });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.on("error", fail).on("close", () => done(out));
    child.stdin.end(JSON.stringify({ cwd: project, ...input }));
  });

// One background session, idle between turns, the way `claude agents` lists it.
const ID = "bg-slow";
const thread = async () => (await stateOf(get)).sessions.find((s) => s.id === ID);
fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ id: ID, sessionId: ID, kind: "background", state: "working", status: "idle", cwd: project, pid: 5000, name: ID }]));
fs.mkdirSync(path.join(HOME, "claude", "jobs", ID), { recursive: true });
fs.writeFileSync(path.join(HOME, "claude", "jobs", ID, "state.json"), JSON.stringify({ state: "working", tempo: "idle", respawnFlags: [], sessionId: ID, inFlight: { tasks: 0, queued: 0, kinds: [] }, fan: [] }));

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

  await hook("SessionStart", { session_id: ID, source: "startup" }, 7000);
  await hook("UserPromptSubmit", { prompt: "Work on it" }, 7000);
  await hook("Stop", { stop_hook_active: false, last_assistant_message: "Done. Which one?" }, 7000);
  check(!!(await until(async () => (await stateOf(get)).sessions.find((s) => s.id === ID && s.rt?.kind === "background" && !s.busy), 6000)), "a background session, idle between turns");

  // Its process takes a second and a half to exit once it's stopped.
  fs.writeFileSync(path.join(FAKE, "slow-stop.txt"), "1500");
  const mark = calls().length;
  const sent = Date.now();
  check((await post(`/api/sessions/${ID}/messages`, { text: "The second one" })).status < 300, "you write to it");
  const shown = await until(async () => {
    const s = await thread();
    return s.effective === "working" && s;
  }, 3000);
  check(shown?.waking && !shown.busy && !calls().slice(mark).some((c) => c.args.includes("--resume")), `it shows as working at once, while its old process is still on its way out (after ${Date.now() - sent} ms: ${JSON.stringify({ effective: shown?.effective, waking: shown?.waking, busy: shown?.busy, asked: calls().slice(mark).map((c) => c.args.slice(0, 2).join(" ")) })})`);
  const page = await get(`/api/q/thread/${ID}`);
  check(page.records?.[page.thread]?.effective === "working" && page.records[page.thread].waking && page.live === null, "on its own page too, with none of its last turn's steps as what it's doing");
  const resumed = await until(() => calls().slice(mark).find((c) => c.args.includes("--resume")), 10000);
  check(resumed?.args[0] === "The second one" && resumed.args[resumed.args.indexOf("--resume") + 1] === ID, "it's resumed with what you wrote");
  check(calls().slice(mark).findIndex((c) => c.args[0] === "stop" && c.args[1] === ID) >= 0, "its idle process stopped first");
  check(Date.now() - sent >= 1500, "after its process is gone, not as soon as it's listed as stopped");
  await sleep(500);
  check(agents().length === 1 && agents()[0].sessionId === ID && agents()[0].pid, "so it continues as itself: Claude Code started no copy");

  // Claude Code can list it without a process a moment before that process is gone.
  await hook("SessionStart", { session_id: ID, source: "resume" }, 7001);
  check((await thread()).effective === "working", "still working as its session starts, before its turn does");
  await hook("UserPromptSubmit", { prompt: "The second one" }, 7001);
  const on = await thread();
  check(on.busy && on.effective === "working" && !on.waking, "then on its turn, as any other");
  await hook("Stop", { stop_hook_active: false, last_assistant_message: "Done. And now?" }, 7001);
  fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ ...agents()[0], status: "idle" }]));
  fs.writeFileSync(path.join(FAKE, "slow-exit.txt"), "1500");
  const again = calls().length;
  await post(`/api/sessions/${ID}/messages`, { text: "The third one" });
  const next = () => calls().slice(again);
  const woke = await until(() => next().find((c) => c.args.includes("--resume")), 15000);
  check(woke?.args[0] === "The third one", "you write to it again, and it's resumed");
  await sleep(500);
  check(agents().length === 1 && agents()[0].sessionId === ID && agents()[0].pid, "once its process is gone, though Claude Code listed none: no copy");
  check(!calls().some((c) => c.args[0] === "waited"), "and Claude Code was never left waiting for more on its input");

  // Written to twice, the second while it starts. Its prompt shows on the thread a moment before its turn starts: held
  // there here, as long as agentbook takes to look at what waits. Waking it for the second would stop the first's turn.
  await hook("SessionStart", { session_id: ID, source: "resume" }, 7003);
  await hook("UserPromptSubmit", { prompt: "The third one" }, 7003);
  await hook("Stop", { stop_hook_active: false, last_assistant_message: "Done." }, 7003);
  fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ ...agents()[0], status: "idle" }]));
  const twice = calls().length;
  await post(`/api/sessions/${ID}/messages`, { text: "One more thing" });
  await until(() => calls().slice(twice).some((c) => c.args.includes("--resume")), 15000);
  await post(`/api/sessions/${ID}/messages`, { text: "And the changelog" });
  await hook("SessionStart", { session_id: ID, source: "resume" }, 7004);
  const began = calls().length;
  await post(`/api/procs/${encodeURIComponent((await thread()).proc)}/messages`, { from: "human", via: "terminal", text: "One more thing" });
  let lapsed = false;
  for (const end = Date.now() + 4500; Date.now() < end; await sleep(100)) lapsed ||= (await thread()).effective !== "working";
  check(!calls().slice(began).some((c) => c.args[0] === "stop" || c.args.includes("--resume")), "its turn about to start, the second message doesn't stop it to wake it again");
  check(!lapsed, "and it shows as working all along");
  check(/And the changelog/.test(await hook("UserPromptSubmit", { prompt: "One more thing" }, 7004)), "the second comes with the first's turn");
  await hook("Stop", { stop_hook_active: false, last_assistant_message: "Done." }, 7004);

  // A wake that fails.
  await hook("SessionStart", { session_id: ID, source: "resume" }, 7002);
  await hook("UserPromptSubmit", { prompt: "The third one" }, 7002);
  await hook("Stop", { stop_hook_active: false, last_assistant_message: "Done." }, 7002);
  check((await thread()).effective === "idle", "its turn over, it's idle");
  fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ ...agents()[0], status: "idle" }]));
  fs.writeFileSync(path.join(FAKE, "start-fails"), "Claude Code says no");
  await post(`/api/sessions/${ID}/messages`, { text: "The fourth one" });
  const failed = await until(async () => {
    const s = await thread();
    return s.last_messages?.some((m) => m.failed && m.text === "The fourth one") && s;
  }, 10000);
  check(failed && failed.effective !== "working" && !failed.waking, "one Claude Code can't wake says so, and no longer shows as working");

  // And one nothing more is heard of, or that isn't this thread's.
  const at = new Date().toISOString();
  const launch = { id: "l1", post: ID, resume: true, at, error: null, prompt: "Go on" } as unknown as Launch;
  const of = (s: Partial<Session>, l: Partial<Launch> = {}, now = Date.now()) => wakes({ id: ID, turn_started: null, failed: null, ...s } as Session, { ...launch, ...l }, now);
  check(of({}) && of({ turn_started: "2020-01-01T00:00:00.000Z" }) && of({}, { mirrored: true }), "a resume on its way wakes its thread, its prompt shown or not");
  check(!of({}, {}, Date.now() + WAKE_SHOWN_MS) && !of({ turn_started: at }) && !of({}, { error: "no" }) && !of({ id: "other" }) && !of({}, { resume: false }), "not after a minute, once its turn started, nor when it failed");
  check(of({ slept: "2020-01-01T00:00:00.000Z" }) && !of({ slept: at }), "nor once it's archived, which puts it to sleep, though it slept before you wrote to it too");
  check(of({}, { prompt: "/clear" }) && !of({}, { prompt: "/clear", arrived: true } as Partial<Launch>) && of({}, { arrived: true } as Partial<Launch>), "one woken with a slash command only until its session is up, as that can start no turn");

  // A machine's list of threads, with every resume it ever made: which one is waking shows, and the old ones are gone
  // through once for the list, not once for each thread in it (thousands by thousands, on every change).
  const state = emptyState();
  const THREADS = 200;
  const OLD = 500;
  for (let i = 0; i < THREADS; i++) state.sessions[`s${i}`] = { id: `s${i}`, agent: "claude", state: "idle", started: at, updated: at, updates: [], attachments: {} } as unknown as Session;
  let read = 0;
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const resume = (id: string, post: string, when: string) => {
    state.launches[id] = { ...launch, id, at: when } as Launch;
    Object.defineProperty(state.launches[id], "post", { enumerable: true, get: () => (read++, post) });
  };
  for (let i = 0; i < OLD; i++) resume(`old${i}`, `s${i % THREADS}`, ago(WAKE_SHOWN_MS + 1000 + i * 60e3));
  resume("new", "s7", ago(2000));
  const list = publicState(state).sessions;
  const waking = list.filter((s) => s.waking).map((s) => s.id);
  check(list.length === THREADS && waking.join() === "s7" && list.find((s) => s.id === "s7").effective === "working", `of a list of threads, the one just written to is waking, and none by an old resume (${waking.join()})`);
  check(read < (OLD + THREADS) * 5, `and each old resume is looked at once for the list, not for each thread (${read} looks at ${OLD + 1} resumes, for ${THREADS} threads)`);
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
