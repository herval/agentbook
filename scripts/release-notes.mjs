import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const file = "RELEASE_NOTES.md";
const manifest = "plugin/.claude-plugin/plugin.json";
const commitUrl = "https://github.com/herval/agentbook/commit/";
const tag = `v${JSON.parse(readFileSync(manifest, "utf8")).version}`;
const numericTag = /^v\d+(?:\.\d+)*$/;
const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).replace(/\n$/, "");
const check = process.argv[2] === "--check";
const stop = (message) => { console.error(message); process.exit(1); };

if (!numericTag.test(tag)) stop(`Invalid release version in ${manifest}: ${tag}`);
if (git("rev-parse", "--is-shallow-repository") === "true") stop("Release notes need full history. Run git fetch --unshallow --tags.");
if (!check && git("tag", "--list", tag)) stop(`${tag} is already tagged. Set the next version in ${manifest} first.`);

const previous = git("tag", "--merged", "HEAD", "--sort=-version:refname").split("\n")
  .find((name) => name !== tag && numericTag.test(name));
const range = previous ? `${previous}..HEAD` : "HEAD";
const log = git("log", "--reverse", "--topo-order", "--format=%H%x09%P%x09%s", range);
const commits = log.split("\n").filter(Boolean).map((line) => {
  const [hash, parents, ...subject] = line.split("\t");
  return { hash, parents: parents.split(" ").filter(Boolean), subject: subject.join(" ") };
});
const sections = readFileSync(file, "utf8").split(/(?=^## v\d+(?:\.\d+)*$)/m);
const intro = sections.shift();
const heading = `## ${tag}\n`;
const current = sections.filter((section) => section.startsWith(heading));
if (check && current.length !== 1) stop(`Expected one ${tag} section in ${file}. Run make release-notes before tagging.`);

// The commit that records the notes can't link to itself. A merge may also just bring in that release commit.
function onlyReleaseMetadata(hash, parent) {
  const paths = git("diff", "--no-renames", "--name-only", parent, hash, "--").split("\n");
  if (paths.some((path) => path && path !== file && path !== manifest)) return false;
  if (!git("ls-tree", "--name-only", hash, "--", file) || !git("show", `${hash}:${file}`).split("\n").includes(heading.trimEnd())) return false;
  if (!paths.includes(manifest)) return true;
  const before = JSON.parse(git("show", `${parent}:${manifest}`));
  const after = JSON.parse(git("show", `${hash}:${manifest}`));
  before.version = after.version;
  return JSON.stringify(before) === JSON.stringify(after);
}

if (check) {
  const linked = new Set(Array.from(current[0].matchAll(/\]\(([^)\s]+)\)/g), (m) => m[1]));
  for (const { hash, parents } of commits) {
    if (!linked.has(commitUrl + hash) && !parents.some((parent) => onlyReleaseMetadata(hash, parent))) {
      stop(`Missing commit ${hash} in ${file}. Commit the changes being released before running make release-notes.`);
    }
  }
  process.stdout.write(current[0].trimEnd() + "\n");
} else {
  const changes = [];
  const merges = [];
  for (const { hash, parents, subject } of commits) {
    const link = `[${hash.slice(0, 8)}](${commitUrl}${hash})`;
    if (parents.length > 1) merges.push(link);
    else changes.push(`- ${subject.replace(/[\\`*_\[\]<>~]/g, "\\$&") || "Untitled commit"} (${link})`);
  }
  if (merges.length) changes.push(`\nMerge commits\n\n${merges.join(", ")}`);
  if (!changes.length) changes.push(`No changes since ${previous}.`);
  const section = `${heading}\n${changes.join("\n")}\n`;
  const history = sections.filter((s) => !s.startsWith(heading)).join("");
  writeFileSync(file, `${intro.trimEnd()}\n\n${section}${history ? "\n" + history : ""}`);
  process.stdout.write(section);
}
