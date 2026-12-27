#!/usr/bin/env node
// A test never writes to the Claude Code settings of whoever runs it (harness-claude.ts): one that starts threads, whose
// folders agentbook trusts by itself, run from a terminal and by an agent of theirs with settings of its own.
// Run: node test/own-claude-settings.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import "./harness-tmp.ts";
import { AGENT_PROFILE_VARS } from "../plugin/shared/agent-config.ts";
import { cleanEnv } from "../plugin/lib/common.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
let failures = 0;
const check = (cond: unknown, label: string, more = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};

for (const by of ["from a terminal", "by an agent with settings of its own"]) {
  const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-own-claude-")));
  const work = path.join(HOME, ".claude-work");
  fs.mkdirSync(work);
  const files = [path.join(HOME, ".claude.json"), path.join(work, ".claude.json")];
  const person = JSON.stringify({ projects: {} });
  for (const f of files) fs.writeFileSync(f, person);
  // Not this test's own: the one it runs makes one for itself.
  const env = cleanEnv({ HOME });
  for (const k of ["AGENTBOOK_TEST_CLAUDE", "CLAUDE_CONFIG_DIR"]) delete env[k];
  if (by.startsWith("by an agent")) Object.assign(env, { CLAUDE_CONFIG_DIR: work, AGENTBOOK_PROFILE_BASE: JSON.stringify(Object.fromEntries(AGENT_PROFILE_VARS.map((k) => [k, null]))) });
  const r = spawnSync(process.execPath, [path.join(TEST, "guest-modes.ts")], { env, encoding: "utf8", timeout: 60e3 });
  check(r.status === 0, `a test that starts threads passes, run ${by}`, `${r.stdout}${r.stderr}`.slice(-800));
  const wrote = files.filter((f) => fs.readFileSync(f, "utf8") !== person);
  check(!wrote.length, "and their settings are as they were", wrote.map((f) => `${path.relative(HOME, f)}: ${Object.keys(JSON.parse(fs.readFileSync(f, "utf8")).projects).join(", ")}`).join("\n      "));
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
