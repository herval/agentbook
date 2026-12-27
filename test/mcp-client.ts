#!/usr/bin/env node
// The MCP client that agentbook-server and a routine's code share (plugin/shared/mcp-client.ts), against a stand-in
// server (fake-mcp-remote.ts): MCP as of July 2026 and as it was before, JSON and streams of events, a session that
// lapses, arguments that go in headers too, and what it says when a server can't be used.
// Run: node test/mcp-client.ts

import http from "node:http";
import type { AddressInfo } from "node:net";
import { headerParams, headerValue, mcpClient } from "../plugin/shared/mcp-client.ts";
import type { McpError } from "../plugin/shared/mcp-client.ts";
import { startRemoteMcp } from "./fake-mcp-remote.ts";
import type { FakeRemote, RemoteMcp } from "./fake-mcp-remote.ts";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const servers: RemoteMcp[] = [];
const start = async (o: FakeRemote) => {
  const s = await startRemoteMcp(o);
  servers.push(s);
  return s;
};
const clientOf = (s: RemoteMcp, headers: Record<string, string> = {}) => mcpClient({ name: "Acme", url: s.mcp, headers: () => headers });
const failed = async (p: Promise<unknown>): Promise<Partial<McpError>> => p.then(() => ({}), (e) => e);
const methods = (s: RemoteMcp) => s.sent.map((x) => x.method).join(" ");

for (const speaks of ["before", "now"] as const) {
  const uri = "ui://acme/post";
  const s = await start({ speaks, tools: [
    { name: "show", _meta: { "ui/resourceUri": uri, ui: { visibility: ["model"] } } },
    { name: "move", _meta: { ui: { visibility: ["app"] } } },
    { name: "bad", _meta: { ui: { resourceUri: "https://example.org", visibility: "model" } } },
  ], resource: (uri) => ({ uri, text: "<p>App</p>" }) });
  const c = mcpClient({ name: "Acme", url: s.mcp, apps: true });
  const [show, move, bad] = await c.tools();
  const p = s.sent.find((r) => r.method === (speaks === "before" ? "initialize" : "tools/list")).params;
  const caps = speaks === "before" ? p.capabilities : (p._meta as Record<string, unknown>)["io.modelcontextprotocol/clientCapabilities"];
  check(JSON.stringify(caps).includes("text/html;profile=mcp-app") && show.ui.uri === uri && !show.ui.app && !move.ui.model && move.ui.app, speaks + ": advertises MCP Apps and respects both visibility directions");
  check(!bad.ui.uri && !bad.ui.app && !bad.ui.model, speaks + ": invalid metadata grants no access");
  check((await c.appContents(uri)).length === 1 && (await failed(c.appContents("file:///tmp/view"))).status === 400 && s.sent.filter((x) => x.method === "resources/read").length === 1, speaks + ": only ui resources reach the server");
}

// ---------- each way of talking, answering in JSON and in events ----------
for (const events of [false, true]) {
  const how = events ? "a stream of events" : "JSON";
  const now = await start({ speaks: "now", events });
  const a = clientOf(now);
  const said = await a.call("search", { q: "seats" });
  check(said.content[0].text === "search did it for anyone" && methods(now) === "server/discover tools/call", `a July 2026 server, in ${how}: asked which way it talks once, then called`);
  const call = now.sent.at(-1);
  check(call.headers["mcp-protocol-version"] === "2026-07-28" && call.headers["mcp-method"] === "tools/call" && call.headers["mcp-name"] === "search" && !call.headers["mcp-session-id"] && (call.params._meta as Record<string, { name?: string }>)["io.modelcontextprotocol/clientInfo"].name === "agentbook", "each request says its version, its method and who's asking, with no session");
  await a.call("search", {});
  check(methods(now) === "server/discover tools/call tools/call", "and isn't asked again");

  const before = await start({ speaks: "before", events });
  const b = clientOf(before);
  const old = await b.call("search", { q: "seats" });
  check(old.content[0].text === "search did it for anyone" && methods(before) === "server/discover initialize notifications/initialized tools/call", `a server from before, in ${how}: the old hello, once it doesn't know the new one`);
  check(before.sent.at(-1).headers["mcp-session-id"] && before.sent.at(-1).headers["mcp-protocol-version"] === "2025-11-25" && !before.sent.at(-1).params._meta && !before.sent.at(-1).headers["mcp-method"], "its requests name their session and the version it picked");
  check(before.calls.length === 1, "and finding out which way it talks never ran the tool twice");
  before.forgetSessions();
  await b.call("search", {});
  check(before.calls.length === 2 && methods(before).endsWith("tools/call tools/call") === false && methods(before).endsWith("initialize notifications/initialized tools/call"), "a session that lapsed is started again, and the call it turned away is made once more");
}
const both = await start({ speaks: "both" });
await clientOf(both).tools();
check(methods(both) === "server/discover tools/list", "a server that speaks both is talked to the new way");

