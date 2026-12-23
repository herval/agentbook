import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-release-"));
const script = fileURLToPath(new URL("../scripts/release.mjs", import.meta.url));
const notesScript = fileURLToPath(new URL("../scripts/release-notes.mjs", import.meta.url));
// What the script runs, replaced: gh (GitHub's releases as files in `fake`), and in the repo, agentbook-cli's Vault and
// what builds agentbook for Mac.
const fake = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-release-fake-"));
const env: NodeJS.ProcessEnv = { ...process.env, FAKE: fake, PATH: `${fake}${path.delimiter}${process.env.PATH}` };
for (const k of ["VERSION", "PUBLISH", "DRY_RUN", "SKIP_TESTS", "NO_PUSH", "ALLOW_BRANCH", "SKIP_MAC", "APPLE_NOTARY_KEY", "APPLE_NOTARY_KEY_ID", "APPLE_NOTARY_ISSUER"]) delete env[k];
const options = { cwd: repo, encoding: "utf8" as const, env };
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

  const pubDry = run("--publish", "v1.0.1", "--dry-run", "--skip-mac");
  assert.equal(pubDry.status, 0, pubDry.stderr);
  assert.match(pubDry.stdout, /Would publish GitHub Release v1\.0\.1/);

  // agentbook for Mac, with the version it's released with.
  const origin = path.join(fake, "origin.git");
  const at = (name: string) => path.join(fake, name);
  const read = (name: string) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), "utf8") : "");
  const program = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { mode: 0o755 });
  };
  const onOrigin = (ref: string) => execFileSync("git", ["-C", origin, "for-each-ref", "--format=%(objectname)", ref], options).trim();
  const manifestVersion = () => JSON.parse(fs.readFileSync(path.join(repo, manifest), "utf8")).version;
  // Each run's own record of what was called.
  const fresh = (...flags: string[]) => {
    for (const f of ["calls", "no-cert", "no-build", "moved"]) fs.rmSync(at(f), { force: true });
    for (const f of flags) fs.writeFileSync(at(f), "");
  };
  program(at("gh"), `#!/bin/sh
echo "gh $*" >> "$FAKE/calls"
case "$1 $2" in
"release view") [ -f "$FAKE/release-$3" ] && cat "$FAKE/release-$3" || exit 1 ;;
"release create") cat > /dev/null; echo '{"assets":[]}' > "$FAKE/release-$3" ;;
esac
`);
  program(path.join(repo, "bin", "agentbook-cli"), `#!/bin/sh
echo "vault $*" >> "$FAKE/calls"
while [ "$1" != -- ]; do shift; done
shift
APPLE_NOTARY_KEY=k APPLE_NOTARY_KEY_ID=i APPLE_NOTARY_ISSUER=s exec "$@"
`);
  write("scripts/mac.ts", `import { execFileSync } from "node:child_process";
import fs from "node:fs";
const fake = process.env.FAKE;
const { version } = JSON.parse(fs.readFileSync("${manifest}", "utf8"));
fs.appendFileSync(fake + "/calls", "mac " + process.argv[2] + " " + version + " " + process.env.APPLE_NOTARY_KEY + "\\n");
if (process.argv[2] === "--check") process.exit(fs.existsSync(fake + "/no-cert") ? 1 : 0);
if (fs.existsSync(fake + "/no-build")) process.exit(1);
if (fs.existsSync(fake + "/moved")) execFileSync("git", ["-C", fake + "/other", "push", "-q", "origin", "main"]);
fs.mkdirSync("dist/mac/release", { recursive: true });
for (const f of ["agentbook-" + version + ".dmg", "agentbook-" + version + "-9.zip", "appcast.xml"]) fs.writeFileSync("dist/mac/release/" + f, "");
`);
  write("Makefile", 'typecheck:\n\t@true\ntest:\n\t@echo "tests with key [$$APPLE_NOTARY_KEY]" >> "$$FAKE/calls"\n');
  write(".gitignore", "dist\n");
  commit("Build agentbook for Mac", "bin", "scripts", "Makefile", ".gitignore");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin], options);
  git("remote", "add", "origin", origin);
  git("push", "-q", "origin", "main", "--tags");
  const macFiles = (v: string) => [`agentbook-${v}-9.zip`, `agentbook-${v}.dmg`, "appcast.xml"].map((f) => `dist/mac/release/${f}`).join(" ");

  // A Mac that can't sign: nothing is changed, and no test is run.
  fresh("no-cert");
  const before = git("rev-parse", "HEAD");
  const noCert = run();
  assert.notEqual(noCert.status, 0);
  assert.match(noCert.stderr, /Nothing was released\. SKIP_MAC=1/);
  assert.equal(git("rev-parse", "HEAD"), before);
  assert.equal(manifestVersion(), "2.0.0");
  assert.doesNotMatch(read("calls"), /tests with key|--release|release create/);

  // A build that fails: the version is committed here, with nothing tagged, pushed or published.
  fresh("no-build");
  const noBuild = run();
  assert.notEqual(noBuild.status, 0);
  assert.match(noBuild.stderr, /Nothing was tagged or pushed/);
  assert.equal(git("log", "-1", "--format=%s"), "agentbook 2.0.1");
  assert.equal(git("tag", "--list", "v2.0.1"), "");
  assert.equal(onOrigin("refs/heads/main"), before);
  assert.doesNotMatch(read("calls"), /release create/);

  // Again, and it's the same version. The app is built from it, then all of it is published at once. The notary's key
  // is asked for once, and only what builds the app gets it.
  fresh();
  const both = run();
  assert.equal(both.status, 0, both.stderr);
  assert.match(both.stdout, /Released v2\.0\.1 with agentbook for Mac/);
  assert.equal(onOrigin("refs/tags/v2.0.1"), git("rev-parse", "HEAD"));
  assert.equal(onOrigin("refs/heads/main"), git("rev-parse", "HEAD"));
  const calls = read("calls").trim().split("\n");
  assert.deepEqual(calls.filter((c) => /^(vault|mac|tests)/.test(c)).map((c) => c.replace(/ -- .*/, "")), ["vault vault run APPLE_NOTARY_KEY APPLE_NOTARY_KEY_ID APPLE_NOTARY_ISSUER", "mac --check 2.0.1 k", "tests with key []", "mac --release 2.0.1 k"]);
  assert.ok(calls.at(-1)?.startsWith(`gh release create v2.0.1 ${macFiles("2.0.1")} --title agentbook 2.0.1`), calls.at(-1));

  // Someone pushed to main while the app was being built: stopped before the tag.
  execFileSync("git", ["clone", "-q", origin, at("other")], options);
  for (const [k, v] of [["user.name", "Someone"], ["user.email", "someone@users.noreply.github.com"], ["commit.gpgsign", "false"]]) execFileSync("git", ["-C", at("other"), "config", k, v], options);
  fs.writeFileSync(path.join(at("other"), "other.txt"), "x\n");
  execFileSync("git", ["-C", at("other"), "add", "other.txt"], options);
  execFileSync("git", ["-C", at("other"), "commit", "-qm", "Push meanwhile"], options);
  write("feature.txt", "d\n");
  commit("Add feature D", "feature.txt");
  fresh("moved");
  const moved = run("--skip-tests");
  assert.notEqual(moved.status, 0);
  assert.match(moved.stderr, /origin\/main has new commits/);
  assert.equal(git("tag", "--list", "v2.0.2"), "");
  assert.doesNotMatch(read("calls"), /release create/);
  // What it says to do gets it out. Without the app, when asked: no key, no build, no files.
  git("merge", "-q", "--no-edit", "origin/main");
  execFileSync(process.execPath, [notesScript], options);
  fresh();
  const without = run("--skip-tests", "--skip-mac");
  assert.equal(without.status, 0, without.stderr);
  assert.match(without.stdout, /no agentbook for Mac: .*PUBLISH=v2\.0\.2 adds it/);
  assert.doesNotMatch(read("calls"), /vault|mac/);
  assert.match(read("calls"), /gh release create v2\.0\.2 --title/);

  // The app added to a release that's out without it, from its own commit only, and only once.
  write("feature.txt", "e\n");
  commit("Add feature E", "feature.txt");
  fresh();
  const elsewhere = run("--publish", "v2.0.2");
  assert.notEqual(elsewhere.status, 0);
  assert.match(elsewhere.stderr, /git checkout v2\.0\.2/);
  assert.doesNotMatch(read("calls"), /mac|upload/);
  git("checkout", "-q", "v2.0.2");
  const added = run("--publish", "v2.0.2");
  assert.equal(added.status, 0, added.stderr);
  assert.ok(read("calls").includes(`gh release upload v2.0.2 --clobber ${macFiles("2.0.2")}\n`), read("calls"));
  fs.writeFileSync(at("release-v2.0.2"), '{"assets":[{"name":"appcast.xml"}]}');
  fresh();
  const again = run("--publish", "v2.0.2");
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /already exists/);
  assert.doesNotMatch(read("calls"), /mac|upload/);

  console.log("Local release script validates state, bumps versions, checks notes, tags cleanly, and publishes agentbook for Mac with the version.");
} finally {
  fs.rmSync(repo, { recursive: true, force: true });
  fs.rmSync(fake, { recursive: true, force: true });
}
