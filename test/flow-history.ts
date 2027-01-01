// Real stores, disposable database. No agents or network.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStore } from "../plugin/shared/store.ts";
import { createRoutines } from "../server/routines.ts";
import { openFlowRuns } from "../server/flow-runs.ts";
import { goingOn } from "../plugin/shared/routine-feed.ts";
import type { RoutineOp } from "../plugin/shared/routines.ts";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-flow-history-"));
const open = () => createStore({ file: path.join(home, "storage.db"), filesDir: path.join(home, "files"), legacy: false, scope: "server" });
let store = open();
const rid = "a";
const at = new Date().toISOString();
const record = (i: number) => ({ id: String(i).padStart(5, "0"), at, ms: 3, ok: true, why: "watch", v: 1 });
const make = (id: string) => {
  store.commit({ t: "routine.write", rid: id, kind: "code", name: "Fetch", code: "export default () => ({})", schedule: { kind: "manual" } });
  store.commit({ t: "routine.ok", rid: id, v: 1, use: true });
};
const restart = () => {
  store.close();
  store = open();
};
try {
  make(rid);
  for (let i = 0; i < 5000; i++) {
    store.commit({ t: "routine.run", rid, run: { ...record(i), ...(i === 1 && { request: "resubmitted" }) } });
    if (i % 703 === 0) store.checkpoint();
  }
  restart();
  assert.equal(store.tables.runs.requested(rid, "resubmitted"), "00001");
  assert.equal(store.tables.runs.requested("elsewhere", "resubmitted"), undefined);
  assert.ok(store.tables.runs.bytes([rid]) > 5000 * 80);
  assert.equal(store.tables.runs.bytes(["elsewhere"]), 0);
  assert.equal(store.state.routine_runs.length, 200);
  store.checkpoint(true);
  const first = store.tables.runs.page([rid]);
  assert.equal(first.runs.length, 50);
  store.commit({ t: "routine.run", rid, run: { ...record(5000), id: "00000-late" } });
  store.checkpoint();
  const rows = first.runs.slice();
  let page = first;
  while (page.next) {
    page = store.tables.runs.page([rid], page.next);
    rows.push(...page.runs);
  }
  assert.equal(rows.length, 5000);
  assert.equal(new Set(rows.map((r) => r.id)).size, 5000);
  assert.equal(rows.at(-1).id, "00000");
  assert.equal(store.tables.runs.watchCount(rid, "2020"), 5001);
  assert.equal(store.tables.runs.page(["another"]).runs.length, 0);
  console.log("PASS  5,000 runs, 200 in memory, stable pages with tied timestamps and a late arrival");

  // A previous writer had a checkpoint and the log, but kept only its recent rows.
  make("deleted");
  store.commit({ t: "routine.run", rid: "deleted", run: { ...record(1), id: "discarded" } });
  store.commit({ t: "routine.remove", rid: "deleted" });
  const { id, ...legacy } = record(1);
  const op = store.commit({ t: "routine.run", rid, run: legacy, memo: { state: "same" } });
  const expected = `${rid}#${op.seq}`;
  store.state.routine_runs = store.state.routine_runs.filter((r) => r.id !== expected);
  store.checkpoint();
  assert.equal(store.tables.runs.get(rid, expected), null);
  const before = JSON.stringify(store.state.routines);
  // Simulate installation before the recovery marker using a fresh scope containing only the old log.
  const tables = store.storage.store("old");
  const old = { ...store.state, routine_runs: [rows[0]] };
  tables.checkpoint(old);
  tables.logAll(store.tables.since(0));
  const counts = tables.runs.recover();
  assert.equal(counts.restored, 5001);
  assert.equal(counts.duplicates, 1);
  assert.equal(counts.missing, 1);
  assert.equal(tables.runs.recover().restored, 0);
  assert.equal(tables.runs.get(rid, expected).v, 1);
  assert.equal(tables.runs.get("deleted", "discarded"), null);
  assert.equal(JSON.stringify(tables.load().state.routines), before);
  assert.equal(tables.load().state.routine_runs.length, 200);
  console.log("PASS  log recovery respects deletes, original IDs and memo without replay");

  const pending = { ...record(6000), ok: false, pending: true };
  const failures = store.state.routines[rid].fails;
  store.commit({ t: "routine.run", rid, run: pending });
  restart();
  let executions = 0;
  const scheduler = (commit: (op: RoutineOp) => unknown) => createRoutines({
    state: store.state, commit, exec: async () => { executions++; return { ok: true, out: { summary: "Saved" } }; },
    checkWrite: () => ({ widgets: [], changes: [] }), writePage: () => null, launch: async () => null,
  });
  const live = scheduler((op) => store.commit(op));
  live.start();
  live.stop();
  store.checkpoint();
  assert.equal(store.tables.runs.get(rid, pending.id).unknown, true);
  assert.equal(store.state.routines[rid].fails, failures);
  assert.equal(executions, 0);
  await assert.rejects(scheduler(() => { throw Error("disk full"); }).run(rid, "manual"), /disk full/);
  assert.equal(executions, 0);
  const result = await live.run(rid, "manual");
  assert.equal(executions, 1);
  assert.equal(store.state.routine_runs.filter((r) => r.id === result.id).length, 1);
  restart();
  assert.equal(store.tables.runs.get(rid, result.id).summary, "Saved");
  store.commit({ t: "routine.remove", rid });
  restart();
  assert.equal(store.tables.runs.page([rid]).runs.length, 0);
  console.log("PASS  dispatch precedes side effects, interruption stays unknown, explicit deletion includes cold rows");

  // A one-step script has no separate step receipt. Its run id protects
  // both the memo and the dashboard, even after a newer edit and eviction.
  const dash = "refresh";
  const widget = (value: number) => ({ id: "count", type: "metric" as const, title: "Count", width: "quarter" as const, stack: null, data: { value } });
  store.commit({ t: "page.create", pid: "board", title: "Counters", by: { user: "owner" }, widgets: [widget(0)] });
  store.commit({ t: "routine.write", rid: dash, kind: "code", name: "Count", page: "board", keeps: ["count"], code: "export default () => ({})", schedule: { kind: "manual" } });
  store.commit({ t: "routine.ok", rid: dash, v: 1, use: true });
  const firstRun = { ...record(1), id: "original", why: "manual" };
  const start: RoutineOp = { t: "routine.run", rid: dash, run: { ...firstRun, ok: false, pending: true } };
  const finish: RoutineOp = { t: "routine.run", rid: dash, run: firstRun, memo: { n: 1 },
    write: { t: "page.write", pid: "board", by: { routine: dash }, widgets: [widget(1)] } };
  store.commit(start);
  restart();
  store.commit(finish);
  store.checkpoint(true);
  assert.equal(store.state.pages.board.version, 2);
  assert.deepEqual(store.state.routines[dash].memo, { n: 1 });
  store.commit({ t: "page.write", pid: "board", by: { user: "owner" }, widgets: [widget(2)] });
  store.commit({ t: "routine.memo", rid: dash, memo: { n: 2 } });
  for (const cached of [true, false]) {
    if (!cached) {
      for (let i = 1; i <= 201; i++) store.commit({ t: "routine.run", rid: dash,
        run: { ...record(i), id: "newer-" + i, at: new Date(Date.parse(at) + i).toISOString() } });
      restart();
    }
    const cachedRun = () => store.state.routine_runs.some((x) => x.id === firstRun.id);
    assert.equal(cachedRun(), cached);
    const saved = structuredClone([store.state.pages.board, store.state.routines[dash]]);
    // A later timestamp makes an accidental bump to either change clock visible.
    const later = new Date(Date.parse(at) + 60000).toISOString();
    store.ingest({ ...finish, at: later });
    store.ingest({ ...start, at: later });
    assert.equal(cachedRun(), cached);
    if (!cached) restart();
    assert.deepEqual([store.state.pages.board, store.state.routines[dash]], saved);
    assert.equal(store.tables.runs.get(dash, firstRun.id).ok, true);
  }
  console.log("PASS  a repeated script result preserves newer dashboard edits, memo and run history before and after eviction");

  const pendingThreads = ["launch", "continue"];
  for (const name of pendingThreads) {
    store.commit({ t: "routine.write", rid: name, kind: "agent", agent: "a", name, prompt: "Review", thread: name === "continue" ? name : null, schedule: { kind: "manual" } });
    store.commit({ t: "routine.run", rid: name, run: { ...record(0), id: name + "-0", ...(name === "launch" ? { lid: "began" } : { post: name }) } });
    for (let i = 1; i <= 201; i++) store.commit({ t: "routine.run", rid: name,
      run: { ...record(i), id: name + "-" + i, at: new Date(Date.parse(at) + i).toISOString(), ok: false, error: "Offline" } });
  }
  restart();
  assert.ok(!store.state.routine_runs.some((r) => r.id.endsWith("-0")));
  const continued = goingOn(store.state).get("continue");
  assert.equal(continued?.at, at);
  const view = {
    machines: [],
    routines: pendingThreads.map((id) => ({ id, kind: "agent", name: id, running: false })),
    sessions: [
      { id: "start", effective: "needs", launch: "began", routine: { id: "launch", name: "launch" } },
      { id: "continue", effective: "working", routine_in: { id: continued.r.id, name: continued.r.name } },
    ],
  };
  const visible = (turn_over?: string) => openFlowRuns(view, store.state.routine_runs, () => ({ turn_started: at, turn_over }) as never,
    (rid, field, value) => store.tables.runs.dispatched(rid, field, value));
  assert.deepEqual(visible().map((r) => r.id), ["launch-0", "continue-0"]);
  assert.deepEqual(visible(at), []);
  console.log("PASS  later failures cannot displace a live turn from the sidebar or revive a finished turn");
} finally {
  store.close();
  fs.rmSync(home, { recursive: true, force: true });
}
