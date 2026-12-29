#!/usr/bin/env node
// Where threads are listed and counted, a pipeline's run is one, and stands for its steps: on the feed and in the Inbox,
// with the run hidden or archived too, in the sidebar's machines and places, and in what a workspace and a machine say.
// Run: node test/pipeline-lists.ts

import assert from "node:assert/strict";
import test from "node:test";
import { feedOf, type FeedLaunch, type FeedParams, type FeedThread } from "../server/feed.ts";
import { sideOf } from "../server/side.ts";
import { sidebarMachines, sidebarPlaces } from "../web/lib/sidebar.ts";
import type { Thread } from "../web/lib/types.ts";

const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 10, m)).toISOString();
const t = (id: string, effective: string, o: object = {}): FeedThread => ({ id, agent: "codex", title: id, effective, machine: "work", started: at(0), updated: at(0), ...o }) as FeedThread;
// Its first step is over and the second one is at work. The thread beside it has a subthread, and runs too.
const run = t("run", "working", { agent: "pipeline", root: "/dev/app", group: "g", pipeline: { name: "Review", status: "running" } });
const over = t("over", "idle", { started_from: "run", root: "/dev/app", group: "g" });
const step = t("step", "working", { started_from: "run", root: "/dev/app", group: "g" });
const other = t("other", "working", { agent: "claude" });
const sub = t("sub", "working", { started_from: "other" });
const all = [run, over, step, other, sub];
// All of them, some changed.
const as = (o: Record<string, object>) => all.map((s) => ({ ...s, ...o[s.id] })) as FeedThread[];

const view = (sessions: FeedThread[], more: object = {}) => ({
  sessions, agents: [{ id: "codex" }, { id: "claude" }, { id: "pipeline" }], machine: "work", machines: [{ name: "work", online: true }],
  workspaces: [{ id: "w", name: "App", folders: [{ machine: "work", path: "/dev/app" }] }], ...more,
}) as never;
const feed = (sessions: FeedThread[], o: Partial<FeedParams> = {}, launches: FeedLaunch[] = []) =>
  feedOf(view(sessions, { launches }), { filter: "all", q: "", scope: { agent: [], workspace: [], page: [], group: [] }, feed: true, ...o }).list.map((it) => it.key.replace("thread:", "")).sort().join(" ");
const inbox = (sessions: FeedThread[], filter: FeedParams["filter"] = "unread") => feed(sessions, { order: "inbox", filter });

test("a run's steps have no card, whichever shelf the run is on", () => {
  assert.equal(feed(all), "other run");
  for (const o of [{ hidden: true }, { archived: true }]) {
    const away = as({ run: o });
    assert.equal(feed(away), "other");
    assert.equal(feed(away, { filter: Object.keys(o)[0] as FeedParams["filter"] }), "run");
    for (const filter of ["needs", "working"] as const) assert.ok(!/run|step/.test(feed(as({ run: o, step: { effective: "needs" } }), { filter })), filter);
    // Nor one that's starting.
    assert.equal(feed(away, {}, [{ id: "l1", agent: "codex", side_of: "run" }]), "other");
    // Another thread's subthread has a card once its parent has none.
    assert.equal(feed(as({ other: o })), "run sub");
  }
});

test("nor a place in the Inbox", () => {
  const asks = { step: { effective: "needs", unread: true, unread_reason: "permission" } };
  assert.equal(inbox(as(asks)), "run");
  assert.equal(inbox(as(asks), "needs"), "run");
  for (const o of [{ hidden: true }, { archived: true }]) for (const filter of ["unread", "needs"] as const) assert.equal(inbox(as({ ...asks, run: o }), filter), "");
});

test("one run at work is one thread running", () => {
  const counts = (sessions: FeedThread[]) => {
    const { data, records } = sideOf(view(sessions)) as unknown as { data: { ws_running: number }; records: Record<string, { live: number; running: number; counts: Record<string, number> }> };
    const w = records["workspace:w"];
    return { feed: data.ws_running, live: w.live, ...w.counts, machine: records["machine:work"].running };
  };
  const one = { feed: 1, live: 1, threads: 1, done: 0, running: 1, needs: 0, idle: 0, machine: 3 };
  assert.deepEqual(counts(all), one);
  // Between two steps, and with one that goes on after the run is over.
  assert.deepEqual(counts(as({ step: { effective: "idle" } })), one);
  assert.deepEqual(counts(as({ run: { effective: "idle" } })), one);
  assert.deepEqual(counts(as({ step: { effective: "needs" } })), { ...one, feed: 0, live: 0, running: 0, needs: 1, machine: 2 });
  assert.deepEqual(counts(as({ run: { effective: "idle", finished: true }, step: { effective: "idle" } })), { ...one, feed: 0, live: 0, running: 0, done: 1, machine: 2 });
  assert.deepEqual(counts(as({ run: { hidden: true } })), { ...one, feed: 0, live: 0, running: 0, machine: 2 });
});

test("and one row in the sidebar", () => {
  const how = { live: (s: Thread) => s.effective === "working", needs: (s: Thread) => s.effective === "needs" };
  const rows = (list: FeedThread[]) => Object.fromEntries(list.map((s) => [s.id, s])) as unknown as Record<string, Thread>;
  const agents = [{ id: "codex", name: "Codex", mine: true, machine: "work" }, { id: "claude", name: "Claude", mine: true, machine: "work" }] as never;
  const machine = (list: FeedThread[], here: string | null = null) => {
    const [m] = sidebarMachines(rows(list), { agents, machines: [{ name: "work", mine: true }] as never, machine: "work" }, { ...how, here: here ? rows(list)[here] : null });
    return `${m.threads.map((s) => s.id).sort().join(" ")}: ${m.live} live, ${m.needs} needs`;
  };
  assert.equal(machine(all), "other run: 3 live, 0 needs");
  assert.equal(machine(as({ run: { effective: "needs" }, step: { effective: "needs" } })), "other run: 2 live, 1 needs");
  // The step you're on shows, and counts no more for that.
  assert.equal(machine(all, "step"), "other run step: 3 live, 0 needs");
  assert.equal(machine(as({ run: { hidden: true } })), "other: 2 live, 0 needs");
  const group = (list: FeedThread[]) => sidebarPlaces(rows(list), { groups: [{ id: "g" }] }, how).group.map((p) => `${p.threads.map((s) => s.id).join(" ")}: ${p.live} live, ${p.needs} needs`).join();
  assert.equal(group(all), "run: 1 live, 0 needs");
  assert.equal(group(as({ run: { hidden: true } })), "");
});
