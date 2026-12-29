#!/usr/bin/env node
// A pipeline as a row of faces (web/components/pipelines/row.ts): which column and line each step and approval goes to, with
// loops, splits and ways past a step; how each stands as a run goes on; which lines the run took; and that no line is drawn
// through a face.
// Run: node test/pipeline-row.ts

import assert from "node:assert/strict";
import type { CourseStep, CourseVisit, PipelineCourse, PipelineStatus } from "../plugin/shared/pipelines.ts";
import { SIZES, brief, drawn, keyAt, placed, spent, standing, tabOf, total, ways, withBacks, type Line, type Size } from "../web/components/pipelines/row.ts";

const pass = (what: string) => console.log(`PASS  ${what}`);
// "draft > check; check > draft, send(ok)": a step's ways on, and its approvals in brackets after its name.
function line(text: string): Line & { stages: CourseStep[] } {
  const stages = text.split(";").map((part): CourseStep => {
    const [head, to = ""] = part.split(">").map((x) => x.trim());
    const [, stage, gates = ""] = /^([\w-]+)(?:\(([^)]*)\))?$/.exec(head);
    return { stage, name: stage, agent: "codex", gates: gates.split(" ").filter(Boolean), to: to.split(",").map((x) => x.trim()).filter(Boolean).map((x) => ({ stage: x })) };
  });
  return { start: stages[0].stage, stages };
}
const where = (l: Line) => Object.fromEntries(placed(l).stops.map((s) => [s.key, s.l ? `${s.c}/${s.l}` : String(s.c)]));
const over = (l: Line) => placed(l).joins.filter((j) => j.over).map((j) => j.key).sort();

assert.deepEqual(where(line("a > b; b > c; c > end")), { a: "0", b: "1", c: "2" });
assert.deepEqual(where(line("a(ok) > b; b(one two) > end")), { a: "0", "a/0": "1", b: "2", "b/0": "3", "b/1": "4" });
pass("steps go one after another, each with its approvals right after it");

const loop = line("repro > fix; fix > check; check(ok) > pr, fix; pr > end");
assert.deepEqual(where(loop), { repro: "0", fix: "1", check: "2", "check/0": "3", pr: "4" });
assert.deepEqual(over(loop), ["check/0>fix"]);
assert.deepEqual(over(line("a > a, b; b > a, end")), ["a>a", "b>a"]);
pass("a way back to an earlier step goes over the top, one to the step itself too");

const split = line("triage > answer, repro; answer > end; repro > fix; fix > end");
assert.deepEqual(where(split), { triage: "0", answer: "1/1", repro: "1", fix: "2" });
assert.deepEqual(where(line("a > b, x; b > c; c > d; x > d; d > end")), { a: "0", b: "1", x: "1/1", c: "2", d: "3" });
assert.deepEqual(where(line("a > b, x, y; b > c; c > d; x > d; y > end; d > end")), { a: "0", b: "1", x: "1/1", y: "1/2", c: "2", d: "3" });
pass("the longest way is the main line, and each other one goes under where it starts, on a line of its own while it runs");

const skip = line("a > b, c; b > c; c > end");
assert.deepEqual(where(skip), { a: "0", b: "1", c: "2" });
assert.deepEqual(over(skip), ["a>c"]);
assert.deepEqual(where(line("a > b; b > end; lost > a")), { a: "0", b: "1", lost: "2" });
assert.deepEqual(where(line("a > gone, end")), { a: "0" });
pass("a way past a step goes over it, one nothing leads to goes last, and a way to a step that isn't there isn't drawn");

