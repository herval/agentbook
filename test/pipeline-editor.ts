#!/usr/bin/env node
// What the editor does to a pipeline, without a page: steps, approvals and routes put on its row and taken off, what it
// says is different, an agent's change put on it, and a schedule picked on the reader's clock.
import assert from "node:assert/strict";
import { fault, readDraft } from "../plugin/shared/pipeline-draft.ts";
import type { Draft, DraftStep } from "../plugin/shared/pipeline-draft.ts";
import { placed } from "../web/components/pipelines/row.ts";
import { addGate, addRoute, addStep, adopt, alike, arrowOf, copyStep, done, lineOf, marks, picked, removeGate, removeRoute, removeStep, rowKey, same, selOf, setGate, setRoute, setStep, takesGate } from "../web/components/pipelines/steps.ts";
import type { Arrow } from "../web/components/pipelines/steps.ts";
import { cronsOf, formOf, startText, whenText } from "../web/components/pipelines/when.ts";

const test = (name: string, run: () => void) => {
  run();
  console.log("PASS  " + name);
};
const step = (id: string, to: string | [string, string][], more: Partial<DraftStep> = {}): DraftStep => ({
  id, name: id.toUpperCase(), worker: "reviewer", harness: "codex", model: "", effort: "", mode: "plan", prompt: `Do ${id}.`, inputs: "", outputs: "", gates: [],
  to: typeof to === "string" ? [{ stage: to, when: "" }] : to.map(([stage, when]) => ({ stage, when })), ...more,
});
const ok = (id: string, name: string) => ({ id, name, prompt: "Ready?", outputs: "Yes" });
// Inspect goes to verify, then an approval, then the report, or straight to the report.
const REVIEW: Draft = {
  name: "Review", start: "inspect", schedules: [],
  steps: [step("inspect", [["verify", "found one"], ["report", "found none"]]), step("verify", "report", { gates: [ok("verify/review", "Review")] }), step("report", "end")],
};
const LINE: Draft = { name: "Line", start: "a", schedules: [], steps: [step("a", "b"), step("b", "c", { gates: [ok("b/check", "Check")] }), step("c", "end")] };
// "a > b [Check] > c > end", each step with where it goes.
const said = (d: Draft) => `${d.start}: ` + d.steps.map((s) => [s.id, s.gates.length && `[${s.gates.map((g) => g.name).join(", ")}]`, "→", s.to.map((e) => e.stage + (e.when && ` (${e.when})`)).join(" | ")].filter(Boolean).join(" ")).join(", ");
const rowOf = (d: Draft) => placed(lineOf(d, () => null));
// The way from one face to another, by their keys on the row: "" is Start's, "b/0" b's first approval.
const at = (d: Draft, from: string, to: string): Arrow => (to === "end" ? { step: from.split("/")[0], to: d.steps.find((s) => s.id === from.split("/")[0]).to.findIndex((e) => e.stage === "end"), all: true } : arrowOf(d, rowOf(d), `${from}>${to}`));
// Every place with a +: after Start, between two faces, and after a step that goes to the end.
const ways = (d: Draft): Arrow[] => [{}, ...rowOf(d).joins.map((j) => arrowOf(d, rowOf(d), j.key)), ...d.steps.filter((s) => s.to.some((e) => e.stage === "end")).map((s) => at(d, s.id, "end"))];
const fine = (d: Draft) => (assert.deepEqual(readDraft(d), d), assert.equal(fault(d, { soon: true }), null), d);

test("Every way on the row is one of the pipeline's, and only one that's taken every time takes an approval", () => {
  const { stops, joins } = rowOf(REVIEW);
  assert.deepEqual(stops.map((s) => `${s.key} ${s.name}`), ["inspect INSPECT", "verify VERIFY", "verify/0 Review", "report REPORT"]);
  assert.deepEqual(joins.map((j) => j.key), ["inspect>verify", "inspect>report", "verify>verify/0", "verify/0>report"]);
  assert.deepEqual(ways(REVIEW), [{}, { step: "inspect", to: 0, all: true }, { step: "inspect", to: 1, all: true }, { step: "verify", gate: 0 }, { step: "verify", to: 0, all: true }, { step: "report", to: 0, all: true }]);
  assert.deepEqual(ways(REVIEW).map((a) => takesGate(REVIEW, a)), [false, false, false, true, true, true]);
});

