#!/usr/bin/env node
// Claude Code's own plan, which it writes to a file for the terminal's sidebar (plugin/hooks/hook.ts, PlanShown): it's on
// the reply that ends the turn, once however often it was written, and Claude hears there's no sidebar on agentbook.
// A real agentbook, a session played through the real hooks, started as hooks.json starts them.
// Run: node test/plan-shown.ts

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { caughtUp, freePort, spawnAgentbook } from "./harness.ts";
import { foldPics, knownFiles } from "../web/components/thread/msg-pics.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-plan-shown-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = await freePort(4400);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_OPENCLAW: "0",
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "cli",
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  AGENTBOOK_RUNTIME_MS: "300",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_API_MS: "30000", // this test's hooks finish, however busy the machine: it checks what they say
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_OFF", "CLAUDE_JOB_DIR", "CLAUDE_PID"]) delete env[k];

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};
const until = async <T>(fn: () => T | Promise<T>, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
};
let COOKIE = "";
const ask = async (p: string) => {
  await caughtUp(PORT, HOME);
  return fetch(URL + p, { headers: { cookie: COOKIE } });
};

const S = "sess-plan";
const project = path.join(HOME, "dev", "shop");
fs.mkdirSync(project, { recursive: true });
const PLAN = path.join(HOME, "claude", "plans", `${S}-drafts`, "plan-for-review.md");
fs.mkdirSync(path.dirname(PLAN), { recursive: true });
const me = { AGENTBOOK_PID: "920001", AGENTBOOK_LABEL: "tern", CLAUDE_PROJECT_DIR: project };
const HOOK_MS = 240000;
const hook = (event: string, input: object, more: NodeJS.ProcessEnv = {}) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ session_id: S, cwd: project, ...input }), env: { ...env, ...me, ...more }, encoding: "utf8", timeout: HOOK_MS });
// A file Claude wrote: what its PostToolUse hook, from hooks.json's own shell command, says to it.
const gate = (JSON.parse(fs.readFileSync(path.join(ROOT, "hooks", "hooks.json"), "utf8")).hooks.PostToolUse as Json[]).flatMap((h) => h.hooks as Json[]).find((h) => h.command.includes("PlanShown"))?.command as string;
function wrote(file: string, text: string, { tool = "Write", more = {}, input = {} }: { tool?: string; more?: NodeJS.ProcessEnv; input?: object } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const tool_input = tool === "Write" ? { file_path: file, content: text } : { file_path: file, old_string: "x", new_string: "y" };
  const r = spawnSync("/bin/sh", ["-c", gate], { input: JSON.stringify({ session_id: S, cwd: project, hook_event_name: "PostToolUse", tool_name: tool, tool_input, tool_response: { filePath: file }, ...input }), env: { ...env, ...me, ...more }, encoding: "utf8", timeout: HOOK_MS });
  return { code: r.status, said: r.stdout.trim() ? String((JSON.parse(r.stdout) as Json).hookSpecificOutput?.additionalContext || "") : null };
}
// The same with this test free to answer it, as the agentbook it reaches.
async function wroteAside(file: string, text: string, more: NodeJS.ProcessEnv): Promise<string | null> {
  fs.writeFileSync(file, text);
  const c = spawn("/bin/sh", ["-c", gate], { env: { ...env, ...me, ...more }, stdio: ["pipe", "pipe", "ignore"] });
  c.stdin.end(JSON.stringify({ session_id: S, cwd: project, tool_name: "Write", tool_input: { file_path: file, content: text } }));
  let out = "";
  c.stdout.on("data", (d) => (out += d));
  await new Promise((r) => c.on("close", r));
  return out.trim() ? String((JSON.parse(out) as Json).hookSpecificOutput?.additionalContext || "") : null;
}

