#!/usr/bin/env node
// A thread its runtime lets go of (a Codex thread quiet for an hour, or one Codex's daemon unloaded as it started
// again) has ended, but what you send picks it up: what it asked with ab_ask, or ended its turn asking, stays on Needs
// you, and your answer reaches it. Against test/fake-codex.ts. Then the store alone: what still closes as it goes, and
// that a thread that's over for good (a terminal closed) closes everything, as before.
// Run: node test/rests.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStore, sessionDetail } from "../plugin/shared/store.ts";
import { opFrom, opTo } from "../plugin/shared/protocol.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-rests-"));
const PORT = testPort(6100);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const SOCK = path.join(HOME, "codex.sock");
const LOG = path.join(HOME, "codex.jsonl");
const project = path.join(HOME, "dev", "shop");
fs.mkdirSync(project, { recursive: true });
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  CLAUDE_PLUGIN_ROOT: path.resolve(TEST, "..", "plugin"),
  AGENTBOOK_RUNTIME_MS: "300",
  AGENTBOOK_SNAPSHOT_MS: "300",
  AGENTBOOK_CODEX_SOCK: SOCK,
  AGENTBOOK_CODEX_SYNC_MS: "500",
  // An hour, in a test: a thread idle for 3 seconds is quiet.
  AGENTBOOK_CODEX_QUIET_S: "3",
  AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"),
  FAKE_CODEX_CLI_LOG: path.join(HOME, "codex-cli.jsonl"),
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const until = async <T>(fn: () => T | Promise<T>, ms = 12000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
};
let COOKIE = "";
const json = async (r: Response) => ({ status: r.status, ...((await r.json().catch(() => ({}))) as Json) });
const get = async (p: string) => json(await fetch(URL + p, { headers: { cookie: COOKIE } }));
const post = async (p: string, body: unknown = {}) => json(await fetch(URL + p, { method: "POST", headers: { "content-type": "application/json", cookie: COOKIE }, body: JSON.stringify(body) }));
const codexLog = (): Json[] => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").split("\n").slice(0, -1).filter(Boolean).map((l) => JSON.parse(l)) : []);
const ID = "th-live";
const thread = () => get(`/api/sessions/${ID}`);
const question = async (id: string) => (await thread()).questions?.find((q: Json) => q.id === id);
const needs = async () => (await stateOf(get)).sessions.find((s: Json) => s.id === ID)?.effective === "needs";
// What Codex was sent as a turn since `from` (in its log).
const turned = (from: number, re: RegExp) => until(() => codexLog().slice(from).find((e) => e.method === "turn/start" && e.params.threadId === ID && re.test(e.params.input?.[0]?.text)));

