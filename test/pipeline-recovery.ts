#!/usr/bin/env node
// Cut the handoff between a signed decision and the machine's outbox at
// each boundary. Exercise the same SQLite records as a real CLI restart.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { begin, type Start } from "../plugin/cli/pipelines/engine.ts";
import { factory } from "../plugin/cli/pipelines/factory.ts";
import { createPipelines } from "../plugin/cli/pipelines/runner.ts";
import { readPipeline } from "../plugin/shared/pipeline-draft.ts";
import { firstStage } from "../plugin/shared/pipelines.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import type { State } from "../plugin/shared/types.ts";
import type { MessageOp } from "../plugin/shared/ops.ts";
import { applyMessage } from "../plugin/shared/reducers/messages.ts";
import { applySession } from "../plugin/shared/reducers/sessions.ts";
import { runsOn } from "./harness-pipelines.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-recovery-"));
const source = path.resolve(import.meta.dirname, "../.agents/pipelines/review-change");
const definition = readPipeline(await factory("factory.yaml", "revision", {
  paths: ["workers/reviewer/worker.md"],
  read: (name) => fs.promises.readFile(path.join(source, name), "utf8"),
}));
const database = path.join(root, "machine.db");
let storage = new Storage(database);
const stamp = (offset = 0) => new Date(Date.now() + offset).toISOString();

function scenario(timeout = false) {
  const id = randomUUID();
  const post = "post-" + id;
  const args: Start = { id, root, workspace: "app", action: "run", version: 0, revision: "revision", path: "factory.yaml", agent: "codex" };
  // One from before a run had a thread of its own: its only worker has every step, in one thread.
  const { thread: _, ...r } = begin(args, definition, randomUUID());
  r.agents = { [firstStage(definition).worker]: "codex" };
  r.post = post;
  if (timeout) r.visits[0].started = stamp(-3601e3);
  storage.use(PipelineHistory).save(r);
  const thread = { id: post, agent: "codex", mode: "plan", state: "working", busy: true, turn_started: r.started };
  const state = {
    launches: {}, agents: { codex: { id: "codex", kind: "codex" } }, sessions: { [post]: thread }, messages: [], outbox: [], files: [],
  } as unknown as State;
  let seq = 0;
  const commit = (op: MessageOp, now = stamp()) => applyMessage(state, op, {
    now, seq: ++seq, outbox: true, warm: () => {}, filePath: (f) => f,
  });
  const turn = (turn: "start" | "end") => applySession(state, { t: "session.status", post, turn, state: turn === "start" ? "working" : "idle" }, {
    now: stamp(), seq: ++seq, outbox: true, warm: () => {}, filePath: (f) => f,
  });
  const receive = (offset = 0) => {
    const { oid, mid } = state.outbox[0];
    const now = stamp(offset);
    commit({ t: "message.release", post, mid }, now);
    commit({ t: "outbox.ack", oids: [oid] }, now);
  };
  let pending: (value: {}) => void;
  let paused = false;
  const sent: string[] = [];
  const stopped: string[] = [];
  const runner = () => createPipelines({
    ...runsOn(state), state, storage,
    start: async () => assert.fail("Recovery must never launch a new agent"),
    deliver: async ({ text, note }, ticket) => {
      if (paused) await new Promise((done) => { pending = done; });
      if (!ticket.valid()) return { error: "Superseded" };
      sent.push(String(text));
      commit({ t: "message.add", post, mid: ticket.mid, from: "human", via: "dash", text: String(text), note: String(note), queue: true });
      return {};
    },
    withdraw: (p, mid) => {
      if (state.outbox.some((o) => o.post === p && o.mid === mid && !o.delivered)) commit({ t: "message.drop", post: p, mids: [mid] });
    },
    stop: async (p) => { stopped.push(p); return {}; },
    going: () => false, permit: async () => null, changed: () => {},
    notice: () => {},
  });
  let api = runner();
  const read = () => storage.use(PipelineHistory).get(id);
  const step = (version: number, stage: string) => api.step(post, {
    run: id, stage, version, status: "done", result: "Evidence", ...(stage === "inspect" ? { edge: 1, reason: "Check" } : {}),
  });
  const approve = (pause = false) => {
    step(1, "inspect");
    step(2, "verify");
    paused = pause;
    return api.command({ ...args, action: "approve", version: 3, answer: "Keep the keyboard case" }, "owner");
  };
  const restart = () => {
    // Keep the old connection available while simulating one late callback
    // from the original producer. A new runner opens the same file.
    const previous = storage;
    storage = new Storage(database);
    api = runner();
    api.reconcile(true);
    if (!paused) previous.close();
    return previous;
  };
  return {
    approve, read, sent, state, stopped, thread, post, restart, commit, receive, step, turn,
    fail: () => api.step(post, { run: id, stage: "inspect", version: 1, status: "failed", result: "Missing diff" }),
    release: () => { paused = false; pending({}); },
    sweep: () => api.reconcile(),
    report: (version = 4) => step(version, "report"),
    retry: () => api.command({ ...args, action: "retry", version: read().version }, "owner"),
  };
}

const missing = scenario();
const approving = missing.approve(true);
missing.sweep();
assert.equal(missing.read().status, "running", "the live producer is still in the handoff");
const original = missing.restart();
assert.equal(missing.read().status, "failed");
assert.throws(() => missing.report());
missing.release();
await approving;
original.close();
assert.equal(missing.sent.length, 0);
await missing.retry();
assert.match(missing.sent[0], /Keep the keyboard case/);
assert.equal(missing.read().visits[1].decisions.length, 1);
assert.throws(() => missing.report(missing.read().version));
missing.receive();
missing.thread.turn_started = stamp(10);
missing.report(missing.read().version);
assert.equal(missing.read().status, "succeeded");
console.log("PASS  interrupted enqueue blocks late results and Retry redelivers the saved decision");

