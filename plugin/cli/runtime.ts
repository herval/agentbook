// `agentbook-cli runtime …`: the versions of agentbook that agentbook for Mac carries (../lib/mac-runtime.ts), and the
// app for Windows and Linux (desktop/), on Windows in WSL2's Linux. The app copies a version's folder into
// ~/.agentbook/runtime/ and runs this from that version, with its own Node. So does an alpha release (alpha.ts):
//
//   runtime use [--wait SECONDS] [--again] [--json]
//       Run this version. The one running stops for it at a moment no agent is mid-turn (waiting up to --wait, 600 by
//       default, else it says busy and changes nothing), with its database copied first. If this one doesn't answer
//       within a minute, the one that ran comes back with the database as it was, and this version is marked bad, so
//       it isn't tried again without --again. With nothing running, it starts as `agentbook webui --no-open` does
//       (`agentbook up` on a machine logged in to a page elsewhere). Then `current` is this version, `previous` the
//       one before, and the others that ran here before go, as do bad ones. One copied in and never run stays.
//       A bad one with nothing running (the Mac restarted, say) starts the last good one: `current`, else `previous`.
//       So does one that doesn't start then, and that one is bad from there on.
//
// runtime/state.json: { used: names of the versions that ran here, bad: { name: { why, at } } }. Kept apart from the
// folders, so a bad one the app copies in again is still bad.
//   runtime status [--json]
//       The versions here, and which one runs.
//
// What it says with --json, one object: { state, version, from?, why?, instead? }, `state` one of running (this version
// ran already), started, switched, busy, bad (`instead`: the version that runs in its place, if any does). A failure
// throws, as other commands do.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { CODE_ROOT } from "../shared/bundle.ts";
import { PORT, localFetch } from "../lib/common.ts";
import { MARKETPLACE, RUNTIMES, RUNTIME_STATE, runtimeInfo, runtimeOf, runtimeState } from "../lib/mac-runtime.ts";
import type { RuntimeState } from "../lib/mac-runtime.ts";
import { updateClaudePlugin } from "./claude-plugin.ts";
import { copyDatabase, health, logTail, restoreDatabase, startFrom, stopRunning, updating } from "./update.ts";

type Print = (line: string) => void;
export interface Used {
  state: "running" | "started" | "switched" | "busy" | "bad";
  version: string;
  from?: string;
  why?: string;
  instead?: string;
}

const real = (p: string) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
const linkAt = (name: "current" | "previous") => path.join(RUNTIMES, name);
const target = (name: "current" | "previous") => {
  try {
    return real(path.resolve(RUNTIMES, fs.readlinkSync(linkAt(name))));
  } catch {
    return null;
  }
};
// A link swapped whole: one renamed over the old, so nothing finds it missing in between.
function point(name: "current" | "previous", dir: string) {
  const tmp = `${linkAt(name)}.${process.pid}`;
  fs.rmSync(tmp, { force: true });
  fs.symlinkSync(path.basename(dir), tmp);
  fs.renameSync(tmp, linkAt(name));
}
function keepState(s: RuntimeState) {
  fs.writeFileSync(`${RUNTIME_STATE()}.tmp`, JSON.stringify(s, null, 2) + "\n");
  fs.renameSync(`${RUNTIME_STATE()}.tmp`, RUNTIME_STATE());
}
const badOf = (dir: string) => runtimeState().bad[path.basename(dir)] || null;
// `dir` is a bad one, for `why`, or isn't one after all.
function mark(dir: string, why: string | null) {
  const s = runtimeState();
  if (why) s.bad[path.basename(dir)] = { why, at: new Date().toISOString() };
  else delete s.bad[path.basename(dir)];
  keepState(s);
}
// The version folders here, by name.
function versions(): string[] {
  try {
    return fs
      .readdirSync(RUNTIMES, { withFileTypes: true })
      .filter((d) => d.isDirectory() && fs.existsSync(path.join(RUNTIMES, d.name, "runtime.json")))
      .map((d) => path.join(real(RUNTIMES), d.name));
  } catch {
    return [];
  }
}
// `here` is the one in use, `before` (what was current) the one to go back to. Others that ran here, and bad ones, go.
function settle(here: string, before: string | null) {
  point("current", here);
  if (before && before !== here) point("previous", before);
  const s = runtimeState();
  const name = path.basename(here);
  delete s.bad[name];
  s.used = [...s.used.filter((n) => n !== name), name];
  const keep = new Set([here, target("previous")]);
  for (const v of versions()) if (!keep.has(v) && (s.used.includes(path.basename(v)) || s.bad[path.basename(v)])) fs.rmSync(v, { recursive: true, force: true });
  const left = new Set(versions().map((v) => path.basename(v)));
  s.used = s.used.filter((n) => left.has(n));
  keepState(s);
}

