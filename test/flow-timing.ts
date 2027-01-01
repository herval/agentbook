#!/usr/bin/env node
// Run the reducer with explicit times: replay must not consult the wall clock.
import assert from "node:assert/strict";
import { applyRoutine, flowReview, newAccess, nextAt, type RoutineOp, scheduleFrom, scheduleText, versionOf } from "../plugin/shared/routines.ts";
import { pipelineOf, readDraft } from "../plugin/shared/pipeline-draft.ts";
import { emptyState } from "../plugin/shared/store.ts";
import type { RoutineSchedule } from "../plugin/shared/types.ts";

const state = emptyState();
const date = (s: string) => `2026-10-29T${s}:00.000Z`;
const time = (s: string) => Date.parse(date(s));
const apply = (at: string, op: RoutineOp) => applyRoutine(state, op, date(at));
const accept = (v: number) => ({ v, by: { user: "owner" } });
const every: RoutineSchedule = { kind: "every", everyMs: 1800e3 };
assert.equal(scheduleText(scheduleFrom("1.2m")), "every 72 s");
assert.equal(scheduleText(scheduleFrom("90.5s")), "every 90.5 s");
assert.equal(scheduleText(scheduleFrom("1.5h")), "every 90 min");
assert.equal(scheduleText(scheduleFrom("3d")), "every 3 days");
const rid = "interval";
const initial = { t: "routine.write" as const, rid, name: "Tests", kind: "agent" as const, prompt: "Test", schedule: every, accept: accept(1) };
apply("10:07", { ...initial, generation: 1 });
const r = state.routines[rid];
const review = (id: string, at: string) => {
  const x = state.routines[id];
  return flowReview(x, versionOf(state, id, x.live_v), versionOf(state, id, x.live_v - 1), time(at));
};
assert.equal(review(rid, "10:07").starts, "336");
assert.equal(review(rid, "10:07").next, date("10:37"));
assert.equal(nextAt(r), time("10:37"));
const run = (at: string, why: string, id: string, pending = false) => apply(at, {
  t: "routine.run", rid, run: { id, at: date(at), ok: !pending, ms: 0, why, v: r.live_v, ...(pending ? { pending } : {}) },
});
run("10:20", "manual", "now");
const step = (id: string, to: string) => ({
  id, name: id, harness: "codex", worker: "", model: "", mode: "plan", effort: "", prompt: "Test", inputs: "", outputs: "",
  gates: [], to: [{ stage: to, when: "" }],
});
const definition = pipelineOf(readDraft({ name: "Tests", start: "first", steps: [step("first", "next"), step("next", "end")], schedules: [] }), null);
const flow = { definition, root: "/project", machine: "desk", workspace: "project", picks: { first: "codex", next: "codex" } };
apply("10:28", { t: "routine.write", rid, flow, generation: 2, accept: accept(2) });
assert.equal(r.live_v, 2);
assert.equal(nextAt(r), time("10:37"));
apply("10:30", { ...initial, generation: 2, name: "stale" });
apply("10:30", { ...initial, generation: 4, name: "future" });
apply("10:30", { ...initial, name: "old page" });
assert.equal(r.name, "Tests");
run("10:37", "schedule", "a", true);
assert.equal(nextAt(r), time("11:07"));
run("10:37", "schedule", "a");
run("10:37", "schedule", "a");
assert.equal(nextAt(r), time("11:07"));
assert.equal(state.routine_runs.length, 2);
apply("11:07", { t: "routine.run", rid, run: { id: "skip", skipped: "Busy", at: date("11:07"), why: "schedule", ms: 0, ok: true, v: 2 } });
assert.equal(nextAt(r), time("11:37"));
apply("11:20", { t: "routine.on", rid, on: false });
apply("13:10", { t: "routine.on", rid, on: true });
assert.equal(nextAt(r), time("13:37"));
run("14:09", "schedule", "late");
assert.equal(nextAt(r), time("14:37"));
console.log("PASS  A manual run and growing the flow preserve 10:37. Duplicate claims, skips, pauses and catch-up keep the phase.");