// No line through a face, in any size, whichever way the steps are joined: tried on many made-up pipelines.
let seed = 7;
const roll = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
let tried = 0;
for (let i = 0; i < 400; i++) {
  const n = 1 + roll(9);
  const text = Array.from({ length: n }, (_, k) => `s${k}${roll(4) ? "" : "(ok)"} > ${[k + 1 < n ? `s${k + 1}` : "end", ...(roll(3) ? [] : [`s${roll(n)}`]), ...(roll(5) ? [] : [`s${roll(n)}`])].join(", ")}`).join("; ");
  const plan = placed(line(text));
  const taken = new Set(plan.stops.map((s) => `${s.c}/${s.l}`));
  assert.equal(taken.size, plan.stops.length, `two faces in one place: ${text}`);
  assert.ok(plan.stops.every((s) => s.c >= 0 && s.c < plan.cols), text);
  for (const size of Object.keys(SIZES) as Size[]) {
    const { av, wires, x, y, wide, high } = drawn(plan, size, 700, { first: true });
    assert.equal(wires[0].key, ">s0", text);
    for (const wire of wires) {
      const points = walk(wire.d);
      for (const s of plan.stops) {
        const [from, to] = wire.key.split(">");
        if (s.key === from || s.key === to) continue;
        const hit = points.find(([px, py]) => Math.hypot(px - x(s.c), py - y(s.l)) < av / 2 - 1);
        assert.ok(!hit, `${size}: ${wire.key} goes through ${s.key} of ${text}`);
      }
      assert.ok(points.every(([px, py]) => px >= 0 && px <= wide && py >= 0 && py <= high), `${size}: ${wire.key} leaves the row of ${text}`);
      tried++;
    }
  }
}
// The points of a line, a pixel or so apart: it has only M, H, V and Q.
function walk(d: string): [number, number][] {
  const out: [number, number][] = [];
  let [px, py] = [0, 0];
  const go = (nx: number, ny: number) => {
    const n = Math.max(1, Math.ceil(Math.hypot(nx - px, ny - py)));
    for (let i = 0; i <= n; i++) out.push([px + ((nx - px) * i) / n, py + ((ny - py) * i) / n]);
    [px, py] = [nx, ny];
  };
  for (const [, op, rest] of d.matchAll(/([MHVQ])([^MHVQ]*)/g)) {
    const v = rest.trim().split(/[\s,]+/).map(Number);
    assert.ok(v.every(Number.isFinite), d);
    if (op === "M") [px, py] = v;
    else go(op === "H" ? v[0] : op === "V" ? px : v[2], op === "V" ? v[0] : op === "H" ? py : v[3]);
  }
  return out;
}
pass(`no line goes through another step's face, nor off the row (${tried} lines)`);

const T = (min: number) => new Date(Date.parse("2026-12-01T10:00:00Z") + min * 60e3).toISOString();
const run = (status: PipelineStatus, visits: Omit<CourseVisit, "decisions">[] & Partial<CourseVisit>[], l = loop): PipelineCourse => ({
  ...l, name: "Fix a bug", status, version: 1, stage: visits.at(-1).stage, visits: visits.map((v) => ({ decisions: [], ...v }) as CourseVisit),
});
const stands = (c: PipelineCourse) => Object.fromEntries([...standing(c, placed(c))].map(([key, { k, n }]) => [key, n > 1 ? `${k} ${n}` : k]));
const yes = { gate: "Ok", by: "oscar", at: T(9) };
const first = [{ stage: "repro", started: T(0), finished: T(2), edge: 0, post: "p1" }, { stage: "fix", started: T(2), finished: T(5), edge: 0, post: "p2" }];
const checked = { stage: "check", started: T(5), reported: T(6), post: "p3" };
const fixing = [first[0], { stage: "fix", started: T(2), post: "p2" }];

assert.deepEqual(stands(run("running", fixing)), { repro: "done", fix: "now", check: "next", "check/0": "next", pr: "next" });
assert.deepEqual(stands(run("waiting", [...first, checked])), { repro: "done", fix: "done", check: "done", "check/0": "needs", pr: "next" });
const again = [...first, { ...checked, finished: T(9), edge: 1, decisions: [yes] }, { stage: "fix", started: T(9), post: "p2" }];
assert.deepEqual(stands(run("running", again)), { repro: "done", fix: "now 2", check: "again", "check/0": "again", pr: "next" });
assert.deepEqual(stands(run("failed", again.map((v, i) => (i === 3 ? { ...v, finished: T(11), error: "Out of usage" } : v)))), { repro: "done", fix: "bad 2", check: "again", "check/0": "again", pr: "next" });
assert.deepEqual(stands(run("stopped", fixing)), { repro: "done", fix: "off", check: "next", "check/0": "next", pr: "next" });
assert.deepEqual(stands(run("stopped", [...first, { ...checked, finished: T(8) }])), { repro: "done", fix: "done", check: "done", "check/0": "off", pr: "next" });
assert.deepEqual(stands(run("rejected", [...first, { ...checked, finished: T(9), decisions: [{ ...yes, rejected: true as const }] }])), { repro: "done", fix: "done", check: "done", "check/0": "bad", pr: "next" });
const over2 = [...first, { ...checked, finished: T(9), edge: 0, decisions: [yes] }, { stage: "pr", started: T(9), finished: T(12), edge: 0, post: "p4" }];
assert.deepEqual(stands(run("succeeded", over2)), { repro: "done", fix: "done", check: "done", "check/0": "done", pr: "done" });
assert.deepEqual(stands(run("succeeded", [{ stage: "triage", started: T(0), finished: T(1), edge: 0 }, { stage: "answer", started: T(1), finished: T(2), edge: 0 }], split)), { triage: "done", answer: "done", repro: "next", fix: "next" });
pass("each face says how it stands: to come, at work, waiting, failed, stopped, done, or coming up again, and how often");

