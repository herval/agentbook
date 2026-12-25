// A stand-in for Browser MCP, as agentbook-cli runs it (plugin/cli/mcp-local.ts): an MCP server over stdin and stdout with
// one tool, browser. It writes down each start and each call in $BROWSER_MCP_HOME/seen.jsonl: its process, its folder,
// what of agentbook's environment reached it, and the commands. The commands are its own: `text <words>`, `picture`, `fail`,
// `die`, `where`, anything else says what it was asked. $BROWSER_MCP_HOME/broken: it ends as it starts.

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const HOME = process.env.BROWSER_MCP_HOME;
const seen = (o: object) => fs.appendFileSync(path.join(HOME, "seen.jsonl"), `${JSON.stringify({ pid: process.pid, ...o })}\n`);
if (fs.existsSync(path.join(HOME, "broken"))) process.exit(3);
seen({ start: process.cwd(), env: Object.keys(process.env).filter((k) => /AGENTBOOK|CLAUDE|SECRET/.test(k)) });
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const say = (id: unknown, more: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...more })}\n`);
const words = (text: string, more: object = {}) => ({ content: [{ type: "text", text }], ...more });
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.id === undefined) return;
  if (m.method === "initialize") return say(m.id, { result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "Browser MCP", version: "0" } } });
  if (m.method !== "tools/call") return say(m.id, { error: { code: -32601, message: "Method not found" } });
  const commands = String(m.params.arguments?.commands ?? "");
  seen({ call: commands });
  if (commands === "die") process.exit(7);
  if (commands === "picture") return say(m.id, { result: { content: [{ type: "image", mimeType: "image/png", data: PNG }] } });
  if (commands === "fail") return say(m.id, { result: words("No browser is connected. Install the Browser MCP extension.", { isError: true }) });
  say(m.id, { result: words(commands === "where" ? process.cwd() : `✓ ${commands}`) });
}).on("close", () => process.exit(0));