// Whether an agent is mid-turn on the agentbook-cli running here, or null when none answers.
async function busy(): Promise<boolean | null> {
  try {
    const { res } = await localFetch(`http://127.0.0.1:${PORT}/api/status`, { signal: AbortSignal.timeout(5000) });
    return ((await res.json()) as { busy?: boolean }).busy === true;
  } catch {
    return null;
  }
}

// Start the code in `root` (a plugin folder) and wait for it to answer from there. Something else that got the port
// first (a session's hook started an agentbook-cli in the gap) is stopped, and this one started again.
async function comeUpAt(root: string, webui: boolean, ms: number): Promise<boolean> {
  startFrom(root, webui);
  let starts = 1;
  for (const until = Date.now() + ms; Date.now() < until; ) {
    await sleep(300);
    const h = await health();
    if (h?.data?.root && real(h.data.root) === root) return true;
    if (h?.data?.cli && starts < 4) {
      await stopRunning(5000);
      startFrom(root, webui);
      starts++;
    }
  }
  return false;
}

// Whether the code in `root` answers within `ms`.
async function answersFrom(root: string, ms: number): Promise<boolean> {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(300)) {
    const h = await health();
    if (h?.data?.root && real(h.data.root) === root) return true;
  }
  return false;
}
const silent = (ms: number) => `didn't answer within ${Math.round(ms / 1000)} seconds${logTail() ? `: ${logTail()}` : ""}`;

// Started the way the person would: its page here, unless this machine is logged in to one elsewhere.
async function startHere(print: Print) {
  const { runCommand } = await import("./commands.ts");
  try {
    await runCommand(["webui", "--no-open"], { print });
  } catch (e) {
    if (!/is logged in to/.test(e.message)) throw e;
    await runCommand(["up"], { print });
  }
}

// With nothing running, a bad version's place goes to the last good one: started by its own command, with its own Node,
// as the app started it before.
function startLastGood(version: string) {
  const good = (["current", "previous"] as const).map(target).find((dir) => dir && runtimeInfo(dir) && !badOf(dir));
  if (!good) return;
  if (target("current") !== good) {
    // `current` is bad too, or its folder is gone. Left there, it would be the one to go back to (settle).
    point("current", good);
    fs.rmSync(linkAt("previous"), { force: true });
  }
  const node = path.join(good, "node", "bin", "node");
  const r = spawnSync(fs.existsSync(node) ? node : process.execPath, [path.join(good, "agentbook", "plugin", "agentbook.mjs"), "runtime", "use", "--json", "--wait", "0"], { encoding: "utf8" });
  if (r.status === 0) return;
  const why = (r.stderr || r.stdout || r.error?.message || "").trim().split("\n").pop();
  throw new Error(`Neither agentbook ${version} nor ${runtimeInfo(good)?.version} starts here: ${why}`);
}

