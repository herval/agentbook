#!/usr/bin/env node
// Folder leases have to survive the runner and a visit can outlive the person who requested a stop.
import { begin } from "../plugin/cli/pipelines/engine.ts";
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createPipelines } from "../plugin/cli/pipelines/runner.ts";
import { createRoutineRunner } from "../plugin/cli/routines.ts";
import { applyLaunch } from "../plugin/shared/reducers/launches.ts";
import { applySession } from "../plugin/shared/reducers/sessions.ts";
import { emptyState } from "../plugin/shared/store.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import { pipelineOf, readDraft } from "../plugin/shared/pipeline-draft.ts";
import { PIPELINE_AGENT } from "../plugin/shared/pipelines.ts";
import { runsOn } from "./harness-pipelines.ts";

function box() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-flow-lock-")));
  const root = path.join(home, "repo");
  fs.mkdirSync(root);
  const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "user.name=T", "-c", "user.email=t@example.org", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" }).trim();
  git("init", "-q"); fs.writeFileSync(path.join(root, "base"), "x"); git("add", "."); git("commit", "-qm", "i");
  const state = emptyState();
  Object.assign(state.agents, { codex: { id: "codex", name: "Codex", kind: "codex" }, claude: { id: "claude", name: "Claude", kind: "claude-code" } });
  const file = path.join(home, "m.db");
  let storage = new Storage(file);
  const started: any[] = [];
  const going = new Set<string>();
  const real = createRoutineRunner({ home });
  const runner = () => createPipelines({
    state, storage, ...runsOn(state),
    start: async (args) => { started.push(args); applyLaunch(state, { t: "launch.add", lid: args.lid, agent: args.agent, root, prompt: args.prompt, mode: args.mode } as any, new Date().toISOString()); return {}; },
    deliver: async () => ({}), stop: async () => ({}), permit: async () => null, execute: (a) => real.execute(a),
    going: (p) => going.has(p), notice() {}, withdraw() {}, changed() {},
  });
  let api = runner();
  const say = (op: object) => applySession(state, op as any, { now: new Date().toISOString(), seq: 1, outbox: true, warm: () => {}, filePath: (f: string) => f } as any);
  const db = () => storage.use(PipelineHistory);
  return {
    home, root, state, started, going, git, db, api: () => api, say,
    up(post: string, i: number) { const { lid, agent } = started[i]; say({ t: "session.hello", proc: post, agent, label: post, session_id: post, launch: lid }); say({ t: "session.status", post, state: "working", turn: "start" }); say({ t: "session.mode", post, mode: started[i].mode }); state.sessions[post].mode = started[i].mode; api.reconcile(); },
    idle: (post: string) => say({ t: "session.status", post, state: "idle", turn: "end" }),
    restart() { storage.close(); storage = new Storage(file); api = runner(); api.reconcile(true); },
    step(post: string, id: string, result = "Done", more = {}) { const r = db().get(id); return api.step(post, { run: id, version: r.version, stage: r.stage, status: "done", result, ...more }); },
  };
}
const S = (id: string, to: string, extra: object = {}) => ({ id, name: id, harness: "codex", model: "", mode: "auto", effort: "", worker: "", prompt: "Do.", inputs: "", outputs: "", gates: [], to: [{ stage: to, when: "" }], ...extra });
const code = (body: string, commands: string[] = []) => ({ harness: "code", mode: "plan", script: { code: `export default async function(ctx) { ${body} }`, reach: { commands, tools: [] } } });
const graph = (...steps: any[]) => pipelineOf(readDraft({ name: "F", start: steps[0].id, steps, schedules: [] }), null);
const args = (b: any, d: any, more: any = {}) => ({ id: randomUUID(), version: 0, action: "run" as const, pipeline: "p1", definition: d, root: b.root, v: 1, workspace: "w", agent: d.graph.stages[0].script || d.graph.stages[0].approval ? PIPELINE_AGENT : "codex", picks: Object.fromEntries(d.graph.stages.map((s: any) => [s.id, s.approval || s.script ? PIPELINE_AGENT : "codex"])), ...more });

