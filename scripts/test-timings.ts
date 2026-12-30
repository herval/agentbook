#!/usr/bin/env node
// Writes test/timings.json again: how long each test takes on GitHub, the median of its first tries in main's latest
// runs, for the tests of 20 seconds or more. CI splits the tests over its machines by it (test/harness-shares.ts). Worth
// running when the shares' times have drifted apart. From the repo's root, with gh signed in:
//   node scripts/test-timings.ts [how many runs, 5 unless said]

import { execFileSync } from "node:child_process";
import fs from "node:fs";

const FILE = "test/timings.json";
const LONG = 20;
const gh = (...args: string[]): string => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "inherit"] });
const runs: { databaseId: number; conclusion: string }[] = JSON.parse(gh("run", "list", "--workflow", "ci.yml", "--branch", "main", "--status", "completed", "--limit", "40", "--json", "databaseId,conclusion"));
const seconds = new Map<string, number[]>();
for (const { databaseId } of runs.filter((r) => r.conclusion === "success" || r.conclusion === "failure").slice(0, Number(process.argv[2]) || 5)) {
  const first = new Map<string, number>(); // one that failed is there again, alone and faster
  for (const [, test, s] of gh("run", "view", String(databaseId), "--log").matchAll(/== test\/(\S+\.ts) \((\d+)s\)/g)) if (!first.has(test)) first.set(test, Number(s));
  console.log(`run ${databaseId}: ${first.size} tests`);
  for (const [test, s] of first) seconds.set(test, [...(seconds.get(test) || []), s]);
}
const middle = (all: number[]) => all.sort((a, b) => a - b)[Math.floor(all.length / 2)];
const timings = [...seconds].filter(([test]) => fs.existsSync(`test/${test}`)).map(([test, all]) => [test, middle(all)] as const);
const long = timings.filter(([, s]) => s >= LONG).sort(([a, x], [b, y]) => y - x || (a < b ? -1 : 1));
if (!long.length) throw new Error("No run here says how long its tests took.");
fs.writeFileSync(FILE, `${JSON.stringify(Object.fromEntries(long), null, 2)}\n`);
const short = timings.filter(([, s]) => s < LONG).map(([, s]) => s);
console.log(`${FILE}: ${long.length} tests of ${LONG} s or more. The other ${short.length} take ${(short.reduce((n, s) => n + s, 0) / short.length).toFixed(1)} s on average (REST in test/harness-shares.ts).`);
