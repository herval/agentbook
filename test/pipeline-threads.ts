#!/usr/bin/env node
// A run's own thread: the run as it carries it, what each step handed over, the
// approvals it asks for and what's left of it when the machine stops. The
// threads are the machine's own record of them (the store's reducers).
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";
import { checkout } from "../plugin/cli/pipelines/discover.ts";
import type { Start } from "../plugin/cli/pipelines/engine.ts";
import { createPipelines } from "../plugin/cli/pipelines/runner.ts";
import { agentMayAnswer } from "../plugin/shared/agent-answers.ts";
import type { Op } from "../plugin/shared/ops.ts";
import { COURSE_BYTES, courseOf, runPart, type PipelineFile, type PipelineRecord } from "../plugin/shared/pipelines.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import { conversationOf, emptyState, publicState } from "../plugin/shared/store.ts";
import type { State } from "../plugin/shared/types.ts";
import { commitFactory, record, runsOn } from "./harness-pipelines.ts";

// Codex writes, its person approves and says where that goes, and Claude Code sends it.
const FILES = {
  "factory.yaml": `schemaVersion: "0.2.0"
name: Newsletter
repositories: [{ owner: example, name: sample }]
workerDefaults: { harness: { type: codex, model: "" } }
blueprint:
  worker: writer
  start: { to: draft }
  stages:
    draft:
      displayName: Draft
      worker: writer
      prompt: SECRET ORDERS
      to: pictures
    pictures:
      displayName: Pictures
      worker: writer
      prompt: Make three pictures.
      gates: { use-these: { prompt: Use these pictures?, outputs: Your OK } }
      to:
        - { stage: send, when: They fit }
        - { stage: draft, when: The text has to change }
    send:
      displayName: Send
      worker: sender
      prompt: Send it.
      gates:
        publish:
          prompt: |-
            Send to 4,210 readers?
            The test list has the issue already.
          outputs: Your OK
      to: end
`,
  "workers/writer/worker.md": "---\nworkerRole: foreman\nx-agentbook-mode: auto\n---\nYou write.",
  "workers/sender/worker.md": "---\nharness: { type: claude-code, model: \"\" }\n---\nYou send.",
};
const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-threads-")), "sample");
commitFactory(root, "newsletter", FILES);
const { revision, pipelines: [{ path: file, needs, problems }] } = await checkout(root).then((r) => r.catalog());
assert.deepEqual([...problems, ...needs], []);

mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-25T09:00:00Z") });
let machines = 0;
function scenario(input = "The bakery on the corner\nIt opens at five.") {
  const at = path.join(root, "..", `machine-${machines++}.db`);
  let storage = new Storage(at);
  const state: State = emptyState();
  Object.assign(state.agents, { codex: { id: "codex", name: "Codex", kind: "codex" }, claude: { id: "claude", name: "Claude", kind: "claude-code" } });
  const say = (op: Op) => {
    mock.timers.tick(1);
    record(state, op);
  };
  const started: Record<string, any>[] = [], sent: Record<string, any>[] = [], stopped: string[] = [], notes: string[] = [];
  const runner = () => createPipelines({
    state, storage, ...runsOn(state, say),
    async start(args) {
      started.push(args);
      say({ t: "launch.add", lid: String(args.lid), agent: String(args.agent), root, prompt: String(args.prompt), mode: args.mode, started_from: args.started_from } as Op);
      return {};
    },
    async deliver(args, ticket) {
      sent.push(args);
      say({ t: "message.add", post: String(args.post), mid: ticket.mid, from: "human", via: "dash", text: String(args.text), note: String(args.note), queue: state.sessions[String(args.post)].busy });
      return {};
    },
    withdraw: (post, mid) => say({ t: "message.drop", post, mids: [mid] }),
    stop: async (post) => { stopped.push(post); return {}; },
    going: () => false, permit: async () => null, changed: () => {},
    notice: (_, text) => { notes.push(text); },
  });
  let api = runner();
  const args: Start = { id: randomUUID(), root, workspace: "app", action: "run", version: 0, revision, path: file, agent: "codex", agents: { writer: "codex", sender: "claude" }, input };
  const run = () => storage.use(PipelineHistory).get(args.id);
  // The newest step's thread registers and takes its turn, or an earlier one's message does.
  function up(post: string, lid?: string) {
    const agent = post.split("-")[0];
    if (lid) say({ t: "session.hello", proc: `${agent}:${post}`, agent, label: post, session_id: post, launch: lid } as Op);
    const held = state.messages.find((m) => m.post === post && m.queued);
    if (held) say({ t: "message.release", post, mid: held.id });
    say({ t: "outbox.ack", oids: state.outbox.map((o) => o.oid) } as Op);
    say({ t: "session.status", post, state: "working", turn: "start" });
  }
  const done = (post: string) => say({ t: "session.status", post, state: "idle", turn: "end" });
  const step = (post: string, result: string, more: { edge?: number; status?: "done" | "failed"; files?: PipelineFile[] } = {}) => {
    const { id, version, stage } = run();
    const said = api.step(post, { run: id, version, stage, status: "done", result, ...more }).instruction;
    done(post);
    return said;
  };
  const own = () => state.sessions[args.id];
  return {
    api: () => api, args, state, say, started, sent, stopped, notes, run, up, done, step, own,
    sweep: () => api.reconcile(),
    act: (action: Start["action"], more: Partial<Start> = {}) => api.command({ ...args, agents: undefined, action, agent: run().agent, version: run().version, ...more }, "owner"),
    said: () => conversationOf(state, args.id).map((m) => [m.from, m.text]),
    asks: () => state.questions.find((q) => q.post === args.id && !q.answered),
    // Its person's answer to what it asks, as the daemon hands it on.
    async answer(value: string) {
      const q = state.questions.find((x) => x.post === args.id && !x.answered);
      say({ t: "question.answer", qid: q.id, value, by: "human" });
      await api.answered(args.id, q, "owner");
    },
    seen: () => publicState(state).sessions.find((s) => s.id === args.id),
    restart() {
      storage.close();
      storage = new Storage(at);
      api = runner();
      api.reconcile(true);
    },
  };
}

