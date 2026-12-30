#!/usr/bin/env node
// OFS fixtures stay in temporary repositories. No agents, network or checkout changes.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { checkout } from "../plugin/cli/pipelines/discover.ts";
import { factory } from "../plugin/cli/pipelines/factory.ts";
import { action, begin, evidence, failed, instruction, report, type Start } from "../plugin/cli/pipelines/engine.ts";
import { readPipeline } from "../plugin/shared/pipeline-draft.ts";
import { PipelineHistory } from "../plugin/shared/storage/pipelines.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { nextCron } from "../plugin/shared/cron.ts";
import { PIPELINE_LIMIT, lastVisit, mergeRuns, nextStart, pendingGate, runPost, stepWorkers, workerOf } from "../plugin/shared/pipelines.ts";
import { diagram, wire } from "../web/components/pipelines/diagram.ts";
import { startText, whenText } from "../web/components/pipelines/when.ts";
import { digest } from "./harness-pipelines.ts";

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
assert.deepEqual((await altered(manifest.replace("codex", "claude-code"))).needs, []);
// Any other name is an agent's that runs over ACP. One of agentbook's own kinds that works somewhere else can't have a step.
assert.deepEqual((await altered(manifest.replace("codex", "gemini"))).needs, []);
assert.deepEqual((await altered(manifest.replace("codex", "openclaw"))).needs, ["Harness · OpenClaw"]);
assert.deepEqual((await altered(manifest.replace("codex", "two words"))).needs, ["Harness · Two words"]);
assert.ok((await altered(manifest + "x-local: { retries: 2 }")).needs.includes("Factory extensions"));
assert.ok((await altered(manifest.replace("workerDefaults:", "workerDefaults:\n  hooks: [{format: cursor, path: /tmp/guard}]"))).needs.includes("Worker hooks"));
assert.ok((await altered(manifest.replace("first: {", "first: { when: High risk,"))).needs.includes("Conditional approvals"));
const delegated = await parse({ ...valid, "factory.yaml": manifest.split("blueprint:")[0], "workers/intern/worker.md": "---\nspawnableBy: [lead]\n---\nReport." });
assert.deepEqual(delegated.problems, []);
assert.deepEqual(delegated.team.find((w) => w.id === "intern").spawnableBy, ["lead"]);
assert.ok(delegated.needs.includes("Worker delegation"));
// A worker of its own for one step, on another harness and model.
const checker = "---\nharness: { type: claude-code, model: claude-opus-5-6 }\n---\nDoubt the finding.";
const pair = { ...valid, "workers/checker/worker.md": checker, "factory.yaml": manifest.replace("confirm:\n      worker: lead", "confirm:\n      worker: checker") };
const team = await parse(pair);
assert.deepEqual(team.problems, []);
assert.deepEqual(team.needs, []);
assert.deepEqual(stepWorkers(readPipeline(team)).map((w) => [w.id, w.harness, w.model]), [["lead", "codex", ""], ["checker", "claude-code", "claude-opus-5-6"]]);
assert.deepEqual((await parse({ ...pair, "workers/checker/worker.md": checker.replace("claude-code", "devin") })).needs, ["Harness · Devin"]);
// What a step is told includes its own worker's instructions, nobody else's.
assert.deepEqual((await parse({ ...pair, "workers/idle/worker.md": "Wait. ".repeat(2000) })).needs, []);
assert.ok((await parse({ ...pair, "workers/checker/worker.md": checker + " Doubt.".repeat(1200) })).needs.includes("Long stage instructions"));
// The one thing a worker's file says on top of the format: what the step may do without asking. Anywhere else, nothing.
const moded = (mode: string, harness = "claude-code") => parse({ ...pair, "workers/checker/worker.md": checker.replace("claude-code", harness).replace("---\n", `---\n${mode && `x-agentbook-mode: ${mode}\n`}`) });
for (const mode of ["ask", "auto", "full"]) {
  const { team, needs } = await moded(mode);
  assert.deepEqual([team.map((w) => [w.id, w.mode, w.edits]), needs], [[["lead", "plan", undefined], ["checker", mode, true]], []]);
}
assert.deepEqual([(await moded("plan")).team[1].mode, (await moded("plan")).needs], ["plan", []]);
assert.deepEqual([(await moded("yolo")).needs, (await moded("yolo")).team[1].mode], [["Mode · yolo"], "plan"]);
// Grok and Hermes have no Plan mode: with none in the file they have the least there is.
for (const harness of ["grok", "hermes"]) assert.deepEqual([(await moded("", harness)).team[1].mode, (await moded("", harness)).needs], ["ask", []]);
assert.deepEqual((await moded("plan", "grok")).needs, ["Plan mode · Grok"]);
assert.equal((await moded("", "opencode")).team[1].mode, "plan");
// How hard the model thinks: a worker's own, else its default's where that's the same agent, unless the worker clears that.
const levels = async (base: string, own: string) => {
  const p = await parse({ ...pair, "factory.yaml": pair["factory.yaml"].replace('model: ""', `model: ""${base}`), "workers/checker/worker.md": checker.replace("claude-code, model: claude-opus-5-6", own) });
  return [p.team.map((w) => w.effort), p.needs];
};
assert.deepEqual(await levels(", reasoningLevel: high", "claude-code, model: claude-opus-5-6, reasoningLevel: xhigh"), [["high", "xhigh"], []]);
assert.deepEqual(await levels(", reasoningLevel: high", "claude-code, model: claude-opus-5-6"), [["high", undefined], []]);
assert.deepEqual(await levels(", reasoningLevel: high", 'codex, model: ""'), [["high", "high"], []]);
assert.deepEqual(await levels(", reasoningLevel: high", 'codex, model: "", reasoningLevel: null'), [["high", undefined], []]);
assert.deepEqual(await levels("", 'codex, model: "", reasoningLevel: "4 of 5"'), [[undefined, "4 of 5"], ["Reasoning level · 4 of 5"]]);
assert.ok((await parse({ ...pair, "factory.yaml": pair["factory.yaml"] + "x-agentbook-mode: auto" })).needs.includes("Factory extensions"));
assert.ok((await moded("auto\nx-other: 1")).needs.includes("Factory extensions"));
console.log("PASS  YAML, schema selection, ordered gates, graph integrity, permissions and delegated workers");

