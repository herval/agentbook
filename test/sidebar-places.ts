#!/usr/bin/env node
// The sidebar's places: the groups and the artifacts (docs, pages, dashboards, apps) with a thread on them that runs or
// waits on you, under Groups and Artifacts. Running ones first, a subthread under its parent, archived ones left out.
// Run: node test/sidebar-places.ts

import assert from "node:assert/strict";
import { sidebarPlaces } from "../web/lib/sidebar.ts";
import type { Thread } from "../web/lib/types.ts";

const t = (id: string, effective: string, extra: Partial<Thread> = {}): Thread => ({ id, effective, agent: "claude", updated: "2026-12-07T10:00:00Z", ...extra });
const rows: Record<string, Thread> = Object.fromEntries(
  [
    t("run-a", "working", { page: "reliability", group: "cleanup", updated: "2026-12-07T10:05:00Z" }),
    t("wait-b", "needs", { page: "reliability", agent: "codex", updated: "2026-12-07T10:09:00Z" }),
    t("wait-c", "needs", { group: "dashy", updated: "2026-12-07T10:20:00Z" }),
    t("idle-d", "idle", { page: "phones" }),
    t("done-e", "done", { group: "dashy" }),
    t("archived-f", "working", { page: "phones", archived: true }),
    t("hidden-g", "working", { page: "phones", hidden: true }),
    t("finished-h", "working", { page: "phones", finished: true }),
    t("dash-i", "working", { page: "latency" }),
    t("note-j", "working", { updated: "2026-12-07T09:30:00Z" }),
    t("sub-k", "working", { page: "reliability", started_from: "run-a" }),
    t("old-page", "working", { page: "gone" }),
    t("art-l", "needs", { page: "explainer" }),
  ].map((s) => [s.id, s]),
);
const data = {
  pages: [{ id: "reliability" }, { id: "phones" }, { id: "latency", kind: "dashboard" as const }, { id: "explainer", kind: "artifact" as const }, { id: "gone", archived: "2026-12-01T00:00:00Z" }],
  groups: [{ id: "cleanup" }, { id: "dashy" }, { id: "quiet" }],
  notes: [{ id: "keeps", linked: ["note-j", "idle-d"] }, { id: "read-only", linked: [] }],
};
const live = (s: Thread) => s.effective === "working";
const needs = (s: Thread) => s.effective === "needs";
const got = sidebarPlaces(rows, data, { live, needs });
const brief = (kind: keyof typeof got) => got[kind].map((p) => `${p.kind === kind ? "" : `${p.kind} `}${p.id}: ${p.threads.map((s) => s.id).join(" ")} (${p.live} running, ${p.needs} waiting)`);

// Artifacts lists every type together, each saying which it is, the ones with threads running first and the latest to
// move before the others. One lists the threads on it that run or wait on you, the ones that need you first (none
// idle, done, archived, hidden or finished); a subthread goes under its parent, which is on it too, but counts. A
// note lists the threads tied to it (its `linked`), not ones that only read it.
assert.deepEqual(
  brief("artifact"),
  ["page reliability: wait-b run-a (2 running, 1 waiting)", "dashboard latency: dash-i (1 running, 0 waiting)", "note keeps: note-j (1 running, 0 waiting)", "explainer: art-l (0 running, 1 waiting)"],
  "pages, dashboards, notes and apps in one list, running ones first",
);
// Groups: the one with a thread running first, though the other's moved later.
assert.deepEqual(brief("group"), ["cleanup: run-a (1 running, 0 waiting)", "dashy: wait-c (0 running, 1 waiting)"], "groups with threads running come first");
// An archived page doesn't show, though a thread runs on it.
assert.ok(!got.artifact.some((p) => p.id === "gone"), "an archived page doesn't show");

// Nothing going on: no places at all.
const none = sidebarPlaces({ x: t("x", "idle", { page: "reliability", group: "cleanup" }) }, data, { live, needs });
assert.deepEqual([none.group, none.artifact], [[], []], "with nothing running or waiting, no places");

console.log("sidebar places: ok");
