#!/usr/bin/env node
// A pipeline that starts on a schedule, on the machine that keeps the schedule: what turns one on, what starts and when,
// and what doesn't. The clock is the test's, and `tick` is what the machine does every few seconds.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";
import { createGate } from "../plugin/cli/gate.ts";
import type { Start } from "../plugin/cli/pipelines/engine.ts";
import { createPipelines } from "../plugin/cli/pipelines/runner.ts";
import type { LaunchOp, SessionOp } from "../plugin/shared/ops.ts";
import type { Pipeline, PipelineSummary } from "../plugin/shared/pipelines.ts";
import { applyLaunch } from "../plugin/shared/reducers/launches.ts";
import { applySession } from "../plugin/shared/reducers/sessions.ts";
import { Storage } from "../plugin/shared/storage.ts";
import type { DatabaseSync } from "../plugin/shared/storage/sqlite.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import { emptyState } from "../plugin/shared/store.ts";
import { makePasskey } from "./fake-passkey.ts";
import { digest, imported, runsOn } from "./harness-pipelines.ts";
import { createNews, type NewsHost } from "../server/news.ts";

const FRIDAY = "2026-12-25T09:00:00.000Z", MONDAY = "2026-12-28T09:00:00.000Z", TUESDAY = "2026-12-29T09:00:00.000Z", WEDNESDAY = "2026-12-30T09:00:00.000Z";
const at = (iso: string) => mock.timers.setTime(Date.parse(iso));
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-24T12:00:00Z") });

const db = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-schedules-")), "machine.db");
function machine(file = db()) {
  const root = path.join(path.dirname(file), "sample");
  fs.mkdirSync(root);
  let storage = new Storage(file);
  const state = emptyState();
  Object.assign(state.agents, { codex: { id: "codex", name: "Codex", kind: "codex" }, claude: { id: "claude", name: "Claude", kind: "claude-code" } });
  const started: Record<string, any>[] = [];
  const wrong = { start: "" };
  let permit = async (_: Start, __: string): Promise<{ error: string } | null> => null;
  let changes = 0;
  const runner = () => createPipelines({
    ...runsOn(state), state, storage, going: () => false, notice: () => {}, withdraw: () => {}, stop: async () => ({}), deliver: async () => ({}),
    permit: (a, by) => permit(a, by),
    changed: () => { changes++; },
    start: async (args) => {
      started.push(args);
      applyLaunch(state, { t: "launch.add", lid: args.lid, agent: args.agent, root, prompt: args.prompt, mode: "plan" } as LaunchOp, new Date().toISOString());
      return wrong.start ? { error: wrong.start } : {};
    },
  });
  let api = runner();
  // What its owner signs on the page: the schedules `on` start this version from now on, and no other of the pipeline's
  // does. With none of a version they're only turned off.
  const sign = (definition: Pipeline | null, v = 1, on = ["morning"], more: Partial<Start> = {}) =>
    api.command({ action: "schedule", id: randomUUID(), version: 0, root, workspace: "app", pipeline: "digest", v, on, agent: "codex", ...(definition ? { definition } : {}), ...more }, "owner");
  const runs = (status?: string) => storage.use(PipelineHistory).list(root, "", status).runs;
  const answer = async (action: "approve" | "stop", { id, version, agent }: PipelineSummary) => {
    await api.command({ action, id, version, agent, root, workspace: "app", answer: "Yes" }, "owner");
  };
  const reopen = () => {
    storage.close();
    storage = new Storage(file);
    api = runner();
    api.reconcile(true);
  };
  return {
    root, state, started, wrong, sign, runs, reopen,
    // As the page hears of it, and as it's kept.
    on: (automation = "morning") => api.on().find((s) => s.automation === automation),
    kept: () => storage.use(PipelineHistory).schedules(),
    history: () => storage.use(PipelineHistory).history().runs.map((x) => x.s),
    run: () => storage.use(PipelineHistory).get(runs()[0].id),
    api: () => api, changes: () => changes,
    allow: (f: typeof permit) => { permit = f; },
    tick: () => api.tick(),
    // The thread of the newest start does its one step, which leaves the run waiting on its owner.
    report() {
      const { lid, agent } = started.at(-1);
      const post = `codex-${started.length}`;
      const say = (op: object) => applySession(state, op as SessionOp, { now: new Date().toISOString(), seq: 1, outbox: true, warm: () => {}, filePath: (f: string) => f });
      say({ t: "session.hello", proc: post, agent, label: post, session_id: post, launch: lid });
      say({ t: "session.status", post, state: "working", turn: "start" });
      api.reconcile();
      const [{ id, version, stage }] = runs("running");
      api.step(post, { run: id, version, stage, status: "done", result: "Nothing new" });
      assert.deepEqual(runs("waiting").map((r) => r.id), [id]);
    },
    async approve() {
      await answer("approve", runs("waiting")[0]);
      assert.deepEqual(runs("waiting"), []);
    },
    stop: () => answer("stop", runs("running")[0]),
  };
}

