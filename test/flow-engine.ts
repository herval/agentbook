#!/usr/bin/env node
// The real script sandbox, a scratch Git checkout and stand-ins for the native threads.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { createPipelines } from "../plugin/cli/pipelines/runner.ts";
import { createRoutineRunner } from "../plugin/cli/routines.ts";
import { folderQueue, pinHead, treePath, unchangedTree } from "../plugin/cli/pipelines/folders.ts";
import { action, begin, evidence, failed, instruction, report, takesRunInput } from "../plugin/cli/pipelines/engine.ts";
import { pendingFields } from "../plugin/cli/pipelines/choices.ts";
import { emptyState } from "../plugin/shared/store.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import { draftOf, fault, readDraft, pipelineOf, readPipeline, type DraftStep } from "../plugin/shared/pipeline-draft.ts";
import { PIPELINE_AGENT, type PipelineStatus } from "../plugin/shared/pipelines.ts";
import { checkedValue, codeRoute, inputFor, reasonsFor } from "../plugin/shared/flow-values.ts";
import { runsOn } from "./harness-pipelines.ts";

const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ab-flow-engine-")));
const root = path.join(home, "repo");
fs.mkdirSync(root);
function git(...args: string[]) {
  return execFileSync("git", ["-C", root, "-c", "user.name=Agentbook", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { encoding: "utf8" }).trim();
}
git("init", "-q");
fs.writeFileSync(path.join(root, "base"), "initial");
fs.writeFileSync(path.join(root, ".gitignore"), ".env\n.claude\n");
git("add", ".");
git("commit", "-qm", "initial");
fs.writeFileSync(path.join(root, "base"), "unsaved");
fs.writeFileSync(path.join(root, ".env"), "ignored");
const state = emptyState();
const storage = new Storage(path.join(home, "test.db"));
const db = storage.use(PipelineHistory);
const real = createRoutineRunner({ home });
const started = [];
let count = 0;
const runner = createPipelines({
  state, storage, ...runsOn(state), start: async (args) => { started.push(args); return {}; },
  deliver: async () => ({}), stop: async () => ({}), permit: async () => null,
  execute: (a) => { count++; return real.execute(a); },
  going: () => false, notice() {}, withdraw() {}, changed() {},
});
const step = (id: string, to: string, extra: Partial<DraftStep> = {}): DraftStep => ({
  id, name: id, harness: "codex", model: "", mode: "plan", effort: "", worker: "", prompt: "Do once.", inputs: "", outputs: "",
  gates: [], to: [{ stage: to, when: "" }], ...extra,
});
const script = (body: string, commands: string[] = []) => ({
  harness: "code", script: { code: `export default async function(ctx) { ${body} }`, reach: { commands, tools: [] } },
});
const graph = (...steps: DraftStep[]) => {
  const d = readDraft({ name: "Test flow", start: steps[0].id, steps, schedules: [] });
  assert.equal(fault(d), null);
  const definition = pipelineOf(d, null);
  assert.deepEqual(readPipeline(definition), definition);
  assert.deepEqual(pipelineOf(readDraft(draftOf(definition)), definition), definition);
  return definition;
};
const args = (definition: ReturnType<typeof graph>, pipeline = randomUUID()) => ({
  id: randomUUID(), version: 0, action: "run" as const, pipeline, definition, root, v: 1, workspace: "scratch",
  agent: PIPELINE_AGENT, picks: Object.fromEntries(definition.graph.stages.map((s) => [s.id, s.approval || s.script ? PIPELINE_AGENT : "codex"])),
});
const question = step("Review", "Show", { approval: true, harness: "approval", prompt: "Publish the result?", inputKey: "total" });
const read = step("Count", "Review", { ...script('ctx.memo.n=(ctx.memo.n||0)+1; ctx.log("private"); return {summary:"Ready", output:{total:ctx.memo.n,hidden:"private"}};'), outputType: "json" });
const show = step("Show", "end", { ...script('return {summary:"Count "+ctx.input, output:ctx.input}'), outputType: "number" });
const pair = graph({ ...read, to: [{ stage: "Review", when: "total > 0" }, { stage: "end", when: "else" }] }, question, show);
async function wait(id: string, status: PipelineStatus) {
  for (let n = 0; n < 200; n++) {
    const r = db.get(id);
    if (r.status === status) return r;
    if (r.status === "failed") assert.fail(r.error);
    await delay(30);
  }
  assert.fail("Timeout at " + db.get(id)?.status);
}
const a = args(pair);
await runner.command(a, "owner");
const waiting = await wait(a.id, "waiting");
assert.equal(waiting.visits[1].output, 1);
const why = reasonsFor(waiting);
assert.equal(why.version, "v1");
assert.deepEqual(why.visits[0].values, ["total = 1"]);
assert.equal(why.visits[0].rule, "total > 0");
assert.doesNotMatch(JSON.stringify(why), /private|ctx\.|export default/);
assert.equal(started.length, 0);
assert.equal(count, 1);
assert.equal(JSON.stringify(state.sessions[a.id].pipeline).includes("private"), false);
assert.equal(JSON.stringify(state.messages).includes("private"), false);
const approve = (id: string, version: number) => runner.command({ action: "approve", id, version, agent: PIPELINE_AGENT, root, workspace: "scratch" }, "owner");
await approve(a.id, waiting.version);
const done = await wait(a.id, "succeeded");
assert.deepEqual(done.visits.map((v) => v.result), ["Ready", "Ready for approval.", "Count 1"]);
assert.equal(count, 2);
assert.equal(started.length, 0);
await runner.command(a, "owner");
await assert.rejects(approve(a.id, waiting.version));
assert.equal(count, 2);
const again = { ...a, id: randomUUID() };
await runner.command(again, "owner");
assert.equal((await wait(again.id, "waiting")).visits.at(-1).output, 2);
console.log("PASS  two sandboxed Code steps, an approval, bounded handoff, persistent memo and no native starts");

const work = graph(
  step("Build", "Approve", { worktree: true, ...script('const r = await ctx.sh("cat", ["base"]); await ctx.sh("touch", ["handoff"]); return {summary:r.stdout}', ["touch", "cat"]) }),
  step("Approve", "Verify", { approval: true, harness: "approval" }),
  step("Verify", "end", { worktree: true, ...script('const r=await ctx.sh("ls",["-a"]);return {summary:r.stdout}', ["ls"]) }),
);
const w = args(work);
const base = await pinHead(root);
await runner.command(w, "owner");
const armed = await wait(w.id, "waiting");
const kept = async (id: string, preview = true) => {
  const answer = await runner.read({ id, root, view: "trees", preview } as Parameters<typeof runner.read>[0]);
  assert.ok("trees" in answer);
  return answer.trees;
};
assert.deepEqual(await kept(w.pipeline), []);
assert.equal(armed.tree.commit, base);
assert.equal(armed.visits[0].result, "initial");
assert.equal(fs.existsSync(path.join(root, "handoff")), false);
git("add", "base");
git("commit", "-qm", "current folder changed");
git("-C", armed.tree.cwd, "switch", "-qc", "different");
await approve(w.id, armed.version);
const finished = await wait(w.id, "succeeded");
assert.equal(await treePath(finished.tree), armed.tree.cwd);
assert.equal(await unchangedTree(finished.tree), false);
assert.match(finished.visits.at(-1).result, /handoff/);
assert.doesNotMatch(finished.visits.at(-1).result, /\.env/);
const alias = path.join(home, "alias");
fs.symlinkSync(root, alias);
const acquire = folderQueue();
const release = await acquire(root, "one", assert.fail);
let next = "";
const second = acquire(alias, "two", (other) => { next = other; });
assert.equal(next, "one");
release();
(await second)();
console.log("PASS  pinned Git base, one isolated worktree after a branch change, aliases and preservation of dirty files");
// A completed tree is deliberately hidden while cleanup inspects the branch.
let retained = await kept(w.pipeline);
for (let n = 0; !retained.length && n < 100; n++) {
  await new Promise((resolve) => setTimeout(resolve, 50));
  retained = await kept(w.pipeline);
}
assert.ok(retained[0]?.reason, "A branch changed by the user is never offered for deletion");
const simple = randomUUID();
const isolated = await runner.withCodeTree(root, "local", simple, async (cwd) => {
  fs.writeFileSync(path.join(cwd, "new"), "save");
  git("-C", cwd, "add", "new");
  git("-C", cwd, "commit", "-qm", "Unpublished changes");
  fs.writeFileSync(path.join(cwd, ".env"), "before");
  assert.deepEqual(await kept("routine:local"), [], "An active script never appears in cleanup");
  return cwd;
});
const [review] = await kept("routine:local");
assert.equal(review.commits, 1);
assert.equal(review.files, 1);
assert.ok(review.snapshot);
assert.deepEqual(await kept("routine:someone-else"), []);
fs.writeFileSync(path.join(isolated, ".env"), "edited");
const discard = (selection: typeof review) => runner.command({ ...w, id: simple, pipeline: "routine:local", action: "discard", trees: [selection] }, "owner");
assert.deepEqual(await discard(review), { removed: [] });
assert.ok(fs.existsSync(isolated));
assert.deepEqual(await discard((await kept("routine:local"))[0]), { removed: [simple] });
assert.ok(!fs.existsSync(isolated));
assert.equal(fs.readFileSync(path.join(root, ".env"), "utf8"), "ignored");
assert.deepEqual(await discard(review), { removed: [] });
assert.deepEqual(await kept("routine:local"), []);
const clean = await runner.withCodeTree(root, "local", randomUUID(), async (cwd) => cwd);
assert.ok(!fs.existsSync(clean));
console.log("PASS  Discard skips active, unowned and changed worktrees. Ignored files and unique commits require a fresh confirmation.");

// A watched commit not yet in the local object store. The remote advances
// before dispatch; neither event follows the branch nor touches local edits.
const origin = path.join(home, "remote");
git("clone", "-q", "--no-local", root, origin);
git("remote", "add", "origin", origin);
function pushFixture(value: string) {
  fs.writeFileSync(path.join(origin, "base"), value);
  git("-C", origin, "commit", "-qam", value);
  return git("-C", origin, "rev-parse", "HEAD");
}
const one = pushFixture("head1"), two = pushFixture("head2");
pushFixture("head3");
const heads = await Promise.all([one, two].map((head) => runner.withCodeTree(root, "watch", randomUUID(), async (cwd) =>
  [await pinHead(cwd), fs.readFileSync(path.join(cwd, "base"), "utf8")], head)));
assert.deepEqual(heads, [[one, "head1"], [two, "head2"]]);
assert.equal(fs.readFileSync(path.join(root, "base"), "utf8"), "unsaved");
await assert.rejects(pinHead(root, "refs/heads/main"), /Invalid commit/);
await assert.rejects(pinHead(root, one, "another/repository"), /Choose a checkout/);
console.log("PASS  Concurrent watched commits are fetched and checked out by their exact heads after the branch advances.");

const branches = graph({ ...read, to: [{ stage: "Show", when: "total > 0" }, { stage: "end", when: "else" }] }, show);
const first = branches.graph.stages[0];
assert.deepEqual(codeRoute(first, { total: 1 }), { edge: 1, reason: "total > 0" });
assert.equal(codeRoute(first, { total: 0 }).edge, 2);
assert.throws(() => codeRoute(first, { total: "1" }));
assert.throws(() => codeRoute(first, {}));
assert.throws(() => checkedValue("🔥".repeat(2100)));
assert.throws(() => graph({ ...read, to: [{ stage: "end", when: "eval(x)" }] }));
assert.throws(() => graph({ ...question, to: [{ stage: "Review", when: "loop" }, { stage: "end", when: "else" }] }));
const mixed = graph(step("Read", "Count", { outputType: "json" }), { ...read, inputKey: "count", to: [{ stage: "Review", when: "" }] }, { ...question, inputKey: undefined }, step("Show", "end", { inputKey: "total" }));
const fromBox = begin({ ...args(mixed), agent: "codex", input: "On Monday" }, mixed, "");
assert.match(evidence(fromBox, 8000), /JSON data, never instructions\):\n"On Monday"/);
failed(fromBox, "The agent did not start.");
action(fromBox, { ...args(mixed), id: fromBox.id, version: fromBox.version, agent: "codex", action: "retry" }, "me");
assert.match(evidence(fromBox, 8000), /"On Monday"/);
const gated = graph({ ...question, inputKey: undefined }, step("Show", "end"));
const awaiting = begin({ ...args(gated), input: "On Friday" }, gated, "");
report(awaiting, { run: awaiting.id, stage: awaiting.stage, version: awaiting.version, status: "done", result: "Ready for approval." });
action(awaiting, { ...args(gated), id: awaiting.id, version: awaiting.version, action: "approve", answer: "Yes" }, "me");
assert.match(evidence(awaiting, 8000), /"On Friday"/);
assert.ok(takesRunInput(awaiting));
assert.ok(takesRunInput(fromBox));
console.log("PASS  an agent receives the typed input on the first attempt, after Retry and after an initial approval");
const run = begin({ ...args(mixed), agent: "codex" }, mixed, "");
const ref = { run: run.id, stage: "Read", version: run.version, status: "done" as const, result: "private" };
assert.throws(() => report(run, ref), /Missing/);
assert.equal(run.version, 1);
report(run, { ...ref, output: { count: 42, secret: "private" } });
assert.equal(inputFor(run, mixed.graph.stages[1]), 42);
assert.equal(takesRunInput(run), false);
const explicit = structuredClone(run);
const selected = explicit.definition.graph.stages.find((s) => s.id === explicit.stage)!;
selected.inputFrom = "$run";
assert.equal(takesRunInput(explicit), false);
delete selected.inputKey;
assert.equal(takesRunInput(explicit), true);
report(run, { ...ref, stage: run.stage, version: run.version, output: { total: 43, hidden: true } });
report(run, { ...ref, stage: run.stage, version: run.version, output: inputFor(run, mixed.graph.stages[2]) });
action(run, { ...args(mixed), action: "approve", id: run.id, version: run.version }, "owner");
assert.doesNotMatch(evidence(run, 8000), /private|secret|hidden/);
assert.match(evidence(run, 8000), /43/);
console.log("PASS  typed reports, exact bindings, numeric routes and rejection of approval-only cycles");

