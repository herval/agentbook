#!/usr/bin/env node
// A stand-in for `opencode acp` in tests, shaped like the OpenCode 2.4.2 ACP server's answers (its initialize was run
// for real on 2026-11-28). Each call is logged to FAKE_OPENCODE_DIR/calls.jsonl.
//   opencode acp   ACP over stdio: initialize, session/new, session/load, session/resume, session/prompt,
//                  session/cancel. A prompt streams a `bash` tool call and replies "Done: <prompt>"; one that
//                  deletes something asks permission first; a "slow" one waits to be cancelled. A session it loads
//                  again replays its first prompt and reply, as OpenCode's does (kept in sessions.json).
// It takes MCP servers over HTTP, as OpenCode does.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

// An MCP server ACP gives a session: at an address, or a command to run.
export interface McpServer {
  name: string;
  type?: string;
  url?: string;
  command?: string;
  args?: string[];
}
// A message from the client: a request, or its answer to one of ours.
interface AcpMessage {
  id?: number;
  method?: string;
  params?: { sessionId?: string; cwd?: string; mcpServers?: McpServer[]; prompt?: { type: string; text: string }[] };
  result?: unknown;
}

const args = process.argv.slice(2);
const log = (entry: object) => fs.appendFileSync(path.join(process.env.FAKE_OPENCODE_DIR, "calls.jsonl"), JSON.stringify(entry) + "\n");
const SESSIONS = () => path.join(process.env.FAKE_OPENCODE_DIR, "sessions.json");
const readSessions = (): Record<string, { cwd?: string; prompt?: string }> => {
  try {
    return JSON.parse(fs.readFileSync(SESSIONS(), "utf8")) || {};
  } catch {
    return {};
  }
};
const remember = (sid: string, cwd: string | undefined, prompt?: string) => {
  const all = readSessions();
  all[sid] = { ...all[sid], ...(cwd ? { cwd } : {}), ...(prompt !== undefined ? { prompt } : {}) };
  fs.writeFileSync(SESSIONS(), JSON.stringify(all));
};

if (args[0] === "acp") {
  const send = (m: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  const update = (sessionId: string, u: object) => send({ method: "session/update", params: { sessionId, update: u } });
  const waiting = new Map<number, (result: unknown) => void>(); // our requests to the client
  const cancels = new Map<string, () => void>(); // session -> resolve
  let nextId = 1000;
  const ask = (method: string, params: object) => new Promise<{ outcome?: { outcome?: string; optionId?: string } }>((resolve) => (waiting.set(nextId, resolve), send({ id: nextId++, method, params })));

  const call = (sid: string, toolCallId: string, title: string, command: string) =>
    update(sid, { sessionUpdate: "tool_call", toolCallId, name: "bash", title, kind: "execute", status: "pending", locations: [], rawInput: { command, cwd: readSessions()[sid]?.cwd } });
  const finished = (sid: string, toolCallId: string, text: string, status = "completed") => update(sid, { sessionUpdate: "tool_call_update", toolCallId, status, content: [{ type: "content", content: { type: "text", text } }] });

  // A session loaded again replays its first prompt and reply, as OpenCode's does.
  function replay(sid: string) {
    const rec = readSessions()[sid];
    if (!rec?.prompt) return;
    update(sid, { sessionUpdate: "user_message_chunk", messageId: "user-1", content: { type: "text", text: rec.prompt } });
    update(sid, { sessionUpdate: "agent_message_chunk", messageId: "msg-1", content: { type: "text", text: `Done: ${rec.prompt}` } });
  }

  async function prompt(sid: string, text: string) {
    remember(sid, undefined, text);
    update(sid, { sessionUpdate: "agent_message_chunk", messageId: `msg-${Date.now()}`, content: { type: "text", text: "On it.\n" } });
    call(sid, "tc-1", "ls", "ls");
    finished(sid, "tc-1", "README.md");
    let stopReason = "end_turn";
    if (/delete|rm /i.test(text)) {
      call(sid, "tc-2", "rm -rf build", "rm -rf build");
      const r = await ask("session/request_permission", {
        sessionId: sid,
        toolCall: { toolCallId: "tc-2", name: "bash", title: "rm -rf build", kind: "execute", status: "pending", rawInput: { command: "rm -rf build" } },
        options: [
          { optionId: "once", name: "Allow once", kind: "allow_once" },
          { optionId: "always", name: "Always allow", kind: "allow_always" },
          { optionId: "reject", name: "Reject", kind: "reject_once" },
        ],
      });
      const allowed = r.outcome?.outcome === "selected" && (r.outcome.optionId === "once" || r.outcome.optionId === "always");
      log({ cmd: "permission", sessionId: sid, outcome: r.outcome });
      finished(sid, "tc-2", allowed ? "removed build" : "left it alone", allowed ? "completed" : "failed");
      update(sid, { sessionUpdate: "agent_message_chunk", messageId: "msg-2", content: { type: "text", text: allowed ? "Deleted the build folder." : "Left it alone." } });
    } else if (/slow/i.test(text)) {
      await new Promise<void>((resolve) => cancels.set(sid, resolve));
      stopReason = "cancelled";
    } else {
      update(sid, { sessionUpdate: "agent_message_chunk", messageId: "msg-2", content: { type: "text", text: `Done: ${text}` } });
    }
    return { stopReason };
  }

  readline.createInterface({ input: process.stdin }).on("line", async (line) => {
    const m: AcpMessage = JSON.parse(line);
    if (m.id != null && !m.method) {
      waiting.get(m.id)?.(m.result);
      return waiting.delete(m.id);
    }
    log({ cmd: "acp", args, cwd: process.cwd(), method: m.method, params: m.params });
    const p = m.params || {};
    switch (m.method) {
      case "initialize":
        return send({
          id: m.id,
          result: {
            protocolVersion: 1,
            agentCapabilities: {
              loadSession: true,
              mcpCapabilities: { http: true, sse: false },
              promptCapabilities: { embeddedContext: true, image: true },
              sessionCapabilities: { additionalDirectories: {}, close: {}, delete: {}, fork: {}, list: {}, resume: {} },
              _meta: { "opencode/child-session-updates": true },
            },
            authMethods: [{ description: "Run `opencode auth login` in the terminal", name: "Login with opencode", id: "opencode-login" }],
            _meta: { steering: { supported: true } },
            agentInfo: { name: "OpenCode", version: "2.4.2" },
          },
        });
      case "session/new": {
        const sid = `ses_${crypto.randomUUID().replace(/-/g, "")}`;
        remember(sid, p.cwd);
        return send({ id: m.id, result: { sessionId: sid, configOptions: [] } });
      }
      case "session/load":
        replay(p.sessionId);
        return send({ id: m.id, result: { configOptions: [] } });
      case "session/resume":
        return send({ id: m.id, result: { configOptions: [] } });
      case "session/prompt":
        return send({ id: m.id, result: await prompt(p.sessionId, p.prompt.map((c) => c.text).join("\n")) });
      case "session/cancel":
        return cancels.get(p.sessionId)?.();
      default:
        if (m.id != null) send({ id: m.id, error: { code: -32601, message: `fake opencode can't ${m.method}` } });
    }
  });
} else {
  console.error(`fake opencode: ${args.join(" ")}`);
  process.exit(1);
}
