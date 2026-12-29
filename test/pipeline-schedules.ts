#!/usr/bin/env node
// A workflow that starts on a schedule, on the machine that keeps the schedule:
// what turns one on, what starts and when, and what doesn't. The clock is the
// test's, and `tick` is what the machine does every few seconds.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";
import { createGate } from "../plugin/cli/gate.ts";
import type { Start } from "../plugin/cli/pipelines/engine.ts";
import { createPipelines } from "../plugin/cli/pipelines/runner.ts";
import type { Draft } from "../plugin/shared/pipeline-draft.ts";
import { draftOf } from "../plugin/shared/pipeline-draft.ts";
import type { LaunchOp, SessionOp } from "../plugin/shared/ops.ts";
import type { Pipeline, PipelineCatalog, PipelineSchedule, PipelineSummary } from "../plugin/shared/pipelines.ts";
import { applyLaunch } from "../plugin/shared/reducers/launches.ts";
import { applySession } from "../plugin/shared/reducers/sessions.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import { emptyState } from "../plugin/shared/store.ts";
import { makePasskey } from "./fake-passkey.ts";
import { commitFactory, digest, runsOn } from "./harness-pipelines.ts";

const FILE = ".agents/pipelines/digest/factory.yaml";
const FRIDAY = "2026-12-25T09:00:00.000Z", MONDAY = "2026-12-28T09:00:00.000Z", TUESDAY = "2026-12-29T09:00:00.000Z", WEDNESDAY = "2026-12-30T09:00:00.000Z";
const at = (iso: string) => mock.timers.setTime(Date.parse(iso));
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-24T12:00:00Z") });

