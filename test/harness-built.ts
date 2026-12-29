// What agentbook in a test is started with, made once into the system's temp folder and used by every test after: its
// page, and agentbook-cli as one file. spawnAgentbook (harness.ts) has them made before it starts one: many tests wait
// five seconds for it to answer, and on CI, where the first four start at once with neither there, making them took
// longer. accounts.ts, the first of them all, gave up on its first try in every run.

import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { packageAt } from "../server/web-assets.ts";

// The page built (build.ts --web) into the system's temp folder, named by when web/, the code it shares and what builds
// it last changed, and by when the packages in it were installed: made by the first test that needs it, and used by the
// rest. Always from this checkout: a test's copy of it (test/plugin-copy.ts) has the same page, and may not have build.ts.
export function builtWeb(from = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..")): string {
  const newest = (dir: string): number => fs.readdirSync(dir, { withFileTypes: true }).reduce((n, e) => (e.name === "node_modules" ? n : Math.max(n, e.isDirectory() ? newest(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).mtimeMs)), 0);
  const changed = (p: string): number => fs.statSync(p, { throwIfNoEntry: false })?.mtimeMs || 0;
  const at = Math.round(Math.max(newest(path.join(from, "web")), newest(path.join(from, "plugin", "shared")), changed(path.join(from, "server", "web-assets.ts")), changed(path.join(from, "build.ts"))));
  // Apart from `at`: worktrees share the packages of the checkout they're in, and each has a page of its own.
  const packages = Math.round(changed(packageAt(".package-lock.json", from)));
  const dir = path.join(fs.realpathSync(os.tmpdir()), `agentbook-test-web-${at}-${packages}`);
  if (fs.existsSync(path.join(dir, "index.html"))) return used(dir);
  const tmp = `${dir}.${process.pid}`;
  const r = spawnSync(process.execPath, [path.join(from, "build.ts"), "--web", tmp], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`couldn't build the page: ${r.stderr}`);
  try {
    fs.renameSync(tmp, dir);
    dropStale(dir, "agentbook-test-web-");
  } catch {
    fs.rmSync(tmp, { recursive: true, force: true }); // another test made it first
  }
  return dir;
}

// Every change to what's built makes a new one, and the one before is only used again by the tests of a checkout that
// hasn't moved on, if any: each is touched as it's used, and as a new one is made, those no test used for a day go.
const DAY_MS = 24 * 3600e3;
function used(p: string): string {
  const now = new Date();
  try {
    fs.utimesSync(p, now, now);
  } catch {}
  return p;
}
function dropStale(made: string, prefix: string) {
  const tmp = path.dirname(made);
  for (const name of fs.readdirSync(tmp)) {
    const p = path.join(tmp, name);
    if (!name.startsWith(prefix) || p === made) continue;
    try {
      if (Date.now() - fs.statSync(p).mtimeMs > DAY_MS) fs.rmSync(p, { recursive: true, force: true });
    } catch {}
  }
}

// The plugin, agentbook-cli and their manifests as server/cli-bundle.ts hands them out, packed once into the system's
// temp folder for each copy of agentbook as its files are (a folder's time changes with what's added or taken out of
// it), as the page is, and copied into each server's data. Packing it at every start was a quarter of one.
const BUNDLED = [".claude-plugin", "plugin", "bin/agentbook-cli", "package.json", "build.ts"];
export function builtBundle(root: string): string | null {
  const newest = (p: string): number => {
    const st = fs.statSync(p);
    return st.isDirectory() ? fs.readdirSync(p).reduce((n, e) => (e === "node_modules" || e === ".DS_Store" ? n : Math.max(n, newest(path.join(p, e)))), st.mtimeMs) : st.mtimeMs;
  };
  try {
    const at = Math.round(Math.max(...BUNDLED.map((p) => newest(path.join(root, p)))));
    const key = crypto.createHash("sha1").update(`${fs.realpathSync(root)}\n${at}`).digest("hex").slice(0, 16);
    const file = path.join(fs.realpathSync(os.tmpdir()), `agentbook-test-cli-bundle-${key}.tgz`);
    if (fs.existsSync(file)) return used(file);
    const tmp = `${file}.${process.pid}`;
    if (spawnSync(process.execPath, ["build.ts", "--cli-archive", tmp], { cwd: root }).status !== 0) {
      fs.rmSync(tmp, { force: true });
      return null;
    }
    fs.renameSync(tmp, file);
    dropStale(file, "agentbook-test-cli-bundle-");
    return file;
  } catch {
    return null; // a copy without one of them, as tar would have refused it
  }
}
