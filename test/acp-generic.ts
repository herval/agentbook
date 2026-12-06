#!/usr/bin/env node
// Generic ACP runtime end-to-end + unit tests against test/fake-acp.ts:
// - pure helpers: configOptions/legacy models & modes mapping, commands, agentbook tool detection, thread ID namespacing
// - adding a custom ACP agent via local loopback API (env stays secret on machine, never returned by /api/acp/agents)
// - starting a thread, streaming plan/diff/title/reply, dynamic models & modes
// - client fs/read_text_file, fs/write_text_file (auto-allowed in cwd, blocked in Plan mode, recorded as Edit step)
// - client terminal/* lifecycle gated by Allow/Deny
// - ACP session/request_permission Allow/Deny + auto-allowing agentbook's own ab_* MCP tools
// - digest persistence & session/load reload across daemon restart
// - env reconfigure & removal via /api/acp/configure
// Run: node test/acp-generic.ts

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, freePort, halves, cliKey } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import { acpBookTool, acpCommandsOf, acpModelsOf, acpModesOf, acpToolOf, threadIdFor } from "../plugin/cli/runtimes/acp/driver.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
function check(ok: unknown, label: string) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
  if (!ok) failures++;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(fn: () => T | Promise<T>, ms = 15000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
}

// 1. Unit tests for ACP parsers & ID namespacing.
const m1 = acpModelsOf({
  configOptions: [
    { id: "model", category: "model", currentValue: "m2", options: [{ group: "G", options: [{ value: "m1", name: "M1" }, { value: "m2", name: "M2" }] }] },
    { id: "thought_level", category: "thought_level", currentValue: "high", options: [{ value: "low" }, { value: "high" }] },
  ],
});
check(m1?.list.length === 2 && m1.default === "m2" && m1.effort === "high" && m1.option === "model" && m1.effortOption === "thought_level", "acpModelsOf flattens grouped configOptions and efforts");
const m2 = acpModesOf({ configOptions: [{ id: "mode", category: "mode", currentValue: "code", options: [{ value: "default", name: "Ask" }, { value: "code", name: "Auto" }, { value: "plan", name: "Plan" }, { value: "yolo", name: "Full" }] }] });
check(m2?.list.join(",") === "ask,auto,plan,full" && m2.current === "auto" && m2.map.plan === "plan" && !m2.legacy, "acpModesOf maps configOptions modes cleanly");
const m3 = acpModesOf({ modes: { currentModeId: "readonly", availableModes: [{ id: "readonly", name: "Read Only" }, { id: "default", name: "Default" }] } });
check(m3?.legacy === true && m3.list.join(",") === "ask,plan" && m3.current === "plan", "acpModesOf maps legacy ACP modes");
check(acpCommandsOf([{ name: "/review", description: "Review", input: { hint: "<file>" } }]).list[0]?.name === "review", "acpCommandsOf strips leading slash");
check(acpBookTool({ name: "mcp_agentbook_ab_post" }) === "ab_post" && !acpBookTool({ name: "other_ab_post" }), "acpBookTool identifies only agentbook MCP tools");
check(acpBookTool({ title: "Run mcp_agentbook_ab_post", kind: "other" }) === "ab_post" && !acpBookTool({ title: "Run echo agentbook mcp_agentbook_ab_post", kind: "execute" }) && !acpBookTool({ title: "agentbook: ab_post", kind: "fetch" }) && !acpBookTool({ title: "agentbook: ab_post", content: [{ type: "diff", path: "x" }] }), "by its title alone, only a call of an MCP tool's kind is agentbook's: a command, fetch or edit that names one isn't");
check(acpToolOf({ title: "agentbook: ab_post", kind: "other" }).quiet === true && acpToolOf({ title: "agentbook: ab_thread_read", kind: "other" }).quiet === false, "acpToolOf hides internal agentbook tools except thread reads");
check(threadIdFor("acp-a", "default") !== threadIdFor("acp-b", "default"), "threadIdFor namespaces overlapping session IDs across harnesses");

