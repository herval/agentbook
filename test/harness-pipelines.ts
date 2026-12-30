// A copy of the example in a local Git repository. The origin is only an
// identifier. These tests never contact a forge or run repository hooks.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { factory } from "../plugin/cli/pipelines/factory.ts";
import { createRunThreads } from "../plugin/cli/pipelines/thread.ts";
import type { FileOp, LaunchOp, MessageOp, Op, QuestionOp, SessionOp } from "../plugin/shared/ops.ts";
import { readPipeline } from "../plugin/shared/pipeline-draft.ts";
import { harnessOf } from "../plugin/shared/pipelines.ts";
import type { Pipeline, PipelineCheckout, PipelineFile, PipelineRow, PipelineWhole, PipelinesFound } from "../plugin/shared/pipelines.ts";
import { applyLaunch } from "../plugin/shared/reducers/launches.ts";
import { applyMessage } from "../plugin/shared/reducers/messages.ts";
import { applyFile, applyQuestion } from "../plugin/shared/reducers/questions.ts";
import { applySession } from "../plugin/shared/reducers/sessions.ts";
import { capsOf } from "../plugin/shared/runtimes.ts";
import type { DatabaseSync } from "../plugin/shared/storage/sqlite.ts";
import type { State } from "../plugin/shared/types.ts";

// A machine's own record of its threads (the store's reducers), told what each runtime tells it.
let seq = 0;
export function record(state: State, op: Op, now = new Date().toISOString()) {
  const ctx = { now, seq: ++seq, outbox: true, warm: () => {}, filePath: (f: string) => f };
  if (op.t.startsWith("launch.")) applyLaunch(state, op as LaunchOp, now);
  else if (op.t.startsWith("session.")) applySession(state, op as SessionOp, ctx);
  else if (op.t.startsWith("question.")) applyQuestion(state, op as QuestionOp, ctx);
  else if (op.t.startsWith("file.")) applyFile(state, op as FileOp, ctx);
  else applyMessage(state, op as MessageOp, ctx);
}
// The runs' own threads on it, and what its agents are, for createPipelines.
export const runsOn = (state: State, commit: (op: Op) => void = (op) => record(state, op)) => ({
  harness: (id: string) => (state.agents[id] ? harnessOf(state.agents[id]) : ""),
  modes: (id: string) => capsOf(state.agents[id].kind).modes,
  accept: () => {},
  threads: createRunThreads({
    state, commit, where: () => ({ repo: "sample", branch: "main" }), label: (key) => `wren ${key.slice(0, 6)}`,
    copy(id, post) {
      const f = state.files.find((x) => x.id === id);
      commit({ t: "file.add", fid: `${id}-shown`, post, from: "agent", name: f?.name || id, size: 1, stored: f?.stored || id });
      return `${id}-shown`;
    },
  }),
  fileAt: (f: PipelineFile) => f.path || null,
});

// A run as a machine kept one before runs had a thread of their own, in that machine's storage.db: of a file, at a commit.
export function earlier(db: DatabaseSync, id: string) {
  const row = db.prepare("select data, summary from pipeline_runs where id = ?").get(id);
  const was = (x: string) => {
    const { thread, pipeline, v, ...r } = JSON.parse(x);
    if (!thread) throw Error("The run has no thread of its own.");
    return pipeline ? { ...r, path: ".agents/pipelines/earlier/factory.yaml", revision: "e".repeat(40) } : r;
  };
  const { agents, ...r } = was(String(row.data)), summary = was(String(row.summary));
  r.agents = Object.fromEntries(r.definition.graph.stages.map((s) => [s.worker, agents[s.id]]));
  db.prepare("update pipeline_runs set data = ?, summary = ? where id = ?").run(JSON.stringify(r), JSON.stringify(summary), id);
}

// What agentbook keeps of a pipeline with these files, once it's imported.
export const imported = async (files: Record<string, string>): Promise<Pipeline> =>
  readPipeline(await factory("factory.yaml", "", { paths: Object.keys(files), read: async (file) => files[file] }));

