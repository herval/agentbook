// Alpha releases: the agentbook that one of agentbook's apps runs (../lib/mac-runtime.ts), kept at main's newest commit
// rather than at the version the app came with. On unless its person turns them off (Alpha releases in Settings ›
// Updates, or `agentbook-cli update releases`): update.ts decides when, and has what an update is; this has what's the
// app's own of it.
//
// Nobody here has the repo or the tools to build it, so GitHub's machines build each commit pushed to main
// (.github/workflows/alpha.yml, scripts/alpha.ts) and put it on one release that stays, `alpha`: alpha.json says what the
// newest is, and an archive has what a commit changes, the one-file build in the plugin's folder. Node and iroh are taken
// from a version that's here (`carrier`), linked rather than copied: those the app came with are signed with it, and a
// Mac's Node loads no iroh but that one. A commit that needs another iroh waits for the app to bring it.
//
// It goes in as one of the app's own does: a folder in ~/.agentbook/runtime, tried once, then `runtime use` from there
// (runtime.ts), which waits for agents, keeps the database, and goes back if the new one doesn't answer. The app itself,
// its window and its menu, is signed and isn't built here: that comes with a release.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanEnv, isVersion, olderVersion } from "../lib/common.ts";
import { RUNTIMES, runtimeInfo, runtimeState } from "../lib/mac-runtime.ts";
import type { Used } from "./runtime.ts";

const ALPHA_URL = () => (process.env.AGENTBOOK_ALPHA_URL || "https://github.com/herval/agentbook/releases/download/alpha").replace(/\/$/, "");
// What alpha.json says of the newest one. `build`: how many commits main had with it, which only grows.
export interface Alpha {
  version: string;
  commit: string;
  build: number;
  file: string;
  sha256: string;
  size: number;
  iroh: string;
}
const MOST = 200 << 20;
const failure = (message: string, { bad = false } = {}) => Object.assign(new Error(message), { bad });
const read = (file: string) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const irohOf = (dir: string): string | null => read(path.join(dir, "agentbook", "node_modules", "@number0", "iroh", "package.json"))?.version || null;

async function fetched(file: string, ms: number): Promise<Response> {
  const url = `${ALPHA_URL()}/${file}`;
  let r: Response;
  try {
    r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  } catch (e) {
    throw failure(`couldn't reach ${new URL(url).host}: ${e.cause?.code || e.message}`);
  }
  if (!r.ok) throw failure(`${new URL(url).host} said HTTP ${r.status} for ${file}`);
  return r;
}

const folders = () => {
  try {
    const top = fs.realpathSync(RUNTIMES);
    return fs.readdirSync(top).map((d) => path.join(top, d)).filter((d) => !path.basename(d).startsWith(".") && !fs.lstatSync(d).isSymbolicLink() && runtimeInfo(d));
  } catch {
    return [];
  }
};
// The version here that has this iroh, and of those the one with the newest Node: `from`, the one in use, unless the app
// has put in one with a newer Node since. Null where none has it.
function carrier(iroh: string, from: string): string | null {
  const node = (dir: string) => runtimeInfo(dir)?.node?.replace(/^v/, "") || "0";
  return [from, ...folders()].filter((d) => irohOf(d) === iroh).reduce<string | null>((best, d) => (best && !olderVersion(node(best), node(d)) ? best : d), null);
}

// Main's newest commit that's built, for the version in `dir` to go to.
export async function newestAlpha(dir: string): Promise<Alpha> {
  const a = (await (await fetched("alpha.json", 20e3)).json().catch(() => null)) as Alpha | null;
  if (!a || !isVersion(a.version) || !/^[0-9a-f]{40}$/.test(a.commit) || !Number.isSafeInteger(a.build) || !/^agentbook-[\w.-]+\.tar\.gz$/.test(a.file) || !/^[0-9a-f]{64}$/.test(a.sha256) || !(a.size > 0 && a.size < MOST)) throw failure("alpha.json doesn't say what the newest alpha release is");
  if (!carrier(a.iroh, dir)) throw failure(`main's ${a.commit.slice(0, 7)} needs iroh ${a.iroh}, which comes with the app's next release`);
  return a;
}

// `from` at `to` too: the same file under both names, so a commit takes no room for the Node it shares with the others.
function share(from: string, to: string) {
  if (fs.statSync(from).isDirectory()) {
    fs.mkdirSync(to, { recursive: true });
    for (const f of fs.readdirSync(from)) share(path.join(from, f), path.join(to, f));
    return;
  }
  try {
    fs.linkSync(from, to);
  } catch {
    fs.copyFileSync(from, to, fs.constants.COPYFILE_FICLONE);
  }
}
const inUse = () =>
  ["current", "previous"].map((l) => {
    try {
      return fs.realpathSync(path.join(RUNTIMES, l));
    } catch {
      return null;
    }
  });