const m = scenario();
await m.api().command(m.args, "owner");
assert.deepEqual([m.own().agent, m.state.agents.pipeline.kind, m.own().proc], ["pipeline", "pipeline", `pipeline:${m.args.id}`]);
assert.deepEqual([m.seen().title, m.seen().effective, m.own().doing, m.own().repo, m.own().visibility], ["The bakery on the corner", "working", "Draft", "sample", "private"]);
assert.deepEqual(m.said(), [["human", m.args.input]]);
assert.equal(m.state.outbox.length, 0, "nothing on it waits to be sent to anyone");
assert.deepEqual([m.started[0].started_from, m.started[0].visibility], [m.args.id, "private"]);
m.up("codex-1", m.started[0].lid);
m.sweep();
assert.equal(m.state.sessions["codex-1"].started_from, m.args.id);
assert.deepEqual(m.own().pipeline.visits, [{ stage: "draft", agent: "codex", post: "codex-1", started: m.run().started, decisions: [] }]);
assert.deepEqual(m.own().pipeline.stages, [
  { stage: "draft", name: "Draft", agent: "codex", gates: [], to: [{ stage: "pictures" }] },
  { stage: "pictures", name: "Pictures", agent: "codex", gates: ["Use these"], to: [{ stage: "send", when: "They fit" }, { stage: "draft", when: "The text has to change" }] },
  { stage: "send", name: "Send", agent: "claude", gates: ["Publish"], to: [{ stage: "end" }] },
]);
assert.ok(!JSON.stringify(m.own()).includes("SECRET ORDERS") && !JSON.stringify(m.own().pipeline).includes("You write"), "what the steps are told isn't on it");
console.log("PASS  a run is one thread, which carries its steps and says what it was started with");

