#!/usr/bin/env node
// Fallbacks (plugin/shared/fallbacks.ts, plugin/cli/fallbacks.ts): who takes a thread over when its agent can't go on.
// First the parts that need no server: why an agent can't go on, whether it's out of usage for a model, and a list as the
// page sends it. Then end to end, a real agentbook in a temp folder with stand-ins for Claude Code, claude.ai and Codex:
// a usage limit, an expired login (which waits for you to sign in again), an API that stays down, a turn that's stuck,
// every fallback out, a restart while one starts, Continue with the switch off, what's written meanwhile, and Switch back;
// and Codex's own threads, whose errors come in two parts.
// Run: node test/fallbacks.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { elsewhere, fallbacksFrom, held, outOf, refusedWords, whyStopped } from "../plugin/shared/fallbacks.ts";
import { codexFailed } from "../plugin/shared/whynot.ts";
import { createFallbacks, type FallbackHost } from "../plugin/cli/fallbacks.ts";
import type { Op } from "../plugin/shared/ops.ts";
import { emptyState } from "../plugin/shared/store.ts";
import type { State } from "../plugin/shared/types.ts";
import { record } from "./harness-pipelines.ts";
import { SIGNED_KINDS } from "../plugin/shared/signed.ts";
import { modeOver } from "../plugin/shared/subthreads.ts";
import { claudeLimitsOf } from "../plugin/cli/limits.ts";
import { type Agentbook, spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import { startClaudeApi } from "./fake-claude-api.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${typeof extra === "string" ? extra : JSON.stringify(extra)}]` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Long, for a slow machine: Claude Code is asked to take a thread over within 3 seconds here, and after more than 12 on
// some of GitHub's.
const until = async <T>(fn: () => T | Promise<T>, ms = 45000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};

/* ---------- no server ---------- */

const HERE = path.dirname(fileURLToPath(import.meta.url));

const soon = new Date(Date.now() + 2 * 3600e3).toISOString();
const later = new Date(Date.now() + 3 * 86400e3).toISOString();
{
  check(whyStopped("rate_limit") === "usage" && whyStopped("authentication_failed") === "login" && whyStopped("overloaded") === "down" && whyStopped("invalid_request") === null && whyStopped("constructor") === null, "a usage limit, an expired login and an API that's down need another agent; a refused request doesn't");
  check(codexFailed("You've hit your usage limit.") === "rate_limit" && codexFailed("unexpected status 401 Unauthorized") === "authentication_failed" && codexFailed("stream disconnected before completion") === "server_error" && codexFailed("The model refused") === null, "Codex's errors are the same kinds");
  const opus = claudeLimitsOf({ five_hour: { utilization: 20, resets_at: soon }, seven_day_opus: { utilization: 100, resets_at: later } });
  check(outOf([opus], "claude-opus-5-6")?.resets === later && outOf([opus], "sonnet") === null, "Opus's limit is Opus's: Sonnet can go on");
  const week = claudeLimitsOf({ five_hour: { utilization: 100, resets_at: soon }, seven_day: { utilization: 100, resets_at: later } });
  check(outOf([week], "sonnet")?.resets === later && outOf([week], "sonnet")?.limit === "Week", "the week's covers every model, until the last limit resets");
  check(outOf(null) === null && outOf([{ windows: [], blocked: true }]) !== null, "nothing read says nothing; blocked is out");
  const bad = [fallbacksFrom("x"), fallbacksFrom([1, 2, 3, 4]), fallbacksFrom([{ agent: "a", model: "rm -rf" }]), fallbacksFrom([{ agent: "a" }, { agent: "a" }])];
  check(bad.every((x) => "error" in x), "a list with four, the same one twice or a name that's no model isn't taken");
  check(held({ why: "usage", at: soon }) && held({ why: "usage", at: soon, agent: "a", lid: "l" }) && !held({ why: "usage", at: soon, agent: "a" }) && !held({ why: "usage", at: soon, out: true }), "its own agent rests while another is picked or has it");
  check(SIGNED_KINDS.includes("agent.fallbacks"), "a list is signed, as a start is");
  const over = (mode: "plan" | "ask" | "auto" | "full" | null, kind: string, pick: "ask" | null = null) => modeOver({ mode, mode_pick: pick }, { name: "Spare", kind });
  check(over("full", "claude-code").mode === "full" && over("full", "claude-code", "ask").mode === "ask" && over(null, "claude-code").mode === "auto", "it does what the thread's own agent could without asking, and no more than the mode picked for its next turn");
  check(over("plan", "hermes").error === "This thread is in Plan, which Spare doesn't have." && over("ask", "bot").error === "This thread is in Ask, which Spare doesn't have.", "one that can't do that little doesn't take it", [over("plan", "hermes"), over("ask", "bot")]);
  check(over("ask", "hermes").mode === "ask" && !over("auto", "bot").error && !over("full", "bot").error, "one that can does, or does what it does where it has no modes", [over("ask", "hermes"), over("auto", "bot")]);
  const names: Record<string, string> = { w: "Work", s: "Spare", h: "Hermes" };
  const says = (refused: { agent: string; error?: string }[]) => refusedWords({ why: "login", at: soon, out: true, refused }, (a) => names[a]);
  check(says([{ agent: "w" }, { agent: "s" }]) === "Couldn't start Work or Spare." && says([]) === "", "those that couldn't start are named, as their own boxes say why", says([{ agent: "w" }, { agent: "s" }]));
  check(says([{ agent: "w" }, { agent: "h", error: over("plan", "hermes").error!.replace("Spare", "Hermes") }]) === "Couldn't start Work. Couldn't start Hermes: This thread is in Plan, which Hermes doesn't have.", "with why, where no box does", says([{ agent: "w" }, { agent: "h", error: "x." }]));
}

// A fallback whose first turn ends on an error before its start has answered: the next on the list has the thread.
{
  const state = emptyState();
  for (const [id, kind] of [["claude", "claude-code"], ["codex", "codex"], ["openclaw", "openclaw"]]) state.agents[id] = { id, name: id, kind } as State["agents"][string];
  state.agents.claude.fallbacks = { auto: true, list: [{ agent: "codex" }, { agent: "openclaw" }] };
  const say = (op: Op) => {
    record(state, op);
    queueMicrotask(() => fallbacks.heard(op as Parameters<typeof fallbacks.heard>[0]));
  };
  const started: string[] = [];
  const fallbacks = createFallbacks({
    state, commit: (op) => say(op as Op), log: () => {}, launchId: () => `lid-${started.length}`, person: () => "Oscar", ready: () => true, limits: async () => null, switches: () => false,
    start: async (args) => {
      const [agent, lid] = [String(args.agent), String(args.lid)];
      started.push(agent);
      say({ t: "launch.add", lid, agent, root: HERE, prompt: "Go on" } as Op);
      say({ t: "session.hello", proc: `${agent}:1`, agent, label: agent, session_id: `${agent}-1`, launch_id: lid } as Op);
      say({ t: "launch.started", lid, session: `${agent}-1` });
      say({ t: "session.status", post: `${agent}-1`, state: "working", turn: "start" });
      if (agent === "codex") say({ t: "session.status", post: "codex-1", state: "idle", turn: "end", failed: "authentication_failed", text: "Not signed in." });
      await sleep(30);
      return {};
    },
    came: async () => false, trust: async () => ({}), stop: async () => ({}), live: () => null, helpers: () => false, settle: () => {}, release: () => {},
  } satisfies FallbackHost);
  say({ t: "session.hello", proc: "claude:1", agent: "claude", label: "wren", session_id: "claude-1", cwd: HERE } as Op);
  say({ t: "message.add", post: "claude-1", from: "human", via: "dash", text: "Tidy the module" } as Op);
  say({ t: "session.status", post: "claude-1", state: "working", turn: "start" });
  say({ t: "session.status", post: "claude-1", state: "idle", turn: "end", failed: "rate_limit", text: "Out of usage." });
  const f = await until(() => state.sessions["claude-1"].fallback?.agent === "openclaw" && state.sessions["claude-1"].fallback, 3000);
  check(f && f.why === "usage" && started.join() === "codex,openclaw", "a fallback that fails as it starts is passed over for the next", [started, state.sessions["claude-1"].fallback]);
}

/* ---------- end to end ---------- */

const TEST = HERE;
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-fbk-")));
const PORT = testPort(5300);
const URL = `http://127.0.0.1:${PORT}`;
const SOCK = path.join(HOME, "codex.sock");
const LIMITS = path.join(HOME, "codex-limits.json");
const HOLD = path.join(HOME, "codex-hold");
const FAKE = path.join(HOME, "fake-claude");
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(FAKE);
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
for (const a of [["init", "-q", "-b", "main"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "start"]]) spawnSync("git", ["-C", project, ...a]);
fs.writeFileSync(path.join(project, "half-done.txt"), "half\n");

const full = { five_hour: { utilization: 100, resets_at: soon }, seven_day: { utilization: 60, resets_at: later }, extra_usage: { is_enabled: false } };
const claudeApi = await startClaudeApi({ token: "test-token", usage: full });
// What Codex says of its limits: with room, or out.
const codexLimits = (out: boolean) => {
  const snap = { limitId: "codex", limitName: null, primary: { usedPercent: out ? 100 : 12, windowDurationMins: 300, resetsAt: Math.floor(Date.parse(soon) / 1000) + 600 }, secondary: null, credits: null, planType: "pro", rateLimitReachedType: out ? "primary" : null };
  fs.writeFileSync(LIMITS, JSON.stringify({ ordinaryUsageAllowed: !out, rateLimits: snap, rateLimitsByLimitId: { codex: snap } }));
};
codexLimits(false);
// Claude's API, as its pickups ask whether it answers.
const api = http.createServer((_q, res) => res.writeHead(404).end());
await new Promise<void>((r) => api.listen(PORT + 100, "127.0.0.1", r));

const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_TERMINAL: "0",
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "cli",
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  AGENTBOOK_SNAPSHOT_MS: "200",
  AGENTBOOK_CHECKPOINT_MS: "200",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  AGENTBOOK_RUNTIME_MS: "300",
  AGENTBOOK_SLEEP_AFTER_MIN: "0",
  AGENTBOOK_MAX_AWAKE: "0",
  AGENTBOOK_CODEX_SOCK: SOCK,
  AGENTBOOK_CODEX_SYNC_MS: "500",
  AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"),
  AGENTBOOK_CODEX_HOME: path.join(HOME, "codex"),
  AGENTBOOK_CLAUDE_TOKEN: "test-token",
  AGENTBOOK_CLAUDE_API: claudeApi.url,
  AGENTBOOK_LIMITS_MS: "200",
  ANTHROPIC_BASE_URL: `http://127.0.0.1:${PORT + 100}`,
  AGENTBOOK_PICKUP_SEC: "0,0,0,0,0",
  AGENTBOOK_STUCK_SEC: "8",
  AGENTBOOK_FALLBACK_RECOVER_MS: "1500",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];

