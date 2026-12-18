#!/usr/bin/env node
// OFS fixtures stay in temporary repositories. No agents, network or checkout changes.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkout } from "../plugin/cli/pipelines/discover.ts";
import { factory } from "../plugin/cli/pipelines/factory.ts";
import { action, begin, failed, report, type Start } from "../plugin/cli/pipelines/engine.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { PIPELINE_LIMIT, lastVisit, pendingGate } from "../plugin/shared/pipelines.ts";
import { diagram, wire } from "../web/components/pipelines/diagram.ts";
import { mergeHistory } from "../web/components/pipelines/history.ts";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-factory-"));
const dir = path.join(base, "sample");
fs.mkdirSync(dir);
const git = (...args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "user.email=test@example.test", "-c", "user.name=Test", ...args], { cwd: dir });
const write = (file: string, contents: string) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), contents);
};
const manifest = `schemaVersion: "0.2.0"
name: Review
repositories: [{ owner: example, name: sample }]
workerDefaults:
  harness: { type: codex, model: "" }
blueprint:
  worker: lead
  start: { to: check }
  stages:
    check:
      worker: lead
      prompt: { file: stages/check.md }
      to:
        - { stage: confirm, when: A finding }
        - { stage: end, when: No findings }
    confirm:
      worker: lead
      prompt: Confirm evidence
      gates:
        first: { prompt: Inspect evidence, outputs: Comments }
        second: { prompt: Choose, outputs: Finish or repeat }
      to:
        - { stage: end, when: Finished }
        - { stage: check, when: Review again }
`;
const worker = "---\r\nworkerRole: foreman\r\n---\r\nReview the text.\r\n";
const valid = { "factory.yaml": manifest, "workers/lead/worker.md": worker, "stages/check.md": "Check once." };
const parse = (files: Record<string, string>) => factory("factory.yaml", "revision", { paths: Object.keys(files), read: async (file) => files[file] });
const altered = (doc: string) => parse({ ...valid, "factory.yaml": doc });
const definition = await parse(valid);
assert.deepEqual(definition.problems, []);
assert.deepEqual(definition.needs, []);
assert.equal(definition.team[0].instructions, "Review the text.");
assert.deepEqual(definition.graph.stages[1].gates.map((g) => g.name), ["first", "second"]);
assert.match((await altered(manifest + "name: Duplicate\n")).problems[0], /factory\.yaml:\d+/);
assert.match((await altered(manifest.replace("0.2.0", "0.1"))).problems[0], /schemaVersion/);
assert.match((await altered(manifest.replace("to: check", "to: end"))).problems[0], /Unknown target/);
assert.match((await altered(manifest.replaceAll("stage: end", "stage: check"))).problems[0], /No path to end/);
assert.match((await altered(manifest.replace("worker: lead", "worker: missing"))).problems[0], /foreman/);
assert.match((await altered(manifest.replace("name: Review", "name: &n Review\ndescription: *n"))).problems[0], /alias/i);
assert.match((await altered(manifest + "x-a: { __proto__: 1 }")).problems[0], /Reserved/);
assert.match((await parse({ ...valid, "workers/other/worker.md": worker })).problems[0], /foreman/);
assert.ok((await altered(manifest + "networkPolicy: {}")).needs.includes("Network policy"));
assert.ok((await altered(manifest.replace('model: ""', 'model: "router:team/catalog"'))).needs.includes("Model mapping"));
assert.ok((await altered(manifest.replace("codex", "claude-code"))).needs.some((n) => n.includes("claude-code")));
assert.ok((await altered(manifest + "x-local: { retries: 2 }")).needs.includes("Factory extensions"));
assert.ok((await altered(manifest.replace("workerDefaults:", "workerDefaults:\n  hooks: [{format: cursor, path: /tmp/guard}]"))).needs.includes("Worker hooks"));
assert.ok((await altered(manifest.replace("first: {", "first: { when: High risk,"))).needs.includes("Conditional approvals"));
const delegated = await parse({ ...valid, "factory.yaml": manifest.split("blueprint:")[0], "workers/intern/worker.md": "---\nspawnableBy: [lead]\n---\nReport." });
assert.deepEqual(delegated.problems, []);
assert.deepEqual(diagram(delegated).edges.map((e) => [e.from, e.to]), [["lead", "intern"]]);
assert.ok(delegated.needs.includes("Worker delegation"));
console.log("PASS  YAML, schema selection, ordered gates, graph integrity, permissions and delegated workers");

