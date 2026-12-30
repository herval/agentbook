#!/usr/bin/env node
// Every test here, as `npm test` runs them, or a share of them (AGENTBOOK_TEST_SHARE=2/4, harness-shares.ts: CI splits
// them over four machines): AGENTBOOK_TEST_JOBS at a time (as many as the machine has cores unless told otherwise, up to
// the SLOTS there are ports for in harness-ports.ts; CI runs four), each one's output whole as it ends. They start real
// servers and work to real clocks, so one that fails gets one more try, alone: if that passes it's flaky, which is named
// at the end and doesn't fail the run. One still going after its limit (limitMs) is stopped, and counts as failed.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanEnv } from "../plugin/lib/common.ts";
import { SLOTS } from "./harness-ports.ts";
import { stopLeftovers } from "./harness-reap.ts";
import { shareOf } from "./harness-shares.ts";
import { testFiles } from "./harness-tests.ts";
import { listed, settleListed } from "./harness-tmp.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const JOBS = Math.min(SLOTS, Math.max(1, Number(process.env.AGENTBOOK_TEST_JOBS) || os.availableParallelism()));
// page.ts goes through the whole page: about 7 to 10 minutes on CI beside three others, and nearly 5 alone.
const limitMs = (test) => (test === "page.ts" ? 15 : 5) * 60e3;
const tests = shareOf(testFiles());
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-tests-"));
const passed = new Set<string>(); // the lists of the folders tests made (harness-tmp.ts), of the runs that passed
let runs = 0;

// To a file, not a pipe: a test's servers can outlive it, and would hold a pipe open.
function run(test, slot = 0) {
  const log = path.join(tmp, `${test}.log`);
  const out = fs.openSync(log, "w");
  const began = Date.now();
  // Its .ts files' types stripped once for every test, not again in each (harness-strip.ts). The folders it makes in
  // the temp folder removed as it passes, or kept a day as it fails (harness-tmp.ts), and listed, for here to do that
  // when it was stopped instead. Its Claude Code settings its own (harness-claude.ts). The newest Claude Code and Codex
  // aren't looked up on npm (runtime-update.ts): port 9 here refuses at once. Without the session that runs them, if one
  // does (cleanEnv): its variables would make every session a test starts one of its own kind (a background job's, an
  // agent profile's), not the one the test means.
  const made = path.join(tmp, `${test}.${runs++}.tmp-list`); // a run of its own, so a retry that passes leaves the failed one kept
  const child = spawn(process.execPath, ["--import", path.join(here, "harness-strip.ts"), "--import", path.join(here, "harness-tmp.ts"), "--import", path.join(here, "harness-claude.ts"), `test/${test}`], { cwd: path.dirname(here), stdio: ["ignore", out, out], env: cleanEnv({ AGENTBOOK_CHECK_ROWS: "1", AGENTBOOK_TEST_SLOT: String(slot), AGENTBOOK_TEST_TMP_LIST: made, AGENTBOOK_TEST_RUNNER: String(process.pid), AGENTBOOK_NPM_REGISTRY: process.env.AGENTBOOK_NPM_REGISTRY || "http://127.0.0.1:9" }) });
  const limit = setTimeout(() => {
    fs.writeSync(out, `\nStopped after ${limitMs(test) / 1000}s.\n`);
    child.kill("SIGKILL");
  }, limitMs(test));
  return new Promise((resolve) => {
    child.on("exit", async (code) => {
      clearTimeout(limit);
      // Before its slot's next test takes the same ports. Named in its output, as each is one to fix.
      const left = await stopLeftovers(listed(made));
      if (left.length) fs.writeSync(out, `\nStill running after it ended, so stopped:${left.map((l) => `\n  ${l.pid} ${l.command}`).join("")}\n`);
      if (code === 0) passed.add(made);
      if (code === 0 || code === null) settleListed(made, code === 0); // one that failed kept its own
      fs.closeSync(out);
      console.log(`== test/${test} (${Math.round((Date.now() - began) / 1000)}s)`);
      process.stdout.write(fs.readFileSync(log));
      resolve(code === 0);
    });
  });
}

const firstTry = [];
const waiting = [...tests];
await Promise.all(Array.from({ length: JOBS }, async (_, slot) => {
  for (let test; (test = waiting.shift()); ) if (!(await run(test, slot))) firstTry.push(test);
}));

const flaky = [];
const failed = [];
for (const test of firstTry.sort()) {
  console.log(`== test/${test} failed: once more, alone`);
  ((await run(test)) ? flaky : failed).push(test);
}
// Once more: a test's servers can outlive it, and write a folder back as they stop.
for (const made of passed) settleListed(made, true);
fs.rmSync(tmp, { recursive: true, force: true });

if (flaky.length) console.log(`Flaky, passed the second time: ${flaky.map((t) => `test/${t}`).join(" ")}`);
if (process.env.GITHUB_ACTIONS) for (const t of flaky) console.log(`::warning file=test/${t}::Failed, then passed on its second try`);
if (failed.length) {
  console.log(`Failed: ${failed.map((t) => `test/${t}`).join(" ")}`);
  process.exit(1);
}
console.log(`All ${tests.length} tests passed${process.env.AGENTBOOK_TEST_SHARE ? `, share ${process.env.AGENTBOOK_TEST_SHARE} of them` : ""}.`);
process.exit(0);
