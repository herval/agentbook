#!/usr/bin/env node
// Cut the handoff between a signed decision and the machine's outbox at
// each boundary. Exercise the same SQLite records as a real CLI restart.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { begin, type Start } from "../plugin/cli/pipelines/engine.ts";
import { factory } from "../plugin/cli/pipelines/factory.ts";
import { createPipelines } from "../plugin/cli/pipelines/runner.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import type { State } from "../plugin/shared/types.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-recovery-"));
const source = path.resolve(import.meta.dirname, "../.agents/pipelines/review-change");
const definition = await factory("factory.yaml", "revision", {
  paths: ["workers/reviewer/worker.md"],
  read: (name) => fs.promises.readFile(path.join(source, name), "utf8"),
});
const database = path.join(root, "machine.db");
let storage = new Storage(database);
const stamp = (offset = 0) => new Date(Date.now() + offset).toISOString();

function scenario(timeout = false) {
  const id = randomUUID();
  const post = "post-" + id;
  const args: Start = { id, root, workspace: "app", action: "run", version: 0, revision: definition.revision, path: definition.path, agent: "codex" };
  const r = begin(args, definition, randomUUID());
  r.post = post;
  if (timeout) r.visits[0].started = stamp(-3601e3);
  storage.use(PipelineHistory).save(r);
  const thread = { id: post, agent: "codex", mode: "plan", state: "working", busy: true, turn_started: r.started };
  const state = {
    launches: {}, agents: { codex: { id: "codex", kind: "codex" } }, sessions: { [post]: thread }, outbox: [],
  } as unknown as State;
  let pending: (value: {}) => void;
  let paused = false;
  const sent: string[] = [];
  const stopped: string[] = [];
  const runner = () => createPipelines({
    state, storage,
    start: async () => assert.fail("Recovery must never launch a new agent"),
    deliver: async ({ text }, ticket) => {
      if (paused) await new Promise((done) => { pending = done; });
      if (!ticket.valid()) return { error: "Superseded" };
      sent.push(String(text));
      state.outbox.push({ post, mid: ticket.mid, at: stamp(), held: true, delivered: false } as State["outbox"][number]);
      return {};
    },
    withdraw: (p, mid) => { state.outbox = state.outbox.filter((o) => o.post !== p || o.mid !== mid || o.delivered); },
    stop: async (p) => { stopped.push(p); return {}; },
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
    approve, read, sent, state, stopped, thread, post, restart,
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
Object.assign(missing.state.outbox[0], { delivered: true, held: false });
missing.thread.turn_started = stamp(10);
missing.report(missing.read().version);
assert.equal(missing.read().status, "succeeded");
console.log("PASS  interrupted enqueue blocks late results and Retry redelivers the saved decision");

const interrupted = scenario();
await interrupted.approve();
interrupted.state.outbox[0].held = false;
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
Object.assign(queued.state.outbox[0], { held: false, delivered: true, at: stamp(30) });
queued.sweep();
assert.equal(queued.read().status, "running");
assert.throws(() => queued.report());
Object.assign(queued.thread, { state: "working", busy: true, turn_started: stamp(40) });
queued.report();
assert.equal(queued.read().status, "succeeded");
console.log("PASS  other queued turns can neither fail nor report the approved step");

const gone = scenario();
await gone.approve();
Object.assign(gone.thread, { state: "done", busy: false, ended: stamp(100) });
gone.sweep();
assert.equal(gone.read().status, "failed");
assert.equal(gone.state.outbox.length, 0);
assert.throws(() => gone.report());
console.log("PASS  a dead thread fails immediately, including before a continuation starts");

const late = scenario(true);
late.sweep();
late.sweep();
assert.equal(late.read().status, "failed");
assert.deepEqual(late.stopped, [late.post]);
console.log("PASS  timeout requests one interruption of the assigned turn");
storage.close();
