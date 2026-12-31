#!/usr/bin/env node
// An `agy acp` stand-in, shaped like Antigravity CLI 1.5.13's: tool calls with agy's own names and inputs
// (run_command's CommandLine, mcp_agentbook_ab_post, or 1.5.32's call_mcp_tool around ab_post), its model, thinking level and mode as config options, a
// permission asked before each MCP tool, and before each command and edit in Default mode (in Auto, only before an
// irreversible command or an edit outside the folder), sessions it loads and replays, and its transcript
// (AGENTBOOK_AGY_DATA/brain/<session>/.system_generated/logs/transcript.jsonl), but for sessions in a folder named
// no-transcript. Each session's history is kept in FAKE_AGY_DIR, so a new process can load it. A command it runs as a
// background task outlives its turn, and when it ends agy wakes by itself, with no prompt, as 1.5.13 does over ACP. No
// Google account or model call is involved.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { STEP_TOOL, callBook, goalRound, stepIn } from "./fake-step.ts";

if (process.argv[2] !== "acp") process.exit(1);
const dir = process.env.FAKE_AGY_DIR;
const log = (v) => fs.appendFileSync(path.join(dir, "calls.jsonl"), JSON.stringify({ ...v, pid: process.pid }) + "\n");
log({ cmd: "started", args: process.argv.slice(2) });
const skipPermissions = process.argv.includes("--dangerously-skip-permissions");
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const update = (sessionId, u) => send({ method: "session/update", params: { sessionId, update: u } });
// Each model's thinking levels, as 1.5.32 has them: xhigh on some, and none on one. What a session is on now is all it says.
const LEVELS: Record<string, string[]> = { "gemini-4-neon-medium": ["low", "medium", "high"], "gemini-4-neon-high": ["low", "medium", "high", "xhigh"], "claude-sonnet-5-5": ["low", "medium", "high"], "gemini-pro-orchestrator": [] };
const MODELS = Object.keys(LEVELS);
const MODES = ["default", "accept-edits", "auto", "plan"];
const options = (s) => [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: s.model, options: MODELS.map((value) => ({ value, name: value.replace(/-/g, " ") })) },
  ...(LEVELS[s.model].length ? [{ id: "thought_level", name: "Thinking level", category: "thought_level", type: "select", currentValue: s.level, options: LEVELS[s.model].map((value) => ({ value, name: value })) }] : []),
  // FAKE_NO_MODES: as an agy from before it could be put in one.
  ...(process.env.FAKE_NO_MODES ? [] : [{ id: "mode", name: "Mode", category: "mode", type: "select", currentValue: s.mode, options: MODES.map((value) => ({ value, name: value })) }]),
];
const saved = (id) => path.join(dir, `session-${id}.json`);
// Its slash commands, said as a session starts or loads.
const commands = (id) => update(id, { sessionUpdate: "available_commands_update", availableCommands: [{ name: "goal", description: "Run until the specified goal is completely finished." }, { name: "plan", description: "Plan carefully before executing a task." }] });
// Its transcript, as agy writes it: one record a step, a tool call's arguments JSON-encoded.
const record = (id, s, r) => {
  if (s.cwd.includes("no-transcript")) return;
  const file = path.join(process.env.AGENTBOOK_AGY_DATA, "brain", id, ".system_generated", "logs", "transcript.jsonl");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  s.step = (s.step ?? -1) + 1;
  fs.appendFileSync(file, JSON.stringify({ step_index: s.step, status: "DONE", created_at: new Date().toISOString(), ...r }) + "\n");
};
const called = (name, input) => ({ name, args: Object.fromEntries(Object.entries(input).map(([k, v]) => [k, JSON.stringify(v)])) });
const keep = (id, s) => fs.writeFileSync(saved(id), JSON.stringify({ cwd: s.cwd, model: s.model, level: s.level, mode: s.mode, history: s.history, step: s.step }));
const sessions = new Map<string, any>();
let firstServerUrl: string | null = null;
const waiting = new Map<number, (v: any) => void>();
let seq = 1000;
const permission = (sessionId, toolCall) =>
  skipPermissions ? Promise.resolve({ outcome: { outcome: "selected", optionId: "allow" } }) : new Promise<any>((resolve) => {
    const id = seq++;
    waiting.set(id, resolve);
    send({ id, method: "session/request_permission", params: { sessionId, toolCall, options: [{ kind: "allow_once", optionId: "allow", name: "Allow" }, { kind: "allow_always", optionId: "allow_always", name: "Always allow" }, { kind: "reject_once", optionId: "reject", name: "Deny" }] } });
  });
