// What a test leaves running is stopped once it ends (harness-reap.ts): the processes that name one of its temp folders,
// however they were started, as the CLI starts itself again detached (cli/reload.ts) with its data folder in its
// environment. Those ran on for days.
// Run: node test/stray-processes.ts

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { leftovers, stopLeftovers } from "./harness-reap.ts";
import "./harness-tmp.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function goneWithin(pid: number, ms: number) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (!alive(pid)) return true;
  return !alive(pid);
}
// A process started as the CLI starts itself again: detached, in a group of its own, out of the test's tree.
const started: ChildProcess[] = [];
function detached(env: NodeJS.ProcessEnv, code = "setInterval(() => {}, 1e3)") {
  const child = spawn(process.execPath, ["-e", code], { detached: true, stdio: "ignore", env: { PATH: process.env.PATH, ...env } });
  child.unref();
  started.push(child);
  return child.pid as number;
}

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-strays-"));
try {
  const inEnv = detached({ AGENTBOOK_HOME: path.join(DIR, "data") });
  // macOS's temp folder, as a process that resolved it names it.
  const real = fs.realpathSync(DIR);
  const asReal = detached({ HOME: real === DIR ? DIR : real });
  // Another folder whose name only starts with this one's.
  const longer = detached({ HOME: `${DIR}x` });
  const stubborn = detached({ AGENTBOOK_HOME: DIR }, "process.on('SIGTERM', () => {}); setInterval(() => {}, 1e3)");
  await sleep(300);

  const found = leftovers([DIR]);
  check([inEnv, asReal, stubborn].every((p) => found.includes(p)), `finds what names the folder in its environment, as /var or /private/var (${found.join(" ")})`);
  check(!found.includes(longer) && !found.includes(process.pid), "and not a longer folder's, or this process");

  const t = Date.now();
  const stopped = await stopLeftovers([DIR], { settleMs: 200, graceMs: 1500 });
  check(stopped.length === 3 && stopped.every((l) => l.command.includes("setInterval")), `stops them, and says what they were (${stopped.map((l) => l.pid).join(" ")})`);
  // Children of this process here, so gone once it has collected them.
  const all = await Promise.all([inEnv, asReal, stubborn].map((p) => goneWithin(p, 1000)));
  check(all.every(Boolean), `one that ignores SIGTERM too, with SIGKILL (${Date.now() - t} ms)`);
  check(alive(longer), "the longer folder's runs on");
  process.kill(longer, "SIGKILL");

  // A test run on its own, which starts one as the CLI would and ends: harness-tmp.ts has it stopped once it's gone.
  const script = path.join(DIR, "a-test.ts");
  fs.writeFileSync(
    script,
    `import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-strays-inner-"));
const c = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e3)"], { detached: true, stdio: "ignore", env: { AGENTBOOK_HOME: home } });
c.unref();
console.log(c.pid);
`,
  );
  const env = { ...process.env };
  delete env.AGENTBOOK_TEST_TMP_LIST; // run on its own, not by test/all.ts
  delete env.AGENTBOOK_TEST_RUNNER;
  const r = spawnSync(process.execPath, ["--import", pathToFileURL(path.join(TEST, "harness-tmp.ts")).href, script], { env, encoding: "utf8", timeout: 20e3 });
  const inner = Number(r.stdout.trim());
  check(r.status === 0 && inner > 0, `a test run on its own ends as it did (${r.status} ${r.stderr.trim()})`);
  check(inner > 0 && (await goneWithin(inner, 10e3)), "and what it left running is stopped after it");
} finally {
  for (const c of started) if (c.pid && alive(c.pid)) process.kill(c.pid, "SIGKILL");
}

console.log(failures ? `\n${failures} checks failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
