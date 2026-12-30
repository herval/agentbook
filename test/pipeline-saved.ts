#!/usr/bin/env node
// Pipelines as the page's database keeps them (plugin/shared/saved-pipelines.ts): a version for each save and import, the
// one in use, going back to an older one, who does the steps on each machine, and which of a repository's is newer than
// what was imported. All of it is there when the database is opened again.
import "./harness-home.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Pipeline } from "../plugin/shared/pipelines.ts";
import { VERSIONS_KEPT, applyPipeline, isNewer, liveOf, versionsOf, type PipelineOp, type PipelineOrigin, type SavedPipeline } from "../plugin/shared/saved-pipelines.ts";
import { createStore, emptyState } from "../plugin/shared/store.ts";
import { digest, imported, opinion } from "./harness-pipelines.ts";

const test = (name: string, run: () => void) => {
  run();
  console.log("PASS  " + name);
};
const at = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 60e3).toISOString();
const [daily, second] = await Promise.all([digest(), opinion()].map(imported));
const named = (name: string): Pipeline => ({ ...daily, name });
const FILE = ".agents/pipelines/digest/factory.yaml";

test("each save is a version, and the newest is in use until another is", () => {
  const state = emptyState();
  let n = 0;
  const say = (op: PipelineOp) => applyPipeline(state, op, at(++n));
  const save = (id: string, more: object = {}) => say({ t: "pipeline.save", pid: "p1", owner: "u1", workspace: "w1", version: { id, definition: named(id) }, ...more });
  const kept = (pid = "p1") => versionsOf(state, pid).map((v) => `v${v.v} ${v.definition.name}`).join(", ");
  say({ t: "pipeline.save", pid: "p1", owner: "u1", workspace: "w1", picks: { m1: { gather: "codex-2" } } });
  assert.deepEqual([state.pipelines, state.pipeline_versions], [{}, []], "one with no version is none");
  save("one", { path: FILE });
  assert.deepEqual(state.pipelines.p1, { id: "p1", owner: "u1", workspace: "w1", live: "one", created: at(2), path: FILE });
  save("two");
  assert.deepEqual([kept(), liveOf(state, state.pipelines.p1).v, state.pipelines.p1.created, state.pipelines.p1.path], ["v1 one, v2 two", 2, at(2), FILE]);
  say({ t: "pipeline.use", pid: "p1", version: "one" });
  assert.deepEqual([kept(), liveOf(state, state.pipelines.p1).definition.name], ["v1 one, v2 two", "one"], "the newer one is still there");
  say({ t: "pipeline.save", pid: "p2", owner: "u1", workspace: "w1", version: { id: "other", definition: second } });
  for (const version of ["other", "none"]) say({ t: "pipeline.use", pid: "p1", version });
  say({ t: "pipeline.use", pid: "none", version: "one" });
  assert.equal(state.pipelines.p1.live, "one", "only one of its own can be");
  // An edit of an older version is the newest there is.
  save("three");
  assert.deepEqual([kept(), liveOf(state, state.pipelines.p1).v, kept("p2")], ["v1 one, v2 two, v3 three", 3, "v1 Second opinion"]);
  say({ t: "pipeline.remove", pid: "p1" });
  assert.deepEqual([Object.keys(state.pipelines), kept(), kept("p2")], [["p2"], "", "v1 Second opinion"]);
});

test("who does the steps is each machine's own, and makes no version", () => {
  const state = emptyState();
  const pick = (picks: SavedPipeline["picks"]) => applyPipeline(state, { t: "pipeline.save", pid: "p1", owner: "u1", workspace: "w1", picks }, at(1));
  applyPipeline(state, { t: "pipeline.save", pid: "p1", owner: "u1", workspace: "w1", version: { id: "one", definition: daily } }, at(0));
  pick({ m1: { gather: "codex-2" } });
  pick({ m2: { gather: "codex-9" } });
  assert.deepEqual([state.pipelines.p1.picks, state.pipeline_versions.length], [{ m1: { gather: "codex-2" }, m2: { gather: "codex-9" } }, 1]);
  pick({ m1: {} });
  assert.deepEqual(state.pipelines.p1.picks, { m2: { gather: "codex-9" } });
  pick({ m1: { gather: "codex-3" }, m2: {}, m3: { gather: "codex-4" } });
  assert.deepEqual(state.pipelines.p1.picks, { m1: { gather: "codex-3" }, m3: { gather: "codex-4" } }, "several at once");
});