// ---------- its tools ----------
const many = await start({ page: 3, tools: Array.from({ length: 8 }, (_, i) => ({ name: `t${i}`, description: `Tool ${i}`, readOnly: i % 2 === 0, title: `Tool number ${i}` })) });
const list = await clientOf(many).tools();
check(list.length === 8 && list[0].readOnly && !list[1].readOnly && list[7].name === "t7" && list[7].title === "Tool number 7" && many.sent.filter((x) => x.method === "tools/list").length === 3, "a list in pages is read to its end, with which tools are read-only");
const takes = { type: "object", properties: { region: { type: "string", "x-mcp-header": "Region" }, deep: { type: "object", properties: { n: { type: "integer", "x-mcp-header": "N" } } }, q: { type: "string" } } };
const wants = await start({ tools: [{ name: "sql", schema: takes }, { name: "bad", schema: { type: "object", properties: { x: { type: "number", "x-mcp-header": "X" } } } }] });
const w = clientOf(wants);
check((await w.tools()).map((t) => t.name).join() === "sql", "a tool whose headers are wrong is left out, as MCP has it");
await w.call("sql", { region: "us-west1", deep: { n: 4 }, q: "select 1" }, { schema: takes });
check(wants.sent.at(-1).headers["mcp-param-region"] === "us-west1" && wants.sent.at(-1).headers["mcp-param-n"] === "4" && !("mcp-param-q" in wants.sent.at(-1).headers), "arguments a tool wants in headers too are sent there");
await w.call("sql", { region: "eu" });
check(wants.calls.length === 2 && wants.sent.at(-1).headers["mcp-param-region"] === "eu", "and a call turned down for its headers is made again once with what the tool takes now");
check(headerParams({ type: "object", properties: { a: { type: "array", items: { type: "string", "x-mcp-header": "A" } } } }) === null && headerParams({ type: "object", properties: { a: { type: "string", "x-mcp-header": "A" }, b: { type: "string", "x-mcp-header": "a" } } }) === null && headerParams({ properties: { "x-mcp-header": { type: "string" } } })?.length === 0, "a header inside a list, or named twice, is wrong; an argument of that name isn't");
check(headerValue("us-west1") === "us-west1" && headerValue("Hello, 世界") === "=?base64?SGVsbG8sIOS4lueVjA==?=" && headerValue(" padded ") === "=?base64?IHBhZGRlZCA=?=" && headerValue("line1\nline2") === "=?base64?bGluZTEKbGluZTI=?=" && headerValue("=?base64?literal?=") === "=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=", "values are written in headers as MCP's own examples are");

// ---------- answers that aren't plain ----------
const odd = await start({
  tools: [
    { name: "twice", run: (a) => (a.requestState === "held" ? "done" : { resultType: "input_required", requestState: "held" }) },
    { name: "asks", run: () => ({ resultType: "input_required", inputRequests: { a: { method: "elicitation/create" } } }) },
    { name: "wrong", run: () => ({ resultType: "complete", isError: true, content: [{ type: "text", text: "No such label." }] }) },
    { name: "table", run: () => ({ resultType: "complete", content: [], structuredContent: { rows: 3 } }) },
  ],
});
const o = clientOf(odd);
check((await o.call("twice", {})).content[0].text === "done" && odd.calls.length === 1, "a server that wants the same call sent back to it gets it, with what it gave");
check(/asked the person something/.test((await failed(o.call("asks", {}))).message), "one that wants to ask the person mid-call is told no");
check((await o.call("wrong", {})).isError && ((await o.call("table", {})).structured as { rows: number }).rows === 3, "a tool's own error, and an answer in data, come back as they are");
const gone = await failed(o.call("nothing", {}));
check(gone.code === "rpc" && gone.rpc === -32602 && /Unknown tool: nothing/.test(gone.message), "a tool that isn't there: the server's own words");

// ---------- when it can't be used ----------
const locked = await start({ signin: "doc" });
const no = await failed(clientOf(locked).tools());
check(no.code === "unauthorized" && no.status === 401 && /resource_metadata=/.test(no.challenge), "one that wants a sign-in says so, and where");
const slow = await start({});
const s = clientOf(slow);
await s.tools();
slow.hold = new Promise(() => {});
const late = await failed(s.call("search", {}, { timeout: 300 }));
check(late.code === "timeout" && /Acme didn't answer in 0 s/.test(late.message), "one that doesn't answer is given up on");
const site = http.createServer((_, r) => r.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><h1>Acme</h1>"));
await new Promise((r) => site.listen(0, "127.0.0.1", () => r(null)));
const web = await failed(mcpClient({ name: "acme.dev", url: `http://127.0.0.1:${(site.address() as AddressInfo).port}/` }).tools());
check(web.code === "not_mcp", "a web page isn't an MCP server");
site.close();
site.closeAllConnections();
const off = await failed(mcpClient({ name: "acme.dev", url: "http://127.0.0.1:9/mcp" }).tools());
check(off.code === "unreachable" && /^Couldn't reach acme\.dev/.test(off.message), "nor is an address nothing answers at");

for (const x of servers) x.close();
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
