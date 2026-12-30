#!/usr/bin/env node
// Alpha releases: what's checked out, built for agentbook's apps to update themselves to (plugin/cli/alpha.ts), in
// dist/alpha. An archive has what a commit changes, the same on every platform (makeAgentbook in app-runtime.ts), and
// alpha.json says what it is.
//
//   node scripts/alpha.ts [--publish]
//
// --publish puts both on the GitHub release `alpha`, a prerelease, so it's never the latest one, where the Mac app and
// people look for a version. GitHub's machines do that for each push to main (.github/workflows/alpha.yml). The release
// stays, and so does its tag, at the commit it was first made for: `git fetch --tags`, which make release runs, fails on
// a tag that moved. Never an older commit than the one there.

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Alpha } from "../plugin/cli/alpha.ts";
import { checkedOut, irohVersion, makeAgentbook } from "./app-runtime.ts";

const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "alpha");
const REPO = "herval/agentbook";
const TAG = "alpha";
// How many archives stay: someone may be downloading the one before.
const KEEP = 5;

// The archive of what's checked out, and alpha.json, in `dist`. `as`: what to call it, for a test.
export async function makeAlpha({ dist = DIST, as }: { dist?: string; as?: Pick<Alpha, "version" | "commit" | "build"> } = {}): Promise<Alpha> {
  const { version, commit, build } = as || checkedOut();
  if (!build) throw new Error("An alpha release is a commit: commit or set aside the changes first.");
  const name = `${version}-${commit.slice(0, 7)}`;
  const dir = path.join(dist, name);
  fs.rmSync(dist, { recursive: true, force: true });
  await makeAgentbook(dir);
  const file = `agentbook-${name}.tar.gz`;
  // Nobody's in particular: whoever unpacks it owns it.
  const owner = process.platform === "darwin" ? ["--uid", "0", "--gid", "0", "--no-xattrs", "--no-mac-metadata"] : ["--owner=0", "--group=0", "--numeric-owner"];
  execFileSync("tar", ["-czf", path.join(dist, file), ...owner, "-C", dir, "."]);
  const data = fs.readFileSync(path.join(dist, file));
  const alpha: Alpha = { version, commit, build, file, sha256: crypto.createHash("sha256").update(data).digest("hex"), size: data.length, iroh: irohVersion() };
  fs.writeFileSync(path.join(dist, "alpha.json"), JSON.stringify(alpha, null, 2) + "\n");
  return alpha;
}

function publish(alpha: Alpha) {
  const gh = (...a: string[]) => execFileSync("gh", [...a, "--repo", REPO], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  const there = spawnSync("gh", ["release", "view", TAG, "--repo", REPO, "--json", "assets"], { encoding: "utf8" });
  if (there.status !== 0) {
    if (!/not found/i.test(there.stderr)) throw new Error(there.stderr.trim());
    gh("release", "create", TAG, "--prerelease", "--latest=false", "--target", alpha.commit, "--title", "Alpha", "--notes", "agentbook at `main`'s newest commit, for agentbook's apps to update themselves to while **Alpha releases** is on in Settings › Updates. `alpha.json` says which commit. To install agentbook, take the [latest release](https://github.com/herval/agentbook/releases/latest).");
  }
  const assets = there.status === 0 ? (JSON.parse(there.stdout) as { assets: { name: string; createdAt: string }[] }).assets : [];
  if (assets.some((a) => a.name === "alpha.json")) {
    const now = JSON.parse(gh("release", "download", TAG, "--pattern", "alpha.json", "--output", "-")) as Alpha;
    if (now.build >= alpha.build) return console.log(`The alpha release is ${now.commit.slice(0, 7)} already, which isn't older.`);
  }
  // The archive first: alpha.json never names one that isn't there.
  gh("release", "upload", TAG, path.join(DIST, alpha.file), "--clobber");
  gh("release", "upload", TAG, path.join(DIST, "alpha.json"), "--clobber");
  const old = assets.filter((a) => a.name.endsWith(".tar.gz") && a.name !== alpha.file).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const a of old.slice(KEEP - 1)) gh("release", "delete-asset", TAG, a.name, "--yes");
  console.log(`The alpha release is ${alpha.commit.slice(0, 7)} now.`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const alpha = await makeAlpha();
  console.log(`${path.relative(process.cwd(), path.join(DIST, alpha.file))}: ${(alpha.size / 1048576).toFixed(0)} MB, commit ${alpha.build}`);
  if (process.argv.includes("--publish")) publish(alpha);
}
