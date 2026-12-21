#!/usr/bin/env node
// The agentbook that agentbook for Mac carries (mac/, docs/mac.md): one version's folder, as plugin/lib/mac-runtime.ts
// says it, which the app copies into ~/.agentbook/runtime/<name>/ and runs from there.
//
//   node scripts/mac-runtime.ts [--out DIR]      (make mac-runtime; DIR is dist/mac/runtime by default)
//
// In it: Node 24 for macOS on Apple silicon (the newest 24.x, its archive checked against nodejs.org's SHASUMS256 and
// kept in dist/mac/cache), the one-file build in a plugin folder (as build.ts makes dist/plugin), Claude Code's
// marketplace for that plugin, and iroh's native module, which the build leaves out (build.ts). runtime.json names it
// <version>-<commit>: versions repeat across commits.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBundle } from "../build.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const at = args.indexOf("--out");
const OUT = path.resolve(at >= 0 ? args[at + 1] : path.join(ROOT, "dist", "mac", "runtime"));
const CACHE = path.join(ROOT, "dist", "mac", "cache");
const NODE_DIST = (process.env.AGENTBOOK_NODE_DIST_URL || "https://nodejs.org/dist/latest-v24.x").replace(/\/$/, "");

const git = (...a: string[]) => execFileSync("git", ["-C", ROOT, ...a], { encoding: "utf8" }).trim();
const version = JSON.parse(fs.readFileSync(path.join(ROOT, "plugin", ".claude-plugin", "plugin.json"), "utf8")).version as string;
const commit = git("rev-parse", "HEAD");
// Built from changes not committed yet: a name of its own each time, so the app takes it in place of the last.
const dirty = git("status", "--porcelain", "--", "plugin", "server", "web", "package.json", "package-lock.json") !== "";
const name = `${version}-${commit.slice(0, 7)}${dirty ? `-dev${Math.floor(Date.now() / 1000)}` : ""}`;

async function fetchText(url: string) {
  const r = await fetch(url, { signal: AbortSignal.timeout(30e3) });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.text();
}
// Node's archive for darwin-arm64, from the cache when its checksum is still the one listed.
async function nodeArchive(): Promise<{ file: string; node: string }> {
  const sums = await fetchText(`${NODE_DIST}/SHASUMS256.txt`);
  const entry = sums
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .find((s) => /^node-v24\.\d+\.\d+-darwin-arm64\.tar\.gz$/.test(s[1] || ""));
  if (!entry) throw new Error(`${NODE_DIST} lists no Node 24 for darwin-arm64.`);
  const [sum, archive] = entry;
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, archive);
  const ok = () => fs.existsSync(file) && crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") === sum.toLowerCase();
  if (!ok()) {
    console.log(`Downloading ${archive}…`);
    const r = await fetch(`${NODE_DIST}/${archive}`, { signal: AbortSignal.timeout(600e3) });
    if (!r.ok) throw new Error(`${NODE_DIST}/${archive}: ${r.status}`);
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    if (!ok()) throw new Error(`${archive} doesn't match its checksum in ${NODE_DIST}/SHASUMS256.txt.`);
  }
  return { file, node: archive.replace(/^node-(v[\d.]+)-.*$/, "$1") };
}

const t = Date.now();
fs.rmSync(OUT, { recursive: true, force: true });
const market = path.join(OUT, "agentbook");
const plugin = path.join(market, "plugin");
fs.mkdirSync(path.join(market, ".claude-plugin"), { recursive: true });
fs.cpSync(path.join(ROOT, ".claude-plugin", "marketplace.json"), path.join(market, ".claude-plugin", "marketplace.json"));
fs.cpSync(path.join(ROOT, "plugin"), plugin, { recursive: true, filter: (p) => ![".DS_Store", "node_modules", "agentbook.mjs"].includes(path.basename(p)) });
await buildBundle({ out: path.join(plugin, "agentbook.mjs") });

// iroh and its build for this platform, where the bundle's import finds them (plugin/shared/iroh.ts).
const need = createRequire(path.join(ROOT, "package.json"));
for (const pkg of ["@number0/iroh", "@number0/iroh-darwin-arm64"]) {
  const from = path.dirname(need.resolve(`${pkg}/package.json`));
  fs.cpSync(from, path.join(market, "node_modules", pkg), { recursive: true, dereference: true });
}

const { file, node } = await nodeArchive();
const nodeDir = path.join(OUT, "node");
fs.mkdirSync(nodeDir, { recursive: true });
const top = path.basename(file, ".tar.gz");
execFileSync("tar", ["-xzf", file, "-C", nodeDir, "--strip-components=1", `${top}/bin/node`, `${top}/LICENSE`]);
const said = execFileSync(path.join(nodeDir, "bin", "node"), ["-v"], { encoding: "utf8" }).trim();
if (said !== node) throw new Error(`The Node in ${path.basename(file)} says ${said}.`);

fs.writeFileSync(path.join(OUT, "runtime.json"), JSON.stringify({ name, version, commit, node }, null, 2) + "\n");
const size = Number(execFileSync("du", ["-sk", OUT], { encoding: "utf8" }).split(/\s/)[0]) * 1024;
console.log(`${path.relative(process.cwd(), OUT)}: agentbook ${name}, Node ${node}, ${(size / 1048576).toFixed(0)} MB in ${((Date.now() - t) / 1000).toFixed(0)} s`);
