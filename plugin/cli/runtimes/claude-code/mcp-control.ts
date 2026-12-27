// A private Claude Code control pipe in the thread's profile. Never resume the conversation or
// send a prompt. Claude owns the MCP clients, credentials, permission rules and tool hooks.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { claudeBin, cleanEnv } from "../../drivers/claude.ts";
import { AppError, object, type Obj } from "../../../shared/mcp-app-resource.ts";

type Approval = { tool: string; args: Obj; name: string; source: string };
type Pending = { id: string; approval?: Approval; resolve: (o: Obj) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

export function startClaudeMcp(cwd: string, onClose: () => void) {
  const child = spawn(claudeBin(), [
    "--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
    "--no-session-persistence", "--permission-prompt-tool", "stdio", "--permission-mode", "default",
  ], {
    cwd, stdio: ["pipe", "pipe", "ignore"],
    env: cleanEnv({ AGENTBOOK_OFF: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" }),
  });
  let serial = 0;
  let pending: Pending | undefined;
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(new Error("Claude Code disconnected"));
      pending = undefined;
    }
    onClose();
    child.stdin.end();
    if (child.exitCode === null && !child.signalCode) setTimeout(() => child.kill(), 1500).unref();
  }
  child.on("error", close);
  child.on("exit", close);
  child.stdin.on("error", close);
  child.stdout.on("error", close);

  function send(message: Obj) {
    child.stdin.write(JSON.stringify(message) + "\n");
  }

  createInterface({ input: child.stdout }).on("line", (line) => {
    if (closed) return;
    let data: Obj;
    try { data = object(JSON.parse(line)); } catch { return; }
    if (data.type === "control_request") {
      const p = object(data.request);
      const server = object(p.mcp_server);
      const a = pending?.approval;
      if (pending) pending.approval = undefined;
      // Only one ask, for the exact call the owner just approved. No elicitation or new rules.
      const allow = a && p.subtype === "can_use_tool" && p.checked_call_ask_only === true && !p.requires_user_interaction &&
        p.tool_name === a.tool && server.name === a.name && server.source === a.source && isDeepStrictEqual(p.input, a.args);
      const response = allow ? { behavior: "allow", updatedInput: p.input } : { behavior: "deny", message: "No matching approval." };
      send({ type: "control_response", response: { subtype: "success", request_id: data.request_id, response } });
      return;
    }
    const r = object(data.response);
    if (data.type !== "control_response" || !pending || r.request_id !== pending.id) return;
    const current = pending;
    pending = undefined;
    clearTimeout(current.timer);
    if (r.subtype === "success") return current.resolve(object(r.response));
    // Report the distinction Claude makes between a refusal and a withheld result. Raw errors
    // can include the arguments, credentials or private hook output.
    if (typeof r.error === "string") {
      if (r.error.startsWith("The tool did not run: ")) return current.reject(new AppError("Claude Code blocked the call."));
      if (r.error.startsWith("The tool ran, and its result was held back: ")) return current.reject(new AppError("Claude Code ran the tool but withheld the result."));
    }
    current.reject(new Error("Claude Code declined the request"));
  });

  function request(subtype: string, params: Obj = {}, approval?: Approval): Promise<Obj> {
    if (closed || pending) throw new AppError("The Claude Code connection is unavailable.");
    return new Promise((resolve, reject) => {
      const id = String(++serial);
      pending = { id, resolve, reject, approval, timer: setTimeout(close, approval ? 60e3 : 20e3) };
      send({ type: "control_request", request_id: id, request: { subtype, ...params } });
    });
  }

  return {
    close,
    async initialize() {
      const caps = (await request("initialize")).capabilities;
      // Older CLIs silently ignore check_permissions. Never issue mcp_call to one of those.
      return Array.isArray(caps) && caps.includes("mcp_call_check_permissions_v1") && caps.includes("mcp_call_result_not_for_model_v1");
    },
    async servers() {
      const rows = (await request("mcp_status")).mcpServers;
      if (!Array.isArray(rows)) throw new AppError("Claude Code didn't list any MCP servers.");
      return rows.map(object);
    },
    read: (serverName: string, uri: string) => request("mcp_read_resource", { serverName, uri }),
    call: (a: Approval) => request("mcp_call", {
      tool: a.tool, arguments: a.args, check_permissions: true, result_not_for_model: true, soft_error_result: true,
    }, a),
  };
}