// Two steps of one worker are two threads.
m.step("codex-1", "Five hundred words.", { files: [{ id: "f1", name: "draft.md", path: "/work/draft.md" }] });
assert.equal(m.started.length, 2);
assert.deepEqual([m.started[1].agent, m.started[1].started_from, m.own().doing, m.own().busy], ["codex", m.args.id, "Pictures", true]);
assert.ok(m.started[1].note.includes(JSON.stringify({ step: "Draft", result: "Five hundred words.", files: ["/work/draft.md"] })), "the next one hears where the files are");
m.up("codex-2", m.started[1].lid);
assert.match(m.step("codex-2", "An oven, loaves and a street.", { files: [{ id: "f2", name: "oven.png" }, { id: "f3", name: "street.png" }] }), /approves it on the run's own thread/);
assert.deepEqual(m.said().slice(1), [["agent", "Five hundred words."], ["agent", "An oven, loaves and a street."]]);
const shown = conversationOf(m.state, m.args.id).at(-1);
assert.deepEqual(shown.files.map((f) => f.id), ["f2-shown", "f3-shown"]);
assert.deepEqual([runPart(shown.id), runPart(conversationOf(m.state, m.args.id)[0].id), runPart("m12")], [{ what: "step", visit: 1 }, { what: "input" }, null]);
const asked = m.asks();
assert.deepEqual([asked.title, asked.kind, asked.options.map((o) => o.label)], ["Use these pictures?", "choice", ["They fit", "The text has to change", "Reject"]]);
assert.deepEqual([m.own().state, m.own().busy, m.seen().effective], ["waiting", false, "needs"]);
assert.deepEqual([agentMayAnswer(asked), agentMayAnswer({ ...asked, key: "theme" })], [false, true], "an agent answers a question of its person's, and never an approval");
m.sweep();
m.restart();
assert.equal(m.state.questions.length, 1, "it asks once");
console.log("PASS  each step has a thread of its own, and an approval is a question on the run's");

// Back to the draft, in the thread that had it.
await m.answer("The text has to change");
assert.deepEqual([m.sent[0].post, m.sent[0].text, m.started.length], ["codex-1", "Back to Draft from Pictures: The text has to change", 2]);
assert.ok(m.sent[0].note.includes("An oven, loaves and a street.") && !m.sent[0].note.includes("Five hundred words."));
assert.deepEqual([m.own().state, m.own().busy, m.own().doing, m.asks()], ["working", true, "Draft", undefined]);
assert.deepEqual(m.own().pipeline.visits[1].decisions.map(({ gate, by }) => [gate, by]), [["Use these", "owner"]]);
m.up("codex-1");
m.step("codex-1", "Four hundred words.");
assert.equal(m.sent[1].post, "codex-2");
m.up("codex-2");
m.step("codex-2", "The same three.");
// Answered beside the row, with words: the question is over with too.
await m.act("approve", { answer: "The first one on top", edge: 1 });
const last = m.state.questions.at(-1);
assert.deepEqual([last.value, last.by], ["They fit", "human"]);
assert.deepEqual(m.said().at(-1), ["human", "The first one on top"]);
assert.deepEqual([m.started[2].agent, m.started[2].mode, m.started[2].started_from], ["claude", "plan", m.args.id]);
assert.match(m.started[2].prompt, /Approved · Use these — The first one on top/);
await m.api().answered(m.args.id, asked, "owner");
assert.equal(m.run().stage, "send", "an answer to an earlier question says nothing now");
m.up("claude-1", m.started[2].lid);
m.step("claude-1", "Sent to the test list.");
assert.deepEqual([m.asks().title, m.asks().detail, m.asks().kind, m.asks().options.map((o) => o.label)], ["Publish", "Send to 4,210 readers?\nThe test list has the issue already.", "approve", ["Approve", "Reject"]]);
assert.equal(m.seen().finished, undefined);
await m.answer("Approve");
assert.deepEqual([m.run().status, m.own().state, m.own().busy, m.seen().effective, m.seen().finished], ["succeeded", "idle", false, "idle", true]);
assert.equal(m.said().length, 7, "a yes with no words is no message");
assert.deepEqual(m.own().pipeline.visits.map((v) => v.post), ["codex-1", "codex-2", "codex-1", "codex-2", "claude-1"]);
console.log("PASS  a step that comes round again goes on in its thread, and a yes needs no words");

// A step that fails, then an agent that isn't here for the one after an approval.
const bad = scenario();
await bad.api().command(bad.args, "owner");
bad.up("codex-1", bad.started[0].lid);
bad.step("codex-1", "No network here. ".repeat(60).trim(), { status: "failed" });
assert.deepEqual([bad.seen().effective, bad.seen().asking.line, bad.own().failed.error], ["needs", "Draft: No network here.", "pipeline"]);
assert.equal(bad.said().at(-1)[1].length, 1019, "all of what the agent said of it");
await bad.act("retry");
assert.deepEqual([bad.own().failed, bad.own().busy, bad.sent[0].post], [null, true, "codex-1"]);
bad.up("codex-1");
bad.step("codex-1", "Five hundred words.");
bad.up("codex-2", bad.started[1].lid);
bad.step("codex-2", "Three.");
bad.state.agents.claude.hidden = true;
await bad.answer("They fit");
assert.deepEqual([bad.run().status, bad.run().visits.at(-1).stage, bad.run().visits[2].decisions.length], ["failed", "send", 1]);
assert.deepEqual([bad.own().failed.text, bad.asks()], ["Send: Choose an active agent with the matching harness.", undefined], "the answer stands, and the step says why it can't start");
await bad.act("stop");
assert.deepEqual([bad.run().status, bad.own().failed, bad.seen().effective, bad.seen().finished], ["stopped", null, "idle", undefined]);
console.log("PASS  a failure is on the run's thread, with the way on");

// Stop and Archive, as on any thread.
const halt = scenario("");
await halt.api().command(halt.args, "owner");
assert.deepEqual([halt.seen().title, halt.said()], ["Newsletter", []], "one started with nothing typed has the pipeline's name");
halt.up("codex-1", halt.started[0].lid);
await halt.api().stopped(halt.args.id);
assert.deepEqual([halt.run().status, halt.stopped, halt.own().busy, halt.notes], ["stopped", ["codex-1"], false, []]);
await halt.api().stopped(halt.args.id);
const away = scenario();
await away.api().command(away.args, "owner");
away.up("codex-1", away.started[0].lid);
away.step("codex-1", "Five hundred words.");
away.up("codex-2", away.started[1].lid);
away.step("codex-2", "Three.");
away.say({ t: "session.flag", post: away.args.id, archived: true });
away.say({ t: "question.answer", qid: away.asks().id, value: null, by: "archived" });
await away.api().stopped(away.args.id);
away.sweep();
assert.deepEqual([away.run().status, away.asks()], ["stopped", undefined]);
const put = scenario();
await put.api().command(put.args, "owner");
put.up("codex-1", put.started[0].lid);
put.say({ t: "session.flag", post: "codex-1", archived: true });
put.say({ t: "session.flag", post: put.args.id, archived: true });
put.sweep();
assert.deepEqual([put.run().status, put.run().error], ["stopped", undefined], "archived with its steps' threads, it's stopped rather than failed");
console.log("PASS  Stop ends the turn of the step at work, and an archived run doesn't go on");

// The machine stops between a run's change and the word of it on its thread.
const cut = scenario();
await cut.api().command(cut.args, "owner");
cut.up("codex-1", cut.started[0].lid);
cut.step("codex-1", "Five hundred words.");
cut.up("codex-2", cut.started[1].lid);
cut.sweep();
const kept = structuredClone(cut.state);
cut.step("codex-2", "Three.");
for (const k of ["sessions", "messages", "questions", "files", "outbox"] as const) (cut.state as any)[k] = kept[k];
assert.deepEqual([cut.run().status, cut.own().pipeline.status, cut.asks()], ["waiting", "running", undefined]);
cut.restart();
assert.deepEqual([cut.own().pipeline.status, cut.asks()?.title, cut.said().at(-1)], ["waiting", "Use these pictures?", ["agent", "Three."]]);
const before = JSON.stringify([cut.state.messages, cut.state.questions, cut.own()]);
cut.restart();
assert.equal(JSON.stringify([cut.state.messages, cut.state.questions, cut.own()]), before, "and nothing twice");
// Its thread, too. A run that's over stays gone with its thread.
delete cut.state.sessions[cut.args.id];
cut.restart();
assert.ok(cut.own());
await cut.act("stop");
delete cut.state.sessions[cut.args.id];
cut.restart();
assert.equal(cut.own(), undefined);
console.log("PASS  a restart catches the thread up with the run, once");

// A big one: the routes' conditions go before anything else does.
const wide = { ...m.run() } as PipelineRecord;
const stages = Array.from({ length: 200 }, (_, i) => ({ ...wide.definition.graph.stages[1], id: `stage-${i}`, name: "Pictures ".repeat(20), to: Array.from({ length: 8 }, () => ({ stage: "send", when: "They fit ".repeat(60) })) }));
wide.definition = { ...wide.definition, graph: { ...wide.definition.graph, stages: [...wide.definition.graph.stages, ...stages] } };
const course = courseOf(wide);
assert.ok(JSON.stringify(course).length < COURSE_BYTES, String(JSON.stringify(course).length));
assert.deepEqual([course.stages.length, course.stages[4].to[0]], [203, { stage: "send" }]);
console.log("PASS  a run of any size fits on its thread");
mock.timers.reset();
