// Imported for what it does: the folders this process makes right in the system's temp folder with fs.mkdtempSync (a
// test's HOME or BASE) are removed as it ends with every check passed (exit code 0). Otherwise (a check failed, it
// threw, or SIGINT, SIGTERM or SIGHUP stopped it when it doesn't handle them itself) they're kept for a look, for a
// day: the next test to start after that removes them. Tests make one at least each run, and kept them all: thousands
// piled up, tens of gigabytes. AGENTBOOK_TEST_KEEP_TMP=1 keeps them all, for good.
//
// A process killed outright (SIGKILL, as test/all.ts stops one that runs too long) does neither: with
// AGENTBOOK_TEST_TMP_LIST set, each folder's path is added to that file as soon as it's made, for whoever started the
// process to settle with settleListed().
//
// What the test left running that names those folders is stopped once it's gone (harness-reap.ts): by test/all.ts,
// which started it, or else by a process this starts as it ends.

import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import os from "node:os";
import path from "node:path";
import { reapLater } from "./harness-reap.ts";

const DAY_MS = 24 * 3600e3;
const made = new Set<string>();
const LIST = process.env.AGENTBOOK_TEST_TMP_LIST;
// test/all.ts, which stops what this left running (it has the list), unless it's gone first: Ctrl-C stops both.
const RUNNER = LIST ? Number(process.env.AGENTBOOK_TEST_RUNNER) || 0 : 0;
const runnerThere = () => {
  if (!RUNNER) return false;
  try {
    process.kill(RUNNER, 0);
    return true;
  } catch {
    return false;
  }
};
const KEEP_ALL = process.env.AGENTBOOK_TEST_KEEP_TMP === "1";
// The folders kept from failed runs, a line each: when, a tab, where.
const KEPT = path.join(os.tmpdir(), "agentbook-test-kept");

// Only folders right in the temp folder: one inside a test's own goes with it, and one elsewhere may be what a test
// was there to make.
function inTemp(dir: string): boolean {
  const parent = path.dirname(path.resolve(dir));
  const tmp = os.tmpdir();
  if (parent === tmp) return true;
  try {
    return fs.realpathSync(parent) === fs.realpathSync(tmp);
  } catch {
    return false;
  }
}

const mkdtempSync = fs.mkdtempSync as (...args: unknown[]) => string | Buffer;
Object.assign(fs, {
  mkdtempSync(...args: unknown[]) {
    const dir = mkdtempSync(...args);
    if (typeof dir === "string" && inTemp(dir)) {
      made.add(dir);
      if (LIST) fs.appendFileSync(LIST, `${dir}\n`);
    }
    return dir;
  },
});
syncBuiltinESMExports(); // for `import { mkdtempSync } from "node:fs"` too

function remove(dirs: Iterable<string>) {
  for (const dir of dirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    } catch {} // a server still writing into it: what's left is small
  }
}

function settle(dirs: string[], passed: boolean) {
  if (KEEP_ALL || !dirs.length) return;
  if (passed) return remove(dirs);
  fs.appendFileSync(KEPT, dirs.map((d) => `${Date.now()}\t${d}\n`).join(""));
}

// Those kept more than a day. Two tests starting at once may both do it, which only removes a folder twice; one
// failing just then may lose its line, and its folder stays.
function dropOldKept() {
  let lines: string[];
  try {
    lines = fs.readFileSync(KEPT, "utf8").split("\n").filter(Boolean);
  } catch {
    return;
  }
  const old = lines.filter((l) => Date.now() - Number(l.slice(0, l.indexOf("\t"))) > DAY_MS);
  if (!old.length) return;
  remove(old.map((l) => l.slice(l.indexOf("\t") + 1)));
  const rest = `${KEPT}.${process.pid}`;
  fs.writeFileSync(rest, lines.filter((l) => !old.includes(l)).map((l) => `${l}\n`).join(""));
  fs.renameSync(rest, KEPT);
}
try {
  dropOldKept();
} catch {}

process.on("exit", (code) => {
  if (!runnerThere()) reapLater([...made]);
  settle([...made], code === 0);
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  const onSignal = () => {
    if (process.listenerCount(signal) > 1) return; // the process handles it, and ends through "exit" above
    reapLater([...made]);
    settle([...made], false);
    made.clear();
    // Ended by the signal still, as a parent watching for it expects.
    process.removeListener(signal, onSignal);
    process.kill(process.pid, signal);
  };
  process.on(signal, onSignal);
}

// The folders a process listed in AGENTBOOK_TEST_TMP_LIST, once it's gone: removed if it passed, kept a day if not.
export function settleListed(list: string, passed: boolean) {
  settle(listed(list).filter((d) => fs.existsSync(d)), passed);
}
export function listed(list: string): string[] {
  try {
    return fs.readFileSync(list, "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
}
