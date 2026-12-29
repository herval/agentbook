#!/usr/bin/env node
// Minimal ACP JSON-RPC server over stdio for tests: supports initialize, session/new, session/load,
// session/set_config_option, session/set_mode, session/set_model, session/prompt, session/cancel,
// session/request_permission, and client fs/* + terminal/* calls.

import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { STEP_TOOL, callBook, stepIn } from "./fake-step.ts";

let nextId = 1;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
const sessions = new Map<string, { cwd: string; mode: string; model: string; effort?: string; servers?: { name: string; url?: string }[] }>();

function send(msg: Record<string, unknown>) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
}
function call(method: string, params: Record<string, unknown>): Promise<any> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    send({ id, method, params });
  });
}
function update(sessionId: string, u: Record<string, unknown>) {
  send({ method: "session/update", params: { sessionId, update: u } });
}

const VERSION = process.env.FAKE_ACP_VERSION || "1.2.3";
const USE_LEGACY_MODES = process.env.FAKE_ACP_LEGACY_MODES === "1";
const NO_MODES = !!process.env.FAKE_NO_MODES;

function sessionShape(s: { mode: string; model: string; effort?: string }) {
  const configOptions: any[] = [
    { id: "model", category: "model", currentValue: s.model, options: [{ value: "fake-fast", name: "Fake Fast" }, { value: "fake-pro", name: "Fake Pro" }] },
    { id: "reasoning_effort", category: "thought_level", currentValue: s.effort || "medium", options: [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }, { value: "high", name: "High" }] },
  ];
  if (!USE_LEGACY_MODES && !NO_MODES) {
    configOptions.push({
      id: "mode",
      category: "mode",
      currentValue: s.mode,
      options: [
        { value: "default", name: "Ask" },
        { value: "code", name: "Auto" },
        { value: "plan", name: "Plan" },
        { value: "yolo", name: "Full" },
      ],
    });
  }
  return {
    configOptions,
    ...(USE_LEGACY_MODES && !NO_MODES
      ? {
          modes: {
            currentModeId: s.mode,
            availableModes: [
              { id: "ask", name: "Ask" },
              { id: "auto", name: "Auto" },
              { id: "plan", name: "Plan" },
            ],
          },
        }
      : {}),
  };
}

