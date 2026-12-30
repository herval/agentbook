// The agentbook that an app of agentbook's carries: agentbook for Mac (scripts/mac-runtime.ts) and the app for Windows
// and Linux (scripts/desktop-runtime.ts). One version's folder, as plugin/lib/mac-runtime.ts says it, which the app
// copies into ~/.agentbook/runtime/<name>/ and runs from there.
//
// In it: Node 24 for the platform (the newest 24.x, its archive checked against nodejs.org's SHASUMS256 and kept in
// dist/cache), the one-file build in a plugin folder (as build.ts makes dist/plugin), Claude Code's marketplace for that
// plugin, and iroh's native module, which the build leaves out (build.ts). runtime.json names it <version>-<commit>:
// versions repeat across commits. `build` counts main's commits, which says whether an alpha release (scripts/alpha.ts,
// this without Node and iroh) is newer. A platform that isn't this machine's is made the same way: nothing in it is
// compiled here.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBundle } from "../build.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CACHE = path.join(ROOT, "dist", "cache");
const NODE_DIST = (process.env.AGENTBOOK_NODE_DIST_URL || "https://nodejs.org/dist/latest-v24.x").replace(/\/$/, "");
// What iroh's build for each is called. Node's own for Linux are glibc's too.
const IROH = { "darwin-arm64": "@number0/iroh-darwin-arm64", "linux-x64": "@number0/iroh-linux-x64-gnu", "linux-arm64": "@number0/iroh-linux-arm64-gnu" };
export type RuntimePlatform = keyof typeof IROH;
export const RUNTIME_PLATFORMS = Object.keys(IROH) as RuntimePlatform[];