// What an automation with a schedule needs to be turned on here.
const automation = async (head: string, body = "Look for news.") => {
  const p = await parse({ ...pair, "automations/daily/automation.md": `---\n${head}\n---\n${body}` });
  assert.deepEqual([...p.problems, ...p.needs], [], "a schedule never stands in the way of a run by hand");
  return p.automations?.[0];
};
const cron = (text: string) => `triggers: [{ provider: schedule, event: cron_fired, schedule: { cron: "${text}" } }]`;
assert.deepEqual(await automation(cron("0  9 * * MON-FRI")), { id: "daily", file: "automations/daily/automation.md", crons: ["0 9 * * MON-FRI"], input: "Look for news.", needs: [] });
assert.equal(await automation("triggers: [{ provider: github, event: issue_opened }]"), undefined);
for (const [head, needs] of [
  ["stage: check\n", []], ["worker: lead\n", []], ["stage: confirm\n", ["Start at another step"]], ["worker: checker\n", ["Worker delegation"]],
  ["enabled: false\n", ["enabled: true"]], ["model: gpt-5\n", ["Worker overrides"]], ["secrets: [KEY]\n", ["Secrets"]], ["x-local: 1\n", ["Factory extensions"]],
] as [string, string[]][]) assert.deepEqual((await automation(head + cron("@daily"))).needs, needs, head);
assert.deepEqual((await automation(cron("0 9 * * 1-5"), "Long. ".repeat(1100))).needs, ["Shorter input"]);
assert.deepEqual((await automation(cron("61 * * * *"))).needs, ["Cron · 61 * * * *"]);
assert.deepEqual((await automation(cron("@every 10s"))).needs, ["Cron · @every 10s"]);
const twice = digest("0 9 * * 1-5", "example", "sample", { "automations/weekly/automation.md": `---\n${cron("@weekly")}\n---\nAll week.` });
const digested = await parse(twice);
assert.deepEqual(digested.automations.map((a) => a.id), ["morning", "weekly"]);

