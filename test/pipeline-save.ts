#!/usr/bin/env node
// An edited workflow, saved: which files change and how little of them, the one
// commit that makes, and what keeps it from being made. The repositories are
// temporary, and nothing is pushed or started.
import "./harness-tmp.ts";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPipelines } from "../plugin/cli/pipelines/runner.ts";
import { draftOf, fault, readDraft, type Draft, type DraftStep } from "../plugin/shared/pipeline-draft.ts";
import { nextStart } from "../plugin/shared/pipelines.ts";
import type { Pipeline } from "../plugin/shared/pipelines.ts";
import { Storage } from "../plugin/shared/storage.ts";
import { emptyState } from "../plugin/shared/store.ts";
import { commitFactory, digest, opinion, reviewCheckout, runsOn } from "./harness-pipelines.ts";

const REVIEW = ".agents/pipelines/review-change/factory.yaml";
const base = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pipeline-save-"));
let count = 0;

function machine(make: (root: string) => (...args: string[]) => Buffer, sub = "") {
  const home = path.join(base, String(++count));
  const repo = path.join(home, "sample");
  fs.mkdirSync(path.join(repo, sub), { recursive: true });
  const root = path.join(repo, sub);
  const git = make(root);
  const state = emptyState();
  Object.assign(state.agents, { codex: { id: "codex", name: "Codex", kind: "codex" }, claude: { id: "claude", name: "Claude", kind: "claude-code" } });
  const api = createPipelines({
    ...runsOn(state), state, storage: new Storage(path.join(home, "machine.db")), going: () => false, notice: () => {}, withdraw: () => {}, stop: async () => ({}), deliver: async () => ({}),
    start: async () => assert.fail("Nothing starts."), permit: async () => null, changed: () => {},
  });
  const said = (...args: string[]) => String(git(...args)).trim();
  const file = (at: string) => path.join(root, at);
  const write = (at: string, text: string) => {
    fs.mkdirSync(path.dirname(file(at)), { recursive: true });
    fs.writeFileSync(file(at), text);
  };
  const open = (at: string) => api.read({ root, workspace: "app", view: "definition", path: at } as Parameters<typeof api.read>[0]) as Promise<{ definition: Pipeline; schedules: Record<string, any>; branch: string; agents: Record<string, string>; picks: Record<string, string>; missing: string }>;
  const save = (draft: Draft, at: string, from = "", more = {}) =>
    api.command({ action: "save", id: "save", version: 0, root, workspace: "app", path: at, revision: "", agent: "", draft: JSON.parse(JSON.stringify(draft)), digest: from, ...more }, "owner") as Promise<any>;
  // Open one, change it and save it.
  async function edit(at: string, change: (d: Draft, was: Pipeline) => void, more = {}) {
    const { definition } = await open(at);
    assert.deepEqual(definition.problems, []);
    const draft = draftOf(definition);
    change(draft, definition);
    return save(draft, at, definition.digest, more);
  }
  return { root, git, said, file, write, open, save, edit, state };
}
const lines = (text: string) => text.split("\n").filter((l) => /^[+-](?![+-])/.test(l));

{
  const { edit, said, open } = machine(reviewCheckout);
  const before = said("rev-parse", "HEAD");
  const same = await edit(REVIEW, () => {});
  assert.equal(same.revision, before);
  assert.equal(said("rev-parse", "HEAD"), before);
  const saved = await edit(REVIEW, (d) => { d.steps[1].name = "Check findings"; });
  assert.equal(saved.revision, said("rev-parse", "HEAD"));
  assert.equal(saved.branch, said("branch", "--show-current"));
  assert.equal(said("rev-parse", "HEAD^"), before);
  assert.equal(said("log", "-1", "--format=%s"), "Edit pipeline: Review a change");
  assert.deepEqual(lines(said("show", "--format=")), ["-      displayName: Verify findings", "+      displayName: Check findings"]);
  assert.equal(said("status", "--porcelain"), "");
  const { definition, branch } = await open(REVIEW);
  assert.equal(definition.digest, saved.digest);
  assert.equal(branch, saved.branch);
  assert.equal(definition.graph.stages[1].name, "Check findings");
  // One word of the instructions: their block, and nothing else.
  await edit(REVIEW, (d) => { d.steps[1].prompt = d.steps[1].prompt.replace("false positives", "false alarms"); });
  assert.deepEqual(lines(said("show", "--format=")).map((l) => l[0]).join(""), "-+");
  console.log("PASS  one commit on the branch, with only the changed lines, and none for no change");
}