const server = spawnAgentbook({ env, stdio: ["ignore", process.env.DEBUG ? "inherit" : "ignore", process.env.DEBUG ? "inherit" : "ignore"] });
try {
  await until(async () => (await fetch(URL + "/api/health").catch(() => null))?.ok, 90000);
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];
  const detail = async (): Promise<Json> => (await ask(`/api/sessions/${S}`)).json();
  // The thread as its page draws it: a file goes in the reply after it.
  const shown = async () => {
    const d = await detail();
    return foldPics(d.messages, knownFiles(d as never));
  };
  const bytes = async (id: string) => (await ask(`/api/files/${encodeURIComponent(id)}`)).text();
  const reply = (text: string) => hook("Stop", { stop_hook_active: false, last_assistant_message: text });

  hook("SessionStart", { source: "startup" });
  hook("UserPromptSubmit", { prompt: "plan the export button" });

  // ---------- written: on the reply, and Claude hears so ----------
  const first = wrote(PLAN, "# Plan: an export button\n\n1. The endpoint.\n2. The button.\n");
  check(first.code === 0 && /no sidebar/.test(first.said || "") && /has put this plan on your reply/.test(first.said || ""), "Claude writes its plan: it hears there's no sidebar, and that the plan is on its reply", first.said);
  const second = wrote(PLAN, "# Plan: an export button\n\n1. The endpoint.\n2. The button.\n3. A test.\n", { tool: "Edit" });
  check(/has put this plan on your reply/.test(second.said || ""), "and the same when it changes the plan before it replies", second.said);
  reply("The plan is attached: three steps, and I start once you say so.");
  const one = await until(async () => (await shown()).find((m) => m.text.startsWith("The plan is attached")));
  check(one?.files.length === 1 && one.files[0].name === "plan-for-review.md", "the reply that ends the turn has the plan on it, once", JSON.stringify(one));
  const f1 = ((await detail()).files as Json[]).filter((f) => f.name === "plan-for-review.md");
  check(f1.length === 1 && f1[0].title === "Plan: an export button", "the thread has one file, by the plan's own title", JSON.stringify(f1));
  check((await bytes(f1[0].id)).includes("3. A test."), "which opens as the plan was last written");

  // ---------- changed in a later turn: a copy of its own, on that turn's reply ----------
  hook("UserPromptSubmit", { prompt: "drop the test" });
  wrote(PLAN, "# Plan: an export button\n\n1. The endpoint.\n2. The button.\n", { tool: "Edit" });
  reply("Dropped the test.");
  const two = await until(async () => (await shown()).find((m) => m.text === "Dropped the test."));
  check(two?.files.length === 1 && two.files[0].id !== f1[0].id, "a plan changed in a later turn is on that turn's reply", JSON.stringify(two));
  check(!!two?.files.length && !(await bytes(two.files[0].id)).includes("A test.") && (await bytes(f1[0].id)).includes("3. A test."), "as it is then, and the one before stays as it was");

  // ---------- nothing else starts it ----------
  const quiet = [
    wrote(path.join(project, "plans", "launch.md"), "# Launch\n"),
    wrote(path.join(project, "notes.md"), `{"file_path": "${PLAN}"}\n`),
    wrote(PLAN, "# A subagent's\n", { input: { agent_id: "a1" } }),
    wrote(PLAN, "# Off\n", { more: { AGENTBOOK_OFF: "1" } }),
  ];
  check(quiet.every((r) => r.code === 0 && r.said === null), "another file, a subagent's, or a session with agentbook off: nothing is said", JSON.stringify(quiet));
  check(((await detail()).files as Json[]).length === 2, "and nothing more is on the thread");

  // ---------- agentbook can't take it: Claude hands it over itself ----------
  const failing = http.createServer((req, res) => (req.url === "/api/health" ? res.end(JSON.stringify({ name: "agentbook" })) : res.writeHead(500).end(JSON.stringify({ error: "The disk is full." }))));
  await new Promise<void>((r) => failing.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${(failing.address() as AddressInfo).port}`;
  const full = await wroteAside(PLAN, "# Plan\n", { AGENTBOOK_URL: at });
  failing.closeAllConnections();
  await new Promise((r) => failing.close(r));
  check(/isn't on the thread yet \(The disk is full\.\)/.test(full || "") && full?.includes(`ab_file (path: ${PLAN})`), "agentbook couldn't take the plan: Claude is told to send it with ab_file", full);
  const off = await wroteAside(PLAN, "# Plan\n", { AGENTBOOK_URL: at });
  check(off === null, "with agentbook not running, the session goes on and hears nothing", off);
} finally {
  server.kill("SIGTERM");
}
if (!failures) fs.rmSync(HOME, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
