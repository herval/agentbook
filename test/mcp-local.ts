#!/usr/bin/env node
// An MCP server on Connectors that's a program, not an address (plugin/shared/mcp-local.ts): Browser MCP, added by its name
// with nothing to sign in to. agentbook's server goes by its switches as for any other, and agentbook-cli runs the program
// on the thread's machine (a stand-in: fake-mcp-program.ts): each thread its own, in its folder, with none of agentbook's
// environment. A yes holds when the program never got the call, a page can't have a program run by its address, and the log
// has how each call ended. On a spoke: test/mcp-hubs.ts.
// Run: node test/mcp-local.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { KNOWN_MCPS } from "../plugin/shared/mcp-servers.ts";
import { LOCAL_MCPS } from "../plugin/shared/mcp-local.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import { sql } from "./harness-sql.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-mcp-local-")));
const HOME = path.join(BASE, "hub");
const BROWSER = path.join(BASE, "browser");
const PORT = testPort(7300);
const URL = `http://127.0.0.1:${PORT}`;
const shop = path.join(BASE, "dev", "shop");
const clinic = path.join(BASE, "dev", "clinic");
for (const d of [shop, clinic, BROWSER, path.join(HOME, "cli")]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [BASE], starts_per_hour: 1000 }));

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 10000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(80)) {
    const v = await fn();
    if (v) return v;
  }
  return fn();
};

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_MACHINE: "studio", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_BROWSERMCP_MCP: path.join(TEST, "fake-mcp-program.ts"), BROWSER_MCP_HOME: BROWSER, MY_SECRET: "hush" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_HUB_TOKEN", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PROC", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env, stdio: ["ignore", "ignore", "inherit"] });

