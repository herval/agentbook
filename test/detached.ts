#!/usr/bin/env node
// What a Claude Code session's Bash calls set running on their own (`( … ) &`, nohup), which Claude Code doesn't
// track: its thread's page lists each process group left over from such a call, whatever the thread is doing, and
// stops one from its row (all of it, nothing else), and its agent hears who stopped it. A process with the session's
// mark that no such call started (a hook's daemon), or that a live process still holds, isn't the thread's.
// Run: node test/detached.ts

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { commandKey, elapsed, groupsOf, parsePs, shellCommand } from "../plugin/cli/detached.ts";
import type { Proc } from "../plugin/cli/detached.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-detached-"));
const PORT = testPort(4500);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "claude-desktop",
  AGENTBOOK_RUNTIME_MS: "300",
  AGENTBOOK_DETACHED_MS: "300",
  CLAUDE_CODE_TMPDIR: path.join(HOME, "tmp"),
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "CLAUDE_CODE_SESSION_ID", "ZDOTDIR"]) delete env[k];
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};

// ---------- which groups are a session's, from a process list ----------
{
  const now = Date.parse("2026-11-27T12:00:00Z");
  const at = (s: number) => now - s * 1000;
  const uid = 501;
  const spawns = [
    { at: new Date(at(600)).toISOString(), done: new Date(at(599)).toISOString(), title: "Queue the renders", key: commandKey("(blender -b a.blend > a.log 2>&1; echo done) > /dev/null 2>&1 &\necho queued") },
    { at: new Date(at(300)).toISOString(), done: new Date(at(298)).toISOString(), title: "Serve the docs", key: commandKey("nohup node serve.js &") },
  ];
  const shell = (cmd: string) => `/bin/zsh -c source /Users/x/.claude/shell-snapshots/snapshot-zsh-1795774814157-797q0w.sh 2>/dev/null || true && eval '${cmd.replace(/'/g, `'"'"'`).replace(/\n/g, "\\012")}' < /dev/null && pwd -P >| /tmp/claude-310c-cwd`;
  const p = (pid: number, ppid: number, pgid: number, ago: number, command: string, more: Partial<Proc> = {}): Proc => ({ pid, ppid, pgid, uid, started: at(ago), command, ...more });
  const procs: Proc[] = [
    p(1, 0, 1, 99999, "/sbin/launchd"),
    p(500, 1, 500, 9000, "/Users/x/.local/share/claude/versions/2.1.332 --bg"), // a session's process
    // queued by the first call: its subshell, the lock it waits on, and what runs now (macOS shows no one's env here)
    p(9001, 1, 9000, 600, shell("(blender -b a.blend > a.log 2>&1; echo done) > /dev/null 2>&1 &\necho queued")),
    p(9002, 9001, 9000, 60, "/usr/bin/lockf -k /tmp/x.lock blender -b a.blend"),
    p(9003, 9002, 9000, 59, "/Applications/Blender.app/Contents/MacOS/Blender -b a.blend", { sids: ["sess-1"] }),
    // started by the second call, off launchd, by its environment only
    p(9101, 1, 9100, 299, "/usr/local/bin/node serve.js", { sids: ["sess-1"] }),
    // a daemon a hook started: the session's mark, but no call ran then
    p(9201, 1, 9201, 450, "trajectory serve --port 19222", { sids: ["sess-1"] }),
    // a call's process still under the session (an MCP server, a background task Claude Code tracks)
    p(9301, 500, 9301, 299, "node mcp/server.mjs", { sids: ["sess-1"] }),
    // another session's, and another account's
    p(9401, 1, 9400, 299, "/usr/local/bin/node other.js", { sids: ["sess-2"] }),
    p(9501, 1, 9500, 299, "/usr/local/bin/node theirs.js", { sids: ["sess-1"], uid: 502 }),
    // Claude Code itself, started from a call
    p(9601, 1, 9600, 299, "/Users/x/.local/bin/claude --bg hello", { sids: ["sess-1"] }),
  ];
  const got = groupsOf(procs, { ids: ["sess-1"], spawns, uid, now });
  check(got.map((g) => g.pgid).join(",") === "9000,9100", "a session's groups are the ones on their own, with its mark, that its calls started");
  check(got[0].title === "Queue the renders" && got[0].now === "Blender -b a.blend" && got[0].pids.join(",") === "9001,9002,9003" && got[0].started === new Date(at(600)).toISOString(), "one is named for the call that started it, says what runs in it now, and is all of its group");
  check(got[1].title === "Serve the docs", "one found by its environment is named for the call that ran as it started");
  check(!groupsOf(procs, { ids: ["sess-1"], spawns, uid, now, spare: [9101] }).some((g) => g.pgid === 9100), "a spared process keeps its group out");
  check(!groupsOf(procs, { ids: ["sess-1"], spawns: [], uid, now }).length, "a session with no call that backgrounds anything has nothing left over");
  check(shellCommand("/bin/zsh -c ls") === null && shellCommand(shell("echo hi")) === "'echo hi'", "only Claude Code's own shells are read for the call they run");
  check(commandKey(shellCommand(shell("a 'b' &\nc")) || "") === commandKey("a 'b' &\nc"), "a call's command reads the same in ps as in the transcript, quoting and newlines aside");
  check(elapsed("05") === null && elapsed("01:05") === 65 && elapsed("2:01:05") === 7265 && elapsed("1-00:00:01") === 86401, "ps's elapsed times read in seconds");
  const ps = parsePs("  42     1    42   501  01:00 /bin/sleep 300\n junk\n", now);
  check(ps.length === 1 && ps[0].pid === 42 && ps[0].started === now - 60e3 && ps[0].command === "/bin/sleep 300", "ps's lines read as processes");
}

