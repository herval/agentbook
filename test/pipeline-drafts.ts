#!/usr/bin/env node
// What Save makes of an edited pipeline: who does each step, its schedules, and what the editor has no place for, which
// stays as it was. And what is no pipeline at all: a draft that isn't finished, and one that came from who knows where.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { draftOf, fault, pipelineOf, readDraft, readPipeline, type Draft, type DraftStep } from "../plugin/shared/pipeline-draft.ts";
import { rowOf, type Pipeline } from "../plugin/shared/pipelines.ts";
import { templates } from "../web/components/pipelines/templates.ts";
import { digest, imported, opinion } from "./harness-pipelines.ts";

const example = path.resolve(import.meta.dirname, "../.agents/pipelines/review-change");
const review = await imported(Object.fromEntries(fs.readdirSync(example, { recursive: true, encoding: "utf8" })
  .filter((f) => fs.statSync(path.join(example, f)).isFile()).map((f) => [f.replaceAll("\\", "/"), fs.readFileSync(path.join(example, f), "utf8")])));
// As the page sends it and the server reads it.
const sent = <T>(x: T): T => JSON.parse(JSON.stringify(x));
function edit(p: Pipeline, change: (d: Draft) => void) {
  const draft = draftOf(p);
  change(draft);
  return pipelineOf(readDraft(sent(draft)), p);
}

{
  // Everything a file can say that the editor doesn't.
  const odd = await imported({
    "factory.yaml": `schemaVersion: "0.2.0"
name: "Nightly \\n check"
description: " Each night. "
repositories: [{ owner: example, name: sample }]
workerDefaults: { harness: { type: codex, model: "", reasoningLevel: high } }
blueprint:
  worker: lead
  start: { to: look-around }
  stages:
    look-around:
      description: What broke.
      worker: lead
      prompt: "  Read the log. "
      to: [{ stage: fix, when: " Something broke " }, { stage: end, when: All fine }]
    fix:
      displayName: fix
      worker: fixer
      inputs: The log
      prompt: Fix the bug.
      gates:
        use-this_fix: { prompt: Use this?, outputs: Yes or no }
        Second one: { prompt: Really?, outputs: Yes }
      to: end
`,
    "workers/lead/worker.md": "---\nworkerRole: foreman\n---\nYou lead.\r\nBe brief.\n",
    "workers/fixer/worker.md": "---\nharness: { type: claude-code, model: opus }\nx-agentbook-mode: full\ndescription: Fixes.\n---\nYou fix.",
    "workers/idle/worker.md": "---\ndescription: Waits.\n---\nYou wait.",
    "automations/at-noon/automation.md": '---\nstage: fix\ntriggers: [{ provider: schedule, event: cron_fired, schedule: { cron: "0 12 * * *" } }]\n---\nAt noon.',
    "automations/daily/automation.md": '---\nenabled: false\ndisplayName: Every day\ntriggers: [{ provider: schedule, event: cron_fired, schedule: { cron: "@daily" } }]\n---\nHello.\n',
  });
  assert.equal(odd.name, "Nightly check");
  assert.deepEqual(odd.graph.stages.map((s) => [s.id, s.name, s.gates.map((g) => g.name)]), [["look-around", "Look around", []], ["fix", "Fix", ["Use this fix", "Second one"]]]);
  assert.deepEqual(odd.team.map((w) => w.id), ["lead", "fixer"], "a worker with no step isn't one of the pipeline's");
  assert.deepEqual(odd.automations, [
    { id: "daily", name: "Every day", needs: [], crons: ["@daily"], input: "Hello." },
    { id: "at-noon", needs: ["Start at another step"], crons: ["0 12 * * *"], input: "" },
  ], "one the files have off can be turned on, and one that starts elsewhere can't");
  assert.deepEqual(draftOf(odd).schedules.map((s) => s.id), ["daily"]);
  for (const p of [odd, review, await imported(opinion()), await imported(digest())]) {
    assert.deepEqual(readPipeline(sent(p)), p, `${p.name} is read as it's kept`);
    assert.deepEqual(edit(p, () => {}), p, `${p.name} with nothing changed is the same`);
  }
  const { graph: { stages }, team, description, automations } = edit(odd, (d) => { d.name = "Checks"; d.steps[1].prompt = "Fix it."; });
  assert.deepEqual([description, stages[0].description, stages[1].prompt, team, automations], ["Each night.", "What broke.", "Fix it.", odd.team, odd.automations]);
  console.log("PASS  a Save with nothing changed makes the same pipeline, and an edit leaves the rest as it was");
}