{
  // What a file says beside the workflow: comments, quotes, blank lines, one-line lists, Windows line ends.
  const own = {
    "factory.yaml": `# Ours. Ask Ana before changing.
schemaVersion: "0.2.0"
name: 'Nightly'   # shown on the page
repositories: [{ owner: example, name: sample }]
workerDefaults: {harness: {type: codex,   model: ""}}

blueprint:
  worker: lead
  start: { to: look }
  stages:
    # First things first.
    look:
      displayName: "Look"
      worker: lead
      prompt: |-
        Read:
          - the log
          - the diff
      to:
      - stage: fix   # rare
        when: Something broke
      - { stage: end, when: 'All fine' }

    fix:
      displayName: Fix
      worker: lead
      prompt: { file: prompts/fix.md }
      gates:
        first: { prompt: Fix now?, outputs: Yes or no }
        # The boss.
        second:
          prompt: Really?
          outputs: Yes or no
      to: end
`.replaceAll("\n", "\r\n"),
    "prompts/fix.md": "Fix the bug.\n\nNothing else.\n",
    "workers/lead/worker.md": "---\nworkerRole: foreman # that's me\n---\n\nBe brief.\n",
  };
  const { edit, said, open, file } = machine((root) => commitFactory(root, "nightly", own));
  const at = ".agents/pipelines/nightly/factory.yaml";
  await edit(at, (d) => { d.steps[0].to[1].when = "All is fine"; });
  assert.deepEqual(lines(said("show", "--format=")), ["-      - { stage: end, when: 'All fine' }", "+      - { stage: end, when: All is fine }"].map((l) => l + "\r").map((l, i, all) => i === all.length - 1 ? l : l));
  await edit(at, (d) => { d.steps[1].prompt = "Fix the bug, and say how."; });
  assert.deepEqual(said("show", "--format=", "--name-only").split("\n"), [".agents/pipelines/nightly/prompts/fix.md"]);
  assert.equal(fs.readFileSync(file(".agents/pipelines/nightly/prompts/fix.md"), "utf8"), "Fix the bug, and say how.\n");
  // An approval moves behind a step put before it. The comments and the other approval stay.
  await edit(at, (d) => {
    const [look, fix] = d.steps;
    d.steps = [look, fix, { ...fix, id: "step-1", name: "Tell", prompt: "Say so.", gates: fix.gates.splice(1), to: fix.to }];
    fix.to = [{ stage: "step-1", when: "" }];
  });
  const text = fs.readFileSync(file(".agents/pipelines/nightly/factory.yaml"), "utf8");
  assert.ok(!/[^\r]\n/.test(text));
  for (const kept of ["# Ours. Ask Ana before changing.", "name: 'Nightly'   # shown on the page", "workerDefaults: {harness: {type: codex,   model: \"\"}}", "# First things first.", "          - the log", "      - stage: fix   # rare", "# The boss."]) assert.ok(text.includes(kept), `${kept}\n${text}`);
  const { definition } = await open(at);
  assert.deepEqual(definition.graph.stages.map((s) => [s.id, s.gates.map((g) => g.name)]), [["look", []], ["fix", ["first"]], ["step-1", ["second"]]]);
  console.log("PASS  comments, quotes, layout and line ends stay as they were written");
}

