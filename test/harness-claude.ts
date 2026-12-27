// Imported for what it does: a test's Claude Code keeps its settings (.claude.json, settings.json, projects/) in a folder
// of the test's own, never the person's. agentbook trusts the folder of a thread it starts by itself, in the settings of
// whoever runs it, so each run of the tests left a few of its temp folders trusted in ~/.claude.json: nearly 1,900 on
// brick-3 by 2026-12-27. A test that names a folder (CLAUDE_CONFIG_DIR in its env) has that one.
//
// Run by an agent, a test has that agent's CLAUDE_CONFIG_DIR, and in AGENTBOOK_PROFILE_BASE what the machine had before:
// cleanEnv() (plugin/lib/common.ts) puts that back in whatever agentbook starts, so it's put back here, first.
//
// A process a test starts keeps its test's (AGENTBOOK_TEST_CLAUDE): harness-front.ts loads this too.

import "./harness-tmp.ts"; // first: it removes the folder made here
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AGENT_PROFILE_VARS } from "../plugin/shared/agent-config.ts";

if (!process.env.AGENTBOOK_TEST_CLAUDE) {
  if (process.env.AGENTBOOK_PROFILE_BASE) {
    const before = JSON.parse(process.env.AGENTBOOK_PROFILE_BASE) as Record<string, string | null>;
    for (const key of AGENT_PROFILE_VARS) {
      const v = before[key];
      if (v === null) delete process.env[key];
      else if (typeof v === "string") process.env[key] = v;
    }
    delete process.env.AGENTBOOK_PROFILE_BASE;
  }
  process.env.CLAUDE_CONFIG_DIR = process.env.AGENTBOOK_TEST_CLAUDE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-claude-")));
}
const OWN = process.env.AGENTBOOK_TEST_CLAUDE;

// For an env a test made from nothing, without one: the same, unless it has a HOME of its own, whose ~/.claude it is.
export function claudeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const ownHome = !!env.HOME && env.HOME !== os.userInfo().homedir;
  return { AGENTBOOK_TEST_CLAUDE: OWN, ...(env.CLAUDE_CONFIG_DIR || ownHome ? {} : { CLAUDE_CONFIG_DIR: OWN }) };
}