// agentbook has none of a workspace's pipelines until they're imported: each that its checkouts have now, by its name.
// `send`: a request of its owner's, with what's sent or without, which gives back the answer.
export async function importAll(send: (endpoint: string, body?: object) => Promise<any>, workspace: string) {
  const at = `/api/workspaces/${workspace}/pipelines`;
  const { found }: PipelinesFound = await send(`${at}/found?again=1`);
  const out: Record<string, PipelineWhole["pipeline"]> = {};
  for (const { name, path: file, machine, folder } of found) out[name] = (await send(`${at}/import`, { machine, folder, path: file })).pipeline;
  return out;
}
// The version of one that's in use, and who does each step at a checkout as nobody picked: its first agent of that kind.
export function atWork({ id, live, start, steps }: PipelineRow, { agents }: Pick<PipelineCheckout, "agents">) {
  const picks = Object.fromEntries(steps.map((s) => [s.stage, agents.find((a) => a.harness === s.harness)?.id]));
  return { pipeline: id, use: live, agent: picks[start], picks };
}

const gitIn = (project: string) => (...args: string[]) => execFileSync("git", [
  "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false",
  "-c", "user.email=test@example.test", "-c", "user.name=Test", ...args,
], { cwd: project });

export function reviewCheckout(project: string, name = "review-change") {
  const git = gitIn(project);
  fs.cpSync(path.resolve(import.meta.dirname, "../.agents/pipelines/review-change"), path.join(project, ".agents/pipelines", name), { recursive: true });
  git("init", "-q");
  git("remote", "add", "origin", "https://github.com/herval/agentbook.git");
  git("add", ".");
  git("commit", "-qm", "Review fixture");
  return git;
}

// Codex writes and Claude Code doubts, until nothing is wrong. `owner/name` is
// the repository the workflow is for.
export const opinion = (owner = "example", name = "sample") => ({
  "factory.yaml": `schemaVersion: "0.2.0"
name: Second opinion
repositories: [{ owner: ${owner}, name: ${name} }]
workerDefaults: { harness: { type: codex, model: "" } }
blueprint:
  worker: writer
  start: { to: draft }
  stages:
    draft:
      displayName: Write
      worker: writer
      prompt: Write the answer.
      to: check
    check:
      displayName: Doubt
      worker: checker
      prompt: Find what is wrong.
      to:
        - { stage: draft, when: Something is wrong }
        - { stage: end, when: Nothing is wrong }
`,
  "workers/writer/worker.md": "---\nworkerRole: foreman\n---\nYou write.",
  "workers/checker/worker.md": "---\nharness: { type: claude-code, model: claude-opus-5-6 }\n---\nYou doubt.",
});

// One Codex step, then its owner's OK, that a schedule can start. `more`: files over these.
export const digest = (cron = "0 9 * * 1-5", owner = "example", name = "sample", more: Record<string, string> = {}) => ({
  "factory.yaml": `schemaVersion: "0.2.0"
name: Daily digest
repositories: [{ owner: ${owner}, name: ${name} }]
workerDefaults: { harness: { type: codex, model: "" } }
blueprint:
  worker: writer
  start: { to: gather }
  stages:
    gather:
      displayName: Gather
      worker: writer
      prompt: Gather the news.
      gates: { publish: { prompt: Publish the digest?, outputs: Your OK } }
      to: end
`,
  "workers/writer/worker.md": "---\nworkerRole: foreman\n---\nYou write.",
  "automations/morning/automation.md": `---
displayName: Every morning
triggers: [{ provider: schedule, event: cron_fired, schedule: { cron: "${cron}" } }]
---
What changed since yesterday? Go slow.
`,
  ...more,
});

// A workflow of its own files, committed to a repository that's made for it if
// there's none.
export function commitFactory(project: string, name: string, files: Record<string, string>, origin = "https://github.com/example/sample.git") {
  const git = gitIn(project);
  for (const [file, contents] of Object.entries(files)) {
    const at = path.join(project, ".agents/pipelines", name, file);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, contents);
  }
  if (!fs.existsSync(path.join(project, ".git"))) {
    git("init", "-q");
    git("remote", "add", "origin", origin);
  }
  git("add", ".agents");
  git("commit", "-qm", name);
  return git;
}
