// Codex app items can arrive live or be read back from history. Never trust a caller to choose a
// resource, server, connector, registration or visibility. Nothing about this test uses a real account.
import assert from "node:assert/strict";
import { appNetwork } from "../plugin/shared/mcp-apps.ts";
import { codexApps, mcpToolApproval } from "../plugin/cli/runtimes/codex/mcp-apps.ts";
import { ConnectorApps } from "../plugin/shared/storage/connector-apps.ts";
import { DatabaseSync } from "./harness-sql.ts";

const prompt = { mode: "form", serverName: "weather", _meta: { codex_approval_kind: "mcp_tool_call", tool_name: "forecast", tool_params: { city: "Lisbon" } }, requestedSchema: { type: "object", properties: {} } };
assert.equal(mcpToolApproval(prompt)?.tool_name, "forecast");
assert.equal(mcpToolApproval({ ...prompt, mode: "url" }), undefined);
// Always allow is there only when Codex offers it, and says what Codex would remember: the tool, or for Computer Use the app.
const offers = (persist: unknown, more = {}) => mcpToolApproval({ ...prompt, ...more, _meta: { ...prompt._meta, persist } })?.always;
assert.equal(offers(["session", "always"]), "forecast call to " + prompt.serverName);
assert.equal(offers("always"), "forecast call to " + prompt.serverName);
for (const no of [undefined, "session", ["session"], { always: true }]) assert.equal(offers(no), undefined);
assert.equal(mcpToolApproval({ ...prompt, serverName: "codex_apps", _meta: { ...prompt._meta, persist: "always", connector_name: "Weather" } })?.always, "forecast call to Weather");
const mac = (message: string) => offers(["session", "always"], { serverName: "cua_repl", message });
assert.equal(mac('Allow Computer Use to use "Finder"?'), "Computer Use action in Finder");
assert.equal(mac("Allow ChatGPT to use Finder?"), "Computer Use action in Finder");
assert.equal(mac('Allow Computer Use to send a message to "Maria"?'), undefined);
assert.equal(mcpToolApproval({ ...prompt, _meta: {} }), undefined);
assert.equal(mcpToolApproval({ ...prompt, requestedSchema: { type: "object", properties: { code: { type: "string" } } } }), undefined);
assert.equal(mcpToolApproval({ ...prompt, _meta: { ...prompt._meta, tool_params: { body: "a".repeat(8100) } } }), undefined);

