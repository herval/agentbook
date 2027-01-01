#!/usr/bin/env node
// Hermes on agentbook: its sessions come from its database (a state.db this test writes, with Hermes's
// tables), and a stand-in `hermes` (fake-hermes.ts) answers ACP and `hermes chat --resume`. Sessions are posts
// with their steps; you start them, write to them, run their slash commands, allow what they ask, and stop them. The
// ones agentbook starts have its tools, over HTTP or through its bridge, and load over ACP again after a restart.
// Run: node test/hermes.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import type { McpServer, ToolResult } from "./fake-hermes.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-hermes-"));
const PORT = testPort(4500);
const URL = `http://127.0.0.1:${PORT}`;
const HERMES_HOME = path.join(HOME, "hermes");
const FAKE = path.join(HOME, "fake");
const project = path.join(HOME, "dev", "app");
for (const d of [HERMES_HOME, FAKE, project]) fs.mkdirSync(d, { recursive: true });
const realProject = fs.realpathSync(project);
fs.writeFileSync(path.join(FAKE, "http"), ""); // the fake takes MCP servers over HTTP, until the restart below
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_HERMES_BIN: path.join(TEST, "fake-hermes.ts"), HERMES_HOME, FAKE_HERMES_DIR: FAKE, AGENTBOOK_HERMES_SYNC_MS: "200", AGENTBOOK_CLOUD_SYNC_MS: "600000" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_HERMES"]) delete env[k];
const binary = path.join(HOME, "fake-hermes");
fs.symlinkSync(env.AGENTBOOK_HERMES_BIN, binary);
env.AGENTBOOK_HERMES_BIN = binary;

// Hermes's database: the tables and columns agentbook reads.
const SCHEMA = `PRAGMA journal_mode = WAL;
  CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, created_source TEXT, title TEXT, title_source TEXT, parent_session_id TEXT, end_reason TEXT,
    started_at REAL, ended_at REAL, last_activity_at REAL, last_activity_description TEXT, cwd TEXT, git_branch TEXT, model TEXT, model_config TEXT,
    message_count INTEGER DEFAULT 0, tool_call_count INTEGER DEFAULT 0, hidden INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, pinned INTEGER DEFAULT 0);
  CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT, content TEXT, tool_calls TEXT, tool_call_id TEXT, tool_name TEXT,
    timestamp REAL, finish_reason TEXT, reasoning TEXT, active INTEGER DEFAULT 1, display_kind TEXT, message_uid TEXT);
  CREATE TABLE session_turn_leases (conversation_id TEXT, holder TEXT, expires_at REAL);
  CREATE TABLE session_admissions (seq INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT, principal_id TEXT, target_session_id TEXT);`;
