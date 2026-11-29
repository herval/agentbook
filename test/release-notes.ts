import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-release-notes-"));
const script = fileURLToPath(new URL("../scripts/release-notes.mjs", import.meta.url));
const options = { cwd: repo, encoding: "utf8" as const };
const git = (...args: string[]) => execFileSync("git", args, options).trimEnd();
const run = (...args: string[]) => execFileSync(process.execPath, [script, ...args], options);
const write = (name: string, value: string) => fs.writeFileSync(path.join(repo, name), value);
const notes = () => fs.readFileSync(path.join(repo, "RELEASE_NOTES.md"), "utf8");
const manifest = "plugin/.claude-plugin/plugin.json";
function commit(subject: string, ...files: string[]) {
  git("add", "--", ...files);
  git("commit", "-qm", subject);
  return git("rev-parse", "HEAD");
}

try {
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Release Test");
  git("config", "user.email", "test@users.noreply.github.com");
  git("config", "commit.gpgsign", "false");
  git("config", "tag.gpgSign", "false");
  fs.mkdirSync(path.join(repo, path.dirname(manifest)), { recursive: true });
  write(manifest, '{"version":"1.0.0"}');
  write("RELEASE_NOTES.md", "# Release notes\n");
  const first = commit("First change", manifest, "RELEASE_NOTES.md");
  assert.ok(run().includes(first));
  const oldNotes = notes();
  commit("Record first release", "RELEASE_NOTES.md");
  git("tag", "-a", "v1.0.0", "-m", "First release");

  git("switch", "-qc", "topic");
  write("feature", "feature");
  const feature = commit("Add a [feature]", "feature");
  git("switch", "-q", "main");
  write("fix", "fix");
  const fix = commit("Fix a regression", "fix");
  git("tag", "v2.0.0-rc1");
  git("merge", "-q", "--no-ff", "-m", "Merge topic", "topic");
  const merge = git("rev-parse", "HEAD");
  git("switch", "-qc", "prepare-release");
  write(manifest, '{"version":"1.0.1"}');
  const section = run();
  assert.ok(section.includes("## v1.0.1") && section.includes("Add a \\[feature\\]"));
  for (const hash of [fix, feature, merge]) assert.equal(section.split(hash).length, 2);
  assert.ok(!section.includes(first));
  assert.ok(notes().endsWith(oldNotes.slice(oldNotes.indexOf("## v1.0.0"))));
  const prepared = notes();
  assert.equal(run(), section);
  assert.equal(notes(), prepared);

  write("RELEASE_NOTES.md", prepared.replace("Fix a regression", "Restore the previous behavior"));
  commit("Release 1.0.1", "RELEASE_NOTES.md", manifest);
  git("switch", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "Merge release preparation", "prepare-release");
  git("tag", "v1.0.1");
  assert.equal(run("--check"), section.replace("Fix a regression", "Restore the previous behavior"));
  assert.notEqual(spawnSync(process.execPath, [script], options).status, 0);
  write("RELEASE_NOTES.md", prepared.replace(feature, "missing"));
  const incomplete = spawnSync(process.execPath, [script, "--check"], options);
  assert.notEqual(incomplete.status, 0);
  assert.ok(incomplete.stderr.includes(feature));
  write("RELEASE_NOTES.md", prepared);
  write(manifest, '{"version":"1.0.2"}');
  assert.ok(run().includes("No changes since v1.0.1."));
  write("late-fix", "fix");
  const late = commit("Include a late fix", "late-fix", "RELEASE_NOTES.md", manifest);
  const stale = spawnSync(process.execPath, [script, "--check"], options);
  assert.notEqual(stale.status, 0);
  assert.ok(stale.stderr.includes(late));
  console.log("Release notes cover the tag range, preserve history, and publish the reviewed section.");
} finally {
  fs.rmSync(repo, { recursive: true, force: true });
}
