#!/usr/bin/env node
// A message for a thread whose agent has subagents running reaches that agent with them: each by its title and how
// to pass a message on to it (Claude Code's SendMessage, by the subagent's id), so it hands the message on rather
// than answering that a subagent is busy with it. A background session idle while they run isn't restarted to take
// it, which would end them: a message from another session wakes it in place, in its own permission mode.
// Run: node test/sub-route.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deliverer } from "../plugin/cli/runtimes/delivery.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import type { OutboxEntry, OutboxEvent } from "../plugin/shared/types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sub-route-"));
const PORT = testPort(4560);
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
  AGENTBOOK_SNAPSHOT_MS: "300",
  AGENTBOOK_NUDGE_AGAIN_MS: "2500",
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

/* ---------- a runtime that delivers through the threads core (Codex's, OpenClaw's): the note rides with a message ---------- */
{
  const sent: string[] = [];
  const entry = (oid: string, event: OutboxEvent): OutboxEntry => ({ oid, post: "t", event, at: new Date().toISOString(), delivered: false });
  let left = [entry("o1", { type: "message", text: "use the staging bucket", files: [] }), entry("o2", { type: "file", file_id: "f1", name: "a.txt", size: 1, path: "/tmp/a.txt" })];
  const deliver = deliverer({
    pending: () => left,
    ack: (oids) => (left = left.filter((x) => !oids.includes(x.oid))),
    attached: () => "",
    describe: (e) => `[${e.type}]`,
    // agentbook-cli's subagentsNote, which says something only with a message of yours (or a subagent's answer).
    subs: (_id, events) => (events.some((e) => e.event.type === "message") ? 'Your subagent still running: "Upload" (followup_task with target: "/root/upload").' : null),
    undelivered: () => {},
    log: () => {},
    name: "Codex",
    answer: () => false,
    send: async (_id, text) => void sent.push(text),
  });
  await deliver("t");
  check(sent.length === 1 && sent[0].startsWith("use the staging bucket") && sent[0].endsWith('(followup_task with target: "/root/upload").'), "a message goes with its agent's subagents still running, after it");
  left = [entry("o3", { type: "file", file_id: "f2", name: "b.txt", size: 1, path: "/tmp/b.txt" })];
  await deliver("t");
  check(sent.length === 2 && !sent[1].includes("still running"), "what it hears of them goes by what it takes: nothing, with a file alone");
}

/* ---------- Claude Code: one background session, idle, with a subagent of its own still running ---------- */

let COOKIE = "";
const call = (p: string, opts: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {}) => fetch(URL + p, { ...opts, headers: { ...(opts.headers || {}), cookie: COOKIE } });
const get = async (p: string): Promise<Json> => (await call(p)).json();
const post = async (p: string, body?: unknown): Promise<Json> => {
  const r = await call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, ...data };
};
const session = async (id) => (await stateOf(get)).sessions.find((s) => s.id === id);
const calls = () => (fs.existsSync(path.join(FAKE, "calls.jsonl")) ? fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const resumed = (id, mark) => calls().slice(mark).find((c) => c.args.includes("--resume") && c.args.includes(id));
const nudges = (mark) => calls().slice(mark).filter((c) => c.args.includes("-p") && c.args[c.args.indexOf("--allowedTools") + 1] === "SendMessage");
const hook = (event, input) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ cwd: project, ...input }), env: { ...env, AGENTBOOK_PID: "7400", CLAUDE_JOB_DIR: path.join(HOME, "claude", "jobs", ID) }, encoding: "utf8", timeout: 15000 });

const ID = "bg-subs";
const NAME = "fix the flaky tests";
const AGENT = "a5e1f00d";
const agents = (pid = 5400) => fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ id: ID, sessionId: ID, kind: "background", state: "working", status: "busy", cwd: project, pid, name: NAME }]));
agents();
const job = path.join(HOME, "claude", "jobs", ID, "state.json");
fs.mkdirSync(path.dirname(job), { recursive: true });
const saved = (n: number) => fs.writeFileSync(job, JSON.stringify({ state: "working", tempo: "active", respawnFlags: [], sessionId: ID, inFlight: { tasks: n, queued: 0, kinds: n ? ["local_agent"] : [] }, fan: n ? [{ id: AGENT, kind: "agent", label: "Fix the date parser test", startedAt: Date.now() }] : [] }));
saved(1);

// Its transcript: a turn that started a subagent in the background and ended, the subagent working on.
const T = path.join(HOME, `${ID}.jsonl`);
const now = () => new Date().toISOString();
const write = (...entries: object[]) => fs.appendFileSync(T, entries.map((e) => JSON.stringify({ timestamp: now(), ...e }) + "\n").join(""));
fs.writeFileSync(T, "");
const subs = path.join(HOME, ID, "subagents");
fs.mkdirSync(subs, { recursive: true });