// 2. End-to-end test with real agentbook server + daemon + fake-acp.ts.
const here = path.dirname(fileURLToPath(import.meta.url));
const fakeScript = path.join(here, "fake-acp.ts");
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-acp-gen-")));
const project = path.join(tmp, "dev", "app");
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(path.join(tmp, "cli"), { recursive: true });
fs.writeFileSync(path.join(project, "notes.txt"), "line1\nline2\nline3\n");
fs.writeFileSync(path.join(tmp, "cli", "gate.json"), JSON.stringify({ folders: [path.join(tmp, "dev")], starts_per_hour: 1000 }));

const port = await freePort(4680);
const cliPort = await freePort(4690);
const url = `http://127.0.0.1:${port}`;
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: tmp,
  AGENTBOOK_PORT: String(cliPort),
  AGENTBOOK_WEB_PORT: String(port),
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_DSH: "0",
  AGENTBOOK_AGY: "0",
  AGENTBOOK_GROK: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: "/usr/bin/false",
  AGENTBOOK_CLOUD_SYNC_MS: "600000",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PROC", "CLAUDE_JOB_DIR"]) delete env[k];

// `localFetch` reads AGENTBOOK_HOME for cli/local.key.
const prevHome = process.env.AGENTBOOK_HOME;
process.env.AGENTBOOK_HOME = tmp;

let cookie = "";
const req = (p: string, opts: RequestInit = {}) => fetch(url + p, { ...opts, headers: { ...opts.headers, ...(cookie ? { cookie } : {}) } });
const get = async (p: string): Promise<Json> => (await req(p)).json();
const post = async (p: string, body: unknown = {}) => {
  const r = await req(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, ...((await r.json()) as Json) };
};
const all = () => stateOf(get);
const detail = (id: string) => get(`/api/sessions/${id}`);
const steps = async (id: string) => (await get(`/api/sessions/${id}/steps`)).steps || [];
const said = (id: string, match: string) => until(async () => (await detail(id)).messages?.find((m) => m.from === "agent" && String(m.text || "").includes(match)));
const idle = (id: string) => until(async () => (await all()).sessions.find((s) => s.id === id)?.effective !== "working");
const openAsk = (id: string) => until(async () => (await all()).questions.find((q) => q.post === id && !q.answered));