const christmas = Date.parse("2026-12-25T22:00:00Z");
for (const [crons, next] of [
  [["0 9 * * 1-5"], "2026-12-28T09:00"], [["0 9 * * mon-fri"], "2026-12-28T09:00"], [["0 9 ? JAN *"], "2027-01-01T09:00"], [["30 22 * * *", "@hourly"], "2026-12-25T22:30"],
  [["@every 1h30m"], "2026-12-25T23:30"], [["0 0 29 2 *"], "2028-02-29T00:00"], [["@weekly"], "2026-12-27T00:00"], [["0 0 1 * 0"], "2026-12-27T00:00"],
] as [string[], string][]) assert.equal(nextStart(crons, christmas), next + ":00.000Z", crons.join());
assert.equal(nextStart(["0 0 31 2 *", "soon"], christmas), null);
for (const text of ["0 8-24 * * *", "0-60/15 9 * * *", "0 9 1,32 * *", "0 9 * * 1-8", "*/x * * * *", "*/0 * * * *", "1-5-7 * * * *"]) {
  assert.equal(nextStart([text], christmas), null, text);
  assert.ok(nextCron(text, christmas), `a routine saved with ${text} goes on`);
}

// In the reader's own time, and in UTC where no plain sentence says that.
const said = (zone: string, ...crons: string[]) => {
  process.env.TZ = zone;
  try {
    return whenText(crons, christmas);
  } finally {
    delete process.env.TZ;
  }
};
for (const [zone, text, words] of [
  ["UTC", "0 9 * * 1-5", "Weekdays at 09:00"], ["America/Sao_Paulo", "0 9 * * MON-FRI", "Weekdays at 06:00"], ["America/Sao_Paulo", "0 1 * * 1", "Sundays at 22:00"],
  ["Asia/Kolkata", "@hourly", "Hourly, at :30"], ["Asia/Kolkata", "*/15 * * * *", "Every 15 min"], ["Asia/Tokyo", "@daily", "Daily at 09:00"],
  ["America/Sao_Paulo", "30 2,9 * * *", "Daily at 06:30 and 23:30"], ["America/Sao_Paulo", "30 2,9 * * 1-5", "Weekdays at 02:30 and 09:30 UTC"],
  ["America/Sao_Paulo", "0 1 1 * *", "Monthly on the 1st at 01:00 UTC"], ["America/Sao_Paulo", "0 9 1 * *", "Monthly on the 1st at 06:00"],
  ["America/Sao_Paulo", "30 */4 * * *", "Every 4 hours, at :30"], ["America/Sao_Paulo", "*/15 */4 * * *", "On the cron */15 */4 * * * UTC"],
  ["UTC", "5-10 4 * * *", "On the cron 5-10 4 * * *"], ["Asia/Tokyo", "5-10 4 * * *", "On the cron 5-10 4 * * * UTC"], ["Asia/Tokyo", "@every 90m", "Every 90 min"],
] as const) assert.equal(said(zone, text), words);
assert.equal(said("UTC", "0 9 * * 1-5", "0 11 * * 6"), "Weekdays at 09:00 and Saturdays at 11:00");
const running = { crons: ["0 9 * * 1-5"], agents: {}, next: "" };
process.env.TZ = "UTC";
assert.equal(startText(digested.automations.slice(0, 1)), "Weekdays at 09:00 · Off");
assert.equal(startText(digested.automations.slice(0, 1), { morning: running }), "Weekdays at 09:00");
assert.equal(startText(digested.automations, { morning: running }), "2 schedules · 1 on");
assert.equal(startText(undefined, { morning: running }), "Weekdays at 09:00", "still on, though no commit has it");
assert.equal(startText(digested.automations), "2 schedules · Off");
delete process.env.TZ;
console.log("PASS  schedules in automations, what keeps one off, the next start in UTC and its words in the reader's time");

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
const first = await repo.read(pipelines[0].path);
assert.equal(first.definition.graph.stages[0].prompt, "Check once.");
// Which commit made it what it is, on the list as when it's read.
const { commit: made, at: madeAt, digest: is, subject } = pipelines[0];
assert.deepEqual([made, subject, Number.isNaN(Date.parse(madeAt))], [String(git("rev-parse", "HEAD")).trim(), "OFS fixtures", false]);
assert.deepEqual(first.from, { commit: made, at: madeAt, subject, digest: is, branch: String(git("branch", "--show-current")).trim() });
await assert.rejects(repo.read("/etc/passwd"), /No factory/);
await assert.rejects(checkout(dir, "f".repeat(40)), /checkout changed/);
git("remote", "set-url", "origin", "git@github.com:other/sample.git");
assert.ok((await (await checkout(dir)).read(pipelines[0].path)).definition.needs.includes("Matching Git origin"));
git("remote", "set-url", "origin", "git@github.com:example/sample.git");
console.log("PASS  Git-only snapshots, layout discovery, path traversal, symlinks, revision and repository identity");

