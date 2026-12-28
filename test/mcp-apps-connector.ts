// Real ab_mcp, a token-protected HTTP connector and the same sandbox used by runtime apps.
import { check, start, until } from "./harness-chrome.ts";
import { VIEW } from "./fake-mcp-app.ts";
import { startRemoteMcp } from "./fake-mcp-remote.ts";
import type { Json } from "./harness-types.ts";

const uri = "ui://weather/forecast.html";
const remote = await startRemoteMcp({
  title: "Weather", speaks: "before", signin: "token", events: true, page: 2,
  tools: [
    { name: "forecast", title: "Local forecast", readOnly: true, _meta: { ui: { resourceUri: uri, visibility: ["model"] } },
      run: () => ({ content: [{ type: "text", text: "Sunny" }], structuredContent: { degrees: 19 }, _meta: { private: "only-in-frame" } }) },
    { name: "detail", _meta: { ui: { visibility: ["app"] } }, run: () => "Rain in Porto." },
    { name: "hidden", _meta: { ui: { visibility: ["model"] } } },
    { name: "elsewhere", _meta: { connector_id: "elsewhere", ui: { visibility: ["app"] } } },
    { name: "broken", readOnly: true, _meta: { "ui/resourceUri": uri }, run: () => ({ content: [], isError: true }) },
    { name: "plain", readOnly: true, _meta: { ui: { resourceUri: "https://example.org" } } },
  ],
  resource: (uri) => ({ uri, mimeType: "text/html;profile=mcp-app", text: VIEW, _meta: { ui: { prefersBorder: true } } }),
});
const t = await start("mcp-apps-connector", 5750, 20, () => ({ AGENTBOOK_MCP_HOSTS: remote.host }));
const { req, cookie } = t;
const get = (p: string) => req("GET", p, { cookie });
const post = (p: string, body: object, as = cookie) => req("POST", p, { cookie: as, body });
const ab = async (args: object) => (await req("POST", "/api/mcp?proc=box-1", { body: {
  jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_mcp", arguments: { server: "Weather", ...args } },
} })).result;
const base = "/api/sessions/sess-a";
const reads = () => remote.sent.filter((x) => x.method === "resources/read");
const runs = (name: string) => remote.calls.filter((x) => x.tool === name);
try {
  const { connector } = await post("/api/connect", { url: remote.mcp, token: "acme-token" });
  const listed = (await ab({ action: "list" })).content[0].text;
  check(listed.includes("forecast") && !/detail|elsewhere/.test(listed), "app-only helpers are absent from the model catalog", listed);
  const direct = await ab({ action: "call", tool: "detail", reviewed: true });
  check(direct.isError && !runs("detail").length, "the model cannot request a helper by name or claim approval");
  await ab({ action: "call", tool: "broken" });
  await ab({ action: "call", tool: "plain" });
  const answer = await ab({ action: "call", tool: "forecast", args: { city: "Lisbon" } });
  check(!answer.isError && /Sunny.*interactive card/s.test(answer.content[0].text) && !/only-in-frame|degrees|acme-token/.test(JSON.stringify(answer)), "model gets text and a card notice, never private view fields");
  const steps = await until(async () => {
    const cards = (await get(base + "/steps")).steps?.filter((s: Json) => s.mcpApp);
    return cards?.length ? cards : null;
  });
  check(steps?.length === 1 && steps[0].mcpApp.tool === "forecast" && !/only-in-frame|Lisbon|Sunny|ui:\/\//.test(JSON.stringify(steps)), "only the successful app's label travels with the thread", JSON.stringify(steps));
  const step = steps[0].id;
  const endpoint = base + "/mcp-app";
  const call = { name: "detail", arguments: { city: "Porto", day: 4 } };
  const alice = (await req("POST", "/api/auth/test-person", { body: { username: "alice" } })).cookie;
  await t.hello({ proc: "box-2", session_id: "sess-b", label: "wren" });
  check((await post(endpoint, { step }, alice)).status >= 400 && (await post("/api/sessions/sess-b/mcp-app", { step })).status >= 400, "a different person or thread cannot open the result");
  for (const name of ["forecast", "hidden", "elsewhere", "DETAIL", "missing"]) {
    check((await post(endpoint, { step, call: { name, arguments: {} } })).status >= 400, "app refused " + name);
  }
  const tab = await t.openTab(cookie, 390, 844);
  await tab.go("#/threads/sess-a");
  const look = () => tab.js('document.querySelector(".mcp-app")?.innerText || document.body.innerText.slice(-400)');
  const has = (s: string) => until(async () => String(await look()).includes(s), 6000);
  check(await has("Local forecast") && !reads().length, "the title shows without fetching HTML in the background", await look());
  await tab.click(".mcp-head button[aria-expanded]");
  check(await has('"day": 3') && !runs("detail").length, "frame received original inputs, structured result and metadata, then requested a review", await look());
  check(reads().length === 1 && reads()[0].params.uri === uri && reads()[0].who === "token", "the hub read the advertised URI with the connector sign-in");
  await tab.click(".mcp-confirm .btn--line");
  check(await has('"day": 4') && !runs("detail").length, "declining sent nothing", await look());
  await tab.click(".mcp-confirm .btn--dark");
  check(await has("Pack a raincoat") && runs("detail").length === 1 && runs("detail")[0].args.day === 4, "Allow once runs the reviewed Ask-first helper and returns the result to the frame", await look());
  await post("/api/connect/" + connector.id, { tool: "detail", to: "off" });
  check((await post(endpoint, { step, call })).status >= 400 && runs("detail").length === 1, "switching off a helper takes effect on an open view");
  const again = (await post(endpoint, { step, uri: "ui://other", server: "other" })).view;
  check(again?.uri === uri && again.ui.prefersBorder && !again.tools.includes("detail") && runs("forecast").length === 1, "opening again cannot replace the resource or repeat the original tool");
  check(!t.errors.length, "no browser errors", JSON.stringify(t.errors));
  await t.restart("agentbook-cli");
  await t.restart("agentbook-server");
  const reopened = await until(async () => (await post(endpoint, { step })).view);
  check(reopened?.input.city === "Lisbon" && reopened.result.structuredContent.degrees === 19 && runs("forecast").length === 1, "the private snapshot and binding survive restarts without replaying a tool");
  remote.tools = remote.at.tools.map((x) => x.name === "forecast" ? { ...x, _meta: { ui: { resourceUri: "ui://weather/other" } } } : x);
  const before = reads().length;
  check((await post(endpoint, { step })).status >= 400 && reads().length === before, "an updated tool cannot switch the original view to another URI");
  remote.tools = remote.at.tools;
  remote.at.resource = () => ({ uri: "ui://other", mimeType: "text/html;profile=mcp-app", text: VIEW });
  check((await post(endpoint, { step })).status >= 400, "a substituted resource cannot receive the saved result");
  remote.at.resource = (uri) => ({ uri, mimeType: "text/html", text: VIEW });
  check((await post(endpoint, { step })).status >= 400, "plain HTML cannot open a card");
  await post("/api/connectors/" + connector.id + "/delete", {});
  check((await post(endpoint, { step })).status >= 400 && (await post(endpoint, { step, call })).status >= 400, "removing the connector revokes opens and actions");
} catch (e) {
  check(false, "shared connector app", String(e.stack || e));
} finally {
  await t.end();
}
