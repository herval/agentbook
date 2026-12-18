#!/usr/bin/env node
// A workspace's main branch is kept up to date with its remote's (plugin/cli/main-branch.ts): only forward, never over
// a file someone changed, not under a working agent, without running the repo's hooks or asking for a password. And
// its switch: on by default, off for its checkouts once turned off. Run: node test/main-branch.ts

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { syncMain } from "../plugin/cli/main-branch.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-main-branch-")));

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 10000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const write = (dir: string, file: string, text: string) => fs.writeFileSync(path.join(dir, file), text);
const read = (dir: string, file: string) => fs.readFileSync(path.join(dir, file), "utf8");
const at = (dir: string, ref = "main") => git(dir, "rev-parse", ref);

// A remote, the checkout someone else pushes to it from, and a clone of it to keep up to date.
let n = 0;
function repos(branch = "main") {
  const base = path.join(HOME, `r${++n}`);
  const [remote, other, here] = ["remote.git", "other", "here"].map((x) => path.join(base, x));
  fs.mkdirSync(remote, { recursive: true });
  git(remote, "init", "-q", "--bare", "-b", branch);
  execFileSync("git", ["clone", "-q", remote, other], { stdio: "ignore" });
  git(other, "checkout", "-q", "-B", branch);
  write(other, "a.txt", "one\n");
  write(other, "b.txt", "one\n");
  git(other, "add", ".");
  git(other, "commit", "-qm", "First");
  git(other, "push", "-q", "-u", "origin", branch);
  execFileSync("git", ["clone", "-q", remote, here], { stdio: "ignore" });
  const push = (file: string, text: string, subject = `Change ${file}`) => {
    write(other, file, text);
    git(other, "add", "-f", file);
    git(other, "commit", "-qm", subject);
    git(other, "push", "-q");
    return at(other, branch);
  };
  return { remote, other, here, push };
}