git("init", "-q");
git("remote", "add", "origin", "git@github.com:example/sample.git");
for (const [file, contents] of Object.entries(valid)) {
  write(".agents/pipelines/check/" + file, contents);
  write("elsewhere/another/" + file, file === "factory.yaml" ? manifest.replace("stages/check.md", "../outside.md") : contents);
  write("linked/" + file, file === "factory.yaml" ? manifest.replace("stages/check.md", "stages/link.md") : contents);
}
write("elsewhere/outside.md", "Never in the map");
fs.symlinkSync("../../elsewhere/outside.md", path.join(dir, "linked/stages/link.md"));
write("broken/factory.yaml", "name: broken\nname: duplicate\n");
git("add", ".");
git("commit", "-qm", "OFS fixtures");
write(".agents/pipelines/check/stages/check.md", "Uncommitted prompt");
write("untracked/factory.yaml", manifest);
const repo = await checkout(dir);
const { pipelines } = await repo.catalog();
assert.equal(pipelines.length, 4);
assert.deepEqual(pipelines[0].problems, []);
assert.deepEqual(pipelines[0].needs, []);
assert.match(pipelines.find((p) => p.path.startsWith("linked/")).problems[0], /regular file/);
assert.match(pipelines.find((p) => p.path.startsWith("elsewhere/")).problems[0], /relative path/);
assert.ok(!JSON.stringify(pipelines).includes("Never in the map"));
assert.equal((await repo.definition(pipelines[0].path)).graph.stages[0].prompt, "Check once.");
await assert.rejects(repo.definition("/etc/passwd"), /No factory/);
await assert.rejects(checkout(dir, "f".repeat(40)), /checkout changed/);
git("remote", "set-url", "origin", "git@github.com:other/sample.git");
assert.ok((await (await checkout(dir)).definition(pipelines[0].path)).needs.includes("Matching Git origin"));
console.log("PASS  Git-only snapshots, layout discovery, path traversal, symlinks, revision and repository identity");

// A batch reply is framed by byte count. Exercise a full-size multibyte
// prompt, a rejected blob and a later factory in the same catalog.
const fullPrompt = "é".repeat(32 * 1024);
for (const [name, prompt] of Object.entries({
  "a-oversize": fullPrompt + "x", "b-boundary": fullPrompt, "c-binary": "bad\0data", "d-valid": "Read the diff.",
})) {
  for (const [file, contents] of Object.entries(valid)) write(`cases/${name}/${file}`, file === "stages/check.md" ? prompt : contents);
}
git("add", "cases");
git("commit", "-qm", "Blob boundaries");
const snapshot = await checkout(dir);
const [listing, boundary] = await Promise.all([snapshot.catalog(), snapshot.definition("cases/b-boundary/factory.yaml")]);
const cases = listing.pipelines.filter((p) => p.path.startsWith("cases/"));
assert.equal(cases.length, 4);
assert.match(cases[0].problems[0], /64 KB/);
assert.deepEqual(cases[1].problems, []);
assert.equal(boundary.graph.stages[0].prompt, fullPrompt);
assert.match(cases[2].problems[0], /UTF-8/);
assert.deepEqual(cases[3].problems, []);
assert.equal((await snapshot.definition(cases[3].path)).graph.stages[0].prompt, "Read the diff.");
console.log("PASS  Git batch boundaries, concurrent reads and recovery after a rejected object");