// ---------- on a real thread: listed, stopped, and its agent hears it ----------
const ID = "desk-renders";
const T = path.join(HOME, `${ID}.jsonl`);
fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ sessionId: ID, kind: "interactive", status: "idle", cwd: project, pid: 5400, name: ID }]));
const hook = (event: string, input: object) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ cwd: project, session_id: ID, transcript_path: T, ...input }), env: { ...env, AGENTBOOK_PID: "7400" }, encoding: "utf8", timeout: 15000 });
const write = (...entries) => fs.appendFileSync(T, entries.map((e) => JSON.stringify({ sessionId: ID, cwd: project, timestamp: new Date().toISOString(), ...e }) + "\n").join(""));
const use = (id, input) => write({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", id, name: "Bash", input }] } });
const result = (id) => write({ type: "user", toolUseResult: { stdout: "", stderr: "", interrupted: false }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });

// One of Claude Code's own Bash shells, as ps shows them, running `command`: it backgrounds part of it and ends, which
// leaves that part on its own, off launchd, in the shell's process group. -> the group.
const SNAPSHOT = path.join(HOME, ".claude", "shell-snapshots", "snapshot-zsh-1-test.sh");
fs.mkdirSync(path.dirname(SNAPSHOT), { recursive: true });
fs.writeFileSync(SNAPSHOT, ""); // a POSIX sh ends at once on a `source` of a file that isn't there
const claudeShell = (command: string) => {
  const line = `source ${SNAPSHOT} 2>/dev/null || true && eval '${command.replace(/'/g, `'"'"'`)}' < /dev/null && pwd -P >| ${HOME}/cwd`;
  const sh = spawn("/bin/sh", ["-c", line], { detached: true, stdio: "ignore", env });
  sh.unref();
  return sh.pid;
};
// A process with the session's mark in its environment, which a shell backgrounds and leaves (or, `held`, a child
// of this test's, under a live process). -> its group, or its pid.
const marked = (ms: number, held = false) => {
  const js = `setTimeout(() => {}, ${ms})`;
  const e = { ...env, CLAUDE_CODE_SESSION_ID: ID };
  if (held) return spawn(process.execPath, ["-e", js], { stdio: "ignore", env: e }).pid;
  const sh = spawn("/bin/sh", ["-c", `"${process.execPath}" -e "${js}" > /dev/null 2>&1 &`], { detached: true, stdio: "ignore", env: e });
  sh.unref();
  return sh.pid;
};
const groupAlive = (pgid: number) => {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};
const end = (pgid: number) => {
  try {
    process.kill(-pgid, "SIGKILL");
  } catch {}
};

let COOKIE = "";
const call = (p: string, opts: RequestInit & { headers?: Record<string, string> } = {}) => fetch(URL + p, { ...opts, headers: { ...(opts.headers || {}), cookie: COOKIE } });
const get = async (p: string): Promise<Json> => (await call(p)).json();
const post = async (p: string, body?: unknown) => {
  const r = await call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const left = async (): Promise<Json[]> => (await get(`/api/sessions/${ID}`)).left || [];

const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
const groups: number[] = [];
let heldPid = 0;
try {
  await until(async () => (await fetch(URL + "/api/health").catch(() => null))?.ok, 8000);
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];

  hook("SessionStart", { source: "startup" });
  hook("UserPromptSubmit", { prompt: "Render both" });
  write({ type: "user", message: { role: "user", content: "Render both" } });
  // A call that queues a render with `( … ) &` and returns at once.
  const render = "(sleep 311; true) > /dev/null 2>&1 &\necho queued";
  use("tu1", { command: render, description: "Queue the render" });
  const g1 = claudeShell(render);
  groups.push(g1);
  await sleep(300);
  result("tu1");
  // A nohup'd server, found by its environment; a process of the same session still held by a live one; then a call
  // that backgrounds nothing, during which a hook's daemon starts.
  use("tu2", { command: "nohup node serve.js > /dev/null 2>&1 &", description: "Serve the docs" });
  const g2 = marked(312000);
  groups.push(g2);
  heldPid = marked(313000, true);
  await sleep(300);
  result("tu2");
  await sleep(6000); // past the slack ps's times get
  use("tu3", { command: "npm test 2>&1 && echo ok", description: "Run the tests" });
  const g3 = marked(314000);
  groups.push(g3);
  await sleep(300);
  result("tu3");
  write({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Both are going." }] } });
  hook("Stop", { stop_hook_active: false, last_assistant_message: "Both are going." });
  await sleep(1500); // a few of its machine's reads of its processes, the daemon's among them

  const rows = await until(async () => {
    const l = await left();
    return l.length >= 2 && l;
  }, 12000);
  check(rows && rows.length === 2 && rows[0].id === `pg:${g1}` && rows[1].id === `pg:${g2}`, "the thread lists both, by their process groups, after its turn");
  check(rows?.[0]?.title === "Queue the render" && /sleep 311|\/bin\/sh/.test(rows?.[0]?.now) && !!rows?.[0]?.started, "each is named for the call that started it, with what runs in it now");
  check(rows?.[1]?.title === "Serve the docs" && /setTimeout/.test(rows?.[1]?.now), "one found by the session's mark in its environment is named for its call");
  check(!(rows || []).some((r) => r.id === `pg:${g3}`), "a daemon that started while a call backgrounding nothing ran isn't the thread's");
  const card = (await stateOf(get)).sessions.find((s) => s.id === ID);
  check(card && !("left" in card), "what it left isn't on its card in the feed, only on its owner's page of it");

  check((await post(`/api/sessions/${ID}/going/pg:${g3}/stop`, {})).status === 409 && groupAlive(g3), "a group that isn't the thread's isn't stopped from it");
  check((await post(`/api/sessions/${ID}/going/pg:1/stop`, {})).status === 409, "nor is launchd's");
  const stopped = await post(`/api/sessions/${ID}/going/pg:${g1}/stop`, {});
  check(stopped.status === 200 && (await until(() => !groupAlive(g1), 6000)) === true, "Stop ends all of its group");
  let heldAlive = true;
  try {
    process.kill(heldPid, 0);
  } catch {
    heldAlive = false;
  }
  check(groupAlive(g2) && groupAlive(g3) && heldAlive && server.exitCode === null, "and nothing else");
  check((await until(async () => (await left()).length === 1 && true, 8000)) === true, "its row goes");
  const inbox = hook("UserPromptSubmit", { prompt: "what happened?" });
  check(/@tester stopped what you left running on its own in the background, "Queue the render" \(.*\), from agentbook\. It didn't crash/.test(`${inbox.stdout}`), "its agent hears who stopped it, and that it wasn't a crash");
  check((await post(`/api/sessions/${ID}/going/pg:${g1}/stop`, {})).status === 409, "stopped again, there's nothing to stop");

  // ---------- the session over: what it left goes on, and stays stoppable ----------
  hook("SessionEnd", { reason: "other" });
  await sleep(1000);
  check((await left()).some((r) => r.id === `pg:${g2}`), "once the session has ended, what it left still shows");
  check((await post(`/api/sessions/${ID}/going/pg:${g2}/stop`, {})).status === 200 && (await until(() => !groupAlive(g2), 6000)) === true, "and still stops");
} finally {
  server.kill();
  for (const g of groups) end(g);
  if (heldPid) {
    try {
      process.kill(heldPid, "SIGKILL");
    } catch {}
  }
}
console.log(failures ? `\n${failures} check(s) failed\n(test data in ${HOME}, kept a day)` : "\nAll checks passed");
if (!failures) fs.rmSync(HOME, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
