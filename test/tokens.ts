#!/usr/bin/env node
// The tokens a thread used, from its agent to Settings › Stats: what Claude Code's transcripts and Codex's running total
// say (plugin/shared/tokens.ts), what they cost at list price (prices.ts), kept by agentbook-cli across a restart and
// sent to its server (plugin/cli/work.ts), and a real agentbook with test/fake-codex.ts, started again partway.
// Run: node test/tokens.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { claudeSpent, createCodexLogs } from "../plugin/cli/log-tokens.ts";
import { createTranscripts } from "../plugin/cli/transcript.ts";
import { createWork } from "../plugin/cli/work.ts";
import { BIGGER, FAST, PRICES, plainModel, priceOf } from "../plugin/shared/prices.ts";
import { createStore } from "../plugin/shared/store.ts";
import { addTokens, chargedAs, claudeTokens, codexTokens, hourOf, mergeSpent, sum, usedSince } from "../plugin/shared/tokens.ts";
import type { Spent, SpentKept, Tokens } from "../plugin/shared/tokens.ts";
import { opFrom } from "../plugin/shared/protocol.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-tokens-")));
const pass = (what: string) => console.log(`PASS  ${what}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 10000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(50);
  }
};
const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-9, `${a} is ${b}`);

// ---------- what they say ----------
assert.deepEqual(claudeTokens({ input_tokens: 2, output_tokens: 30, cache_read_input_tokens: 400, cache_creation_input_tokens: 50, cache_creation: { ephemeral_1h_input_tokens: 45 } }), [2, 30, 400, 5, 45]);
assert.deepEqual(claudeTokens({ input_tokens: 2, output_tokens: 30 }), [2, 30, 0, 0, 0]);
assert.deepEqual(claudeTokens({ input_tokens: 0, output_tokens: 0, cache_creation: { ephemeral_1h_input_tokens: 9 }, iterations: [{ input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 9, cache_creation: { ephemeral_1h_input_tokens: 9 } }, { input_tokens: 1, output_tokens: 2 }] }), [2, 4, 3, 0, 9]);
assert.deepEqual(codexTokens({ inputTokens: 100, cachedInputTokens: 60, cacheWriteInputTokens: 10, outputTokens: 7 }), [30, 7, 60, 10, 0]);
pass("Claude's and Codex's own words for them, each token once");

const T = (n: number): Tokens => [n, 0, 0, 0, 0];
assert.deepEqual(usedSince(T(100), T(130), T(30), true), T(30));
assert.equal(usedSince(T(130), T(130), T(30), false), null, "said again as the thread loads");
assert.deepEqual(usedSince(undefined, T(30), T(30), false), T(30), "a new thread's first");
assert.deepEqual(usedSince(undefined, T(900), T(30), true), T(30), "one heard of partway: only its running request");
assert.equal(usedSince(undefined, T(900), T(30), false), null, "one loaded, not working");
assert.deepEqual(usedSince(T(900), T(40), T(40), true), T(40), "a total that began again");
pass("a running total counts once, however often it's said");

const a: Spent = {};
addTokens(a, "2026-12-25T19", "claude-opus-5-6", [1, 2, 3, 4, 5]);
addTokens(a, "2026-12-25T19", "claude-opus-5-6", [1, 0, 0, 0, 0]);
assert.deepEqual(mergeSpent(a, { "2026-12-25T19": { "claude-opus-5-6": [1, 1, 9, 0, 0], "gpt-6-astra": T(7) }, "2026-12-25T20": { "gpt-6-astra": T(8) } }), { "2026-12-25T19": { "claude-opus-5-6": [2, 2, 9, 4, 5], "gpt-6-astra": T(7) }, "2026-12-25T20": { "gpt-6-astra": T(8) } });
assert.deepEqual(a, { "2026-12-25T19": { "claude-opus-5-6": [2, 2, 3, 4, 5] } }, "and neither count changes");
pass("two counts of the same hours are one, the greater of each");

// ---------- what they cost ----------
// Anthropic's own examples (its pricing page): 50,000 in and 15,000 out, then 40,000 of those read from the cache.
near(priceOf("claude-opus-5-6", [50_000, 15_000, 0, 0, 0]), 0.5);
near(priceOf("claude-opus-5-6", [10_000, 15_000, 40_000, 0, 0]), 0.348);
near(priceOf("claude-opus-5-6", [0, 0, 0, 1e6, 1e6]), 5 + 8);
near(priceOf("claude-opus-5-6+fast", [1e6, 1e6, 0, 0, 0]), 8 + 40);
near(priceOf("claude-haiku-5-5+long", [1e6, 1e6, 1e6, 0, 0]), 0.5 + 2.5 + 0.05);
near(priceOf("gpt-6.3-astra", [1e6, 1e6, 1e6, 1e6, 0]), 8 + 40 + 0.4 + 10);
near(priceOf("gpt-6.3-astra+long", [1e6, 1e6, 1e6, 0, 0]), 16 + 60 + 0.8);
near(priceOf("gpt-6.3-astra+fast+long", [1e6, 1e6, 1e6, 0, 0]), 32 + 120 + 1.6);
assert.equal(priceOf("gpt-7", T(5)), null);
assert.equal(chargedAs("claude-haiku-5-5", 100_000), "claude-haiku-5-5");
assert.equal(chargedAs("claude-haiku-5-5", 100_001), "claude-haiku-5-5+long");
assert.equal(chargedAs("claude-opus-5-6[1m]", 900_000, true), "claude-opus-5-6+fast");
assert.equal(chargedAs("claude-haiku-4-5-20251001", 9), "claude-haiku-4-5");
assert.equal(chargedAs("gpt-6-astra", 272_001, true), "gpt-6-astra+fast+long");
assert.equal(plainModel("gpt-6-astra+fast+long"), "gpt-6-astra");
assert.ok([...Object.keys(BIGGER), ...Object.keys(FAST)].every((m) => PRICES[m]), "a model with another price has one");
pass("prices as published, with fast mode's and a long prompt's, and none for a model that isn't listed");

// ---------- a transcript ----------
const NOW = Date.now();
const at = (minutes: number) => new Date(NOW - minutes * 60e3).toISOString();
const says = (id: string, when: string, usage: object, more: object = {}, model = "claude-opus-5-6") => `${JSON.stringify({ type: "assistant", timestamp: when, message: { id, model, content: [{ type: "text", text: "On it." }], usage }, ...more })}\n`;
const file = path.join(HOME, "s1.jsonl");
const subs = path.join(HOME, "s1", "subagents");
fs.mkdirSync(subs, { recursive: true });
fs.writeFileSync(
  file,
  says("m1", at(1), { input_tokens: 10, output_tokens: 1 }) +
    says("m1", at(1), { input_tokens: 10, output_tokens: 5 }) +
    says("m2", at(1), { input_tokens: 20, output_tokens: 5, speed: "fast" }) +
    says("m3", at(1), { input_tokens: 9, output_tokens: 9 }, { isSidechain: true }) +
    says("m4", at(1), { input_tokens: 9, output_tokens: 9 }, {}, "<synthetic>") +
    says("m0", at(1), { input_tokens: 9, output_tokens: 9 }, { sessionId: "s1", requestSessionId: "s0" }) +
    `${JSON.stringify({ type: "assistant", timestamp: at(1), message: { id: "m5", model: "claude-opus-5-6", content: [{ type: "tool_use", id: "tu1", name: "Agent", input: { description: "Look" } }], usage: { input_tokens: 1, output_tokens: 1 } } })}\n`,
);
fs.writeFileSync(path.join(subs, "agent-x.jsonl"), says("x1", at(1), { input_tokens: 300, output_tokens: 3 }, { isSidechain: true }, "claude-haiku-5-5") + says("x1", at(1), { input_tokens: 300, output_tokens: 4 }, { isSidechain: true }, "claude-haiku-5-5"));
fs.writeFileSync(path.join(subs, "agent-x.meta.json"), JSON.stringify({ toolUseId: "tu1" }));
const all = (s: Spent) => Object.values(s).reduce<Record<string, number[]>>((by, models) => (Object.entries(models).forEach(([m, n]) => (by[m] = (by[m] || [0, 0, 0, 0, 0]).map((x, i) => x + n[i]))), by), {});
const session = { id: "s1", session_id: "s1", transcript: file, cwd: HOME };
const transcripts = createTranscripts();
assert.deepEqual(all(transcripts.digest(session).spent), { "claude-opus-5-6": [11, 6, 0, 0, 0], "claude-opus-5-6+fast": [20, 5, 0, 0, 0], "claude-haiku-5-5": [300, 4, 0, 0, 0] });
fs.appendFileSync(file, says("m5", at(0), { input_tokens: 1, output_tokens: 8 }));
transcripts.poll([session]);
assert.deepEqual(all(transcripts.digest(session).spent)["claude-opus-5-6"], [11, 13, 0, 0, 0]);
pass("a transcript: a message written in blocks once, its last count, with the subagents' own files, and none copied from the session it was forked from");

// ---------- kept and sent ----------
const store = createStore({ file: path.join(HOME, "store", "agentbook.db"), filesDir: path.join(HOME, "store", "files"), legacy: false, acks: true });
store.commit({ t: "session.hello", proc: "p1", session_id: "s1", agent: "claude", label: "wren", kind: "claude-code" });
const sent: Spent[] = [];
store.onChange((op) => op.t === "post.spent" && void sent.push(structuredClone(op.hours)));
const hour = hourOf(NOW);
let spent: SpentKept | undefined = { hours: { "2026-01-01T10": { "claude-opus-5-6": T(999) }, [hour]: { "claude-opus-5-6": T(50) } } };
const make = () => createWork({ store, stepsOf: async () => ({ steps: [], plan: null, turn: 1, spent }), imagesOf: async () => [], changesOf: async () => ({ scopes: {}, meta: null }), blobPut: async () => "" });
let work = make();
const look = async (o: object = { changes: true, now: true }) => (work.touch("s1", o), await sleep(80));
await look();
assert.deepEqual(sent, [{ [hour]: { "claude-opus-5-6": T(50) } }]);
pass("from the hour counting began, with none of what came before");
await look();
spent = { hours: { [hour]: { "claude-opus-5-6": T(60) } } };
await look({ now: true });
assert.equal(sent.length, 1);
await look();
assert.deepEqual(sent[1], { [hour]: { "claude-opus-5-6": T(60) } });
// While a turn runs: kept here every minute, sent every ten.
const clock = Date.now;
Date.now = () => clock() + 2 * 60e3;
spent = { hours: { [hour]: { "claude-opus-5-6": T(61) } } };
await look({ now: true });
assert.deepEqual([sent.length, work.spent("s1")?.hours], [2, spent.hours]);
Date.now = () => clock() + 11 * 60e3;
await look({ now: true });
assert.deepEqual([sent.length, sent.pop()], [3, spent.hours]);
Date.now = clock;
pass("again only when there's more, at the end of a turn or ten minutes later, and kept here every minute");
// Started again: the transcript is read from partway, so it says less of the hour, and the thread goes on.
work = make();
spent = { hours: { [hour]: { "claude-opus-5-6": T(20), "claude-haiku-5-5": T(3) } } };
await look();
assert.deepEqual(sent[2], { [hour]: { "claude-opus-5-6": T(61), "claude-haiku-5-5": T(3) } });
assert.deepEqual(work.spent("s1")?.hours, sent[2]);
work.reset();
spent = undefined;
await look();
assert.deepEqual(sent[3], sent[2]);
pass("a restart loses none and counts none twice, and a new server gets all of it");
const checked = opFrom({ kind: "post.spent", seq: 1, at: at(0), args: { post: "s1", hours: sent[2] } }) as Json;
assert.deepEqual([checked.op?.t, checked.op?.hours], ["post.spent", sent[2]]);
assert.ok((opFrom({ kind: "post.spent", seq: 1, at: at(0), args: { post: "s1", hours: "lots" } }) as Json).error);
pass("a server takes the op, and not one that's no counts");

// ---------- from before it began to count ----------
const before = (h: number) => new Date(NOW - h * 3600e3).toISOString();
const read = await claudeSpent(file);
assert.deepEqual(all(read), { ...all(transcripts.digest(session).spent) });
assert.deepEqual(all(await claudeSpent(file, at(0.5))), { "claude-opus-5-6": [1, 8, 0, 0, 0] }, "none of the conversation a side thread was made from");
// Lines longer than one read, and one that's cut off.
const big = path.join(HOME, "big.jsonl");
const line = (text: string, more = "") => `${JSON.stringify({ type: "user", message: { content: text } })}${more}\n`;
fs.writeFileSync(big, line("x".repeat(3e6)) + says("b1", before(30), { input_tokens: 7, output_tokens: 1 }) + line('"usage":{ said in passing') + line("y".repeat(1.5e6)) + says("b2", before(29), { input_tokens: 8, output_tokens: 1 }) + says("b3", before(29), { input_tokens: 9, output_tokens: 1 }).slice(0, -20));
assert.deepEqual(all(await claudeSpent(big, null, 0)), { "claude-opus-5-6": [15, 2, 0, 0, 0] });
pass("a whole transcript is read from the log, however long, to the same count");

// Codex's rollouts: a thread, an agent it spawned, that one's own, a review of its commands, and one that's a thread here.
const codexDir = path.join(HOME, "codex-home");
const rollout = (id: string, source: unknown, lines: object[], dir = "sessions/2026/12/20") => {
  fs.mkdirSync(path.join(codexDir, dir), { recursive: true });
  fs.writeFileSync(path.join(codexDir, dir, `rollout-2026-12-20T10-00-00-${id}.jsonl`), [{ type: "session_meta", payload: { id, source, base_instructions: "z".repeat(90_000) } }, ...lines].map((e) => `${JSON.stringify(e)}\n`).join(""));
};
const turnOn = (model: string) => ({ type: "turn_context", payload: { model } });
const usage = (input: number, output: number, cached = 0) => ({ input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output });
const said = (when: string, total: object, last: object) => ({ timestamp: when, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: total, last_token_usage: last } } });
const spawnedBy = (parent: string) => ({ subagent: { thread_spawn: { parent_thread_id: parent } } });
rollout("t1", "vscode", [turnOn("gpt-6-astra"), { type: "event_msg", payload: { type: "token_count", info: null } }, said(before(50), usage(100, 10, 60), usage(100, 10, 60)), said(before(50), usage(100, 10, 60), usage(100, 10, 60)), turnOn("gpt-6.1-terra"), said(before(49), usage(300, 30, 160), usage(200, 20, 100))]);
rollout("t2", spawnedBy("t1"), [turnOn("gpt-6-astra"), said(before(49), usage(5, 1), usage(5, 1))]);
rollout("t3", spawnedBy("t2"), [turnOn("gpt-6-astra"), said(before(49), usage(6, 1), usage(6, 1))], "archived_sessions");
rollout("t4", { subagent: { other: "guardian" } }, [turnOn("codex-auto-review"), said(before(49), usage(999, 1), usage(999, 1))]);
rollout("t5", spawnedBy("t1"), [turnOn("gpt-6-astra"), said(before(49), usage(7, 1), usage(7, 1))]);
const codexLogs = createCodexLogs(() => codexDir, (id) => id === "t5" || id === "t1", 0);
assert.deepEqual(all(await codexLogs("t1")), { "gpt-6-astra": [40 + 5 + 6, 10 + 1 + 1, 60, 0, 0], "gpt-6.1-terra": [100, 20, 100, 0, 0] });
assert.deepEqual([all(await codexLogs("t5")), await codexLogs("nope"), await createCodexLogs(() => null, () => false)("t1")], [{ "gpt-6-astra": [7, 1, 0, 0, 0] }, null, null]);
pass("and Codex's rollouts, with the agents a thread spawned, each total once");

const early = hourOf(NOW - 40 * 3600e3);
for (const id of ["s2", "s3", "s4"]) store.commit({ t: "session.hello", proc: `p-${id}`, session_id: id, agent: "claude", label: id, kind: "claude-code", started: before(id === "s4" ? -2 : 45) });
const asked: string[] = [];
const logs: Record<string, Spent> = { s1: { [early]: { "claude-opus-5-6": T(400) }, [hour]: { "claude-opus-5-6": T(70) }, [hourOf(NOW + 5 * 3600e3)]: { "claude-opus-5-6": T(5) } }, s2: { [early]: { "claude-opus-5-6": T(30) } } };
const past = () => createWork({ store, stepsOf: async () => null, imagesOf: async () => [], changesOf: async () => null, blobPut: async () => "", spentInLogs: async (s) => (asked.push(s.id), logs[s.id] || null) });
work = past();
sent.length = 0;
const had = store.state.sessions.s1.started;
store.state.sessions.s1.started = before(45);
await Promise.all([work.fillIn(), work.fillIn(["s1"])]);
assert.deepEqual([asked.sort(), sent.length], [["s1", "s2", "s3"], 2], "not one started since, and each once");
assert.deepEqual(work.spent("s1")?.hours, { [hour]: { "claude-opus-5-6": T(70), "claude-haiku-5-5": T(3) }, [early]: { "claude-opus-5-6": T(400) } });
work = past();
await work.fillIn();
assert.deepEqual([asked.length, sent.length], [4, 2], "started again, only the one with no logs is looked for");
work.reset();
await work.fillIn();
assert.deepEqual([sent.length, sent[2], sent[3]].map((x) => JSON.stringify(x)).sort(), [4, sent[0], sent[1]].map((x) => JSON.stringify(x)).sort());
store.state.sessions.s1.started = had;
pass("what threads used before counting began is read from their logs once, kept with the rest, and told to a new server");
store.close();

// ---------- Codex, for real ----------
const PORT = testPort(4600);
const URL = `http://127.0.0.1:${PORT}`;
const SOCK = path.join(HOME, "codex.sock");
const LOG = path.join(HOME, "codex.jsonl");
const project = path.join(HOME, "dev", "shop");
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(path.join(HOME, "fake-claude"));
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_URL: URL, AGENTBOOK_HERMES: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: path.join(HOME, "fake-claude"), CLAUDE_CONFIG_DIR: path.join(HOME, "claude"), CLAUDE_PLUGIN_ROOT: path.resolve(TEST, "..", "plugin"), AGENTBOOK_RUNTIME_MS: "300", AGENTBOOK_SNAPSHOT_MS: "300", AGENTBOOK_CODEX_SOCK: SOCK, AGENTBOOK_CODEX_SYNC_MS: "1000", AGENTBOOK_CODEX_BIN: path.join(TEST, "fake-codex-cli.ts"), FAKE_CODEX_CLI_LOG: path.join(HOME, "codex-cli.jsonl") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
let cookie = "";
const call = async (method: string, p: string, body?: unknown): Promise<Json> => {
  const r = await fetch(URL + p, { method, headers: { "content-type": "application/json", cookie }, ...(body ? { body: JSON.stringify(body) } : {}) });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const codex = spawnTied(process.execPath, [path.join(TEST, "fake-codex.ts"), SOCK, LOG, project], { stdio: "ignore", env: process.env });
await until(() => fs.existsSync(SOCK), 3000);
const boot = async () => {
  const child = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
  await until(async () => (await fetch(`${URL}/api/health`).catch(() => null))?.ok, 15000);
  return child;
};
let server = await boot();
try {
  const signIn = await fetch(`${URL}/api/auth/test-person`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  cookie = (signIn.headers.get("set-cookie") || "").split(";")[0];
  // The reading is kept five minutes, so what the server keeps of the thread is looked at in its database.
  const { DatabaseSync } = await import("node:sqlite");
  const kept = (): number => {
    const found = fs.readdirSync(HOME, { recursive: true }).map(String).filter((f) => /storage\.db$/.test(f));
    for (const f of found) {
      const db = new DatabaseSync(path.join(HOME, f), { readOnly: true });
      const row = db.prepare("select data from work where key = 'spent' and post = 'th-live' and scope like 'device:%'").get() as { data: string } | undefined;
      db.close();
      if (row) return Object.values(all(JSON.parse(row.data))).reduce((n, x) => n + sum(x), 0);
    }
    return 0;
  };
  const turn = async (text: string) => {
    await until(async () => (await call("GET", "/api/sessions/th-live")).rt?.name === "Codex" && !(await call("GET", "/api/sessions/th-live")).busy);
    await call("POST", "/api/sessions/th-live/messages", { text });
  };
  await turn("spend 1000");
  await until(() => kept() === 1000);
  assert.equal(kept(), 1000, "only what it used since, of the five million it had");
  pass("a Codex thread's tokens reach the server, without those from before");
  await turn("spend 500");
  await until(() => kept() === 1500);
  assert.equal(kept(), 1500);
  server.kill();
  await until(() => server.exitCode !== null || server.signalCode !== null);
  server = await boot();
  await turn("spend 200");
  await until(() => kept() === 1700);
  assert.equal(kept(), 1700);
  pass("and go on from there after agentbook starts again");
  const q = await call("GET", "/api/q/stats?range=7&tz=UTC");
  const model = q.spend?.models?.[0];
  assert.deepEqual([q.now?.tokens, q.spend?.models?.length, model?.tokens], [1700, 1, 1700]);
  near(model.cost, priceOf(model.name, [680, 170, 850, 0, 0]));
  pass(`Stats has them, and what they come to (${model.name}, $${model.cost})`);
} finally {
  server.kill();
  codex.kill();
}
console.log("\nAll passed");
process.exit(0);