let server: ReturnType<typeof spawnAgentbook> | null = null;
let serverLog = "";
function startServer() {
  const s = spawnAgentbook({ env: { ...env, AGENTBOOK_PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [s.stdout, s.stderr]) stream.on("data", (d) => (serverLog += d));
  return s;
}
async function stopServer() {
  if (!server) return;
  const s = server;
  server = null;
  await new Promise<void>((resolve) => {
    const t = setTimeout(() => { s.kill("SIGKILL"); resolve(); }, 3000);
    s.once("exit", () => { clearTimeout(t); resolve(); });
    s.kill("SIGTERM");
  });
}

try {
  server = startServer();
  await until(() => fetch(url + "/api/health").then((r) => r.ok).catch(() => false));
  const setup = await req("/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  cookie = (setup.headers.get("set-cookie") || "").split(";")[0];

  // Add custom ACP agent via the real `agentbook-cli acp add` command (proves CLI + loopback signing + probe).
  const cliBin = path.resolve(here, "..", "bin", "agentbook-cli");
  const cliEnv = { ...env, AGENTBOOK_PORT: String(halves(port).cli) };
  const addOut = execFileSync(cliBin, ["acp", "add", "Fake ACP", "--env", "FAKE_SECRET=s3cr3t-val", "--", process.execPath, fakeScript], { env: cliEnv, encoding: "utf8" });
  check(addOut.includes("acp-fake-acp") && addOut.includes("verified") && addOut.includes("v1.2.3"), "agentbook-cli acp add registers and verifies custom ACP agent via initialize probe");
  const listOut = execFileSync(cliBin, ["acp", "list"], { env: cliEnv, encoding: "utf8" });
  check(listOut.includes("acp-fake-acp") && listOut.includes("FAKE_SECRET") && !listOut.includes("s3cr3t-val"), "agentbook-cli acp list shows agent and env key names without leaking secret values");
  const testOut = execFileSync(cliBin, ["acp", "test", "acp-fake-acp"], { env: cliEnv, encoding: "utf8" });
  check(testOut.includes("answered ACP initialize") && testOut.includes("1.2.3"), "agentbook-cli acp test probes configured ACP harness");

  // Verify secrets never leak through /api/acp/agents.
  const listed = await get("/api/acp/agents");
  const serialized = JSON.stringify(listed);
  check(Array.isArray(listed.agents) && listed.agents[0]?.envKeys?.includes("FAKE_SECRET") && !serialized.includes("s3cr3t-val"), "API returns env key names only and never leaks secret values");

  // Wait for agent to appear in synced state.
  const agentRow = await until(async () => (await all()).agents.find((a) => a.id === "acp-fake-acp"));
  check(agentRow?.kind === "acp" && agentRow?.version === "1.2.3", "generic ACP agent syncs with kind 'acp' and probed version");

  // Start a thread and verify streaming updates (plan, diff, title, reply).
  const started = await post("/api/launch", { agent: "acp-fake-acp", root: project, prompt: "hello world" });
  check(started.status === 200 && started.lid, "thread launch accepted for generic ACP agent");
  const thread = await until(async () => (await all()).sessions.find((s) => s.agent === "acp-fake-acp"));
  check(!!thread?.id && String(thread.proc).startsWith("acp:"), "thread created with acp: proc prefix");
  const tid = thread.id;
  check(!!(await said(tid, "Hello from fake ACP (1.2.3)")), "agent reply arrives on thread");
  await idle(tid);
  const st1 = await steps(tid);
  check(st1.some((x) => x.kind === "tool" && x.tool === "Edit"), "ACP diff tool_call recorded as Edit step");

  // Verify dynamic models and modes propagated onto AgentRow.
  const agentAfter = await until(async () => {
    const a = (await all()).agents.find((x) => x.id === "acp-fake-acp");
    return a?.models?.list?.length && a?.modes?.length ? a : null;
  });
  check(agentAfter?.models?.list?.length === 2 && agentAfter?.modes?.join(",") === "ask,auto,plan,full", "dynamic models and mapped modes propagate to AgentRow");

  // Verify env var reached the harness.
  await post(`/api/sessions/${tid}/messages`, { text: "CHECK_ENV" });
  check(!!(await said(tid, "ENV=s3cr3t-val")), "configured secret env var is injected into ACP harness child");
  await idle(tid);

  // Verify client fs/read_text_file (line=2, limit=1 -> "line2").
  await post(`/api/sessions/${tid}/messages`, { text: "READ_FILE" });
  check(!!(await said(tid, "READ:line2")), "client fs/read_text_file serves line/limit slices");
  await idle(tid);

  // Verify client fs/write_text_file in Auto mode (inside cwd -> allowed without asking, updates disk & records Edit step).
  await post(`/api/sessions/${tid}/messages`, { text: "WRITE_FILE" });
  check(!!(await said(tid, "WRITE:OK")), "client fs/write_text_file succeeds inside cwd in Auto mode");
  await idle(tid);
  check(fs.readFileSync(path.join(project, "notes.txt"), "utf8").includes("updated"), "fs/write_text_file wrote updated content to disk");

  // A write or a command that names no session of a thread has nobody to ask: neither goes.
  await post(`/api/sessions/${tid}/messages`, { text: "NO_SESSION" });
  check(!!(await said(tid, "NOSESSION:WRITE:REFUSED,TERM:REFUSED:CLEAN")), "fs/write_text_file and terminal/create with no session are refused, unasked");
  await idle(tid);

  // A command whose title names agentbook's tool is still a command: it's asked about, not allowed unasked.
  await post(`/api/sessions/${tid}/messages`, { text: "AB_SPOOF" });
  const spoofAsk = await openAsk(tid);
  check(spoofAsk?.kind === "permission" && spoofAsk?.tool_name === "Terminal", "a command titled with an ab_* tool's name is asked about");
  if (spoofAsk) await post(`/api/questions/${spoofAsk.id}/answer`, { value: "deny" });
  check(!!(await said(tid, "SPOOF:reject_once")), "and Deny refuses it");
  await idle(tid);

  // Verify client terminal/* gated by Allow/Deny.
  await post(`/api/sessions/${tid}/messages`, { text: "RUN_TERM" });
  const termAsk = await openAsk(tid);
  check(termAsk?.kind === "permission" && termAsk?.tool_name === "Terminal", "terminal/create prompts Allow/Deny in Auto mode");
  await post(`/api/questions/${termAsk.id}/answer`, { value: "allow" });
  check(!!(await said(tid, "TERM:HELLO_TERM")), "terminal/create + wait_for_exit + output + release execute after Allow");
  await idle(tid);

  // Verify Plan mode blocks both fs/write_text_file and terminal/create.
  const switched = await post(`/api/sessions/${tid}/mode`, { mode: "plan" });
  check(switched.status === 200, "switching generic ACP thread to Plan mode succeeds");
  await post(`/api/sessions/${tid}/messages`, { text: "WRITE_FILE" });
  check(!!(await said(tid, "WRITE:ERR:")), "Plan mode rejects fs/write_text_file");
  await idle(tid);
  await post(`/api/sessions/${tid}/messages`, { text: "RUN_TERM" });
  check(!!(await said(tid, "TERM:ERR:")), "Plan mode rejects terminal/create");
  await idle(tid);

  // Verify ACP session/request_permission (Deny) and auto-allowing agentbook's ab_* MCP tools.
  await post(`/api/sessions/${tid}/messages`, { text: "ASK_PERM" });
  const permAsk = await openAsk(tid);
  check(permAsk?.kind === "permission", "session/request_permission surfaces Allow/Deny ask");
  await post(`/api/questions/${permAsk.id}/answer`, { value: "deny" });
  check(!!(await said(tid, "PERM:DENIED")), "Deny returns reject_once outcome to ACP server");
  await idle(tid);

  await post(`/api/sessions/${tid}/messages`, { text: "AB_TOOL" });
  check(!!(await said(tid, "AB:allow_once")), "agentbook's own ab_* MCP tools are auto-allowed without prompting");
  await idle(tid);

  // Verify digest persistence + session/load reload across full daemon restart.
  await server!.restart("agentbook-cli");
  await until(() => fetch(`http://127.0.0.1:${halves(port).cli}/api/status`, { headers: cliKey(tmp) }).then((r) => r.ok).catch(() => false));
  const stepsAfterRestart = await steps(tid);
  check(stepsAfterRestart.length >= st1.length, "persisted ACP digest reloads steps immediately after daemon restart");
  await post(`/api/sessions/${tid}/messages`, { text: "CHECK_ENV" });
  check(!!(await said(tid, "ENV=s3cr3t-val")), "follow-up after restart reloads session via session/load");
  await idle(tid);

  // Verify env reconfigure via /api/acp/configure updates child env and removal hides agent with existing threads.
  const reconf = await post("/api/acp/configure", { agent: "acp-fake-acp", env: { FAKE_SECRET: "rotated-val" } });
  check(reconf.status === 200, "/api/acp/configure updates env vars and restarts ACP server");
  await post(`/api/sessions/${tid}/messages`, { text: "CHECK_ENV" });
  check(!!(await said(tid, "ENV=rotated-val")), "restarted ACP server picks up rotated env var");
  await idle(tid);

  const removed = await post("/api/acp/configure", { agent: "acp-fake-acp", remove: true });
  check(removed.status === 200 && removed.removed === "acp-fake-acp" && removed.hidden === true, "removing an ACP agent with existing threads removes config and hides agent");
  check((await get("/api/acp/agents")).agents.length === 0, "removed ACP agent no longer appears in acp.json");
} catch (e) {
  failures++;
  console.error("UNCAUGHT:", e);
  if (serverLog) console.error("--- server log ---\n" + serverLog.slice(-3000));
} finally {
  await stopServer();
  if (prevHome === undefined) delete process.env.AGENTBOOK_HOME;
  else process.env.AGENTBOOK_HOME = prevHome;
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failures && serverLog) console.error("--- server log ---\n" + serverLog.slice(-3000));
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
