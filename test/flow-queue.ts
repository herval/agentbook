#!/usr/bin/env node
// Wake-up recovery uses SQLite, the actual scheduler and a controlled clock.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";
import { createStore } from "../plugin/shared/store.ts";
import { pipelineOf, readDraft } from "../plugin/shared/pipeline-draft.ts";
import { createRoutines } from "../server/routines.ts";
import type { RoutineSchedule } from "../plugin/shared/types.ts";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "flow-queue-"));
const open = () => createStore({ file: path.join(home, "queue.db"), filesDir: path.join(home, "files"), legacy: false, scope: "server" });
const step = (id: string, to: string) => ({ id, name: id, harness: "codex", mode: "plan", prompt: "Check", to: [{ stage: to }] });
const definition = pipelineOf(readDraft({ name: "Checks", start: "first", steps: [step("first", "second"), step("second", "end")] }), null);
const flow = { definition, root: "/project", machine: "desk", workspace: "project", picks: { first: "codex", second: "codex" } };
const interval: RoutineSchedule = { kind: "every", everyMs: 1800e3 };
const at = (s: string) => "2026-12-31T" + s + ":00.000Z";
mock.timers.enable({ apis: ["Date"], now: Date.parse(at("10:07")) });
let offline = true;
let store = open();
const write = (rid: string, schedule = interval as RoutineSchedule, v = 1) => store.commit({
  t: "routine.write", rid, name: "Checks", kind: "agent", flow, schedule, generation: v,
  ...(schedule.kind === "watch" ? { watch: { source: "github", query: "is:pr", also_now: true } } : {}),
  accept: { v, by: { user: "owner" } },
});
const starts: string[] = [];
const make = () => createRoutines({
  state: store.state, commit: store.commit, exec: async () => assert.fail(), checkWrite: () => assert.fail(), writePage: () => assert.fail(),
  asleep: () => offline,
  launch: async (r, c, why, id, due, item) => {
    store.checkpoint();
    const record = store.tables.runs.get(r.id, id);
    assert.ok(record.pending && !record.queued, "Never dispatch before the durable transition");
    assert.equal(offline, false);
    starts.push([r.id, why, item?.id || due].join("/"));
    return { post: id };
  },
});
let scheduler = make();
const restart = () => {
  scheduler.stop();
  store.close();
  store = open();
  scheduler = make();
  scheduler.start();
  scheduler.stop();
};
const pending = () => store.state.routine_runs.filter((x) => x.pending);
const tick = async () => { scheduler.tick(); await new Promise((r) => setImmediate(r)); };
try {
  write("time");
  mock.timers.tick(1800e3);
  await tick();
  await tick();
  const waiting = pending()[0];
  assert.equal(waiting.queued, "desk");
  assert.equal(waiting.due, at("10:37"));
  restart();
  mock.timers.tick(4 * 3600e3 + 5 * 60e3);
  await tick();
  assert.equal(pending().length, 1);
  assert.equal(starts.length, 0);
  offline = false;
  scheduler.tick();
  await tick();
  assert.deepEqual(starts, ["time/schedule/" + at("10:37")]);
  assert.equal(store.state.routines.time.due, at("15:07"));
  assert.equal(store.state.routines.time.last.post, waiting.id);
  assert.equal(store.state.routines.time.fails, 0);
  restart();
  await tick();
  assert.equal(starts.length, 1);
  console.log("PASS  one catch-up on wake across restarts, anchored at the original minute");
  store.commit({ t: "routine.on", rid: "time", on: false });
  write("watch", { kind: "watch" });
  offline = true;
  for (const id of ["a", "b"]) {
    const item = { id, key: "repo#" + id, title: id, url: "" };
    await scheduler.run("watch", "watch", undefined, { id, item });
  }
  restart();
  await tick();
  assert.equal(pending().length, 2);
  assert.deepEqual(store.state.routines.watch.memo.watcher, { fired: { v: 1, ids: ["a", "b"] } });
  offline = false;
  await tick();
  await tick();
  await tick();
  assert.deepEqual(starts.slice(1), ["watch/watch/a", "watch/watch/b"]);
  assert.equal(pending().length, 0);
  console.log("PASS  each watched item has a durable independent start and cursor");
  offline = true;
  write("changed");
  write("paused");
  write("manual", { kind: "manual" });
  await scheduler.run("manual", "now");
  mock.timers.tick(1800e3);
  await tick();
  assert.equal(pending().length, 3);
  write("changed", interval, 2);
  store.commit({ t: "routine.on", rid: "paused", on: false });
  store.commit({ t: "routine.on", rid: "paused", on: true });
  await tick();
  assert.equal(pending().length, 1);
  mock.timers.tick(1800e3);
  offline = false;
  await tick();
  assert.equal(pending().length, 0);
  assert.equal(starts.length, 5);
  assert.equal(store.state.routine_runs.filter((x) => x.skipped).length, 3);
  assert.ok(store.state.routine_runs.find((x) => x.routine === "manual").skipped.includes("hour"));
  console.log("PASS  pause and edit supersede queued work, manual starts expire, later occurrences run");
  offline = true;
  const lost = await scheduler.run("manual", "now");
  store.commit({ t: "routine.dispatch", rid: "manual", id: lost.id });
  restart();
  offline = false;
  await tick();
  assert.equal(starts.length, 5);
  assert.ok(store.state.routine_runs.find((x) => x.id === lost.id).unknown);
  assert.equal(store.state.routines.manual.fails, 0);
  console.log("PASS  dispatched starts get no second delivery even after a crash");
} finally {
  mock.timers.reset();
  scheduler.stop();
  store.close();
}
