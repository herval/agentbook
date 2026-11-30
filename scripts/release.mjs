import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MANIFEST = "plugin/.claude-plugin/plugin.json";
const NOTES = "RELEASE_NOTES.md";
const RELEASE_NOTES_SCRIPT = fileURLToPath(new URL("./release-notes.mjs", import.meta.url));
const NUMERIC_VERSION = /^\d+(?:\.\d+)*$/;

const stop = (message) => { console.error(message); process.exit(1); };

function parseArgs(argv) {
  const opts = {
    version: process.env.VERSION || "",
    publish: process.env.PUBLISH || "",
    dryRun: isTruthy(process.env.DRY_RUN),
    skipTests: isTruthy(process.env.SKIP_TESTS),
    noPush: isTruthy(process.env.NO_PUSH),
    allowBranch: isTruthy(process.env.ALLOW_BRANCH),
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--skip-tests") opts.skipTests = true;
    else if (a === "--no-push") opts.noPush = true;
    else if (a === "--allow-branch") opts.allowBranch = true;
    else if (a === "--publish") opts.publish = argv[++i] || stop("--publish requires a version or tag (e.g. v0.3.44)");
    else if (a === "--version") opts.version = argv[++i] || stop("--version requires a version (e.g. 0.3.45)");
    else if (!a.startsWith("-") && !opts.version) opts.version = a;
    else stop(`Unknown argument: ${a}`);
  }
  return opts;
}

function isTruthy(value) {
  return value !== undefined && value !== "" && value !== "0" && value !== "false";
}

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).replace(/\n$/, "");

function gitOk(...args) {
  return spawnSync("git", args, { stdio: "ignore" }).status === 0;
}

function runInherit(cmd, args, env = process.env) {
  const r = spawnSync(cmd, args, { stdio: "inherit", env });
  if (r.error) stop(`${cmd} failed to start: ${r.error.message}`);
  if (r.status !== 0) process.exit(r.status ?? 1);
}

function normalizeVersion(raw) {
  const v = raw.trim().replace(/^v/, "");
  if (!NUMERIC_VERSION.test(v)) stop(`Invalid release version '${raw}': expected digits and dots (e.g. 0.3.45).`);
  return v;
}

function bumpPatch(version) {
  const parts = version.split(".").map(Number);
  parts[parts.length - 1] += 1;
  return parts.join(".");
}

function readManifestVersion() {
  const version = JSON.parse(readFileSync(MANIFEST, "utf8")).version;
  if (!NUMERIC_VERSION.test(version)) stop(`Invalid version in ${MANIFEST}: ${version}`);
  return version;
}

function writeManifestVersion(version) {
  const raw = readFileSync(MANIFEST, "utf8");
  const updated = raw.replace(/("version"\s*:\s*)"[^"]+"/, `$1"${version}"`);
  if (JSON.parse(updated).version !== version) stop(`Could not update version in ${MANIFEST}.`);
  writeFileSync(MANIFEST, updated);
}