{
  const team = (p: Pipeline) => p.team.map((w) => `${w.id} ${w.harness} ${w.model}${w.lead ? " lead" : ""}`);
  const does = (p: Pipeline) => p.graph.stages.map((s) => s.worker).join();
  const told = review.team[0].instructions;
  const one = edit(review, (d) => Object.assign(d.steps[1], { harness: "claude-code", model: "claude-opus-5-6[1m]" }));
  assert.deepEqual([team(one), does(one), one.team[1].instructions], [["reviewer codex  lead", "worker-1 claude-code claude-opus-5-6[1m]"], "reviewer,worker-1,reviewer", told]);
  // A second step with that agent has the same worker.
  const two = edit(one, (d) => Object.assign(d.steps[2], { harness: "claude-code", model: "claude-opus-5-6[1m]" }));
  assert.deepEqual([two.team.length, does(two)], [2, "reviewer,worker-1,worker-1"]);
  // Both of them to another model: the worker changes. Back to the lead's: the worker goes.
  const plain = edit(two, (d) => { for (const s of d.steps.slice(1)) s.model = ""; });
  assert.deepEqual(team(plain), ["reviewer codex  lead", "worker-1 claude-code "]);
  assert.deepEqual(edit(plain, (d) => { for (const s of d.steps.slice(1)) Object.assign(s, { harness: "codex", model: "" }); }), review);
  const all = edit(review, (d) => { for (const s of d.steps) s.harness = "claude-code"; });
  assert.deepEqual([team(all), all.team[0].instructions], [["reviewer claude-code  lead"], told], "the lead itself");
  console.log("PASS  a step's agent and model: the worker is shared, changed, added or removed to fit");
}