assert.deepEqual(appNetwork({ resourceDomains: ["https://cdn.example.org/", "https://agent.example.org", "https://*.example.org", "http://cdn.example.org", "https://127.0.0.1", "https://cdn.example.org/path", "https://*.example.net", "https://cdn.example.org; default-src *"], connectDomains: ["wss://live.example.org"] }, "agent.example.org"), {
  resourceDomains: ["https://cdn.example.org", "https://*.example.net"], connectDomains: ["wss://live.example.org"], frameDomains: [],
});
const uri = "ui://weather/forecast";
const original = { id: "call", type: "mcpToolCall", status: "completed", server: "codex_apps", environmentId: "local", tool: "weather.forecast", arguments: { city: "Lisbon" }, result: { content: [], structuredContent: null, isError: null, _meta: { display: 1 } }, appContext: { appName: "Weather", connectorId: "weather" }, mcpAppUi: { resourceUri: uri } };
const tools = {
  forecast: { name: original.tool, _meta: { ui: { resourceUri: uri } } },
  details: { name: "weather.details", _meta: { connector_id: "weather", ui: { visibility: ["app"] } } },
  secret: { name: "weather.secret", _meta: { connectorId: "weather", ui: { visibility: ["model"] } } },
  mail: { name: "mail.send", _meta: { connectorId: "mail" } },
};
let history = 0, called = 0;
let mimeType = "text/html;profile=mcp-app";
const apps = codexApps(async <T>(method: string, p: Record<string, unknown>) => {
  assert.equal(p.threadId, "thread");
  if (method === "thread/read") {
    history++;
    return { thread: { id: "thread", turns: [{ startedAt: 10, items: [original] }] } } as T;
  }
  assert.equal(p.server, original.server);
  assert.equal(p.environmentId, "local");
  if (method === "mcpServer/resource/read") {
    assert.equal(p.uri, uri);
    assert.equal(p.originCallId, "call");
    return { contents: [{ uri, mimeType, blob: Buffer.from("<h1>Olá</h1>").toString("base64") }] } as T;
  }
  assert.equal(method, "mcpServer/tool/call");
  called++;
  return { content: [{ type: "text", text: "Rain" }], structuredContent: null, _meta: null, isError: false } as T;
}, async () => [{ name: "codex_apps", environmentId: "local", tools }, { name: "codex_apps", environmentId: "remote", tools: {} }]);
assert.equal(apps.remember("other", { ...original, status: "failed" }), undefined);
assert.equal(apps.remember("other", { ...original, result: { content: null } }), undefined);
assert.equal(apps.remember("other", { ...original, mcpAppUi: null }), undefined);
assert.equal(apps.remember("other", { ...original, mcpAppUi: { resourceUri: "https://example.org" } }), undefined);
assert.equal(apps.remember("other", { ...original, mcpAppUi: null, mcpAppResourceUri: uri })?.title, "Weather");
await assert.rejects(apps.open("thread", "call", new Date(20000).toISOString()), /No app/);
const opened = await apps.open("thread", "call", undefined);
assert.ok("view" in opened);
assert.equal(opened.view.html, "<h1>Olá</h1>");
assert.deepEqual(opened.view.result, { content: [], _meta: { display: 1 } });
assert.deepEqual(opened.view.tools, ["weather.forecast", "weather.details"]);
assert.equal(history, 2);
assert.equal(called, 0);
const run = (name: string) => apps.open("thread", "call", undefined, { name, arguments: {} });
for (const name of ["weather.secret", "mail.send", "none"]) await assert.rejects(run(name), /cannot make/);
assert.equal(called, 0);
assert.deepEqual(await run("weather.details"), { result: { content: [{ type: "text", text: "Rain" }], isError: false } });
assert.equal(called, 1);
tools.details._meta.ui.visibility = ["model"];
await assert.rejects(run("weather.details"), /cannot make/);
assert.equal(called, 1);
mimeType = "text/html";
await assert.rejects(apps.open("thread", "call", undefined), /requested MCP app/);
mimeType = 'text/html;profile="mcp-app';
await assert.rejects(apps.open("thread", "call", undefined), /requested MCP app/);
mimeType = 'text/html; profile="mcp-app"';
assert.ok("view" in await apps.open("thread", "call", undefined));
tools.forecast._meta.ui.resourceUri = "ui://weather/changed";
await assert.rejects(run("weather.forecast"), /different app/);
assert.equal(history, 2);
console.log("PASS  history, registration, visibility, connector scope and resource validation");

const db = new DatabaseSync(":memory:");
db.exec(ConnectorApps.schema.join(";"));
const cards = new ConnectorApps(db);
const answer = (id: string) => ({
  server: "Weather", tool: "forecast", app: { id, result: { content: [], _meta: { private: true } } },
});
assert.equal(cards.keep("thread", answer("large"), { query: "a".repeat(2 * 1024 * 1024) }), false);
for (let i = 0; i <= 256; i++) assert.ok(cards.keep("thread", answer(String(i).padStart(3, "0")), { city: "Porto" }));
const labels = cards.labels("thread");
assert.equal(labels.length, 256);
assert.equal(labels[0].id, "connector-app:001");
assert.doesNotMatch(JSON.stringify(labels), /Porto|private/);
assert.equal(cards.get("other", labels[0].id), null);
assert.equal(cards.get("thread", labels[0].id).input.city, "Porto");
db.exec("update connector_apps set at = '2000-01-01T00:00:00.000Z' where id = '001'");
assert.equal(cards.get("thread", labels[0].id), null);
cards.prune();
assert.equal(cards.labels("thread").length, 255);
cards.forget("thread");
assert.equal(cards.get("thread", labels[1].id), null);
db.close();
console.log("PASS  connector snapshot bounds, isolation, expiration and removal");
