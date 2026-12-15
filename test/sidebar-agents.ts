#!/usr/bin/env node
// Sidebar agent filtering: only agents with non-archived threads (or a thread launching, or the currently viewed
// agent/thread) appear in the sidebar list, while editing still reveals all own agents as switches.
// Run: node test/sidebar-agents.ts

import assert from "node:assert/strict";
import { sidebarAgents } from "../web/lib/sidebar.ts";
import type { AgentRow } from "../web/lib/types.ts";

const agent = (id: string, extra: Partial<AgentRow> = {}): AgentRow => ({
  id,
  name: id,
  kind: "claude-code",
  glyph: id[0] || "a",
  created: "2026-01-01T00:00:00Z",
  mine: true,
  ...extra,
});

const agents = [
  agent("claude"),
  agent("codex"),
  agent("hermes"),
  agent("openclaw"),
  agent("deactivated", { hidden: true }),
  agent("friend", { mine: false }),
];

const rows = {
  t1: { agent: "claude", archived: false, hidden: false },
  t2: { agent: "codex", archived: true, hidden: false },
  t3: { agent: "hermes", archived: false, hidden: true },
  t4: { agent: "deactivated", archived: false, hidden: false },
  t5: { agent: "friend", archived: true, hidden: false },
};

const ids = (list: AgentRow[]) => list.map((a) => a.id);

assert.deepEqual(
  ids(sidebarAgents(agents, rows)),
  ["claude"],
  "only agents with non-archived, non-hidden threads appear by default",
);

assert.deepEqual(
  ids(sidebarAgents(agents, rows, { launches: [{ agent: "codex", post: null, error: null }, { agent: "openclaw", post: null, error: "failed" }] })),
  ["claude", "codex"],
  "an in-flight launch includes its agent, while a failed launch does not",
);

assert.deepEqual(
  ids(sidebarAgents(agents, rows, { has: (a) => a.id === "codex" || a.id === "deactivated" })),
  ["claude", "codex"],
  "the currently viewed non-deactivated agent stays visible even if its threads are archived",
);

assert.deepEqual(
  ids(sidebarAgents(agents, rows, { editing: true })),
  ["claude", "codex", "hermes", "openclaw", "deactivated"],
  "editing mode lists all own agents (including quiet and deactivated ones), without empty contacts' agents",
);

assert.deepEqual(
  ids(sidebarAgents(agents, rows, { shutAll: true, has: (a) => a.id === "codex" })),
  ["codex"],
  "folded sidebar keeps only the currently viewed agent",
);

assert.deepEqual(
  ids(sidebarAgents(agents, { ...rows, t6: { agent: "friend", archived: false, hidden: false } })),
  ["claude", "friend"],
  "contacts' agents appear when they have a non-archived thread",
);

// A machine logged out, then logged in again with a fresh store under the same name: the old machine's Codex keeps its
// threads, but only the new one's is listed.
const relinked = [agent("codex", { machine: "laptop" }), agent("old-codex", { machine: "laptop", offline: true, machine_gone: true })];
const relinkedRows = { t7: { agent: "codex", archived: false, hidden: false }, t8: { agent: "old-codex", archived: false, hidden: false } };

assert.deepEqual(ids(sidebarAgents(relinked, relinkedRows)), ["codex"], "a logged-out machine's agent is off the list, open threads or not");
assert.deepEqual(ids(sidebarAgents(relinked, relinkedRows, { editing: true })), ["codex"], "and has no switch while picking");
assert.deepEqual(
  ids(sidebarAgents(relinked, relinkedRows, { has: (a) => a.id === "old-codex" })),
  ["codex", "old-codex"],
  "unless you're on its profile or one of its threads",
);

console.log("All sidebar agent checks passed.");