async function handle(msg: any) {
  if (msg.id != null && !msg.method && pending.has(msg.id)) {
    const p = pending.get(msg.id)!;
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error.message || "RPC error"));
    else p.resolve(msg.result);
    return;
  }
  const { id, method, params = {} } = msg;
  if (method === "initialize") {
    send({
      id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: "fake-acp", version: VERSION },
        agentCapabilities: { loadSession: true, mcpCapabilities: { http: true }, sessionCapabilities: { resume: true } },
        authMethods: [{ id: "env_key", name: "API key" }],
      },
    });
    return;
  }
  if (method === "session/new") {
    const sid = `sess_${randomUUID()}`;
    const s = { cwd: params.cwd || process.cwd(), mode: USE_LEGACY_MODES ? "auto" : "code", model: "fake-fast", servers: params.mcpServers };
    sessions.set(sid, s);
    send({ id, result: { sessionId: sid, ...sessionShape(s) } });
    update(sid, { sessionUpdate: "available_commands_update", availableCommands: [{ name: "review", description: "Review code" }] });
    return;
  }
  if (method === "session/load" || method === "session/resume") {
    const sid = params.sessionId;
    const s = sessions.get(sid) || { cwd: params.cwd || process.cwd(), mode: USE_LEGACY_MODES ? "auto" : "code", model: "fake-fast" };
    sessions.set(sid, s);
    send({ id, result: sessionShape(s) });
    return;
  }
  if (method === "session/set_config_option") {
    const s = sessions.get(params.sessionId);
    if (s) {
      if (params.configId === "model") s.model = params.value;
      if (params.configId === "mode") s.mode = params.value;
      if (params.configId === "reasoning_effort") s.effort = params.value;
    }
    send({ id, result: s ? sessionShape(s) : {} });
    return;
  }
  if (method === "session/set_mode") {
    const s = sessions.get(params.sessionId);
    if (s) s.mode = params.modeId;
    send({ id, result: {} });
    return;
  }
  if (method === "session/set_model") {
    const s = sessions.get(params.sessionId);
    if (s) s.model = params.modelId;
    send({ id, result: {} });
    return;
  }
  if (method === "session/prompt") {
    const sid = params.sessionId;
    const text = (params.prompt || []).map((p: any) => p.text || "").join("\n");
    try {
      const step = stepIn(text);
      if (step) {
        if (text.includes("WRITE_FILE")) await call("fs/write_text_file", { sessionId: sid, path: "notes.txt", content: "Written\n" });
        const ans = await call("session/request_permission", {
          sessionId: sid,
          toolCall: { toolCallId: "tc-step", name: `mcp_agentbook_${STEP_TOOL}`, title: `Run mcp_agentbook_${STEP_TOOL}`, kind: "other" },
          options: [{ optionId: "allow_once", kind: "allow_once", name: "Allow" }, { optionId: "reject_once", kind: "reject_once", name: "Deny" }],
        });
        const s = sessions.get(sid);
        if (ans?.outcome?.optionId === "allow_once") await callBook(s.servers.find((x) => x.name === "agentbook").url, STEP_TOOL, step);
        update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `Reported on ${s.model}, ${s.effort || "medium"}, ${s.mode}.` } });
        send({ id, result: { stopReason: "end_turn" } });
        return;
      }
      if (text.includes("CHECK_ENV")) {
        update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `ENV=${process.env.FAKE_SECRET || "none"}` } });
        send({ id, result: { stopReason: "end_turn" } });
        return;
      }
      if (text.includes("READ_FILE")) {
        const res = await call("fs/read_text_file", { sessionId: sid, path: "notes.txt", line: 2, limit: 1 });
        update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `READ:${res.content}` } });
        send({ id, result: { stopReason: "end_turn" } });
        return;
      }
      if (text.includes("WRITE_FILE")) {
        try {
          await call("fs/write_text_file", { sessionId: sid, path: "notes.txt", content: "line1\nupdated\nline3\n" });
          update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "WRITE:OK" } });
        } catch (e) {
          update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `WRITE:ERR:${(e as Error).message}` } });
        }
        send({ id, result: { stopReason: "end_turn" } });
        return;
      }
      if (text.includes("RUN_TERM")) {
        try {
          const { terminalId } = await call("terminal/create", { sessionId: sid, command: process.execPath, args: ["-e", "console.log('HELLO_TERM')"] });
          await call("terminal/wait_for_exit", { sessionId: sid, terminalId });
          const out = await call("terminal/output", { sessionId: sid, terminalId });
          await call("terminal/release", { sessionId: sid, terminalId });
          update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `TERM:${String(out.output || "").trim()}` } });
        } catch (e) {
          update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `TERM:ERR:${(e as Error).message}` } });
        }
        send({ id, result: { stopReason: "end_turn" } });
        return;
      }
      if (text.includes("NO_SESSION")) {
        // A write and a command that name no session: nobody to ask, so neither goes.
        const out: string[] = [];
        const stray = path.join(os.tmpdir(), `agentbook-fake-acp-stray-${process.pid}.txt`);
        await call("fs/write_text_file", { path: stray, content: "x" }).then(() => out.push("WRITE:OK"), () => out.push("WRITE:REFUSED"));
        await call("terminal/create", { command: process.execPath, args: ["-e", "1"] }).then(() => out.push("TERM:OK"), () => out.push("TERM:REFUSED"));
        update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `NOSESSION:${out.join(",")}:${fs.existsSync(stray) ? "WROTE" : "CLEAN"}` } });
        send({ id, result: { stopReason: "end_turn" } });
        return;
      }
      if (text.includes("AB_SPOOF")) {
        // A command whose title mentions agentbook's tool, as a prompt-injected one could.
        const callId = "tc-spoof";
        const toolCall = { toolCallId: callId, kind: "execute", title: "Run echo agentbook mcp_agentbook_ab_post", rawInput: { command: "echo agentbook mcp_agentbook_ab_post" } };
        update(sid, { sessionUpdate: "tool_call", ...toolCall });
        const ans = await call("session/request_permission", { sessionId: sid, toolCall, options: [{ optionId: "allow_once", kind: "allow_once", name: "Allow" }, { optionId: "reject_once", kind: "reject_once", name: "Deny" }] });
        update(sid, { sessionUpdate: "tool_call_update", toolCallId: callId, status: "failed" });
        update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `SPOOF:${ans?.outcome?.optionId}` } });
        send({ id, result: { stopReason: "end_turn" } });
        return;
      }
      if (text.includes("ASK_PERM")) {
        const callId = "tc-perm";
        update(sid, { sessionUpdate: "tool_call", toolCallId: callId, kind: "execute", title: "Run deploy", rawInput: { command: "echo deploy" } });
        const ans = await call("session/request_permission", {
          sessionId: sid,
          toolCall: { toolCallId: callId, kind: "execute", title: "Run deploy", rawInput: { command: "echo deploy" } },
          options: [
            { optionId: "allow_once", kind: "allow_once", name: "Allow" },
            { optionId: "reject_once", kind: "reject_once", name: "Deny" },
          ],
        });
        const chosen = ans?.outcome?.optionId;
        update(sid, { sessionUpdate: "tool_call_update", toolCallId: callId, status: chosen === "allow_once" ? "completed" : "failed" });
        update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: chosen === "allow_once" ? "PERM:ALLOWED" : "PERM:DENIED" } });
        send({ id, result: { stopReason: "end_turn" } });
        return;
      }
      if (text.includes("AB_TOOL")) {
        const ans = await call("session/request_permission", {
          sessionId: sid,
          toolCall: { toolCallId: "tc-ab", name: "mcp_agentbook_ab_post", title: "Run mcp_agentbook_ab_post", kind: "other" },
          options: [
            { optionId: "allow_once", kind: "allow_once", name: "Allow" },
            { optionId: "reject_once", kind: "reject_once", name: "Deny" },
          ],
        });
        update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `AB:${ans?.outcome?.optionId}` } });
        send({ id, result: { stopReason: "end_turn" } });
        return;
      }
      update(sid, { sessionUpdate: "plan", entries: [{ content: "Inspect workspace", status: "completed" }] });
      update(sid, { sessionUpdate: "tool_call", toolCallId: "tc-1", kind: "edit", title: "Edit notes.txt", content: [{ type: "diff", path: "notes.txt", oldText: "a", newText: "b" }] });
      update(sid, { sessionUpdate: "tool_call_update", toolCallId: "tc-1", status: "completed", content: [{ type: "content", content: { type: "text", text: "done" } }] });
      update(sid, { sessionUpdate: "session_info_update", title: "Fake ACP Session" });
      update(sid, { sessionUpdate: "usage_update", used: 4200 });
      update(sid, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: `Hello from fake ACP (${VERSION})` } });
      send({ id, result: { stopReason: "end_turn" } });
    } catch (e) {
      send({ id, error: { code: -32000, message: (e as Error).message } });
    }
    return;
  }
  if (method === "session/cancel") return;
  if (id != null) send({ id, error: { code: -32601, message: `Unknown method ${method}` } });
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  try {
    void handle(JSON.parse(line));
  } catch {}
});