test("What's picked is the same thing on the row and in the draft", () => {
  for (const [sel, key] of [["start", ""], ["verify", "verify"], ["verify/verify/review", "verify/0"], ["report", "report"]]) {
    assert.equal(rowKey(REVIEW, sel), key);
    assert.equal(selOf(REVIEW, rowOf(REVIEW), key), sel);
  }
  assert.equal(picked(REVIEW, "verify/verify/review").gate.name, "Review");
  assert.deepEqual(picked(REVIEW, "verify/gone"), {});
});

test("A step goes on any arrow, and what came after still does", () => {
  const first = addStep(LINE, at(LINE, "", "a"), LINE);
  assert.equal(said(fine(first.draft)), "step-1: step-1 → a, a → b, b [Check] → c, c → end");
  assert.equal(first.sel, "step-1");
  assert.equal(said(fine(addStep(LINE, at(LINE, "a", "b"), LINE).draft)), "a: a → step-1, step-1 → b, b [Check] → c, c → end");
  // Before an approval, which then waits for the new step's result.
  assert.equal(said(fine(addStep(LINE, at(LINE, "b", "b/0"), LINE).draft)), "a: a → b, b → step-1, step-1 [Check] → c, c → end");
  assert.equal(said(fine(addStep(LINE, at(LINE, "b/0", "c"), LINE).draft)), "a: a → b, b [Check] → step-1, step-1 → c, c → end");
  assert.equal(said(fine(addStep(LINE, at(LINE, "c", "end"), LINE).draft)), "a: a → b, b [Check] → c, c → step-1, step-1 → end");
  // On one of several routes the condition stays with the step that decides.
  assert.equal(said(fine(addStep(REVIEW, at(REVIEW, "inspect", "report"), REVIEW).draft)), "inspect: inspect → verify (found one) | step-1 (found none), verify [Review] → report, step-1 → report, report → end");
  const { harness, model, worker, name } = addStep({ ...LINE, steps: LINE.steps.map((s) => ({ ...s, harness: "claude-code", model: "opus" })) }, { step: "a", to: 0 }, LINE).draft.steps[1];
  assert.deepEqual({ harness, model, worker, name }, { harness: "claude-code", model: "opus", worker: "reviewer", name: "New step" });
});

test("A way that several routes take is one on the row, so a step on that way is on all of them", () => {
  const sized: Draft = { ...LINE, steps: [step("a", [["b", "small"], ["b", "big"], ["end", "none"]]), step("b", "end")] };
  assert.equal(said(fine(addStep(sized, at(sized, "a", "b"), sized).draft)), "a: a → step-1 (small) | step-1 (big) | end (none), step-1 → b, b → end");
  const both: Draft = { ...LINE, steps: [step("a", [["end", "small"], ["end", "big"]])] };
  assert.equal(said(fine(addStep(both, at(both, "a", "end"), both).draft)), "a: a → step-1 (small) | step-1 (big), step-1 → end");
  // The form's picker is of one route.
  assert.equal(said(fine(addStep(sized, { step: "a", to: 1 }, sized).draft)), "a: a → b (small) | step-1 (big) | end (none), step-1 → b, b → end");
});

test("What a run is asked for stays with the first step, whichever that is", () => {
  const asks = (d: Draft) => d.steps.filter((s) => s.inputs).map((s) => `${s.id}: ${s.inputs}`).join();
  const was = setStep(LINE, "a", { inputs: "A link" });
  const first = addStep(was, {}, was).draft;
  assert.equal(asks(first), "step-1: A link");
  assert.equal(asks(removeStep(first, "step-1").draft), "a: A link");
  assert.equal(asks(removeStep(was, "a").draft), "b: A link");
  assert.equal(asks(copyStep(was, "a", was).draft), "a: A link");
  assert.equal(asks(removeStep(setStep(was, "b", { inputs: "The notes" }), "a").draft), "b: The notes");
});

test("An id is never given twice, not even a removed step's", () => {
  const was: Draft = { ...LINE, start: "step-1", steps: [step("step-1", "step-2"), step("step-2", "end")] };
  const { draft } = removeStep(was, "step-2");
  assert.equal(addStep(draft, { step: "step-1", to: 0 }, was).sel, "step-3");
  assert.equal(addStep(draft, { step: "step-1", to: 0 }, null).sel, "step-2");
});