const daily = await imported(digest());
const m = machine();
at(FRIDAY);
await m.tick();
assert.deepEqual([m.runs(), m.api().on(), m.api().failing()], [[], [], []]);
await assert.rejects(m.sign(daily, 1, ["morning"], { agent: "claude" }), /Gather is for Codex, not Claude\./);
await assert.rejects(m.sign(daily, 1, ["evening"]), /^Error: Daily digest has no such schedule\.$/);
await assert.rejects(m.sign(daily, 1, ["morning"], { workspace: "" }), /Invalid/);
await assert.rejects(m.sign({ ...daily, graph: { ...daily.graph, start: [{ stage: "gone" }] } }), /start is gone, which isn't a step/);
const picky = { ...daily, automations: [{ ...daily.automations[0], needs: ["Worker overrides"] }] };
await assert.rejects(m.sign(picky), /^Error: The schedule needs Worker overrides\.$/);
assert.deepEqual(m.kept(), [], "nothing is on after any of them");
await m.sign(daily);
assert.deepEqual(m.on(), { pipeline: "digest", v: 1, root: m.root, automation: "morning", crons: ["0 9 * * 1-5"], next: MONDAY });
at("2026-12-28T08:59:59.999Z");
await m.tick();
assert.equal(m.started.length, 0);
at(MONDAY);
await Promise.all([m.tick(), m.tick()]);
await m.tick();
assert.equal(m.started.length, 1, "one start, however often the machine looks");
const [run] = m.runs();
assert.deepEqual([run.automation, run.input, run.agent, run.status, run.pipeline, run.v, run.path, run.revision], ["morning", "What changed since yesterday? Go slow.", "codex", "running", "digest", 1, undefined, undefined]);
assert.deepEqual([m.on().last, m.on().next], [{ at: MONDAY, run: run.id }, TUESDAY]);
console.log("PASS  one that's on starts a run of the version its owner signed when it's due, once");

at(TUESDAY);
await m.tick();
assert.equal(m.started.length, 1);
assert.deepEqual(m.on().last, { at: TUESDAY, run: run.id, skipped: true });
assert.deepEqual(m.history().filter((r) => r.noStart).map((r) => [r.started, r.status]), [[TUESDAY, "skipped"]]);
assert.deepEqual(m.api().failing(), []);
at(MONDAY); // End the fake turn inside the worker's deadline.
m.report();
await m.approve();
at(WEDNESDAY);
await m.tick();
assert.equal(m.started.length, 2);
m.report();
await m.approve();
console.log("PASS  a start is skipped while the run before is working");
assert.equal(m.history().filter((r) => r.noStart).length, 1, "Later starts retain the earlier skip in Runs");

at("2027-01-04T07:00:00.000Z"); // Monday: Thursday's and Friday's went by with the machine off
m.reopen();
await m.tick();
await m.tick();
assert.equal(m.started.length, 3);
assert.equal(m.on().next, "2027-01-04T09:00:00.000Z");
m.report();
await m.approve();
fs.renameSync(m.root, m.root + "-away");
at("2027-01-04T09:30:00.000Z");
await m.tick();
const told = m.changes();
await m.tick();
assert.deepEqual([m.started.length, m.changes(), m.api().failing().map((s) => s.last)], [3, told, [{ at: "2027-01-04T09:00:00.000Z", error: `No folder at ${m.root}.` }]], "a folder that isn't there is told once");
fs.renameSync(m.root + "-away", m.root);
await m.tick();
assert.equal(m.started.length, 4, "a drive that's back starts what waited for it");
assert.deepEqual(m.api().failing(), []);
m.report();
await m.approve();
console.log("PASS  what came due while the machine was off, or its folder away, starts once");

// What it starts changes as its owner signs another version, and with that its times.
const ran = () => m.started.length;
const french = await imported(digest("30 7 * * *", "example", "sample", { "workers/writer/worker.md": "---\nworkerRole: foreman\n---\nYou write in French." }));
assert.equal(m.on().next, "2027-01-05T09:00:00.000Z");
await m.sign(french, 2);
assert.deepEqual([m.on().v, m.on().next, m.on().last.at], [2, "2027-01-05T07:30:00.000Z", "2027-01-04T09:00:00.000Z"], "an earlier time counts from now, and the last start is still known");
at("2027-01-05T07:30:00.000Z");
await m.tick();
assert.deepEqual([ran(), m.run().v, m.run().definition.team[0].instructions], [5, 2, "You write in French."]);
m.report();
await m.approve();
const files = digest("0 9 * * *");
const fast = await imported({ ...files, "automations/morning/automation.md": files["automations/morning/automation.md"].replace("Go slow.", "Go fast.") });
await m.sign(fast, 3);
at("2027-01-05T09:00:00.000Z");
await m.tick();
assert.deepEqual([ran(), m.run().v, m.run().input], [6, 3, "What changed since yesterday? Go fast."]);
m.report();
await m.approve();
const pair = await imported({
  ...files, "factory.yaml": files["factory.yaml"].replace("      to: end\n", "      to: check\n    check: { worker: checker, prompt: Doubt., to: end }\n"),
  "workers/checker/worker.md": "---\nharness: { type: claude-code, model: \"\" }\n---\nYou doubt.",
});
await assert.rejects(m.sign(pair, 4), /A step of Daily digest has no agent/);
assert.equal(m.on().v, 3, "one that can't be started leaves the one before on");
const picks = { gather: "codex", check: "claude" };
await m.sign(pair, 4, ["morning"], { picks });
at("2027-01-06T09:00:00.000Z");
await m.tick();
assert.deepEqual([ran(), m.run().v, m.run().agents], [7, 4, picks]);
await m.stop();
// The older one again.
await m.sign(fast, 3);
at("2027-01-07T09:00:00.000Z");
await m.tick();
assert.deepEqual([ran(), m.run().v, m.run().agents], [8, 3, { gather: "codex" }]);
m.report();
await m.approve();
console.log("PASS  a schedule starts the version its owner signed last, an older one too");

// Signed as a start is due: it still happens, unless its time is another now.
at("2027-01-08T09:00:00.000Z");
await m.sign(french, 5, ["morning"]);
assert.equal(m.on().next, "2027-01-09T07:30:00.000Z");
await m.tick();
assert.equal(ran(), 8, "a start that was moved as it came due waits for its new time");
await m.sign(fast, 6);
at("2027-01-09T09:00:00.000Z");
await m.sign({ ...fast, automations: [{ ...fast.automations[0], crons: ["0 9,17 * * *"] }] }, 7);
await m.tick();
assert.deepEqual([ran(), m.run().v, m.on().next], [9, 7, "2027-01-09T17:00:00.000Z"]);
m.report();
await m.approve();

// Two of them, and one that goes off.
const more = await imported(digest("0 9 * * *", "example", "sample", { "automations/weekly/automation.md": "---\ntriggers: [{ provider: schedule, event: cron_fired, schedule: { cron: \"0 12 * * 0\" } }]\n---\nAll week." }));
await m.sign(more, 8, ["morning", "weekly"]);
await m.sign(null, 9, ["weekly"], { agent: "pipeline" });
assert.deepEqual(m.api().on().map((s) => [s.automation, s.v]), [["weekly", 8]], "the other stays as it was signed, for nobody named the agents of another version");
await m.sign(null, 9, ["morning"], { agent: "pipeline" });
assert.deepEqual(m.api().on(), [], "nor is one turned on without a version");
await m.sign(fast, 9);
at("2027-01-10T09:00:00.000Z");
await m.tick();
assert.equal(ran(), 10);
m.report();
await m.approve();
console.log("PASS  one of two turned off, and a time that changes as a start is due");

// One that can't start says so at the first start that wasn't.
const stuck = () => m.api().failing().map((s) => ({ name: s.name, agent: s.agent, ...s.last }));
await m.sign(pair, 10, ["morning"], { picks });
m.state.agents.claude.gone = true;
at("2027-01-11T09:00:00.000Z");
await m.tick();
assert.deepEqual([ran(), stuck()], [10, [{ name: "Daily digest", agent: "codex", at: "2027-01-11T09:00:00.000Z", error: "Claude isn't active on this machine." }]]);
assert.deepEqual(m.on().last, { at: "2027-01-11T09:00:00.000Z", error: "Claude isn't active on this machine." });
// Nor does another Claude take that one's step, once the machine has forgotten the one that had it.
delete m.state.agents.claude;
Object.assign(m.state.agents, { work: { id: "work", name: "Claude Work", kind: "claude-code" } });
for (const day of ["12", "13", "14"]) {
  at(`2027-01-${day}T09:00:00.000Z`);
  await m.tick();
}
assert.deepEqual([ran(), stuck()], [10, [{ name: "Daily digest", agent: "codex", at: "2027-01-12T09:00:00.000Z", error: "The agent of Check isn't on this machine any more." }]], "the same trouble is told of once");
await m.sign(pair, 10, ["morning"], { picks: { ...picks, check: "work" } });
assert.deepEqual([stuck(), m.on().last], [[], undefined]);
at("2027-01-15T09:00:00.000Z");
await m.tick();
assert.deepEqual([ran(), m.run().agents], [11, { gather: "codex", check: "work" }]);
await m.stop();
console.log("PASS  one whose agent is gone starts nothing, says why once, and goes on once it's signed for another");

await m.sign(daily, 11);
m.allow(async (a, by) => {
  assert.deepEqual([a.action, a.agent, a.workspace, a.pipeline, a.v, by], ["run", "codex", "app", "digest", 11, "owner"]);
  return { error: "this machine has turned off post commands" };
});
at("2027-01-18T09:00:00.000Z");
await m.tick();
assert.equal(ran(), 11);
assert.equal(m.api().failing()[0].last.error, "This machine has turned off post commands");
// Waiting for an OK there when its owner turns it off.
let answer: (v: null) => void;
m.allow(() => new Promise((resolve) => { answer = resolve; }));
at("2027-01-19T09:00:00.000Z");
const waiting = m.tick();
while (!answer) await new Promise((resolve) => setTimeout(resolve, 20));
await m.tick();
await m.sign(null, 11, []);
answer(null);
await waiting;
assert.deepEqual([ran(), m.on(), m.api().failing()], [11, undefined, []]);
console.log("PASS  the machine's own rules stop a start, and one turned off while it waits never starts");

await m.sign(daily, 11);
at("2027-01-20T09:00:00.000Z");
answer = null;
void m.tick();
while (!answer) await new Promise((resolve) => setTimeout(resolve, 20));
m.reopen();
m.allow(async () => null);
await m.tick();
assert.equal(ran(), 11);
assert.deepEqual(m.api().failing().map((s) => s.last), [{ at: "2027-01-20T09:00:00.000Z", error: "The start was interrupted." }]);
at("2027-01-21T09:00:00.000Z");
m.wrong.start = "Codex is signed out.";
await m.tick();
const [lost] = m.runs();
assert.equal(lost.status, "failed");
assert.deepEqual([m.api().failing(), m.state.sessions[lost.id].failed.text], [[], "Gather: Codex is signed out."], "one that did start says so on its thread");
m.wrong.start = "";
await m.api().command({ action: "retry", id: lost.id, version: lost.version, root: m.root, workspace: "app", agent: "codex" }, "owner");
assert.equal(m.state.sessions[lost.id].failed, null);
m.report();
await m.approve();
console.log("PASS  a start that was cut short, or had no agent, says so");

m.api().forget("workspace", "other");
m.api().forget("pipeline", "other");
assert.ok(m.on());
m.api().forget("workspace", "app");
assert.ok(m.on(), "it's the pipeline's, which another workspace has by then");
m.api().forget("pipeline", "digest");
const before = m.changes();
const last = ran();
at("2027-01-22T09:00:00.000Z");
await m.tick();
assert.deepEqual([m.on(), ran(), m.changes()], [undefined, last, before]);
console.log("PASS  a pipeline that's deleted takes its schedules along");

// A start waits for an OK here, and meanwhile its owner turns the schedule on again.
const twice = machine();
let ok: (v: null) => void;
twice.allow(() => new Promise((resolve) => { ok = resolve; }));
at("2027-03-01T08:00:00.000Z");
await twice.sign(daily);
at("2027-03-01T09:00:00.000Z");
const held = twice.tick();
while (!ok) await new Promise((resolve) => setTimeout(resolve, 20));
at("2027-03-01T09:01:00.000Z");
await twice.sign(daily, 2);
assert.deepEqual([twice.on().v, twice.on().next], [2, "2027-03-02T09:00:00.000Z"]);
ok(null);
await held;
twice.reopen();
assert.deepEqual([twice.started.length, twice.api().failing().map((s) => s.last)], [0, [{ at: "2027-03-01T09:00:00.000Z", error: "The schedule was turned on again first." }]]);
twice.allow(async () => null);
at("2027-03-02T09:00:00.000Z");
await twice.tick();
assert.deepEqual([twice.started.length, twice.runs()[0].v, twice.api().failing()], [1, 2, []]);
console.log("PASS  a start that's overtaken by turning the schedule on again says so");

// A run that failed is retried after the next start was refused, so it's no longer the last one.
const again = () => twice.api().command({ action: "retry", id: twice.runs()[0].id, version: twice.runs()[0].version, root: twice.root, workspace: "app", agent: "codex" }, "owner");
at("2027-03-02T09:04:00.000Z");
twice.api().reconcile();
assert.equal(twice.runs()[0].status, "failed");
twice.allow(async () => ({ error: "this machine has turned off post commands" }));
at("2027-03-03T09:00:00.000Z");
await twice.tick();
twice.allow(async () => null);
await again();
twice.report();
at("2027-03-04T09:00:00.000Z");
await twice.tick();
assert.deepEqual([twice.runs().length, twice.on().last], [2, { at: "2027-03-04T09:00:00.000Z", run: twice.runs("running")[0].id }]);
twice.report();
await twice.sign(null, 2, []);
await twice.sign(daily, 2);
at("2027-03-05T09:00:00.000Z");
await twice.tick();
assert.equal(twice.runs().length, 3, "also once the schedule is turned off and on");
twice.report();
await twice.approve();
console.log("PASS  waiting runs of the same schedule can be replaced after retry or reactivation");

// The clock is a year ahead as the machine wakes, then right again.
at("2028-03-06T12:00:00.000Z");
await twice.tick();
assert.equal(twice.runs().length, 4);
twice.report();
await twice.approve();
at("2027-03-05T12:00:00.000Z");
await twice.tick();
assert.equal(twice.on().next, "2027-03-08T09:00:00.000Z");
at("2027-03-08T09:00:05.000Z");
await twice.tick();
assert.equal(twice.runs().length, 5);
twice.report();
await twice.approve();
at("2027-03-08T08:00:00.000Z");
await twice.tick();
at("2027-03-08T09:00:05.000Z");
await twice.tick();
assert.deepEqual([twice.runs().length, twice.on().next], [5, "2027-03-09T09:00:00.000Z"], "a clock set back an hour starts nothing twice");
console.log("PASS  a clock that was wrong for a while neither silences a schedule nor starts it twice");

// One turned on before agentbook kept pipelines, when it started whatever was in the repository: this machine has nothing
// of it that its owner signed.
class Before {
  static id = PipelineHistory.id;
  static schema = PipelineHistory.schema.slice(0, 3);
  db: DatabaseSync;
  constructor(db: DatabaseSync) {
    this.db = db;
  }
}
const FILE = ".agents/pipelines/digest/factory.yaml";
const file = db();
const older = new Storage(file);
const keep = older.use(Before).db.prepare("insert into pipeline_schedules(root, path, automation, workspace, data) values (?, ?, ?, ?, ?)");
const row = { id: "old", workspace: "app", name: "Daily digest", crons: ["0 9 * * 1-5"], input: "Hello", agent: "codex", agents: { gather: "codex" }, by: "owner", since: FRIDAY, next: "2027-03-10T09:00:00.000Z" };
const where = path.join(path.dirname(file), "sample");
// How the last start of each went, before the update.
const ended = { morning: undefined, evening: { at: FRIDAY, error: "The workflow changed. Turn the schedule off and on again." }, night: { at: FRIDAY, run: "long-gone", error: "Codex stopped without a result." } };
for (const [automation, last] of Object.entries(ended)) keep.run(where, FILE, automation, "app", JSON.stringify({ ...row, id: automation, automation, root: where, path: FILE, last }));
older.close();
at("2027-03-10T08:00:00.000Z");
const old = machine(file);
old.reopen();
const says = () => old.api().failing().map((s) => [s.pipeline, s.automation, s.name, s.last]);
const why = { at: "2027-03-10T08:00:00.000Z", error: "Import the pipeline, then turn the schedule on again." };
assert.deepEqual(says(), ["morning", "evening", "night"].map((x) => [FILE, x, "Daily digest", why]), "whatever its last start came to");
at("2027-03-11T09:00:00.000Z");
await old.tick();
old.reopen();
assert.deepEqual([old.started, old.api().on(), says().map((s) => s.at(-1))], [[], [], [why, why, why]], "it starts nothing, and says so once");
await old.sign(daily, 1, ["morning"], { path: FILE });
assert.deepEqual([says(), old.kept().map((s) => [s.pipeline, s.automation, s.v])], [[], [["digest", "morning", 1]]], "the same one, once it was imported from there, takes its place");
await old.sign(null, 1, [], { path: FILE });
assert.deepEqual(old.kept(), []);
// Its workspace is deleted, with another of the same repository going on: only what was turned on since stays.
const gone = db();
const oldest = new Storage(gone);
oldest.use(Before).db.prepare("insert into pipeline_schedules(root, path, automation, workspace, data) values (?, ?, ?, ?, ?)").run("/elsewhere", FILE, "morning", "app", JSON.stringify({ ...row, automation: "morning", root: "/elsewhere", path: FILE }));
oldest.close();
const mixed = machine(gone);
await mixed.sign(daily);
mixed.api().forget("workspace", "app");
assert.deepEqual(mixed.kept().map((s) => s.pipeline), ["digest"]);
console.log("PASS  one from before agentbook kept pipelines says to import that, and starts nothing");

// Who does a step is signed with the version, and so is what a step may do.
const full = machine();
Object.assign(full.state.agents, { spare: { id: "spare", name: "Codex Two", kind: "codex" } });
at("2027-03-10T08:00:00.000Z");
await full.sign(await imported({ ...digest(), "workers/writer/worker.md": "---\nworkerRole: foreman\nx-agentbook-mode: full\n---\nYou write." }), 1, ["morning"], { agent: "spare", picks: { gather: "spare" } });
at("2027-03-10T09:00:00.000Z");
await full.tick();
assert.deepEqual(full.started.map((s) => [s.agent, s.mode, s.locked]), [["spare", "full", true]]);
console.log("PASS  a schedule's runs have the agents and the access their owner signed");

// Fresh approval every half hour. A refused start and a decision made during a
// permission prompt must both leave the original decision in control.
{
  const b = machine();
  const quick = { ...daily, automations: [{ ...daily.automations[0], crons: ["*/30 * * * *"] }] };
  const notices: ReturnType<NewsHost["newsOf"]> = [];
  const news = createNews({
    ownerOf: () => ({ id: "owner" }), idOf: (_, id) => id, quiet: () => true, newsOf: () => notices,
    commit: ({ items }) => notices.push(...items.map((x) => ({ ...x, at: new Date().toISOString() }))),
  });
  const device = { store: { state: b.state } } as Parameters<typeof news.hear>[0];
  const hear = (post: string) => news.hear(device, { t: "session.pipeline", post });
  const half = (n: number) => at(new Date(Date.parse("2027-03-11T00:00:00Z") + n * 1800e3).toISOString());
  half(-1);
  await b.sign(quick);
  half(0);
  await b.tick();
  b.report();
  for (let n = 1; n <= 16; n++) {
    const [old] = b.runs("waiting");
    half(n);
    await Promise.all([b.tick(), b.tick()]);
    const [next] = b.runs("running");
    assert.equal(next.replaces, old.id);
    assert.equal(b.runs("replaced").find((r) => r.id === old.id).replacedBy, next.id);
    assert.equal(b.state.questions.some((q) => q.post === old.id && !q.answered), false);
    assert.equal(b.state.sessions[next.id].pipeline.replaces, old.id);
    // A replayed admission or a repeated update on a muted run is still one alert.
    hear(next.id);
    hear(next.id);
    assert.equal(notices.length, n);
    assert.equal(notices.at(-1).post, next.id);
    assert.equal(notices.at(-1).key, `replaced|${old.id}|${next.id}`);
    assert.equal(notices.at(-1).text, "A new run replaced a waiting approval.");
    await assert.rejects(b.api().command({ action: "approve", root: b.root, id: old.id, version: old.version, workspace: "app", agent: old.agent }, "owner"), /newer run/);
    b.report();
    hear(next.id);
    assert.equal(notices.length, n);
    if (n === 8) b.reopen();
  }
  assert.equal(b.runs("replaced").length, 16);
  assert.equal(b.started.length, 17);
  const [old] = b.runs("waiting");
  b.allow(async () => ({ error: "refused" }));
  half(17);
  await b.tick();
  assert.equal(b.on().last.error, "Refused");
  assert.deepEqual(b.runs("waiting"), [old]);
  b.allow(async () => { await b.approve(); return null; });
  half(18);
  await b.tick();
  assert.equal(b.on().last.skipped, true);
  assert.equal(b.runs("succeeded")[0].id, old.id);
  assert.equal(notices.length, 16);
  assert.equal(b.started.length, 17);
  console.log("PASS  16 replacements in eight hours, then a refusal and an approval that wins during admission");
}

// The machine's gate, with its owner's passkey: turning one on is signed, and
// each start after that is held to everything but a signature.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-gate-"));
const settings = (more: object = {}) => {
  fs.mkdirSync(path.join(home, "cli"), { recursive: true });
  fs.writeFileSync(path.join(home, "cli", "gate.json"), JSON.stringify({ owner: "owner", folders: [m.root], starts_per_hour: 2, keys: [makePasskey(-7, "owner").record], origin: "https://hub.example", rp_id: "hub.example", ...more }));
  return createGate({ home });
};
let count = 0;
const ask = (gate: ReturnType<typeof createGate>, { by = "owner", kind = "post.pipeline", scheduled = true, ...args }: Record<string, unknown> = {}) => gate.check({
  cid: `c${count++}`, kind, by, at: new Date().toISOString(),
  args: kind === "post.pipeline" ? { action: "run", id: `run-${String(count).padStart(16, "0")}`, version: 0, root: m.root, workspace: "app", pipeline: "digest", v: 1, definition: daily, agent: "codex", input: `Run ${count}`, ...args } : args,
}, { scheduled: scheduled as boolean });
const gate = settings();
for (const action of ["run", "schedule"]) assert.match((await ask(gate, { action, scheduled: false })).error, /isn't signed/);
assert.equal(await ask(gate), null);
assert.match((await ask(gate, { action: "approve", answer: "Yes" })).error, /only a pipeline starts/);
assert.match((await ask(gate, { kind: "post.deliver", post: "p", text: "Hello" })).error, /only a pipeline starts/);
assert.match((await ask(gate, { by: "mallory" })).error, /isn't this machine's owner/);
assert.match((await ask(gate, { root: os.homedir() })).error, /outside the folders/);
assert.equal(await ask(gate), null);
assert.match((await ask(gate)).error, /schedules here started 2 threads in the last hour/);
const closed = settings({ commands: { post: false } });
assert.match((await ask(closed)).error, /turned off post commands/);
const own = settings({ keys: [] });
for (const scheduled of [true, true, false, false]) assert.equal(await ask(own, { scheduled }), null, "a schedule's starts don't use up its owner's");
assert.match((await ask(own, { scheduled: false })).error, /2 new threads an hour/);
const both = settings({ keys: [], starts_per_hour: 9 });
for (const scheduled of [true, true, false]) assert.equal(await ask(both, { scheduled, input: "What changed?" }), null, "two schedules due at once can ask for the same");
assert.match((await ask(both, { scheduled: false, input: "What changed?" })).error, /twice in a row/);
console.log("PASS  a schedule is turned on with a signature, and its starts keep to the machine's other rules");