const interrupted = scenario();
await interrupted.approve();
interrupted.commit({ t: "message.release", post: interrupted.post, mid: interrupted.state.outbox[0].mid });
interrupted.restart();
assert.equal(interrupted.read().status, "failed");
assert.equal(interrupted.state.outbox.length, 0);
assert.throws(() => interrupted.report());
console.log("PASS  restart withdraws an uncertain delivery before the driver could repeat work");

const queued = scenario();
await queued.approve();
queued.restart();
Object.assign(queued.thread, { state: "idle", busy: false, turn_started: stamp(10), turn_ended: stamp(20) });
queued.sweep();
assert.equal(queued.read().status, "running", "a different message ahead of the approval finished");
assert.throws(() => queued.report());
queued.receive(30);
queued.sweep();
assert.equal(queued.read().status, "running");
assert.throws(() => queued.report());
Object.assign(queued.thread, { state: "working", busy: true, turn_started: stamp(40) });
queued.report();
assert.equal(queued.read().status, "succeeded");
console.log("PASS  other queued turns can neither fail nor report the approved step");

const retry = scenario();
retry.fail();
await retry.retry();
Object.assign(retry.thread, { turn_ended: stamp(10), turn_started: stamp(30) });
retry.receive(20);
retry.step(3, "inspect");
retry.step(4, "verify");
assert.equal(retry.read().status, "waiting");
console.log("PASS  a delayed retry can complete multiple stages in the same turn");

const gone = scenario();
await gone.approve();
Object.assign(gone.thread, { state: "done", busy: false, ended: stamp(100) });
gone.sweep();
assert.equal(gone.read().status, "failed");
assert.equal(gone.state.outbox.length, 0);
assert.throws(() => gone.report());
console.log("PASS  a dead thread fails immediately, including before a continuation starts");

const died = scenario();
await died.approve();
died.receive();
Object.assign(died.thread, { state: "done", busy: false, turn_ended: stamp(-50), turn_started: stamp(10), ended: stamp(20) });
died.sweep();
assert.equal(died.read().status, "failed");
assert.match(died.read().error, /thread ended/);
console.log("PASS  an old turn end cannot mask a thread dying after approval");

// A different turn can already be running when the watchdog first sees
// that the approved turn ended. A later caller cannot supply its result.
const replaced = scenario();
await replaced.approve();
replaced.receive();
Object.assign(replaced.thread, { turn_over: stamp(10), turn_ended: stamp(20), turn_started: stamp(40) });
assert.throws(() => replaced.report());
assert.equal(replaced.read().status, "failed");
assert.match(replaced.read().error, /stopped without a result/);
assert.deepEqual(replaced.stopped, []);
console.log("PASS  a later turn cannot complete a step left unfinished by a previous turn");

const late = scenario(true);
late.sweep();
late.sweep();
assert.equal(late.read().status, "failed");
assert.deepEqual(late.stopped, [late.post]);
console.log("PASS  timeout requests one interruption of the assigned turn");

mock.timers.enable({ apis: ["Date"], now: Date.now() });
try {
  // A fast reply and the next step run in order but share one timestamp.
  const tied = scenario();
  await tied.approve();
  tied.turn("start");
  tied.turn("end");
  tied.receive();
  tied.restart();
  assert.equal(tied.read().status, "running", "the answer before release was not the next step");
  assert.throws(() => tied.report(), /No active turn/);
  tied.turn("start");
  tied.sweep();
  tied.report();
  assert.equal(tied.read().status, "succeeded");

  const missed = scenario();
  await missed.approve();
  missed.receive();
  missed.turn("start");
  missed.turn("end");
  missed.turn("start");
  assert.throws(() => missed.report());
  assert.equal(missed.read().status, "failed", "a new turn cannot report for a finished step, even in the same millisecond");
  console.log("PASS  a queued comment and a step in the same millisecond keep their own turns");

  // Acknowledging a different delivery removes hour-old receipts. A busy
  // continuation still needs an interrupt at the same one-hour deadline.
  for (const mode of ["queued", "dropped", "replaced", "active"]) {
    const item = scenario();
    await item.approve();
    if (mode === "dropped") item.commit({ t: "message.drop", post: item.post, mids: [item.state.outbox[0].mid] });
    if (mode === "active" || mode === "replaced") {
      item.receive();
      item.thread.turn_started = stamp(10);
      if (mode === "replaced") Object.assign(item.thread, { turn_over: stamp(10), turn_ended: stamp(20), turn_started: stamp(40) });
    }
    mock.timers.tick(3601e3);
    item.commit({ t: "outbox.ack", oids: ["other"] });
    assert.equal(item.state.outbox.length, mode === "queued" ? 1 : 0);
    assert.equal(item.state.messages.length, mode === "dropped" ? 0 : 1);
    item.sweep();
    item.sweep();
    assert.equal(item.read().status, "failed");
    assert.match(item.read().error, /within 1 hour\./);
    assert.deepEqual(item.stopped, mode === "active" ? [item.post] : [], mode);
    assert.throws(() => item.report());
  }
  console.log("PASS  timeout interrupts an approved turn even after the delivery receipt expires");
} finally {
  mock.timers.reset();
}
storage.close();
