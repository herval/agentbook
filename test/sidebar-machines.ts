#!/usr/bin/env node
// The sidebar's machines (web/lib/sidebar.ts): each with only its threads that run or need you, in their agents' order,
// and the thread you're on; none of an idle thread, a hidden agent, or one gone with its machine.
// Run: node test/sidebar-machines.ts

import assert from "node:assert/strict";
import { sidebarMachines } from "../web/lib/sidebar.ts";
import type { AgentRow, MachineRow, Thread } from "../web/lib/types.ts";

const agent = (id: string, machine: string, extra: Partial<AgentRow> = {}): AgentRow => ({ id, name: id.split("~").pop()!, kind: "claude-code", glyph: "a", created: "2026-01-01T00:00:00Z", mine: true, machine, ...extra }) as AgentRow;
const thread = (id: string, of: string, effective: string, extra: Partial<Thread> = {}): Thread => ({ id, agent: of, effective, archived: false, hidden: false, finished: false, started: "2026-12-01T00:00:00Z", ...extra }) as Thread;
const machine = (name: string, extra: Partial<MachineRow> = {}): MachineRow => ({ name, mine: true, online: true, ...extra });
const live = (s: Thread) => s.effective === "working";
const needs = (s: Thread) => s.effective === "needs";

const agents = [agent("claude", "laptop"), agent("codex", "laptop"), agent("tower~claude", "tower"), agent("pi", "laptop", { hidden: true })];
const machines = [machine("attic", { online: false }), machine("laptop"), machine("tower")];
const list = (threads: Thread[], { here = null, agents: as = agents, machines: ms = machines }: { here?: Thread | null; agents?: AgentRow[]; machines?: MachineRow[] } = {}) =>
  sidebarMachines(Object.fromEntries(threads.map((t) => [t.id, t])), { agents: as, machines: ms, machine: "laptop" }, { live, needs, here });
const shows = (...args: Parameters<typeof list>) => Object.fromEntries(list(...args).map((m) => [m.name, m.threads.map((t) => t.id)]));

assert.deepEqual(Object.keys(shows([])), ["laptop", "attic", "tower"], "every machine of yours shows, this page's first, then by name");

assert.deepEqual(
  shows([thread("idle", "claude", "idle"), thread("done", "claude", "done"), thread("runs", "claude", "working"), thread("asks", "tower~claude", "needs")]),
  { laptop: ["runs"], attic: [], tower: ["asks"] },
  "only threads that run or need you, each on its agent's machine",
);
assert.deepEqual(
  shows([thread("archived", "claude", "working", { archived: true }), thread("hidden", "claude", "working", { hidden: true }), thread("finished", "claude", "needs", { finished: true }), thread("off", "pi", "working")]).laptop,
  [],
  "none archived, hidden or finished, and none of an agent you've hidden",
);

const many = [
  thread("x-old", "codex", "working", { started: "2026-12-01T00:00:00Z" }),
  thread("c-old", "claude", "working", { started: "2026-12-01T00:00:00Z" }),
  thread("c-asks", "claude", "needs", { started: "2026-11-01T00:00:00Z" }),
  thread("x-asks", "codex", "needs", { started: "2026-12-03T00:00:00Z" }),
  thread("c-new", "claude", "working", { started: "2026-12-02T00:00:00Z" }),
];
assert.deepEqual(shows(many).laptop, ["c-asks", "c-new", "c-old", "x-asks", "x-old"], "by agent, A to Z; an agent's, the ones that need you first, then the newest");
const laptop = list(many)[0];
assert.deepEqual([laptop.live, laptop.needs], [3, 2], "with how many run, and how many need you");

const idle = thread("idle", "claude", "idle");
assert.deepEqual(shows([idle, thread("runs", "codex", "working")], { here: idle }).laptop, ["idle", "runs"], "the thread you're on stays while it's idle");
assert.equal(list([idle], { here: idle })[0].live, 0, "and isn't counted as running");
const archived = thread("archived", "pi", "done", { archived: true });
assert.deepEqual(shows([], { here: archived }).laptop, ["archived"], "archived too, or a hidden agent's, while you're on it");

const parent = thread("parent", "claude", "working");
const child: Partial<Thread> = { started_from: "parent" };
assert.deepEqual(shows([parent, thread("child", "codex", "working", child)]).laptop, ["parent"], "a subthread goes under its parent's row");
assert.deepEqual(shows([parent, thread("child", "codex", "needs", child)]).laptop, ["parent", "child"], "but shows while it needs you");
assert.deepEqual(shows([thread("child", "codex", "working", child)]).laptop, ["child"], "or while its parent isn't listed");

// A machine logged out, then logged in again with a fresh store under the same name.
const relinked = [agent("codex", "laptop"), agent("old-codex", "laptop", { machine_gone: true })];
assert.deepEqual(shows([thread("new", "codex", "working"), thread("old", "old-codex", "needs")], { agents: relinked }).laptop, ["new"], "none of an agent gone with its machine");

// An OpenClaw agent runs on its gateway's machine, which agentbook reaches through one of yours.
const claw = (host: string) => [agent("pato", "laptop", { host })];
const tokyo = thread("tokyo", "pato", "working", { machine: "laptop" });
assert.deepEqual(shows([tokyo], { agents: claw("tower") }).tower, ["tokyo"], "under its gateway's machine when that's yours too");
assert.deepEqual(shows([tokyo], { agents: claw("vps") }).laptop, ["tokyo"], "else under the one it's reached through");

// Someone else's, on a machine that may have the same name as one of yours.
const theirs = [...agents, agent("ana~claude", "laptop", { mine: false, owner: "ana" })];
const shared = list([thread("hers", "ana~claude", "working"), thread("yours", "claude", "working")], { agents: theirs });
assert.deepEqual(shared.map((m) => [m.name, m.owner, m.threads.map((t) => t.id).join()]), [["laptop", "", "yours"], ["attic", "", ""], ["tower", "", ""], ["laptop", "ana", "hers"]], "other people's machines come last, apart from yours");
assert.equal(list([thread("hers", "ana~claude", "idle")], { agents: theirs }).length, 3, "and only while a thread of theirs is going");

assert.deepEqual(list([], { agents: [agent("claude", "tower", { syncing: true } as Partial<AgentRow>)] }).filter((m) => m.syncing).map((m) => m.name), ["tower"], "a machine whose threads are still coming in says so");

console.log("All sidebar machine checks passed.");