const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
try {
  await until(async () => (await fetch(URL + "/api/health").catch(() => null))?.ok, 20000);
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  hook("SessionStart", { session_id: ID, source: "startup", transcript_path: T });
  hook("UserPromptSubmit", { session_id: ID, prompt: "Fix the flaky tests", transcript_path: T });
  write(
    { type: "user", permissionMode: "auto", message: { content: "Fix the flaky tests" } },
    { type: "assistant", message: { model: "claude-opus-5-5", content: [{ type: "tool_use", id: "ag1", name: "Agent", input: { description: "Fix the date parser test", prompt: "Make test/date.ts pass", run_in_background: true } }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "ag1", content: `Async agent launched successfully. agentId: ${AGENT}` }] }, toolUseResult: { isAsync: true, status: "async_launched", agentId: AGENT } },
    { type: "assistant", message: { model: "claude-opus-5-5", content: [{ type: "text", text: "A subagent is on the date parser test." }] } },
  );
  fs.writeFileSync(path.join(subs, `agent-${AGENT}.meta.json`), JSON.stringify({ toolUseId: "ag1", description: "Fix the date parser test" }));
  fs.writeFileSync(path.join(subs, `agent-${AGENT}.jsonl`), JSON.stringify({ timestamp: now(), isSidechain: true, type: "assistant", message: { content: [{ type: "tool_use", id: "s1", name: "Bash", input: { command: "npm test", description: "Run the tests" } }] } }) + "\n");
  hook("Stop", { session_id: ID, stop_hook_active: false, last_assistant_message: "A subagent is on the date parser test." });

  const idle = await until(async () => {
    const s = await session(ID);
    return s && !s.busy && s.mode === "auto" && (await get(`/api/sessions/${ID}`)).workers?.some((w) => w.state === "running") && s;
  }, 8000);
  check(idle, "its turn ended with its subagent still running, in auto mode");

  // ---------- sent now, it's woken in place, not restarted ----------
  let mark = calls().length;
  const sent = await post(`/api/sessions/${ID}/messages`, { text: "Use the UTC fixture for that test" });
  check(sent.status === 200 && !sent.held, "Send now while its subagent runs goes at once");
  const nudge = await until(() => nudges(mark)[0], 8000);
  check(nudge && nudge.args.join(" ").includes(`to: ${JSON.stringify(NAME)}`), "a message from another session wakes it, by its name");
  check(nudge && nudge.args[nudge.args.indexOf("--permission-mode") + 1] === "auto", "sent in its own permission mode, which it'd otherwise hold for a person who isn't there");
  await sleep(2000);
  check(!resumed(ID, mark), "it isn't restarted, which would end its subagent");
  check(nudges(mark).length === 1, "nudged once for what waits, not every round");

  // ---------- its nudged turn takes the message, with its subagent and how to reach it ----------
  const turn = hook("UserPromptSubmit", { session_id: ID, prompt: '<cross-session-message from="uds:/tmp/x.sock">The person who follows this thread on agentbook sent it messages that haven\'t reached you</cross-session-message>', transcript_path: T });
  check(turn.stdout.includes("Use the UTC fixture for that test"), "its next turn takes what you sent");
  check(turn.stdout.includes(`"Fix the date parser test" (SendMessage with to: "${AGENT}")`) && /pass it on to that subagent now/.test(turn.stdout), "with its subagent still running and how to pass a message on to it");
  hook("Stop", { session_id: ID, stop_hook_active: false, last_assistant_message: "Passed it on to the subagent." });

  // ---------- the subagent box: written to it, through its parent ----------
  await sleep(500);
  mark = calls().length;
  await post(`/api/sessions/${ID}/messages`, { text: 'For your subagent "Fix the date parser test", which is still running: pass this on to it.\n\nskip the leap-year case' });
  check(await until(() => nudges(mark)[0], 8000), "a message from its box goes the same way");
  const again = await until(() => nudges(mark).length > 1, 6000);
  check(again && !resumed(ID, mark), "a nudge its session didn't act on is sent again after a while, still without a restart");
  const box = hook("UserPromptSubmit", { session_id: ID, prompt: "agentbook", transcript_path: T });
  check(box.stdout.includes("skip the leap-year case") && box.stdout.includes(`SendMessage with to: "${AGENT}"`), "and reaches the parent with the subagent's address");
  hook("Stop", { session_id: ID, stop_hook_active: false, last_assistant_message: "Passed it on." });

  // ---------- the subagent, to the person: what it posts or asks shows as its subthread's ----------
  const sub = path.join(subs, `agent-${AGENT}.jsonl`);
  const subCall = (id: string, name: string, input: object) => fs.appendFileSync(sub, JSON.stringify({ timestamp: now(), isSidechain: true, type: "assistant", message: { content: [{ type: "tool_use", id, name: `mcp__plugin_agentbook_agentbook__${name}`, input }] } }) + "\n");
  const proc = (await session(ID))?.proc;
  let rid = 0;
  const mcp = async (name: string, args: object, id: string) => {
    const r = await fetch(`${URL}/api/mcp?proc=${encodeURIComponent(proc)}&cwd=${encodeURIComponent(project)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++rid, method: "tools/call", params: { name, arguments: args, _meta: { "claudecode/toolUseId": id } } }) });
    return ((await r.json()) as Json).result?.content?.[0]?.text || "";
  };
  subCall("toolu_sub1", "ab_update", { text: "Found the date parser drops the offset" });
  const said = await mcp("ab_update", { text: "Found the date parser drops the offset" }, "toolu_sub1");
  const up = (await session(ID))?.updates?.find((u) => u.text === "Found the date parser drops the offset");
  check(up?.sub?.id === "ag1" && up.sub.title === "Fix the date parser test" && /subthread/.test(said), "a result a subagent posts shows as its subthread's, and it hears so");
  write({ type: "assistant", message: { model: "claude-opus-5-5", content: [{ type: "tool_use", id: "toolu_main1", name: "mcp__plugin_agentbook_agentbook__ab_update", input: { text: "Checked the other parsers" } }] } });
  await mcp("ab_update", { text: "Checked the other parsers" }, "toolu_main1");
  check((await session(ID))?.updates?.find((u) => u.text === "Checked the other parsers") && !(await session(ID))?.updates?.find((u) => u.text === "Checked the other parsers")?.sub, "its session's own result, made while the subagent runs, stays the session's");
  const before = (await session(ID))?.title;
  subCall("toolu_sub3", "ab_post", { title: "Date parser" });
  const posted = await mcp("ab_post", { title: "Date parser" }, "toolu_sub3");
  check((await session(ID))?.title === before && /^Not done: the thread's headline belongs to the agent that started you/.test(posted) && /ab_update/.test(posted), "a subagent can't change the thread's headline, and hears what to use instead");
  subCall("toolu_sub2", "ab_ask", { question: "Keep the old offset format?", options: ["Keep it", "Drop it"] });
  const asked = await mcp("ab_ask", { question: "Keep the old offset format?", options: ["Keep it", "Drop it"] }, "toolu_sub2");
  const q = (await stateOf(get)).questions.find((x) => x.title === "Keep the old offset format?");
  check(q?.sub?.id === "ag1" && /as from your subthread/.test(asked) && /passes it on to you/.test(asked), "a subagent's question shows as its subthread's, and it hears its answer comes through its session");
  mark = calls().length;
  await post(`/api/questions/${q?.id}/answer`, { value: "Drop it" });
  await until(() => nudges(mark)[0], 8000);
  const answered = hook("UserPromptSubmit", { session_id: ID, prompt: "agentbook", transcript_path: T });
  check(answered.stdout.includes("Drop it") && answered.stdout.includes(`Your subagent "Fix the date parser test" asked "Keep the old offset format?", so that answer is its: pass it on to it now (SendMessage with to: "${AGENT}")`), "its answer reaches the session, which hears it's the subagent's to pass on");
  hook("Stop", { session_id: ID, stop_hook_active: false, last_assistant_message: "Passed the answer on." });
  const started = spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), "SubagentStart"], { input: JSON.stringify({ session_id: ID, agent_id: "a77", agent_type: "general-purpose", cwd: project }), env: { ...env, AGENTBOOK_PID: "7400" }, encoding: "utf8", timeout: 15000 });
  const ctx = JSON.parse(started.stdout || "{}").hookSpecificOutput?.additionalContext || "";
  check(/SendMessage with to: "main"/.test(ctx) && /ab_update/.test(ctx) && /ab_ask/.test(ctx), "a subagent hears as it starts how to tell its session, and the person");

  // ---------- once the subagent is done, a message goes as before, without the note ----------
  saved(0);
  write({ type: "user", message: { content: `<task-notification>\n<task-id>${AGENT}</task-id>\n<tool-use-id>ag1</tool-use-id>\n<status>completed</status>\n<summary>Agent "Fix the date parser test" completed</summary>\n</task-notification>` } });
  await until(async () => !(await get(`/api/sessions/${ID}`)).workers?.some((w) => w.state === "running"), 6000);
  agents(5401);
  fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ id: ID, sessionId: ID, kind: "background", state: "working", status: "idle", cwd: project, pid: 5401, name: NAME }]));
  mark = calls().length;
  await post(`/api/sessions/${ID}/messages`, { text: "now run the whole suite" });
  const woke = await until(() => resumed(ID, mark), 8000);
  check(woke?.args[0] === "now run the whole suite", "with no subagent running, an idle session is woken as before, the message its prompt");
  check(!nudges(mark).length, "and isn't nudged");
} finally {
  server.kill();
}
console.log(failures ? `\n${failures} check(s) failed\n(test data in ${HOME}, kept a day)` : "\nAll checks passed");
if (!failures) fs.rmSync(HOME, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