{
  // Who does a step. The worker behind it follows, with what the first one was told.
  const { edit, open, said } = machine(reviewCheckout);
  const team = async () => (await open(REVIEW)).definition.team.map((w) => `${w.id} ${w.harness} ${w.model}${w.lead ? " foreman" : ""}`);
  const told = (await open(REVIEW)).definition.team[0].instructions;
  await edit(REVIEW, (d) => Object.assign(d.steps[1], { harness: "claude-code", model: "claude-opus-5-6[1m]" }));
  assert.deepEqual(await team(), ["reviewer codex  foreman", "worker-1 claude-code claude-opus-5-6[1m]"]);
  let { definition } = await open(REVIEW);
  assert.equal(definition.team[1].instructions, told);
  assert.deepEqual(definition.graph.stages.map((s) => s.worker), ["reviewer", "worker-1", "reviewer"]);
  // A second step with that agent has the same worker, so the same thread.
  await edit(REVIEW, (d) => Object.assign(d.steps[2], { harness: "claude-code", model: "claude-opus-5-6[1m]" }));
  assert.equal((await team()).length, 2);
  // Both of them to another model: the worker changes. Back to the foreman's: the worker goes.
  await edit(REVIEW, (d) => { for (const s of d.steps.slice(1)) s.model = ""; });
  assert.deepEqual(await team(), ["reviewer codex  foreman", "worker-1 claude-code "]);
  await edit(REVIEW, (d) => { for (const s of d.steps.slice(1)) Object.assign(s, { harness: "codex", model: "" }); });
  assert.deepEqual(await team(), ["reviewer codex  foreman"]);
  assert.match(said("show", "--format=", "--name-status"), /D\t.*worker-1\/worker\.md/);
  // The foreman itself.
  await edit(REVIEW, (d) => { for (const s of d.steps) s.harness = "claude-code"; });
  assert.deepEqual(await team(), ["reviewer claude-code  foreman"]);
  ({ definition } = await open(REVIEW));
  assert.equal(definition.team[0].instructions, told);
  console.log("PASS  a step's agent and model: the worker is shared, changed, added or removed to fit");
}

{
  // A step that may do more is another agent than one that only reads, on the same harness and model.
  const { edit, said, open } = machine(reviewCheckout);
  const team = async () => (await open(REVIEW)).definition.team.map((w) => `${w.id} ${w.mode}`);
  const worker = (id: string) => said("show", `HEAD:.agents/pipelines/review-change/workers/${id}/worker.md`);
  await edit(REVIEW, (d) => { d.steps[2].mode = "auto"; });
  assert.deepEqual(await team(), ["reviewer plan", "worker-1 auto"]);
  assert.match(worker("worker-1"), /\nx-agentbook-mode: auto\n/);
  assert.deepEqual(draftOf((await open(REVIEW)).definition).steps.map((s) => s.mode), ["plan", "plan", "auto"]);
  await edit(REVIEW, (d) => { d.steps[1].mode = "full"; });
  assert.deepEqual(await team(), ["reviewer plan", "worker-1 auto", "worker-2 full"]);
  assert.match(worker("worker-2"), /\nx-agentbook-mode: full\n/);
  // Every step of a worker: the worker itself, there and back.
  await edit(REVIEW, (d) => { d.steps[1].mode = d.steps[2].mode = "plan"; });
  assert.deepEqual(await team(), ["reviewer plan"]);
  const plain = worker("reviewer");
  await edit(REVIEW, (d) => { for (const s of d.steps) s.mode = "ask"; });
  assert.deepEqual(await team(), ["reviewer ask"]);
  await edit(REVIEW, (d) => { for (const s of d.steps) s.mode = "plan"; });
  assert.doesNotMatch(worker("reviewer"), /x-agentbook/);
  assert.match(plain, /workerRole: foreman/);
  // From a page that only knows Auto and Plan.
  await edit(REVIEW, (d) => { d.steps = d.steps.map(({ mode, effort, ...s }, i) => ({ ...s, ...(i === 2 ? { edits: true } : {}) }) as unknown as DraftStep); });
  assert.deepEqual(draftOf((await open(REVIEW)).definition).steps.map((s) => s.mode), ["plan", "plan", "auto"]);
  console.log("PASS  a step in another mode gets a worker in that, and loses that as it stops");
}

