#!/usr/bin/env node
// OpenCode on agentbook, through the whole server/CLI path, against test/fake-opencode.ts: its ACP server's shapes
// (OpenCode 2.4.2's initialize), a session started with agentbook's tools, a prompt's message and steps, Allow/Deny
// reaching its permission request, a message held while it works, Stop, and the same session loaded again by id after
// a restart. Run: node test/opencode.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";
import type { McpServer } from "./fake-opencode.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-opencode-"));
const PORT = testPort(4670);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake");
const project = path.join(HOME, "dev", "app");
for (const d of [FAKE, project, path.join(HOME, "cli")]) fs.mkdirSync(d, { recursive: true });
// The folder this test starts threads in is the one its machine shares (cli/gate.json), as agentbook-cli allow does.
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [path.join(HOME, "dev")], starts_per_hour: 1000 }));
const env = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_OPENCODE: "1", AGENTBOOK_OPENCODE_BIN: path.join(TEST, "fake-opencode.ts"), FAKE_OPENCODE_DIR: FAKE, AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CLOUD_SYNC_MS: "600000" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PROC", "CLAUDE_JOB_DIR"]) delete env[k];

// What the fake logged of each call: an ACP request it was sent (`method`), or a permission outcome.
type Call = { cmd: string; method?: string; params?: { sessionId?: string; cwd?: string; mcpServers?: McpServer[]; prompt?: { type: string; text: string }[] }; sessionId?: string; outcome?: { outcome?: string; optionId?: string } };
const calls = (): Call[] => (fs.existsSync(path.join(FAKE, "calls.jsonl")) ? fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const acp = (method: string) => calls().filter((c) => c.method === method);
let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let COOKIE = "";
const req = (p: string, opts: RequestInit = {}) => fetch(URL + p, { ...opts, headers: { ...(opts.headers || {}), ...(COOKIE ? { cookie: COOKIE } : {}) } });
const get = async (p: string): Promise<Json> => (await req(p)).json();
const post = async (p: string, body: unknown = {}) => {
  const r = await req(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, ...((await r.json().catch(() => ({}))) as Json) };
};
const state = () => stateOf(get);
const detail = (id: string) => get(`/api/sessions/${encodeURIComponent(id)}`);
const steps = async (id: string) => (await get(`/api/sessions/${encodeURIComponent(id)}/steps`)).steps || [];
const said = (id: string, text: string) => until(async () => (await detail(id)).messages?.find((m) => m.from === "agent" && m.text === text));
const send = (id: string, text: string) => post(`/api/sessions/${encodeURIComponent(id)}/messages`, { text });
const idle = (id: string) => until(async () => (await state()).sessions.find((s) => s.id === id)?.effective !== "working");
const until = async <T>(fn: () => T | Promise<T>, ms = 12000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};

let server;
let serverLog = "";
try {
  server = spawnAgentbook({ env, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (d) => (serverLog += d));
  await until(async () => fetch(URL + "/api/health").then((r) => r.ok).catch(() => false));
  const setup = await req("/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "tester" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];
  const agent = await until(async () => (await state()).agents.find((a) => a.id === "opencode"));
  const row = (await get("/api/runtimes")).runtimes.find((r) => r.kind === "opencode");
  check(agent?.kind === "opencode" && agent.name === "OpenCode" && row?.ok && row.status === "Ready", "with the opencode command on the PATH, OpenCode is a profile and a Ready row on Settings → Agents");
  check(acp("initialize").length === 0, "opencode acp starts only once a thread needs it");

  // ---------- starting one ----------
  const launched = await post("/api/launch", { agent: "opencode", root: project, prompt: "List the files" });
  const id = await until(async () => (await state()).sessions.find((s) => s.launch === launched.lid)?.id);
  const made = acp("session/new")[0]?.params;
  const mcp = made?.mcpServers?.[0];
  const madeUrl = mcp?.url ? new globalThis.URL(mcp.url) : null;
  check(launched.status === 200 && id && (made?.cwd === project || made?.cwd === fs.realpathSync(project)), "posting on OpenCode's wall starts an ACP session in the folder picked");
  check(mcp?.type === "http" && mcp.name === "agentbook" && madeUrl?.searchParams.get("agent") === "opencode" && !madeUrl?.searchParams.get("proc") && madeUrl?.searchParams.get("cwd") === made?.cwd, "its session/new carries agentbook's tools at one address for every session, in the folder (agent + cwd in the URL, no proc)");
  check(await said(id, "Done: List the files"), "its prompt's reply is a message on the thread, and your message shows once");
  check((await detail(id)).messages.filter((m) => m.text === "List the files").length === 1, "the echo of what agentbook sent isn't shown twice");
  const shown = await steps(id);
  check(shown.some((s) => s.kind === "tool" && s.title === "Run ls" && s.done && !s.error) && shown.some((s) => s.kind === "say" && /On it/.test(s.text || "")), "its tool call is a step with what it said, done once it finished");

  // ---------- allowing what it asks ----------
  await send(id, "Now delete the build folder");
  const ask = await until(async () => (await state()).questions.find((q) => q.post === id && q.kind === "permission" && !q.answered));
  check(ask?.tool_name === "Terminal" && ask?.preview === "rm -rf build", "a command it asks to run is Allow/Deny on the thread, showing the command");
  await post(`/api/questions/${ask.id}/answer`, { value: "allow" });
  const allowed = await until(() => calls().find((c) => c.cmd === "permission"));
  check(allowed?.outcome?.optionId === "once" && (await said(id, "Deleted the build folder.")), "Allow reaches it as its allow-once option, and the turn goes on");

  // ---------- working, and stopping ----------
  await send(id, "Take a slow look at the logs");
  await until(async () => (await state()).sessions.find((s) => s.id === id)?.effective === "working");
  await send(id, "Meanwhile, a note");
  await sleep(300);
  check(!acp("session/prompt").some((c) => c.params?.prompt?.[0]?.text === "Meanwhile, a note"), "what you write while it works waits for its turn to end");
  const stop = await post(`/api/sessions/${encodeURIComponent(id)}/stop`);
  const cancelled = await until(() => acp("session/cancel").find((c) => c.params?.sessionId === id));
  check(stop.status === 200 && cancelled, "Stop sends session/cancel for its session");
  check(await until(async () => (await detail(id)).messages?.find((m) => m.text === "Done: Meanwhile, a note")), "and what waited goes once the turn has ended");
  await idle(id);

  // ---------- after a restart ----------
  const before = (await detail(id)).messages.length;
  await server.restart("agentbook-cli");
  const after = await until(async () => {
    const d = await detail(id);
    return d.messages?.length === before && d;
  });
  check(after?.messages.length === before, "a restart doesn't post its messages again");
  await send(id, "After the restart");
  check(await said(id, "Done: After the restart"), "writing after a restart loads the same session and goes on");
  const loaded = acp("session/load").filter((c) => c.params?.sessionId === id).at(-1);
  const again = loaded?.params?.mcpServers?.[0];
  check(!!loaded && (loaded.params?.cwd === project || loaded.params?.cwd === fs.realpathSync(project)) && !!again?.url && new globalThis.URL(again.url).searchParams.get("agent") === "opencode" && !new globalThis.URL(again.url).searchParams.get("proc"), "it uses the session id it had, with agentbook's tools at the same address every session shares");
  check((await steps(id)).some((s) => s.kind === "say" && s.text === "Done: Meanwhile, a note"), "what OpenCode replays as it loads is its steps after a restart, with none of it said on the thread again");
  check((await detail(id)).messages.filter((m) => m.text === "Done: Meanwhile, a note").length === 1, "its replayed reply isn't said twice");

  // ---------- one connection, many sessions ----------
  // OpenCode connects a folder to an MCP server once and shares that connection among its sessions. Every session's
  // tools are at the same address, and the call itself says which session made it, so a second session in the same
  // folder can't take the first one's thread (which is what a per-session address did: the last one loaded won).
  const second = await post("/api/launch", { agent: "opencode", root: project, prompt: "Second thread" });
  const other = await until(async () => (await state()).sessions.find((s) => s.launch === second.lid)?.id);
  const shared = new globalThis.URL(again?.url || "");
  const call = async (session: string, tool: string, args: object) => {
    const r = await fetch(`${shared.origin}/api/mcp?${shared.searchParams}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args, _meta: { "ai.opencode/sessionID": session } } }),
    });
    return (await r.json()) as Json;
  };
  await call(id, "ab_post", { title: "Thread one" });
  const posted = await call(other, "ab_post", { title: "Second thread" });
  const titles = await until(async () => {
    const s = await state();
    const one = s.sessions.find((x) => x.id === id)?.title;
    const two = s.sessions.find((x) => x.id === other)?.title;
    return one === "Thread one" && two === "Second thread" ? { one, two } : null;
  });
  check(titles?.one === "Thread one" && titles?.two === "Second thread", "one shared address, two sessions: each call writes to the session that made it, not the last one loaded");
  check((posted.result?.content?.[0]?.text || "") === "Thread updated.", "and the shared address answers the tool as usual");
} catch (e) {
  failures++;
  console.error(e);
} finally {
  server?.kill();
}
if (failures) console.log(`\nserver log:\n${serverLog.slice(-4000)}`);
console.log(failures ? `\n${failures} check(s) failed` : "\nAll OpenCode checks passed");
console.log(`(test data in ${HOME})`);
process.exit(failures ? 1 : 0);