test("Approvals take their place in line, each with a name of its own", () => {
  const one = addGate(LINE, at(LINE, "b", "b/0"));
  assert.equal(said(one.draft), "a: a → b, b [Approval, Check] → c, c → end");
  assert.equal(one.sel, "b/gate-1");
  const two = addGate(one.draft, at(one.draft, "b/1", "c"));
  assert.equal(said(fine(two.draft)), "a: a → b, b [Approval, Check, Approval 2] → c, c → end");
  assert.equal(said(removeGate(two.draft, "b", "gate-1").draft), "a: a → b, b [Check, Approval 2] → c, c → end");
});

test("A step that goes leaves the way through it, and its approval where the step before can have it", () => {
  const gone = removeStep(LINE, "b");
  assert.equal(said(fine(gone.draft)), "a: a [Check] → c, c → end");
  assert.equal(gone.sel, "c");
  assert.equal(said(fine(removeStep(LINE, "a").draft)), "b: b [Check] → c, c → end");
  assert.equal(removeStep(LINE, "c").sel, "b");
  // An approval holds for all of a step's routes, so one of several can't take this one's.
  assert.equal(said(fine(removeStep(REVIEW, "verify").draft)), "inspect: inspect → report (found one) | report (found none), report → end");
  assert.equal(said(fine(removeStep(REVIEW, "report").draft)), "inspect: inspect → verify (found one) | end (found none), verify [Review] → end");
  // Adding and removing the same step is no change at all.
  for (const a of ways(LINE)) assert.deepEqual(removeStep(addStep(LINE, a, LINE).draft, "step-1").draft, LINE);
});

test("A loop isn't left going round without a way out", () => {
  const loop: Draft = { ...LINE, steps: [step("a", "b"), step("b", [["a", "wrong"], ["end", "right"]])] };
  assert.equal(said(fine(removeStep(loop, "b").draft)), "a: a → end");
  assert.equal(said(fine(removeStep(loop, "a").draft)), "b: b → end (wrong) | end (right)");
  const self: Draft = { ...LINE, steps: [step("a", "b"), step("b", [["b", "again"], ["end", "done"]])] };
  assert.equal(said(fine(removeStep(self, "b").draft)), "a: a → end");
});

test("A copy comes right after, without the approvals and routes", () => {
  const { draft, sel } = copyStep(LINE, "b", LINE);
  assert.equal(said(fine(draft)), "a: a → b, b → step-1, step-1 [Check] → c, c → end");
  const { id, name, prompt } = picked(draft, sel).step;
  assert.deepEqual({ id, name, prompt }, { id: "step-1", name: "B copy", prompt: "Do b." });
});

test("Routes come and go, and the last one is taken every time", () => {
  let d = addRoute(LINE, "a");
  d = setRoute(setRoute(d, "a", 0, { when: "it works" }), "a", 1, { stage: "c", when: "it doesn't" });
  assert.equal(said(fine(d)), "a: a → b (it works) | c (it doesn't), b [Check] → c, c → end");
  assert.equal(said(removeRoute(d, "a", 1)), said(LINE));
  assert.match(fault(setRoute(LINE, "a", 0, { stage: "c" }), { soon: true }).text, /^Nothing leads to B\.$/);
});

test("What's different is said where it is", () => {
  const now = (d: Draft, was = LINE) => (assert.equal(same(d, was), !Object.keys(marks(d, was)).length), marks(d, was));
  assert.deepEqual(now(LINE), {});
  assert.deepEqual(now(setStep(LINE, "a", { prompt: "Do a. " })), {});
  assert.deepEqual(now(setStep(LINE, "a", { model: "opus" })), { a: "Changed" });
  assert.deepEqual(now(setStep(LINE, "a", { effort: "high" })), { a: "Changed" });
  assert.deepEqual(now(setStep(LINE, "a", { mode: "full" })), { a: "Changed" });
  assert.deepEqual(now(setStep(LINE, "a", { agent: "codex-2" })), { a: "Changed" });
  assert.deepEqual(now(setGate(LINE, "b", "b/check", { prompt: "Sure?" })), { "b/b/check": "Changed" });
  // What a new step moved isn't changed by it.
  for (const a of ways(LINE)) assert.deepEqual(now(addStep(LINE, a, LINE).draft), { "step-1": "New" }, JSON.stringify(a));
  for (const a of ways(REVIEW)) assert.deepEqual(now(addStep(REVIEW, a, REVIEW).draft, REVIEW), { "step-1": "New" }, JSON.stringify(a));
  assert.deepEqual(now(setRoute(LINE, "a", 0, { stage: "c" })), { a: "Changed" });
  assert.deepEqual(now(addRoute(LINE, "a")), { a: "Changed" });
  assert.deepEqual(now({ ...LINE, name: "Row", schedules: [{ id: "schedule-1", crons: ["0 9 * * *"], input: "", on: true }] }), { start: "Changed" });
  for (const d of [removeStep(LINE, "b").draft, removeGate(LINE, "b", "b/check").draft, { ...LINE, steps: LINE.steps.toReversed() }]) assert.ok(!same(d, LINE));
});