let COOKIE = "";
const call = (p: string, opts: RequestInit & { headers?: Record<string, string> } = {}) => fetch(URL + p, { ...opts, headers: { ...(opts.headers || {}), cookie: COOKIE } });
const get = async (p: string): Promise<Json> => (await call(p)).json();
const post = async (p: string, body?: unknown): Promise<Json> => {
  const r = await call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const detail = (id: string) => get(`/api/sessions/${id}`);
const row = async (id: string) => (await stateOf(get)).sessions.find((s: Json) => s.id === id);
const calls = (): Json[] => (fs.existsSync(path.join(FAKE, "calls.jsonl")) ? fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const resumes = (id: string) => calls().filter((c) => c.args.includes("--resume") && c.args.includes(id));
const codexLog = (): Json[] => (fs.existsSync(path.join(HOME, "codex.jsonl")) ? fs.readFileSync(path.join(HOME, "codex.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);

const pids: Record<string, number> = {};
// The Claude account a session is on, where that isn't the first one's: its folder.
const accounts: Record<string, string> = {};
let pid = 7000;
const hook = (event: string, id: string, input: Json = {}) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ cwd: project, session_id: id, ...input }), env: { ...env, ...(accounts[id] ? { CLAUDE_CONFIG_DIR: accounts[id] } : {}), AGENTBOOK_PID: String(pids[id]) }, encoding: "utf8", timeout: 15000 });
const LIMIT = "You've hit your 5-hour limit · resets 3pm";
const stop = (id: string, error: string, said: string) => hook("StopFailure", id, { error, last_assistant_message: said });

// Claude Code's threads, each in the background, as `claude agents` lists them.
const names = ["usage", "chain", "login", "signin", "next", "model", "manual", "stuck", "down", "queue", "restart", "cut", "early"].map((x) => `fb-${x}`);
fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify(names.map((id, i) => ({ id, sessionId: id, kind: "background", state: "working", status: "idle", cwd: project, pid: 5000 + i, name: id }))));
for (const id of names) {
  const dir = path.join(HOME, "claude", "jobs", id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ state: "working", tempo: "idle", respawnFlags: [], sessionId: id, inFlight: { tasks: 0, queued: 0, kinds: [] }, fan: [] }));
}
const begin = (id: string, prompt: string, source = "startup") => {
  pids[id] = ++pid;
  hook("SessionStart", id, { source });
  hook("UserPromptSubmit", id, { prompt });
};

