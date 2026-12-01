// What a test left running, stopped once it's done: every process that still names one of the folders the test made
// in the temp folder (harness-tmp.ts), in its arguments or its environment (AGENTBOOK_HOME, HOME, CLAUDE_CONFIG_DIR).
// spawnTied and spawnAgentbook stop what a test starts, but not what that starts detached in turn, on purpose, to
// outlive its parent: the CLI starting itself again (cli/reload.ts, cli/update.ts), a terminal's shell
// (cli/terminals.ts), a sign-in helper. Those ran on for days, a dozen at a time, holding ports and memory. Each one
// names its test's folder, since its data is there, and nothing outside the test does, so that's how they're found,
// however they were started.
//
// test/all.ts stops a test's leftovers as the test exits. A test run on its own (or stopped by a signal) starts this
// file detached as it ends, to do the same once it's gone (reapLater). The folders reach it in base64, and ps runs with
// an environment of its own, so that neither names them itself.

import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

export type Leftover = { pid: number; command: string };
const PS_ENV = { PATH: "/bin:/usr/bin" };

// /var/folders/... is /private/var/folders/... on macOS, and a process may name either.
function spellings(dir: string): string[] {
  const all = new Set([dir]);
  if (dir.startsWith("/private/")) all.add(dir.slice("/private".length));
  else if (/^\/(var|tmp)\//.test(dir)) all.add(`/private${dir}`);
  try {
    all.add(fs.realpathSync(dir));
  } catch {} // removed already: it's still named the same way
  return [...all];
}

// A folder named in text: followed by the end, a separator or a quote, not more of a longer name.
function names(text: string, dir: string): boolean {
  for (let i = text.indexOf(dir); i !== -1; i = text.indexOf(dir, i + 1)) {
    const next = text[i + dir.length];
    if (next === undefined || !/[\w.-]/.test(next)) return true;
  }
  return false;
}

// Every process of this user, with its arguments and environment as one piece of text.
function processes(): Map<number, string> {
  const all = new Map<number, string>();
  if (fs.existsSync("/proc/self/environ")) {
    for (const p of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(p)) continue;
      try {
        all.set(Number(p), `${fs.readFileSync(`/proc/${p}/cmdline`, "utf8")}\0${fs.readFileSync(`/proc/${p}/environ`, "utf8")}`);
      } catch {} // gone, or another user's
    }
    return all;
  }
  // -E: the environment after the arguments, for this user's processes.
  const out = execFileSync("ps", ["-A", "-E", "-ww", "-o", "pid=,command="], { encoding: "utf8", maxBuffer: 256 << 20, env: PS_ENV });
  for (const line of out.split("\n")) {
    const m = /^\s*(\d+) (.*)$/.exec(line);
    if (m) all.set(Number(m[1]), m[2]);
  }
  return all;
}

export function leftovers(dirs: string[], spare: number[] = []): number[] {
  const wanted = dirs.flatMap(spellings);
  if (!wanted.length) return [];
  const skip = new Set([process.pid, ...spare]);
  return [...processes()].filter(([pid, text]) => !skip.has(pid) && wanted.some((d) => names(text, d))).map(([pid]) => pid);
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};
const signal = (pids: number[], sig: NodeJS.Signals) => {
  for (const pid of pids)
    try {
      process.kill(pid, sig);
    } catch {}
};
async function gone(pids: number[], ms: number): Promise<number[]> {
  const end = Date.now() + ms;
  let left = pids.filter(alive);
  while (left.length && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 100));
    left = left.filter(alive);
  }
  return left;
}

// The test's processes still there `settleMs` after it ended (what it started with spawnTied is stopping already) are
// sent SIGTERM, and whatever names its folders 5 s later, SIGKILL. -> those that had to be stopped
export async function stopLeftovers(dirs: string[], { spare = [] as number[], settleMs = 2000, graceMs = 5000 } = {}): Promise<Leftover[]> {
  const first = leftovers(dirs, spare);
  if (!first.length) return [];
  const stuck = await gone(first, settleMs);
  const stopped = describe(stuck);
  signal(stuck, "SIGTERM");
  await gone(stuck, graceMs);
  // Looked for again: a pid may have been reused, and one may have started another as it stopped.
  signal(leftovers(dirs, spare), "SIGKILL");
  return stopped;
}

function describe(pids: number[]): Leftover[] {
  if (!pids.length) return [];
  let out = "";
  try {
    out = execFileSync("ps", ["-ww", "-o", "pid=,command=", "-p", pids.join(",")], { encoding: "utf8", env: PS_ENV });
  } catch {} // all gone just now
  const said = new Map(out.split("\n").flatMap((l) => {
    const m = /^\s*(\d+) (.*)$/.exec(l);
    return m ? [[Number(m[1]), m[2].slice(0, 200)] as const] : [];
  }));
  return pids.map((pid) => ({ pid, command: said.get(pid) ?? "" }));
}

// From a test as it ends: its leftovers stopped once it's gone, by a process of its own that outlives it.
export function reapLater(dirs: string[]) {
  if (!dirs.length) return;
  const arg = Buffer.from(JSON.stringify({ test: process.pid, dirs })).toString("base64");
  spawn(process.execPath, [fileURLToPath(import.meta.url), arg], { detached: true, stdio: "ignore", env: {} }).unref();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { test, dirs } = JSON.parse(Buffer.from(process.argv[2], "base64").toString()) as { test: number; dirs: string[] };
  await stopLeftovers(dirs, { spare: [test] });
}
