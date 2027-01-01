#!/usr/bin/env node
// A change to a workflow, asked of an agent: what it's told, what it hands back, and what becomes of a request whose
// agent says no, goes quiet or is stopped. The threads are the machine's own record of them, as in pipeline-agents.ts.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { brief, handed, shown } from "../plugin/cli/pipelines/asks.ts";
import type { Start } from "../plugin/cli/pipelines/engine.ts";
import { createPipelines } from "../plugin/cli/pipelines/runner.ts";
import type { LaunchOp, MessageOp, Op } from "../plugin/shared/ops.ts";
import type { Draft } from "../plugin/shared/pipeline-draft.ts";
import type { Mode } from "../plugin/shared/runtimes.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { emptyState } from "../plugin/shared/store.ts";
import type { State } from "../plugin/shared/types.ts";
import { record, runsOn } from "./harness-pipelines.ts";

let passed = 0;
async function test(name: string, f: () => unknown) {
  await f();
  passed++;
  console.log(`PASS  ${name}`);
}
const step = (id: string, name: string, more: object = {}) => ({ id, name, worker: "reviewer", harness: "codex", model: "", effort: "", mode: "plan" as Mode, prompt: `${name}.`, inputs: "", outputs: "", gates: [], to: [{ stage: "end", when: "" }], ...more });
const draft = (): Draft => ({
  name: "Review a change", start: "inspect",
  steps: [
    step("inspect", "Inspect", { model: "gpt-6-astra", outputs: "Findings", gates: [{ id: "inspect/scope", name: "Scope", prompt: "Right files?", outputs: "Yes or no" }], to: [{ stage: "verify", when: "Something to verify" }, { stage: "report", when: "Nothing" }] }),
    step("verify", "Verify", { worker: "checker", harness: "claude-code", to: [{ stage: "report", when: "" }] }),
    step("report", "Report"),
  ],
  schedules: [{ id: "monday", crons: ["0 11 * * 1"], input: "Last week" }],
});

await test("an agent sees the workflow without what's empty or the editor's own", () => {
  const seen = JSON.parse(shown(draft(), 20000));
  assert.deepEqual(seen.steps[2], { id: "report", name: "Report", harness: "codex", mode: "plan", prompt: "Report.", to: [{ stage: "end" }] });
  assert.deepEqual(seen.schedules, [{ id: "monday", crons: ["0 11 * * 1"], input: "Last week" }]);
  assert.doesNotMatch(JSON.stringify(seen), /worker|"on"/);
});

await test("what's left out of the answer stays, and what isn't on a list goes", () => {
  const was = draft();
  const next = handed(was, { steps: [{ id: "inspect" }, { id: "tests", name: "Check the tests", harness: "claude-code", prompt: "Read the tests.", to: "report" }, { id: "report", prompt: "Report it all." }].map((s) => (s.id === "inspect" ? { ...s, to: [{ stage: "tests" }] } : s)) });
  assert.deepEqual(next.steps.map((s) => s.id), ["inspect", "tests", "report"]);
  assert.deepEqual(next.steps[0], { ...was.steps[0], to: [{ stage: "tests", when: "" }] });
  assert.deepEqual(next.steps[1], step("tests", "Check the tests", { worker: "reviewer", harness: "claude-code", prompt: "Read the tests.", to: [{ stage: "report", when: "" }] }));
  assert.equal(next.steps[2].prompt, "Report it all.");
  assert.deepEqual(next.schedules, was.schedules);
  assert.deepEqual(handed(was, JSON.stringify({ schedules: [] })).schedules, []);
  assert.equal(handed(was, { steps: [{ id: "report" }] }).start, "report", "the start follows the first step where the old one went");
});

await test("a step that goes to another agent doesn't keep the model, the effort or who did it", () => {
  const was = draft();
  Object.assign(was.steps[0], { effort: "high", agent: "codex-2" });
  assert.doesNotMatch(shown(was, 20000), /codex-2/, "which of your agents has a step is the machine's own");
  const inspect = (more: object) => {
    const [{ harness, agent, model, effort, mode }] = handed(was, { steps: [{ id: "inspect", ...more }, { id: "verify" }, { id: "report" }] }).steps;
    return [harness, agent, model, effort, mode];
  };
  assert.deepEqual(inspect({}), ["codex", "codex-2", "gpt-6-astra", "high", "plan"]);
  assert.deepEqual(inspect({ harness: "claude-code" }), ["claude-code", undefined, "", "", "plan"]);
  assert.deepEqual(inspect({ harness: "hermes", effort: "low" }), ["hermes", undefined, "", "low", "ask"], "Hermes has no Plan mode");
  assert.deepEqual(inspect({ model: "gpt-6.1-sol" }), ["codex", "codex-2", "gpt-6.1-sol", "", "plan"]);
  assert.deepEqual(inspect({ model: "gpt-6-astra", effort: "" }), ["codex", "codex-2", "gpt-6-astra", "", "plan"]);
});