let cookie = "";
async function req(method: string, p: string, body?: unknown): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  cookie ||= (r.headers.get("set-cookie") || "").split(";")[0];
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
}
const get = (p: string) => req("GET", p);
const post = (p: string, body: unknown = {}) => req("POST", p, body);
async function mcp(proc: string, args: Json): Promise<{ text: string; pictures: number; error: boolean }> {
  const r = await post(`/api/mcp?proc=${proc}`, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_mcp", arguments: args } });
  const content = (r.result?.content || []) as { type: string; text?: string }[];
  return { text: content.map((c) => c.text || "").join("\n"), pictures: content.filter((c) => c.type === "image").length, error: !!r.result?.isError };
}
const browse = (proc: string, commands: string, more: Json = {}) => mcp(proc, { action: "call", server: "browser-mcp", tool: "browser", args: { commands }, ...more });
const seen = (): Json[] => (fs.existsSync(path.join(BROWSER, "seen.jsonl")) ? fs.readFileSync(path.join(BROWSER, "seen.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const calls = () => seen().filter((x) => "call" in x).map((x) => x.call);
const alive = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};

try {
  await until(() => fetch(URL + "/api/health").then((r) => r.ok, () => false), 20000);
  await post("/api/auth/test-person", { username: "oscar" });
  for (const [proc, cwd] of [["box-1", shop], ["box-2", clinic]]) await post("/api/hello", { proc, label: proc, agent: "Claude", session_id: `sess-${proc}`, cwd, root: cwd });

  /* ---------- the list ---------- */
  check(KNOWN_MCPS.filter((k) => k.local).map((k) => k.id).join() === LOCAL_MCPS.map((l) => l.id).join() && LOCAL_MCPS.every((l) => /^\d+\.\d+\.\d+$/.test(l.version)), "every program on Add connector is one agentbook-cli runs, at one version");

  /* ---------- adding it ---------- */
  const byUrl = await post("/api/connect", { url: "local:browsermcp" });
  check(byUrl.status === 400 && !byUrl.connector, "a program isn't added by an address", byUrl);
  const c = await post("/api/connect", { server: "browsermcp" });
  const id = c.connector?.id;
  check(c.status === 200 && c.connector?.name === "Browser MCP", "Browser MCP is connected at once, by its name", c);
  const panel = async () => (await get(`/api/connect/${id}?fresh=1`)).server;
  const p = await panel();
  check(p.tools.map((t: Json) => `${t.name}:${t.switch}`).join() === "browser:ask" && !p.error && !p.signed_out && !seen().length, "its tool asks first, and nothing ran to say so", p);
  check((await post("/api/connect", { server: "browsermcp" })).connector?.id === id && (await post("/api/connect", { id })).connector?.id === id, "adding it again is the same one");

  /* ---------- Ask first ---------- */
  const list = await mcp("box-1", { action: "list", server: "browser mcp", tool: "browser" });
  check(/^Browser MCP:\n- browser \(asks the person first\): Controls the user's Chrome/.test(list.text) && /"commands"/.test(list.text), "an agent finds it, and what it takes", list.text);
  const asked = await browse("box-1", "goto https://acme.dev");
  const qid = /\(question ([\w-]+)\)/.exec(asked.text)?.[1];
  const waiting = async () => (await until(async () => ((await stateOf(get)).questions || []).find((q: Json) => q.mcp?.tool === "browser" && !q.answered))) as Json;
  const q = await waiting();
  check(!!qid && !seen().length && q.mcp.args.commands === "goto https://acme.dev", "a call waits on Needs you with its commands, and nothing ran", asked.text);
  fs.writeFileSync(path.join(BROWSER, "broken"), "");
  await post(`/api/questions/${q.id}/answer`, { value: "Allow" });
  const broke = await until(async () => ((r) => (/isn't answered yet/.test(r.text) ? null : r))(await browse("box-1", "goto https://acme.dev", { approved: qid })));
  check(broke?.error && /Browser MCP stopped \(exit 3\)/.test(broke.text), "a program that doesn't start says so", broke?.text);
  fs.rmSync(path.join(BROWSER, "broken"));
  const went = await until(async () => ((r) => (r.error ? null : r))(await browse("box-1", "goto https://acme.dev", { approved: qid })));
  check(went?.text.includes("✓ goto https://acme.dev") && calls().length === 1, "and the yes still holds, as the call never ran", went?.text);
  const twice = await browse("box-1", "goto https://acme.dev", { approved: qid });
  const other = await browse("box-1", "goto https://evil.dev", { approved: qid });
  check(twice.error && /one call, and it's been made/.test(twice.text) && /\(question /.test(other.text) && calls().length === 1, "for one call, and those commands alone", [twice.text, other.text]);

  /* ---------- On ---------- */
  await post(`/api/connect/${id}`, { tool: "browser", to: "on" });
  const here = await browse("box-1", "where");
  const there = await browse("box-2", "where");
  const starts = seen().filter((x) => x.start);
  check(here.text.includes(shop) && there.text.includes(clinic) && new Set(starts.map((x) => x.pid)).size === 2, "On, it runs without asking, each thread's own, in the thread's folder", [here.text, there.text]);
  check(starts.every((x) => !x.env.length), "with nothing of agentbook's environment", starts.map((x) => x.env));
  const picture = await browse("box-1", "picture");
  check(picture.pictures === 1 && fs.readdirSync(path.join(shop, ".agentbook", "mcp")).some((f) => /^browser-mcp-browser.*\.png$/.test(f)), "a screenshot is the agent's to see, and in its folder", picture.text);
  const failed = await browse("box-1", "fail");
  check(failed.error && /Install the Browser MCP extension/.test(failed.text), "what it says went wrong reaches the agent", failed.text);
  const first = starts.find((x) => x.start === shop).pid;
  const died = await browse("box-1", "die");
  const after = await browse("box-1", "where");
  check(died.error && /stopped \(exit 7\)/.test(died.text) && !after.error && !alive(first), "one that ends mid-call says so, and the next call starts another", [died.text, after.text]);

  /* ---------- the log ---------- */
  const log = async () => (await get(`/api/connect/${id}/log`)).calls as Json[];
  const rows = await until(async () => ((l) => (l.some((x) => x.how === "running") ? null : l))(await log()));
  check(rows?.map((r) => r.how).join() === "ok,error,failed,ok,ok,ok,waiting,ok,error", "the log has how each ended", rows?.map((r) => r.how).join());
  check(rows?.filter((r) => r.how === "ok").every((r) => r.ms >= 0 && r.ms < 20e3), "and how long each took");
  const mine = rows[0].id;
  const again = await post("/api/procs/box-1/mcp/ran", { call: mine, end: "failed", ms: 1 });
  check(again.status === 404 && (await log())[0].how === "ok", "an agent has no way to say how one ended", again);
  // One whose machine never said: agentbook-cli stopped in the middle.
  const db = sql(path.join(HOME, "storage.db"));
  db.prepare("update mcp_calls set outcome = 'sent' where id = ?").run(mine);
  check((await log())[0].how === "running", "one under way is Running");
  db.prepare("update mcp_calls set at = ? where id = ?").run(new Date(Date.now() - 10 * 60e3).toISOString(), mine);
  check((await log()).find((r) => r.id === mine)?.how === "error", "and failed when its machine never says");

  /* ---------- off, and gone ---------- */
  const n = calls().length;
  await post(`/api/connect/${id}`, { tool: "browser", to: "off" });
  check((await browse("box-1", "where")).error && calls().length === n, "Off, it isn't run");
  await post(`/api/connectors/${id}/delete`);
  check(/No MCP server called/.test((await browse("box-1", "where")).text) && calls().length === n, "nor once it's removed");
  const last = seen().filter((x) => x.start).map((x) => x.pid);
  await new Promise((r) => (server.once("exit", r), server.kill()));
  check(await until(() => !last.some(alive)), "its programs end with agentbook");
} finally {
  if (server.exitCode === null) server.kill();
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