const fakeCodex = spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), SOCK, LOG, project], { stdio: "ignore", env: process.env });
await until(() => fs.existsSync(SOCK), 3000);
const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
try {
  await until(async () => (await fetch(URL + "/api/health").catch(() => null))?.ok, 8000);
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];
  await until(async () => (await thread()).rt?.name === "Codex");
  // agentbook's tools, as that Codex thread calls them.
  const tools = await until(() => codexLog().find((e) => e.method === "config/value/write" && e.params.keyPath === "mcp_servers.agentbook")?.params.value.url);
  const tool = async (name: string, args: object): Promise<string> => {
    const r = await fetch(tools, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: { threadId: ID, "x-codex-turn-metadata": { thread_id: ID, turn_id: "tu-x" } } } }) });
    return ((await r.json()) as Json).result?.content?.[0]?.text || "";
  };
  // A turn of it that asks with ab_ask as it runs, then ends.
  const asks = async (text: string, title: string) => {
    await post(`/api/sessions/${ID}/messages`, { text });
    await until(async () => (await thread()).busy);
    return (await tool("ab_ask", { question: title, options: ["Render", "Change the script"] })).match(/question ([\w-]+)/)?.[1] || "";
  };
  const over = (reason: string) => until(async () => {
    const s = await thread();
    return !s.busy && s.state === "done" && s.end_reason === reason;
  });

  // ---------- quiet for an hour ----------
  const quietQ = await asks("linger over the script", "Render the explainer?");
  check(quietQ && (await over("Quiet")), "a Codex thread that asked and ended its turn goes quiet");
  const left = await question(quietQ);
  check(left && !left.answered, `its question stays open (${left?.by || "open"})`);
  check(await needs(), "and it still needs you");
  let from = codexLog().length;
  check((await post(`/api/questions/${quietQ}/answer`, { value: "Render" })).status === 200, "the question takes an answer");
  check(await turned(from, /Render/), "which starts Codex's next turn");
  check((await question(quietQ))?.by === "human" && !(await thread()).rests, "answered by you, and the thread is going again");

  // ---------- unloaded, as when Codex starts again ----------
  await until(async () => !(await thread()).busy);
  const closedQ = await asks("linger, then unload", "Post the cover?");
  check(closedQ && (await over("Closed")), "a Codex thread its daemon unloaded has ended");
  check(!(await question(closedQ))?.answered && (await needs()), "its question stays open, and it still needs you");
  from = codexLog().length;
  await post(`/api/questions/${closedQ}/answer`, { value: "Change the script" });
  const back = await turned(from, /Change the script/);
  check(back && codexLog().slice(from).some((e) => e.method === "thread/resume" && e.params.threadId === ID), "your answer loads it again, and is its next turn");

  // ---------- a turn that ended saying it needs you ----------
  await until(async () => !(await thread()).busy);
  await post(`/api/sessions/${ID}/messages`, { text: "linger over the cover" });
  await until(async () => (await thread()).busy);
  const told = await tool("ab_verdict", { verdict: "needs_you", line: "Pick a cover" });
  check(/^Not on your reply yet: .*ab_ask.*ab_move.*open/.test(told), `one that says it needs you, with nothing to answer yet, hears how to add that (${told.slice(0, 60)})`);
  await tool("ab_verdict", { verdict: "needs_you", line: "Pick a cover", open: [{ text: "Use cover A", whose: "me" }, { text: "Use cover B", whose: "me" }] });
  check(await over("Quiet"), "one that ended its turn saying it needs you goes quiet");
  check((await needs()) && (await thread()).asking?.line === "Pick a cover", "and stays on Needs you with what it said");
  await post(`/api/sessions/${ID}/flag`, { dismissed: (await thread()).asking?.at });
  check(await until(async () => !(await needs())), "until you dismiss it");

  // Codex keeps working across an agentbook-cli restart. Resuming the
  // subscription doesn't replay turn/started, and the queue must stay held.
  await post(`/api/sessions/${ID}/messages`, { text: "slow render" });
  check(await until(async () => (await thread()).busy), "Codex starts a long turn");
  const queued = await post(`/api/sessions/${ID}/messages`, { text: "check the export", queue: true });
  check(queued.held, "a follow-up waits for the render");
  from = codexLog().length;
  await server.restart("agentbook-cli");
  const seen = (method: string) => codexLog().slice(from).filter((e) => e.method === method && e.params.threadId === ID);
  check(await until(() => seen("thread/resume").length), "agentbook reconnects to the same running thread");
  const stopped = await post(`/api/sessions/${ID}/stop`);
  check(stopped.status === 200 && seen("turn/interrupt").length === 1 && await until(async () => !(await thread()).busy), "Stop interrupts the original turn after restart");
  const after = await thread();
  check(after.queue_paused === "stopped" && after.messages.filter((m) => m.queued).length === 1 && !seen("turn/start").length && !seen("turn/steer").length, "Stop leaves the queued message paused without replaying work");
} finally {
  server.kill();
  fakeCodex.kill();
}

// ---------- the store: what closes as a thread goes ----------
const store = createStore({ file: path.join(HOME, "alone.db"), filesDir: path.join(HOME, "files"), outbox: false, legacy: false });
const made = (id: string, gone: object) => {
  store.commit({ t: "session.hello", proc: `codex:${id}`, agent: "codex", agent_name: "Codex", kind: "codex", label: id, session_id: id, channel: true });
  for (const [k, more] of Object.entries({ ask: {}, permission: { kind: "permission", request_id: "x1" }, blocks: { blocks: true }, hook: { hook: true } })) store.commit({ t: "question.ask", post: id, qid: `${id}-${k}`, title: k, ...more });
  store.commit({ t: "session.gone", post: id, reason: "Quiet", ...gone });
  return store.state.questions.filter((q) => q.post === id && !q.answered).map((q) => q.title).join();
};
check(made("rests", { rests: true }) === "ask", "let go of: only what its process held a turn for closes");
check(sessionDetail(store.state, "rests")?.effective === "needs", "and it needs you");
store.commit({ t: "question.answer", qid: "rests-ask", value: "Yes", by: "human" });
check(sessionDetail(store.state, "rests")?.effective === "done", "answered, it's done");
check(made("over", {}) === "" && sessionDetail(store.state, "over")?.effective === "done", "over for good, everything closes, and it's done");
store.commit({ t: "session.hello", proc: "codex:rests", agent: "codex", kind: "codex", label: "rests", session_id: "rests", channel: true });
store.commit({ t: "session.gone", post: "rests", reason: "Ended" });
check(!store.state.sessions.rests.rests, "one that comes back, then ends for good, doesn't rest");
const sent = opTo({ t: "session.gone", post: "rests", reason: "Quiet", rests: true, seq: 9, at: new Date().toISOString() });
check((opFrom(sent).op as Json)?.rests === true, "its server hears that it rests");

console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
if (failures) console.log(`(test data in ${HOME}, kept a day)`);
process.exit(failures ? 1 : 0);
