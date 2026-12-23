#!/usr/bin/env node
// agentbook-cli run from a checkout starts itself again when a commit there changes its code (plugin/cli/reload.ts):
// which files count, whose agentbook does it, the watch on a checkout of its own here (a commit to the page, one to
// the code while an agent is mid-turn, code that doesn't build, an agent that never stops), the check on code that
// doesn't build or start, and a successor that waits for the process it replaces.
// Run: node test/reload.ts

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkCode, DEFAULT_WAIT_MS, reloadsFrom, runs, watchCheckout } from "../plugin/cli/reload.ts";
import { missingPackages } from "../plugin/cli/packages.ts";
import { freePort } from "./harness-ports.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean | Promise<boolean>, ms = 5000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await cond()) return true;
  return await cond();
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-reload-test-"));

// ---------- which files are its code ----------
check(["plugin/cli/daemon.ts", "plugin/shared/store.ts", "server/main.ts", "package.json", "package-lock.json"].every(runs), "the CLI's code, the server's and the packages are code it runs");
check(!["web/app.tsx", "test/smoke.ts", "docs/plan.md", "plugin/skills/agentbook/SKILL.md", "README.md", "mockups/a.html"].some(runs), "the page, tests, docs and Markdown aren't");

// ---------- the watch, on a checkout of its own ----------
const repo = path.join(tmp, "repo");
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
};
const git = (...args: string[]) => {
  const r = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};
const commit = (file: string, text: string) => {
  write(file, text);
  git("add", "-A");
  git("commit", "-q", "-m", `change ${file}`);
  return git("rev-parse", "HEAD");
};
fs.mkdirSync(repo, { recursive: true });
git("init", "-q", "-b", "main");
write("server/main.ts", "export const a = 1;\n");
write("plugin/cli/a.ts", "export const b = 1;\n");
write("web/app.tsx", "export const c = 1;\n");
git("add", "-A");
git("commit", "-q", "-m", "first");
const own = path.join(os.homedir(), ".agentbook");
check(reloadsFrom({ repo, home: own, env: {}, bundled: false }) === repo, "a checkout of its own reloads, as this one does");
git("config", "agentbook.install", "clone");
check(reloadsFrom({ repo, home: own, env: {}, bundled: false }) === null, "but not once it's marked as an install, which updates itself instead");
git("config", "--unset", "agentbook.install");

// ---------- whose agentbook ----------
// On the checkout above, not the one these tests run from: that one may be someone's install, marked as one.
check(reloadsFrom({ repo, home: path.join(os.homedir(), ".agentbook"), env: {}, bundled: false }) === repo, "the person's own agentbook, run from a checkout, does it");
check(reloadsFrom({ repo, home: path.join(tmp, "home"), env: {}, bundled: false }) === null, "one on a data folder of its own (a test's) doesn't");
check(reloadsFrom({ repo, home: path.join(tmp, "home"), env: { AGENTBOOK_RELOAD: "1" }, bundled: false }) === repo, "AGENTBOOK_RELOAD=1 turns it on for any");
check(reloadsFrom({ repo, home: path.join(os.homedir(), ".agentbook"), env: { AGENTBOOK_RELOAD: "0" }, bundled: false }) === null, "AGENTBOOK_RELOAD=0 turns it off");
check(reloadsFrom({ repo, home: path.join(os.homedir(), ".agentbook"), env: {}, bundled: true }) === null, "the one-file build never does");
check(reloadsFrom({ repo: tmp, home: path.join(os.homedir(), ".agentbook"), env: {}, bundled: false }) === null, "nor code that isn't a checkout of agentbook");

function watcher({ busy = () => false, check: checked = async () => null, waitMs = 60e3 }: { busy?: () => boolean; check?: (repo: string) => Promise<string | null>; waitMs?: number } = {}) {
  const seen = { restarts: 0, lines: [] as string[] };
  const w = watchCheckout({ repo, busy, check: checked, restart: () => seen.restarts++, log: (l) => seen.lines.push(l), settleMs: 100, retryMs: 100, waitMs });
  return { ...seen, w, get restarts() { return seen.restarts; }, get lines() { return seen.lines; } };
}