await test("a step can be let change files, and stop", () => {
  const was = draft();
  was.steps[2].mode = "auto";
  assert.equal(JSON.parse(shown(was, 20000)).steps[2].mode, "auto");
  const { steps } = handed(was, { steps: [{ id: "inspect", mode: "full" }, { id: "verify" }, { id: "report", mode: "plan" }, { id: "more", name: "More", prompt: "More.", to: "end" }] });
  assert.deepEqual(steps.map((s) => s.mode), ["full", "plan", "plan", "plan"]);
  assert.throws(() => handed(was, { steps: [{ id: "inspect", mode: "yolo" }, { id: "verify" }, { id: "report" }] }), /inspect\.mode is one of plan, ask, auto, full/);
});

await test("approvals keep their ids, also on another step, and new ones get their own", () => {
  const { steps } = handed(draft(), { steps: [{ id: "inspect", gates: [] }, { id: "verify", gates: [{ id: "inspect/scope" }, { name: "Findings", prompt: "Are they right?" }] }, { id: "report", gates: [{ id: "inspect/scope", name: "Again" }] }] });
  assert.deepEqual(steps.map((s) => s.gates.map((g) => `${g.id} ${g.name}`)), [[], ["inspect/scope Scope", "gate-1 Findings"], ["gate-2 Again"]]);
});

await test("a long text goes out cut, and one that comes back cut is still whole", () => {
  const was = draft();
  was.steps[1].prompt = "Look. ".repeat(1000).trim();
  const room = 3000;
  const seen = shown(was, room);
  assert.ok(seen.length <= room);
  const cut = JSON.parse(seen).steps[1].prompt;
  assert.match(cut, /… \[\d+ more characters\]$/);
  assert.equal(handed(was, { steps: [{ id: "inspect" }, { id: "verify", prompt: cut }, { id: "report" }] }).steps[1].prompt, was.steps[1].prompt);
  assert.throws(() => shown({ ...was, steps: Array.from({ length: 60 }, (_, i) => step(`s${i}`, "A step")) }, 1500), /too long to ask about/);
  assert.match(brief("x", { ...was, steps: was.steps.map((s) => ({ ...s, prompt: was.steps[1].prompt, inputs: was.steps[1].prompt })) }, { kind: "codex", here: ["codex"] }), /are cut here/);
});