async function fetched(url: string, ms: number) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r;
}
// A file from the cache while it's still what `good` says, else downloaded again.
async function kept(name: string, url: string, good: (data: Buffer) => boolean): Promise<string> {
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, name);
  if (fs.existsSync(file) && good(fs.readFileSync(file))) return file;
  console.log(`Downloading ${name}…`);
  const data = Buffer.from(await (await fetched(url, 600e3)).arrayBuffer());
  if (!good(data)) throw new Error(`${name} doesn't match its checksum.`);
  fs.writeFileSync(file, data);
  return file;
}
async function nodeArchive(platform: RuntimePlatform): Promise<{ file: string; node: string }> {
  const sums = await (await fetched(`${NODE_DIST}/SHASUMS256.txt`, 30e3)).text();
  const entry = sums
    .split("\n")
    .map((l) => l.trim().split(/\s+/))
    .find((s) => new RegExp(`^node-v24\\.\\d+\\.\\d+-${platform}\\.tar\\.gz$`).test(s[1] || ""));
  if (!entry) throw new Error(`${NODE_DIST} lists no Node 24 for ${platform}.`);
  const [sum, archive] = entry;
  const file = await kept(archive, `${NODE_DIST}/${archive}`, (d) => crypto.createHash("sha256").update(d).digest("hex") === sum.toLowerCase());
  return { file, node: archive.replace(/^node-(v[\d.]+)-.*$/, "$1") };
}
// iroh and its build for the platform, where the bundle's import finds them (plugin/shared/iroh.ts). npm installs only
// this machine's: another's comes from the registry, checked against package-lock.json.
async function iroh(platform: RuntimePlatform, into: string) {
  const need = createRequire(path.join(ROOT, "package.json"));
  const copy = (pkg: string) => fs.cpSync(path.dirname(need.resolve(`${pkg}/package.json`)), path.join(into, pkg), { recursive: true, dereference: true });
  copy("@number0/iroh");
  const pkg = IROH[platform];
  try {
    return copy(pkg);
  } catch {}
  const lock = JSON.parse(fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8")).packages[`node_modules/${pkg}`] as { resolved: string; integrity: string } | undefined;
  if (!lock) throw new Error(`package-lock.json has no ${pkg}.`);
  const [algorithm, hash] = lock.integrity.split(/-(.*)/s);
  const file = await kept(path.basename(lock.resolved), lock.resolved, (d) => crypto.createHash(algorithm).update(d).digest("base64") === hash);
  fs.mkdirSync(path.join(into, pkg), { recursive: true });
  execFileSync("tar", ["-xzf", file, "-C", path.join(into, pkg), "--strip-components=1"]);
}

// What's checked out here. `build`, how many commits it has, isn't said of changes nobody committed, which come after no
// commit on main.
export function checkedOut(): { version: string; commit: string; build: number | null; name: string } {
  const git = (...a: string[]) => execFileSync("git", ["-C", ROOT, ...a], { encoding: "utf8" }).trim();
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, "plugin", ".claude-plugin", "plugin.json"), "utf8")).version as string;
  const commit = git("rev-parse", "HEAD");
  // Built from changes not committed yet: a name of its own each time, so the app takes it in place of the last.
  const dirty = git("status", "--porcelain", "--", "plugin", "server", "web", "package.json", "package-lock.json") !== "";
  if (!dirty && git("rev-parse", "--is-shallow-repository") === "true") throw new Error("This clone hasn't all of main's commits, which number the build: git fetch --unshallow (fetch-depth: 0 on GitHub's machines).");
  return { version, commit, build: dirty ? null : Number(git("rev-list", "--count", "HEAD")), name: `${version}-${commit.slice(0, 7)}${dirty ? `-dev${Math.floor(Date.now() / 1000)}` : ""}` };
}
// agentbook's part of it, which is the same on every platform: the build in its plugin folder and the marketplace, in
// `out`/agentbook, and what starts it on Linux.
export async function makeAgentbook(out: string) {
  const market = path.join(out, "agentbook");
  const plugin = path.join(market, "plugin");
  fs.mkdirSync(path.join(market, ".claude-plugin"), { recursive: true });
  fs.cpSync(path.join(ROOT, ".claude-plugin", "marketplace.json"), path.join(market, ".claude-plugin", "marketplace.json"));
  fs.cpSync(path.join(ROOT, "plugin"), plugin, { recursive: true, filter: (p) => ![".DS_Store", "node_modules", "agentbook.mjs"].includes(path.basename(p)) });
  await buildBundle({ out: path.join(plugin, "agentbook.mjs") });
  // As a login shell would run it, for an app that isn't started from one. (On a Mac the app's own Run.swift does that.)
  for (const f of ["run", "run.mjs"]) fs.copyFileSync(path.join(ROOT, "desktop", "runtime", f), path.join(out, f));
  fs.chmodSync(path.join(out, "run"), 0o755);
}
// The iroh this checkout has, which is what it needs.
export const irohVersion = (): string => JSON.parse(fs.readFileSync(createRequire(path.join(ROOT, "package.json")).resolve("@number0/iroh/package.json"), "utf8")).version;

export async function makeRuntime({ out, platform }: { out: string; platform: RuntimePlatform }): Promise<{ name: string; version: string; node: string }> {
  const t = Date.now();
  const { version, commit, build, name } = checkedOut();
  fs.rmSync(out, { recursive: true, force: true });
  await makeAgentbook(out);
  await iroh(platform, path.join(out, "agentbook", "node_modules"));

  const { file, node } = await nodeArchive(platform);
  const nodeDir = path.join(out, "node");
  fs.mkdirSync(nodeDir, { recursive: true });
  const top = path.basename(file, ".tar.gz");
  execFileSync("tar", ["-xzf", file, "-C", nodeDir, "--strip-components=1", `${top}/bin/node`, `${top}/LICENSE`]);
  if (platform === `${process.platform}-${process.arch}`) {
    const said = execFileSync(path.join(nodeDir, "bin", "node"), ["-v"], { encoding: "utf8" }).trim();
    if (said !== node) throw new Error(`The Node in ${path.basename(file)} says ${said}.`);
  }
  fs.writeFileSync(path.join(out, "runtime.json"), JSON.stringify({ name, version, commit, ...(build ? { build } : {}), node }, null, 2) + "\n");
  const size = Number(execFileSync("du", ["-sk", out], { encoding: "utf8" }).split(/\s/)[0]) * 1024;
  console.log(`${path.relative(process.cwd(), out)}: agentbook ${name}, Node ${node} for ${platform}, ${(size / 1048576).toFixed(0)} MB in ${((Date.now() - t) / 1000).toFixed(0)} s`);
  return { name, version, node };
}