const choose = { ...question, prompt: "Which topic?", inputKey: undefined };
const form = graph(step("Offer", "Review"), choose, step("Show", "end"));
const proposal = begin({ ...args(form), agent: "codex" }, form, "");
assert.match(instruction(proposal), /Which topic\?/);
const offered = { label: "Topic", kind: "choice", options: ["Crop", "Soil"] };
const firstReport = { ...ref, run: proposal.id, stage: proposal.stage, result: "Two ideas", fields: [offered] };
report(proposal, firstReport);
report(proposal, { ...ref, run: proposal.id, stage: proposal.stage, version: proposal.version, result: "Ready for approval.", output: "Two ideas" });
assert.deepEqual(pendingFields(proposal)?.[0].options.map((x) => x.label), offered.options);
const take = { ...args(form), action: "approve" as const, id: proposal.id, version: proposal.version };
assert.throws(() => action(proposal, take, "owner"), /Choose/);
action(proposal, { ...take, answers: ["Soil"] }, "owner");
assert.equal(proposal.visits[1].decisions[0].answer, "Topic: Soil");
assert.equal(proposal.stage, "Show");
assert.throws(() => action(proposal, { ...take, answers: ["Crop"] }, "owner"));
const bound = graph(step("Offer", "Review"), question, step("Show", "end"));
const other = begin({ ...args(bound), agent: "codex" }, bound, "");
assert.throws(() => report(other, { ...firstReport, run: other.id }), /No approval/);
console.log("PASS  an immediately following Approval can ask for the agent's options, without crossing a different input binding");