await test("what can't be a workflow is said in words the agent can act on", () => {
  const no = (given: unknown, why: RegExp) => assert.throws(() => handed(draft(), given), why);
  no({ stages: [] }, /workflow has no stages\. A workflow has name, start, steps, schedules\./);
  no({ steps: [{ id: "inspect", instructions: "Look" }] }, /steps\[0\] has no instructions\. A step has id, name, harness/);
  no({ steps: [{ id: "inspect", to: "gone" }] }, /inspect goes to gone, which isn't a step/);
  no({ steps: [{ id: "inspect" }, { id: "verify" }, { id: "report" }, { id: "more", harness: "openclaw", to: "end" }] }, /more\.harness isn't an agent that can do a step/);
  no({ schedules: [{ id: "daily", crons: ["at nine"] }] }, /isn't a schedule: five fields in UTC/);
  no([], /workflow isn't an object/);
});

await test("a module edit preserves other grants and cannot substitute a dashboard", () => {
  const original = draft();
  const script = { code: "export default () => null", reach: { commands: ["gh"], tools: [] }, dashboard: { page: "p", keeps: ["widget"] } };
  const single = { ...original, steps: [{ ...original.steps[0], harness: "code", model: "", effort: "", agent: undefined, script, to: [{ stage: "end", when: "" }] }] };
  const change = (s: unknown) => handed(single, { steps: [{ id: single.start, script: s }] });
  const code = "export default () => ({summary:'OK'})";
  assert.deepEqual(change({ code }).steps[0].script, { ...script, code });
  assert.throws(() => change({ dashboard: { page: "another" } }), /dashboard/);
  assert.throws(() => change({ reach: { commands: ["sh -c touch"] } }), /commands/);
  assert.throws(() => handed(original, { steps: [{ id: original.start, script }] }), /existing Code/);
});
await test("the person's clock goes with the schedule's UTC", () => {
  const said = brief("ask-1", draft(), { kind: "claude-code", here: ["codex", "claude-code"], zone: "America/Sao_Paulo" });
  assert.match(said, /The person's clock is America\/Sao_Paulo, GMT-03:00 now/);
  assert.match(said, /"codex" or "claude-code"/);
  assert.match(said, /Stay in Plan mode to the end/);
  assert.doesNotMatch(brief("ask-1", draft(), { kind: "codex", here: ["codex"], zone: "nowhere" }), /nowhere|Stay in Plan mode/);
});

/* ---------- its thread ---------- */

mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-26T12:00:00Z") });
const root = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-asks-"));
let files = 0;
function scenario() {
  const storage = new Storage(path.join(root, `machine-${files++}.db`));
  const state: State = emptyState();
  Object.assign(state.agents, { codex: { id: "codex", name: "Codex", kind: "codex" }, claude: { id: "claude", name: "Claude", kind: "claude-code" } });
  const say = (op: Op) => {
    mock.timers.tick(1);
    record(state, op);
  };
  let procs = 0;
  const started: Record<string, any>[] = [], sent: Record<string, any>[] = [], stopped: string[] = [], dropped: string[] = [];
  const wrong = { start: "" };
  const api = createPipelines({
    state, storage, ...runsOn(state, say),
    start: async (args) => {
      if (wrong.start) return { error: wrong.start };
      started.push(args);
      say({ t: "launch.add", lid: String(args.lid), agent: String(args.agent), root, prompt: String(args.prompt), noted: true, mode: "plan" } as LaunchOp);
      return {};
    },
    deliver: async (args, ticket) => {
      sent.push(args);
      say({ t: "message.add", post: String(args.post), mid: ticket.mid, from: "human", via: "dash", text: args.text, note: args.note, queue: state.sessions[String(args.post)].busy } as MessageOp);
      return {};
    },
    withdraw: (_, mid) => void dropped.push(mid),
    stop: async (post) => { stopped.push(post); return {}; },
    going: () => false, permit: async () => null, changed: () => {}, notice: () => {},
  });
  const ask = async (more: Partial<Start> = {}) => {
    const id = randomUUID();
    const r = await api.command({ id, root, workspace: "app", action: "ask", version: 0, revision: "abc", path: "", agent: "claude", input: "Check the tests too", draft: draft(), ...more }, "owner");
    return { id, r };
  };
  const read = (id: string) => api.read({ root, view: "ask", id } as Parameters<typeof api.read>[0]).then((r) => (r as { ask: any }).ask);
  const turn = (post: string, end = false, failed?: string) => say({ t: "session.status", post, state: end ? "idle" : "working", turn: end ? "end" : "start", failed } as Op);
  function up(post: string, lid: string) {
    say({ t: "session.hello", proc: `${post}-${++procs}`, agent: post.startsWith("claude") ? "claude" : "codex", label: post, session_id: post, launch: lid } as Op);
    say({ t: "session.mode", post, mode: "plan" } as unknown as Op);
    state.sessions[post].mode = "plan";
    turn(post);
  }
  return { api, state, say, started, sent, stopped, dropped, wrong, ask, read, turn, up };
}
const three = [{ id: "inspect" }, { id: "verify" }, { id: "report" }];

await test("a request starts one private thread in Plan mode, whose answer the page reads", async () => {
  const m = scenario();
  const { id } = await m.ask();
  const [{ lid, note, ...args }] = m.started;
  assert.deepEqual(args, { agent: "claude", root, worktree: false, mode: "plan", effort: "low", locked: true, visibility: "private", prompt: "Edit Review a change\n\nCheck the tests too" });
  assert.ok(note.includes(id) && note.includes('"Something to verify"'));
  assert.deepEqual(await m.read(id), { status: "working", post: undefined, draft: undefined, said: undefined, error: undefined });
  m.up("claude-1", lid);
  assert.throws(() => m.api.edit("claude-2", { ask: id, workflow: { name: "Mine" } }), /No matching request/);
  assert.throws(() => m.api.edit("claude-1", { ask: id, workflow: { steps: [...three, { id: "tests", name: "Check the tests", to: "end" }] } }), /Nothing leads to Check the tests\. Fix that/);
  assert.throws(() => m.api.edit("claude-1", { ask: id, workflow: { steps: three } }), /Nothing in it is different/);
  assert.equal((await m.read(id)).status, "working");
  assert.match(m.api.edit("claude-1", { ask: id, workflow: { steps: [three[0], three[1], { id: "report", to: "tests" }, { id: "tests", name: "Check the tests", prompt: "Read them.", to: "end" }] } }).instruction, /not saved/);
  const got = await m.read(id);
  assert.deepEqual([got.status, got.post, got.draft.steps.length], ["done", "claude-1", 4]);
  assert.throws(() => m.api.edit("claude-1", { ask: id, workflow: { name: "Again" } }), /no longer waits/);
  assert.equal((await m.ask({ agent: "gemini" }).catch((e) => e.message)), "Choose an active Claude Code or Codex agent.");
});

await test("the next request goes to the same thread, with the workflow as it stands by then", async () => {
  const m = scenario();
  const { id } = await m.ask();
  m.up("claude-1", m.started[0].lid);
  m.api.edit("claude-1", { ask: id, workflow: { name: "Review" } });
  m.turn("claude-1", true);
  const next = await m.ask({ after: id, input: "Shorter", draft: { ...draft(), name: "Mine now" } });
  assert.deepEqual([next.r, m.started.length, m.sent.length], [{ id: next.id }, 1, 1]);
  assert.deepEqual([m.sent[0].post, m.sent[0].text, m.sent[0].queue], ["claude-1", "Shorter", true]);
  assert.ok(m.sent[0].note.includes("Mine now") && m.sent[0].note.includes(next.id) && m.sent[0].note.length < m.started[0].note.length);
  // The turn before is no answer to this one.
  mock.timers.tick(20000);
  assert.equal((await m.read(next.id)).status, "working");
  m.say({ t: "session.archive", post: "claude-1", archived: true } as unknown as Op);
  m.state.sessions["claude-1"].archived = new Date().toISOString() as never;
  assert.deepEqual((await m.ask({ after: next.id })).r, { gone: true }, "a thread that left takes no more: the page starts another");
  assert.deepEqual((await m.ask({ after: randomUUID() })).r, { gone: true });
  assert.equal(m.started.length, 1);
});

await test("an agent that hands nothing back is heard, once it has gone quiet", async () => {
  const m = scenario();
  const { id } = await m.ask();
  m.up("claude-1", m.started[0].lid);
  m.say({ t: "message.add", post: "claude-1", from: "agent", via: "terminal", text: "Which tests: unit or browser?" } as MessageOp);
  m.turn("claude-1", true);
  assert.equal((await m.read(id)).status, "working");
  mock.timers.tick(6000);
  const { status, said } = await m.read(id);
  assert.deepEqual([status, said], ["done", "Which tests: unit or browser?"]);
  assert.throws(() => m.api.edit("claude-1", { ask: id, workflow: { name: "Late" } }), /no longer waits/);
});

await test("a request that can't be answered says why", async () => {
  const m = scenario();
  m.wrong.start = "Claude Code isn't signed in.";
  await assert.rejects(m.ask(), /isn't signed in/);
  m.wrong.start = "";
  const none = await m.ask();
  mock.timers.tick(181000);
  assert.deepEqual([(await m.read(none.id)).status, (await m.read(none.id)).error], ["failed", "Claude didn't start within 3 minutes."]);
  const limit = await m.ask({ agent: "codex" });
  m.up("codex-1", m.started.at(-1).lid);
  m.turn("codex-1", true, "Usage limit reached.");
  assert.match((await m.read(limit.id)).error, /limit/i);
  const slow = await m.ask();
  m.up("claude-9", m.started.at(-1).lid);
  mock.timers.tick(10 * 60e3 + 1);
  assert.equal((await m.read(slow.id)).error, "No answer within 10 minutes.");
  assert.deepEqual(m.stopped, ["claude-9"]);
  assert.deepEqual(await m.read(randomUUID()), { status: "lost" }, "one the machine doesn't know");
});

await test("Stop ends the turn, also one that's only about to start", async () => {
  const m = scenario();
  const { id } = await m.ask();
  await m.api.command({ id, root, workspace: "app", action: "stop", version: 0, revision: "abc", path: "", agent: "claude" }, "owner");
  assert.deepEqual(m.stopped, []);
  m.up("claude-1", m.started[0].lid);
  m.api.reconcile();
  m.api.reconcile();
  assert.deepEqual(m.stopped, ["claude-1"]);
  assert.throws(() => m.api.edit("claude-1", { ask: id, workflow: { name: "Late" } }), /no longer waits/);
});

fs.rmSync(root, { recursive: true, force: true });
console.log(`\nAll passed: ${passed}`);