const a: Start = { id: "one-test-pipeline", root: dir, workspace: "ws", agent: "codex", path: definition.path, revision: definition.revision, action: "run", version: 0 };
assert.throws(() => begin(a, delegated, "x"), /preview/);
const run = begin(a, definition, "launch");
const step = (edge?: number, status: "done" | "failed" = "done") => report(run, { run: run.id, stage: run.stage, version: run.version, status, result: "Evidence", edge, reason: "First match" });
const act = (what: Start["action"], edge?: number) => action(run, { ...a, version: run.version, action: what, edge, answer: "Decision" }, "owner");
assert.throws(() => step(0));
step(1);
assert.throws(() => step(1));
step();
assert.equal(pendingGate(run).name, "first");
assert.throws(() => step());
assert.throws(() => action(run, { ...a, action: "approve", version: 2 }, "owner"));
act("approve");
assert.equal(pendingGate(run).name, "second");
assert.throws(() => act("approve", 3));
assert.equal(lastVisit(run).decisions.length, 1);
const copy = structuredClone(run);
action(copy, { ...a, version: copy.version, action: "reject", answer: "No" }, "owner");
assert.equal(copy.status, "rejected");
assert.equal(lastVisit(copy).decisions[1].rejected, true);
assert.throws(() => action(copy, { ...a, version: copy.version, action: "approve" }, "owner"));
act("approve", 2);
assert.equal(run.stage, "check");
step(undefined, "failed");
assert.equal(run.status, "failed");
act("retry");
step(2);
assert.equal(run.status, "succeeded");
assert.equal(run.visits.length, 4);
assert.equal(run.visits[2].error, "Evidence");
const graph = diagram(definition, definition.graph, run);
assert.equal(graph.points.find((p) => p.key === "check").visits, 3);
assert.ok(graph.edges.some((e) => e.from === "confirm/second" && e.to === "check" && e.taken));
const box = { x: 60, y: 12, w: 50, h: 70 };
assert.ok(!wire(box, box, false, 1, 160).includes("NaN"));
const limited = begin(a, definition, "launch");
for (let i = 1; i < PIPELINE_LIMIT; i++) {
  failed(limited, "Failed");
  action(limited, { ...a, version: limited.version, action: "retry" }, "owner");
}
report(limited, { run: limited.id, version: limited.version, stage: "check", status: "done", result: "Evidence", edge: 1, reason: "First" });
assert.equal(limited.status, "stopped");
assert.equal(limited.visits.length, PIPELINE_LIMIT);
console.log("PASS  human decisions, ordered multiple gates, replay protection, retries, loops and attempt cap");

const file = path.join(base, "history.db");
const db = new Storage(file);
const records = db.use(PipelineHistory);
const initial = begin(a, definition, "launch");
records.save(initial);
assert.throws(() => records.save(initial));
assert.equal(records.active().length, 1);
const parallel = [records.get(a.id), records.get(a.id)];
for (const r of parallel) action(r, { ...a, version: 1, action: "stop" }, "owner");
records.save(parallel[0]);
assert.throws(() => records.save(parallel[1]));
db.close();
const reopened = new Storage(file);
const history = reopened.use(PipelineHistory);
assert.equal(history.get(a.id).status, "stopped");
assert.equal(history.active().length, 0);
assert.equal(history.list(dir, "other").runs.length, 0);
assert.equal(history.list(dir, "ws").runs[0].version, 2);
for (let i = 0; i < 55; i++) history.save({ ...initial, id: "same-millisecond-" + i, updated: "2050-01-02T00:00:00.000Z" });
const page = history.list(dir, "ws");
assert.equal(page.runs.length, 50);
const rest = history.list(dir, "ws", page.next);
assert.equal(rest.runs.length, 6);
assert.equal(rest.next, undefined);
assert.equal(new Set([...page.runs, ...rest.runs].map((s) => s.id)).size, 56);
assert.deepEqual(history.list(dir, "ws", "", "stopped").runs.map((s) => s.id), [a.id]);
// Both workspaces have more than one page, and their timestamps tie.
for (let i = 55; i < 115; i++) history.save({ ...initial, workspace: "other", id: "same-millisecond-" + i, updated: "2050-01-02T00:00:00.000Z" });
const combined = (before = "") => mergeHistory(["ws", "other"].map((workspace) => history.list(dir, workspace, before)));
const firstPage = combined();
const secondPage = combined(firstPage.next);
const thirdPage = combined(secondPage.next);
assert.deepEqual([firstPage, secondPage, thirdPage].map((p) => p.rows.length), [50, 50, 16]);
assert.equal(thirdPage.next, undefined);
const rows = [firstPage, secondPage, thirdPage].flatMap((p) => p.rows);
assert.equal(new Set(rows.map((r) => r.run.id)).size, 116);
assert.equal(rows.filter((r) => r.source === 1).length, 60);
assert.deepEqual(rows.map((r) => r.cursor), rows.map((r) => r.cursor).sort().reverse());
console.log("PASS  all-workspace history keeps tied timestamps in order across checkout pages");
reopened.close();
console.log("PASS  atomic state transitions, restart recovery and workspace scoping");