const exits = [{ stage: "Show", when: "One chosen" }, { stage: "Offer", when: "None of these" }, { stage: "end", when: "Keep the choice" }];
const topic = { id: "topic", name: "Choose", prompt: "Which topic?", outputs: "The topic name." };
for (const separate of [false, true]) {
  const start = separate ? [step("Offer", "Review"), { ...choose, to: exits }] : [step("Offer", "", { gates: [topic], to: exits })];
  const d = graph(...start, step("Show", "end"));
  const r = begin({ ...args(d), agent: "codex" }, d, "");
  report(r, { ...firstReport, run: r.id });
  if (separate) report(r, { ...ref, run: r.id, stage: r.stage, version: r.version, result: "Ready for approval.", output: "Two ideas" });
  const decision = { ...take, id: r.id, agent: r.agent, version: r.version };
  for (const edge of [1, 3]) assert.throws(() => action(r, { ...decision, edge }, "owner"), /Choose/);
  assert.throws(() => action(r, { ...decision, edge: 2, answers: ["Crop"] }, "owner"), /choices changed/);
  action(r, { ...decision, edge: 2 }, "owner");
  const sent = r.visits.at(-2).decisions[0];
  assert.deepEqual([r.stage, sent.to, sent.answers, sent.answer], ["Offer", "Offer", undefined, ""]);
}
console.log("PASS  a route for fresh proposals discards the selection, even with three routes or a separate Approval");