test(`the newest ${VERSIONS_KEPT} versions are kept, and their numbers go on`, () => {
  const state = emptyState();
  applyPipeline(state, { t: "pipeline.save", pid: "p2", owner: "u1", workspace: "w1", version: { id: "other", definition: second } }, at(0));
  for (let i = 1; i <= VERSIONS_KEPT + 30; i++) applyPipeline(state, { t: "pipeline.save", pid: "p1", owner: "u1", workspace: "w1", version: { id: `v${i}`, definition: named(`${i}`) } }, at(i));
  const all = versionsOf(state, "p1");
  assert.deepEqual([all.length, all[0].v, all.at(-1).v, liveOf(state, state.pipelines.p1).v, versionsOf(state, "p2").length], [VERSIONS_KEPT, 31, VERSIONS_KEPT + 30, VERSIONS_KEPT + 30, 1]);
});

test("a repository has a newer one only if that says something else, and later", () => {
  const from = (digest: string, n: number): { from: PipelineOrigin } => ({ from: { digest, at: at(n), commit: digest.repeat(20) } });
  const mine = [from("a", 1), {}, from("b", 5)];
  const newer = (digest: string, n: number) => isNewer(mine, { digest, at: at(n) });
  assert.equal(newer("c", 9), true);
  assert.equal(newer("c", 5), true, "in the same minute");
  assert.equal(newer("b", 9), false, "the same files, moved to another commit");
  assert.equal(newer("a", 9), false, "gone back to one that was imported");
  assert.equal(newer("c", 3), false, "a checkout that's behind");
  assert.equal(isNewer([{}], { digest: "c", at: at(1) }), true, "one that was made here before it had a file");
  assert.equal(isNewer(mine, {}), false, "a file that can't be read");
  assert.equal(isNewer([{ from: { digest: "a", at: "2026-12-01T12:00:00+03:00", commit: "a" } }], { digest: "c", at: "2026-12-01T10:00:00.000Z" }), true, "whatever clock each is on");
});

test("all of it is there when the database is opened again", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-saved-")), "agentbook.db");
  const open = () => createStore({ file, legacy: false });
  const kept = ({ state }: ReturnType<typeof open>) => structuredClone({ pipelines: state.pipelines, versions: state.pipeline_versions });
  const store = open();
  const from = { commit: "c".repeat(40), at: at(1), digest: "d", subject: "Digest", branch: "main" };
  store.commit({ t: "pipeline.save", pid: "p1", owner: "u1", workspace: "w1", path: FILE, version: { id: "one", definition: daily, from }, machine: "m1" });
  store.commit({ t: "pipeline.save", pid: "p1", owner: "u1", workspace: "w1", version: { id: "two", definition: named("Two") }, picks: { m1: { gather: "codex-2" } } });
  store.commit({ t: "pipeline.save", pid: "p2", owner: "u1", workspace: "w1", version: { id: "other", definition: second }, machine: "m1" });
  // From the log of what changed, before anything's written to the tables.
  const was = kept(store);
  assert.deepEqual(kept(open()), was);
  store.checkpoint(true);
  assert.deepEqual(kept(open()), was);
  assert.deepEqual([was.versions[0].definition, was.versions[0].from, was.pipelines.p1.machine], [daily, from, "m1"]);
  assert.ok(was.pipelines.p1.changed, "when it last changed goes with it to its person's other pages");
  store.commit({ t: "pipeline.use", pid: "p1", version: "one" });
  store.commit({ t: "pipeline.remove", pid: "p2" });
  store.checkpoint(true);
  const now = kept(open());
  assert.deepEqual([now.pipelines.p1.live, Object.keys(now.pipelines), now.versions.map((v) => v.id)], ["one", ["p1"], ["one", "two"]]);
});