const ok = { harness: "approval", mode: "plan", approval: true, prompt: "Publish?" };
async function until(ready: () => boolean, why: string) {
  const start = Date.now();
  while (!ready()) {
    if (Date.now() - start > 8e3) assert.fail(why);
    await delay(30);
  }
}

{
  const b = box(), d = graph(S("Count", "end", code('await new Promise(resolve => setTimeout(resolve, 150)); ctx.memo.n = (ctx.memo.n || 0) + 1; return {output:ctx.memo.n}')));
  const runs = Array.from({ length: 5 }, () => args(b, d));
  await Promise.all(runs.map((a) => b.api().command(a, "owner")));
  await until(() => runs.every((a) => b.db().get(a.id)?.status !== "running"), "Counter timed out");
  assert.deepEqual(runs.map((a) => b.db().get(a.id).visits[0].output).sort(), [1, 2, 3, 4, 5]);
  assert.ok(runs.every((a) => b.db().get(a.id).status === "succeeded"));
  console.log("PASS  five simultaneous scripts without commands each see the previous result’s memo");
}

{
  const b = box(), d = graph(S("Build", "end"));
  const one = args(b, d), two = args(b, d, { pipeline: "p2" });
  await b.api().command(one, "owner");
  b.up("codex-1", 0);
  const queued = b.api().command(two, "owner");
  let returned = false;
  void queued.then(() => returned = true);
  await until(() => returned, "Dispatch held the start request open");
  assert.equal(b.db().get(two.id).waitingFor, one.id);
  assert.equal(b.started.length, 1);
  b.restart();
  await delay(120);
  assert.equal(b.started.length, 1);
  assert.equal(b.db().get(two.id).waitingFor, one.id);
  const read = args(b, graph(S("Fetch", "end", code('return {summary:"ok"}'))), { pipeline: "p3" });
  await b.api().command(read, "owner");
  await until(() => b.db().get(read.id).status === "succeeded", "A read-only script waited for a folder");
  b.step("codex-1", one.id);
  b.api().reconcile();
  await delay(80);
  assert.equal(b.started.length, 1);
  b.idle("codex-1");
  b.api().reconcile();
  await until(() => b.started.length === 2, "The folder never came free");
  assert.equal(b.db().get(two.id).waitingFor, undefined);
  console.log("PASS  a second writer waits across restart and the first worker's last turn, a fetch proceeds");
}
{
  const b = box(), one = args(b, graph(S("Build", "Check"), S("Check", "end")));
  await b.api().command(one, "owner");
  b.up("codex-1", 0);
  b.going.add("codex-1");
  b.step("codex-1", one.id);
  b.idle("codex-1");
  await until(() => { b.api().reconcile(); return b.started.length === 2; }, "A background server blocked the next step");
  assert.equal(b.db().get(one.id).waitingFor, undefined);
  console.log("PASS  the next step can use a server started by the previous step");
}
{
  const b = box(), one = args(b, graph(S("Review", "end", { mode: "plan", worktree: true })));
  await b.api().command(one, "owner");
  await until(() => b.started.length === 1, "Plan never started");
  b.up("codex-1", 0);
  b.step("codex-1", one.id);
  assert.ok(b.db().get(one.id).tree);
  b.idle("codex-1");
  await until(() => { b.api().reconcile(); return !b.db().get(one.id).tree; }, "Clean tree not removed");
  assert.equal(b.git("worktree", "list").split("\n").length, 1);
  console.log("PASS  a read-only worktree goes away after the thread settles");
}
{
  const b = box();
  const first = code('await ctx.sh("touch",["started"]); await new Promise(r=>setTimeout(r,450)); return {summary:"ok"}', ["touch"]);
  const one = args(b, graph(S("Count", "Fix", first), S("Fix", "end")));
  await b.api().command(one, "owner");
  await until(() => fs.existsSync(path.join(b.root, "started")), "Script didn't start");
  const change = { ...one, definition: undefined, action: "change", version: b.db().get(one.id).version, to: "Fix", how: { agent: "codex", model: "gpt-6.3-astra", mode: "auto" } };
  await b.api().command(change, "owner");
  await until(() => b.started.length === 1, "Fix never started");
  assert.equal(b.started[0].model, change.how.model);
  await assert.rejects(b.api().command(change, "owner"));
  console.log("PASS  the next model can change while Code runs, an old pick cannot change a newer visit");
}
if (process.platform !== "win32") {
  const b = box();
  const script = code('await ctx.sh("sh",["-c","touch start; sleep 1; touch late"]); await ctx.sh("touch",["done"]); return {summary:"ok"}', ["sh", "touch"]);
  const one = args(b, graph(S("Write", "end", script)));
  await b.api().command(one, "owner");
  const exists = (f: string) => fs.existsSync(path.join(b.root, f));
  await until(() => exists("start"), "The shell never ran");
  await b.api().command({ ...one, definition: undefined, action: "stop", version: b.db().get(one.id).version }, "owner");
  await delay(1200);
  assert.equal(b.db().get(one.id).status, "stopped");
  assert.deepEqual([exists("late"), exists("done")], [false, false]);
  console.log("PASS  Stop cancels the running command, child processes and later writes");
}
{
  const b = box(), d = graph(S("Build", "end"));
  const make = () => ({ ...begin(args(b, d), d, "l"), automation: "a" });
  const running = make(), waiting = make();
  waiting.status = "waiting";
  waiting.updated = new Date(Date.now() + 1000).toISOString();
  b.db().save(running);
  b.db().save(waiting);
  assert.equal(b.db().open(b.root, "p1", "a"), running.id);
  assert.throws(() => b.db().admit(make(), waiting));
  assert.equal(b.db().get(waiting.id).status, "waiting");
  console.log("PASS  an older active run prevents replacement even if an approval was updated more recently");
}
{
  const b = box(), one = args(b, graph(S("Write", "end", code('ctx.log("page 7"); throw Error("boom")'))));
  await b.api().command(one, "owner");
  await until(() => b.db().get(one.id).status === "failed", "Script never failed");
  assert.match(b.db().get(one.id).visits[0].log, /page 7/);
  const two = args(b, graph(S("Write", "Show"), S("Show", "end", ok)));
  await b.api().command(two, "owner");
  await until(() => b.started.length === 1, "Write never started");
  b.up("codex-1", 0);
  assert.throws(() => b.step("codex-1", two.id, "日本語".repeat(1000)), /8 KiB/);
  assert.equal(b.db().get(two.id).stage, "Write");
  b.step("codex-1", two.id, "Fine");
  await until(() => b.db().get(two.id).status === "waiting", "No approval after a corrected report");
  console.log("PASS  failure preserves the private log, oversized handoffs are correctable in the same turn");
}
{
  const b = box(), tree = { worktree: true, ...code('return {summary:"ok"}') };
  const one = args(b, graph(S("A", "Ok", tree), S("Ok", "B", ok), S("B", "end", tree)));
  await b.api().command(one, "owner");
  const get = () => b.db().get(one.id);
  const act = (action: "approve" | "retry") => b.api().command({ ...one, definition: undefined, action, version: get().version }, "owner");
  await until(() => get().status === "waiting", "Expected approval");
  fs.rmSync(get().tree.cwd, { recursive: true });
  await act("approve");
  await until(() => get().status === "failed", "A missing checkout was ignored");
  assert.match(get().error, /worktree was deleted/);
  await act("retry");
  await until(() => get().status === "succeeded" && !get().tree, "Retry didn't finish");
  console.log("PASS  a tree deleted at approval needs a deliberate retry on a clean checkout");
}