apply("10:07", { ...initial, rid: "legacy" });
apply("10:17", { t: "routine.write", rid: "legacy", generation: 1, flow, accept: accept(2) });
assert.equal(nextAt(state.routines.legacy), time("10:37"));
const script = { t: "routine.write" as const, rid: "script", name: "Status", kind: "code" as const, code: "export default () => ({})", schedule: every, generation: 1, accept: accept(1) };
apply("10:07", script);
const c = state.routines.script;
assert.equal(nextAt(c, time("10:07")), time("10:07"));
const refresh = (v: number, at: string) => apply(at, { t: "routine.run", rid: c.id, run: { id: `refresh-${v}`, why: "new version", at: date(at), ok: true, ms: 1, v } });
refresh(1, "10:08");
const revise = { ...script, code: script.code + ";", generation: 2, accept: accept(2) };
apply("10:20", revise);
assert.equal(nextAt(c, time("10:20")), time("10:20"));
assert.equal(review(c.id, "10:20").starts, "337");
assert.equal(review(c.id, "10:20").next, "now");
refresh(2, "10:21");
apply("10:22", revise);
assert.equal(nextAt(c), time("10:37"));
apply("10:24", { t: "routine.on", rid: c.id, on: false });
apply("10:25", { ...script, generation: 3, accept: accept(3) });
assert.equal(nextAt(c), null);
assert.equal(review(c.id, "10:25").next, null);
assert.equal(review(c.id, "10:25").starts, "0");
apply("10:38", { t: "routine.on", rid: c.id, on: true });
assert.equal(nextAt(c), time("11:07"));
for (const kind of ["manual", "live", "watch", "at"] as const) {
  apply("10:07", { ...script, rid: kind, schedule: { kind, at: date("11:07") } });
  assert.equal(nextAt(state.routines[kind]), kind === "at" ? time("11:07") : null);
}
console.log("PASS  First conversion inherits the next start. Repeating scripts refresh once per accepted version with no extra clock.");

const watched = "events";
const item = { id: "pr1", key: "repo#1", title: "A change", url: "" };
const watch = { source: "github" as const, query: "is:pr", also_now: true };
apply("10:10", { ...initial, rid: watched, generation: 1, schedule: { kind: "watch" }, watch });
assert.deepEqual(review(watched, "10:10").watch, { initial: true, limit: 6, machine: null });
apply("10:11", { t: "routine.memo", rid: watched, memo: { watcher: { primed: 1, now: {} } } });
apply("10:12", { t: "routine.run", rid: watched, run: { item, pending: true, id: "run1", at: date("10:12"), ok: false, ms: 0, why: "watch", v: 1 } });
assert.deepEqual(state.routines[watched].memo.watcher, { primed: 1, now: {}, fired: { v: 1, ids: ["pr1"] } });
apply("10:13", { t: "routine.write", rid: watched, flow, generation: 2, accept: accept(2) });
assert.deepEqual(review(watched, "10:13").watch, { initial: false, limit: 6, machine: null });
assert.deepEqual(state.routines[watched].memo.watcher, { primed: 2, now: {}, fired: { v: 2, ids: ["pr1"] } });
console.log("PASS  a dispatch and the pending watch cursor survive the same commit and a step-only revision");

const approval = { ...step("release", "next"), harness: "approval", approval: true, prompt: "Ship?" };
const ship = { ...step("next", "end"), mode: "full" };
const guarded = { ...flow, definition: pipelineOf(readDraft({ name: "Release", start: "first", steps: [step("first", "release"), approval, ship] }), null) };
const previous = { ...versionOf(state, watched, 2), flow: guarded };
const detour = { ...step("first", "release"), to: [{ stage: "release", when: "yes" }, { stage: "next", when: "else" }] };
const around = { ...flow, definition: pipelineOf(readDraft({ name: "Release", start: "first", steps: [detour, approval, ship] }), null) };
assert.deepEqual(newAccess(r, previous, guarded), []);
const bound = structuredClone(guarded);
const target = bound.definition.graph.stages.find((s) => s.id === "next");
target.inputFrom = "$run";
target.inputKey = "issue";
assert.ok(newAccess(r, previous, bound).some((row) => row.changes.includes("Input · Run input · issue")));
assert.ok(newAccess(r, previous, around).some((row) => row.id === "release" && row.changes.some((msg) => msg.startsWith("Can skip approval"))));
assert.ok(newAccess(r, previous, flow).some((row) => row.id === "release" && row.changes.includes("Approval removed")));
const attached = { ...step("first", "next"), gates: [{ name: "Ship", prompt: "Ship?" }] };
const embedded = { ...flow, definition: pipelineOf(readDraft({ name: "Tests", start: "first", steps: [attached, step("next", "end")] }), null) };
assert.ok(newAccess(r, { ...previous, flow: embedded }, flow).some((row) => row.id === "first" && row.changes.includes("Approval removed · Ship")));
console.log("PASS  approval bypasses, removed approval steps and removed agent gates are highlighted");

for (const draft of [initial, script]) {
  const id = "declined-" + draft.kind;
  const proposal = { ...draft, rid: id, accept: undefined, generation: undefined };
  apply("10:12", proposal);
  apply("10:14", { t: "routine.ok", rid: id, v: 1, use: false });
  apply("10:15", { t: "routine.ok", rid: id, v: 1, use: true });
  assert.equal(state.routines[id].live_v, 0);
  apply("10:16", { ...proposal, generation: 1, accept: accept(2) });
  assert.equal(state.routines[id].live_v, 2);
  assert.equal(versionOf(state, id, 1).passed, "kept");
}
console.log("PASS  an owner can submit declined content as a new version without reviving a denied grant");
