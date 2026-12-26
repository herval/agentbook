// A copy of the example in a local Git repository. The origin is only an
// identifier. These tests never contact a forge or run repository hooks.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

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