test("A draft is the one that was saved from it, but for what a Save gives", () => {
  const typed = addGate(setStep(addStep(LINE, at(LINE, "a", "b"), LINE).draft, "step-1", { name: "Tests", prompt: "Run them. " }), at(LINE, "a", "b"));
  const now: Draft = { ...typed.draft, schedules: [{ id: "schedule-1", crons: ["0 9 * * 1"], input: "", on: true }] };
  const saved: Draft = {
    ...now, schedules: [{ id: "schedule-1", crons: ["0 9 * * 1"], input: "" }],
    steps: now.steps.map((s) => ({ ...s, prompt: s.prompt.trim(), worker: s.id === "step-1" ? "worker-1" : s.worker, gates: s.gates.map((g) => ({ ...g, id: `${s.id}/${g.name.toLowerCase()}` })) })),
  };
  assert.ok(alike(now, saved) && !same(now, saved));
  for (const [what, other] of Object.entries({
    name: { ...saved, name: "Row" }, prompt: setStep(saved, "b", { prompt: "Do more." }), agent: setStep(saved, "b", { agent: "codex-2" }), access: setStep(saved, "b", { mode: "full" as const }),
    route: setRoute(saved, "b", 0, { stage: "end" }), "one step less": removeStep(saved, "step-1").draft, "one approval less": removeGate(saved, "b", "b/check").draft, time: { ...saved, schedules: [] },
  })) assert.ok(!alike(now, other), what);
});

// The picker is on the reader's clock and the file on UTC. `TZ` is read as each date is made.
const NOW = Date.parse("2026-12-26T12:00:00Z");
const inZone = (zone: string, run: () => void) => {
  const was = process.env.TZ;
  process.env.TZ = zone;
  try {
    run();
  } finally {
    if (was == null) delete process.env.TZ;
    else process.env.TZ = was;
  }
};
const form = (how: string, more = {}) => ({ how, time: "09:00", day: "1", every: "30", ...more });

test("A schedule picked at nine is nine o'clock where its reader is", () => {
  const zones = { "America/Sao_Paulo": ["0 12 * * *", "30 1 * * 2-6", "0 0 * * 2"], "Asia/Kolkata": ["30 3 * * *", "0 17 * * 1-5", "30 15 * * 1"], "Asia/Tokyo": ["0 0 * * *", "30 13 * * 1-5", "0 12 * * 1"], UTC: ["0 9 * * *", "30 22 * * 1-5", "0 21 * * 1"] };
  const forms = [form("daily"), form("weekdays", { time: "22:30" }), form("weekly", { time: "21:00" })];
  for (const [zone, crons] of Object.entries(zones)) {
    inZone(zone, () => forms.forEach((f, i) => {
      assert.deepEqual(cronsOf(f, NOW), [crons[i]], `${zone} ${f.how}`);
      assert.deepEqual(formOf([crons[i]], NOW), f, `${zone} ${crons[i]}`);
    }));
  }
  inZone("Asia/Tokyo", () => assert.deepEqual(cronsOf(form("weekly", { day: "0", time: "08:00" }), NOW), ["0 23 * * 6"]));
  // The clocks go forward the night before the first start.
  inZone("America/New_York", () => assert.deepEqual(cronsOf(form("daily"), Date.parse("2027-03-14T03:00:00Z")), ["0 13 * * *"]));
});

