#!/usr/bin/env node
// How CI splits the tests over its machines (test/harness-shares.ts): every test in one share and no more, the same on
// each machine, none much longer than the rest; and what CI asks for (.github/workflows/ci.yml) is every share.
// Run: node test/shares.ts

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shareOf, shares } from "./harness-shares.ts";
import { testFiles } from "./harness-tests.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const tests = testFiles();
const timings: Record<string, number> = JSON.parse(fs.readFileSync(path.join(here, "timings.json"), "utf8"));
const long = (share: string[]) => share.reduce((n, t) => n + (timings[t] ?? 6), 0);

for (const n of [1, 2, 4, 7]) {
  const all = shares(tests, n);
  assert.equal(all.length, n);
  assert.deepEqual(all.flat().sort(), tests, `each test once, in ${n}`);
  assert.deepEqual(shares([...tests].reverse(), n), all, "whatever order they come in");
}
const four = shares(tests, 4).map(long);
assert(Math.max(...four) - Math.min(...four) < 60, `four shares within a minute of each other: ${four}`);
assert.deepEqual([1, 2, 3, 4].flatMap((n) => shareOf(tests, `${n}/4`)).sort(), tests);
assert.deepEqual(shareOf(tests, ""), tests, "all of them when no share is named");
for (const bad of ["0/4", "5/4", "2", "two/4"]) assert.throws(() => shareOf(tests, bad), /like 2\/4/, bad);

const ci = fs.readFileSync(path.join(here, "..", ".github", "workflows", "ci.yml"), "utf8");
const asked = JSON.parse(/^ +share: (\[.*\])$/m.exec(ci)?.[1] || "[]");
const split = Number(/AGENTBOOK_TEST_SHARE: \$\{\{ matrix\.share \}\}\/(\d+)$/m.exec(ci)?.[1]);
assert.deepEqual(asked, Array.from({ length: split }, (_, i) => i + 1), "CI runs every share it splits the tests into");
console.log("All passed");
