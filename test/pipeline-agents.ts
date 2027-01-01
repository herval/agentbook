#!/usr/bin/env node
// A workflow with two agents, a Codex one and a Claude Code one, handed from
// one's thread to the other's. The threads are the machine's own record of
// them (the store's reducers), told what each runtime tells it.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Start } from "../plugin/cli/pipelines/engine.ts";
import { checkout } from "../plugin/cli/pipelines/discover.ts";
import { createPipelines } from "../plugin/cli/pipelines/runner.ts";
import type { LaunchOp, MessageOp, Op, SessionOp } from "../plugin/shared/ops.ts";
import type { PipelineFile } from "../plugin/shared/pipelines.ts";
import { capsOf } from "../plugin/shared/runtimes.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import { emptyState } from "../plugin/shared/store.ts";
import type { State } from "../plugin/shared/types.ts";
import { commitFactory, opinion, record, runsOn } from "./harness-pipelines.ts";

const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-agents-")), "sample");
commitFactory(root, "opinion", opinion());
const { revision, pipelines: [{ path: file, needs, problems }] } = await checkout(root).then((r) => r.catalog());
assert.deepEqual([...problems, ...needs], []);

let files = 0;
function scenario(sample: { root: string; revision: string; file: string } = { root, revision, file }) {
  const { root, revision, file } = sample;
  let storage = new Storage(path.join(root, "..", `machine-${files++}.db`));
  const state: State = emptyState();
  Object.assign(state.agents, { codex: { id: "codex", name: "Codex", kind: "codex" }, claude: { id: "claude", name: "Claude", kind: "claude-code" } });
  // A millisecond apart, as the machine's own are: nothing here depends on two at the same moment.
  const say = (op: Op) => {
    mock.timers.tick(1);
    record(state, op);
  };
  let procs = 0;
  const started: Record<string, any>[] = [];
  const sent: Record<string, any>[] = [];
  const stopped: string[] = [];
  const notes: string[] = [];
  // Why a start fails, and the thread that's there all the same.
  const wrong = { start: "", there: "" };
  const working = new Set<string>();
  const accepted: string[] = [];
  // The agents that have no say in how much their threads may do.
  const bare = new Set<string>();
  const runner = () => createPipelines({
    state, storage, ...runsOn(state, say),
    modes: (id) => (bare.has(id) ? [] : capsOf(state.agents[id].kind).modes),
    accept: (id) => { accepted.push(id); },
    start: async (args) => {
      started.push(args);
      say({ t: "launch.add", lid: String(args.lid), agent: String(args.agent), root, prompt: String(args.prompt), noted: true, mode: String(args.mode) } as LaunchOp);
      if (wrong.there) {
        hello(wrong.there, String(args.lid));
        say({ t: "launch.fail", lid: String(args.lid), error: wrong.start } as LaunchOp);
      }
      return wrong.start ? { error: wrong.start } : {};
    },
    deliver: async (args, ticket) => {
      if (!ticket.valid()) return { error: "Superseded" };
      sent.push(args);
      const { post, text, note } = args as Record<string, string>;
      say({ t: "message.add", post, mid: ticket.mid, from: "human", via: "dash", text, note, queue: state.sessions[post].busy } as MessageOp);
      return {};
    },
    withdraw: (post, mid) => say({ t: "message.drop", post, mids: [mid] } as MessageOp),
    stop: async (post) => { stopped.push(post); return {}; },
    going: (post) => working.has(post),
    permit: async () => null,
    changed: () => {},
    notice: (r, text) => { notes.push(`${r.visits.findLast((v) => v.post)?.post}: ${text}`); },
  });
  let api = runner();
  const args: Start = {
    id: randomUUID(), root, workspace: "app", action: "run", version: 0, revision, path: file, agent: "codex",
    agents: { writer: "codex", checker: "claude" }, input: "Why is the sky blue?",
  };
  const read = () => storage.use(PipelineHistory).get(args.id);
  const now = () => {
    const r = read();
    return [r.stage, r.agent, r.status, r.error].filter(Boolean).join(" · ");
  };
  const sweep = (ms = 1) => {
    mock.timers.tick(ms);
    api.reconcile();
    return now();
  };
  // A turn starts or ends. A message queued behind one goes once that's over,
  // as the machine's own queue lets it (releaseNext, daemon.ts).
  function turn(post: string, end = false, failed?: string) {
    // Claude Code's hook says what the turn is on, the prompt it was started with too.
    const launch = !end && post.startsWith("claude") && Object.values(state.launches).find((l) => l.post === post && !l.mirrored);
    if (launch) say({ t: "message.add", post, from: "human", via: "terminal", text: launch.prompt } as MessageOp);
    say({ t: "session.status", post, state: end ? "idle" : "working", turn: end ? "end" : "start", failed } as SessionOp);
    const next = end && state.messages.find((m) => m.post === post && m.queued);
    if (next) say({ t: "message.release", post, mid: next.id } as MessageOp);
  }
  // A thread's process registers, and starts on what it was given. Claude
  // Code's says a turn ended first, as every one of them does.
  function hello(post: string, lid?: string) {
    const claude = post.startsWith("claude");
    say({ t: "session.hello", proc: `${post}-${++procs}`, agent: lid ? state.launches[lid].agent : claude ? "claude" : "codex", label: post, session_id: post, launch: lid } as SessionOp);
    if (claude) turn(post, true);
    else if (lid) say({ t: "message.add", post, from: "human", via: "dash", text: state.launches[lid].prompt } as MessageOp);
  }
  function up(post: string, lid?: string) {
    hello(post, lid);
    assert.match(sweep(), /running/, "a thread that says it's idle as it starts hasn't ended its turn");
    turn(post);
  }
  const step = (post: string, result: string, edge?: number, status: "done" | "failed" = "done", files?: PipelineFile[]) => {
    const { id, version, stage } = read();
    return api.step(post, { run: id, version, stage, status, result, edge, reason: edge && `Because ${result}`, files }).instruction;
  };
  return {
    api: () => api, state, say, started, sent, stopped, notes, wrong, working, accepted, bare, args, read, now, sweep, turn, hello, up, step,
    run: () => state.sessions[args.id],
    ack: () => say({ t: "outbox.ack", oids: state.outbox.map((o) => o.oid) } as MessageOp),
    act: (action: Start["action"], more: Partial<Start> = {}) => api.command({ ...args, action, agent: read().agent, version: read().version, ...more }, "owner"),
    restart: () => {
      storage.close();
      storage = new Storage(path.join(root, "..", `machine-${files - 1}.db`));
      api = runner();
      api.reconcile(true);
    },
    // The first step done, by the writer's thread.
    async drafted() {
      await api.command(args, "owner");
      up("codex-1", String(started[0].lid));
      return step("codex-1", "Rayleigh scattering");
    },
  };
}

mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-25T09:00:00Z") });

const duo = scenario();
await assert.rejects(duo.api().command({ ...duo.args, agents: undefined }, "owner"), /A step of Second opinion has no agent/);
await assert.rejects(duo.api().command({ ...duo.args, agents: { writer: "codex", checker: "codex" } }, "owner"), /Doubt is for Claude Code, not Codex\./);
assert.equal(duo.read(), null, "nothing starts without the right agents");
const reply = await duo.drafted();
assert.equal(reply, "Recorded. The next step, Doubt, has a thread of its own. End your turn.");
assert.deepEqual(duo.started.map((s) => [s.agent, s.mode, s.locked, s.model, s.prompt.split("\n")[0]]), [
  ["codex", "plan", true, undefined, "Run Second opinion · Write"],
  ["claude", "plan", true, "claude-opus-5-6", "Run Second opinion · Doubt"],
]);
assert.match(duo.started[0].note, /You write\./);
assert.ok(!duo.started[0].note.includes("Results of"));
assert.ok(duo.started[1].prompt.endsWith("Why is the sky blue?"));
assert.match(duo.started[1].note, /^Above, after the first line, is the run's input, as the person typed it\.\n/);
assert.match(duo.started[1].note, /This thread has one of its 2 steps, Doubt\. The others have threads of their own\.\n\nYou doubt\./);
assert.ok(duo.started[1].note.includes(JSON.stringify({ step: "Write", result: "Rayleigh scattering" })));
assert.ok(!duo.started[1].note.includes("You write."));
assert.throws(() => duo.step("codex-1", "More"), /No matching step/);
duo.turn("codex-1", true);
assert.match(duo.sweep(), /^check · claude · running$/, "the first agent's turn ending is not the second one's");
duo.up("claude-1", String(duo.started[1].lid));
assert.match(duo.sweep(), /running/, "a Claude Code thread that said it was idle before its turn is still on the step");
console.log("PASS  a step of another worker's starts that one's agent, with the results so far");

// Back to the writer, in the thread it had.
duo.step("claude-1", "It leaves out ozone", 1);
assert.match(duo.now(), /^draft · codex · running$/);
assert.equal(duo.started.length, 2);
assert.deepEqual([duo.sent[0].post, duo.sent[0].text], ["codex-1", "Back to Write from Doubt: Something is wrong"]);
assert.ok(duo.sent[0].note.includes(JSON.stringify({ step: "Doubt", result: "It leaves out ozone", route: "Because It leaves out ozone" })));
assert.ok(!duo.sent[0].note.includes("Rayleigh"), "its own result is in its thread already");
duo.ack();
duo.turn("codex-1");
duo.step("codex-1", "Scattering, and ozone at dusk");
// Then the checker's own thread wakes for its second step. Claude Code works
// before its message is acknowledged.
assert.equal(duo.sent[1].post, "claude-1");
duo.turn("claude-1", true);
assert.match(duo.sweep(), /^check · claude · running$/);
duo.up("claude-1");
assert.match(duo.sweep(), /running/);
duo.step("claude-1", "Nothing left", 2);
duo.ack();
assert.match(duo.now(), /succeeded/);
assert.deepEqual(duo.read().visits.map((v) => [v.stage, v.agent, v.post]), [["draft", "codex", "codex-1"], ["check", "claude", "claude-1"], ["draft", "codex", "codex-1"], ["check", "claude", "claude-1"]]);
console.log("PASS  a loop goes on in each agent's own thread, with what it hasn't heard");

const quiet = scenario();
await quiet.drafted();
quiet.up("claude-1", String(quiet.started[1].lid));
quiet.turn("claude-1", true);
assert.match(quiet.sweep(), /running/);
assert.match(quiet.sweep(5000), /failed · \w+ stopped without a result/);
await quiet.act("retry");
assert.equal(quiet.sent[0].text, "Retry Doubt");
assert.equal(quiet.started.length, 2);
console.log("PASS  a Claude Code turn that ends without a result fails, and Retry goes to the same thread");

// A turn can end with a subagent still going, which starts the next by itself.
const left = scenario();
await left.drafted();
left.up("claude-1", String(left.started[1].lid));
left.working.add("claude-1");
left.turn("claude-1", true);
assert.match(left.sweep(), /running/);
assert.match(left.sweep(600e3), /running/, "work it left going is no end of the step");
left.working.delete("claude-1");
assert.match(left.sweep(), /running/, "it has heard back, and hasn't started its turn");
left.turn("claude-1");
assert.match(left.sweep(15e3), /running/);
left.turn("claude-1", true);
assert.match(left.sweep(), /running/);
left.turn("claude-1");
left.step("claude-1", "Nothing", 2);
assert.match(left.now(), /succeeded/);
console.log("PASS  a Claude Code step goes on past a turn's end while a subagent of its own works");

// Agentbook picks a thread up again after an error of the API's that passes.
const cut = scenario();
await cut.drafted();
cut.up("claude-1", String(cut.started[1].lid));
cut.turn("claude-1", true, "overloaded");
assert.match(cut.sweep(60e3), /running/);
cut.turn("claude-1");
assert.match(cut.sweep(), /running/);
cut.step("claude-1", "Nothing", 2);
assert.match(cut.now(), /succeeded/);
const limited = scenario();
await limited.drafted();
limited.up("claude-1", String(limited.started[1].lid));
limited.turn("claude-1", true, "rate_limit");
limited.sweep();
assert.match(limited.sweep(5000), /failed · rate_limit/);
console.log("PASS  a turn an overloaded API cut off goes on, one out of usage fails");

const gone = scenario();
gone.state.agents.claude.hidden = true;
await assert.rejects(gone.api().command(gone.args, "owner"), /Claude isn't active on this machine/);
gone.state.agents.claude.hidden = false;
await gone.api().command(gone.args, "owner");
gone.up("codex-1", String(gone.started[0].lid));
gone.state.agents.claude.hidden = true;
assert.match(gone.step("codex-1", "Rayleigh"), /failed\. End your turn/);
assert.match(gone.now(), /^check · claude · failed · Claude isn't active on this machine/);
assert.deepEqual([gone.read().visits[0].result, gone.read().visits.length], ["Rayleigh", 2], "the result stands");
assert.deepEqual([gone.run().failed.text, gone.run().busy, gone.notes], ["Doubt: Claude isn't active on this machine.", false, []], "the run's thread says so, while the step has none");
await assert.rejects(gone.act("retry"), /Claude isn't active on this machine/);
gone.state.agents.claude.hidden = false;
gone.wrong.start = "Claude Code isn't installed here";
await gone.act("retry");
assert.match(gone.now(), /failed · Claude Code isn't installed here/);
gone.wrong.start = "";
await gone.act("retry");
gone.up("claude-1", String(gone.started[2].lid));
assert.notEqual(gone.started[1].lid, gone.started[2].lid);
assert.ok(gone.started[2].note.includes("Rayleigh"));
gone.step("claude-1", "Nothing", 2);
assert.match(gone.now(), /succeeded/);
// Claude Code's warning about Full access is accepted for the try on the page, not for one that's over.
const warned = scenario();
warned.wrong.start = "Claude Code: --bg with bypassPermissions requires accepting the disclaimer first. Run `claude` once.";
await warned.api().command(warned.args, "owner");
await assert.rejects(warned.act("retry", { accept: true, version: warned.read().version - 1 }), /The run is at Write now\./);
assert.deepEqual(warned.accepted, []);
warned.wrong.start = "";
await warned.act("retry", { accept: true });
assert.deepEqual([warned.accepted, warned.read().status], [["codex"], "running"]);
// Its thread was there before the start failed, so that's where Retry goes.
const halfway = scenario();
Object.assign(halfway.wrong, { start: "turn/start: connection lost", there: "codex-1" });
await halfway.api().command(halfway.args, "owner");
assert.match(halfway.now(), /failed · turn\/start: connection lost/);
await halfway.act("retry");
assert.deepEqual([halfway.sent[0].post, halfway.started.length], ["codex-1", 1]);
assert.match(halfway.sweep(), /running/, "that start's error isn't this try's");
halfway.ack();
halfway.turn("codex-1");
assert.match(halfway.step("codex-1", "Rayleigh"), /The next step, Doubt/);
console.log("PASS  an agent that can't start fails its own step, and Retry starts it with the earlier results");

// What Claude Code lists as ended takes a message only as a launch of its own.
const over = scenario();
await over.drafted();
over.up("claude-1", String(over.started[1].lid));
over.step("claude-1", "It leaves out ozone", 1);
over.turn("claude-1", true);
over.say({ t: "session.gone", post: "claude-1", reason: "Ended" } as SessionOp);
over.ack();
over.turn("codex-1", true);
over.turn("codex-1");
over.step("codex-1", "Ozone too");
assert.equal(over.started.length, 3);
assert.match(over.started[2].note, /Results of the steps so far/);
for (const said of ["Rayleigh scattering", "It leaves out ozone", "Ozone too"]) assert.ok(over.started[2].note.includes(said));
over.up("claude-2", String(over.started[2].lid));
over.step("claude-2", "Nothing left", 2);
assert.deepEqual(over.read().visits.map((v) => v.post), ["codex-1", "claude-1", "codex-1", "claude-2"]);
console.log("PASS  an agent whose thread ended goes on in a new one, told every result");

// The machine stops after the result is saved and before the next agent starts.
const lost = scenario();
await lost.api().command(lost.args, "owner");
lost.up("codex-1", String(lost.started[0].lid));
lost.step("codex-1", "Rayleigh");
for (const lid of Object.keys(lost.state.launches)) if (lid !== lost.started[0].lid) delete lost.state.launches[lid];
lost.restart();
assert.match(lost.now(), /^check · claude · running$/);
assert.match(lost.sweep(181e3), /failed · Claude didn't start within 3 minutes/);
await lost.act("retry");
lost.up("claude-1", String(lost.started[2].lid));
lost.step("claude-1", "Nothing", 2);
assert.match(lost.now(), /succeeded/);
console.log("PASS  a hand-over a restart cut short fails after three minutes, and Retry finishes the run");

// Stop, pressed while the step's agent has no turn going yet. Claude Code's
// start answers before its thread is there.
const early = scenario();
await early.drafted();
await early.act("stop");
assert.match(early.now(), /stopped/);
assert.deepEqual(early.stopped, [], "nothing to interrupt yet");
early.restart();
early.hello("claude-1", String(early.started[1].lid));
early.sweep();
early.turn("claude-1");
early.sweep();
early.sweep();
assert.deepEqual(early.stopped, ["claude-1"], "the turn is interrupted as it starts, once");
assert.throws(() => early.step("claude-1", "Nothing", 2), /No matching active step/);
early.turn("claude-1", true);
early.turn("claude-1");
early.sweep(60e3);
assert.deepEqual(early.stopped, ["claude-1"], "what goes on in the thread after that is let be");
assert.deepEqual(early.state.messages.filter((m) => m.post === "claude-1").map((m) => [m.from, m.text]), [["human", early.started[1].prompt]], "though that's in the thread as its owner's");
// Codex, which has the prompt in the thread before there's a turn.
const first = scenario();
await first.api().command(first.args, "owner");
await first.act("stop");
first.hello("codex-1", String(first.started[0].lid));
first.sweep();
assert.deepEqual(first.stopped, []);
first.turn("codex-1");
first.sweep();
assert.deepEqual(first.stopped, ["codex-1"]);
// One that's idle, and woken with the step's message in hand.
const woken = scenario();
await woken.drafted();
woken.up("claude-1", String(woken.started[1].lid));
woken.step("claude-1", "It leaves out ozone", 1);
woken.turn("claude-1", true);
woken.ack();
woken.turn("codex-1", true);
woken.turn("codex-1");
woken.step("codex-1", "Ozone too");
assert.equal(woken.sent[1].post, "claude-1");
await woken.act("stop");
assert.deepEqual([woken.state.messages.some((x) => x.text === "Back to Doubt from Write"), woken.stopped], [false, []]);
woken.hello("claude-1");
woken.turn("claude-1");
woken.sweep();
assert.deepEqual(woken.stopped, ["claude-1"]);
// One whose turn an overloaded API cut off, which agentbook picks up again.
const picked = scenario();
await picked.drafted();
picked.up("claude-1", String(picked.started[1].lid));
picked.turn("claude-1", true, "overloaded");
await picked.act("stop");
picked.sweep(300e3);
picked.turn("claude-1");
picked.sweep();
assert.deepEqual(picked.stopped, ["claude-1"]);
// One that registers once its run has failed for want of a thread.
const slow = scenario();
await slow.drafted();
assert.match(slow.sweep(181e3), /failed · Claude didn't start/);
slow.hello("claude-1", String(slow.started[1].lid));
slow.turn("claude-1");
slow.sweep();
assert.deepEqual(slow.stopped, ["claude-1"]);
await slow.act("retry");
assert.deepEqual([slow.sent.at(-1).post, slow.started.length], ["claude-1", 2], "Retry goes to that thread");
console.log("PASS  a run that's over interrupts the turn its agent was about to start");

// The owner writes in the thread after Stop.
const theirs = scenario();
await theirs.drafted();
await theirs.act("stop");
theirs.hello("claude-1", String(theirs.started[1].lid));
theirs.say({ t: "message.add", post: "claude-1", from: "human", via: "dash", text: "What did you find?" } as MessageOp);
theirs.turn("claude-1");
theirs.sweep();
// One that failed on its own had its turn. Retry on the thread itself is another.
const spent = scenario();
await spent.drafted();
spent.up("claude-1", String(spent.started[1].lid));
spent.turn("claude-1", true, "rate_limit");
spent.sweep();
assert.match(spent.sweep(5000), /failed · rate_limit/);
spent.turn("claude-1");
spent.sweep();
// Its report is in, and the run waits on nobody: Stop leaves the thread's last words alone.
const failing = scenario();
await failing.drafted();
failing.up("claude-1", String(failing.started[1].lid));
failing.step("claude-1", "No network", undefined, "failed");
await failing.act("stop");
failing.sweep();
assert.deepEqual([theirs.stopped, spent.stopped, failing.stopped], [[], [], []]);
console.log("PASS  a turn that's someone else's is never interrupted");

// The writer changes files, the checker only reads.
const made = path.join(root, "..", "works");
const sources = opinion();
commitFactory(made, "opinion", { ...sources, "workers/writer/worker.md": sources["workers/writer/worker.md"].replace("---\n", "---\nx-agentbook-mode: auto\n") });
const works = await checkout(made).then((r) => r.catalog()).then(({ revision, pipelines: [p] }) => {
  assert.deepEqual([...p.problems, ...p.needs], []);
  return { root: made, revision, file: p.path };
});
const HOUR = 3600e3;
const maker = scenario(works);
await maker.api().command(maker.args, "owner");
assert.deepEqual([maker.started[0].mode, maker.started[0].locked], ["auto", true]);
assert.match(maker.started[0].note, /You can change files in this checkout and run commands for it\. Do not publish, push/);
assert.match(maker.started[0].note, /The step has 12 hours/);
assert.doesNotMatch(maker.started[0].note, /Plan mode|Do not edit files/);
maker.up("codex-1", String(maker.started[0].lid));
assert.match(maker.sweep(5 * HOUR), /running/, "a render goes on past the hour a step that reads has");
const picture = { id: "file-1", name: "storyboard.png" };
maker.step("codex-1", "Drawn", undefined, "done", [picture]);
assert.deepEqual(maker.read().visits[0].files, [picture]);
assert.deepEqual([maker.started[1].mode, maker.started[1].locked], ["plan", true], "the one that reads stays in Plan mode");
assert.match(maker.started[1].note, /Do not edit files/);
maker.up("claude-1", String(maker.started[1].lid));
assert.match(maker.sweep(HOUR), /failed · No result within 1 hour\./);
await maker.act("retry");
maker.ack();
maker.turn("claude-1", true);
maker.turn("claude-1");
maker.step("claude-1", "It is too dark", 1);
// Its second step reaches a thread that's there, by a message the machine forgets an hour after it was taken.
assert.equal(maker.read().waitingFor, maker.args.id, "the writer still owns the previous visit");
maker.turn("codex-1", true);
maker.sweep();
await new Promise<void>((resolve) => setImmediate(resolve));
maker.ack();
maker.turn("codex-1");
assert.match(maker.sweep(), /^draft · codex · running$/);
const { version: before, message } = maker.read();
maker.sweep(3 * HOUR);
maker.ack();
assert.ok(message && !maker.state.outbox.some((o) => o.mid === message), "the message is forgotten");
assert.match(maker.sweep(HOUR), /^draft · codex · running$/);
maker.restart();
assert.deepEqual([maker.now(), maker.read().version], ["draft · codex · running", before]);
maker.step("codex-1", "Lighter");
assert.match(maker.now(), /^check · claude/);
console.log("PASS  a step that changes files runs in Auto for hours, and still reports once its message is forgotten");

// Its thread is its owner's to steer. One that only reads never leaves Plan mode.
const steered = scenario(works);
await steered.api().command(steered.args, "owner");
steered.up("codex-1", String(steered.started[0].lid));
steered.state.sessions["codex-1"].mode = "ask";
steered.step("codex-1", "Drawn");
steered.up("claude-1", String(steered.started[1].lid));
steered.state.sessions["claude-1"].mode = "auto";
assert.throws(() => steered.step("claude-1", "Nothing", 2), /thread left Plan mode/);
const silent = scenario(works);
await silent.api().command(silent.args, "owner");
silent.up("codex-1", String(silent.started[0].lid));
assert.match(silent.sweep(12 * HOUR), /failed · No result within 12 hours/);
console.log("PASS  its mode is its owner's to change, and half a day is the most a step takes");

// Each step has an agent, a model, an effort and a mode of its own, two agents of one kind among them.
const several = async (name: string, own = "") => {
  const root = path.join(path.dirname(works.root), name);
  commitFactory(root, name, {
  "factory.yaml": `schemaVersion: "0.2.0"
name: Several
repositories: [{ owner: example, name: sample }]
workerDefaults: { harness: { type: codex, model: "", reasoningLevel: high } }
blueprint:
  worker: lead
  start: { to: one }
  stages:
    one: { displayName: One, worker: lead, prompt: One., to: two }
    two: { displayName: Two, worker: lead, prompt: Two., to: three }
    three: { displayName: Three, worker: own, prompt: Three., to: end }
`,
  "workers/lead/worker.md": "---\nworkerRole: foreman\nx-agentbook-mode: full\n---\nYou lead.",
    "workers/own/worker.md": `---\nharness: { type: opencode, model: anthropic/claude-sonnet-5-6 }\n${own}---\nYou follow.`,
  });
  const { revision, pipelines: [{ path: file, problems, needs }] } = await checkout(root).then((r) => r.catalog());
  assert.deepEqual([...problems, ...needs], []);
  const one = scenario({ root, revision, file });
  Object.assign(one.state.agents, { spare: { id: "spare", name: "Codex Two", kind: "codex" }, open: { id: "open", name: "OpenCode", kind: "acp" } });
  return { ...one, go: (more: object = {}) => one.api().command({ ...one.args, agents: undefined, picks, ...more }, "owner") };
};
const picks = { one: "codex", two: "spare", three: "open" };
const mixed = await several("several", "x-agentbook-mode: ask\n");
const { go } = mixed;
await assert.rejects(go({ picks: { ...picks, two: undefined } }), /A step of Several has no agent/);
await assert.rejects(go({ picks: { ...picks, three: "claude" } }), /Three is for Opencode, not Claude\./);
await assert.rejects(go({ agent: "spare" }), /The first step of Several has another agent/);
await go();
await assert.rejects(go({ picks: { ...picks, two: "codex" } }), /already in use/);
await go();
for (const [i, post] of ["codex-1", "codex-2", "open-1"].entries()) {
  mixed.up(post, String(mixed.started[i].lid));
  mixed.step(post, "Done");
  mixed.turn(post, true);
  mixed.api().reap();
  await new Promise<void>((resolve) => setImmediate(resolve));
}
assert.deepEqual(mixed.started.map((s) => [s.agent, s.mode, s.effort, s.model, s.locked]), [
  ["codex", "full", "high", undefined, true], ["spare", "full", "high", undefined, true], ["open", "ask", undefined, "anthropic/claude-sonnet-5-6", true],
]);
assert.match(mixed.now(), /succeeded/);
// One that can't be told how much it may do has its step in Ask, or none.
const unsaid = await several("unsaid");
unsaid.bare.add("open");
await assert.rejects(unsaid.go(), /OpenCode has no Plan mode for Three\./);
const plain = await several("plain", "x-agentbook-mode: ask\n");
plain.bare.add("open");
await plain.go();
for (const [i, post] of ["codex-1", "codex-2"].entries()) {
  plain.up(post, String(plain.started[i].lid));
  plain.step(post, "Done");
  plain.turn(post, true);
  plain.api().reap();
  await new Promise<void>((resolve) => setImmediate(resolve));
}
assert.deepEqual([plain.started[2].agent, plain.started[2].mode], ["open", "ask"]);
console.log("PASS  each step runs on an agent, a model, an effort and a mode of its own");
mock.timers.reset();