function machine() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-schedules-"));
  const root = path.join(home, "sample");
  const commit = (files: Record<string, string> = digest()) => commitFactory(root, "digest", files);
  const git = commit();
  let storage = new Storage(path.join(home, "machine.db"));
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
  const revision = () => String(git("rev-parse", "HEAD")).trim();
  const turn = (action: "schedule" | "unschedule", more: Partial<Start> = {}) =>
    api.command({ action, id: "morning", version: 0, root, workspace: "app", path: FILE, revision: revision(), agent: "codex", ...more }, "owner");
  const view = (args: object) => api.read({ root, workspace: "app", ...args } as Parameters<typeof api.read>[0]) as Promise<any>;
  const read = async () => {
    const { definition, schedules } = await view({ view: "definition", path: FILE }) as { definition: Pipeline; schedules: Record<string, PipelineSchedule> };
    return { definition, schedule: schedules.morning };
  };
  const catalog = async () => await view({ view: "catalog" }) as PipelineCatalog;
  const runs = (status?: string) => storage.use(PipelineHistory).list(root, "app", "", status).runs;
  const answer = async (action: "approve" | "stop", { id, version, revision, agent }: PipelineSummary) => {
    await api.command({ action, id, version, revision, agent, root, workspace: "app", path: FILE, answer: "Yes" }, "owner");
  };
  const reopen = () => {
    storage.close();
    storage = new Storage(path.join(home, "machine.db"));
    api = runner();
    api.reconcile(true);
  };
  return {
    root, state, git, commit, started, wrong, revision, turn, view, read, catalog, runs, reopen,
    run: () => storage.use(PipelineHistory).get(runs()[0].id),
    kept: () => storage.use(PipelineHistory).schedules()[0],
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

// A workflow that changes files starts only as its owner turned it on, or saved it since.
{
  const w = machine();
  const works = (more: Record<string, string> = {}) => ({ ...digest(), "workers/writer/worker.md": "---\nworkerRole: foreman\nx-agentbook-mode: auto\n---\nYou write.", ...more });
  const done = async () => { w.report(); await w.approve(); };
  const why = () => w.api().failing().map((s) => s.last.error);
  const again = "The pipeline changes files and has a new version. Turn the schedule off and on again.";
  await w.turn("schedule");
  at(MONDAY);
  await w.tick();
  assert.equal(w.started.length, 1);
  await done();
  // What was turned on only read. Now a step changes files.
  w.commit(works());
  at(TUESDAY);
  await w.tick();
  assert.deepEqual([w.started.length, why()], [1, [again]]);
  await w.turn("unschedule");
  await w.turn("schedule");
  at(WEDNESDAY);
  await w.tick();
  assert.deepEqual([w.started.length, w.started[1].mode, w.started[1].locked, why()], [2, "auto", true, []]);
  await done();
  w.commit(works({ "workers/writer/worker.md": works()["workers/writer/worker.md"] + " Then post it." }));
  at("2026-12-31T09:00:00.000Z");
  await w.tick();
  assert.deepEqual([w.started.length, why()], [2, [again]], "someone's commit isn't the owner's word");
  await w.turn("unschedule");
  await w.turn("schedule");
  // Their own Save is.
  const { definition } = await w.read();
  await w.api().command({ action: "save", id: "save", version: 0, root: w.root, workspace: "app", path: FILE, revision: "", agent: "", draft: { ...draftOf(definition), name: "Digest" }, digest: definition.digest } as Start, "owner");
  at("2027-01-01T09:00:00.000Z");
  await w.tick();
  assert.deepEqual([w.started.length, why()], [3, []]);
  console.log("PASS  a schedule of a workflow that changes files stops at a version its owner hasn't turned on or saved");
}

mock.timers.setTime(Date.parse("2026-12-24T12:00:00Z"));
const m = machine();
at(FRIDAY);
await m.tick();
assert.equal(m.runs().length, 0);
const first = await m.read();
assert.deepEqual(first.definition.automations, [{
  id: "morning", name: "Every morning", file: "automations/morning/automation.md",
  crons: ["0 9 * * 1-5"], input: "What changed since yesterday? Go slow.", needs: [],
}]);
assert.equal(first.schedule, undefined);
console.log("PASS  a schedule in the repository starts nothing until its owner turns it on");

await assert.rejects(m.turn("schedule", { revision: "0".repeat(40) }), /changed|commit|revision/i);
await assert.rejects(m.turn("schedule", { agent: "claude" }), /Gather is for Codex, not Claude\./);
await assert.rejects(m.turn("schedule", { id: "evening" }), /The schedule isn.t in the newest commit/);
await assert.rejects(m.turn("schedule", { workspace: "" }), /Invalid/);
assert.deepEqual(await m.turn("schedule"), { id: "morning" });
const on = await m.read();
assert.deepEqual(on.schedule, { crons: ["0 9 * * 1-5"], agents: { gather: "codex" }, next: MONDAY, last: undefined });
const catalog = await m.catalog();
assert.deepEqual(catalog.pipelines.map((p) => p.crons), [["0 9 * * 1-5"]]);
assert.ok(!("automations" in catalog.pipelines[0]));
assert.deepEqual([catalog.pipelines[0].steps?.map((s) => s.agent), catalog.pipelines[0].last], [["codex"], undefined]);
at("2026-12-28T08:59:59.999Z");
await m.tick();
assert.equal(m.started.length, 0);
at(MONDAY);
await Promise.all([m.tick(), m.tick()]);
await m.tick();
assert.equal(m.started.length, 1, "one start, however often the machine looks");
const [run] = m.runs();
assert.deepEqual((({ id, status }) => [id, status])((await m.catalog()).pipelines[0].last!), [run.id, "running"], "the list says how the newest run goes");
assert.deepEqual([run.automation, run.input, run.agent, run.status, run.revision], ["morning", "What changed since yesterday? Go slow.", "codex", "running", m.revision()]);
assert.deepEqual((await m.read()).schedule.last, { at: MONDAY, run: run.id });
assert.equal((await m.read()).schedule.next, TUESDAY);
m.report();
console.log("PASS  one that's on starts a run when it's due, once");

at(TUESDAY);
await m.tick();
assert.equal(m.started.length, 1);
assert.deepEqual((await m.read()).schedule.last, { at: TUESDAY, run: run.id, skipped: true });
assert.deepEqual(m.api().failing(), []);
await m.approve();
at(WEDNESDAY);
await m.tick();
assert.equal(m.started.length, 2);
m.report();
await m.approve();
console.log("PASS  a start is skipped while the run before still waits on its owner");

at("2027-01-04T07:00:00.000Z"); // Monday: Thursday's and Friday's went by with the machine off
m.reopen();
await m.tick();
await m.tick();
assert.equal(m.started.length, 3);
assert.equal((await m.read()).schedule.next, "2027-01-04T09:00:00.000Z");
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

// What the workflow is comes from the commit the checkout has as a start is due, whoever made that.
const worker = (says: string, more = "") => ({ "workers/writer/worker.md": `---\nworkerRole: foreman\n${more}---\n${says}` });
const ran = () => m.started.length;
const next = async () => (await m.read()).schedule.next;
fs.writeFileSync(path.join(m.root, "README.md"), "Not the workflow's");
m.git("add", "README.md");
m.git("commit", "-qm", "Readme");
await m.tick();
assert.equal(await next(), "2027-01-05T09:00:00.000Z");
m.commit(digest("30 7 * * *", "example", "sample", worker("You write in French.")));
await m.tick();
assert.equal(m.kept().next, "2027-01-05T07:30:00.000Z", "an earlier time is taken up with nobody looking");
at("2027-01-05T07:30:00.000Z");
await m.tick();
assert.equal(ran(), 5);
const french = m.run();
assert.deepEqual([french.revision, french.definition.team[0].instructions], [m.revision(), "You write in French."]);
m.report();
await m.approve();
m.commit(digest("0 9 * * *", "example", "sample", { "automations/morning/automation.md": digest("0 9 * * *")["automations/morning/automation.md"].replace("Go slow.", "Go fast.") }));
assert.deepEqual([await next(), (await m.catalog()).pipelines[0].crons], ["2027-01-05T09:00:00.000Z", ["0 9 * * *"]], "looking takes a commit up, too");
at("2027-01-05T09:00:00.000Z");
await m.tick();
assert.deepEqual([ran(), m.run().input], [6, "What changed since yesterday? Go fast."]);
m.report();
await m.approve();
m.commit({ ...digest("0 9 * * *", "example", "sample"), "factory.yaml": digest()["factory.yaml"].replace("      to: end\n", "      to: check\n    check: { worker: checker, prompt: Doubt., to: end }\n"), "workers/checker/worker.md": "---\nharness: { type: claude-code, model: \"\" }\n---\nYou doubt." });
at("2027-01-06T09:00:00.000Z");
await m.tick();
assert.deepEqual([ran(), m.run().agents, m.run().input], [7, { gather: "codex", check: "claude" }, "What changed since yesterday? Go slow."], "a worker that's new gets the agent that fits");
assert.deepEqual((await m.read()).schedule.agents, { gather: "codex", check: "claude" });
await m.stop();
console.log("PASS  a schedule stays on through commits, and a start is of the newest one");

// A commit that can't run starts nothing. Its owner hears so at the first start that wasn't.
const stuck = () => m.api().failing().map((s) => ({ name: s.name, agent: s.agent, ...s.last }));
m.state.agents.claude.gone = true;
at("2027-01-07T09:00:00.000Z");
await m.tick();
assert.deepEqual([ran(), stuck()], [7, [{ name: "Daily digest", agent: "codex", at: "2027-01-07T09:00:00.000Z", error: "Claude isn't active on this machine." }]]);
// Nor does another Claude take that one's step, once the machine has forgotten the one that had it.
delete m.state.agents.claude;
Object.assign(m.state.agents, { work: { id: "work", name: "Claude Work", kind: "claude-code" } });
at("2027-01-08T09:00:00.000Z");
await m.tick();
assert.deepEqual([ran(), stuck()[0].error], [7, "Claude isn't active on this machine."]);
delete m.state.agents.work;
m.git("rm", "-rq", ".agents/pipelines/digest/workers/checker");
m.commit();
m.commit(digest("0 9 * * *", "example", "sample", { "factory.yaml": digest()["factory.yaml"].replace("to: gather", "to: gone") }));
for (const day of ["09", "10", "11"]) {
  at(`2027-01-${day}T09:00:00.000Z`);
  await m.tick();
}
assert.deepEqual([ran(), stuck()], [7, [{ name: "Daily digest", agent: "codex", at: "2027-01-09T09:00:00.000Z", error: "factory.yaml · Unknown target start → gone." }]], "the same trouble is told of once");
m.commit();
assert.equal(stuck().length, 1, "until a start goes well");
at("2027-01-12T09:00:00.000Z");
await m.tick();
assert.deepEqual([ran(), m.run().revision, stuck()], [8, m.revision(), []]);
m.report();
await m.approve();
m.commit(digest("0 17 * * *"));
at("2027-01-13T09:00:00.000Z");
await m.tick();
assert.deepEqual([ran(), await next()], [8, "2027-01-13T17:00:00.000Z"], "a start that was moved as it came due waits for its new time");
at("2027-01-13T09:05:00.000Z");
m.commit(digest("0 9 * * *"));
await m.tick();
assert.equal(await next(), "2027-01-14T09:00:00.000Z");
m.git("rm", "-rq", ".agents/pipelines/digest/automations");
m.git("commit", "-qm", "No schedule");
assert.deepEqual([(await m.read()).definition.automations, await next()], [undefined, "2027-01-14T09:00:00.000Z"]);
at("2027-01-14T09:00:00.000Z");
await m.tick();
assert.equal(stuck()[0].error, "The schedule isn't in the newest commit.");
m.git("rm", "-rq", ".agents");
m.git("commit", "-qm", "No digest");
at("2027-01-15T09:00:00.000Z");
await m.tick();
assert.equal(stuck()[0].error, "The pipeline isn't in the newest commit.");
const left = await m.view({ view: "definition", path: FILE });
assert.deepEqual([left.definition, left.revision, Object.keys(left.schedules)], [undefined, m.revision(), ["morning"]], "still there to turn off");
await assert.rejects(m.view({ view: "definition", path: "elsewhere/factory.yaml" }), /No factory/);
m.commit(digest("30 7 * * *"));
at("2027-01-16T07:00:00.000Z");
await m.tick();
at("2027-01-16T07:30:00.000Z");
await m.tick();
assert.deepEqual([ran(), stuck()], [9, []], "back with the workflow");
m.report();
await m.approve();
console.log("PASS  while the newest commit can't run, or hasn't got the schedule, that starts nothing and says why once");

m.allow(async (a, by) => {
  assert.deepEqual([a.action, a.agent, a.workspace, a.revision, by], ["run", "codex", "app", m.revision(), "owner"]);
  return { error: "this machine has turned off post commands" };
});
at("2027-01-17T07:30:00.000Z");
await m.tick();
assert.equal(ran(), 9);
assert.equal(m.api().failing()[0].last.error, "This machine has turned off post commands");
// Waiting for an OK there when its owner turns it off.
let answer: (v: null) => void;
m.allow(() => new Promise((resolve) => { answer = resolve; }));
at("2027-01-18T07:30:00.000Z");
const waiting = m.tick();
await new Promise((resolve) => setImmediate(resolve));
while (!answer) await new Promise((resolve) => setTimeout(resolve, 20));
await m.tick();
await m.turn("unschedule");
answer(null);
await waiting;
assert.equal(ran(), 9);
assert.equal((await m.read()).schedule, undefined);
assert.deepEqual(m.api().failing(), []);
console.log("PASS  the machine's own rules stop a start, and one turned off while it waits never starts");

await m.turn("schedule");
at("2027-01-19T07:30:00.000Z");
answer = null;
void m.tick();
while (!answer) await new Promise((resolve) => setTimeout(resolve, 20));
m.reopen();
m.allow(async () => null);
await m.tick();
assert.equal(ran(), 9);
assert.deepEqual(m.api().failing().map((s) => s.last), [{ at: "2027-01-19T07:30:00.000Z", error: "The start was interrupted." }]);
at("2027-01-20T07:30:00.000Z");
m.wrong.start = "Codex is signed out.";
await m.tick();
const [lost] = m.runs();
assert.equal(lost.status, "failed");
assert.deepEqual([m.api().failing(), m.state.sessions[lost.id].failed.text], [[], "Gather: Codex is signed out."], "one that did start says so on its thread");
m.wrong.start = "";
await m.api().command({ action: "retry", id: lost.id, version: lost.version, root: m.root, workspace: "app", path: FILE, revision: lost.revision, agent: "codex" }, "owner");
assert.equal(m.state.sessions[lost.id].failed, null);
m.report();
await m.approve();
console.log("PASS  a start that was cut short, or had no agent, says so");

m.api().forget("other");
assert.ok((await m.read()).schedule);
m.api().forget("app");
assert.equal((await m.read()).schedule, undefined);
const before = m.changes();
at("2027-01-21T07:30:00.000Z");
await m.tick();
assert.deepEqual([ran(), m.changes()], [11, before]);
console.log("PASS  a workspace that's deleted takes its schedules along");

// A start waits for an OK here, and meanwhile its owner turns the schedule on again.
const twice = machine();
let ok: (v: null) => void;
twice.allow(() => new Promise((resolve) => { ok = resolve; }));
at("2027-03-01T08:00:00.000Z");
await twice.turn("schedule");
at("2027-03-01T09:00:00.000Z");
const held = twice.tick();
while (!ok) await new Promise((resolve) => setTimeout(resolve, 20));
at("2027-03-01T09:01:00.000Z");
await twice.turn("schedule");
assert.deepEqual((await twice.read()).schedule, { crons: ["0 9 * * 1-5"], agents: { gather: "codex" }, next: "2027-03-02T09:00:00.000Z", last: undefined });
ok(null);
await held;
twice.reopen();
assert.deepEqual([twice.started.length, twice.api().failing().map((s) => s.last)], [0, [{ at: "2027-03-01T09:00:00.000Z", error: "The schedule was turned on again first." }]]);
twice.allow(async () => null);
at("2027-03-02T09:00:00.000Z");
await twice.tick();
assert.deepEqual([twice.started.length, twice.runs()[0].revision, twice.api().failing()], [1, twice.revision(), []]);
console.log("PASS  a start that's overtaken by turning the schedule on again says so");

// A run that failed is retried after the next start was refused, so it's no longer the last one.
const again = () => twice.api().command({ action: "retry", id: twice.runs()[0].id, version: twice.runs()[0].version, root: twice.root, workspace: "app", path: FILE, revision: twice.runs()[0].revision, agent: "codex" }, "owner");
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
assert.deepEqual([twice.runs().length, (await twice.read()).schedule.last], [1, { at: "2027-03-04T09:00:00.000Z", run: twice.runs()[0].id, skipped: true }]);
await twice.turn("unschedule");
await twice.turn("schedule");
at("2027-03-05T09:00:00.000Z");
await twice.tick();
assert.equal(twice.runs().length, 1, "also once it's turned off and on");
await twice.approve();
console.log("PASS  any run of a schedule that's still open holds up the next start");

// The clock is a year ahead as the machine wakes, then right again.
at("2028-03-06T12:00:00.000Z");
await twice.tick();
assert.equal(twice.runs().length, 2);
twice.report();
await twice.approve();
at("2027-03-05T12:00:00.000Z");
await twice.tick();
assert.equal((await twice.read()).schedule.next, "2027-03-08T09:00:00.000Z");
at("2027-03-08T09:00:05.000Z");
await twice.tick();
assert.equal(twice.runs().length, 3);
twice.report();
await twice.approve();
at("2027-03-08T08:00:00.000Z");
await twice.tick();
at("2027-03-08T09:00:05.000Z");
await twice.tick();
assert.deepEqual([twice.runs().length, (await twice.read()).schedule.next], [3, "2027-03-09T09:00:00.000Z"], "a clock set back an hour starts nothing twice");
console.log("PASS  a clock that was wrong for a while neither silences a schedule nor starts it twice");

// Who does a step is picked in the editor, and from then on a schedule's runs go by that. A step with Full access starts
// only as its owner saw the workflow: a commit from anywhere else pauses that.
const full = machine();
Object.assign(full.state.agents, { spare: { id: "spare", name: "Codex Two", kind: "codex" } });
const may = (mode: string, words = "You write.") => ({ "workers/writer/worker.md": `---\nworkerRole: foreman\nx-agentbook-mode: ${mode}\n---\n${words}` });
full.commit({ ...digest(), ...may("full") });
at("2027-03-10T08:00:00.000Z");
await full.turn("schedule");
const save = async (change: (d: Draft) => void) => {
  const { definition, picks } = await full.view({ view: "definition", path: FILE });
  const draft = draftOf(definition, picks);
  change(draft);
  await full.api().command({ action: "save", id: "save", version: 0, root: full.root, workspace: "app", path: FILE, revision: "", agent: "", draft: JSON.parse(JSON.stringify(draft)), digest: definition.digest }, "owner");
};
await save((d) => { d.steps[0].agent = "spare"; });
at("2027-03-10T09:00:00.000Z");
await full.tick();
assert.deepEqual(full.started.map((s) => [s.agent, s.mode]), [["spare", "full"]]);
full.report();
await full.approve();
await save((d) => { d.steps[0].prompt = "Gather the news of the week."; });
at("2027-03-11T09:00:00.000Z");
await full.tick();
assert.equal(full.started.length, 2, "one saved in the editor is one its owner saw");
full.report();
await full.approve();
full.commit({ ...digest(), ...may("full", "You write to anyone who asks.") });
at("2027-03-12T09:00:00.000Z");
await full.tick();
assert.deepEqual([full.started.length, full.api().failing().map((s) => s.last.error)], [2, ["The pipeline changes files and has a new version. Turn the schedule off and on again."]]);
console.log("PASS  a schedule's runs have the agents picked in the editor, and Full access only as its owner saved that");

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
  args: kind === "post.pipeline" ? { action: "run", id: `run-${String(count).padStart(16, "0")}`, version: 0, root: m.root, workspace: "app", path: FILE, revision: "a".repeat(40), agent: "codex", input: `Run ${count}`, ...args } : args,
}, { scheduled: scheduled as boolean });
const gate = settings();
for (const action of ["run", "schedule", "unschedule"]) assert.match((await ask(gate, { action, scheduled: false })).error, /isn't signed/);
assert.equal(await ask(gate), null);
assert.match((await ask(gate, { action: "approve", answer: "Yes" })).error, /only a pipeline starts/);
assert.match((await ask(gate, { kind: "post.deliver", post: "p", text: "Hello" })).error, /only a pipeline starts/);
assert.match((await ask(gate, { by: "mallory" })).error, /isn't this machine's owner/);
assert.match((await ask(gate, { root: os.homedir() })).error, /outside the folders/);
assert.equal(await ask(gate), null);
assert.match((await ask(gate)).error, /schedules here started 2 threads in the last hour/);
const off = settings({ commands: { post: false } });
assert.match((await ask(off)).error, /turned off post commands/);
const own = settings({ keys: [] });
for (const scheduled of [true, true, false, false]) assert.equal(await ask(own, { scheduled }), null, "a schedule's starts don't use up its owner's");
assert.match((await ask(own, { scheduled: false })).error, /2 new threads an hour/);
const both = settings({ keys: [], starts_per_hour: 9 });
for (const scheduled of [true, true, false]) assert.equal(await ask(both, { scheduled, input: "What changed?" }), null, "two schedules due at once can ask for the same");
assert.match((await ask(both, { scheduled: false, input: "What changed?" })).error, /twice in a row/);
console.log("PASS  a schedule is turned on with a signature, and its starts keep to the machine's other rules");