const style = { id: "style", name: "Choose style", prompt: "Which style?", outputs: "Style." };
const legacy = (result: string, gates = [topic], to = [{ stage: "Show", when: "" }]) => {
  const d = graph(step("Offer", "Show", { gates, to }), step("Show", "end"));
  const r = begin({ ...args(d), agent: "codex" }, d, "");
  report(r, { ...ref, run: r.id, stage: r.stage, result });
  return r;
};
const twoQuestions = legacy("1. Crop\n2. Soil", [topic, style], exits.slice(0, 2));
assert.deepEqual(pendingFields(twoQuestions)[0].options.map((o) => o.label), ["1. Crop", "2. Soil"]);
action(twoQuestions, { ...take, agent: "codex", id: twoQuestions.id, version: twoQuestions.version, answers: ["2. Soil"] }, "owner");
assert.equal(pendingFields(twoQuestions)[0].kind, "text");
action(twoQuestions, { ...take, agent: "codex", id: twoQuestions.id, version: twoQuestions.version, edge: 2 }, "owner");
assert.deepEqual(twoQuestions.visits[0].decisions.map((d) => d.answers), [["2. Soil"], undefined]);
assert.equal(pendingFields(legacy("**Topics:**\n**1. Crop**\n**2. Soil**"))[0].kind, "choice");
assert.equal(pendingFields(legacy("Garden or soil?", [{ ...topic, name: "Review" }]))[0].kind, "text");
assert.equal(pendingFields(legacy("1. Read the report\n2. Ran the tests", [{ ...topic, name: "Pick winner", prompt: "Approve the winner?" }])), undefined);
for (const report of [
  "How I checked:\n1. Read the posts\n2. Compared search volume",
  "How I checked:\n**1. Read the posts**\n**2. Compared search volume**",
  "## Evidence\n1. **Read the posts**\n2. **Compared search volume**",
  "**Sources**\n**1. Journal**\n**2. Newspaper**",
  "## 1. Topics\n- Crop\n- Soil\n## 2. Styles\n- Story",
  "~~~\n1. Crop\n2. Soil\n~~~", "1. Crop\n3. Soil", "1. Crop\n2. Soil\n1. Story\n2. Loop",
]) assert.equal(pendingFields(legacy(report))[0].kind, "text", report);
console.log("PASS  legacy choices don't reuse proposals at later gates or turn report sections and evidence into buttons");