try {
  // ---------- where main is checked out ----------
  {
    const { here, push } = repos();
    check((await syncMain(here)).state === "current", "a main with nothing new stays as it is");
    const sha = push("a.txt", "two\n");
    write(here, "b.txt", "mine\n");
    write(here, "notes.txt", "mine\n");
    const ran = path.join(HOME, "hook-ran");
    fs.writeFileSync(path.join(here, ".git", "hooks", "post-merge"), `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 });
    write(path.join(here, ".git"), "FETCH_HEAD", "someone's\n");
    const r = await syncMain(here);
    check(r.state === "moved" && r.to === sha && at(here) === sha && read(here, "a.txt") === "two\n", "one behind moves forward, with its files");
    check(read(here, "b.txt") === "mine\n" && read(here, "notes.txt") === "mine\n", "changes to other files stay");
    check(!fs.existsSync(ran), "the repo's hooks don't run");
    check(read(path.join(here, ".git"), "FETCH_HEAD") === "someone's\n", "and FETCH_HEAD is left alone");
  }
  {
    const { here, push } = repos();
    const was = at(here);
    write(here, "a.txt", "mine\n");
    git(here, "config", "merge.autoStash", "true");
    push("a.txt", "two\n");
    const r = await syncMain(here);
    check(r.state === "stuck" && r.why === "uncommitted changes in the way: a.txt" && at(here) === was && read(here, "a.txt") === "mine\n", `an uncommitted change in the way stays, and is named (${r.why})`);
    check(git(here, "stash", "list") === "", "and isn't stashed");
  }
  for (const ignored of [false, true]) {
    const { here, push } = repos();
    const was = at(here);
    if (ignored) write(path.join(here, ".git", "info"), "exclude", ".env\n");
    write(here, ".env", "KEY=mine\n");
    push(".env", "KEY=theirs\n");
    const r = await syncMain(here);
    check(r.state === "stuck" && /untracked files in the way: \.env/.test(r.why) && at(here) === was && read(here, ".env") === "KEY=mine\n", `${ignored ? "an ignored file" : "a file git doesn't track"} in the way isn't written over (${r.why})`);
  }
  {
    const { here, push } = repos();
    const was = at(here);
    const sha = push("a.txt", "two\n");
    const asked: string[] = [];
    const r = await syncMain(here, (dir) => (asked.push(dir), "Claude wren"));
    check(r.state === "busy" && r.who === "Claude wren" && at(here) === was && asked[0] === here && at(here, "origin/main") === sha, "with an agent working there, it's fetched and waits");
    check((await syncMain(here)).state === "moved", "and moves once the agent is done");
  }

  // ---------- commits of its own ----------
  {
    const { here, push } = repos();
    git(here, "commit", "-q", "--allow-empty", "-m", "Mine");
    const mine = at(here);
    check((await syncMain(here)).state === "ahead" && at(here) === mine, "a main with commits the remote lacks stays");
    push("a.txt", "two\n");
    const r = await syncMain(here);
    check(r.state === "stuck" && r.why === "1 commit on main isn't on origin/main" && at(here) === mine, `and says so once the remote has others (${r.why})`);
  }

  // ---------- main checked out elsewhere, or nowhere ----------
  {
    const { here, push } = repos();
    git(here, "switch", "-qc", "feature");
    write(here, "a.txt", "mine\n");
    const sha = push("a.txt", "two\n");
    const r = await syncMain(here, () => "Claude wren");
    check(r.state === "moved" && at(here) === sha && git(here, "branch", "--show-current") === "feature" && read(here, "a.txt") === "mine\n", "checked out nowhere, only the branch moves, whoever works in the folder");
    const wt = path.join(here, ".claude", "worktrees", "on-main");
    git(here, "worktree", "add", "-q", wt, "main");
    push("a.txt", "three\n");
    check((await syncMain(here)).state === "moved" && read(wt, "a.txt") === "three\n" && read(here, "a.txt") === "mine\n", "checked out in a worktree, that one's files move");
  }

  // ---------- which branch, and which remote ----------
  {
    const { here, push } = repos("prod");
    git(here, "branch", "main");
    const was = at(here);
    const sha = push("a.txt", "two\n");
    const r = await syncMain(here);
    check(r.branch === "prod" && at(here, "prod") === sha && at(here) === was, "the main branch is the one the remote's HEAD names");
  }
  {
    const { here, remote, push } = repos();
    const fork = path.join(HOME, "fork.git");
    execFileSync("git", ["clone", "-q", "--bare", remote, fork], { stdio: "ignore" });
    git(here, "remote", "add", "upstream", remote);
    git(here, "remote", "set-url", "origin", fork);
    git(here, "fetch", "-q", "upstream");
    git(here, "branch", "-q", "-u", "upstream/main", "main");
    const sha = push("a.txt", "two\n");
    check((await syncMain(here)).state === "moved" && at(here) === sha, "it follows the remote its main tracks, as git pull does (a fork's upstream)");
  }
  {
    const { here, remote } = repos();
    git(here, "remote", "remove", "origin");
    check((await syncMain(here)).state === "none", "with no remote there's nothing to do");
    git(here, "remote", "add", "origin", `${remote}-gone`);
    const r = await syncMain(here);
    check(r.state === "stuck" && /^couldn't fetch origin\/main: /.test(r.why), `a remote that can't be read says why (${r.why})`);
    git(here, "switch", "-qc", "only");
    git(here, "branch", "-D", "main");
    check((await syncMain(here)).state === "none", "nor with no main branch: the folder's own branch isn't taken for one");
  }

  // ---------- a workspace's switch ----------
  const PORT = testPort(4810);
  const URL = `http://127.0.0.1:${PORT}`;
  const FAKE = path.join(HOME, "fake-claude");
  fs.mkdirSync(FAKE);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    AGENTBOOK_HOME: path.join(HOME, "data"),
    AGENTBOOK_PORT: String(PORT),
    AGENTBOOK_URL: URL,
    AGENTBOOK_CODEX: "0",
    AGENTBOOK_HERMES: "0",
    AGENTBOOK_OPENCLAW: "0",
    AGENTBOOK_TERMINAL: "0",
    AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
    FAKE_CLAUDE_DIR: FAKE,
    CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
    CLAUDE_PLUGIN_ROOT: ROOT,
    CLAUDE_CODE_ENTRYPOINT: "cli",
    AGENTBOOK_RUNTIME_MS: "300",
    AGENTBOOK_MAIN_MS: "500",
  };
  for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
  let COOKIE = "";
  const call = (p: string, opts: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {}) => fetch(URL + p, { ...opts, headers: { ...(opts.headers || {}), cookie: COOKIE } });
  const get = async (p: string): Promise<Json> => (await call(p)).json();
  const post = async (p: string, body?: unknown): Promise<Json> => {
    const r = await call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
    const data: Json = await r.json().catch(() => ({}));
    return { status: r.status, ...data };
  };
  const hook = (event: string, id: string, cwd: string, input = {}) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ session_id: id, cwd, ...input }), env: { ...env, AGENTBOOK_PID: String(process.pid) }, encoding: "utf8", timeout: 15000 });

  // Clones of repos on GitHub, as their URL says, which git here reads from the remotes above.
  const kept = repos();
  const other = repos();
  for (const [name, r] of Object.entries({ store: kept, ledger: other })) {
    git(r.here, "remote", "set-url", "origin", `https://github.com/acme/${name}.git`);
    git(r.here, "config", `url.${r.remote}.insteadOf`, `https://github.com/acme/${name}.git`);
  }
  const LOG = path.join(HOME, "server.log");
  const out = fs.openSync(LOG, "a");
  const logged = (re: RegExp) => fs.readFileSync(LOG, "utf8").split("\n").filter((l) => re.test(l));
  const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : ["ignore", out, out] });
  try {
    await until(async () => (await fetch(`${URL}/api/health`).catch(() => null))?.ok);
    const setup = await fetch(`${URL}/api/auth/test-person`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
    COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];
    // A thread that ran in each, so its machine knows both folders.
    for (const [i, dir] of [kept.here, other.here].entries()) {
      hook("SessionStart", `t-${i}`, dir, { source: "startup" });
      hook("UserPromptSubmit", `t-${i}`, dir, { prompt: "Look around" });
      hook("SessionEnd", `t-${i}`, dir, { reason: "other" });
    }
    const folder = async (dir: string) => (await stateOf(get)).folders?.find((f) => f.root === dir);
    check(await until(async () => (await folder(other.here))?.remote && (await folder(kept.here))?.remote === "github.com/acme/store"), "two checkouts, each of a repo");
    const added = await post("/api/workspaces", { repo: "acme/store" });
    const ws = async () => (await stateOf(get)).workspaces.find((w) => w.id === added.id);
    check(added.status === 200 && !("main_off" in (await ws())), "a new workspace keeps its main branch up to date");
    const first = kept.push("a.txt", "two\n");
    other.push("a.txt", "two\n");
    check(await until(() => at(kept.here) === first, 40000), "its checkout's main moves on its own");
    check(at(other.here) !== at(other.other), "a checkout in no workspace isn't touched");

    // An agent mid-turn in that folder: its files stay until the turn is over.
    hook("SessionStart", "t-busy", kept.here, { source: "startup" });
    hook("UserPromptSubmit", "t-busy", kept.here, { prompt: "Work here" });
    await until(async () => (await stateOf(get)).sessions.find((s) => s.id === "t-busy")?.effective === "working");
    const second = kept.push("a.txt", "three\n");
    check((await until(() => at(kept.here, "origin/main") === second)) && at(kept.here) === first, "while an agent works there, main waits");
    hook("SessionEnd", "t-busy", kept.here, { reason: "other" });
    check(await until(() => at(kept.here) === second), "and moves once the turn is over");
    const waits = () => logged(/main waits to move/);
    if (!process.env.DEBUG) check(waits().length === 1 && waits()[0].includes(`main waits to move to ${second.slice(0, 7)} for `) && waits()[0].includes("(t-busy)"), `the log says once that it waited, and for which thread (${waits().join(" / ") || "nothing"})`);

    // A background session between turns with a shell still going works there too. Stopped, it doesn't, though Claude
    // Code's saved state still counts the shell.
    const bg = { id: "t-shell", sessionId: "t-shell", kind: "background", state: "working", status: "idle", cwd: kept.here, pid: 5300, name: "t-shell" };
    const agents = (a: Json) => {
      fs.writeFileSync(path.join(FAKE, "agents.json.new"), JSON.stringify([a]));
      fs.renameSync(path.join(FAKE, "agents.json.new"), path.join(FAKE, "agents.json"));
    };
    const job = path.join(HOME, "claude", "jobs", bg.id);
    fs.mkdirSync(job, { recursive: true });
    write(job, "state.json", JSON.stringify({ state: "working", tempo: "idle", respawnFlags: [], sessionId: bg.id, inFlight: { tasks: 1, queued: 0, kinds: ["local_bash"] }, fan: [{ id: "bwatch", kind: "shell", label: "gh run watch", startedAt: Date.now() }] }));
    agents(bg);
    hook("SessionStart", bg.id, kept.here, { source: "startup" });
    hook("UserPromptSubmit", bg.id, kept.here, { prompt: "Watch CI" });
    hook("Stop", bg.id, kept.here, { stop_hook_active: false, last_assistant_message: "Watching CI." });
    const shell = async () => (await stateOf(get)).sessions.find((s) => s.id === bg.id);
    check(await until(async () => (await shell())?.going?.length && !(await shell()).busy), "a thread between turns, with a shell still going");
    const afterShell = kept.push("a.txt", "three and a half\n");
    check((await until(() => at(kept.here, "origin/main") === afterShell)) && at(kept.here) === second, "main waits for that shell");
    if (!process.env.DEBUG) check(await until(() => waits().some((l) => l.includes("(t-shell)"))), "and the log names the thread");
    const { pid: _pid, status: _status, ...stopped } = bg;
    agents({ ...stopped, state: "done" });
    check(await until(() => at(kept.here) === afterShell), "once the session is stopped, the shell still on its record doesn't hold main back");

    // A change in the way is on its folder's row, for Settings, and goes once the way is clear.
    write(kept.here, "a.txt", "mine\n");
    const third = kept.push("a.txt", "four\n");
    check(await until(async () => (await folder(kept.here))?.main_stuck === "uncommitted changes in the way: a.txt"), "one that can't move says why on its folder");
    git(kept.here, "checkout", "-q", "--", "a.txt");
    check(await until(async () => at(kept.here) === third && !(await folder(kept.here))?.main_stuck), "and no more once it moved");

    const off = await post(`/api/workspaces/${added.id}/main`, { off: true });
    check(off.status === 200 && off.main_off === true && (await ws()).main_off === true, "its switch turns it off");
    const prefs = path.join(HOME, "data", "cli", "prefs.json");
    check(await until(() => fs.existsSync(prefs) && !JSON.parse(fs.readFileSync(prefs, "utf8")).main.length, 40000), "its machine hears so");
    kept.push("a.txt", "five\n");
    await sleep(2000);
    check(at(kept.here) === third && at(kept.here, "origin/main") === third, "and neither fetches nor moves it");
    const on = await post(`/api/workspaces/${added.id}/main`, { off: false });
    check(on.main_off === false && !("main_off" in (await ws())), "and back on");
    check(await until(() => at(kept.here) === at(kept.other), 40000), "it catches up");
    check((await post("/api/workspaces/wnone/main", { off: true })).status === 404, "a workspace that isn't yours has no switch");
  } finally {
    server.kill();
    await sleep(300);
  }
} finally {
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