// `a` in a folder of its own beside the version in `from`, whole or not at all. -> the folder
export async function putAlpha(a: Alpha, from: string, print: (line: string) => void): Promise<string> {
  const top = fs.realpathSync(RUNTIMES);
  const name = `${a.version}-${a.commit.slice(0, 7)}`;
  const dir = path.join(top, name);
  if (runtimeInfo(dir)?.commit === a.commit) return dir;
  const has = carrier(a.iroh, from) || from;
  print(`Downloading ${a.file} (${(a.size / 1048576).toFixed(0)} MB)…`);
  const data = Buffer.from(await (await fetched(a.file, 600e3)).arrayBuffer());
  if (data.length !== a.size || crypto.createHash("sha256").update(data).digest("hex") !== a.sha256) throw failure(`${a.file} isn't what alpha.json says it is`);
  const tmp = path.join(top, `.${name}.${process.pid}`);
  try {
    const made = path.join(tmp, name);
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(made, { recursive: true });
    fs.writeFileSync(path.join(tmp, "archive"), data);
    const x = spawnSync("tar", ["-xzf", path.join(tmp, "archive"), "-C", made], { encoding: "utf8", timeout: 120e3 });
    if (x.status !== 0) throw failure(`couldn't unpack ${a.file}: ${(x.stderr || x.error?.message || "").trim()}`);
    share(path.join(has, "node"), path.join(made, "node"));
    share(path.join(has, "agentbook", "node_modules"), path.join(made, "agentbook", "node_modules"));
    fs.writeFileSync(path.join(made, "runtime.json"), JSON.stringify({ name, version: a.version, commit: a.commit, build: a.build, node: runtimeInfo(has)?.node, alpha: true }, null, 2) + "\n");
    fs.rmSync(dir, { recursive: true, force: true });
    fs.renameSync(made, dir);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  // One that came before it and never got its turn: main moved on while agents were busy, or the app brought it for its
  // Node alone.
  const keep = new Set([dir, from, ...inUse()]);
  for (const old of folders()) if (!keep.has(old) && (runtimeInfo(old)?.build || a.build) < a.build) fs.rmSync(old, { recursive: true, force: true });
  return dir;
}

const run = (dir: string, words: string[], timeout: number, env: NodeJS.ProcessEnv = {}) =>
  spawnSync(path.join(dir, "node", "bin", "node"), [path.join(dir, "agentbook", "plugin", "agentbook.mjs"), ...words], { encoding: "utf8", timeout, env: cleanEnv(env) });
const lastLine = (...texts: (string | undefined)[]) => texts.map((t) => (t || "").trim().split("\n").filter(Boolean).pop()).find(Boolean) || "";

// Run once with a data folder of its own before anything stops for it: it must say its version.
export function tryAlpha(dir: string, a: Alpha) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-alpha-try-"));
  try {
    const r = run(dir, ["--version"], 30e3, { AGENTBOOK_HOME: home });
    if (r.status === 0 && r.stdout.trim() === `agentbook-cli ${a.version}`) return;
    const lines = (r.stderr || "").trim().split("\n").filter(Boolean);
    const why = lines.findLast((l) => /error|needs Node|cannot|can't/i.test(l)) || lastLine(r.stderr, r.stdout, r.error?.message) || `exit ${r.status}`;
    fs.rmSync(dir, { recursive: true, force: true });
    throw failure(`main's ${a.commit.slice(0, 7)} doesn't start on this machine: ${why.trim().slice(0, 300)}`, { bad: true });
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

// It takes the running one's place, once no agent is mid-turn: `runtime use`, run from it.
export function useAlpha(dir: string, waitMs: number): Used {
  const r = run(dir, ["runtime", "use", "--json", "--wait", String(Math.round(waitMs / 1000))], waitMs + 240e3);
  let used: Used | null = null;
  try {
    used = JSON.parse(lastLine(r.stdout));
  } catch {}
  if (r.status === 0 && used?.state && used.state !== "bad") return used;
  // One it marked as one that doesn't start here. Anything else (the one before didn't stop) is worth another try.
  const bad = runtimeState().bad[path.basename(dir)];
  throw failure(used?.why || lastLine(r.stderr, r.stdout, r.error?.message) || `exit ${r.status}`, { bad: !!bad });
}