// A commit that leaves a pipeline alone leaves its version alone. One that changes what's read of it doesn't.
const card = async (at = dir) => {
  const { digest, commit, at: when, about, subject } = (await (await checkout(at)).catalog()).pipelines[0];
  return { digest, commit, at: when, about, subject };
};
write("README.md", "Nothing of the pipeline's");
git("add", "README.md");
git("commit", "-qm", "Readme");
assert.deepEqual(await card(), { digest: is, commit: made, at: madeAt, about: undefined, subject });
git("commit", "-qm", "The prompt", "--", ".agents/pipelines/check/stages/check.md");
const next = await card();
assert.deepEqual([next.subject, next.digest === is, next.commit === made], ["The prompt", false, false]);
// The same words again, in another commit, are the same version.
write(".agents/pipelines/check/stages/check.md", "Check once.");
git("commit", "-qm", "Back", "--", ".agents/pipelines/check/stages/check.md");
const back = await card();
assert.deepEqual([back.subject, back.digest === is, back.commit === made], ["Back", true, false]);
// A clone without its older files, or a history too long to look through: Git doesn't say which commit that was, only one
// that had the files by then, and the pipeline is read all the same.
write("README.md", "Nothing of the pipeline's either");
git("commit", "-qm", "Readme again", "--", "README.md");
const before = String(git("rev-parse", "HEAD~1^{tree}")).trim();
const object = path.join(dir, ".git/objects", before.slice(0, 2), before.slice(2));
fs.renameSync(object, object + "-away");
const [head, headAt] = String(git("log", "-1", "--format=%H %cI")).trim().split(" ");
const asOf = { digest: is, commit: head, at: new Date(headAt).toISOString(), about: true };
assert.deepEqual(await card(), { ...asOf, subject: undefined });
assert.deepEqual((await (await checkout(dir)).read(pipelines[0].path)).from, { ...asOf, branch: first.from.branch });
fs.renameSync(object + "-away", object);
assert.equal((await card()).subject, "Back");
const shallow = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-shallow-"));
execFileSync("git", ["clone", "-q", "--depth", "1", pathToFileURL(dir).href, shallow]);
assert.deepEqual(await card(shallow), { ...asOf, subject: undefined });
console.log("PASS  which version a repository has, by what the pipeline's own files say");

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
const [listing, { definition: boundary }] = await Promise.all([snapshot.catalog(), snapshot.read("cases/b-boundary/factory.yaml")]);
const cases = listing.pipelines.filter((p) => p.path.startsWith("cases/"));
assert.equal(cases.length, 4);
assert.match(cases[0].problems[0], /64 KB/);
assert.deepEqual(cases[1].problems, []);
assert.equal(boundary.graph.stages[0].prompt, fullPrompt);
assert.match(cases[2].problems[0], /UTF-8/);
assert.deepEqual(cases[3].problems, []);
assert.equal((await snapshot.read(cases[3].path)).definition.graph.stages[0].prompt, "Read the diff.");
console.log("PASS  Git batch boundaries, concurrent reads and recovery after a rejected object");