// Out of a loop by another way than the one that came back, and stopped at the most steps a run has: none comes up again.
const went = (...stages: [string, number][]) => stages.map(([stage, edge], n) => ({ stage, started: T(n), finished: T(n + 1), edge }));
const twice = line("draft > check, send; check > draft; send > end");
assert.deepEqual(stands(run("succeeded", went(["draft", 0], ["check", 0], ["draft", 1], ["send", 0]), twice)), { draft: "done 2", check: "done", send: "done" });
assert.deepEqual(stands(run("stopped", went(["draft", 0], ["check", 0], ["draft", 0], ["check", 0]), twice)), { draft: "done 2", check: "done 2", send: "next" });
pass("a step that ran is done once the run is over, whichever way that went on");

assert.deepEqual([...ways(run("running", again)).taken].sort(), [">repro", "check/0>fix", "check>check/0", "fix>check", "repro>fix"]);
assert.equal(ways(run("running", again)).live, "check/0>fix");
assert.equal(ways(run("running", first.slice(0, 1).map((v) => ({ stage: v.stage, started: v.started })))).live, ">repro");
assert.equal(ways(run("waiting", [...first, checked])).live, "");
pass("the lines a run took, and the one it's on now");

// Its person sent the work back from the approval, to a step the pipeline has no way to from there.
const sent = run("running", [...first, { ...checked, finished: T(9), decisions: [{ ...yes, to: "repro" }] }, { stage: "repro", started: T(9), post: "p1" }]);
assert.deepEqual(withBacks(sent, placed(loop)).joins.filter((j) => j.over).map((j) => j.key).sort(), ["check/0>fix", "check/0>repro"]);
assert.deepEqual(withBacks(run("running", again), placed(loop)), placed(loop));
assert.deepEqual(stands(sent), { repro: "now 2", fix: "again", check: "again", "check/0": "again", pr: "next" });
assert.deepEqual([[...ways(sent).taken].sort(), ways(sent).live], [[">repro", "check/0>repro", "check>check/0", "fix>check", "repro>fix"], "check/0>repro"]);
pass("work its person sent back has a line of its own, over the row");

assert.deepEqual(spent(run("running", again), Date.parse(T(12))), [{ stage: "repro", ms: 120e3 }, { stage: "fix", ms: 360e3 }, { stage: "check", ms: 60e3 }]);
assert.equal(total(run("succeeded", over2)), 9 * 60e3);
pass("the time each step was at work, without the time its person took to answer");

const c = run("running", again);
assert.equal(tabOf(c, "fix"), "p2");
assert.equal(tabOf(c, "pr"), "step:pr");
assert.equal(tabOf(c, "check/0"), "step:check/0");
assert.deepEqual(["p2", "step:pr", "step:check/0", "step:nope", "someone-else", "", null].map((x) => keyAt(c, x)), ["fix", "pr", "check/0", "", "", "", ""]);
// On another agent than before, a step has no thread until that one starts.
const other = run("running", [...first, { stage: "fix", started: T(5) }]);
assert.deepEqual([tabOf(other, "fix"), keyAt(other, "step:fix"), keyAt(other, "p2")], ["step:fix", "fix", "fix"]);
pass("a step is picked by its thread, and one with no thread yet, or an approval, by its name");

const small = brief(placed(split), standing(run("running", [{ stage: "triage", started: T(0) }], split), placed(split)));
assert.deepEqual(small.stops.map((s) => s.key), ["triage", "repro", "fix"]);
assert.deepEqual(brief(placed(split), standing(run("running", [{ stage: "triage", started: T(0), edge: 0, finished: T(1) }, { stage: "answer", started: T(1) }], split), placed(split))).stops.map((s) => `${s.key} ${s.l}`), ["triage 0", "repro 0", "answer 1", "fix 0"]);
pass("a small row leaves out the ways a run didn't take under the main line");