function extractSection(content, tag) {
  const sections = content.split(/(?=^## v\d+(?:\.\d+)*$)/m).slice(1);
  const heading = `## ${tag}\n`;
  const matches = sections.filter((s) => s.startsWith(heading));
  if (matches.length !== 1) return null;
  return matches[0].trimEnd() + "\n";
}

function checkGhAuth() {
  const r = spawnSync("gh", ["auth", "status"], { stdio: "pipe", encoding: "utf8" });
  if (r.error) stop(`gh CLI is required to publish GitHub Releases (${r.error.message}).`);
  if (r.status !== 0) stop("GitHub CLI is not authenticated. Run `gh auth login` first.");
}

function publishGithubRelease(tag, version, notesBody, dryRun) {
  if (dryRun) {
    console.log(`[dry-run] Would publish GitHub Release ${tag} ("agentbook ${version}")`);
    return;
  }
  if (spawnSync("gh", ["release", "view", tag], { stdio: "ignore" }).status === 0) {
    console.log(`GitHub Release ${tag} already exists.`);
    return;
  }
  const r = spawnSync(
    "gh",
    ["release", "create", tag, "--title", `agentbook ${version}`, "--verify-tag", "--notes-file", "-"],
    { input: notesBody, stdio: ["pipe", "inherit", "inherit"], encoding: "utf8" },
  );
  if (r.status !== 0) stop(`Failed to publish GitHub Release ${tag}.`);
}

function publishExistingTag(rawTag, opts) {
  const version = normalizeVersion(rawTag);
  const tag = `v${version}`;
  if (!gitOk("rev-parse", "--verify", "--quiet", `refs/tags/${tag}`)) {
    stop(`Tag ${tag} does not exist locally. Run \`git fetch --tags\` first.`);
  }
  const manifestAtTag = JSON.parse(git("show", `${tag}:${MANIFEST}`)).version;
  if (manifestAtTag !== version) {
    stop(`Tag ${tag} has ${MANIFEST} version ${manifestAtTag}, expected ${version}.`);
  }
  const body = extractSection(git("show", `${tag}:${NOTES}`), tag);
  if (!body) stop(`Missing '## ${tag}' section in ${NOTES} at ${tag}.`);
  if (!opts.dryRun) {
    checkGhAuth();
    runInherit("git", ["push", "origin", tag]);
  }
  publishGithubRelease(tag, version, body, opts.dryRun);
  console.log(`${opts.dryRun ? "[dry-run] Verified" : "Published"} ${tag}.`);
}

const opts = parseArgs(process.argv.slice(2));

if (opts.publish) {
  publishExistingTag(opts.publish, opts);
  process.exit(0);
}

if (git("rev-parse", "--is-shallow-repository") === "true") {
  stop("Releasing requires full git history. Run `git fetch --unshallow --tags`.");
}

const branch = git("symbolic-ref", "--short", "HEAD");
if (!opts.allowBranch && branch !== "main") {
  stop(`Refusing to release from branch '${branch}'. Switch to 'main' first.`);
}

// Allow a clean tree, or hand-edited version bump / release notes ready to release.
const allowedDirty = new Set([MANIFEST, NOTES]);
const dirty = git("status", "--porcelain")
  .split("\n")
  .filter(Boolean)
  .map((line) => line.slice(3).replace(/^.* -> /, ""));
const unexpected = dirty.filter((file) => !allowedDirty.has(file));
if (unexpected.length) {
  stop(`Working tree has uncommitted changes outside ${MANIFEST} / ${NOTES}:\n  ${unexpected.join("\n  ")}`);
}

if (!opts.noPush) {
  checkGhAuth();
  if (!opts.dryRun) {
    runInherit("git", ["fetch", "--tags", "origin", "main"]);
  } else {
    git("fetch", "--tags", "origin", "main");
  }
  if (!gitOk("merge-base", "--is-ancestor", "origin/main", "HEAD")) {
    stop("Local main is behind origin/main. Pull or rebase before releasing.");
  }
}

const manifestVersion = readManifestVersion();
let version;
if (opts.version) {
  version = normalizeVersion(opts.version);
  if (git("tag", "--list", `v${version}`)) stop(`Tag v${version} already exists.`);
} else if (!git("tag", "--list", `v${manifestVersion}`)) {
  version = manifestVersion;
} else {
  const currentTag = `v${manifestVersion}`;
  const ahead = Number(git("rev-list", "--count", `${currentTag}..HEAD`));
  if (ahead === 0) {
    stop(`No new commits since ${currentTag}. Pass PUBLISH=${currentTag} to publish its GitHub Release, or VERSION=... to cut a new tag.`);
  }
  version = bumpPatch(manifestVersion);
  if (git("tag", "--list", `v${version}`)) stop(`Tag v${version} already exists.`);
}

const tag = `v${version}`;
console.log(`Preparing release ${tag} (from ${branch} @ ${git("rev-parse", "--short", "HEAD")})`);

if (!opts.skipTests) {
  runInherit("make", ["typecheck"]);
  runInherit("make", ["test"]);
}

if (opts.dryRun) {
  console.log(`[dry-run] Would set ${MANIFEST} version to ${version}, update ${NOTES}, commit "agentbook ${version}", tag ${tag}${opts.noPush ? "" : `, push origin main ${tag}, and publish GitHub Release ${tag}`}.`);
  process.exit(0);
}

if (manifestVersion !== version) {
  writeManifestVersion(version);
}

const cliVersion = execFileSync(process.execPath, ["plugin/cli/main.mjs", "--version"], { encoding: "utf8" }).trim();
if (cliVersion !== `agentbook-cli ${version}`) {
  stop(`Expected 'agentbook-cli ${version}' from plugin/cli/main.mjs --version, got '${cliVersion}'.`);
}

// Keep hand-edited release notes if a matching section already exists; otherwise generate one.
if (!extractSection(readFileSync(NOTES, "utf8"), tag)) {
  runInherit(process.execPath, [RELEASE_NOTES_SCRIPT]);
}

const notesBody = execFileSync(process.execPath, [RELEASE_NOTES_SCRIPT, "--check"], { encoding: "utf8" });

const pending = git("status", "--porcelain", "--", MANIFEST, NOTES);
if (pending) {
  runInherit("git", ["add", "--", MANIFEST, NOTES]);
  runInherit("git", ["commit", "-m", `agentbook ${version}`]);
}

runInherit("git", ["tag", tag]);

if (opts.noPush) {
  console.log(`Tagged ${tag} locally (--no-push).`);
  process.exit(0);
}

runInherit("git", ["push", "origin", "main", tag]);
publishGithubRelease(tag, version, notesBody, false);
console.log(`Released ${tag}.`);