test("What an agent hands back gets the editor's own ids, and a new schedule is to be turned on", () => {
  const was: Draft = { ...LINE, steps: [...LINE.steps.slice(0, 2), step("step-1", "end")].map((s) => (s.id === "b" ? { ...s, to: [{ stage: "step-1", when: "" }] } : s)), schedules: [{ id: "monday", crons: ["0 9 * * 1"], input: "" }] };
  const { draft } = removeStep(was, "step-1");
  const handed: Draft = {
    ...draft, start: "look",
    steps: [step("look", "a", { gates: [ok("mine", "Go on")] }), ...draft.steps.map((s) => (s.id === "b" ? { ...s, to: [{ stage: "check-tests", when: "" }] } : s)), step("check-tests", "look")],
    schedules: [...draft.schedules, { id: "nightly", crons: ["0 1 * * *"], input: "" }],
  };
  const next = adopt(handed, draft, was);
  assert.equal(said(next), "step-2: step-2 [Go on] → a, a → b, b [Check] → step-3, step-3 → step-2", "not step-1, which the saved workflow has");
  assert.deepEqual(next.steps[0].gates[0].id, "gate-1");
  assert.deepEqual(next.schedules, [draft.schedules[0], { id: "schedule-1", crons: ["0 1 * * *"], input: "", on: true }]);
  assert.deepEqual(adopt(draft, draft, was), draft);
  // One the person already added is no news.
  const own = addStep(draft, { step: "a", to: 0 }, was).draft;
  assert.deepEqual(adopt(own, own, was), own);
});

test("What an agent did is said where it is on the row", () => {
  const all = (d: Draft, was: Draft) => done(d, was).map(({ did, name, after, to, at }) => [did, name, after && `after ${after}`, to && `: ${to}`, at && `@${at}`].filter(Boolean).join(" "));
  const added = addStep(LINE, at(LINE, "a", "b"), LINE);
  assert.deepEqual(all(setStep(added.draft, added.sel, { name: "Tests" }), LINE), ["Added Tests after A @step-1"], "the step before only leads somewhere new");
  assert.deepEqual(all(addStep(LINE, at(LINE, "", "a"), LINE).draft, LINE), ["Added New step @step-1"]);
  assert.deepEqual(all(addGate(LINE, at(LINE, "a", "b")).draft, LINE), ["Added Approval after A @a/gate-1"]);
  assert.deepEqual(all(removeGate(LINE, "b", "b/check").draft, LINE), ["Removed Check"]);
  assert.deepEqual(all({ ...setStep(LINE, "c", { prompt: "Other." }), name: "Long line" }, LINE), ["Changed C @c", "Renamed Line : Long line"]);
  inZone("UTC", () => {
    const timed = { ...LINE, schedules: [{ id: "schedule-1", crons: ["0 8 * * 1"], input: "", on: true as const }] };
    assert.deepEqual(all(timed, LINE), ["Changed Start : Mondays at 08:00 @start"]);
    assert.deepEqual(all(LINE, timed), ["Changed Start : Manually @start"]);
  });
  assert.deepEqual(all(LINE, LINE), []);
});

test("One that goes by the hour or the minute is the same everywhere", () => {
  const pairs: [object, string][] = [[form("hourly"), "0 * * * *"], [form("every", { every: "5" }), "*/5 * * * *"], [form("every", { every: "120" }), "0 */2 * * *"], [form("every", { every: "90" }), "@every 90m"], [form("every", { every: "720" }), "0 */12 * * *"]];
  for (const zone of ["UTC", "Asia/Kolkata", "America/Sao_Paulo"]) inZone(zone, () => {
    for (const [f, cron] of pairs) {
      assert.deepEqual(cronsOf(f as never, NOW), [cron]);
      assert.deepEqual(formOf([cron], NOW), f, `${zone} ${cron}`);
    }
  });
  assert.deepEqual(cronsOf(form("every", { every: "60" }), NOW), ["0 * * * *"]);
  assert.deepEqual(cronsOf(form("manual"), NOW), []);
  assert.equal(formOf([], NOW).how, "manual");
  // What the picker can't say stays as it's written.
  inZone("UTC", () => {
    for (const crons of [["0 9 1 * *"], ["0 9,17 * * *"], ["0 9 * * 1,3"], ["15 * * * *"], ["*/7 * * * *"], ["@every 45s"], ["0 9 * * *", "0 17 * * *"]]) assert.equal(formOf(crons, NOW), null, crons.join());
    assert.equal(whenText(["0 9,17 * * *"], NOW), "Daily at 09:00 and 17:00");
    assert.equal(formOf(["@daily"], NOW).time, "00:00");
  });
});

test("Start says when, and whether that's on", () => {
  inZone("UTC", () => {
    const morning = { id: "morning", crons: ["0 9 * * 1-5"] };
    assert.equal(startText([], {}), "");
    assert.equal(startText([morning], {}), "Weekdays at 09:00 · Off");
    assert.equal(startText([morning], { morning }), "Weekdays at 09:00");
    assert.equal(startText([morning, { id: "night", crons: ["0 22 * * *"] }], { morning }), "2 schedules · 1 on");
  });
});

console.log("All passed");
