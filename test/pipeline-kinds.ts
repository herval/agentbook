#!/usr/bin/env node
// A pipeline with a step for every type of agent, each played by its stand-in (fake-*.ts): the thread a step gets has
// the agent, model, effort and access the pipeline's file gives the step, the agent reports with the tool agentbook
// gave its session, and the run goes on to the next. Once in the least access each has, and once in Full. A step whose
// agent can't be put in its mode fails, and the agent isn't told a thing, in a new thread or one that goes on. In Ask,
// agentbook asks for an agent that has no modes.
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { commitFactory } from "./harness-pipelines.ts";
import { stepIn } from "./fake-step.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import { halves, spawnAgentbook, spawnTied, testPort } from "./harness.ts";

process.env.FAKE_STEPS = "1";
const test = import.meta.dirname;
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-kinds-")));
const at = (...p: string[]) => path.join(home, ...p);
const project = at("dev", "sample");
for (const d of ["cli", "dev/sample", "fake", "claude", "agy", "dsh", "hermes", "grok"]) fs.mkdirSync(at(d), { recursive: true });
fs.writeFileSync(at("cli", "gate.json"), JSON.stringify({ folders: [at("dev")], starts_per_hour: 1000 }));
fs.writeFileSync(at("grok", "auth.json"), "{}");
fs.writeFileSync(at("fake", "latest"), "1.0.95");
fs.writeFileSync(at("fake", "http"), ""); // Hermes takes MCP servers at an address
fs.symlinkSync(path.join(test, "fake-hermes.ts"), at("fake-hermes"));
const db = new DatabaseSync(at("hermes", "state.db"));
db.exec(`PRAGMA journal_mode = WAL;
  CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT, created_source TEXT, title TEXT, title_source TEXT, parent_session_id TEXT, end_reason TEXT,
    started_at REAL, ended_at REAL, last_activity_at REAL, last_activity_description TEXT, cwd TEXT, git_branch TEXT, model TEXT, model_config TEXT,
    message_count INTEGER DEFAULT 0, tool_call_count INTEGER DEFAULT 0, hidden INTEGER DEFAULT 0, archived INTEGER DEFAULT 0, pinned INTEGER DEFAULT 0);
  CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, role TEXT, content TEXT, tool_calls TEXT, tool_call_id TEXT, tool_name TEXT,
    timestamp REAL, finish_reason TEXT, reasoning TEXT, active INTEGER DEFAULT 1, display_kind TEXT, message_uid TEXT);
  CREATE TABLE session_turn_leases (conversation_id TEXT, holder TEXT, expires_at REAL);
  CREATE TABLE session_admissions (seq INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT, principal_id TEXT, target_session_id TEXT);`);
db.close();

