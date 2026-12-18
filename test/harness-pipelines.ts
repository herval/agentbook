// A copy of the example in a local Git repository. The origin is only an
// identifier. These tests never contact a forge or run repository hooks.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export function reviewCheckout(project: string, name = "review-change") {
  const git = (...args: string[]) => execFileSync("git", [
    "-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false",
    "-c", "user.email=test@example.test", "-c", "user.name=Test", ...args,
  ], { cwd: project });
  fs.cpSync(path.resolve(import.meta.dirname, "../.agents/pipelines/review-change"), path.join(project, ".agents/pipelines", name), { recursive: true });
  git("init", "-q");
  git("remote", "add", "origin", "https://github.com/herval/agentbook.git");
  git("add", ".");
  git("commit", "-qm", "Review fixture");
  return git;
}
