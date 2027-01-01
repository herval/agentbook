#!/usr/bin/env node
// An agent's run is saved as it starts. When its turn then stops on an error (the monthly spend limit), the run failed,
// for that reason; one that goes on after all, by Retry or with a fallback, worked. First the rule alone and what a
// store keeps of it, then a flow's runs in an agentbook of its own, with stand-ins for its agents.
// Run: node test/run-ends.ts
import { poolPort, spawnAgentbook } from "./harness.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createStore } from "../plugin/shared/store.ts";
import { endingOf } from "../server/run-ends.ts";
import type { Json } from "./harness-types.ts";

const LIMIT = "You've hit your monthly spend limit · raise it at claude.ai/settings/usage";
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-run-ends-")));
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

// ---------- the rule ----------
{
  const at = "2027-01-01T09:00:00Z", later = "2027-01-01T09:04:00Z", before = "2026-12-31T09:00:00Z";
  const now = Date.parse("2027-01-01T09:05:00Z");
  const failed = { error: "rate_limit", text: LIMIT, at: later };
  const error = { error: LIMIT };
  const host = (more: object) => ({ id: "h", busy: false, ...more }) as Parameters<typeof endingOf>[1];
  const of = (h: object, stands: object[] = [], o: object = {}) => endingOf(at, host(h), stands.map((x) => host(x)), { now, ...o });
  assert.deepEqual(of({ failed }), error);
  assert.equal(of({ failed: { ...failed, at: before } }), null, "a turn that stopped before the run isn't the run's");
  assert.equal(of({ failed, turn_over: at }), "done", "the run's own turn ended well, and a later one stopped");
  assert.equal(of({ busy: true }), null);
  assert.equal(of({}), null);
  const down = { error: "overloaded", text: "Overloaded", at: later };
  assert.equal(of({ failed: down }, [], { retries: true }), "later");
  assert.deepEqual(of({ failed: down }), { error: "Overloaded" }, "its machine gave up on it");
  assert.deepEqual(of({ failed }, [], { retries: true }), error, "a limit isn't tried again by itself");
  const f = { why: "usage", at: later };
  assert.equal(of({ failed, fallback: f }), "later", "another agent is being picked");
  const on = { ...f, agent: "b", lid: "l", post: "s" };
  assert.equal(of({ failed, fallback: on }), "later");
  assert.equal(of({ failed, fallback: on }, [{ id: "s", busy: true }]), null);
  assert.equal(of({ failed, fallback: on }, [{ id: "s", turn_over: later }]), "done");
  assert.deepEqual(of({ failed, fallback: on }, [{ id: "s", failed: { error: "rate_limit", text: "Codex is out", at: "2027-01-01T09:04:30Z" } }]), { error: "Codex is out" });
  assert.deepEqual(of({ failed, fallback: { ...f, out: true } }), error, "no fallback could take it");
  assert.deepEqual(endingOf(at, host({ failed, fallback: f }), [], { now: now + 2 * 3600e3 }), error, "nor is one picked for hours");
  console.log("PASS  a stopped turn fails its run, unless something goes on with the thread");
}