const port = testPort(4720);
const url = `http://127.0.0.1:${port}`;
const fakes = { claude: at("fake", "claude"), agy: at("fake", "agy"), dsh: at("fake", "dsh"), hermes: at("fake"), grok: at("fake", "grok") };
for (const d of Object.values(fakes)) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(fakes.grok, "latest"), "1.0.95");
const env: NodeJS.ProcessEnv = {
  ...process.env, AGENTBOOK_HOME: home, AGENTBOOK_PORT: String(port), AGENTBOOK_MACHINE: "work", AGENTBOOK_TERMINAL: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_CLOUD_SYNC_MS: "600000",
  AGENTBOOK_CLAUDE: path.join(test, "fake-claude.ts"), FAKE_CLAUDE_DIR: fakes.claude, CLAUDE_CONFIG_DIR: at("claude"), CLAUDE_PLUGIN_ROOT: path.resolve(test, "../plugin"),
  AGENTBOOK_CODEX_SOCK: at("codex.sock"), AGENTBOOK_CODEX_BIN: path.join(test, "fake-codex-cli.ts"), FAKE_CODEX_CLI_LOG: at("codex-cli.log"), AGENTBOOK_CODEX_SYNC_MS: "500",
  AGENTBOOK_AGY: "1", AGENTBOOK_AGY_BIN: path.join(test, "fake-agy.ts"), AGENTBOOK_AGY_DATA: at("agy"), AGENTBOOK_AGY_MCP_CONFIG: at("agy", "mcp_config.json"), FAKE_AGY_DIR: fakes.agy,
  AGENTBOOK_GROK: "1", AGENTBOOK_GROK_BIN: path.join(test, "fake-grok.ts"), GROK_HOME: at("grok"), FAKE_GROK_DIR: fakes.grok,
  AGENTBOOK_DSH_BIN: path.join(test, "fake-dsh.ts"), DSH_HOME: at("dsh"), FAKE_DSH_DIR: fakes.dsh,
  AGENTBOOK_HERMES_BIN: at("fake-hermes"), HERMES_HOME: at("hermes"), FAKE_HERMES_DIR: fakes.hermes, AGENTBOOK_HERMES_SYNC_MS: "200",
  AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SNAPSHOT_MS: "300", AGENTBOOK_PIPELINES_TICK_MS: "300",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PROC", "CLAUDE_JOB_DIR", "XAI_API_KEY"]) delete env[k];

// A step each: its agent as the file names it, with a model and an effort where the agent has them.
const STEPS = [
  { id: "codex", harness: "codex", model: "gpt-6-astra", effort: "high", least: "plan" },
  { id: "claude", harness: "claude-code", model: "claude-opus-5-6", effort: "max", least: "plan" },
  { id: "antigravity", harness: "antigravity", model: "gemini-4-neon-high", effort: "xhigh", least: "plan" },
  { id: "grok", harness: "grok", model: "grok-4.5", effort: "low", least: "ask" },
  { id: "deepseek", harness: "dsh", model: "deepseek-official/deepseek-v4-pro", effort: "max", least: "plan" },
  { id: "hermes", harness: "hermes", model: "gpt-6.3-astra", effort: "", least: "ask" },
  { id: "other", harness: "fake-acp", model: "fake-pro", effort: "high", least: "plan" },
];
const factory = (name: string, mode?: string, steps = STEPS, told = "prompt: Do your part.") => ({
  "factory.yaml": `schemaVersion: "0.2.0"
name: ${name}
repositories: [{ owner: example, name: sample }]
workerDefaults: { harness: { type: codex, model: "" } }
blueprint:
  worker: ${steps[0].id}
  start: { to: ${steps[0].id} }
  stages:
${steps.map((s, i) => `    ${s.id}:
      displayName: ${s.id}
      worker: ${s.id}
      ${told}
      to: ${steps[i + 1]?.id || "end"}
`).join("")}`,
  ...Object.fromEntries(steps.map((s, i) => [`workers/${s.id}/worker.md`, `---
${i ? "" : "workerRole: foreman\n"}harness: { type: ${s.harness}, model: ${s.model}${s.effort ? `, reasoningLevel: ${s.effort}` : ""} }
${mode ? `x-agentbook-mode: ${mode}
` : ""}---
You are one of seven.`])),
});

let cookie = "";
const request = async (endpoint: string, body?: object): Promise<Json> => {
  const r = await fetch(url + endpoint, { headers: { cookie, "content-type": "application/json" }, method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined });
  const data = await r.json();
  assert.ok(r.ok, `${endpoint} · ${r.status} ${JSON.stringify(data).slice(0, 600)}`);
  return data;
};
const until = async <T>(fn: () => T | Promise<T>, message: string | (() => Promise<string>), ms = 20e3): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
    const v = await fn();
    if (v) return v;
  }
  throw Error(typeof message === "string" ? message : await message());
};
const state = () => stateOf((p: string) => request(p));

