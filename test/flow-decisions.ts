#!/usr/bin/env node
// Durable connector calls for a visit, independent of the thread's display.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { askDecision } from "../server/flow-steps.ts";
import { perform } from "../plugin/cli/pipelines/local.ts";
import { begin } from "../plugin/cli/pipelines/engine.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import { createStore } from "../plugin/shared/store.ts";
import { pipelineOf, readDraft } from "../plugin/shared/pipeline-draft.ts";
import { PIPELINE_AGENT } from "../plugin/shared/pipelines.ts";
import type { Exchange } from "../plugin/shared/flow-steps.ts";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-flow-decisions-"));
const open = () => createStore({ file: path.join(home, "page.db"), filesDir: path.join(home, "files"), legacy: false, scope: "server" });
let page = open();
const machine = new Storage(path.join(home, "machine.db"));
const db = machine.use(PipelineHistory);
const rid = "review";
const start = { id: "first", name: "Billing", harness: "decide", decide: { connector: "jev" },
  prompt: "Touches billing?", outputType: "boolean", to: [{ stage: "review", when: "output = true" }, { stage: "end", when: "else" }] };
const review = { id: "review", name: "Approve", harness: "approval", prompt: "Post?", approval: true, to: [{ stage: "post" }] };
const post = { id: "post", name: "Post", harness: "code", script: { code: "export default async ctx => ctx.sh('gh')", reach: { tools: [], commands: ["gh"] } }, to: [{ stage: "end" }] };
const def = (...steps: unknown[]) => pipelineOf(readDraft({ name: "Triage", start: "first", steps }), null);
const definition = def(start, review, post);
const picks = { first: PIPELINE_AGENT, review: PIPELINE_AGENT, post: PIPELINE_AGENT };
const flow = { definition, workspace: "flows", root: "", machine: "desk", picks };
const host = () => ({ state: page.state, commit: page.commit, authorized: () => true, older: (r: string, id: string) => page.tables.runs.get(r, id) });
function launch() {
  const id = randomUUID();
  page.commit({ t: "routine.run", rid, run: { id, at: new Date().toISOString(), ms: 0, why: "manual", ok: true, v: 1 } });
  const r = begin({ id, workspace: "flows", root: "", input: "invoice", v: 1, pipeline: "routine:" + rid, action: "run", agent: PIPELINE_AGENT, version: 0, picks }, definition, "");
  db.save(r);
  return r;
}

try {
  assert.throws(() => def({ ...start, to: [{ stage: "post", when: "output = true" }, start.to[1]] }, post), /Add an approval/);
  assert.throws(() => def({ ...start, worktree: true }, review, post), /folder/);
  assert.throws(() => def({ ...start, decide: { connector: "" } }, review, post), /connector/);
  page.commit({ t: "routine.write", rid, kind: "agent", name: "Triage", schedule: { kind: "manual" }, flow, generation: 1 });
  page.commit({ t: "routine.ok", rid, v: 1, use: true });
  let count = 0;
  let body: Exchange;
  const ask = (p: number) => async (_r, _c, connector: string, question: string, input: unknown) => {
    count++;
    assert.equal(connector, "jev");
    assert.equal(question, start.prompt);
    assert.equal(input, "invoice");
    return { connector, model: "test", usd: 0.001, how: "native" as const, answers: { match: { type: "yes_no" as const, p, yes: p > 0.5 } } };
  };
  const execute = async () => { throw Error("Unexpected write"); };
  for (const p of [0.9, 0.1]) {
    const r = launch();
    const save = await perform(db, r, "", execute, undefined, async (b) => {
      body = structuredClone(b);
      return askDecision(host(), b, ask(p));
    });
    assert.ok(save());
    assert.equal(r.visits[0].decision.usd, 0.001);
    assert.equal(r.visits[0].output, p > 0.5);
    if (p > 0.5) {
      assert.equal(r.stage, "review");
      (await perform(db, r, "", execute))();
      assert.equal(r.status, "waiting");
    } else assert.equal(r.status, "succeeded");
    page.close();
    page = open();
    assert.equal((await askDecision(host(), body, ask(1 - p))).decision.yes, p > 0.5);
    assert.equal((await askDecision(host(), { ...body, decide: { input: "different" } }, ask(1))).status, 409);
  }
  assert.equal(count, 2);
  console.log("PASS  a pinned connector chooses one route, preserves human approval and replays a lost reply without billing twice");
  for (const [kind, failure] of [
    ["timed out", () => new Promise<never>(() => {})],
    ["refused", async () => { throw Error("refused"); }],
    ["over budget", async () => { throw Error("over budget"); }],
    ["clear answer", ask(0.5)],
  ] as const) {
    const r = launch();
    await assert.rejects(perform(db, r, "", execute, undefined, (b) => askDecision(host(), b, failure, 10)), new RegExp(kind));
    assert.equal(r.visits[0].edge, undefined);
    assert.equal(r.visits[0].output, undefined);
    assert.equal(r.stage, "first");
    assert.ok(page.state.routine_runs.at(-1).decisions["0"].error);
  }
  console.log("PASS  timeout, refusal, exhausted budget and uncertain answers never select No or reach a write");
} finally {
  machine.close();
  page.close();
}