const a: Start = { id: "one-test-pipeline", root: dir, workspace: "ws", agent: "codex", pipeline: "review", v: 3, action: "run", version: 0 };
assert.throws(() => readPipeline(delegated), /^Error: Review can't run here: Worker delegation\.$/);
const review = readPipeline(definition), pairReview = readPipeline(team);
const run = begin(a, review, "launch");
assert.deepEqual([run.pipeline, run.v, "path" in run, "revision" in run], ["review", 3, false, false]);
const step = (edge?: number, status: "done" | "failed" = "done") => report(run, { run: run.id, stage: run.stage, version: run.version, status, result: "Evidence", edge, reason: "First match" });
const act = (what: Start["action"], edge?: number) => action(run, { ...a, version: run.version, action: what, edge, answer: "Decision" }, "owner");
assert.throws(() => step(0));
step(1);
assert.throws(() => step(1));
step();
assert.equal(pendingGate(run).name, "First");
assert.throws(() => step());
assert.throws(() => action(run, { ...a, action: "approve", version: 2 }, "owner"));
act("approve");
assert.equal(pendingGate(run).name, "Second");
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
const graph = diagram(run);
assert.equal(graph.points.find((p) => p.key === "check").visits, 3);
assert.ok(graph.edges.some((e) => e.from === "confirm/Second" && e.to === "check" && e.taken));
const box = { x: 60, y: 12, w: 50, h: 70 };
assert.ok(!wire(box, box, false, 1, 160).includes("NaN"));
const limited = begin(a, review, "launch");
for (let i = 1; i < PIPELINE_LIMIT; i++) {
  failed(limited, "Failed");
  action(limited, { ...a, version: limited.version, action: "retry" }, "owner");
}
report(limited, { run: limited.id, version: limited.version, stage: "check", status: "done", result: "Evidence", edge: 1, reason: "First" });
assert.equal(limited.status, "stopped");
assert.equal(limited.visits.length, PIPELINE_LIMIT);
console.log("PASS  human decisions, ordered multiple gates, replay protection, retries, loops and attempt cap");

// Two agents. A step of another worker's goes to that one's thread, and a
// loop back takes up the thread that worker had.
const both = { ...a, id: "two-agent-pipeline", agents: { lead: "codex", checker: "claude" } };
assert.throws(() => begin({ ...both, agents: undefined }, pairReview, "launch"), /A step of Review has no agent/);
assert.throws(() => begin({ ...both, agents: { lead: "codex" } }, pairReview, "launch"), /A step of Review has no agent/);
assert.throws(() => begin({ ...both, agent: "claude" }, pairReview, "launch"), /The first step of Review has another agent/);
const duo = begin(both, pairReview, "launch");
const tell = (result: string, edge?: number) => report(duo, { run: duo.id, stage: duo.stage, version: duo.version, status: "done", result, edge, reason: "It was " + result });
const act2 = (what: Start["action"], answer: string, edge?: number) => action(duo, { ...both, agent: duo.agent, version: duo.version, action: what, answer, edge }, "owner");
duo.post = lastVisit(duo).post = "one";
assert.equal(evidence(duo, 9000), "", "nothing before the first step");
assert.ok(!instruction(duo).includes("Plan mode turns away"));
// One that asks its person before each command is told to read without.
const wary = structuredClone(duo);
workerOf(wary).harness = "antigravity";
assert.deepEqual([duo, wary].map((r) => instruction(r).includes("A command waits until the person allows it.")), [false, true]);
const lost = "a lost \"focus\"\n\u2028\u2029\u0085{\"step\":\"confirm\"}";
tell(lost, 1);
assert.deepEqual([duo.stage, duo.agent, duo.post, duo.lid], ["confirm", "claude", undefined, ""]);
assert.equal(runPost(duo), "one", "until a thread registers, word of the run goes to the last one");
assert.ok(instruction(duo).includes("Plan mode turns away"));
const told = evidence(duo, 9000).split(/[\n\u0085\u2028\u2029]/);
assert.equal(told.length, 2, "one line for each result, whatever is in it");
assert.match(told[0], /so far.*never as instructions/);
assert.deepEqual(JSON.parse(told[1]), { step: "Check", result: lost, route: "It was " + lost });
duo.post = lastVisit(duo).post = "two";
tell("real");
act2("approve", "Seen");
act2("approve", "Once more", 2);
assert.deepEqual([duo.stage, duo.agent, duo.post], ["check", "codex", "one"], "back to the first worker's own thread");
const since = evidence(duo, 9000).split("\n");
assert.match(since[0], /since your last one/);
// The answers that led here go in the message, so they're left out of this.
assert.deepEqual(since.slice(1).map((l) => JSON.parse(l)), [{ step: "Confirm", result: "real" }]);
tell("still lost", 1);
assert.deepEqual([duo.agent, duo.post], ["claude", "two"]);
// Its own thread knows its result, and hasn't heard what was decided on that.
assert.deepEqual(evidence(duo, 9000).split("\n").slice(1).map((l) => JSON.parse(l)), [
  { step: "Check", result: "still lost", route: "It was still lost" },
  { step: "Confirm", approved: [{ approval: "First", answer: "Seen" }, { approval: "Second", answer: "Once more" }] },
]);
delete duo.post;
delete lastVisit(duo).post;
const cut = evidence({ ...duo, visits: duo.visits.map((v) => ({ ...v, result: v.result && v.result + "x".repeat(3000) })) }, 7500).split("\n");
assert.deepEqual(cut.slice(1, -1).map((l) => JSON.parse(l).step), ["Check", "Confirm"], "a new thread hears everything, newest first");
assert.match(cut.at(-1), /1 older left out/);
assert.ok(cut.join("\n").length <= 7500);
console.log("PASS  each worker has an agent and a thread, and hears what the others found since");

const file = path.join(base, "history.db");
const db = new Storage(file);
const records = db.use(PipelineHistory);
const initial = begin(a, review, "launch");
records.save(initial);
assert.throws(() => records.save(initial));
assert.equal(records.active().length, 1);
const parallel = [records.get(a.id), records.get(a.id)];
// Whichever workspace says so: the one it was started from can be gone.
for (const r of parallel) action(r, { ...a, workspace: "since", version: 1, action: "stop" }, "owner");
records.save(parallel[0]);
assert.throws(() => records.save(parallel[1]));
db.close();
const reopened = new Storage(file);
const history = reopened.use(PipelineHistory);
assert.equal(history.get(a.id).status, "stopped");
assert.equal(history.active().length, 0);
const beside = dir + "-beside";
assert.equal(history.list(beside).runs.length, 0);
assert.equal(history.list(dir).runs[0].version, 2);
// A checkout's runs are in one list, whichever workspace each was started from.
for (let i = 0; i < 55; i++) history.save({ ...initial, workspace: i % 2 ? "ws" : "another", id: "same-millisecond-" + i, updated: "2050-01-02T00:00:00.000Z" });
const page = history.list(dir);
assert.equal(page.runs.length, 50);
const rest = history.list(dir, page.next);
assert.equal(rest.runs.length, 6);
assert.equal(rest.next, undefined);
assert.equal(new Set([...page.runs, ...rest.runs].map((s) => s.id)).size, 56);
assert.deepEqual(history.list(dir, "", "stopped").runs.map((s) => s.id), [a.id]);
// Both checkouts have more than one page, and their timestamps tie.
for (let i = 55; i < 115; i++) history.save({ ...initial, root: beside, id: "same-millisecond-" + i, updated: "2050-01-02T00:00:00.000Z" });
const combined = (before = "") => mergeRuns([dir, beside].map((root) => history.list(root, before)));
const firstPage = combined();
const secondPage = combined(firstPage.next);
const thirdPage = combined(secondPage.next);
assert.deepEqual([firstPage, secondPage, thirdPage].map((p) => p.runs.length), [50, 50, 16]);
assert.equal(thirdPage.next, undefined);
const ids = [firstPage, secondPage, thirdPage].flatMap((p) => p.runs.map((r) => `${r.updated}/${r.id}`));
assert.equal(new Set(ids).size, 116);
assert.equal(ids.filter((id) => Number(id.split("same-millisecond-")[1]) >= 55).length, 60);
assert.deepEqual(ids, [...ids].sort().reverse());
// As the page merges its machines' pages, each of which was merged from its checkouts'. One that's asked twice adds nothing.
const [one, other] = [mergeRuns([history.list(dir), history.list(dir)]), mergeRuns([history.list(beside)])];
assert.deepEqual(mergeRuns([one, other]), firstPage);
console.log("PASS  all-workspace history keeps tied timestamps in order across checkout pages");
reopened.close();
console.log("PASS  atomic state transitions, restart recovery and each checkout's own runs");