{
  // How hard a step's model thinks: the file's own word for that, and another agent than one that thinks less.
  const { edit, said, open } = machine(reviewCheckout);
  const efforts = async () => {
    const { definition } = await open(REVIEW);
    return `${definition.graph.stages.map((s) => s.worker)} ${draftOf(definition).steps.map((s) => s.effort || "-")}`;
  };
  const worker = (id: string) => said("show", `HEAD:.agents/pipelines/review-change/workers/${id}/worker.md`);
  await edit(REVIEW, (d) => { d.steps[1].effort = "xhigh"; });
  assert.equal(await efforts(), "reviewer,worker-1,reviewer -,xhigh,-");
  assert.match(worker("worker-1"), /reasoningLevel: xhigh/);
  await edit(REVIEW, (d) => { for (const s of d.steps) s.effort = "low"; });
  assert.equal(await efforts(), "reviewer,reviewer,reviewer low,low,low");
  assert.match(worker("reviewer"), /reasoningLevel: low/);
  await edit(REVIEW, (d) => { for (const s of d.steps) s.effort = ""; });
  assert.equal(await efforts(), "reviewer,reviewer,reviewer -,-,-");
  assert.doesNotMatch(worker("reviewer"), /reasoningLevel/);
  await assert.rejects(edit(REVIEW, (d) => { d.steps[0].effort = "4 of 5"; }), /inspect\.effort isn't an effort level/);
  console.log("PASS  a step's effort goes into its worker's file, and out again");
}

{
  // Which of two Claudes has a step: this machine knows, and the repository doesn't.
  const { edit, git, said, open, file, write, state } = machine(reviewCheckout);
  Object.assign(state.agents, { work: { id: "work", name: "Claude Work", kind: "claude-code" } });
  const agents = async () => {
    const { agents, missing } = await open(REVIEW);
    return Object.values(agents).join() + (missing && ` · ${missing}`);
  };
  await edit(REVIEW, (d) => { for (const s of d.steps.slice(1)) s.harness = "claude-code"; });
  assert.equal(await agents(), "codex,claude,claude", "the first there is, where nobody picked one");
  const before = said("rev-parse", "HEAD");
  const saved = await edit(REVIEW, (d) => { d.steps[1].agent = "work"; });
  assert.deepEqual([saved.revision, said("rev-parse", "HEAD"), said("status", "--porcelain")], [before, before, ""], "nothing to commit");
  assert.equal(await agents(), "codex,work,claude");
  assert.deepEqual((await open(REVIEW)).picks, { verify: "work" });
  // Another edit, from a page that doesn't say who.
  await edit(REVIEW, (d) => { d.steps[1].name = "Doubt"; });
  assert.equal(await agents(), "codex,work,claude");
  assert.equal(said("grep", "-ri", "work", "--", ".agents", ":!*.md").includes("Claude Work"), false);
  // One that's put away is said, not passed over: another Claude can be another account.
  state.agents.work.hidden = true;
  assert.equal(await agents(), "codex,claude · Claude Work isn't active on this machine.");
  // Nor one the machine has forgotten since, whoever saves next, until its person picks another.
  const { work } = state.agents;
  delete state.agents.work;
  assert.equal(await agents(), "codex,claude · Claude Work isn't active on this machine.");
  await edit(REVIEW, (d) => { d.steps[1].name = "Doubt again"; delete d.steps[1].agent; });
  assert.deepEqual([await agents(), (await open(REVIEW)).picks], ["codex,claude · Claude Work isn't active on this machine.", { verify: "work" }]);
  await edit(REVIEW, (d) => { d.steps[1].agent = "claude"; });
  assert.equal(await agents(), "codex,claude,claude");
  Object.assign(state.agents, { work: { ...work, hidden: false } });
  await edit(REVIEW, (d) => { d.steps[1].agent = "work"; });
  assert.equal(await agents(), "codex,work,claude");
  // The step goes to another kind of agent, and back: whoever is first.
  await edit(REVIEW, (d) => { d.steps[1].harness = "codex"; });
  await edit(REVIEW, (d) => { d.steps[1].harness = "claude-code"; });
  assert.equal(await agents(), "codex,claude,claude");
  await edit(REVIEW, (d) => { d.steps[1].agent = "codex"; });
  assert.deepEqual((await open(REVIEW)).picks, {}, "not one of another kind");
  // Someone else's commit gives the step to another kind: the pick has nothing to say of that one.
  await edit(REVIEW, (d) => { d.steps[1].agent = "work"; });
  const inFile = said("grep", "-l", "claude-code", "--", ".agents").split("\n").filter((f) => f.endsWith("worker.md") || f.endsWith("factory.yaml"));
  for (const f of inFile) write(f, fs.readFileSync(file(f), "utf8").replaceAll("claude-code", "codex"));
  git("commit", "-qam", "All Codex");
  assert.deepEqual([await agents(), (await open(REVIEW)).picks], ["codex,codex,codex", {}]);
  console.log("PASS  which of your agents has a step stays on the machine");
}

{
  // Someone else's work in the checkout, staged, changed and new.
  const { edit, git, said, write, file, open, save } = machine(reviewCheckout);
  write("notes.md", "one\n");
  write("staged.md", "one\n");
  git("add", ".");
  git("commit", "-qm", "Notes");
  write("staged.md", "two\n");
  git("add", "staged.md");
  write("notes.md", "two\n");
  write("new.md", "new\n");
  const status = said("status", "--porcelain");
  await edit(REVIEW, (d) => { d.name = "Review"; });
  assert.equal(said("status", "--porcelain"), status);
  assert.deepEqual(said("show", "--format=", "--name-only").split("\n"), [REVIEW]);
  assert.equal(said("show", ":staged.md"), "two");
  // An unrelated commit doesn't get in the way of an edit. One of the workflow does.
  const { definition } = await open(REVIEW);
  const draft = draftOf(definition);
  draft.steps[0].name = "Look";
  git("commit", "-qm", "Staged");
  assert.ok((await save(draft, REVIEW, definition.digest)).revision);
  assert.deepEqual(await save(draft, REVIEW, definition.digest).then((r) => r.revision), said("rev-parse", "HEAD"));
  fs.appendFileSync(file(REVIEW), "# theirs\n");
  git("commit", "-qam", "Theirs");
  const theirs = said("rev-parse", "HEAD");
  write("notes.md", "three\n");
  git("commit", "-qam", "After");
  draft.steps[0].name = "Look closely";
  assert.deepEqual(await save(draft, REVIEW, definition.digest), { stale: theirs });
  assert.equal(said("log", "-1", "--format=%s"), "After");
  const now = (await open(REVIEW)).definition;
  await save(draft, REVIEW, now.digest);
  assert.match(fs.readFileSync(file(REVIEW), "utf8"), /# theirs/);
  // Nor does it go over what isn't committed.
  fs.appendFileSync(file(REVIEW), "# not yet\n");
  await assert.rejects(edit(REVIEW, (d) => { d.name = "Again"; }), /^Error: Uncommitted changes in \.agents\/pipelines\/review-change\/factory\.yaml\.$/);
  assert.match(fs.readFileSync(file(REVIEW), "utf8"), /# not yet/);
  git("add", REVIEW);
  await assert.rejects(edit(REVIEW, (d) => { d.name = "Again"; }), /Uncommitted changes/);
  git("reset", "-q", "--hard");
  write(".agents/pipelines/review-change/workers/worker-1/worker.md", "mine");
  await assert.rejects(edit(REVIEW, (d) => { d.steps[0].harness = "claude-code"; }), /Uncommitted changes in .*worker-1\/worker\.md/);
  assert.equal(fs.readFileSync(file(".agents/pipelines/review-change/workers/worker-1/worker.md"), "utf8"), "mine");
  write(".git/info/exclude", "worker-1\n");
  await assert.rejects(edit(REVIEW, (d) => { d.steps[0].harness = "claude-code"; }), /Uncommitted changes in .*worker-1\/worker\.md/);
  assert.equal(said("status", "--porcelain"), "?? new.md");
  assert.ok(!fs.existsSync(file(".git/index.lock")));
  console.log("PASS  other work in the checkout stays put, and a workflow that changed meanwhile isn't overwritten");
}

{
  // In the middle of a merge, with a conflict elsewhere.
  const { edit, git, said, write, file, open } = machine(reviewCheckout);
  const branch = said("branch", "--show-current");
  write("a.txt", "one\n");
  git("add", ".");
  git("commit", "-qm", "One");
  git("checkout", "-qb", "side");
  write("a.txt", "side\n");
  git("commit", "-qam", "Side");
  git("checkout", "-q", branch);
  write("a.txt", "main\n");
  git("commit", "-qam", "Main");
  assert.throws(() => git("merge", "side"));
  assert.match(said("status", "--porcelain"), /^UU a\.txt$/m);
  await edit(REVIEW, (d) => { d.name = "While merging"; });
  assert.match(said("status", "--porcelain"), /^UU a\.txt$/);
  write("a.txt", "both\n");
  git("add", "a.txt");
  git("commit", "-qm", "Merged");
  assert.equal(said("log", "-1", "--format=%p").split(" ").length, 2);
  assert.equal((await open(REVIEW)).definition.name, "While merging");
  // No branch to commit to.
  git("checkout", "-q", "--detach");
  assert.equal((await open(REVIEW)).branch, "");
  await assert.rejects(edit(REVIEW, (d) => { d.name = "Nowhere"; }), /No branch is checked out/);
  git("checkout", "-q", branch);
  // Another command has the index: that's waited for, a while.
  fs.writeFileSync(file(".git/index.lock"), "");
  setTimeout(() => fs.rmSync(file(".git/index.lock")), 400);
  await edit(REVIEW, (d) => { d.name = "After the lock"; });
  assert.equal(said("log", "-1", "--format=%s"), "Edit pipeline: After the lock");
  // Two at once: one is first, and the other hears of it.
  const [one, two] = await Promise.all([edit(REVIEW, (d) => { d.name = "Left"; }), edit(REVIEW, (d) => { d.name = "Right"; })]);
  assert.equal([one, two].filter((r) => r.stale).length, 1);
  assert.equal([one, two].find((r) => r.stale).stale, [one, two].find((r) => r.revision).revision);
  assert.equal(said("status", "--porcelain"), "");
  console.log("PASS  a merge under way, no branch, a locked index and two saves at once");
}

{
  // A checkout that's a folder of its repository, in a linked worktree, with hooks, signing and no name for its commits.
  const { edit, said, git, root } = machine((root) => {
    const repo = path.dirname(root);
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=test@example.test", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args], { cwd: root });
    fs.cpSync(path.resolve(import.meta.dirname, "../.agents/pipelines/review-change"), path.join(root, ".agents/pipelines/review-change"), { recursive: true });
    git("init", "-q", repo);
    git("remote", "add", "origin", "https://github.com/herval/agentbook.git");
    git("add", ".");
    git("commit", "-qm", "Review fixture");
    for (const hook of ["pre-commit", "commit-msg", "post-commit", "post-checkout", "reference-transaction", "post-index-change"]) {
      fs.writeFileSync(path.join(repo, ".git/hooks", hook), `#!/bin/sh\necho ${hook} >> "${repo}/ran"\nexit 1\n`, { mode: 0o755 });
    }
    git("config", "commit.gpgsign", "true");
    git("config", "gpg.program", "false");
    git("config", "user.useConfigOnly", "true");
    fs.appendFileSync(path.join(repo, ".git/info/exclude"), "ran\n");
    return git;
  }, "app");
  const env = { ...process.env };
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" });
  await edit(REVIEW, (d) => { d.steps[1].name = "Check"; d.steps[1].harness = "claude-code"; });
  process.env = env;
  assert.ok(!fs.existsSync(path.join(root, "../ran")));
  assert.equal(said("log", "-1", "--format=%an <%ae>"), `owner <owner@${os.hostname()}>`);
  assert.deepEqual(said("show", "--format=", "--name-only").split("\n"), [`app/${REVIEW}`, "app/.agents/pipelines/review-change/workers/worker-1/worker.md"]);
  assert.equal(said("status", "--porcelain"), "");
  assert.match(said("reflog", "-1"), /commit: Edit pipeline: Review a change/);
  assert.equal(said("log", "-1", "--format=%G?"), "N");
  console.log("PASS  a folder of a repository: no hooks, no signing prompt, and the owner's name where Git has none");
}

{
  // What can't be saved never gets to the branch.
  const { edit, said, open, save } = machine((root) => commitFactory(root, "opinion", opinion()));
  const at = ".agents/pipelines/opinion/factory.yaml";
  const head = said("rev-parse", "HEAD");
  await assert.rejects(edit(at, (d) => { d.steps[0].prompt = "x".repeat(7400); }), /Long stage instructions/);
  await assert.rejects(edit(at, (d) => { d.steps[0].prompt = ""; }), /prompt/);
  await assert.rejects(edit(at, (d) => { d.steps[1].to = [{ stage: "draft", when: "" }]; }), /No path to end/);
  await assert.rejects(edit(at, (d) => { d.steps[1].to[0].stage = "nowhere"; }), /goes to nowhere/);
  await assert.rejects(edit(at, (d) => { d.steps[0].harness = "openclaw"; }), /draft\.harness isn't an agent that can do a step/);
  await assert.rejects(edit(at, (d) => { d.steps[0].id = "../up"; }), /can't be a step's id/);
  await assert.rejects(save(draftOf((await open(at)).definition), ".agents/pipelines/none/factory.yaml"), /No factory at the selected path/);
  assert.equal(said("rev-parse", "HEAD"), head);
  assert.equal(said("status", "--porcelain"), "");
  // What the page says of the same drafts, before anything is sent.
  const draft = draftOf((await open(at)).definition);
  assert.equal(fault(draft), null);
  const says = (change: (d: Draft) => void, soon = false) => {
    const d = structuredClone(draft);
    change(d);
    return fault(d, { soon })?.text;
  };
  assert.equal(says((d) => { d.steps[0].to[0].stage = "end"; }, true), "Nothing leads to Doubt.");
  assert.equal(says((d) => { d.steps[1].to.pop(); }, true), "No step leads to End.");
  assert.equal(says((d) => { d.steps[1].prompt = " "; }), "Doubt has no instructions.");
  assert.equal(says((d) => { d.steps[1].prompt = " "; }, true), undefined);
  assert.equal(says((d) => { d.steps[1].to[1].when = ""; }), "Doubt has a route with no condition.");
  assert.equal(says((d) => { d.name = " "; }), "The pipeline has no name.");
  assert.match(says((d) => { d.steps[0].prompt = "x".repeat(7600); }), /^Write is \d+ characters too long\.$/);
  const gates = [{ id: "a", name: "OK", prompt: "", outputs: "" }, { id: "b", name: "OK", prompt: "", outputs: "" }];
  assert.equal(says((d) => { d.steps[0].gates = gates; }), "Write has two approvals called OK.");
  assert.equal(says((d) => { d.steps[0].gates = [{ ...gates[0], name: "2" }]; }), "The approval 2 needs a letter in the name.");
  console.log("PASS  an edit that couldn't run is refused, and the page says why first");
}

{
  // A new one, for the checkout's own repository.
  const { save, open, said, write, file } = machine(reviewCheckout);
  const step = { worker: "", harness: "claude-code", model: "", effort: "", mode: "plan" as const, inputs: "", outputs: "", gates: [] };
  const draft: Draft = {
    name: "Übersicht der Woche!", start: "step-1", instructions: "Read only.",
    steps: [
      { ...step, id: "step-1", name: "Gather", prompt: "Read this week's commits.", to: [{ stage: "step-2", when: "" }] },
      { ...step, id: "step-2", name: "Write", harness: "codex", prompt: "Write a digest.", gates: [{ id: "a", name: "Your OK", prompt: "", outputs: "" }], to: [{ stage: "end", when: "" }] },
    ],
    schedules: [{ id: "schedule-1", crons: ["0 9 * * 1"], input: "The last 7 days", on: true }],
  };
  await assert.rejects(save(draft, "", "", { agents: { a: "nobody" } }).then(() => { throw Error("saved"); }), /saved/);
  const first = await open(".agents/pipelines/ubersicht-der-woche/factory.yaml");
  assert.equal(said("log", "-1", "--format=%s"), "Add pipeline: Übersicht der Woche!");
  assert.deepEqual(first.definition.problems.concat(first.definition.needs), []);
  assert.deepEqual(first.definition.repositories, ["herval/agentbook"]);
  assert.deepEqual(first.definition.team.map((w) => [w.id, w.harness, w.lead, w.instructions]), [["worker-1", "claude-code", true, "Read only."], ["worker-2", "codex", false, "Read only."]]);
  assert.deepEqual(first.definition.graph.stages[1].gates, [{ name: "Your OK", prompt: "Ready to go on?", outputs: "Approve, or say what to change.", when: undefined }]);
  // The schedule that came with it is on, for an agent of each kind it needs.
  assert.deepEqual(first.schedules["schedule-1"].agents, { "step-1": "claude", "step-2": "codex" });
  assert.equal(first.schedules["schedule-1"].next, nextStart(["0 9 * * 1"]));
  // The same name again gets a folder of its own, past one that's only on disk.
  write(".agents/pipelines/ubersicht-der-woche-2/notes.md", "mine");
  const again = await save({ ...draft, schedules: [] }, "");
  assert.equal(again.path, ".agents/pipelines/ubersicht-der-woche-3/factory.yaml");
  assert.equal((await save({ ...draft, name: "💡", schedules: [] }, "")).path, ".agents/pipelines/pipeline/factory.yaml");
  assert.ok(fs.existsSync(file(again.path)));
  assert.equal(said("status", "--porcelain"), "?? .agents/pipelines/ubersicht-der-woche-2/");
  console.log("PASS  a new workflow has a folder, a foreman and the checkout's repository, and starts on its schedule");
}

{
  // A schedule that's there: another time, other words, gone. It stays on or off through the first two.
  const { edit, open, file, state, said, git } = machine((root) => commitFactory(root, "digest", digest()));
  const at = ".agents/pipelines/digest/factory.yaml";
  const automation = ".agents/pipelines/digest/automations/morning/automation.md";
  await edit(at, (d) => { d.schedules[0].crons = ["30 6 * * *"]; });
  assert.deepEqual(lines(said("show", "--format=")), ['-triggers: [{ provider: schedule, event: cron_fired, schedule: { cron: "0 9 * * 1-5" } }]', '+triggers: [ { provider: schedule, event: cron_fired, schedule: { cron: 30 6 * * * } } ]']);
  let now = await open(at);
  assert.deepEqual(now.schedules, {});
  assert.equal(now.definition.automations[0].name, "Every morning");
  assert.equal(now.definition.automations[0].input, "What changed since yesterday? Go slow.");
  // The first step is another one now: an automation that named the old one names that.
  fs.writeFileSync(file(automation), fs.readFileSync(file(automation), "utf8").replace("displayName", "stage: gather\nenabled: false\ndisplayName"));
  git("commit", "-qam", "Named");
  assert.deepEqual((await open(at)).definition.automations[0].needs, ["enabled: true"]);
  await edit(at, (d) => {
    d.steps.unshift({ ...d.steps[0], id: "step-1", name: "Before", gates: [], to: [{ stage: "gather", when: "" }] });
    d.start = "step-1";
    d.schedules[0].input = "Everything";
  });
  now = await open(at);
  assert.deepEqual(now.definition.automations.map((a) => [a.id, a.input, a.needs, a.crons]), [["morning", "Everything", [], ["30 6 * * *"]]]);
  await edit(at, (d) => {
    d.schedules.push({ id: "schedule-1", crons: ["@every 90m"], input: "", on: true }, { id: "morning/../x", crons: ["@daily"], input: "" });
  });
  now = await open(at);
  assert.deepEqual(Object.keys(now.schedules), ["schedule-1"]);
  assert.deepEqual(now.definition.automations.map((a) => a.id), ["morning", "schedule-1", "schedule-2"]);
  // Taken out, it's off for good.
  await edit(at, (d) => { d.schedules = d.schedules.filter((s) => s.id === "morning"); });
  now = await open(at);
  assert.deepEqual(now.schedules, {});
  assert.ok(!fs.existsSync(file(".agents/pipelines/digest/automations/schedule-1")));
  // One that no agent here could do isn't turned on, so nothing is saved.
  const head = said("rev-parse", "HEAD");
  delete state.agents.codex;
  await assert.rejects(edit(at, (d) => { d.schedules.push({ id: "schedule-1", crons: ["@daily"], input: "", on: true }); }), /No active Codex agent on this machine/);
  await assert.rejects(edit(at, (d) => { d.schedules[0].crons = ["at nine"]; }), /isn't a schedule/);
  assert.equal(said("rev-parse", "HEAD"), head);
  console.log("PASS  a schedule's time and input, a second one turned on, and one that's taken out");
}

{
  // Text that isn't what a page would send.
  const good = { name: "A\nB", start: "a", steps: [{ id: "a", name: " x \n y ", harness: "codex", prompt: "Do\r\nit", to: [{ stage: "end" }] }] };
  const read = readDraft(good);
  assert.equal(read.name, "A B");
  assert.equal(read.steps[0].name, "x y");
  assert.equal(read.steps[0].prompt, "Do\nit");
  for (const bad of [null, [], {}, { ...good, steps: {} }, { ...good, steps: [] }, { ...good, start: "b" }, { ...good, name: 1 }, { ...good, steps: [...good.steps, ...good.steps] }, { ...good, steps: [null] },
    { ...good, steps: [{ ...good.steps[0], to: [] }] }, { ...good, steps: [{ ...good.steps[0], model: "a b" }] }, { ...good, steps: [{ ...good.steps[0], gates: [{}] }] }, { ...good, schedules: [{ crons: [] }] }]) assert.throws(() => readDraft(bad), JSON.stringify(bad));
  console.log("PASS  a draft is read field by field");
}
console.log("\nAll passed.");