const fakeCodex = spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), SOCK, path.join(HOME, "codex.jsonl"), project], { stdio: "ignore", env: { ...process.env, FAKE_CODEX_LIMITS: LIMITS, FAKE_CODEX_HOLD: HOLD } });
await until(() => fs.existsSync(SOCK), 5000);
let server: Agentbook;
async function start() {
  server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  await until(async () => (await fetch(URL + "/api/health").catch(() => null))?.ok);
}
await start();

try {
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];
  // Each starts its turn as its part comes up: one that's quiet for long is stuck (AGENTBOOK_STUCK_SEC).
  const work = async (id: string, prompt = `Tidy the ${id} module`) => {
    begin(id, prompt);
    await until(async () => (await row(id))?.rt);
  };
  await work("fb-usage");
  check(await until(async () => (await stateOf(get)).agents.some((a: Json) => a.id === "codex")), "a Claude Code thread works, and Codex is here");

  /* ---------- the list ---------- */
  const set = (list: Json[], auto = true, agent = "claude") => post(`/api/agents/${agent}/fallbacks`, { list, auto });
  check((await set([{ agent: "nobody" }])).status === 400, "an agent that isn't there can't be a fallback");
  check((await set([{ agent: "codex", effort: "high" }])).status === 200, "Codex is Claude's fallback");
  const kept = await until(async () => (await stateOf(get)).agents.find((a: Json) => a.id === "claude")?.fallbacks);
  check(kept?.auto === true && kept.list?.[0]?.agent === "codex" && kept.list[0].effort === "high", "its row has the list, for its profile", kept);

  /* ---------- out of usage ---------- */
  stop("fb-usage", "rate_limit", LIMIT);
  const taken = await until(async () => {
    const d = await detail("fb-usage");
    return d.fallback?.post && d.messages.some((m: Json) => m.guest && m.from === "agent") && d;
  });
  check(taken?.fallback?.agent === "codex" && taken.fallback.why === "usage" && taken.fallback.limit === "5-hour" && taken.fallback.resets === soon, "at its usage limit, Codex takes the thread over, and it says which limit and until when", taken?.fallback);
  check(taken?.effective !== "needs" && !(await row("fb-usage"))?.asking, "it doesn't need you", taken?.effective);
  const over = taken?.fallback?.post;
  const began = codexLog().find((x) => x.method === "turn/start" && x.params?.threadId === over);
  const told = JSON.stringify(began?.params?.input || "");
  check(/Tidy the fb-usage module/.test(told) && /taking over this thread from Claude/.test(told) && /half-done\.txt/.test(told) && /out of usage/.test(told), "it's told what you last asked, why, and what's uncommitted in the folder", told.slice(0, 400));
  const own = await detail(over);
  check(own.root === project || own.cwd === project, "it works in the same folder", own.cwd);
  check(taken?.messages?.filter((m: Json) => /^Tidy the fb-usage module$/.test(m.text)).length === 1, "what it was started with isn't said twice in the thread");
  check(resumes("fb-usage").length === 0, "Claude isn't resumed meanwhile");

  const wrote = await post("/api/sessions/fb-usage/messages", { text: "And the readme" });
  const heard = await until(() => codexLog().some((x) => /turn\/(start|steer)/.test(x.method) && x.params?.threadId === over && /And the readme/.test(JSON.stringify(x.params))));
  check(wrote.status === 200 && heard, "what you write goes to Codex", wrote);
  check(resumes("fb-usage").length === 0 && (await detail("fb-usage")).messages.some((m: Json) => m.text === "And the readme"), "and shows in the thread, while Claude hears nothing");

  const back = await post("/api/sessions/fb-usage/fallback", { do: "back" });
  const home = await detail("fb-usage");
  check(back.status === 200 && !home.fallback && home.effective !== "needs", "Switch back gives the thread back to Claude", back);
  await post("/api/sessions/fb-usage/messages", { text: "Go on, Claude" });
  const woke = await until(() => resumes("fb-usage")[0]);
  check(/Go on, Claude/.test(JSON.stringify(woke?.args || "")) && /Done:/.test(JSON.stringify(woke?.args || "")) && !/tester to Codex [^:]*: .{0,2}Tidy/.test(JSON.stringify(woke.args)), "what you write then goes to Claude, with what Codex said meanwhile", JSON.stringify(woke?.args || "").slice(0, 300));

  /* ---------- an expired login ---------- */
  for (const id of ["fb-login", "fb-signin"]) {
    await work(id);
    stop(id, "authentication_failed", "Login expired · Please run /login");
  }
  const starts = () => codexLog().filter((x) => x.method === "thread/start").length;
  const started = starts();
  const expired = await until(async () => {
    const d = await detail("fb-login");
    return d.effective === "needs" && d.pickup === "login" && d;
  });
  await sleep(1500);
  check(expired && !(await detail("fb-login")).fallback && starts() === started, "signed out, it needs you to sign in again, and Codex isn't started, though the switch is on", (await detail("fb-login")).fallback);
  const onward = await post("/api/sessions/fb-login/fallback", { do: "go" });
  const signedOut = await until(async () => {
    const d = await detail("fb-login");
    return d.fallback?.post && d;
  });
  check(onward.status === 200 && signedOut?.fallback?.why === "login" && !signedOut.pickup, "Continue has Codex take it all the same", signedOut?.fallback || onward);
  fs.writeFileSync(path.join(HOME, "claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: {} }));
  const again = await until(() => resumes("fb-signin")[0]);
  check(/You're signed in again/.test(JSON.stringify(again?.args || "")) && !(await detail("fb-signin")).fallback, "signed in again, Claude goes on with its thread by itself", again?.args);
  await sleep(2500);
  check(resumes("fb-login").length === 0, "but not with the one Codex has");

  /* ---------- the same agent on another model ---------- */
  claudeApi.usage = { five_hour: { utilization: 20, resets_at: soon }, seven_day: { utilization: 60, resets_at: later }, seven_day_opus: { utilization: 100, resets_at: later }, extra_usage: { is_enabled: false } };
  await sleep(300);
  await set([{ agent: "claude", model: "sonnet", effort: "high" }, { agent: "codex" }]);
  await work("fb-model");
  stop("fb-model", "rate_limit", "You've hit your Opus limit");
  const model = await until(() => resumes("fb-model")[0]);
  const flags = JSON.stringify(JSON.parse(fs.readFileSync(path.join(HOME, "claude", "jobs", "fb-model", "state.json"), "utf8")).respawnFlags);
  check(/"--model","sonnet"/.test(flags) && /"--effort","high"/.test(flags) && /on another model/.test(JSON.stringify(model.args)), "out of one model, it goes on in its own session on another", flags);
  const onSonnet = await detail("fb-model");
  check(onSonnet.fallback?.agent === "claude" && onSonnet.fallback.model === "sonnet" && !elsewhere(onSonnet.fallback) && !(onSonnet.guests || []).length, "with no thread of its own", onSonnet.fallback);
  begin("fb-model", "agentbook: go on", "resume");
  // That one out too: on to the next.
  claudeApi.usage = full;
  stop("fb-model", "rate_limit", LIMIT);
  const next = await until(async () => {
    const d = await detail("fb-model");
    return d.fallback?.agent === "codex" && d.fallback.post && d;
  });
  check(next?.fallback?.tried?.length === 2, "and when that's out too, the next on the list has it", (await detail("fb-model")).fallback);

  /* ---------- every one out ---------- */
  codexLimits(true);
  await sleep(1200);
  const before = codexLog().filter((x) => x.method === "thread/start").length;
  await work("fb-chain");
  stop("fb-chain", "rate_limit", LIMIT);
  const none = await until(async () => {
    const d = await detail("fb-chain");
    return d.fallback?.out && d;
  });
  check(none?.effective === "needs" && none.fallback.resets === soon && codexLog().filter((x) => x.method === "thread/start").length === before, "every fallback out, it needs you, and says when the first is back; none is started", none?.fallback);
  codexLimits(false);
  await sleep(300);

  /* ---------- the switch off: Continue ---------- */
  await set([{ agent: "codex" }], false);
  await work("fb-manual");
  stop("fb-manual", "rate_limit", LIMIT);
  await sleep(1500);
  const waits = await detail("fb-manual");
  check(!waits.fallback && waits.effective === "needs", "with the switch off, it needs you");
  const go = await post("/api/sessions/fb-manual/fallback", { do: "go" });
  const went = await until(async () => {
    const d = await detail("fb-manual");
    return d.fallback?.post && d;
  });
  check(go.status === 200 && went?.fallback?.agent === "codex" && went.effective !== "needs", "Continue has Codex take it", go);
  await work("fb-queue");
  check((await post("/api/sessions/fb-queue/fallback", { do: "go" })).status === 409, "a thread that's working can't be handed on");
  await set([{ agent: "codex" }]);

  /* ---------- what waited in the queue ---------- */
  begin("fb-queue", "Tidy the fb-queue module", "resume");
  await post("/api/sessions/fb-queue/messages", { text: "Then the changelog", queue: true });
  check(((await detail("fb-queue")).messages || []).some((m: Json) => m.queued && m.text === "Then the changelog"), "a message waits for the turn to end");
  stop("fb-queue", "rate_limit", LIMIT);
  const queued = await until(async () => {
    const d = await detail("fb-queue");
    const p = d.fallback?.post;
    return p && codexLog().some((x) => /turn\/(start|steer)/.test(x.method) && x.params?.threadId === p && /Then the changelog/.test(JSON.stringify(x.params.input))) && d;
  });
  check(queued && resumes("fb-queue").length === 0, "the turn over, that goes to Codex, not to Claude");
  await sleep(600);
  const times = codexLog().filter((x) => /turn\/(start|steer)/.test(x.method) && x.params?.threadId === queued?.fallback?.post && /Then the changelog/.test(JSON.stringify(x.params.input))).length;
  check(times === 1, "once", times);

  /* ---------- Codex's own threads ---------- */
  // Codex says a thread hit an error, then what its turn ended on: a thread keeps why, and its fallbacks go by that.
  claudeApi.usage = { five_hour: { utilization: 20, resets_at: soon }, seven_day: { utilization: 60, resets_at: later }, extra_usage: { is_enabled: false } };
  await sleep(300);
  const codexThread = async (prompt: string): Promise<string> => {
    await post("/api/launch", { agent: "codex", prompt, root: project });
    return until(async () => (await stateOf(get)).sessions.find((s: Json) => s.agent === "codex" && s.prompt === prompt)?.id);
  };
  const codexTurns = (id: string) => codexLog().filter((x) => x.method === "turn/start" && x.params?.threadId === id);
  const claudeStarts = (re: RegExp) => calls().filter((c) => c.args.includes("--bg") && !c.args.includes("--resume") && re.test(JSON.stringify(c.args)));
  const alone = await codexThread("Say you hit the usage limit, alone");
  const kept1 = await until(async () => {
    const d = await detail(alone);
    return d.effective === "needs" && d;
  });
  check(kept1?.failed?.error === "rate_limit" && /out of usage/.test(kept1.failed.text) && kept1.end_reason === "Codex hit an error" && !kept1.fallback, "with no fallbacks, a Codex thread out of usage says why, and needs you", [kept1?.failed, kept1?.end_reason]);
  await set([{ agent: "claude" }], true, "codex");
  const spent = await codexThread("Say you hit the usage limit, with a fallback");
  const claudes = await until(async () => {
    const d = await detail(spent);
    return d.fallback?.agent === "claude" && claudeStarts(/with a fallback/).length && d;
  });
  check(claudes?.fallback?.why === "usage" && claudes.effective !== "needs", "with one, Claude takes the thread over", (await detail(spent)).fallback);
  check(claudeStarts(/with a fallback/).length === 1 && /taking over this thread from Codex/.test(JSON.stringify(claudeStarts(/with a fallback/))), "started once, and told whose thread that was");
  // Switched back, Codex has the thread again.
  const returned = await post(`/api/sessions/${spent}/fallback`, { do: "back" });
  await post(`/api/sessions/${spent}/messages`, { text: "Go on, Codex" });
  check(returned.status === 200 && (await until(() => codexTurns(spent).some((x) => /Go on, Codex/.test(JSON.stringify(x.params.input))))) && (await until(async () => !(await detail(spent)).failed)), "Switch back gives the thread back to Codex, which goes on", returned);
  await set([{ agent: "codex", model: "gpt-6-luna" }], true, "codex");
  const luna = await codexThread("Say you hit the usage limit, on this model");
  const onLuna = await until(() => codexTurns(luna).find((x) => x.params.model === "gpt-6-luna"));
  await until(async () => !(await detail(luna)).failed); // once Codex's answer says that turn began
  const same = await detail(luna);
  check(/on another model/.test(JSON.stringify(onLuna?.params?.input || "")) && same.fallback?.model === "gpt-6-luna" && !elsewhere(same.fallback) && !same.failed, "or the same thread goes on, on another of Codex's models", [same.fallback, same.failed]);
  await set([{ agent: "claude" }], true, "codex");
  const out = await codexThread("Find why people are signed out of Codex, here");
  const waiting = await until(async () => {
    const d = await detail(out);
    return d.effective === "needs" && d;
  });
  await sleep(1500);
  check(waiting?.failed?.error === "authentication_failed" && !(await detail(out)).fallback && !claudeStarts(/signed out of Codex, here/).length, "signed out, Codex keeps the thread, which needs you", (await detail(out)).fallback);
  await set([], true, "codex");
  // A fallback that's signed out is passed over: only the thread's own agent is waited for.
  claudeApi.usage = { five_hour: { utilization: 20, resets_at: soon }, seven_day: { utilization: 60, resets_at: later }, seven_day_opus: { utilization: 100, resets_at: later }, extra_usage: { is_enabled: false } };
  await sleep(300);
  await set([{ agent: "codex" }, { agent: "claude", model: "sonnet" }]);
  await work("fb-next", "Find why people are signed out of Codex");
  stop("fb-next", "rate_limit", "You've hit your Opus limit");
  const passed = await until(async () => {
    const d = await detail("fb-next");
    return d.fallback?.agent === "claude" && d;
  });
  check(passed?.fallback?.tried?.length === 2 && passed.fallback.why === "usage" && (await until(() => resumes("fb-next")[0])), "a fallback that's signed out is passed over for the next", (await detail("fb-next")).fallback);
  claudeApi.usage = full;
  await set([{ agent: "codex" }]);

  /* ---------- its API down ---------- */
  await work("fb-down");
  stop("fb-down", "server_error", "API Error: 500");
  for (let i = 0; i < 3; i++) {
    const r = await until(() => resumes("fb-down")[i], 8000);
    if (!r) break;
    check(!(await detail("fb-down")).fallback, `down, it's picked up again first (${i + 1} of 3)`);
    begin("fb-down", r.args[0], "resume");
    stop("fb-down", "server_error", "API Error: 500");
  }
  const down = await until(async () => {
    const d = await detail("fb-down");
    return d.fallback?.post && d;
  });
  check(down?.fallback?.why === "down" && resumes("fb-down").length === 3, "after three pickups that failed too, Codex takes over", resumes("fb-down").length);

  /* ---------- stuck ---------- */
  await work("fb-stuck");
  const stuck = await until(async () => {
    const d = await detail("fb-stuck");
    return d.fallback?.post && d;
  }, 40000);
  check(stuck?.fallback?.why === "stuck" && !stuck.busy, "a turn that says nothing for a while is stopped, and Codex takes over", stuck?.fallback || (await detail("fb-stuck")).busy);

  /* ---------- a restart in between ---------- */
  // One whose start is still on its way as agentbook stops, and never comes.
  fs.writeFileSync(HOLD, "");
  const asks = codexLog().filter((x) => x.method === "thread/start").length;
  await work("fb-cut");
  stop("fb-cut", "rate_limit", LIMIT);
  check(await until(() => codexLog().filter((x) => x.method === "thread/start").length > asks), "Codex is asked to take over, and says nothing yet");
  fs.rmSync(HOLD);
  // And one for which another is still being picked, however slow the machine: its agent's limits are being read.
  claudeApi.usage = () => new Promise<never>(() => {});
  await work("fb-restart");
  stop("fb-restart", "rate_limit", LIMIT);
  const picking = await until(async () => (await detail("fb-restart")).fallback);
  check(picking && !picking.agent, "and for another thread the next is still being picked", picking);
  const gone = new Promise((r) => server.once("exit", r));
  server.kill("SIGKILL");
  await gone;
  claudeApi.usage = full;
  await start();
  const after = await until(async () => {
    const d = await detail("fb-restart").catch(() => null);
    return d?.fallback?.post && d.messages.some((m: Json) => m.guest && m.from === "agent") && d;
  }, 25000);
  check(after?.fallback?.agent === "codex", "agentbook stopped in the middle of it, the fallback has it once it's back", (await detail("fb-restart")).fallback);
  check((after?.guests || []).filter((g: Json) => !g.removed && g.effective !== "failed").length === 1, "and only one has it", after?.guests?.map((g: Json) => g.effective));
  const cut = await until(async () => {
    const d = await detail("fb-cut");
    return d.fallback?.out && d;
  }, 40000);
  const never = (cut?.guests || []).filter((g: Json) => !g.removed);
  check(cut?.effective === "needs" && never.length === 1 && never[0].effective === "failed" && never[0].error === "agentbook-cli stopped during this start.", "a start that never came after that couldn't start, so its thread isn't held for good", [(await detail("fb-cut")).fallback, never]);
  const said = codexLog().length;
  const retried = await post(`/api/launches/${never[0]?.id}/retry`);
  const brief = await until(() => codexLog().slice(said).find((x) => x.method === "turn/start" && /Tidy the fb-cut module/.test(JSON.stringify(x.params))));
  check(retried.status === 200 && /taking over this thread from Claude/.test(JSON.stringify(brief?.params || "")), "Retry on that one starts it with all it was told", [retried, JSON.stringify(brief?.params || "").slice(0, 300)]);
  const card = await until(async () => {
    const said = (await stateOf(get)).feed?.find((x: Json) => x.id === "fb-restart")?.last_messages || (await row("fb-restart"))?.last_messages || [];
    return said.some((m: Json) => m.guest && m.from === "agent") && said;
  });
  check(card && !card.some((m: Json) => m.guest && m.from === "human"), "its card in the feed has what the fallback said, without the request twice", card);

  /* ---------- a restart while Claude Code starts one ---------- */
  // It starts a session apart from agentbook-cli, so that's at work already once agentbook-cli is back, and says hello, with
  // what it was given, before agentbook-cli has looked for it.
  accounts.work = path.join(HOME, "claude-work");
  fs.mkdirSync(accounts.work, { recursive: true });
  const spare = (await post("/api/agents", { kind: "claude-code", name: "Work", config_dir: accounts.work })).id as string;
  claudeApi.usage = { five_hour: { utilization: 20, resets_at: soon }, seven_day: { utilization: 60, resets_at: later }, extra_usage: { is_enabled: false } };
  await sleep(300);
  check((await set([{ agent: spare }, { agent: "codex" }])).status === 200, "another Claude account is the first fallback");
  const begun = () => calls().filter((c) => c.args.includes("--bg") && !c.args.includes("--resume") && c.args[0].startsWith("Tidy the fb-early module"));
  await work("fb-early");
  fs.writeFileSync(path.join(FAKE, "slow.txt"), "4000");
  stop("fb-early", "rate_limit", LIMIT);
  check(!!(await until(() => begun()[0])), "Claude Code is starting it");
  await server.restart("agentbook-cli");
  const early = JSON.parse(fs.readFileSync(path.join(FAKE, "agents.json"), "utf8")).at(-1).sessionId as string;
  accounts[early] = accounts.work;
  begin(early, begun()[0].args[0]);
  const found = await until(async () => {
    const d = await detail("fb-early");
    return d.fallback?.post && d;
  }, 40000);
  check(found?.fallback?.post === early && begun().length === 1, "once agentbook-cli is back, that one has the thread, and no other starts beside it", [found?.fallback || (await detail("fb-early")).fallback, begun().length]);
  const heardIt = (await detail(early)).messages.filter((m: Json) => m.from === "human").map((m: Json) => [m.text, m.via]);
  check(JSON.stringify(heardIt) === JSON.stringify([["Tidy the fb-early module", "dash"]]), "with what it was started with as it was said, not what agentbook told it with that", heardIt);

  /* ---------- a fallback signed out ---------- */
  // With something more asked of the one that has the thread, and another thing waiting for its turn to end.
  hook("UserPromptSubmit", early, { prompt: "Only the tests folder" });
  await post("/api/sessions/fb-early/messages", { text: "Then the changelog, as @agent:codex has it", queue: true });
  check(!!(await until(async () => (await detail(early)).messages.some((m: Json) => m.queued && /^Then the changelog/.test(m.text)))), "a message waits for the turn of the one that has the thread");
  // Beside a thread of its own account's that is too.
  accounts["fb-mine"] = accounts.work;
  fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([...JSON.parse(fs.readFileSync(path.join(FAKE, "agents.json"), "utf8")), { id: "fb-mine", sessionId: "fb-mine", kind: "background", state: "working", status: "idle", cwd: project, pid: 5900, name: "fb-mine" }]));
  await work("fb-mine");
  for (const id of ["fb-mine", early]) stop(id, "authentication_failed", "Login expired · Please run /login");
  const on = await until(async () => {
    const d = await detail("fb-early");
    return d.fallback?.agent === "codex" && d.fallback.post && d;
  });
  const got = () => codexLog().filter((x) => /turn\/(start|steer)/.test(x.method) && x.params?.threadId === on?.fallback?.post).map((x) => String(x.params.input?.[0]?.text));
  await until(() => got().length > 1);
  await sleep(1500);
  check(got()[0]?.startsWith("Only the tests folder\n\n[agentbook: you're taking over"), "the next one starts with the last thing asked of the one before it", got()[0]?.slice(0, 300));
  check(got().length === 2 && /^Then the changelog, as @\S+ has it\n\nNamed:/.test(got()[1]) && resumes(early).length === 0, "and has what waited there next, once, with what goes with it, while that one hears nothing", [got().slice(1), resumes(early)]);
  check(!!on && (await detail(early)).effective !== "needs" && (await detail("fb-mine")).effective === "needs", "signed out, the next has its thread, and it needs nobody", [(await detail("fb-early")).fallback, (await detail(early)).effective]);
  fs.writeFileSync(path.join(accounts.work, ".credentials.json"), JSON.stringify({ claudeAiOauth: {} }));
  check(!!(await until(() => resumes("fb-mine")[0])), "signed in again, that account's own thread goes on by itself");
  await sleep(4500);
  check(resumes(early).length === 0, "and the one whose thread another has now doesn't");
} finally {
  server.kill("SIGTERM");
  fakeCodex.kill();
  api.close();
  claudeApi.close?.();
  if (!process.env.KEEP) fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