{
  // A step that may do more, or thinks harder, is another agent than one that doesn't on the same harness and model.
  const modes = (p: Pipeline) => p.team.map((w) => `${w.id} ${w.mode}${w.edits ? " edits" : ""}`);
  const auto = edit(review, (d) => { d.steps[2].mode = "auto"; });
  assert.deepEqual([modes(auto), draftOf(auto).steps.map((s) => s.mode)], [["reviewer plan", "worker-1 auto edits"], ["plan", "plan", "auto"]]);
  const full = edit(auto, (d) => { d.steps[1].mode = "full"; });
  assert.deepEqual(modes(full), ["reviewer plan", "worker-1 auto edits", "worker-2 full edits"]);
  assert.deepEqual(edit(full, (d) => { d.steps[1].mode = d.steps[2].mode = "plan"; }), review);
  assert.deepEqual(modes(edit(review, (d) => { for (const s of d.steps) s.mode = "ask"; })), ["reviewer ask edits"]);
  // From a page that only knows Auto and Plan.
  const older = edit(review, (d) => { d.steps = d.steps.map(({ mode, effort, ...s }, i) => ({ ...s, ...(i === 2 ? { edits: true } : {}) }) as unknown as DraftStep); });
  assert.deepEqual(draftOf(older).steps.map((s) => s.mode), ["plan", "plan", "auto"]);
  // Grok has no Plan mode: the least it has.
  assert.deepEqual(modes(edit(review, (d) => { for (const s of d.steps) s.harness = "grok"; })), ["reviewer ask edits"]);
  const efforts = (p: Pipeline) => `${p.graph.stages.map((s) => s.worker)} ${draftOf(p).steps.map((s) => s.effort || "-")}`;
  const hard = edit(review, (d) => { d.steps[1].effort = "xhigh"; });
  assert.equal(efforts(hard), "reviewer,worker-1,reviewer -,xhigh,-");
  assert.equal(efforts(edit(hard, (d) => { for (const s of d.steps) s.effort = "low"; })), "reviewer,reviewer,reviewer low,low,low");
  assert.deepEqual(edit(hard, (d) => { d.steps[1].effort = ""; }), review);
  assert.throws(() => edit(review, (d) => { d.steps[0].effort = "4 of 5"; }), /inspect\.effort isn't an effort level/);
  console.log("PASS  a step in another mode, or on another effort, gets a worker in that, and loses that one as it stops");
}

{
  // Which of two Claudes has a step is each machine's own: the pipeline doesn't say.
  const p = edit(review, (d) => { d.steps[0].agent = "work"; });
  assert.deepEqual(p, review);
  assert.deepEqual(draftOf(review, { verify: "work" }).steps.map((s) => s.agent), [undefined, "work", undefined]);
  // What the list draws: the steps, what each runs on, and what the first asks for.
  const { start, steps, asks } = rowOf(review);
  assert.deepEqual([start, steps.map((s) => [s.stage, s.name, s.harness, s.agent, s.gates, s.to]), asks === review.graph.stages[0].inputs], ["inspect", [
    ["inspect", "Inspect the diff", "codex", null, [], [{ stage: "verify" }, { stage: "report" }]], ["verify", "Verify findings", "codex", null, ["Review"], [{ stage: "report" }]], ["report", "Write the report", "codex", null, [], [{ stage: "end" }]],
  ], true]);
  console.log("PASS  the picks aren't in the pipeline, and its row has what the list draws");
}

{
  // What can't run is never a version.
  const p = await imported(opinion());
  assert.throws(() => edit(p, (d) => { d.steps[0].prompt = "x".repeat(7600); }), /too long|over 7500/);
  assert.throws(() => edit(p, (d) => { d.steps[0].prompt = ""; }), /Write has no instructions/);
  assert.throws(() => edit(p, (d) => { d.steps[1].to = [{ stage: "draft", when: "" }]; }), /No step leads to End/);
  assert.throws(() => edit(p, (d) => { d.steps[1].to[0].stage = "nowhere"; }), /goes to nowhere/);
  assert.throws(() => edit(p, (d) => { d.steps[0].harness = "openclaw"; }), /draft\.harness isn't an agent that can do a step/);
  assert.throws(() => edit(p, (d) => { d.steps[0].id = "../up"; }), /can't be a step's id/);
  // As big as fits on its way to a machine, in the bytes that takes.
  const { stages } = p.graph;
  const long = (word: string) => ({ ...p, graph: { ...p.graph, start: [{ stage: "s0" }], stages: Array.from({ length: 60 }, (_, i) => ({ ...stages[0], id: `s${i}`, prompt: word.repeat(5000), to: [{ stage: i < 59 ? `s${i + 1}` : "end" }] })) } });
  assert.equal(readPipeline(long("x")).graph.stages.length, 60);
  assert.throws(() => readPipeline(long("語")), /over 512 KB/);
  // What the page says of the same drafts, before anything is sent.
  const draft = draftOf(p);
  assert.equal(fault(draft), null);
  const says = (change: (d: Draft) => void, soon = false) => {
    const d = structuredClone(draft);
    change(d);
    return fault(d, { soon })?.text;
  };
  assert.equal(says((d) => { d.steps[0].to[0].stage = "end"; }, true), "Nothing leads to Doubt.");
  assert.equal(says((d) => { d.steps[1].to.pop(); }, true), "No step leads to End.");
  assert.equal(says((d) => { d.steps[1].prompt = " "; }), "Doubt has no instructions.");
  assert.equal(says((d) => { d.steps[1].prompt = " "; }, true), undefined);
  assert.equal(says((d) => { d.steps[1].to[1].when = ""; }), "Doubt has a route with no condition.");
  assert.equal(says((d) => { d.name = " "; }), "The pipeline has no name.");
  assert.match(says((d) => { d.steps[0].prompt = "x".repeat(7600); }), /^Write is \d+ characters too long\.$/);
  const gates = [{ id: "a", name: "OK", prompt: "", outputs: "" }, { id: "b", name: "OK", prompt: "", outputs: "" }];
  assert.equal(says((d) => { d.steps[0].gates = gates; }), "Write has two approvals called OK.");
  assert.equal(says((d) => { d.steps[0].gates = [{ ...gates[0], name: "2" }]; }), "The approval 2 needs a letter in the name.");
  // As long as the page takes, as its worker is told, the server and the machine take too.
  for (let n = 7400; n > 7000; n--) {
    const long = structuredClone(draft);
    long.steps[0].prompt = "é\n".repeat(n / 2);
    if (fault(long, { told: (w) => p.team.find((x) => x.id === w).instructions })) continue;
    pipelineOf(readDraft(sent(long)), p);
    break;
  }
  console.log("PASS  an edit that couldn't run is refused, and the page says why first");
}

{
  const step = { worker: "", harness: "claude-code", model: "", effort: "", mode: "plan" as const, inputs: "", outputs: "", gates: [] };
  const p = pipelineOf(readDraft({
    name: "Übersicht der Woche!", start: "step-1", instructions: "Read only.",
    steps: [
      { ...step, id: "step-1", name: "Gather", prompt: "Read this week's commits.", to: [{ stage: "step-2", when: "" }] },
      { ...step, id: "step-2", name: "Write", harness: "codex", prompt: "Write a digest.", gates: [{ id: "a", name: "Your OK", prompt: "", outputs: "" }], to: [{ stage: "end", when: "" }] },
    ],
    schedules: [{ id: "schedule-1", crons: ["0 9 * * 1"], input: "The last 7 days", on: true }],
  }), null);
  assert.deepEqual(p.team.map((w) => [w.id, w.harness, w.lead, w.instructions]), [["worker-1", "claude-code", true, "Read only."], ["worker-2", "codex", false, "Read only."]]);
  assert.deepEqual(p.graph.stages[1].gates, [{ name: "Your OK", prompt: "Ready to go on?", outputs: "Approve, or say what to change." }]);
  assert.deepEqual(p.automations, [{ id: "schedule-1", needs: [], crons: ["0 9 * * 1"], input: "The last 7 days" }], "whether it's on is its machine's to say");
  assert.deepEqual(edit(p, () => {}), p);
  // Each a new one can start from, but for the empty one, which asks what to do.
  for (const { id, label, draft } of templates()) {
    if (label) assert.match(fault(draft).text, /has no|instructions/, id);
    else assert.deepEqual(edit(pipelineOf(readDraft(sent(draft)), null), () => {}), pipelineOf(readDraft(sent(draft)), null), id);
  }
  console.log("PASS  a new pipeline has a lead and an agent for each step, as every template does");
}

{
  // A schedule that's there: another time, other words, gone.
  const p = await imported(digest());
  const later = edit(p, (d) => { d.schedules[0].crons = [" 30  6 * * * "]; });
  assert.deepEqual(later.automations, [{ id: "morning", name: "Every morning", needs: [], crons: ["30 6 * * *"], input: "What changed since yesterday? Go slow." }]);
  const more = edit(later, (d) => {
    d.schedules[0].input = "Everything";
    d.schedules.push({ id: "schedule-1", crons: ["@every 90m"], input: "", on: true }, { id: "morning/../x", crons: ["@daily"], input: "" });
  });
  assert.deepEqual(more.automations.map((a) => [a.id, a.name, a.input]), [["morning", "Every morning", "Everything"], ["schedule-1", undefined, ""], ["schedule-3", undefined, ""]]);
  assert.equal(edit(more, (d) => { d.schedules = []; }).automations, undefined);
  assert.throws(() => edit(p, (d) => { d.schedules[0].crons = ["at nine"]; }), /isn't a schedule/);
  console.log("PASS  a schedule's time and input, a second one, and none");
}

{
  // Text that isn't what a page would send.
  const good = { name: "A\nB", start: "a", steps: [{ id: "a", name: " x \n y ", harness: "codex", prompt: "Do\r\nit", to: [{ stage: "end" }] }] };
  const read = readDraft(good);
  assert.deepEqual([read.name, read.steps[0].name, read.steps[0].prompt], ["A B", "x y", "Do\nit"]);
  for (const bad of [null, [], {}, { ...good, steps: {} }, { ...good, steps: [] }, { ...good, start: "b" }, { ...good, name: 1 }, { ...good, steps: [...good.steps, ...good.steps] }, { ...good, steps: [null] },
    { ...good, steps: [{ ...good.steps[0], to: [] }] }, { ...good, steps: [{ ...good.steps[0], model: "a b" }] }, { ...good, steps: [{ ...good.steps[0], gates: [{}] }] }, { ...good, schedules: [{ crons: [] }] }]) assert.throws(() => readDraft(bad), JSON.stringify(bad));
  // Nor one a machine is told to run.
  const p = await imported(digest());
  const but = (change: (x: any) => void) => {
    const x = sent(p);
    change(x);
    return x;
  };
  assert.deepEqual(readPipeline(but((x) => { x.more = "y".repeat(9e5); x.team[0].secrets = ["KEY"]; x.graph.stages[0].file = "a.md"; })), p, "only what a run goes by is taken");
  for (const [what, bad] of Object.entries({
    nothing: null, name: but((x) => { x.name = " "; }), lead: but((x) => { x.team[0].lead = false; }), worker: but((x) => { x.graph.stages[0].worker = "nobody"; }),
    twice: but((x) => { x.team.push(x.team[0]); }), prompt: but((x) => { x.graph.stages[0].prompt = {}; }), route: but((x) => { x.graph.stages[0].to = [{ stage: "end" }, { stage: "gather" }]; }),
    gate: but((x) => { x.graph.stages[0].gates[0].name = "1"; }), schedule: but((x) => { x.automations.push(x.automations[0]); }), cron: but((x) => { x.automations[0].crons = ["now"]; }),
    problems: but((x) => { x.problems = ["factory.yaml · Unknown target."]; }), needs: but((x) => { x.needs = ["Secrets"]; }),
    long: but((x) => { x.team[0].instructions = "y".repeat(7600); }),
  })) assert.throws(() => readPipeline(bad), Error, what);
  assert.throws(() => readPipeline(but((x) => { x.needs = ["Secrets"]; })), /^Error: Daily digest can't run here: Secrets\.$/);
  console.log("PASS  a draft and a pipeline are read field by field");
}
