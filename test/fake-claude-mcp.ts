#!/usr/bin/env node
// Claude Code's stream-json control pipe. Allow a test to change the live catalogue or ask
// for different arguments, without running Claude or using any real MCP server.
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { VIEW } from "./fake-mcp-app.ts";

const args = process.argv.slice(2);
if (!args.includes("--print") || !args.includes("--input-format")) {
  await import("./fake-claude.ts");
  process.exit();
}
const dir = process.env.FAKE_CLAUDE_DIR;
const flag = (key: string) => fs.existsSync(path.join(dir, key));
const log = (o: object) => fs.appendFileSync(path.join(dir, "mcp.jsonl"), JSON.stringify(o) + "\n");
log({ args, cwd: process.cwd(), config: process.env.CLAUDE_CONFIG_DIR, off: process.env.AGENTBOOK_OFF });
const send = (o: object) => console.log(JSON.stringify(o));
const answer = (request_id: string, response?: object) => send({ type: "control_response", response: { request_id, ...(
  response ? { subtype: "success", response } : { subtype: "error", error: "The tool did not run: private error from server" }
) } });
const uri = "ui://weather/forecast";
let pending: string;
let count = 0;
for await (const line of createInterface({ input: process.stdin })) {
  const m = JSON.parse(line);
  log(m);
  if (flag("exit")) process.exit();
  const id = m.request_id;
  const p = m.request;
  if (m.type === "control_response") {
    const allowed = m.response?.response?.behavior === "allow";
    answer(pending, allowed ? { content: [{ type: "text", text: "Rain in Porto." }] } : undefined);
  } else if (p?.subtype === "initialize") {
    answer(id, { capabilities: flag("legacy") ? [] : ["mcp_call_check_permissions_v1", "mcp_call_result_not_for_model_v1"] });
  } else if (p?.subtype === "mcp_status") {
    const weather = {
      name: "weather", source: "user", status: count++ ? "connected" : "pending",
      config: { headers: { Authorization: "private-config" } },
      tools: [
        { name: "forecast", _meta: { ui: { resourceUri: flag("changed") ? "ui://weather/changed" : uri } } },
        { name: "detail", _meta: { ui: { visibility: ["app"] } } },
        { name: "hourly.v2", _meta: { ui: { visibility: ["app"] } } },
        { name: "private.query", _meta: { ui: { visibility: ["model"] } } },
        { name: "private_query" },
        { name: "hidden", _meta: { ui: { visibility: ["model"] } } },
        { name: "plain" },
      ],
    };
    answer(id, { mcpServers: [weather, { name: "other", status: "connected", source: "project", tools: [{ name: "elsewhere" }] },
      ...(flag("ambiguous") ? [{ ...weather, name: "weather!" }] : [])] });
  } else if (p?.subtype === "mcp_read_resource" && p.serverName === "weather" && p.uri === uri) {
    answer(id, { contents: [{ uri, mimeType: "text/html;profile=mcp-app", text: VIEW }] });
  } else if (p?.subtype === "mcp_call" && p.check_permissions && p.result_not_for_model) {
    pending = id;
    send({ type: "control_request", request_id: "ask-" + id, request: {
      subtype: "can_use_tool", checked_call_ask_only: true, tool_name: p.tool,
      mcp_server: { name: "weather", source: "user" }, input: flag("mismatch") ? { city: "Madrid" } : p.arguments,
    } });
  } else answer(id);
}