const codex = spawnTied(process.execPath, [path.join(test, "fake-codex.ts"), env.AGENTBOOK_CODEX_SOCK, at("codex.log"), project], { stdio: "ignore", env });
await until(() => fs.existsSync(env.AGENTBOOK_CODEX_SOCK), "No Codex socket");
commitFactory(project, "careful", factory("Careful"));
commitFactory(project, "free", factory("Free", "full"));
// One step each, for agents that have lost their modes. Hermes's default asks, so its step is in Full.
const LOST: Record<string, RegExp> = {
  antigravity: /^Antigravity has no Plan mode here\. Update agy\.$/,
  deepseek: /^DeepSeek couldn't start in Plan mode: /,
  hermes: /^Hermes couldn't start in Full access mode: /,
  other: /^Fake ACP has no Plan mode\.$/,
};
for (const id of Object.keys(LOST)) commitFactory(project, `only-${id}`, factory(`Only ${id}`, id === "hermes" ? "full" : undefined, STEPS.filter((s) => s.id === id)));
// One step, and its person's OK of what came of it.
const other = STEPS.filter((s) => s.id === "other");
const gate = "\n      gates: { fine: { prompt: Is this fine?, outputs: Your OK } }";
commitFactory(project, "planned", factory("Planned", undefined, other, "prompt: Do your part." + gate));
commitFactory(project, "asking", factory("Asking", "ask", other, "prompt: WRITE_FILE Do your part." + gate));
const begin = async (more: object = {}) => {
  const child = spawnAgentbook({ env: { ...env, ...more }, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  await until(async () => (await fetch(url + "/api/health").catch(() => null))?.ok, "Server unavailable");
  return child;
};
let server = await begin();
try {
  const auth = await fetch(url + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  cookie = auth.headers.get("set-cookie").split(";")[0];
  const added = execFileSync(path.resolve(test, "../bin/agentbook-cli"), ["acp", "add", "Fake ACP", "--", process.execPath, path.join(test, "fake-acp.ts")], { env: { ...env, AGENTBOOK_PORT: String(halves(port).cli) }, encoding: "utf8" });
  assert.match(added, /acp-[0-9a-f-]{36}/);
  const ws = await request("/api/workspaces", { name: "Sample", folder: { machine: "work", path: project } });
  const endpoint = `/api/workspaces/${ws.id}/pipelines`;
  const checkout = await until(async () => {
    const c = (await request(endpoint)).checkouts[0];
    return STEPS.every((s) => c?.agents.some((a) => a.harness === s.harness)) && c;
  }, async () => `Not every agent is here: ${JSON.stringify((await request(endpoint)).checkouts)}`);
  const { machine, folder } = checkout;
  const query = `${endpoint}?machine=${machine}&folder=${folder}&view=`;
  const catalog = await request(query + "catalog");
  assert.deepEqual(catalog.pipelines.map((p) => [p.name, p.problems, p.needs]), ["Asking", "Careful", "Free", ...Object.keys(LOST).map((id) => `Only ${id}`), "Planned"].map((name) => [name, [], []]));
  const called = (name: string) => catalog.pipelines.find((p) => p.name === name);

  // Claude Code's session does as its hooks say, which the test runs in its place.
  const claudeCalls = path.join(fakes.claude, "calls.jsonl");
  const begun = () => (fs.existsSync(claudeCalls) ? fs.readFileSync(claudeCalls, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []).filter((c) => c.args.includes("--bg"));
  const claudeStep = async (nth: number) => {
    const session = randomUUID();
    fs.writeFileSync(path.join(fakes.claude, "next.txt"), session);
    const { args } = await until(() => begun()[nth], "Claude Code never started");
    const pid = 940001 + nth;
    const hook = (event: string, input: object) => execFileSync(process.execPath, [path.resolve(test, "../plugin/hooks/hook.ts"), event], {
      input: JSON.stringify({ session_id: session, cwd: project, ...input }), stdio: ["pipe", "ignore", "inherit"],
      env: { ...env, AGENTBOOK_URL: url, AGENTBOOK_PID: String(pid), CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_JOB_DIR: path.join(env.CLAUDE_CONFIG_DIR, "jobs", session.slice(0, 8)) },
    });
    const flag = (name: string) => args[args.indexOf(name) + 1];
    hook("SessionStart", { source: "startup", permission_mode: flag("--permission-mode") });
    hook("UserPromptSubmit", { prompt: args[0], permission_mode: flag("--permission-mode") });
    await request(`/api/procs/${encodeURIComponent(`${os.hostname().split(".")[0]}-${pid}`)}/pipeline-step`, stepIn(args[0]));
    return flag;
  };

  const start = async (p: Json, input = "Try every agent") => {
    const read = await request(query + "definition&path=" + encodeURIComponent(p.path));
    assert.equal(read.missing, "");
    const id = randomUUID();
    await request(endpoint, { action: "run", version: 0, machine, folder, id, revision: catalog.revision, path: p.path, agent: read.agents[read.definition.graph.stages[0].id], picks: read.agents, input });
    return id;
  };
  const run = async (id: string) => (await request(query + "run&id=" + id)).run;
  const ended = (id: string) => until(async () => {
    const r = await run(id);
    return r.status !== "running" && r;
  }, async () => `Still going: ${JSON.stringify(await run(id)).slice(-1500)}`);

  for (const [nth, p] of ["Careful", "Free"].map(called).entries()) {
    const id = await start(p);
    const claude = await claudeStep(nth);
    const r = await ended(id);
    assert.equal(r.status, "succeeded", r.error);
    assert.deepEqual(r.visits.map((v) => [v.stage, v.result]), STEPS.map((s) => [s.id, `Did ${s.id}`]));
    const { sessions } = await state();
    const mode = (s: typeof STEPS[number]) => (nth ? "full" : s.least);
    for (const [i, s] of STEPS.entries()) {
      const t = sessions.find((x) => x.id === r.visits[i].post);
      const model = s.id === "claude" ? claude("--model") : t.model;
      assert.deepEqual([s.id, t.started_from, t.mode, model, t.effort || ""], [s.id, r.thread, mode(s), s.model.split("/").at(-1), s.effort]);
    }
    assert.equal(claude("--permission-mode"), nth ? "bypassPermissions" : "plan");
    console.log(`PASS  ${STEPS.length} types of agent each do a step ${nth ? "in Full access" : "in the least access they have"}, on the model and effort in the file`);
  }

  // This one's in Plan, and has an agent that still knows how.
  const planned = await ended(await start(called("Planned")));
  assert.deepEqual([planned.status, planned.visits[0].result], ["waiting", "Did other"], planned.error);

  // The same agents, once none can be put in a mode.
  server.kill();
  await until(async () => !(await fetch(url + "/api/health").catch(() => null)), "The server never stopped");
  server = await begin({ FAKE_NO_MODES: "1" });
  await until(async () => (await request(endpoint)).checkouts[0]?.online, "The machine never came back");
  const prompts = () => [fakes.agy, fakes.dsh, fakes.hermes].map((d) => fs.readFileSync(path.join(d, "calls.jsonl"), "utf8").split("\n").filter((l) => l.includes('"session/prompt"')).length);
  const before = prompts();
  // A step that goes on in its thread has its session loaded again, in whatever mode its agent has by then: Auto, for
  // this one. The step stops there, and at the next try.
  const act = (r: Json, action: string, more: object = {}) => request(`/api/sessions/${encodeURIComponent(r.thread)}/pipeline`, { action, version: r.version, ...more });
  await act(planned, "back", { to: "other" });
  const refused = await ended(planned.id);
  await act(refused, "retry");
  for (const r of [refused, await ended(planned.id)]) assert.deepEqual([r.status, r.error, r.visits.at(-1).result], ["failed", "Couldn't reach Fake ACP: Fake ACP has no Plan mode.", undefined]);
  // Archived, it's still one that failed. Without that, it failed anew each time its machine started.
  await request(`/api/sessions/${encodeURIComponent(planned.thread)}/flag`, { archived: true });
  const { archived, failed } = await request("/api/sessions/" + encodeURIComponent(planned.thread));
  assert.deepEqual([archived, failed?.error], [true, "pipeline"]);
  await Promise.all(Object.keys(LOST).map(async (step) => {
    const r = await ended(await start(called(`Only ${step}`)));
    assert.equal(r.status, "failed", step);
    assert.match(r.error, LOST[step]);
    assert.equal(r.visits[0].post, undefined, step);
  }));
  assert.deepEqual(prompts(), before);
  // Now that agentbook knows this one has none, the run isn't started at all.
  await assert.rejects(start(called("Only other"), "Once more"), /Fake ACP has no Plan mode for Other\./);
  console.log("PASS  a step whose agent can't be put in its mode fails, and its agent is never prompted");

  // In Ask it starts: what it does through agentbook waits for its person.
  const asking = await start(called("Asking"));
  const asks = await until(async () => {
    const { visits: [{ post }] } = await run(asking);
    const { questions = [], mode } = post ? await request("/api/sessions/" + encodeURIComponent(post)) : {};
    const open = questions.find((q) => !q.answered);
    return open && { ...open, mode };
  }, async () => `Nothing asked: ${JSON.stringify(await run(asking)).slice(-1500)}`);
  const notes = path.join(project, "notes.txt");
  assert.deepEqual([asks.mode, asks.detail, fs.existsSync(notes)], ["ask", "Write notes.txt", false]);
  await request(`/api/questions/${encodeURIComponent(asks.id)}/answer`, { value: "allow" });
  const wrote = await ended(asking);
  assert.deepEqual([wrote.status, wrote.visits[0].result, fs.readFileSync(notes, "utf8")], ["waiting", "Did other", "Written\n"], wrote.error);
  console.log("PASS  an agent with no modes has its step in Ask, and writes once its person allows that");
} finally {
  server.kill();
  codex.kill();
}