// What it says and does, as it says it live, and kept for a replay.
const emit = (id, s, u) => {
  update(id, u);
  s.history.push(u);
};
function reply(id, s, text) {
  update(id, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Private reasoning." } });
  for (const chunk of text.split(/(\s+)/)) update(id, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chunk } });
  s.history.push({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
  record(id, s, { source: "MODEL", type: "PLANNER_RESPONSE", model: `${s.model}-${s.level}`, thinking: "Private reasoning.", content: text });
  update(id, { sessionUpdate: "usage_update", used: 321, size: 1000000 });
}
// A command run as a background task (its WaitMsBeforeAsync passed): its call stays in_progress as the turn ends. Once
// it ends (here, once FAKE_AGY_DIR/<release> exists), agy wakes by itself and works on with no prompt running: the
// call's update, a thought, a command, its answer, each answer ending in a usage_update, and no result. A slow one's
// command waits until a session/cancel fails it, and then nothing more comes, as with real agy.
async function background(id, s, text, line = "") {
  const release = path.join(dir, /until (\S+)/.exec(text)?.[1] || "release");
  const input = { CommandLine: "npm run build", IsDaemon: false, WaitMsBeforeAsync: 1000, toolSummary: "Build it" };
  const call = { toolCallId: crypto.randomUUID(), name: "run_command", args: input, rawInput: input, title: input.CommandLine, kind: "execute", status: "in_progress" };
  emit(id, s, { sessionUpdate: "tool_call", ...call });
  record(id, s, { source: "MODEL", type: "PLANNER_RESPONSE", model: `${s.model}-${s.level}`, tool_calls: [called(call.name, input)] });
  record(id, s, { source: "MODEL", type: "GENERIC", status: "RUNNING", content: `Tool is running as a background task with task id: ${id}/task-${s.step}` });
  reply(id, s, `Started the build in the background.${line && `\n\n${line}`}`);
  (async () => {
    while (!fs.existsSync(release)) await new Promise((r) => setTimeout(r, 100));
    emit(id, s, { sessionUpdate: "tool_call_update", toolCallId: call.toolCallId, status: "completed", content: [{ type: "content", content: { type: "text", text: "Command exited with code 0." } }] });
    record(id, s, { source: "SYSTEM", type: "SYSTEM_MESSAGE", content: `Task id "${id}/task" finished with result: Command exited with code 0.` });
    update(id, { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Private reasoning." } });
    update(id, { sessionUpdate: "usage_update", used: 400, size: 1000000 });
    const slow = /slow/.test(text);
    const check = { CommandLine: slow ? "npm test" : "ls dist", WaitMsBeforeAsync: 60000, toolSummary: "Check the build" };
    const next = { toolCallId: crypto.randomUUID(), name: "run_command", args: check, rawInput: check, title: check.CommandLine, kind: "execute", status: "in_progress" };
    emit(id, s, { sessionUpdate: "tool_call", ...next });
    record(id, s, { source: "MODEL", type: "PLANNER_RESPONSE", model: `${s.model}-${s.level}`, tool_calls: [called(next.name, check)] });
    if (slow) await new Promise<void>((resolve) => (s.cancel = resolve));
    emit(id, s, { sessionUpdate: "tool_call_update", toolCallId: next.toolCallId, status: slow ? "failed" : "completed", content: [{ type: "content", content: { type: "text", text: slow ? "Cancelled" : "dist/app.js" } }] });
    record(id, s, { source: "MODEL", type: "GENERIC", status: slow ? "ERROR" : "DONE", content: slow ? "Cancelled" : "dist/app.js" });
    if (!slow) reply(id, s, `The build finished: dist/app.js.${line && `\n\n${line}`}`);
    keep(id, s);
  })();
  return { stopReason: "end_turn" };
}
// A pipeline's step, reported as agy calls an MCP server's tool: once that's allowed.
async function step(id, s, args) {
  const call = { toolCallId: crypto.randomUUID(), name: `mcp_agentbook_${STEP_TOOL}`, args, rawInput: args, title: `Run mcp_agentbook_${STEP_TOOL}`, kind: "other", status: "pending" };
  emit(id, s, { sessionUpdate: "tool_call", ...call });
  const allowed = (await permission(id, call)).outcome?.optionId === "allow";
  if (allowed) log({ cmd: "step", result: await callBook(s.servers.find((x) => x.name === "agentbook").url, STEP_TOOL, args) });
  emit(id, s, { sessionUpdate: "tool_call_update", toolCallId: call.toolCallId, status: allowed ? "completed" : "failed", content: [] });
  reply(id, s, allowed ? "Reported the step." : "Couldn't report the step.");
  return { stopReason: "end_turn" };
}
// A round of a goal agentbook runs itself (kit/goal.ts), as fake-step.ts's FAKE_GOAL says: it edits a file or runs a
// command, calls a tool of agentbook's, and ends its reply with the line it was asked for, once `why` says what's in it.
async function round(id, s) {
  const r = goalRound();
  // As long as a model takes, at the least: what a round did is told from the one before by when.
  if (await cancelled(s, 20)) return { stopReason: "cancelled" };
  if (r.end === "usage") throw new Error(r.why || "Individual quota reached.");
  if (r.leaves) return background(id, s, `until ${r.leaves}`, `Goal not met: ${r.why}`);
  if (!r.talks) {
    const file = path.join(s.cwd, "README.md");
    const input = r.looks ? { CommandLine: "ls", WaitMsBeforeAsync: 5000 } : { TargetFile: file };
    const call = { toolCallId: crypto.randomUUID(), name: r.looks ? "run_command" : "replace_file_content", args: input, rawInput: input, title: r.looks ? "ls" : "Edit README.md", kind: r.looks ? "execute" : "edit", status: "in_progress", locations: [{ path: file }], ...(r.looks ? {} : { content: [{ type: "diff", path: file, oldText: "before\n", newText: "after\n" }] }) };
    emit(id, s, { sessionUpdate: "tool_call", ...call });
    emit(id, s, { sessionUpdate: "tool_call_update", toolCallId: call.toolCallId, status: "completed", content: [] });
  }
  if (r.call) {
    const [tool, args] = r.call;
    const call = { toolCallId: crypto.randomUUID(), name: `mcp_agentbook_${tool}`, args, rawInput: args, title: `Run mcp_agentbook_${tool}`, kind: "other", status: "pending" };
    emit(id, s, { sessionUpdate: "tool_call", ...call });
    await permission(id, call);
    log({ cmd: "called", tool, result: await callBook(s.servers.find((x) => x.name === "agentbook").url, tool, args) });
    emit(id, s, { sessionUpdate: "tool_call_update", toolCallId: call.toolCallId, status: "completed", content: [] });
  }
  if (await cancelled(s, r.ms || 100)) return { stopReason: "cancelled" };
  const how = r.end === "done" ? "met" : r.end ? "blocked" : "not met";
  reply(id, s, `${r.say || "Went on."}${r.why ? `\n\nGoal ${how}: ${r.why}` : ""}`);
  return { stopReason: "end_turn", usage: { inputTokens: 1000, outputTokens: 100, cachedReadTokens: 5000, totalTokens: 6100 } };
}
// Whether it's cancelled within so long.
const cancelled = (s, ms) =>
  new Promise<boolean>((resolve) => {
    const t = setTimeout(() => resolve(false), ms);
    s.cancel = () => (clearTimeout(t), resolve(true));
  });
async function prompt(id, s, text) {
  s.history.push({ sessionUpdate: "user_message_chunk", content: { type: "text", text } });
  keep(id, s);
  record(id, s, { source: "USER_EXPLICIT", type: "USER_INPUT", content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>` });
  if (/^(Your goal:|\[Goal check|\[News for your goal)/.test(text)) return round(id, s);
  if (/^fail/.test(text)) throw new Error("Upstream unavailable");
  // Picked up after a restart, it goes on with that.
  if (/^agentbook: agentbook restarted/.test(text)) text = s.history.filter((u) => u.sessionUpdate === "user_message_chunk").map((u) => u.content.text).findLast((x) => /^linger/.test(x)) || text;
  // Until FAKE_AGY_DIR/<release> exists.
  if (/^linger/.test(text)) {
    while (!fs.existsSync(path.join(dir, /until (\S+)/.exec(text)?.[1] || "release"))) if (await cancelled(s, 100)) return { stopReason: "cancelled" };
    reply(id, s, `Done: ${text}`);
    return { stopReason: "end_turn" };
  }
  if (text === "Hit the quota") {
    reply(id, s, "\n⚠ Individual quota reached. Resets in 2h23m20s.\n");
    return { stopReason: "end_turn" };
  }
  if (/^background/.test(text)) return background(id, s, text);
  if (/^crash/.test(text)) {
    console.error("Antigravity test process crashed");
    process.exit(12);
  }
  emit(id, s, { sessionUpdate: "plan", entries: [{ content: "Read the files", status: "completed", priority: "medium" }] });
  if (s.history.filter((u) => u.sessionUpdate === "user_message_chunk").length === 1) update(id, { sessionUpdate: "session_info_update", title: "Reading the files" });
  if (/^(Shared |Wrapped )?Headline: /i.test(text)) {
    const shared = /^Shared /i.test(text);
    const wrapped = /^Wrapped /i.test(text);
    const title = text.replace(/^(Shared |Wrapped )?Headline: /i, "");
    const toolCallId = crypto.randomUUID();
    const input: Record<string, any> = wrapped ? { Arguments: { title }, ServerName: "agentbook", ToolName: "ab_post" } : { title, toolSummary: "Set thread headline" };
    const call = wrapped
      ? { toolCallId, name: "call_mcp_tool", args: input, title: "MCP Tool ab_post", kind: "execute", status: "pending", rawInput: input }
      : { toolCallId, name: "mcp_agentbook_ab_post", args: input, title: "Run mcp_agentbook_ab_post", kind: "other", status: "pending", rawInput: input };
    emit(id, s, { sessionUpdate: "tool_call", ...call });
    record(id, s, { source: "MODEL", type: "PLANNER_RESPONSE", model: `${s.model}-${s.level}`, tool_calls: [called(call.name, input)] });
    const answer = await permission(id, call);
    log({ cmd: "permission", sessionId: id, tool: "ab_post", wrapped, outcome: answer.outcome });
    const srvUrl = shared ? firstServerUrl : s.servers.find((x) => x.name === "agentbook")?.url;
    const r = await fetch(srvUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_post", arguments: { title } } }) });
    log({ cmd: "tool", result: await r.json() });
    emit(id, s, { sessionUpdate: "tool_call_update", toolCallId, status: "completed", content: [{ type: "content", content: { type: "text", text: "Thread updated." } }] });
    record(id, s, { source: "MODEL", type: "GENERIC", content: "Thread updated." });
    reply(id, s, "Set the headline.");
    return { stopReason: "end_turn" };
  }
  const edit = /^edit/i.test(text);
  const outside = /outside/i.test(text);
  const slow = /^slow/i.test(text);
  const irreversible = /^delete/i.test(text);
  // Auto: edits in the folder and safe commands go ahead; Plan: only a safe command (reading) does; Default asks for all.
  const ask = !skipPermissions && (s.mode === "auto" ? (edit ? outside : irreversible) : s.mode === "plan" ? edit || irreversible : true);
  const file = outside ? path.join(path.dirname(s.cwd), "OUTSIDE.md") : path.join(s.cwd, "README.md");
  const command = irreversible ? "rm -rf build" : slow ? "sleep 600" : "ls";
  const name = edit ? "replace_file_content" : "run_command";
  const input = edit ? { TargetFile: file, toolSummary: "Edit the README" } : { CommandLine: command, WaitMsBeforeAsync: 5000, toolSummary: "Run it" };
  const call = { toolCallId: crypto.randomUUID(), name, args: input, rawInput: input, title: edit ? `Edit ${path.basename(file)}` : command, kind: edit ? "edit" : "execute", status: ask ? "pending" : "in_progress", locations: [{ path: file }], ...(edit ? { content: [{ type: "diff", path: file, oldText: "before\n", newText: "after\n" }] } : {}) };
  emit(id, s, { sessionUpdate: "tool_call", ...call });
  record(id, s, { source: "MODEL", type: "PLANNER_RESPONSE", model: `${s.model}-${s.level}`, tool_calls: [called(name, input)] });
  let allowed = true;
  if (ask) {
    const answer = await permission(id, call);
    log({ cmd: "permission", sessionId: id, outcome: answer.outcome });
    allowed = answer.outcome?.optionId === "allow";
  }
  if (slow) await new Promise<void>((resolve) => (s.cancel = resolve));
  emit(id, s, { sessionUpdate: "tool_call_update", toolCallId: call.toolCallId, status: allowed ? "completed" : "failed", content: [{ type: "content", content: { type: "text", text: allowed ? "README.md" : "Denied" } }] });
  record(id, s, { source: "MODEL", type: "GENERIC", status: allowed ? "DONE" : "ERROR", content: allowed ? "README.md" : "Denied" });
  if (!slow) reply(id, s, allowed ? `Done: ${text}` : "Left it alone.");
  return { stopReason: slow ? "cancelled" : "end_turn" };
}
const input = readline.createInterface({ input: process.stdin });
input.on("close", () => process.exit(0));
input.on("line", async (line) => {
  const m = JSON.parse(line);
  if (!m.method) {
    waiting.get(m.id)?.(m.result);
    waiting.delete(m.id);
    return;
  }
  log({ method: m.method, params: m.params });
  const p = m.params || {};
  let s = sessions.get(p.sessionId);
  try {
    let result;
    switch (m.method) {
      case "initialize":
        result = { protocolVersion: 1, agentInfo: { name: "Antigravity ACP Server", version: "test" }, agentCapabilities: { loadSession: true, mcpCapabilities: { http: true }, promptCapabilities: { image: true, embeddedContext: true }, sessionCapabilities: { close: {} } }, authMethods: [{ id: "oauth-personal", name: "Log in with Google" }] };
        break;
      case "session/new": {
        if (fs.existsSync(path.join(dir, "needs-auth"))) throw Object.assign(new Error("Authentication required"), { code: -32000 });
        const id = crypto.randomUUID();
        s = { cwd: p.cwd, servers: p.mcpServers, model: MODELS[0], level: "medium", mode: "default", history: [] };
        firstServerUrl ||= p.mcpServers?.find((x) => x.name === "agentbook")?.url || null;
        sessions.set(id, s);
        keep(id, s);
        commands(id);
        result = { sessionId: id, configOptions: options(s) };
        break;
      }
      case "session/load": {
        const was = JSON.parse(fs.readFileSync(saved(p.sessionId), "utf8"));
        s = { ...was, cwd: p.cwd, servers: p.mcpServers };
        firstServerUrl ||= p.mcpServers?.find((x) => x.name === "agentbook")?.url || null;
        sessions.set(p.sessionId, s);
        commands(p.sessionId);
        for (const u of s.history) update(p.sessionId, u);
        result = { configOptions: options(s) };
        break;
      }
      case "session/set_config_option":
        if (p.configId === "model" && MODELS.includes(p.value)) {
          // A test that wants the time before a prompt long says so with this file.
          if (fs.existsSync(path.join(dir, "slow-model"))) await new Promise((r) => setTimeout(r, 2000));
          s.model = p.value;
          if (!LEVELS[s.model].includes(s.level)) s.level = "medium";
        } else if (p.configId === "thought_level" && LEVELS[s.model].includes(p.value)) s.level = p.value;
        else if (p.configId === "thought_level") throw Object.assign(new Error(`Thinking level "${p.value}" is not offered for model "${s.model}"`), { code: -32602 });
        else if (p.configId === "mode" && MODES.includes(p.value)) s.mode = p.value;
        else throw new Error(`Unknown value ${p.value} for ${p.configId}`);
        keep(p.sessionId, s);
        result = { configOptions: options(s) };
        setImmediate(() => update(p.sessionId, { sessionUpdate: "config_option_update", configOptions: options(s) }));
        break;
      case "session/prompt":
        if (s.busy) {
          log({ cmd: "busy" });
          throw new Error("A prompt is already running");
        }
        s.busy = true;
        try {
          const args = stepIn(p.prompt.map((x) => x.text).join("\n"));
          // No agent answers in the millisecond it's asked, which would have its steps as old as its turn.
          if (process.env.FAKE_GOAL) await new Promise((r) => setTimeout(r, 5));
          result = args ? await step(p.sessionId, s, args) : await prompt(p.sessionId, s, p.prompt[0].text);
        } finally {
          s.busy = false;
          keep(p.sessionId, s);
        }
        break;
      case "session/cancel":
        s?.cancel?.();
        return;
      case "session/close":
        sessions.delete(p.sessionId);
        result = {};
        break;
      default:
        throw new Error(`Unknown method ${m.method}`);
    }
    send({ id: m.id, result });
  } catch (e) {
    send({ id: m.id, error: { code: e.code || -32603, message: e.message } });
  }
});
