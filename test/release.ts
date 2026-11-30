import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-release-"));
const script = fileURLToPath(new URL("../scripts/release.mjs", import.meta.url));
const notesScript = fileURLToPath(new URL("../scripts/release-notes.mjs", import.meta.url));
const options = { cwd: repo, encoding: "utf8" as const };
const git = (...args: string[]) => execFileSync("git", args, options).trimEnd();
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], options);
const write = (name: string, value: string) => {
  const full = path.join(repo, name);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, value);
};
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

  write(manifest, '{\n  "name": "agentbook",\n  "version": "1.0.0"\n}\n');
  write("plugin/cli/main.mjs", 'import fs from "node:fs";\nconsole.log("agentbook-cli " + JSON.parse(fs.readFileSync("plugin/.claude-plugin/plugin.json", "utf8")).version);\n');
  write("RELEASE_NOTES.md", "# Release notes\n");
  commit("Initial commit", manifest, "plugin/cli/main.mjs", "RELEASE_NOTES.md");
  execFileSync(process.execPath, [notesScript], options);
  commit("agentbook 1.0.0", "RELEASE_NOTES.md");
  git("tag", "v1.0.0");

  // Refuses when there are no new commits since the latest tag.
  const noChanges = run("--skip-tests", "--no-push");
  assert.notEqual(noChanges.status, 0);
  assert.match(noChanges.stderr, /No new commits since v1\.0\.0/);

  // Dry run validates without mutating files, commits, or tags.
  write("feature.txt", "a\n");
  const feat1 = commit("Add feature A", "feature.txt");
  const dry = run("--skip-tests", "--no-push", "--dry-run");
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /Would set .* to 1\.0\.1/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo, manifest), "utf8")).version, "1.0.0");
  assert.equal(git("tag", "--list", "v1.0.1"), "");

  // Refuses unrelated dirty files.
  write("stray.txt", "dirty\n");
  const dirtyRes = run("--skip-tests", "--no-push");
  assert.notEqual(dirtyRes.status, 0);
  assert.match(dirtyRes.stderr, /stray\.txt/);
  fs.unlinkSync(path.join(repo, "stray.txt"));

  // Refuses non-main branch unless allowed.
  git("switch", "-qc", "topic");
  const wrongBranch = run("--skip-tests", "--no-push");
  assert.notEqual(wrongBranch.status, 0);
  assert.match(wrongBranch.stderr, /branch 'topic'/);
  git("switch", "-q", "main");

  // Auto-bumps patch (1.0.0 -> 1.0.1), updates RELEASE_NOTES.md, commits, and tags.
  const rel1 = run("--skip-tests", "--no-push");
  assert.equal(rel1.status, 0, rel1.stderr);
  assert.equal(JSON.parse(fs.readFileSync(path.join(repo, manifest), "utf8")).version, "1.0.1");
  assert.equal(git("tag", "--list", "v1.0.1"), "v1.0.1");
  assert.equal(git("log", "-1", "--format=%s"), "agentbook 1.0.1");
  assert.ok(fs.readFileSync(path.join(repo, "RELEASE_NOTES.md"), "utf8").includes(feat1));

  // Respects a manual bump and hand-edited RELEASE_NOTES.md, and rejects missing commits before committing or tagging.
  write("feature.txt", "b\n");
  const feat2 = commit("Add feature B", "feature.txt");
  write(manifest, '{\n  "name": "agentbook",\n  "version": "1.1.0"\n}\n');
  execFileSync(process.execPath, [notesScript], options);
  const editedNotes = fs.readFileSync(path.join(repo, "RELEASE_NOTES.md"), "utf8").replace("Add feature B", "Ship polished feature B");
  write("RELEASE_NOTES.md", editedNotes.replace(feat2, "deadbeef"));
  const badNotes = run("--skip-tests", "--no-push");
  assert.notEqual(badNotes.status, 0);
  assert.equal(git("tag", "--list", "v1.1.0"), "");
  assert.equal(git("rev-parse", "HEAD"), feat2);

  write("RELEASE_NOTES.md", editedNotes);
  const rel2 = run("--skip-tests", "--no-push");
  assert.equal(rel2.status, 0, rel2.stderr);
  assert.equal(git("tag", "--list", "v1.1.0"), "v1.1.0");
  assert.ok(fs.readFileSync(path.join(repo, "RELEASE_NOTES.md"), "utf8").includes("Ship polished feature B"));

  // Explicit --version override and --publish dry-run against an older tag.
  write("feature.txt", "c\n");
  commit("Add feature C", "feature.txt");
  const rel3 = run("--skip-tests", "--no-push", "--version", "v2.0.0");
  assert.equal(rel3.status, 0, rel3.stderr);
  assert.equal(git("tag", "--list", "v2.0.0"), "v2.0.0");

  const pubDry = run("--publish", "v1.0.1", "--dry-run");
  assert.equal(pubDry.status, 0, pubDry.stderr);
  assert.match(pubDry.stdout, /Would publish GitHub Release v1\.0\.1/);

  console.log("Local release script validates state, bumps versions, checks notes, and tags cleanly.");
} finally {
  fs.rmSync(repo, { recursive: true, force: true });
}