let db = new DatabaseSync(path.join(HERMES_HOME, "state.db"));
db.exec(SCHEMA);
const t0 = Date.now() / 1000;
// A session as Hermes keeps one, started `ago` seconds back.
const session = (id: string, source: string, title: string, ago: number, extra: { cwd?: string; parent?: string; end?: string; hidden?: number } = {}) => db.prepare("INSERT INTO sessions (id, source, title, started_at, last_activity_at, cwd, parent_session_id, end_reason, hidden) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, source, title, t0 - ago, t0 - ago + 60, extra.cwd ?? project, extra.parent ?? null, extra.end ?? null, extra.hidden ?? 0);
const msg = (sid: string, role: string, content: string, extra: { calls?: object[]; call?: string } = {}) => db.prepare("INSERT INTO messages (session_id, role, content, tool_calls, tool_call_id, timestamp, active) VALUES (?, ?, ?, ?, ?, ?, 1)").run(sid, role, content, extra.calls ? JSON.stringify(extra.calls) : null, extra.call ?? null, t0 - 100);
const CLI = "20261006_090000_aa";
session(CLI, "cli", "Fix the flaky login test", 3600);
msg(CLI, "user", "The login test flakes on CI");
msg(CLI, "assistant", "", { calls: [{ id: "call_1", type: "function", function: { name: "terminal", arguments: '{"command":"npm test"}' } }] });
msg(CLI, "tool", "1 failing", { call: "call_1" });
msg(CLI, "assistant", "Fixed the race in login.spec.js.");
const TG = "20261006_080000_tg";
session(TG, "telegram", "Groceries", 7200, { cwd: "" });
msg(TG, "user", "Add milk to the list");
msg(TG, "assistant", "Added milk.");
session("20261006_070000_sub", "subagent", "a subagent's run", 3000);
msg("20261006_070000_sub", "user", "look into it");
// One the terminal session delegated to: its worker, with the tool it last called.
const SUB = "20261006_091000_dl";
session(SUB, "subagent", "Check the CI logs", 1800, { parent: CLI });
msg(SUB, "user", "Read the CI logs for the login test");
msg(SUB, "assistant", "", { calls: [{ id: "call_s1", type: "function", function: { name: "terminal", arguments: '{"command":"gh run view --log"}' } }] });
session("20261006_065000_hid", "cli", "hidden", 3000, { hidden: 1 });
msg("20261006_065000_hid", "user", "secret");
const LONG = "20261006_060000_p1";
session(LONG, "tui", "Long refactor", 5000, { end: "compression" });
msg(LONG, "user", "Refactor the auth module");
msg(LONG, "assistant", "Started on it.");
session("20261006_063000_p1c", "tui", "Long refactor", 4000, { parent: LONG });
msg("20261006_063000_p1c", "user", "keep going");
msg("20261006_063000_p1c", "assistant", "Refactored 12 files.");

// A profile of Hermes's ("work"), with a conversation of its own; a folder under profiles/ that isn't one (nothing marks
// it as one); and one deleted, whose tombstone stays in profiles/.deleted.
const PROFILES = path.join(HERMES_HOME, "profiles");
const WORK = path.join(PROFILES, "work");
for (const d of [WORK, path.join(PROFILES, "cache"), path.join(PROFILES, "old"), path.join(PROFILES, ".deleted")]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(WORK, "config.yaml"), "model:\n  provider: anthropic\n");
fs.writeFileSync(path.join(PROFILES, "old", "config.yaml"), "");
fs.writeFileSync(path.join(PROFILES, ".deleted", "old"), "deleted\n");
const workDb = new DatabaseSync(path.join(WORK, "state.db"));
workDb.exec(SCHEMA);
const WK = "20261006_095000_wk";
workDb.prepare("INSERT INTO sessions (id, source, title, started_at, last_activity_at, cwd) VALUES (?, 'cli', 'Draft the launch post', ?, ?, ?)").run(WK, t0 - 900, t0 - 900, project);
workDb.prepare("INSERT INTO messages (session_id, role, content, timestamp) VALUES (?, 'user', 'Draft the launch post', ?)").run(WK, t0 - 900);
workDb.close();
fs.mkdirSync(path.join(WORK, "cron"));
fs.writeFileSync(path.join(WORK, "cron", "jobs.json"), JSON.stringify({ jobs: [{ id: "plan03", name: "Weekly plan", prompt: "Plan the week", schedule: { kind: "cron", expr: "0 8 * * 1" }, enabled: true, state: "scheduled", deliver: "local", next_run_at: new Date(Date.now() + 86400e3).toISOString() }] }));

// Its own files: who it is, what it remembers and its skills, beside its keys, settings and logs; a skill linked in from
// somewhere outside, and the work profile's own SOUL.md.
fs.writeFileSync(path.join(HERMES_HOME, "SOUL.md"), "You are a calm helper.\n");
fs.mkdirSync(path.join(HERMES_HOME, "memories"));
fs.writeFileSync(path.join(HERMES_HOME, "memories", "MEMORY.md"), "The CI runs on main.\n");
fs.writeFileSync(path.join(HERMES_HOME, "memories", "USER.md"), "Alice likes short answers.\n");
fs.mkdirSync(path.join(HERMES_HOME, "skills", "notes"), { recursive: true });
fs.writeFileSync(path.join(HERMES_HOME, "skills", "notes", "SKILL.md"), "---\nname: notes\n---\nTake notes.\n");
fs.writeFileSync(path.join(HERMES_HOME, ".env"), "OPENROUTER_API_KEY=fixture-hermes-env-key\n");
fs.writeFileSync(path.join(HERMES_HOME, "auth.json"), "{}\n");
fs.mkdirSync(path.join(HERMES_HOME, "logs"));
fs.writeFileSync(path.join(HERMES_HOME, "logs", "agent.log"), "started\n");
fs.mkdirSync(path.join(HOME, "elsewhere"));
fs.writeFileSync(path.join(HOME, "elsewhere", "SKILL.md"), "Not Hermes's.\n");
fs.symlinkSync(path.join(HOME, "elsewhere"), path.join(HERMES_HOME, "skills", "linked"));
fs.writeFileSync(path.join(WORK, "SOUL.md"), "You plan work.\n");

// Its cron jobs (cron/jobs.json, as Hermes 1.0 writes it): a weekday digest that ran once, its fire in
// cron/executions.db and its session in state.db, which names the job only through its admission; and a paused one
// that failed last, with a run from before Hermes kept fires (a session named cron_<job>_<time>).
const CRON = path.join(HERMES_HOME, "cron");
fs.mkdirSync(CRON);
const isoAgo = (s: number) => new Date(Date.now() - s * 1000).toISOString();
const cronJob = (id: string, name: string, schedule: object, extra: object = {}) => ({ id, name, prompt: `${name}, please`, schedule, enabled: true, state: "scheduled", deliver: "local", origin: null, workdir: null, created_at: isoAgo(86400), next_run_at: new Date(Date.now() + 3600e3).toISOString(), last_run_at: null, last_status: null, last_error: null, failure_streak: 0, ...extra });
fs.writeFileSync(path.join(CRON, "jobs.json"), JSON.stringify({ jobs: [
  cronJob("digest01", "Morning digest", { kind: "cron", expr: "0 9 * * 1-5", display: "0 9 * * 1-5" }, { deliver: "telegram:1234", workdir: project, last_run_at: isoAgo(7200), last_status: "ok" }),
  cronJob("build02", "Check the build", { kind: "interval", minutes: 120, display: "every 120m" }, { enabled: false, state: "paused", last_run_at: isoAgo(600), last_status: "error", last_error: "No provider is set up", failure_streak: 3 }),
], updated_at: isoAgo(60) }));
const fires = new DatabaseSync(path.join(CRON, "executions.db"));
fires.exec(`CREATE TABLE executions (id TEXT PRIMARY KEY, job_id TEXT NOT NULL, source TEXT NOT NULL, process_id TEXT NOT NULL, pid INTEGER NOT NULL, process_started_at INTEGER,
  status TEXT NOT NULL, handoff_pending INTEGER NOT NULL DEFAULT 0, handoff_started_at REAL, claimed_at TEXT NOT NULL, started_at TEXT, finished_at TEXT, error TEXT)`);
fires.prepare("INSERT INTO executions (id, job_id, source, process_id, pid, status, claimed_at, started_at, finished_at) VALUES ('fire1', 'digest01', 'scheduler', 'p', 1, 'completed', ?, ?, ?)").run(isoAgo(7290), isoAgo(7290), isoAgo(7200));
fires.prepare("INSERT INTO executions (id, job_id, source, process_id, pid, status, claimed_at) VALUES ('fire0', 'digest01', 'scheduler', 'p', 1, 'missed', ?)").run(isoAgo(90000));
fires.close();
const FIRED = "local-0f1e2d3c";
session(FIRED, "cron", "Morning digest · Oct 06 09:00", 7290);
msg(FIRED, "user", "Morning digest, please");
msg(FIRED, "assistant", "", { calls: [{ id: "call_c1", type: "function", function: { name: "terminal", arguments: '{"command":"git log --since=yesterday"}' } }] });
msg(FIRED, "tool", "3 commits", { call: "call_c1" });
msg(FIRED, "assistant", "Three commits landed yesterday.");
db.prepare("INSERT INTO session_admissions (request_id, principal_id, target_session_id) VALUES ('cron:digest01:fire1', 'cron-owner', ?)").run(FIRED);
const OLD_RUN = "cron_build02_20261005_080000";
session(OLD_RUN, "cron", "Check the build", 90000);
msg(OLD_RUN, "assistant", "The build is green.");

// What the fake Hermes logged of each call: a command it ran (`cmd`), or an ACP request it was sent (`method`).
type Call = { cmd: string; method?: string; params?: { sessionId?: string; cwd?: string; mcpServers?: McpServer[] }; args?: string[]; cwd?: string; text?: string; sessionId?: string; outcome?: { outcome?: string; optionId?: string }; result?: ToolResult | null };
const calls = (): Call[] => (fs.existsSync(path.join(FAKE, "calls.jsonl")) ? fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : []);
let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let COOKIE = "";
const req = (p: string, opts: RequestInit & { headers?: Record<string, string> } = {}) => fetch(URL + p, { ...opts, headers: { ...(opts.headers || {}), ...(COOKIE ? { cookie: COOKIE } : {}) } });
const get = async (p: string): Promise<Json> => (await req(p)).json();
const post = async (p: string, body: unknown = {}) => {
  const r = await req(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const state = () => stateOf(get);
const detail = (id: string) => get(`/api/sessions/${encodeURIComponent(id)}`);
const until = async <T>(fn: () => T | Promise<T>, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};

let serverLog = "";
let server;
async function startServer() {
  server = spawnAgentbook({ env, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(URL + "/api/health")).ok) return;
    } catch {}
    await sleep(100);
  }
}
try {
  await startServer();
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  // ---------- its sessions ----------
  const first = await until(async () => {
    const s = await state();
    return s.sessions?.some((x) => x.id === CLI) && s.sessions.some((x) => x.id === LONG) && s;
  });
  const agent = first?.agents.find((a) => a.id === "hermes");
  check(agent?.kind === "hermes" && agent.runtime === "hermes" && agent.name === "Hermes", "Hermes is a profile");
  const cli = first?.sessions.find((x) => x.id === CLI);
  check(cli?.prompt === "The login test flakes on CI" && cli.title === "Fix the flaky login test" && cli.rt?.name === "Hermes" && cli.cwd === project, "a session from its terminal is a post, with its first message, title and folder");
  const steps = await get(`/api/sessions/${CLI}/steps`);
  check(steps.steps?.some((x) => x.kind === "tool" && x.title === "Run npm test" && x.done) && steps.steps.some((x) => x.kind === "say" && /Fixed the race/.test(x.text)), "its tool calls are steps, with what it said");
  check((await detail(CLI)).messages.length === 0, "what it said before agentbook saw it is history, not new messages");
  check(!first.sessions.some((x) => x.id.endsWith("_sub") || x.id.endsWith("_hid") || x.id.endsWith("_p1c")), "subagents' runs and hidden sessions stay off; a compressed conversation is one post");
  const longSteps = await get(`/api/sessions/${LONG}/steps`);
  check(longSteps.steps?.some((x) => x.kind === "say" && x.text === "Refactored 12 files."), "with what it did after it was compressed");
  const tg = first.sessions.find((x) => x.id === TG);
  check(tg && /Telegram/.test(tg.rt?.blocked || "") && (await post(`/api/sessions/${TG}/messages`, { text: "and eggs" })).status === 409, "a Telegram conversation shows, and takes replies on Telegram");

  // ---------- its profiles ----------
  const profiled = await until(async () => {
    const s = await state();
    return s.sessions?.some((x) => x.id === WK) && s;
  });
  const work = profiled?.agents.find((a) => a.name === "Hermes work");
  const workAgent = work?.id;
  check(work?.kind === "hermes" && work.name === "Hermes work" && !profiled.agents.some((a) => /old|cache/.test(a.name)), "each profile Hermes has is an agent of its own, not a folder that isn't one or one it deleted");
  check(profiled?.sessions.find((x) => x.id === WK)?.agent === workAgent && !profiled.sessions.some((x) => x.agent === workAgent && x.id !== WK), "with its own conversations");
  const atWork = await post("/api/launch", { prompt: "Plan the week", agent: workAgent, root: project });
  const workThread = await until(async () => (await state()).sessions.find((x) => x.launch === atWork.lid)?.id, 15000);
  const inWork = workThread && new DatabaseSync(path.join(WORK, "state.db"), { readOnly: true }).prepare("SELECT id FROM sessions WHERE id = ?").get(workThread);
  check(atWork.status === 200 && (await state()).sessions.find((x) => x.id === workThread)?.agent === workAgent && inWork && !db.prepare("SELECT id FROM sessions WHERE id = ?").get(workThread), "posting on its wall starts a session in that profile");
  fs.mkdirSync(path.join(PROFILES, "notes"));
  fs.writeFileSync(path.join(PROFILES, "notes", "SOUL.md"), "You keep notes.\n");
  const notes = await until(async () => (await state()).agents.find((a) => a.name === "Hermes notes" && !a.gone));
  check(notes?.name === "Hermes notes", "one made while agentbook runs shows up, before it has a conversation");
  fs.writeFileSync(path.join(PROFILES, ".deleted", "notes"), "deleted\n");
  const gone = await until(async () => {
    const a = (await state()).agents.find((x) => x.name === "Hermes notes");
    return (!a || a.gone) && true;
  });
  check(gone && !(await state()).agents.find((x) => x.id === workAgent)?.gone, "and one deleted leaves the list, the others staying");

  // Uninstalling the executable can leave the database open and profile scans running.
  const remove = () => post("/api/agents/hermes/remove");
  const uninstalled = async () => (await get("/api/runtimes")).runtimes?.find((r) => r.kind === "hermes")?.uninstalled;
  check(!(await uninstalled()) && (await remove()).status === 409, "an installed agent refuses removal even by a direct request");
  fs.unlinkSync(binary);
  check(await uninstalled(), "the machine sees the missing command despite a live history database");
  const result = await remove();
  check(result.status === 200 && await until(async () => (await state()).agents.find((a) => a.id === "hermes")?.gone), `the main agent leaves the list (${result.status}, ${result.error || "ok"})`);
  await sleep(500);
  const kept = await state();
  check(kept.agents.find((a) => a.id === "hermes")?.gone && !kept.agents.find((a) => a.id === workAgent)?.gone && kept.sessions.some((s) => s.id === CLI), "another scan keeps the agent removed, its threads readable and its other profile untouched");
  check((await post("/api/launch", { agent: "hermes", prompt: "Should not start", root: project })).status === 409, "a removed agent refuses new threads");
  fs.symlinkSync(path.join(TEST, "fake-hermes.ts"), binary);
  await uninstalled();
  check(await until(async () => (await state()).agents.some((a) => a.id === "hermes" && !a.gone)), "reinstall restores the same agent");
  check(!(await state()).agents.some((a) => a.name === "Hermes notes" && !a.gone), "reinstall leaves deleted profiles gone");

  // ---------- its cron jobs, as routines ----------
  const hermesRow = (await state()).agents.find((a) => a.id === "hermes");
  check(hermesRow?.routines?.n === 2 && hermesRow.routines.paused === 1 && hermesRow.routines.failing === 0 && !!hermesRow.routines.next, `its profile counts its cron jobs (${JSON.stringify(hermesRow?.routines)})`);
  const cronList = await get("/api/agents/hermes/routines");
  const digest = cronList.routines?.find((r) => r.id === "digest01");
  const build = cronList.routines?.find((r) => r.id === "build02");
  check(digest?.name === "Morning digest" && digest.schedule?.kind === "cron" && digest.schedule.expr === "0 9 * * 1-5" && digest.delivery?.channel === "telegram" && digest.delivery.to === "1234" && digest.status === "ok" && digest.enabled && digest.place?.cwds?.[0] === project, "its cron jobs are its routines, with their schedule, where their results go, and how they last went");
  check(build?.enabled === false && build.schedule?.kind === "every" && build.schedule.everyMs === 7200e3 && build.status === "error" && build.error === "No provider is set up" && build.failing === 3, "a paused one that failed, with its error");
  const workRoutines = await get(`/api/agents/${workAgent}/routines`);
  check(workRoutines.routines?.length === 1 && workRoutines.routines[0].id === "plan03", "a profile's are its own");
  const opened = await get("/api/agents/hermes/routines/digest01");
  const fired = opened.runs?.find((r) => r.id === "fire1");
  check(opened.runs?.length === 1 && fired?.status === "ok" && fired.session === FIRED && fired.summary === "Three commits landed yesterday." && fired.took === 90000, `a routine's runs are its fires, each with its session and what it said, not the missed ones (${JSON.stringify(opened.runs)})`);
  const ran = await get(`/api/agents/hermes/routines/digest01/run?session=${encodeURIComponent(FIRED)}`);
  check(ran.steps?.some((st) => st.kind === "tool" && /git log/.test(st.title || "")) && ran.reply?.text === "Three commits landed yesterday.", "a run opens to the steps it took and its reply");
  check((await req(`/api/agents/hermes/routines/build02/run?session=${encodeURIComponent(FIRED)}`)).status === 404, "and only as a run of its own job");
  const oldRuns = await get("/api/agents/hermes/routines/build02");
  check(oldRuns.runs?.[0]?.session === OLD_RUN && oldRuns.runs[0].summary === "The build is green.", "one from before Hermes kept fires is a run too, by its session's name");
  check(!(await state()).sessions.some((x) => x.id === FIRED || x.id === OLD_RUN) && fired.post === null, "its runs from before agentbook stay off the feed");
  const jobsNow = () => JSON.parse(fs.readFileSync(path.join(CRON, "jobs.json"), "utf8")).jobs;
  const paused = await post("/api/agents/hermes/routines/digest01", { action: "pause" });
  check(paused.status === 200 && jobsNow().find((j) => j.id === "digest01").enabled === false && calls().some((c) => c.cmd === "cron" && c.args?.join(" ") === "cron pause digest01"), "Pause pauses it in Hermes, with hermes cron pause");
  const resumedJob = await post("/api/agents/hermes/routines/digest01", { action: "resume" });
  check(resumedJob.status === 200 && jobsNow().find((j) => j.id === "digest01").enabled === true, "and Resume turns it on again");
  const missing = await post("/api/agents/hermes/routines/nope", { action: "pause" });
  check(missing.status === 404, "a job it doesn't have isn't one");
  fs.writeFileSync(path.join(FAKE, "cron-hold"), "");
  const t = Date.now();
  const started = await post("/api/agents/hermes/routines/digest01", { action: "run" });
  const runningNow = await until(async () => (await get("/api/agents/hermes/routines/digest01")).routine?.running && true);
  const withStop = (await get("/api/agents/hermes/routines/digest01")).routine;
  check(started.status === 200 && Date.now() - t < 15000 && runningNow && withStop?.acts?.includes("stop"), "Run now starts it, without waiting for its run to end, and it shows running, with Stop");
  const stopped = await post("/api/agents/hermes/routines/digest01", { action: "stop" });
  const cancelledRun = await until(async () => (await get("/api/agents/hermes/routines/digest01")).runs?.some((r) => r.status === "skipped"));
  check(stopped.status === 200 && cancelledRun && calls().some((c) => c.cmd === "cron" && c.args?.[1] === "cancel"), "Stop cancels its run with hermes cron cancel");
  fs.rmSync(path.join(FAKE, "cron-hold"));
  await post("/api/agents/hermes/routines/digest01", { action: "run" });
  const ranOut = await until(async () => (await get("/api/agents/hermes/routines/digest01")).runs?.find((r) => r.status === "ok" && r.summary === "Ran: Morning digest, please"), 15000);
  check(ranOut?.session?.startsWith("local-"), "a run it finishes shows with what it said");

  // ---------- each run a thread ----------
  const told = async (id: string) => ((await detail(id)).messages || []).map((m) => [m.from, m.via, m.text].join(":")).join(" | ");
  const threadOf = (id: string) => until(async () => (await state()).sessions.find((x) => x.id === id));
  const live = await threadOf(ranOut.session);
  await until(async () => (await told(ranOut.session)).includes("agent:dash:"));
  check(live?.agent === "hermes" && (await told(ranOut.session)) === "human:routine:Morning digest, please | agent:dash:Ran: Morning digest, please", `and is a thread, which starts with the job's prompt and ends with what it said (${await told(ranOut.session)})`);
  check((await get("/api/agents/hermes/routines/digest01")).runs?.find((r) => r.session === ranOut.session)?.post === ranOut.session, "that the job's run opens");
  check(/scheduled job/.test(live.rt?.blocked || "") && !live.rt?.resume && (await post(`/api/sessions/${ranOut.session}/messages`, { text: "Thanks" })).status === 409, "it takes no messages, as Hermes takes none there");
  // A run over before agentbook looked, as its session has it.
  const ranNow = (id: string, title: string, prompt: string, reply: string) => {
    session(id, "cron", title, t0 - Date.now() / 1000);
    msg(id, "user", prompt);
    msg(id, "assistant", reply);
  };
  ranNow("cron_build02_20261006_080000", "Check the build", "Check the build, please", "[SILENT]");
  await threadOf("cron_build02_20261006_080000");
  check((await told("cron_build02_20261006_080000")) === "human:routine:Check the build, please", `one with nothing to report says nothing (${await told("cron_build02_20261006_080000")})`);
  ranNow("cron_gone09_20261006_080000", "Water the plants", "[IMPORTANT: You are running as a scheduled cron job. DELIVERY: …\n\nSILENT: …]\n\n[CURRENT RUN TIME: Saturday]\n\nRemind me to water the plants", "Water the plants.");
  const jobless = await threadOf("cron_gone09_20261006_080000");
  check(jobless?.title === "Water the plants" && jobless.prompt === "Remind me to water the plants" && (await told(jobless.id)) === "agent:dash:Water the plants.", `one whose job is gone has its prompt, without Hermes's words (${jobless?.prompt} / ${await told("cron_gone09_20261006_080000")})`);

  // ---------- its workspace ----------
  const ws = await get("/api/agents/hermes/workspace");
  const wsPaths = (ws.files || []).map((f) => f.path).sort();
  check((await state()).agents.find((a) => a.id === "hermes")?.workspace?.at && ws.root === HERMES_HOME && JSON.stringify(wsPaths) === JSON.stringify(["SOUL.md", "memories/MEMORY.md", "memories/USER.md", "skills/notes/SKILL.md"]), `its workspace is its SOUL.md, memories and skills, not its keys, settings, logs or databases (${JSON.stringify(wsPaths)})`);
  const soul = await get(`/api/agents/hermes/workspace/file?path=${encodeURIComponent(path.join(HERMES_HOME, "SOUL.md"))}`);
  const memory = await get("/api/agents/hermes/workspace/file?path=memories/MEMORY.md");
  check(soul.kind === "text" && soul.text === "You are a calm helper.\n" && memory.text === "The CI runs on main.\n", "its files open");
  const outside = await Promise.all(["config.yaml", ".env", "state.db", "skills/linked/SKILL.md", "memories/../config.yaml", path.join(HOME, "elsewhere", "SKILL.md")].map(async (p) => (await req(`/api/agents/hermes/workspace/file?path=${encodeURIComponent(p)}`)).status));
  check(outside.every((st) => st === 404 || st === 403), `but nothing else in its home, nor what a link leads outside it (${outside.join(", ")})`);
  const skillsDir = await get("/api/agents/hermes/workspace?dir=skills");
  check(skillsDir.dir === "skills" && skillsDir.files?.some((f) => f.path === "skills/notes/SKILL.md") && !JSON.stringify(skillsDir).includes("linked"), "one of its folders lists alone");
  const workWs = await get(`/api/agents/${encodeURIComponent(workAgent)}/workspace`);
  check(fs.realpathSync(String(workWs.root || "/")) === fs.realpathSync(WORK) && JSON.stringify((workWs.files || []).map((f) => f.path)) === JSON.stringify(["SOUL.md"]), `a profile's workspace is its own folder's (${JSON.stringify(workWs)})`);

  // ---------- starting one ----------
  const launchAt = calls().length;
  const launched = await post("/api/launch", { prompt: "Add a README", agent: "hermes", root: project });
  const made = await until(() => calls().slice(launchAt).find((c) => c.method === "session/new"));
  check(launched.status === 200 && made?.params.cwd === project, "posting on Hermes's wall starts an ACP session in the folder picked");
  const sid = await until(async () => (await state()).sessions.find((x) => x.agent === "hermes" && x.launch === launched.lid)?.id);
  const reply = await until(async () => (await detail(sid)).messages?.find((m) => m.from === "agent" && m.text === "Done: Add a README"));
  const asked = (await detail(sid)).messages.filter((m) => m.text === "Add a README");
  check(reply && asked.length === 1 && asked[0].from === "human" && !(await state()).launches.some((l) => l.id === launched.lid && !l.post), "its post takes the launch's place, with your message once and its reply");
  // ---------- its slash commands ----------
  const listed = await get(`/api/sessions/${sid}/commands`);
  const by = Object.fromEntries((listed.list || []).map((c) => [c.name, c]));
  check(listed.runs === true && by.help && by.model?.hint === "[model name to switch to]" && by.model.takes === "opt" && !by.steer && listed.off?.some((c) => c.name === "steer") && listed.off.some((c) => c.name === "queue"), "a thread it started lists Hermes's slash commands, but /steer and /queue, which what you write does already");
  const inTerminal = await get(`/api/sessions/${CLI}/commands`);
  check(inTerminal.runs === false && inTerminal.why === "terminal", "a terminal session's are its terminal's");
  await post(`/api/sessions/${sid}/messages`, { text: "/help", command: "help" });
  const help = await until(async () => (await detail(sid)).messages?.find((m) => m.from === "agent" && m.command === "help"));
  check(help && /^```text\nAvailable commands:\n\n {2}\/help {8}List/.test(help.text) && calls().some((c) => c.method === "session/prompt" && JSON.stringify(c.params).includes('"/help"')), "a command Hermes answers itself goes as a prompt, and what it printed only over ACP shows on the thread as printed");
  await post(`/api/sessions/${sid}/messages`, { text: "/version", command: "version" });
  const version = await until(async () => (await detail(sid)).messages?.find((m) => m.from === "agent" && m.command === "version"));
  check(version?.text === "Hermes Agent v1.0.4 (fake)", "one line as a line");
  await post(`/api/sessions/${sid}/messages`, { text: "/retry", command: "retry" });
  const retried = await until(async () => (await detail(sid)).messages?.filter((m) => m.from === "agent" && m.text === "Done: Add a README").length === 2);
  await sleep(500);
  check(retried && !(await detail(sid)).messages.some((m) => m.from === "agent" && m.command === "retry"), "one that becomes a turn shows as its turn does, once");

  // ---------- a turn that fails ----------
  const NOT_PROCESSED = "Your request was not processed. Send it again if you still want me to carry it out.";
  const failing = async (text: string) => {
    const from = (await detail(sid)).messages.length;
    await post(`/api/sessions/${sid}/messages`, { text });
    const since = async () => (await detail(sid)).messages.slice(from).filter((m) => m.from === "agent").map((m) => m.text);
    await until(async () => (await since()).some((t) => t.startsWith("Hermes stopped: ")));
    await sleep(500);
    return since();
  };
  const signedOut = await failing("Fail: signed out");
  check(signedOut.length === 1 && signedOut[0] === `Hermes stopped: No Anthropic credentials found. Run 'hermes auth add anthropic' to sign in.\n\n${NOT_PROCESSED}`, `a turn that fails says why in Hermes's words, which come over ACP only (${JSON.stringify(signedOut)})`);
  const refused = await failing("Fail: key refused");
  check(refused.length === 1 && refused[0] === `Hermes stopped: custom rejected your API key, so the model can't be reached.\n\nProvider said: HTTP 401\n\n${NOT_PROCESSED}`, `its last message only, whole, and once: not again as the line Hermes keeps of it (${JSON.stringify(refused)})`);
  const cutOff = await failing("Fail: cut off");
  check(cutOff.length === 2 && cutOff[0] === "Half of a reply" && cutOff[1] === "Hermes stopped: the turn failed, and Hermes gave no reason.", `a reply that broke off is a reply, not the reason (${JSON.stringify(cutOff)})`);
  await post(`/api/sessions/${sid}/messages`, { text: "Carry on" });
  check(await until(async () => (await detail(sid)).messages?.some((m) => m.from === "agent" && m.text === "Done: Carry on")), "and the thread goes on after one");

  const given = made?.params.mcpServers?.[0];
  check(given?.type === "http" && given.name === "agentbook" && new globalThis.URL(given.url).searchParams.get("proc") === `launch:${launched.lid}`, "it has agentbook's tools, at their address, writing to the launch until its post exists");
  await post(`/api/sessions/${sid}/messages`, { text: "Headline: Write the README" });
  const titled = await until(async () => (await state()).sessions.find((x) => x.id === sid)?.title === "Write the README");
  check(titled && (await until(() => calls().find((c) => c.cmd === "tool")?.result?.content?.[0]?.text === "Thread updated.")), "and an ab_post it calls sets its thread's headline");
  const mcps = await until(async () => {
    const list = (await get("/api/agents/hermes")).mcps;
    return list?.[0]?.used ? list : null;
  });
  check(mcps?.length === 1 && mcps[0].key === "agentbook" && mcps[0].state === "on" && mcps[0].tools > 10 && mcps[0].used === 1, "its agent's MCP tab: agentbook's, the only one its threads have, and its mcp_agentbook_ab_post call counted");

  // ---------- allowing what it asks ----------
  await post(`/api/sessions/${sid}/messages`, { text: "Now delete the build folder" });
  const perm = await until(async () => (await state()).questions.find((q) => q.post === sid && q.kind === "permission" && !q.answered));
  check(perm?.preview === "rm -rf build", "what it asks to do is an Allow/Deny prompt on the post");
  await post(`/api/questions/${perm.id}/answer`, { value: "allow" });
  const allowed = await until(() => calls().find((c) => c.cmd === "permission"));
  const done = await until(async () => (await detail(sid)).messages?.find((m) => m.text === "Deleted the build folder."));
  check(allowed?.outcome?.optionId === "allow_once" && done, "allowing it lets it go ahead, once");

  // ---------- one Hermes stops waiting for ----------
  const TURN_HOLD = path.join(FAKE, "turn-hold");
  const settings = path.join(HERMES_HOME, "config.yaml");
  const closes = async (seconds: number) => {
    fs.writeFileSync(settings, `approvals:\n  timeout: ${seconds}\n`);
    fs.writeFileSync(TURN_HOLD, "");
    await post(`/api/sessions/${sid}/messages`, { text: "Delete the cache, unanswered" });
    const open = await until(async () => (await state()).questions.find((q) => q.post === sid && q.kind === "permission" && !q.answered));
    const closed = await until(async () => (await state()).questions.find((q) => q.id === open?.id && q.answered));
    const s = (await state()).sessions.find((x) => x.id === sid);
    const late = await post(`/api/questions/${open?.id}/answer`, { value: "allow" });
    fs.rmSync(TURN_HOLD);
    await until(async () => (await state()).sessions.find((x) => x.id === sid)?.effective !== "working");
    return { by: closed?.by, value: closed?.value, going: s?.effective, late: late.status };
  };
  const expired = await closes(1);
  check(expired.by === "timeout" && expired.value === null && expired.going === "working", `one left unanswered for as long as Hermes waits closes as that, while the turn goes on (${JSON.stringify(expired)})`);
  check(expired.late >= 400, `and takes no Allow any more (${expired.late})`);
  const elsewhere = await closes(300);
  check(elsewhere.by === "terminal", `one over sooner was answered in Hermes (${JSON.stringify(elsewhere)})`);
  fs.rmSync(settings);

  // ---------- its mode ----------
  const modedAt = calls().length;
  const moded = await post("/api/launch", { prompt: "Tidy the docs", agent: "hermes", root: project, mode: "auto" });
  const msid = await until(async () => (await state()).sessions.find((x) => x.agent === "hermes" && x.launch === moded.lid)?.id);
  await until(async () => (await detail(msid)).messages?.some((m) => m.text === "Done: Tidy the docs"));
  const sinceModed = calls().slice(modedAt);
  const setAuto = sinceModed.findIndex((c) => c.method === "session/set_mode" && c.params.sessionId === msid && (c.params as { modeId?: string }).modeId === "accept_edits");
  const firstPrompt = sinceModed.findIndex((c) => c.method === "session/prompt" && c.params.sessionId === msid);
  check(moded.status === 200 && setAuto >= 0 && setAuto < firstPrompt && (await state()).sessions.find((x) => x.id === msid)?.mode === "auto", "a thread started in Auto puts its session in Hermes's Accept Edits before its first prompt");
  const toFull = await post(`/api/sessions/${msid}/mode`, { mode: "full" });
  const setFull = calls().findLast((c) => c.method === "session/set_mode") as Call & { params: { modeId?: string } };
  check(toFull.status === 200 && toFull.now === true && setFull?.params.modeId === "dont_ask" && (await state()).sessions.find((x) => x.id === msid)?.mode === "full", "switched between turns it switches at once, Full access as Don't Ask");
  // One started on Admin (shared/admin.ts): Hermes hears that with its first prompt, since it's given no other context.
  const gAt = calls().length;
  const adminStart = await post("/api/launch", { prompt: "Run the week", agent: "hermes", root: project, mode: "admin" });
  const gsid = await until(async () => (await state()).sessions.find((x) => x.agent === "hermes" && x.launch === adminStart.lid)?.id);
  await until(async () => (await detail(gsid)).messages?.some((m) => m.from === "agent"));
  const prompts = () => calls().slice(gAt).filter((c) => c.method === "session/prompt" && c.params.sessionId === gsid).map((c) => JSON.stringify(c.params));
  const gs = await detail(gsid);
  check(adminStart.status === 200 && gs.admin === true && gs.mode === "full" && /put this thread on Admin: you run/.test(prompts()[0] || ""), `one starts on Admin, in Full access, told so with its first prompt (${JSON.stringify([adminStart.status, gs.admin, gs.mode, prompts()[0]?.slice(0, 200)])})`);
  const saidFirst = gs.messages.filter((m) => m.from === "human").map((m) => m.text);
  check(saidFirst.length === 1 && saidFirst[0] === "Run the week", `which shows as you wrote it (${JSON.stringify(saidFirst.map((t) => t.slice(0, 80)))})`);
  await post(`/api/sessions/${gsid}/messages`, { text: "And the next" });
  await until(() => prompts().length > 1);
  check(prompts().length === 2 && !/put this thread on Admin/.test(prompts()[1]), "and only once");
  await post(`/api/sessions/${gsid}/mode`, { mode: "auto" });
  const terminal = (await state()).sessions.find((x) => x.id === CLI);
  check(terminal?.rt?.modes === false && (await post(`/api/sessions/${CLI}/mode`, { mode: "auto" })).status === 409, "a terminal session's mode stays Hermes's");
  // Admin (shared/admin.ts) is agentbook's own, so it goes on beside whatever Hermes has it on, and off again.
  const cliOn = await post(`/api/sessions/${CLI}/mode`, { mode: "admin" });
  const onAdmin = await detail(CLI);
  check(cliOn.status === 200 && onAdmin.admin === true && !onAdmin.mode && !onAdmin.mode_pick, "but it can be put on Admin, with its mode left to Hermes");
  const cliOff = await post(`/api/sessions/${CLI}/mode`, { mode: "" });
  check(cliOff.status === 200 && !(await detail(CLI)).admin, "and taken off it");

  // ---------- steering a turn ----------
  await post(`/api/sessions/${msid}/messages`, { text: "Draft it, then this waits for you" });
  await until(async () => (await state()).sessions.find((x) => x.id === msid)?.effective === "working");
  const midTurn = await post(`/api/sessions/${msid}/mode`, { mode: "ask" });
  const held = (await state()).sessions.find((x) => x.id === msid);
  check(midTurn.status === 200 && !midTurn.now && held?.mode === "full" && held.mode_pick === "ask", "one picked mid-turn waits for the turn to end, as Hermes switches an idle session only");
  const pickAt = calls().length;
  const steerAt = calls().length;
  await post(`/api/sessions/${msid}/messages`, { text: "Keep it short" });
  const steered = await until(() => calls().slice(steerAt).find((c) => c.cmd === "steer") as Call & { guidance?: string; running?: boolean });
  const steeredReply = await until(async () => (await detail(msid)).messages?.find((m) => m.from === "agent" && m.text === "Steered: Keep it short"));
  check(steered?.guidance === "Keep it short" && steered.running && steeredReply && calls().slice(steerAt).some((c) => c.method === "session/prompt" && JSON.stringify(c.params).includes('"/steer Keep it short"')), "what you write while it works steers its turn, with Hermes's /steer");
  check(await until(async () => (await state()).sessions.find((x) => x.id === msid)?.effective !== "working"), "and its turn ends once, as Hermes ends it");
  const turned = await until(async () => {
    const s = (await state()).sessions.find((x) => x.id === msid);
    return s?.mode === "ask" && !s.mode_pick && s;
  });
  check(turned && calls().slice(pickAt).some((c) => c.method === "session/set_mode" && (c.params as { modeId?: string }).modeId === "default"), "and is taken up then, with nothing more written");
  await post(`/api/sessions/${msid}/messages`, { text: "Check it again" });
  await until(async () => (await detail(msid)).messages?.some((m) => m.text === "Done: Check it again"));
  const sincePick = calls().slice(pickAt);
  const setAsk = sincePick.findIndex((c) => c.method === "session/set_mode" && (c.params as { modeId?: string }).modeId === "default");
  const nextPrompt = sincePick.findIndex((c) => c.method === "session/prompt" && JSON.stringify(c.params).includes("Check it again"));
  const asked2 = (await state()).sessions.find((x) => x.id === msid);
  check(setAsk >= 0 && setAsk < nextPrompt && asked2?.mode === "ask" && !asked2.mode_pick, "and the next prompt goes in it");

  // ---------- switched while Hermes's server isn't running ----------
  // As after a restart of agentbook: the session takes Hermes a while to open, and nobody waits for that.
  const LOAD_HOLD = path.join(FAKE, "load-hold");
  const moded2 = async () => {
    const s = (await state()).sessions.find((x) => x.id === msid);
    return { mode: s?.mode, pick: s?.mode_pick || null, admin: !!s?.admin };
  };
  const stopAcp = async () => {
    const { pid } = calls().findLast((c) => c.method === "initialize") as Call & { pid: number };
    process.kill(pid);
    await until(() => {
      try {
        return !process.kill(pid, 0);
      } catch {
        return true;
      }
    });
  };
  await stopAcp();
  fs.writeFileSync(LOAD_HOLD, "");
  const coldAt = calls().length;
  const pressed = Date.now();
  const cold = await post(`/api/sessions/${msid}/mode`, { mode: "admin" });
  const onIt = await moded2();
  check(cold.status === 200 && Date.now() - pressed < 4000 && onIt.admin && onIt.pick === "full" && onIt.mode === "ask", `Admin picked then is on at once, Full access on its way (${Date.now() - pressed} ms, ${JSON.stringify(onIt)})`);
  await post(`/api/sessions/${msid}/mode`, { mode: "full" });
  await post(`/api/sessions/${msid}/mode`, { mode: "auto" });
  const last = await moded2();
  check(!last.admin && last.pick === "auto" && last.mode === "ask", `and what's picked after it doesn't stand behind it (${JSON.stringify(last)})`);
  fs.rmSync(LOAD_HOLD);
  const became = await until(async () => {
    const s = await moded2();
    return s.mode === "auto" && !s.pick && s;
  });
  const sets = calls().slice(coldAt).filter((c) => c.method === "session/set_mode").map((c) => (c.params as { modeId?: string }).modeId);
  check(became && sets.at(-1) === "accept_edits" && !sets.includes("dont_ask"), `the last one picked is the mode Hermes is put in, once the session's open (${JSON.stringify(sets)})`);
  // And a message written meanwhile goes in the mode picked.
  await stopAcp();
  fs.writeFileSync(LOAD_HOLD, "");
  const wroteAt = calls().length;
  await post(`/api/sessions/${msid}/mode`, { mode: "full" });
  await post(`/api/sessions/${msid}/messages`, { text: "Tidy the tests" });
  fs.rmSync(LOAD_HOLD);
  await until(async () => (await detail(msid)).messages?.some((m) => m.text === "Done: Tidy the tests"));
  const since = calls().slice(wroteAt);
  const setsFull = since.findLastIndex((c) => c.method === "session/set_mode");
  check(setsFull >= 0 && (since[setsFull].params as { modeId?: string }).modeId === "dont_ask" && setsFull < since.findIndex((c) => c.method === "session/prompt") && (await moded2()).mode === "full", "a message written meanwhile goes once that's done, in the mode picked");

  // ---------- writing to a terminal session ----------
  await post(`/api/sessions/${CLI}/messages`, { text: "Run it again" });
  const resumed = await until(() => calls().find((c) => c.cmd === "chat"));
  check(resumed?.args.includes("--resume") && resumed.args.includes(CLI) && resumed.text === "Run it again" && resumed.cwd === realProject, "writing on a terminal session continues it with hermes chat --resume, in its folder");
  const again = await until(async () => (await detail(CLI)).messages?.find((m) => m.text === "Resumed: Run it again"));
  check(again?.from === "agent" && (await detail(CLI)).messages.filter((m) => m.text === "Run it again").length === 1, "its reply shows, and your message once");
  // Put on Admin, it hears what it may do now with the next message, once, and yours still shows as you wrote it.
  await post(`/api/sessions/${CLI}/mode`, { mode: "admin" });
  await post(`/api/sessions/${CLI}/messages`, { text: "Look after the others" });
  const adminRun = await until(() => calls().find((c) => c.cmd === "chat" && String(c.text).includes("Look after the others")));
  check(/put this thread on Admin/.test(adminRun?.text || "") && /ab_threads/.test(adminRun?.text || ""), "put on Admin, it's told with your next message");
  await until(async () => (await state()).sessions.find((x) => x.id === CLI)?.effective !== "working");
  const shownAs = (await detail(CLI)).messages.filter((m) => m.from === "human" && m.text.includes("Look after the others"));
  check(shownAs.length === 1 && shownAs[0].text === "Look after the others", `which shows once, as you wrote it (${JSON.stringify(shownAs.map((m) => m.text.slice(0, 80)))})`);
  await post(`/api/sessions/${CLI}/mode`, { mode: "" });

  // ---------- working, and stopping ----------
  db.prepare("INSERT INTO session_turn_leases (conversation_id, holder, expires_at) VALUES (?, 'pid=1:tui', ?)").run(CLI, Date.now() / 1000 + 300);
  check(await until(async () => (await state()).sessions.find((x) => x.id === CLI)?.effective === "working"), "while Hermes holds its turn, the post is working");
  db.prepare("DELETE FROM session_turn_leases WHERE conversation_id = ?").run(CLI);
  check(await until(async () => (await state()).sessions.find((x) => x.id === CLI)?.effective !== "working"), "and then it isn't");
  // A subagent it delegated to that holds a turn lease of its own is a worker at work, which keeps its post working.
  db.prepare("INSERT INTO session_turn_leases (conversation_id, holder, expires_at) VALUES (?, 'pid=2:delegate', ?)").run(SUB, Date.now() / 1000 + 300);
  const delegated = await until(async () => {
    const d = await detail(CLI);
    return d.workers?.[0]?.state === "running" && d;
  });
  check(delegated?.workers.length === 1 && delegated.workers[0].title === "Check the CI logs" && /gh run view/.test(delegated.workers[0].step?.title) && delegated.effective === "working", "a subagent it delegated to shows on its post, with the tool it last called, and keeps the post working");
  const subSteps = await get(`/api/sessions/${encodeURIComponent(CLI)}/workers/${SUB}/steps`);
  check(delegated?.workers[0].n === 1 && subSteps.n === 1 && subSteps.steps?.length === 1 && /gh run view/.test(subSteps.steps[0].title) && !subSteps.steps[0].done, "opened on its post's page, its steps are read from its own messages");
  db.prepare("DELETE FROM session_turn_leases WHERE conversation_id = ?").run(SUB);
  db.prepare("UPDATE sessions SET ended_at = ?, end_reason = 'error' WHERE id = ?").run(Date.now() / 1000, SUB);
  const delegateFailed = await until(async () => {
    const d = await detail(CLI);
    return d.workers?.[0]?.state === "failed" && d;
  });
  check(delegateFailed && delegateFailed.effective !== "working" && !delegateFailed.workers[0].step && delegateFailed.workers[0].ended, "once it ends in an error, it failed, and the post isn't working on it");
  await post(`/api/sessions/${sid}/messages`, { text: "Take a slow look at the logs" });
  await until(async () => (await state()).sessions.find((x) => x.id === sid)?.effective === "working");
  const activeSetup = await post("/api/runtimes/configure", { kind: "hermes", provider: "openrouter", model: "vendor/model", key: "fixture-machine-provider-key" });
  check(activeSetup.status === 409 && /active threads/.test(activeSetup.error || ""), "provider setup waits for active Hermes threads instead of interrupting them");
  const stop = await post(`/api/sessions/${sid}/stop`);
  const cancelled = await until(() => calls().find((c) => c.method === "session/cancel"));
  check(stop.status === 200 && cancelled?.params.sessionId === sid && (await until(async () => (await state()).sessions.find((x) => x.id === sid)?.effective !== "working")), "Stop cancels its turn");

  fs.writeFileSync(path.join(FAKE, "config-hold"), "");
  const configured = post("/api/runtimes/configure", { kind: "hermes", provider: "openrouter", model: "vendor/model", key: "fixture-machine-provider-key" });
  await until(() => calls().some((c) => c.cmd === "config"));
  const duringSetup = await post("/api/launch", { prompt: "Start during setup", agent: "hermes", root: project });
  check(duringSetup.status === 409 && /provider setup/.test(duringSetup.error || ""), "a new thread waits until its provider setup has finished");
  await post(`/api/sessions/${sid}/messages`, { text: "Continue after provider setup" });
  check(!calls().some((c) => c.method === "session/prompt" && JSON.stringify(c.params).includes("Continue after provider setup")), "messages sent during provider setup stay queued");
  fs.rmSync(path.join(FAKE, "config-hold"));
  const savedProvider = await configured;
  check(savedProvider.status === 200 && savedProvider.provider.keySaved && !JSON.stringify(savedProvider).includes("fixture-machine-provider-key"), "provider setup saves its key on the machine and returns only its presence");
  check(await until(async () => (await detail(sid)).messages?.some((m) => m.text === "Done: Continue after provider setup")), "queued messages resume after the idle ACP server refreshes its provider");
  const initialized = calls().findLast((c) => c.method === "initialize") as Call & { providerKey?: boolean };
  check(initialized?.providerKey, "the refreshed Hermes process receives the configured provider key");
  const sanitized = await get("/api/runtimes");
  check(sanitized.runtimes.find((r) => r.kind === "hermes")?.provider?.model === "vendor/model" && !JSON.stringify(sanitized).includes("fixture-machine-provider-key"), "runtime setup reads include the selected provider and model without the key");
  const filesUnder = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? filesUnder(path.join(dir, e.name)) : e.isFile() ? [path.join(dir, e.name)] : []);
  const secretCopies = filesUnder(HOME).filter((f) => fs.readFileSync(f).includes(Buffer.from("fixture-machine-provider-key")));
  check(secretCopies.length === 1 && secretCopies[0] === path.join(HOME, "cli", "runtime-providers.json"), "the credential is absent from relay storage, audit logs, and runtime command logs");

  // ---------- after a restart ----------
  const before = (await detail(sid)).messages.length;
  server.kill();
  await sleep(500);
  fs.rmSync(path.join(FAKE, "http")); // a Hermes that takes MCP servers only as commands
  const DOWN_RUN = "cron_build02_20261006_090000";
  db = new DatabaseSync(path.join(HERMES_HOME, "state.db")); // again: reading the file above let go of SQLite's locks on it
  ranNow(DOWN_RUN, "Check the build", "Check the build, please", "The build broke.");
  await startServer();
  await sleep(1500);
  const after = await detail(sid);
  check(after.messages?.length === before, `a restart doesn't post its messages again (${before} → ${after.messages?.length})`);
  await threadOf(DOWN_RUN);
  check((await told(DOWN_RUN)) === "human:routine:Check the build, please | agent:dash:The build broke.", `a job's run while agentbook was stopped is a thread too (${await told(DOWN_RUN)})`);
  check((await told(ranOut.session)).split(" | ").length === 2 && !(await state()).sessions.some((x) => x.id === FIRED || x.id === OLD_RUN), "and the runs it had, and the ones from before, stay as they were");
  const afterAgents = (await state()).agents.filter((a) => a.kind === "hermes");
  check(afterAgents.filter((a) => a.id === workAgent && !a.gone).length === 1 && afterAgents.filter((a) => a.name === "Hermes work").length === 1, "a restart keeps a profile's agent, once");
  const loads = () => calls().filter((c) => c.method === "session/load").length;
  const loadsBefore = loads();
  const keptCommands = await get(`/api/sessions/${sid}/commands`);
  check(keptCommands.runs === true && keptCommands.list?.some((c) => c.name === "help") && loads() === loadsBefore, "it still lists them, as Hermes last did, without loading its session");
  const loadAt = calls().length;
  await post(`/api/sessions/${sid}/messages`, { text: "Rename: Ship the README" });
  const loaded = await until(() => calls().slice(loadAt).findLast((c) => c.method === "session/load" && c.params.sessionId === sid));
  const bridge = loaded?.params.mcpServers?.[0];
  const retitled = await until(async () => (await state()).sessions.find((x) => x.id === sid)?.title === "Ship the README");
  check(bridge?.name === "agentbook" && /http-bridge\.ts$/.test(bridge.args?.[0] || "") && new globalThis.URL(bridge.args[1]).searchParams.get("proc") === `hermes:${sid}` && retitled, "a session Hermes keeps as local, created over ACP, is loaded over ACP again, and by a Hermes without HTTP ones it gets them through agentbook's bridge, writing to its post");
  check(!calls().slice(loadAt).some((c) => c.cmd === "chat"), "rather than continued with hermes chat --resume");

  // ---------- with no folder picked ----------
  const noFolder = await post("/api/launch", { prompt: "Try this out", agent: "hermes" });
  const inTemp = await until(() => calls().find((c) => c.method === "session/new" && c.params.cwd !== project));
  check(noFolder.status === 200 && /\/agentbook-temp-[^/]+\/temp$/.test(inTemp?.params.cwd || ""), `with no folder picked, it starts in a temp folder (${inTemp?.params.cwd})`);
  if (inTemp) fs.rmSync(path.dirname(inTemp.params.cwd), { recursive: true, force: true });
} catch (e) {
  failures++;
  console.error(e);
} finally {
  server?.kill();
}
if (failures) console.log(`\nserver log:\n${serverLog.slice(-3000)}`);
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
if (failures) console.log(`(test data in ${HOME}, kept a day)`);
process.exit(failures ? 1 : 0);