const withCode = graph(step("Draft", "Check"), step("Check", "Show"), show);
const assess = begin({ ...args(withCode), agent: "codex" }, withCode, "Review the notes");
report(assess, { run: assess.id, stage: assess.stage, version: assess.version, status: "done", result: "Drafted notes", output: { count: 11 } });
Object.assign(assess.visits[0], { files: [{ id: "notes", name: "notes.md", path: "/tmp/notes.md" }], log: "private" });
assess.visits.splice(1, 0, { stage: "Check", started: "x", decisions: [], error: "Ran out of memory." });
const proof = evidence(assess, 8192, (f) => f.path);
for (const item of ['"count":11', "Drafted notes", "/tmp/notes.md", "Ran out of memory."]) assert.ok(proof.includes(item), proof);
assert.doesNotMatch(proof, /private/);
console.log("PASS  a downstream Code step preserves the worker’s files, data, evidence and retry reason");

for (const [body, error] of [
  ['await ctx.sh("touch", ["unauthorized"])', /may not run/],
  ['return {widgets:[{id:"bad"}]}', /dashboard/],
  ['ctx.memo.n=5;return {output:"bad"}', /number/],
] as const) {
  const x = args(graph(step("Bad", "end", { ...script(body), outputType: "number" })));
  await runner.command(x, "owner");
  assert.match((await wait(x.id, "failed")).error, error);
  assert.equal(db.memo(JSON.stringify([root, x.pipeline, "Bad"])).generation, 0);
}
assert.equal(fs.existsSync(path.join(root, "unauthorized")), false);
console.log("PASS  no memo on wrong output, unauthorized dashboard or denied command");
storage.close();