{
  let busy = true;
  const s = watcher({ busy: () => busy });
  check(!!s.w && /starts again by itself when a commit there changes its code/.test(s.lines.join("\n")), "it says it watches, and from which commit");
  commit("web/app.tsx", "export const c = 2;\n");
  await sleep(600);
  check(s.restarts === 0, "a commit to the page only: it doesn't start again (the server builds the page again itself)");
  const to = commit("plugin/cli/a.ts", "export const b = 2;\n");
  await sleep(600);
  check(s.restarts === 0, "a commit to its code while an agent is mid-turn: it waits");
  busy = false;
  check(await until(() => s.restarts === 1), "once no agent is mid-turn, it starts again");
  check(s.lines.some((l) => l.includes(`${to.slice(0, 7)} changed its code (1 file since`)), "and says on which commit, and how much changed");
  commit("server/main.ts", "export const a = 2;\n");
  await sleep(600);
  check(s.restarts === 1, "it starts again once: what comes after is the next one's");
}
{
  let why: string | null = "it doesn't build: Expected \";\" (server/main.ts:1)";
  const s = watcher({ check: async () => why });
  const bad = commit("server/main.ts", "export const a = ;\n");
  check(await until(() => s.lines.some((l) => /can't start again on it/.test(l))), "code that doesn't build: it says so in its log, and why");
  check(s.restarts === 0 && s.lines.some((l) => l.includes(bad.slice(0, 7)) && l.includes("server/main.ts:1")), "and goes on running what it runs");
  why = null;
  commit("server/main.ts", "export const a = 3;\n");
  check(await until(() => s.restarts === 1), "the next commit, whose code builds, starts it again");
}
{
  const s = watcher({ busy: () => true, waitMs: 500 });
  commit("plugin/cli/a.ts", "export const b = 3;\n");
  await sleep(300);
  check(s.restarts === 0, "with agents always at work, it waits a while");
  check(await until(() => s.restarts === 1, 3000), "but not longer than its wait: then it starts again anyway");
}
check(DEFAULT_WAIT_MS === 30e3, "busy-wait cap defaults to 30 seconds");
{
  // Even when retryMs exceeds waitMs, the retry clamps to the remaining wait rather than overshooting.
  const s = watchCheckout({ repo, busy: () => true, check: async () => null, restart: () => restarted++, log: () => {}, settleMs: 100, retryMs: 5000, waitMs: 350 });
  let restarted = 0;
  const t0 = Date.now();
  commit("plugin/cli/a.ts", "export const b = 35;\n");
  check(await until(() => restarted === 1, 2000) && Date.now() - t0 < 1500, "busy-wait retry clamps to waitMs without overshooting by retryMs");
  s?.close();
}
{
  // A commit landing while its code is checked: checked again, and started once.
  let checks = 0;
  const s = watcher({ check: async () => (checks++, await sleep(600), null) });
  commit("server/main.ts", "export const a = 4;\n");
  await sleep(300);
  const last = commit("web/app.tsx", "export const c = 3;\n");
  check(await until(() => s.restarts >= 1, 4000) && checks === 2, `a commit landing while it checks: it checks the new one too, then starts again (checked ${checks} times)`);
  await sleep(800);
  check(s.restarts === 1 && s.lines.some((l) => l.includes(last.slice(0, 7))), "once, on the newest commit");
}
{
  const s = watcher();
  git("checkout", "-q", "-b", "other", "HEAD~2");
  check(await until(() => s.restarts === 1), "another branch checked out, whose code differs: it starts again");
  git("checkout", "-q", "main");
}
{
  // Its ref is a file in a folder of its own, refs/heads/feature.
  const s = watcher();
  git("checkout", "-q", "-b", "feature/x");
  await sleep(600);
  commit("plugin/cli/a.ts", "export const b = 4;\n");
  check(await until(() => s.restarts === 1), "a commit on a branch whose name has a slash (feature/x): it starts again");
  git("checkout", "-q", "main");
}

// ---------- package changes in a running checkout ----------
{
  const npm = path.join(tmp, "npm");
  const previous = process.env.AGENTBOOK_NPM;
  const trace = path.join(repo, "node_modules/trace");
  const events = () => fs.existsSync(trace) ? fs.readFileSync(trace, "utf8").trim().split("\n") : [];
  const lock = (version: string) => JSON.stringify({ packages: { "": {}, "node_modules/widget": { version }, "node_modules/other-os": { version, optional: true } } });
  write(".gitignore", "node_modules/\n");
  write("web/main.tsx", 'import "widget";\n');
  write("build.ts", `
    import fs from "node:fs";
    fs.appendFileSync("node_modules/trace", "web\\n");
    if (process.argv[2] !== "--web" || fs.existsSync("node_modules/broken")) throw new Error("missing widget");
  `);
  write("package.json", '{"type":"module"}');
  commit("package-lock.json", lock("1.0.0"));
  fs.writeFileSync(npm, `#!/bin/sh
set -e
mkdir -p node_modules/widget
echo "$1" >> node_modules/trace
if [ -f node_modules/offline ]; then echo "offline" >&2; exit 1; fi
cp package-lock.json node_modules/.package-lock.json
echo '{}' > node_modules/widget/package.json
`, { mode: 0o755 });
  process.env.AGENTBOOK_NPM = npm;
  try {
    check(missingPackages(repo), "a source checkout without node_modules needs an install");
    write("node_modules/widget/package.json", "{}");
    write("node_modules/.package-lock.json", lock("1.0.0"));
    check(!missingPackages(repo), "an absent optional package for another OS doesn't require an install");
    const s = watcher({ check: async () => { fs.appendFileSync(trace, "cli\n"); return null; } });
    commit("package-lock.json", lock("2.0.0"));
    check(await until(() => s.restarts === 1) && events().join() === "install,web,cli", "a lockfile change installs packages and builds the page before checking the CLI and restarting");
    check(!missingPackages(repo) && git("status", "--porcelain") === "", "the checkout stays clean and the installed packages match");

    const failed = watcher();
    write("node_modules/offline", "");
    commit("package.json", '{"type":"module","description":"updated"}');
    check(await until(() => failed.lines.some((l) => l.includes("offline"))) && !failed.restarts, "a manifest-only change that fails npm install leaves the old daemon running");
    fs.unlinkSync(path.join(repo, "node_modules/offline"));
    write("node_modules/broken", "");
    commit("plugin/cli/a.ts", "export const b = 5;\n");
    check(await until(() => failed.lines.some((l) => l.includes("missing widget"))) && !failed.restarts, "a broken browser import holds the restart even after npm succeeds");
    fs.unlinkSync(path.join(repo, "node_modules/broken"));
    commit("plugin/cli/a.ts", "export const b = 6;\n");
    check(await until(() => failed.restarts === 1), "the next commit retries and hands over once the page builds");

    const clean = watcher();
    const count = events().length;
    commit("server/main.ts", "export const a = 5;\n");
    check(await until(() => clean.restarts === 1) && events().length === count, "current packages skip npm on a code-only change");
    write("node_modules/.package-lock.json", lock("1.0.0"));
    check(missingPackages(repo), "the previous version's packages are stale even if installed more recently than the pull");
    const stale = watcher();
    commit("server/main.ts", "export const a = 6;\n");
    check(await until(() => stale.restarts === 1) && !missingPackages(repo) && events().slice(count).join() === "install,web", "a later code-only change also repairs an earlier missed package update");
    fs.unlinkSync(path.join(repo, "node_modules/widget/package.json"));
    check(missingPackages(repo), "an installed package deleted from disk also needs repair");
  } finally {
    if (previous === undefined) delete process.env.AGENTBOOK_NPM;
    else process.env.AGENTBOOK_NPM = previous;
  }
}

// ---------- the check on the checkout's code ----------
const code = path.join(tmp, "code");
const put = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(code, file)), { recursive: true });
  fs.writeFileSync(path.join(code, file), text);
};
put("entry.ts", 'import { b } from "./plugin/cli/b.ts";\nconsole.log(b);\n');
put("plugin/cli/b.ts", "export const b: number = 1;\n");
put("plugin/cli/main.mjs", 'if (process.argv[2] === "--version") console.log("agentbook-cli 9.9.9");\n');
check((await checkCode(code)) === null, "code that builds and starts passes");
put("plugin/cli/b.ts", "export const b: number = ;\n");
const broken = await checkCode(code);
check(/^it doesn't build: .*plugin\/cli\/b\.ts:1/.test(broken || ""), `a half-written file doesn't (${broken})`);
put("plugin/cli/b.ts", "export const b: number = 1;\n");
put("entry.ts", 'import { b } from "./plugin/cli/gone.ts";\nconsole.log(b);\n');
check(/^it doesn't build: Could not resolve/.test((await checkCode(code)) || ""), "nor an import of a file that isn't there");
put("entry.ts", 'import { b } from "./plugin/cli/b.ts";\nconsole.log(b);\n');
put("plugin/cli/main.mjs", 'throw new Error("no such export: thing");\n');
const dead = await checkCode(code);
check(/^it doesn't start: .*no such export: thing/.test(dead || ""), `nor code that throws as it starts (${dead})`);
const real = await checkCode(REPO);
check(real === null, `this checkout's own code passes (${real})`);

// ---------- its successor ----------
// A process that hands over to the next (startAgain), which proves the first was gone before it began.
const marks = path.join(tmp, "marks");
const script = path.join(tmp, "hand-over.mjs");
fs.writeFileSync(
  script,
  `import fs from "node:fs";
const [, , step, marks] = process.argv;
if (step === "first") {
  const { startAgain } = await import(${JSON.stringify(pathToFileURL(path.join(REPO, "plugin", "cli", "reload.ts")).href)});
  // As webui.ts does once its server has loaded.
  delete process.env.AGENTBOOK_SECRET_KEY;
  fs.writeFileSync(marks + ".first", String(process.pid));
  setInterval(() => {}, 1000);
  setTimeout(() => startAgain({ argv: [process.argv[1], "second", marks], log: marks + ".log" }), 200);
} else {
  const first = Number(fs.readFileSync(marks + ".first", "utf8"));
  let alive = true;
  try { process.kill(first, 0); } catch { alive = false; }
  fs.writeFileSync(marks + ".second", JSON.stringify({ pid: process.pid, firstAlive: alive, cwd: process.cwd(), session: process.env.CLAUDE_CODE_SESSION_ID || null, key: process.env.AGENTBOOK_SECRET_KEY || null }));
}
`,
);
const first = spawn(process.execPath, [script, "first", marks], { stdio: "ignore", env: { ...process.env, CLAUDE_CODE_SESSION_ID: "a-session", AGENTBOOK_SECRET_KEY: "the-key" } });
const ended = new Promise<string | null>((r) => first.on("exit", (_, signal) => r(signal)));
check(await until(() => fs.existsSync(marks + ".second"), 8000), "its successor starts");
const second = fs.existsSync(marks + ".second") ? JSON.parse(fs.readFileSync(marks + ".second", "utf8")) : {};
check((await ended) === "SIGTERM" && second.firstAlive === false && second.pid !== first.pid, "after the one it replaces stopped, as agentbook stop stops it");
check(second.cwd === os.homedir() && second.session === null, "in the home folder, with the person's environment, not a session's");
check(second.key === "the-key", "and the server's secret key it was started with, which the server took out of its environment");

// ---------- detached restart (survives its caller dying with agentbook-cli) ----------
{
  const home = path.join(tmp, "restart-home");
  const port = await freePort(7400, 40);
  const serverPort = await freePort(7450, 40);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    AGENTBOOK_HOME: home,
    AGENTBOOK_ROOT: home,
    AGENTBOOK_PORT: String(port),
    AGENTBOOK_SERVER_PORT: String(serverPort),
    AGENTBOOK_RELOAD: "0",
    AGENTBOOK_CODEX: "0",
    AGENTBOOK_OPENCLAW: "0",
    AGENTBOOK_TERMINAL: "0",
    AGENTBOOK_DSH: "0",
    AGENTBOOK_AGY: "0",
    AGENTBOOK_GROK: "0",
    AGENTBOOK_CLAUDE: "/usr/bin/false",
    AGENTBOOK_DESKTOP_DIRS: "",
    AGENTBOOK_PLUGIN_DIR: "",
  };
  const health = async () =>
    fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) })
      .then((r) => (r.ok ? (r.json() as Promise<{ pid?: number }>) : null))
      .catch(() => null);
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  try {
    const up = spawnSync(path.join(REPO, "bin", "agentbook-cli"), ["up"], { env, encoding: "utf8", timeout: 30e3 });
    const h1 = await health();
    check(up.status === 0 && !!h1?.pid, `agentbook-cli up starts an isolated daemon (${up.stderr.trim() || h1?.pid})`);
    const pid1 = h1?.pid || 0;

    // Terminal-style restart: stays in foreground until the new daemon is healthy and returns exit 0.
    const r1 = spawnSync(path.join(REPO, "bin", "agentbook-cli"), ["restart"], { env, encoding: "utf8", timeout: 30e3 });
    const h2 = await health();
    check(r1.status === 0 && !!h2?.pid && h2.pid !== pid1 && !alive(pid1), `agentbook-cli restart replaces the daemon cleanly (${pid1} -> ${h2?.pid})`);
    const pid2 = h2?.pid || 0;

    // Agent-child suicide scenario: kill the restart caller the moment the old daemon dies; the detached worker still brings the new one up.
    const caller = spawn(path.join(REPO, "bin", "agentbook"), ["restart"], { env, stdio: "ignore" });
    const stoppedOld = await until(() => !alive(pid2), 15e3);
    if (caller.pid && alive(caller.pid)) caller.kill("SIGKILL");
    let pid3 = 0;
    const cameBack = await until(async () => {
      const h = await health();
      if (h?.pid && h.pid !== pid2) {
        pid3 = h.pid;
        return true;
      }
      return false;
    }, 20e3);
    const pageOk = await until(
      () => fetch(`http://127.0.0.1:${serverPort}/`, { signal: AbortSignal.timeout(1000) }).then((r) => r.status < 500, () => false),
      10e3,
    );
    check(stoppedOld && cameBack && pageOk && pid3 !== pid2, `bin/agentbook restart finishes even if its caller is SIGKILLed when the old daemon exits (${pid2} -> ${pid3})`);
  } finally {
    spawnSync(path.join(REPO, "bin", "agentbook"), ["stop"], { env, encoding: "utf8", timeout: 15e3 });
    const leftover = await health();
    if (leftover?.pid) {
      try {
        process.kill(leftover.pid, "SIGKILL");
      } catch {}
    }
  }
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
