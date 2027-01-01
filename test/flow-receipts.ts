#!/usr/bin/env node
// A machine, a home page and real SQLite files. Cut the link after the page commits.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exchange } from "../server/flow-steps.ts";
import { perform, reviewDelivery, resolveDelivery } from "../plugin/cli/pipelines/local.ts";
import { action, begin, failed } from "../plugin/cli/pipelines/engine.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import { createStore } from "../plugin/shared/store.ts";
import { pipelineOf, readDraft } from "../plugin/shared/pipeline-draft.ts";
import { PIPELINE_AGENT } from "../plugin/shared/pipelines.ts";
import { writeChanges } from "../plugin/shared/pages.ts";
import type { Exchange } from "../plugin/shared/flow-steps.ts";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-flow-receipts-"));
const open = () => createStore({ file: path.join(home, "page.db"), filesDir: path.join(home, "files"), legacy: false, scope: "server" });
let page = open();
const local = () => new Storage(path.join(home, "machine.db"));
let machine = local();
const db = () => machine.use(PipelineHistory);
const rid = "example";
const widget = (value: number) => ({ id: "count", type: "metric" as const, title: "Count", width: "quarter" as const, stack: null, data: { value } });
const script = { code: "export default ctx => ({})", reach: { tools: [], commands: [] }, dashboard: { page: "board", keeps: ["count"] } };
const step = { id: "first", harness: "code", name: "Refresh", mode: "plan", prompt: "", script, outputType: "number", to: [{ stage: "end" }] };
const definition = pipelineOf(readDraft({ name: "Counter", start: "first", steps: [step] }), null);
const root = home, workspace = "flows", picks = { first: PIPELINE_AGENT };
const flow = { definition, workspace, root, machine: "desk", picks };
const now = () => new Date().toISOString();
let allowed = true, writes = true, calls = 0;
function contact(b: Exchange) {
  return exchange({
    state: page.state, commit: page.commit, authorized: () => allowed, mayWrite: () => writes,
    older: (rid, id) => page.tables.runs.get(rid, id),
    checkWrite(pid, { widgets }) { return { widgets, changes: writeChanges(page.state.pages[pid], { widgets: widgets as any }) }; },
    writePage(r, x) { return { t: "page.write", pid: r.page, by: { routine: r.id }, widgets: x.widgets as any, quiet: true }; },
  }, structuredClone(b));
}
function launch() {
  const id = randomUUID();
  page.commit({ t: "routine.run", rid, run: { id, at: now(), ms: 0, why: "manual", ok: true, v: 1 } });
  const r = begin({ id, workspace, root, v: 1, pipeline: "routine:" + rid, action: "run", agent: PIPELINE_AGENT, version: 0, picks }, definition, "");
  db().save(r);
  return r;
}
const execute: import("../plugin/cli/pipelines/local.ts").Execute = async ({ memo, widgets }) => {
  calls++;
  assert.equal((widgets as Record<string, ReturnType<typeof widget>>).count.data.value, memo.count || 0);
  const count = Number(memo.count || 0) + 1;
  return { ok: true, memo: { count }, out: { widgets: [widget(count)], output: count }, ms: 1, log: "private" };
};
try {
  page.commit({ t: "page.create", pid: "board", title: "Counters", by: { user: "owner" }, widgets: [widget(0)] });
  page.commit({ t: "routine.write", rid, kind: "code", page: "board", keeps: ["count"], name: "Counter", schedule: { kind: "manual" }, flow, generation: 1 });
  page.commit({ t: "routine.ok", rid, v: 1, use: true });
  const first = launch();
  const lost = new AbortController();
  await assert.rejects(perform(db(), first, home, execute, lost.signal, async (b) => {
    const answer = contact(b);
    assert.ok(!answer.error, answer.error);
    if (b.result) lost.abort(Error("Connection lost"));
    return answer;
  }), /Connection lost/);
  const pending = db().pending(first.id, 0);
  assert.ok(pending);
  assert.ok(!JSON.stringify(pending.body).includes("private"));
  assert.equal(page.state.pages.board.version, 2);
  assert.deepEqual(page.state.routines[rid].memo, { count: 1 });
  assert.equal(db().get(first.id).status, "running");
  machine.close();
  page.close();
  machine = local();
  page = open();
  const saved = await perform(db(), db().get(first.id), home, execute, new AbortController().signal, async (b) => contact(b));
  assert.ok(saved());
  assert.equal(calls, 1);
  assert.equal(db().pending(first.id, 0), null);
  assert.equal(db().get(first.id).status, "succeeded");
  assert.equal(db().get(first.id).visits[0].widgetVersion, 2);
  assert.equal(page.state.pages.board.version, 2);
  assert.deepEqual(page.state.routines[rid].memo, { count: 1 });
  assert.equal(contact({ ...pending.body, result: { ...pending.body.result, output: 12 } }).status, 409);
  console.log("PASS  lost acknowledgement, both sides restarted, one invocation, widget version, memo and receipt");
  const second = launch(), third = launch();
  const body = { rid, id: second.id, v: 1, version: 1, visit: 0, step: "first" };
  allowed = false;
  assert.equal(contact(body).status, 404);
  allowed = true;
  writes = false;
  assert.equal(contact(body).status, 403);
  writes = true;
  const base = contact(body).data.base;
  const result = { base, memo: { count: 2 }, widgets: [widget(2)], summary: "2", output: 2 };
  assert.equal(contact({ ...body, result: { ...result, output: false } }).status, 400);
  assert.equal(contact({ ...body, result: { ...result, widgets: [{ ...widget(2), id: "another" }] } }).status, 400);
  assert.equal(contact({ ...body, result: { ...result, memo: { bad: "x".repeat(70000) } } }).status, 400);
  assert.equal(page.state.pages.board.version, 2);
  const won = await perform(db(), third, home, execute, undefined, async (b) => contact(b));
  won();
  assert.equal(contact({ ...body, result }).status, 409);
  assert.equal(page.state.pages.board.version, 3);
  const fresh = contact(body).data.base;
  page.commit({ t: "page.write", pid: "board", by: { user: "owner" }, widgets: [widget(7)] });
  assert.equal(contact({ ...body, result: { ...result, base: fresh } }).status, 409);
  assert.deepEqual(page.state.routines[rid].memo, { count: 2 });
  assert.equal(page.state.pages.board.version, 4);
  console.log("PASS  wrong runner, lost grants, malformed results, concurrent writes and mid-run dashboard edits");
  // A flow can spend months waiting at a gate before reaching another module.
  for (let i = 0; i < 220; i++) page.commit({ t: "routine.run", rid, run: { id: randomUUID(), at: now(), why: "manual", ok: true, v: 1, ms: 3 } });
  page.checkpoint(true);
  assert.ok(!page.state.routine_runs.some((x) => x.id === second.id));
  assert.equal(contact(pending.body).version, 2);
  const cold = { ...body, result: { ...result, base: contact(body).data.base } };
  assert.equal(contact(cold).version, 5);
  page.close();
  page = open();
  assert.equal(contact(cold).version, 5);
  assert.equal(page.state.pages.board.version, 5);
  console.log("PASS  a cold run accepts its next visit and still rejects duplicate writes");

  const write = (w: ReturnType<typeof widget>) => page.commit({ t: "page.write", pid: "board", by: { user: "owner" }, widgets: [w] });
  const other = launch();
  const combined = await perform(db(), other, home, async (a) => {
    const result = await execute(a);
    write({ ...widget(12), id: "notes" });
    return result;
  }, undefined, async (b) => contact(b));
  assert.ok(combined());
  assert.equal(page.state.pages.board.widgets.find((w) => w.id === "notes").data.value, 12);
  assert.equal(page.state.routines[rid].memo.count, 3);
  const conflict = launch();
  const token = "ghp_" + "x9aW".repeat(9);
  const run = async () => perform(db(), db().get(conflict.id), home, async (a) => {
    await execute(a);
    write(widget(21));
    return { ok: true, memo: { count: 4, label: token }, out: { summary: token, widgets: [{ ...widget(4), title: token }], output: 4 }, ms: 1, log: token };
  }, undefined, async (b) => {
    assert.ok(!JSON.stringify(b).includes(token));
    return contact(b);
  });
  const invoked = calls;
  await assert.rejects(run(), /memo or dashboard/);
  const kept = db().pending(conflict.id, 0);
  assert.equal(kept.body.result.summary, "[redacted]");
  assert.equal(kept.log, "[redacted]");
  assert.ok(!JSON.stringify(kept).includes(token));
  assert.equal(kept.body.result.memo.label, "[redacted]");
  await assert.rejects(run(), /memo or dashboard/);
  assert.equal(calls, invoked + 1);
  assert.equal(page.state.pages.board.widgets.find((w) => w.id === "count").data.value, 21);
  assert.equal(page.state.routines[rid].memo.count, 3);
  write(widget(3));
  // Restoring the old value does not roll back the widget's version.
  await assert.rejects(run(), /memo or dashboard/);
  const changedGrant = launch();
  const send = () => perform(db(), db().get(changedGrant.id), home, async (a) => {
    await execute(a);
    writes = false;
    return { ok: true, memo: { count: 4, label: token }, out: { summary: token, widgets: [{ ...widget(4), title: token }], output: 4 }, ms: 1, log: token };
  }, undefined, async (b) => contact(b));
  await assert.rejects(send(), /lost access/);
  writes = true;
  // A reconnect can temporarily hide the matching visit on the home page.
  allowed = false;
  await assert.rejects(send(), /No matching flow visit/);
  assert.ok(db().pending(changedGrant.id, 0));
  allowed = true;
  const restored = await send();
  assert.ok(restored());
  assert.equal(calls, invoked + 2);
  assert.equal(db().pending(changedGrant.id, 0), null);
  assert.ok(db().pending(conflict.id, 0));
  assert.equal(page.state.routines[rid].memo.label, "[redacted]");
  assert.equal(page.state.pages.board.widgets.find((w) => w.id === "count").title, "[redacted]");
  console.log("PASS  independent widget edits merge, conflicts retain masked results and retries never repeat the script");

  // An owner can accept the exact saved changes over the version reviewed,
  // even after a restart. A second edit during review forces a fresh decision.
  const markFailed = () => {
    const x = db().get(conflict.id);
    x.visits.at(-1).saved = true;
    failed(x, "Conflict");
    db().save(x);
    return x;
  };
  const read = async () => reviewDelivery(db(), db().get(conflict.id), async (b) => contact(b));
  const resolve = (x, resolution) => {
    resolveDelivery(db(), x, resolution);
    action(x, { id: x.id, workspace, root: x.root, version: x.version, agent: PIPELINE_AGENT, action: "retry" }, "owner", true);
    db().save(x);
  };
  write(widget(10));
  const blocked = markFailed();
  const offline = await reviewDelivery(db(), blocked, undefined);
  assert.equal(offline.output, 4);
  assert.equal(offline.conflict, undefined);
  const review = await read();
  assert.equal((review.conflict.now.widgets.count as any).data.value, 10);
  assert.equal((review.widgets[0] as any).data.value, 4);
  assert.ok(!JSON.stringify(review).includes(token));
  assert.throws(() => resolve(blocked, { ...review.conflict.resolution, digest: "wrong" }), /changed/);
  write(widget(11));
  resolve(blocked, review.conflict.resolution);
  await assert.rejects(run(), /memo or dashboard/);
  assert.equal(page.state.pages.board.widgets.find((w) => w.id === "count").data.value, 11);
  const again = markFailed();
  const freshReview = await read();
  assert.notEqual(freshReview.conflict.resolution.base, review.conflict.resolution.base);
  resolve(again, freshReview.conflict.resolution);
  machine.close();
  machine = local();
  const accepted = await run();
  assert.ok(accepted());
  assert.equal(calls, invoked + 2);
  assert.equal(db().get(conflict.id).visits.length, 1);
  assert.equal(db().get(conflict.id).visits[0].saved, undefined);
  assert.equal(db().get(conflict.id).status, "succeeded");
  assert.equal(page.state.pages.board.widgets.find((w) => w.id === "count").data.value, 4);
  assert.equal(db().pending(conflict.id, 0), null);
  console.log("PASS  resolving an edit needs both reviewed versions and survives restart without duplicate commands");
} finally {
  machine.close();
  page.close();
}