// ---------- what a store keeps ----------
{
  const open = () => createStore({ file: path.join(home, "rule.db"), filesDir: path.join(home, "files"), legacy: false, scope: "server" });
  let store = open();
  store.commit({ t: "routine.write", rid: "r", kind: "agent", name: "Scan", prompt: "Scan.", agent: "a", schedule: { kind: "manual" } });
  store.commit({ t: "routine.ok", rid: "r", v: 1, use: true });
  const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T09:00:00.000Z`;
  const run = (n: number, more: object = {}) => store.commit({ t: "routine.run", rid: "r", run: { id: `run-${n}`, at: day(n), ms: 1, ok: true, why: "schedule", v: 1, lid: `l${n}`, ...more } });
  const r = () => store.state.routines.r;
  run(1);
  run(2);
  store.commit({ t: "routine.ended", rid: "r", id: "run-2", error: LIMIT });
  assert.deepEqual([r().last!.ok, r().last!.error, r().last!.stopped, r().fails, r().failing_since, r().last_ok], [false, LIMIT, true, 1, day(2), day(1)]);
  run(3);
  assert.equal(r().fails, 0);
  store.commit({ t: "routine.ended", rid: "r", id: "run-3", error: LIMIT });
  assert.deepEqual([r().fails, r().failing_since, r().last_ok], [2, day(2), day(1)], "two in a row, since the first of them");
  store.checkpoint();
  store.close();
  store = open();
  assert.equal(store.tables.runs.get("r", "run-3")!.ok, false, "kept in the database");
  assert.equal(store.tables.runs.dispatched("r", "lid", "l3")!.id, "run-3", "and still the run that started the thread");
  store.commit({ t: "routine.ended", rid: "r", id: "run-3", error: null });
  assert.deepEqual([r().last!.ok, r().last!.error, r().last!.stopped, r().fails, r().failing_since, r().last_ok], [true, null, undefined, 0, null, day(3)], "it went on after all");
  assert.equal(store.state.routine_runs.find((x) => x.id === "run-2")!.ok, false);
  run(4, { ok: false, error: "No such agent." });
  store.commit({ t: "routine.ended", rid: "r", id: "run-4", error: LIMIT });
  store.commit({ t: "routine.ended", rid: "r", id: "run-4", error: null });
  assert.equal(r().last!.error, "No such agent.", "one that never started keeps its own reason");
  run(5, { skipped: "paused" });
  store.commit({ t: "routine.ended", rid: "r", id: "run-5", error: LIMIT });
  assert.ok(!store.state.routine_runs.find((x) => x.id === "run-5")!.stopped);
  // One no longer in memory.
  for (let i = 0; i < 450; i++) store.commit({ t: "routine.run", rid: "r", run: { id: `later-${i}`, at: new Date(Date.parse(day(6)) + i * 1000).toISOString(), ms: 1, ok: true, why: "schedule", v: 1 } });
  store.checkpoint();
  assert.ok(!store.state.routine_runs.some((x) => x.id === "run-1"));
  store.commit({ t: "routine.ended", rid: "r", id: "run-1", error: LIMIT });
  store.checkpoint();
  assert.equal(store.tables.runs.get("r", "run-1")!.error, LIMIT);
  assert.equal(r().last!.id, "later-449");
  assert.equal(r().fails, 0);
  store.close();
  console.log("PASS  a run's record, its flow's last run and the failures in a row all follow");
}

// ---------- in an agentbook ----------
const PORT = poolPort();
const URL = `http://127.0.0.1:${PORT}`;
const project = path.join(home, "dev", "app");
fs.mkdirSync(project, { recursive: true });
fs.mkdirSync(path.join(home, "cli"), { recursive: true });
fs.writeFileSync(path.join(home, "cli", "gate.json"), JSON.stringify({ folders: [home], starts_per_hour: 1000 }));
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: home, AGENTBOOK_PORT: String(PORT), AGENTBOOK_RUN_ENDS_MS: "200", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), AGENTBOOK_CLAUDE_ROUTINES: "0" };
const server = spawnAgentbook({ env, stdio: "ignore" });
async function until<T>(f: () => Promise<T> | T, ms = 20e3): Promise<T | null> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
    try {
      const v = await f();
      if (v) return v;
    } catch {}
  }
  return null;
}
let cookie = "";
async function req(method: string, p: string, body?: object): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), cookie }, body: body && JSON.stringify(body) });
  const data = (await r.json().catch(() => ({}))) as Json;
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
try {
  assert.ok(await until(async () => (await fetch(`${URL}/api/health`)).ok));
  cookie = (await req("POST", "/api/auth/test-person", { username: "oscar", display_name: "Oscar" })).cookie;
  const proc = (what: string, body: object) => req("POST", `/api/procs/p-heron/${what}`, body);
  await req("POST", "/api/hello", { proc: "p-heron", label: "heron", agent: "Claude", session_id: "heron-0001", cwd: project });
  await proc("post", { title: "Daily numbers" });
  await proc("messages", { from: "agent", text: "Posted Monday's numbers." });
  await proc("status", { state: "idle", turn: "end" });
  const made = await until(async () => {
    const r = await req("POST", "/api/routines", { name: "Numbers", prompt: "Post yesterday's numbers.", agent: "claude", thread: "heron-0001", schedule: "manual" });
    return r.status === 200 && r;
  });
  assert.ok(made);
  const flow = () => req("GET", `/api/routines/${made.id}`);
  const go = async () => {
    const n = (await flow()).runs.length;
    const r = await req("POST", `/api/routines/${made.id}/run`, {});
    assert.equal(r.status, 200, r.error);
    assert.ok(await until(async () => (await flow()).runs.length === n + 1 && !(await flow()).runs[0].pending));
    await proc("status", { state: "working", turn: "start" });
  };
  const ends = (more: object = {}) => proc("status", { state: "idle", turn: "end", ...more });
  await go();
  assert.equal((await flow()).last.ok, true, "a run is saved as started");
  await ends({ failed: "rate_limit", text: LIMIT });
  const stopped = await until(async () => {
    const r = await flow();
    return r.last.ok === false && r;
  });
  assert.ok(stopped, JSON.stringify((await flow()).last));
  assert.equal(stopped.last.error, LIMIT);
  assert.equal(stopped.fails, 1);
  assert.equal(stopped.runs[0].error, LIMIT);
  // Claude Code says that turn is over once more, a minute later and with no error, and archiving the thread takes the
  // error off.
  await ends({ text: "Waiting for your input" });
  await proc("status", { failed: null });
  await sleep(1000);
  assert.equal((await flow()).last.error, LIMIT, "a turn that stopped didn't work after all");
  console.log("PASS  a run Claude's spend limit stopped is a failed run, with the reason");

  // Retry: the thread goes on with the same work.
  await proc("status", { state: "working", turn: "start" });
  await ends();
  assert.ok(await until(async () => (await flow()).last.ok === true), JSON.stringify((await flow()).last));
  assert.equal((await flow()).fails, 0);
  console.log("PASS  the same run went on once its thread did");

  // The next two both stop. The turn someone starts in the thread after that is about the last of them alone.
  for (let i = 0; i < 2; i++) {
    await go();
    await ends({ failed: "rate_limit", text: LIMIT });
    assert.ok(await until(async () => (await flow()).last.ok === false));
  }
  assert.equal((await flow()).fails, 2);
  await server.restart("agentbook-server");
  assert.ok(await until(async () => (await flow()).fails === 2), "after a restart too");
  await proc("status", { state: "working", turn: "start" });
  await ends();
  const after = await until(async () => {
    const r = await flow();
    return r.last.ok === true && r;
  });
  assert.ok(after);
  assert.deepEqual(after.runs.map((x: Json) => x.ok), [true, false, true]);
  // A person's own turn that stops later isn't a run's.
  await proc("status", { state: "working", turn: "start" });
  await ends({ failed: "rate_limit", text: LIMIT });
  await sleep(1200);
  assert.equal((await flow()).last.ok, true);
  console.log("PASS  each turn is about the run that started it, across a restart");
} finally {
  server.kill("SIGTERM");
  await sleep(300);
}
