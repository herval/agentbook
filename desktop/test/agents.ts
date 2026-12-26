#!/usr/bin/env node
// Made-up sessions of Claude Code, for trying the app (try.ts): each says what it did through the plugin's own hooks,
// and the last one asks three things through the plugin's own tools, one for each line that says "ask". Run in the Linux that agentbook runs in, with the
// plugin of the version the app put there. Stays, as a session does, until its input ends.
//   node agents.ts <plugin folder> <folder to work in>

import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const [plugin, home] = process.argv.slice(2);
const cwd = path.join(home, "shop");
fs.mkdirSync(cwd, { recursive: true });
spawnSync("git", ["init", "-q", "."], { cwd });
const env = (pid: number | undefined) => ({ ...process.env, CLAUDE_PLUGIN_ROOT: plugin, CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_PROJECT_DIR: cwd, CLAUDE_CONFIG_DIR: path.join(home, "claude"), AGENTBOOK_PID: String(pid) });
const did: ChildProcess[] = [];
const hook = (pid: number | undefined, event: string, input: object) => {
  const r = spawnSync(process.execPath, [path.join(plugin, "hooks", "hook.mjs"), event], { cwd, env: env(pid), input: JSON.stringify({ cwd, hook_event_name: event, ...input }), encoding: "utf8", timeout: 20e3 });
  if (r.status !== 0) console.log(`${event}: ${r.stderr || r.error?.message}`);
};
const SAID: [string, string][] = [
  ["Which tests are slowest?", "The three slowest:\n\n1. `checkout.spec.ts`, 41 s\n2. `search.spec.ts`, 18 s\n3. `cart.spec.ts`, 12 s"],
  ["Add a dark theme to the settings page", "Dark theme is on the settings page: **Appearance, Theme**.\n\n| Page | Contrast |\n|---|---|\n| Settings | 12.1 : 1 |\n| Checkout | 11.4 : 1 |"],
  ["Checkout takes two seconds. Find out why.", ""],
];
SAID.forEach(([prompt, last], i) => {
  // Something with a process number of its own, which a session is known by.
  const claude = spawn("sleep", ["3600"], { stdio: "ignore" });
  did.push(claude);
  const session_id = `0193a000-0000-7000-8000-00000000000${i}`;
  hook(claude.pid, "SessionStart", { session_id, source: "startup" });
  hook(claude.pid, "UserPromptSubmit", { session_id, prompt });
  if (last) hook(claude.pid, "Stop", { session_id, last_assistant_message: last });
});
console.log("told");

process.stdin.resume();
const end = () => {
  for (const c of did) c.kill();
  process.exit(0);
};
process.stdin.on("end", end);
const ASKS = [
  { question: "Add an index on orders.customer_id?", options: ["Add it|About 40 seconds of locks", "Not now"] },
  { question: "Keep each cart's total in Redis?", options: ["Keep it there", "Leave it"] },
  { question: "Put this on staging?", options: ["Put it there", "Tomorrow"] },
];
let server: ChildProcess | null = null;
let asked = 1;
const say = (m: object) => server!.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", ...m })}\n`);
const ask = () => say({ id: ++asked, method: "tools/call", params: { name: "ab_ask", arguments: { ...ASKS[(asked - 2) % ASKS.length], wait_seconds: 0 } } });
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (line !== "ask") return;
  if (server) return void ask();
  server = spawn(process.execPath, [path.join(plugin, "mcp", "server.mjs")], { cwd, env: env(did.at(-1)!.pid), stdio: ["pipe", "pipe", "inherit"] });
  did.push(server);
  readline.createInterface({ input: server.stdout! }).on("line", (l) => {
    const m = JSON.parse(l);
    if (m.id === 1) say({ method: "notifications/initialized" }), ask();
    else if (m.id) console.log(`asked ${JSON.stringify(m.result ?? m.error).slice(0, 300)}`);
  });
  say({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1.0" } } });
});