export async function useRuntime({ waitMs = 600e3, upMs = Number(process.env.AGENTBOOK_RUNTIME_UP_MS || 60e3), again = false, print = () => {} }: { waitMs?: number; upMs?: number; again?: boolean; print?: Print } = {}): Promise<Used> {
  const here = runtimeOf(CODE_ROOT);
  const info = here && runtimeInfo(here);
  if (!here || !info) throw new Error(`This agentbook isn't one the agentbook app carries (${CODE_ROOT} isn't in ${RUNTIMES}).`);
  const version = info.version;
  // What to call it where it's told apart from another: main's commits share versions.
  const called = info.alpha && info.commit ? `${version} (${info.commit.slice(0, 7)})` : version;
  const bad = badOf(here);
  const was = await health();
  if (bad && !again) {
    if (!was) startLastGood(version);
    const instead = (was || (await health()))?.data?.version;
    return { state: "bad", version, why: bad.why, ...(instead ? { instead } : {}) };
  }
  const root = real(CODE_ROOT);
  const before = target("current");
  const wasRoot = was?.data?.root ? real(was.data.root) : null;
  const from = was?.data?.version || undefined;
  // An alpha release is on its way in (alpha.ts, which runs this from the new version): the app, asking as it opens or
  // because nothing answered for a moment, waits for that.
  const other = updating();
  if (other && other.pid !== process.pid && other.pid !== process.ppid) return { state: "busy", version, ...(from ? { from } : {}) };
  if (was && wasRoot === root) {
    settle(here, before);
    return { state: "running", version };
  }
  const keepDatabase = () => {
    try {
      return copyDatabase();
    } catch (e) {
      print(`Couldn't keep a copy of the database first (${e.message}): going on without one.`);
      return false;
    }
  };
  if (!was) {
    // One to go back to, should this one not start. With none, the next try is the same again.
    const good = before && before !== here && runtimeInfo(before) && !badOf(before) ? before : null;
    if (!good) settle(here, before);
    const copied = !!good && keepDatabase();
    const failed = await startHere(print).then(() => null, (e: Error) => e);
    if (failed && !good) throw failed;
    // Its command waits 8 seconds. One slow to start has as long as one that takes another's place.
    if (failed && !(await answersFrom(root, upMs))) {
      const why = silent(upMs);
      await stopRunning(5000);
      if (copied) restoreDatabase();
      mark(here, why);
      try {
        startLastGood(version);
      } catch (e) {
        // Neither starts: that's not this version's doing.
        mark(here, null);
        throw e;
      }
      throw new Error(`agentbook ${called} ${why}. ${runtimeInfo(good)?.version} is running, and ${called} won't be tried again.`);
    }
    if (good) settle(here, before);
    updateClaudePlugin(MARKETPLACE, print);
    return { state: "started", version };
  }
  for (const until = Date.now() + waitMs; ; ) {
    const b = await busy();
    if (!b) break;
    if (Date.now() >= until) return { state: "busy", version, ...(from ? { from } : {}) };
    await sleep(2000);
  }
  const webui = !!was.data?.page;
  if (!(await stopRunning())) throw new Error(`The agentbook-cli running (${from || "unknown version"}) didn't stop.`);
  const copied = keepDatabase();
  if (await comeUpAt(root, webui, upMs)) {
    settle(here, before);
    updateClaudePlugin(MARKETPLACE, print);
    return { state: "switched", version, ...(from ? { from } : {}) };
  }
  const why = silent(upMs);
  await stopRunning(5000);
  if (copied) restoreDatabase();
  mark(here, why);
  const back = wasRoot && fs.existsSync(path.join(wasRoot, "cli", "main.mjs")) ? wasRoot : null;
  const came = back ? await comeUpAt(back, webui, upMs) : false;
  throw new Error(`agentbook ${called} ${why}. ${came ? `${from || "The one from before"} is running again` : "The one from before didn't start again: open the agentbook app"}, and ${called} won't be tried again.`);
}

export async function runtimeStatus() {
  const h = await health();
  const running = h?.data?.root ? runtimeOf(h.data.root) : null;
  const current = target("current");
  const previous = target("previous");
  return {
    runtimes: RUNTIMES,
    running: h?.data?.cli ? { version: h.data.version, root: h.data.root, ...(running ? { runtime: path.basename(running) } : {}) } : null,
    versions: versions().map((v) => ({ ...runtimeInfo(v), ...(v === current ? { current: true } : {}), ...(v === previous ? { previous: true } : {}), ...(badOf(v) ? { bad: badOf(v).why } : {}) })),
  };
}

const SAYS: Record<Used["state"], (u: Used) => string> = {
  running: (u) => `agentbook ${u.version} is running.`,
  started: (u) => `Started agentbook ${u.version}.`,
  switched: (u) => `agentbook ${u.version} is running${u.from ? `, in place of ${u.from}` : ""}.`,
  busy: (u) => `Agents are mid-turn: agentbook ${u.version} waits.`,
  bad: (u) => `agentbook ${u.version} didn't start here before (${u.why}).${u.instead ? ` ${u.instead} is running.` : ""} --again tries ${u.version} again.`,
};
export async function runtimeCommand(args: string[], { print = (s: string) => console.log(s) }: { print?: Print } = {}) {
  const json = args.includes("--json");
  const opt = (flag: string) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : null;
  };
  if (args[0] === "use") {
    const wait = opt("--wait");
    const u = await useRuntime({ ...(wait != null ? { waitMs: Number(wait) * 1000 } : {}), again: args.includes("--again"), print: json ? () => {} : print });
    return json ? JSON.stringify(u) : SAYS[u.state](u);
  }
  if (args[0] === "status" || !args[0]) {
    const s = await runtimeStatus();
    if (json) return JSON.stringify(s);
    const lines = s.versions.map((v) => `${v.name}  ${v.version}${v.current ? "  current" : ""}${v.previous ? "  previous" : ""}${v.bad ? `  bad: ${v.bad}` : ""}`);
    return [`${s.runtimes}:`, ...(lines.length ? lines : ["(none)"]), s.running ? `Running: ${s.running.version}${s.running.runtime ? ` (${s.running.runtime})` : ` from ${s.running.root}`}` : "Nothing running."].join("\n");
  }
  throw new Error("agentbook-cli runtime has: use [--wait SECONDS] [--again] [--json], status [--json].");
}
