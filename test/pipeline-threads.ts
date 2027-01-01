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
import { createFallbacks, type FallbackHost } from "../plugin/cli/fallbacks.ts";
import { checkout } from "../plugin/cli/pipelines/discover.ts";
import type { Start } from "../plugin/cli/pipelines/engine.ts";
import { createPipelines } from "../plugin/cli/pipelines/runner.ts";
import { agentMayAnswer } from "../plugin/shared/agent-answers.ts";
import type { Op, OpOf } from "../plugin/shared/ops.ts";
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
  // What went on record, and how much more does before the machine stops.
  let ops = 0;
  let left = Infinity;
  const say = (op: Op) => {
    if (left-- <= 0) throw Error("The machine stopped.");
    ops++;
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
  const step = async (post: string, result: string, more: { edge?: number; status?: "done" | "failed"; files?: PipelineFile[]; fields?: unknown } = {}) => {
    const { id, version, stage } = run();
    const said = await api.step(post, { run: id, version, stage, status: "done", result, ...more }).instruction;
    done(post);
    api.reap();
    await new Promise<void>((resolve) => setImmediate(resolve));
    return said;
  };
  const own = () => state.sessions[args.id];
  return {
    api: () => api, args, state, say, started, sent, stopped, notes, run, up, done, step, own,
    sweep: () => api.reconcile(),
    count: () => ops,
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
    cut: (after: number) => { left = after; },
    restart() {
      left = Infinity;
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
  { stage: "draft", name: "Draft", agent: "codex", mode: "auto", gates: [], to: [{ stage: "pictures" }] },
  { stage: "pictures", name: "Pictures", agent: "codex", mode: "auto", gates: ["Use these"], to: [{ stage: "send", when: "They fit" }, { stage: "draft", when: "The text has to change" }] },
  { stage: "send", name: "Send", agent: "claude", mode: "plan", gates: ["Publish"], to: [{ stage: "end" }] },
]);
assert.ok(!JSON.stringify(m.own()).includes("SECRET ORDERS") && !JSON.stringify(m.own().pipeline).includes("You write"), "what the steps are told isn't on it");
console.log("PASS  a run is one thread, which carries its steps and says what it was started with");

// Two steps of one worker are two threads.
await m.step("codex-1", "Five hundred words.", { files: [{ id: "f1", name: "draft.md", path: "/work/draft.md" }] });
assert.equal(m.started.length, 2);
assert.deepEqual([m.started[1].agent, m.started[1].started_from, m.own().doing, m.own().busy], ["codex", m.args.id, "Pictures", true]);
assert.ok(m.started[1].note.includes(JSON.stringify({ step: "Draft", result: "Five hundred words.", files: ["/work/draft.md"] })), "the next one hears where the files are");
m.up("codex-2", m.started[1].lid);
assert.match(await m.step("codex-2", "An oven, loaves and a street.", { files: [{ id: "f2", name: "oven.png" }, { id: "f3", name: "street.png" }] }), /approves it on the run's own thread/);
assert.deepEqual(m.said().slice(1), [["agent", "Five hundred words."], ["agent", "An oven, loaves and a street."]]);
const shown = conversationOf(m.state, m.args.id).at(-1);
assert.deepEqual(shown.files.map((f) => f.id), ["f2-shown", "f3-shown"]);
assert.deepEqual([runPart(shown.id), runPart(conversationOf(m.state, m.args.id)[0].id), runPart("m12")], [{ what: "step", visit: 1 }, { what: "input" }, null]);
const asked = m.asks();
assert.deepEqual([asked.title, asked.kind, asked.options.map((o) => o.label)], ["Use these pictures?", "choice", ["They fit", "The text has to change", "Send back to Pictures"]]);
assert.deepEqual([m.own().state, m.own().busy, m.seen().effective], ["waiting", false, "needs"]);
assert.deepEqual([agentMayAnswer(asked), agentMayAnswer({ ...asked, key: "theme" })], [false, true], "an agent answers a question of its person's, and never an approval");
m.sweep();
m.restart();
assert.equal(m.state.questions.length, 1, "it asks once");
console.log("PASS  each step has a thread of its own, and an approval is a question on the run's");

// Neither a route button from an older page nor an agent can choose an option.
// The form and the matching human decision both survive a restart.
const form = scenario();
await form.api().command(form.args, "owner");
form.up("codex-1", form.started[0].lid);
const field = { label: "Cover", kind: "choice", options: ["Oven|With bread", "Street", "They fit"] };
await assert.rejects(form.step("codex-1", "No approval here.", { fields: [field] }), /No approval/);
await form.step("codex-1", "Draft.");
form.up("codex-2", form.started[1].lid);
assert.match(form.started[1].note, /Use these pictures\?.*include fields in ab_pipeline_step/);
for (const wrong of [{ ...field, value: "Oven" }, { ...field, optional: true }, { ...field, options: ["One", "One"] }, { label: "Upload", kind: "file" }])
  await assert.rejects(form.step("codex-2", "Pictures.", { fields: [wrong] }));
await form.step("codex-2", "Pictures.", { fields: [field] });
const fq = form.asks();
assert.deepEqual([fq.kind, fq.options, fq.fields[0].options[0], agentMayAnswer(fq)], ["form", [], { label: "Oven", detail: "With bread" }, false]);
assert.ok(!JSON.stringify(form.own().pipeline).includes("Oven"), "unselected choices aren't in the shared course");
form.restart();
assert.equal(form.asks().id, fq.id);
// The run was backed up while waiting, with an older copy of the question
// that only carried the two route buttons. Upgrade that copy exactly once.
delete fq.fields;
fq.kind = "approve";
fq.options = [{ label: "They fit", detail: "" }, { label: "The text has to change", detail: "" }];
form.restart();
const restored = form.asks();
assert.notEqual(restored.id, fq.id);
assert.deepEqual([restored.kind, restored.key, restored.fields[0].label], ["form", fq.key, "Cover"]);
assert.equal(form.state.questions.filter((q) => !q.answered).length, 1);
form.restart();
assert.equal(form.asks().id, restored.id);
await form.answer("They fit");
assert.equal(form.run().status, "waiting");
assert.equal(form.asks().kind, "form");
await assert.rejects(form.act("approve", { edge: 1, answer: "Oven" }), /Choose/);
await assert.rejects(form.act("approve", { edge: 1, answers: ["Other"] }), /Pick/);
await assert.rejects(form.act("approve", { answers: ["Street"] }), /route/);
await form.act("approve", { edge: 1, answers: ["Street"], answer: "Crop the sky." });
assert.equal(form.run().stage, "send");
const picked = "Cover: Street\n\nCrop the sky.";
assert.deepEqual(form.said().at(-1), ["human", picked]);
assert.deepEqual(form.state.questions.at(-1).answers, ["Street"]);
assert.ok(form.started.at(-1).prompt.includes(picked));
assert.equal(form.run().visits[1].edge, 0);
form.restart();
assert.equal(form.said().filter(([, text]) => text === picked).length, 1);
assert.deepEqual(form.run().visits[1].decisions[0].answers, ["Street"]);
console.log("PASS  a visit keeps the owner's selection separate from the route, across restart and duplicate answers");

// What a step's agent sends on its own thread (ab_file) goes with its result, as what the report names does.
const f = scenario();
const sends = (post: string, fid: string, name: string, more = {}) => f.say({ t: "file.add", fid, post, from: "agent", name, stored: fid, ...more } as Op);
const over = (n: number) => f.run().visits[n].files?.map((x) => x.id);
await f.api().command(f.args, "owner");
f.up("codex-1", f.started[0].lid);
sends("codex-1", "first", "draft.md");
sends("codex-1", "second", "draft.md");
sends("codex-1", "both", "outline.md");
sends("codex-1", "chart", "chart.png", { embedded: true });
sends("codex-1", "theirs", "brief.pdf", { from: "human" });
await f.step("codex-1", "Five hundred words.", { files: [{ id: "named", name: "outline.md" }] });
assert.deepEqual(over(0), ["named", "second"], "the newest of a name, none twice, and none that's part of a card or someone else's");
assert.deepEqual(conversationOf(f.state, f.args.id).at(-1).files.map((x) => x.id), ["named-shown", "second-shown"]);
assert.ok(f.started[1].note.includes('"files":["outline.md","draft.md"]'), "the next step hears of both");
// One sent before a Stop is still there to hand over, and one sent once a step was over isn't the next result's.
f.up("codex-2", f.started[1].lid);
sends("codex-2", "oven", "oven.png");
await f.act("stop");
f.done("codex-2");
await f.act("retry");
f.up("codex-2");
await f.step("codex-2", "An oven.");
assert.deepEqual([f.run().visits.map((v) => v.post), over(1), over(2)], [["codex-1", "codex-2", "codex-2"], undefined, ["oven"]]);
sends("codex-1", "aside", "aside.md");
await f.act("back", { to: "draft", answer: "Shorter" });
f.up("codex-1");
sends("codex-1", "third", "draft.md");
await f.step("codex-1", "Four hundred words.");
assert.deepEqual(over(3), ["third"]);
f.up("codex-2");
for (let n = 1; n <= 14; n++) sends("codex-2", `p${n}`, `page-${n}.png`);
await f.step("codex-2", "Fourteen pages.");
assert.deepEqual(over(4), Array.from({ length: 12 }, (_, n) => `p${n + 3}`), "the newest twelve, in the order they were sent");
console.log("PASS  a file a step's agent sends on its thread goes with the result, once");

// Back to the draft, in the thread that had it.
await m.answer("The text has to change");
assert.deepEqual([m.sent[0].post, m.sent[0].text, m.started.length], ["codex-1", "Back to Draft from Pictures: The text has to change", 2]);
assert.ok(m.sent[0].note.includes("An oven, loaves and a street.") && !m.sent[0].note.includes("Five hundred words."));
assert.deepEqual([m.own().state, m.own().busy, m.own().doing, m.asks()], ["working", true, "Draft", undefined]);
assert.deepEqual(m.own().pipeline.visits[1].decisions.map(({ gate, by }) => [gate, by]), [["Use these", "owner"]]);
m.up("codex-1");
await m.step("codex-1", "Four hundred words.");
assert.equal(m.sent[1].post, "codex-2");
m.up("codex-2");
await m.step("codex-2", "The same three.");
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
await m.step("claude-1", "Sent to the test list.");
assert.deepEqual([m.asks().title, m.asks().detail, m.asks().kind, m.asks().options.map((o) => o.label)], ["Publish", "Send to 4,210 readers?\nThe test list has the issue already.", "approve", ["Approve", "Send back to Send"]]);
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
await bad.step("codex-1", "No network here. ".repeat(60).trim(), { status: "failed" });
assert.deepEqual([bad.seen().effective, bad.seen().asking.line, bad.own().failed.error], ["needs", "Draft: No network here.", "pipeline"]);
assert.equal(bad.said().at(-1)[1].length, 1019, "all of what the agent said of it");
assert.match(bad.own().pipeline.visits[0].error, /^No network here\. .{180,}…$/, "where there's room for a line, a cut one says so");
await assert.rejects(bad.act("retry", { answer: "x".repeat(1601) }), /1 to 1600 characters/);
await bad.act("retry", { answer: " The menu is in the window. " });
assert.deepEqual([bad.own().failed, bad.own().busy, bad.sent[0].post, bad.sent[0].text], [null, true, "codex-1", "Retry Draft\n\nThe menu is in the window."]);
assert.deepEqual(bad.said().at(-1), ["human", "The menu is in the window."], "what its person answered is on the run too");
bad.up("codex-1");
await bad.step("codex-1", "Five hundred words.");
bad.up("codex-2", bad.started[1].lid);
await bad.step("codex-2", "Three.");
bad.state.agents.claude.hidden = true;
await bad.answer("They fit");
assert.deepEqual([bad.run().status, bad.run().visits.at(-1).stage, bad.run().visits[2].decisions.length], ["failed", "send", 1]);
assert.deepEqual([bad.own().failed.text, bad.asks()], ["Send: Claude isn't active on this machine.", undefined], "the answer stands, and the step says why it can't start");
assert.deepEqual([bad.said().at(-1), bad.own().pipeline.visits.map((v) => [v.error?.split(".")[0], v.told])], [["agent", "Ended without a result."], [["No network here", true], [undefined, undefined], [undefined, undefined], ["Claude isn't active on this machine", undefined]]], "but not in a message, which everyone on the run reads: only what its agent says is one");
await bad.act("stop");
assert.deepEqual([bad.run().status, bad.own().failed, bad.seen().effective, bad.seen().finished], ["stopped", null, "idle", undefined]);
console.log("PASS  a failure is on the run's thread, with the way on");

// An agent out of usage on a step. The run is what needs its person, and the step's thread stays with that agent, which
// would otherwise hand over to another whose word on the step the run doesn't take.
const out = scenario();
out.state.agents.codex.fallbacks = { auto: true, list: [{ agent: "claude" }] };
const taken: string[] = [];
const fallbacks = createFallbacks({
  state: out.state, commit: (op) => (op.t === "session.fallback" && taken.push((op as OpOf<"session.fallback">).post), out.say(op as Op)), log: () => {}, launchId: randomUUID, person: () => "Oscar",
  ready: () => true, limits: async () => null, switches: () => false, start: async () => ({}), came: async () => false, trust: async () => {}, stop: async () => ({}), live: () => null, helpers: () => false, settle: () => {}, release: () => {},
} satisfies FallbackHost);
const cutShort = (post: string) => {
  const op = { t: "session.status", post, state: "idle", turn: "end", failed: "rate_limit", text: "Codex is out of usage until 21:00." } as const;
  out.say(op);
  fallbacks.heard(op);
};
await out.api().command(out.args, "owner");
out.up("codex-1", out.started[0].lid);
out.sweep();
cutShort("codex-1");
const on1 = () => publicState(out.state).sessions.find((s) => s.id === "codex-1");
assert.deepEqual([on1().effective, on1().failed.text, taken], ["idle", "Codex is out of usage until 21:00.", []]);
out.sweep();
assert.deepEqual([out.run().status, out.seen().effective, out.seen().asking.line], ["failed", "needs", "Draft: Codex is out of usage until 21:00."]);
assert.match(String((await fallbacks.go("codex-1")).error), /on the run's thread/);
// What its person asks of that agent afterwards is a turn like any other's.
out.say({ t: "message.add", post: "codex-1", from: "human", via: "dash", text: "What do you have so far?" } as Op);
out.up("codex-1");
out.say({ t: "session.status", post: "codex-1", state: "idle", turn: "end", failed: "rate_limit", text: "Still out." });
assert.equal(on1().effective, "needs");
out.say({ t: "session.hello", proc: "codex:other", agent: "codex", label: "other", session_id: "other" } as Op);
cutShort("other");
assert.deepEqual(taken, ["other"], "a thread that's no step is handed over");
console.log("PASS  a step's agent that can't go on leaves that to the run");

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
await away.step("codex-1", "Five hundred words.");
away.up("codex-2", away.started[1].lid);
await away.step("codex-2", "Three.");
// Archived: the server closes what it asks, then stops it.
away.say({ t: "question.answer", qid: away.asks().id, value: null, by: "archived" });
await away.api().stopped(away.args.id);
away.sweep();
assert.deepEqual([away.run().status, away.asks()], ["stopped", undefined]);
console.log("PASS  Stop ends the turn of the step at work, and an archived run doesn't go on");

// Stop keeps the run's place, at work and at an approval, and Go on takes it up from there.
const on = scenario();
await on.api().command(on.args, "owner");
await on.api().stopped(on.args.id);
await assert.rejects(on.act("retry"), /Draft is still starting/, "its first thread isn't there yet, and a second would do the same work");
on.up("codex-1", on.started[0].lid);
on.sweep();
assert.deepEqual(on.stopped, ["codex-1"], "the turn that was still to come is stopped as it starts");
on.done("codex-1");
await on.act("retry");
assert.deepEqual([on.sent[0].post, on.sent[0].text, on.started.length, on.run().status, on.own().doing], ["codex-1", "Go on with Draft", 1, "running", "Draft"]);
assert.ok(on.sent[0].note.includes(`"version":${on.run().version}`));
on.up("codex-1");
await on.step("codex-1", "Five hundred words.");
on.up("codex-2", on.started[1].lid);
await on.step("codex-2", "Three.");
await on.act("stop");
assert.deepEqual([on.run().status, on.asks(), on.own().pipeline.visits.at(-1).finished], ["stopped", undefined, undefined]);
await on.act("retry");
assert.deepEqual([on.run().status, on.asks().title, on.seen().effective, on.run().visits.length, on.sent.length], ["waiting", "Use these pictures?", "needs", 3, 1], "it asks again, and nobody works for that");
console.log("PASS  Stop keeps the run's place, and Go on takes it up from there");

// Sent back to the step it's about, from the question, then to an earlier one with a note.
await on.answer("Send back to Pictures");
assert.deepEqual([on.sent[1].post, on.sent[1].text], ["codex-2", "Sent back to Pictures at Use these"]);
on.up("codex-2");
await on.step("codex-2", "Three more.");
await assert.rejects(on.act("back", { to: "send" }), /ran already/);
await on.act("back", { to: "draft", answer: "The oven is from 1974." });
assert.deepEqual([on.state.questions.at(-1).value, on.state.questions.at(-1).by], ["Send back to Draft", "human"]);
assert.deepEqual([on.sent[2].post, on.sent[2].text], ["codex-1", "Sent back to Draft at Use these\n\nThe oven is from 1974."]);
assert.deepEqual(on.said().at(-1), ["human", "The oven is from 1974."]);
assert.deepEqual(on.own().pipeline.visits.map((v) => [v.stage, v.decisions[0]?.to]), [["draft", undefined], ["draft", undefined], ["pictures", "pictures"], ["pictures", "draft"], ["draft", undefined]]);
assert.deepEqual([on.own().pipeline.visits[3].edge, !!on.own().pipeline.visits[3].finished], [undefined, true]);
on.up("codex-1");
await on.step("codex-1", "Six hundred words.");
assert.ok(!on.sent[3].note.includes("Three more.") && on.sent[3].note.includes("Six hundred words."));
on.up("codex-2");
await on.step("codex-2", "Three, with the oven lit.");
await on.act("approve", { edge: 1 });
const heard = on.started[2].note.split("\n").filter((x: string) => x.startsWith("{")).map((x: string) => JSON.parse(x));
assert.deepEqual(heard.filter((x) => x.sent_back).map((x) => [x.result, x.sent_back]), [["Three more.", { to: "Draft", answer: "The oven is from 1974." }], ["Three.", { to: "Pictures" }]], "a new thread hears what was sent back, and why");
console.log("PASS  an approval sends the work back to any step that ran, with a note or without");

// Another agent, model, effort or access, for this run: of a step that's still to come, then of one that failed.
const other = scenario();
await other.api().command(other.args, "owner");
other.up("codex-1", other.started[0].lid);
other.sweep();
const { version } = other.run();
const change = (to: string, how: Start["how"]) => other.act("change", { to, how });
await assert.rejects(change("draft", { agent: "claude", mode: "auto" }), /Draft has started already/);
await assert.rejects(change("pictures", { agent: "wren", mode: "auto" }), /active agent/);
await assert.rejects(change("pictures", { agent: "claude", mode: "anything" }), /how much Claude may do/);
await change("pictures", { agent: "claude", model: "opus", effort: "high", mode: "full" });
assert.equal(other.run().version, version, "a step at work reports as it was told");
assert.deepEqual(other.own().pipeline.stages.map((s) => [s.agent, s.model, s.effort, s.mode]), [["codex", undefined, undefined, "auto"], ["claude", "opus", "high", "full"], ["claude", undefined, undefined, "plan"]]);
await other.step("codex-1", "Five hundred words.");
const { agent, model, effort, mode, locked } = other.started[1];
assert.deepEqual([agent, model, effort, mode, locked], ["claude", "opus", "high", "full", true]);
other.up("claude-1", other.started[1].lid);
await other.step("claude-1", "Out of usage until 21:00.", { status: "failed" });
await change("pictures", { agent: "codex", mode: "plan" });
assert.deepEqual([other.own().pipeline.stages[1].agent, other.own().pipeline.visits.at(-1).agent, other.run().status], ["codex", "claude", "failed"]);
await other.act("retry", { agent: "codex", answer: "Two are enough." });
assert.deepEqual([other.started[2].agent, other.started[2].model, other.started[2].mode, other.started[2].locked, other.sent.length], ["codex", undefined, "plan", true, 0], "on another agent, it has another thread");
assert.ok(other.started[2].note.includes(JSON.stringify({ step: "Pictures", failed: "Out of usage until 21:00." })));
assert.match(other.started[2].prompt, /^Run .* · Pictures\n\nThe bakery on the corner\n[^]*\n\nRetry · Two are enough\.$/);
assert.match(other.started[2].note, /^Above, after the first line, is the run's input, as the person typed it, and then what they answered since\.\n/);
other.up("codex-2", other.started[2].lid);
assert.match(await other.step("codex-2", "Three."), /Recorded/);
// The same as its pipeline has it: nothing to keep, and the thread it had before goes on.
await other.answer("The text has to change");
other.up("codex-1");
await other.step("codex-1", "Four hundred words.");
other.up("codex-2");
await other.step("codex-2", "Nothing here.", { status: "failed" });
await change("pictures", { agent: "claude", model: "opus", effort: "high", mode: "full" });
await other.act("retry", { agent: "claude" });
assert.deepEqual([other.sent.at(-1).post, other.sent.at(-1).text], ["claude-1", "Retry Pictures"]);
await assert.rejects(other.act("retry"), /no longer accepts|now/);
console.log("PASS  a step takes another agent, model, effort or access for one run");

// At its limit there's no way back, only on or out.
const full = scenario();
await full.api().command(full.args, "owner");
full.up("codex-1", full.started[0].lid);
await full.step("codex-1", "Draft 1.");
full.up("codex-2", full.started[1].lid);
await full.step("codex-2", "Pictures 1.");
for (let i = 2; i <= 12; i++) {
  await full.answer("The text has to change");
  full.up("codex-1");
  await full.step("codex-1", `Draft ${i}.`);
  full.up("codex-2");
  await full.step("codex-2", `Pictures ${i}.`);
}
assert.deepEqual([full.run().visits.length, full.asks().options.map((o) => o.label)], [24, ["They fit", "The text has to change", "Stop the run"]]);
await assert.rejects(full.act("back", { to: "draft" }), /limit of 24 steps/);
await full.answer("They fit");
assert.deepEqual([full.run().status, full.run().error], ["stopped", "Reached the limit of 24 steps."]);
await assert.rejects(full.act("retry", { agent: "codex" }), /limit of 24 steps/);
console.log("PASS  a run has 24 steps, the ones sent back included");

// The machine stops between a run's change and the word of it on its thread, or in the middle of that. Started again, the
// thread has all of it, whichever record was the last.
const seen = ({ own, said, asks }: ReturnType<typeof scenario>) => {
  const { pipeline: { status, version, visits }, state, busy, failed } = own();
  return JSON.stringify([status, version, visits.length, state, busy, failed?.text, said(), asks()?.title]);
};
const changes: Record<string, (x: ReturnType<typeof scenario>) => unknown> = {
  "a step hands over what needs an OK": (x) => x.api().step("codex-2", { run: x.args.id, version: x.run().version, stage: "pictures", status: "done", result: "Three." }),
  "a step fails": (x) => x.api().step("codex-2", { run: x.args.id, version: x.run().version, stage: "pictures", status: "failed", result: "No oven." }),
  "it's stopped at work": (x) => x.api().stopped(x.args.id),
  "it's stopped at an approval": async (x) => { await x.step("codex-2", "Three."); await x.api().stopped(x.args.id); },
  "it ends": async (x) => {
    await x.step("codex-2", "Three.");
    await x.act("approve", { edge: 1 });
    x.up("claude-1", x.started[2].lid);
    await x.step("claude-1", "Sent.");
    await x.act("approve");
  },
};
for (const [what, go] of Object.entries(changes)) {
  const at = async () => {
    const x = scenario();
    await x.api().command(x.args, "owner");
    x.up("codex-1", x.started[0].lid);
    await x.step("codex-1", "Five hundred words.");
    x.up("codex-2", x.started[1].lid);
    x.sweep();
    return x;
  };
  const whole = await at();
  const from = whole.count();
  await go(whole);
  const ops = whole.count() - from;
  assert.ok(ops > 1, what);
  for (let n = 0; n < ops; n++) {
    const x = await at();
    x.cut(n);
    await (async () => go(x))().catch(() => {});
    const { status } = x.run();
    x.restart();
    // One it stopped in the middle of an earlier change goes on from there.
    if (status === whole.run().status) assert.equal(seen(x), seen(whole), `${what}, cut after ${n} of ${ops}`);
    else assert.equal(x.own().pipeline.version, x.run().version);
  }
}
const cut = scenario();
await cut.api().command(cut.args, "owner");
cut.up("codex-1", cut.started[0].lid);
await cut.step("codex-1", "Five hundred words.");
cut.up("codex-2", cut.started[1].lid);
cut.sweep();
const kept = structuredClone(cut.state);
await cut.step("codex-2", "Three.");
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
