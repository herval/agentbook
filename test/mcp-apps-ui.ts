// A real thread and the sandbox handshake, with the same Codex stand-in as the commands tests.
import fs from "node:fs";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";
import { spawnTied } from "./harness.ts";

const VIEW = `<!doctype html><html><body><h2>Forecast</h2><p id="weather"></p><script>
const send = (method, params = {}, id) => parent.postMessage({ jsonrpc: "2.0", method, params, id }, "*");
let city;
const request = (id) => send("tools/call", { name: "detail", arguments: { city: "Porto", day: id } }, id);
addEventListener("message", async ({data:m}) => {
  if (m.id === 1 && m.result) send("ui/notifications/initialized");
  if (m.method === "ui/notifications/tool-input") city = m.params.arguments.city;
  if (m.method === "ui/notifications/tool-result") {
    document.querySelector("#weather").textContent = city + " " + m.params.structuredContent.degrees + "°";
    if (city !== "Lisbon" || m.params.structuredContent.degrees !== 19) return;
    if (!m.params._meta) return send("tools/call", { name: "detail", arguments: {} }, 11);
    try { void top.document; return; } catch {}
    try { await fetch("https://invalid.invalid/"); return; } catch {}
    send("ui/notifications/size-changed", { height: 188 });
    send("tools/call", { name: "hidden", arguments: {} }, 2);
  }
  if (m.id === 2 && m.error) request(3);
  if (m.id === 3 && m.error) request(4);
  if (m.id === 4 && m.result?.content[0].text === "Rain in Porto.") send("ui/message", { content: [{ type: "text", text: "Pack a raincoat" }] }, 5);
  if (m.id === 11 && m.result?.isError) document.title = "Offline forecast";
});
send("ui/initialize", { protocolVersion:"2026-01-26", appCapabilities:{}, appInfo:{ name:"Forecast", version:"1" } }, 1);
</script></body></html>`;
let log: string;
const t = await start("mcp-apps", 5730, 20, (home) => {
  const sock = path.join(home, "codex.sock");
  log = path.join(home, "codex.jsonl");
  const file = path.join(home, "forecast.html");
  fs.writeFileSync(file, VIEW);
  spawnTied(process.execPath, [path.join(import.meta.dirname, "fake-codex.ts"), sock, log, path.join(home, "dev", "app")], { stdio: "ignore", env: { ...process.env, FAKE_MCP_VIEW: file } });
  return { AGENTBOOK_CODEX: "1", AGENTBOOK_CODEX_SOCK: sock, AGENTBOOK_CODEX_SYNC_MS: "500", AGENTBOOK_CODEX_HOME: path.join(home, "codex"), AGENTBOOK_CODEX_BIN: path.join(import.meta.dirname, "fake-codex-cli.ts") };
});
const { cookie, req } = t;
const calls = (method: string) => fs.readFileSync(log, "utf8").trim().split("\n").map((s) => JSON.parse(s)).filter((r) => r.method === method);
const base = "/api/sessions/th-live";
try {
  await until(async () => (await req("GET", base, { cookie })).id === "th-live");
  await req("POST", base + "/messages", { cookie, body: { text: "weather app" } });
  const approval = await until(async () => (await req("GET", base, { cookie })).questions?.find((q) => q.kind === "permission" && q.tool_name === "forecast" && !q.answered));
  check(approval?.detail.includes("weather") && approval?.preview.includes("Lisbon"), "the initial Codex tool request shows the server and arguments");
  if (!approval) throw new Error("Missing forecast approval");
  await req("POST", "/api/questions/" + approval.id + "/answer", { cookie, body: { value: "allow" } });
  const step = await until(async () => (await req("GET", base + "/steps", { cookie })).steps?.find((s) => s.mcpApp));
  const grant = fs.readFileSync(log, "utf8").trim().split("\n").map((s) => JSON.parse(s)).find((r) => r.answer === "forecast")?.result;
  check(grant?.action === "accept" && !grant._meta && !Object.keys(grant.content).length, "Codex received a one-time grant");
  check(step && !/private-forecast|Lisbon|ui:\/\//.test(JSON.stringify(step)), "only the label travels with the step", JSON.stringify(step));
  if (!step) throw new Error("Missing app step");
  const endpoint = base + "/mcp-app";
  const sandbox = "/api/mcp-apps/sandbox";
  const offlineHeaders = (await req("GET", sandbox, { cookie })).headers;
  check(offlineHeaders.get("connection-allowlist") === "(response-origin)" && offlineHeaders.get("content-security-policy").includes("connect-src 'none'"), "the default sandbox has no external connections");
  const granted = (await req("GET", sandbox + "?resourceDomains=https://assets.example.org&connectDomains=wss://data.example.org&frameDomains=https://127.0.0.1", { cookie })).headers;
  check(granted.get("connection-allowlist") === '("https://assets.example.org/*" "wss://data.example.org/*")' && granted.get("content-security-policy").includes("frame-src 'none'"), "only approved sites reach the sandbox headers");
  const filesToSave = { "index.html": "<p>Saved</p>", "mcp-app.json": "{}", "mcp-app.html": '<img src="https://unapproved.invalid/image.png">' };
  const copy = await req("POST", "/api/pages/artifact", { cookie, body: { appResources: ["https://assets.example.org"], files: Object.fromEntries(Object.entries(filesToSave).map(([k, v]) => [k, Buffer.from(v).toString("base64")])) } });
  check(copy.web?.missed[0]?.why.includes("network policy"), "saving cannot fetch an unapproved asset", String(copy.status));
  const other = (await req("POST", "/api/auth/test-person", { body: { username: "lena" } })).cookie;
  const denied = await req("POST", endpoint, { cookie: other, body: { step: step.id } });
  check([403, 404].includes(denied.status), "another person cannot use the thread's connection", String(denied.status));
  for (const name of ["hidden", "elsewhere"]) {
    const r = await req("POST", endpoint, { cookie, body: { step: step.id, call: { name, arguments: {} } } });
    check(r.status >= 400 && !calls("mcpServer/tool/call").length, "machine refuses " + name, String(r.status));
  }
  const tab = await t.openTab(cookie, 390, 844);
  await tab.go("#/threads/th-live");
  await tab.js('localStorage.setItem("agentbook.thinking", "0")');
  await tab.go("#/threads/th-live");
  const look = () => tab.js('document.querySelector(".mcp-app")?.innerText || document.body.innerText.slice(-600)');
  const has = (s: string) => until(async () => String(await look()).includes(s), 6000);
  check(await has("forecast") && !calls("mcpServer/resource/read").length, "the app is in the conversation without fetching private results in the background", await look());
  await tab.click(".mcp-head button[aria-expanded]");
  check(await has("assets.example.org") && await tab.js('!document.querySelector(".mcp-app iframe")'), "no frame loads before the network choice");
  await tab.click(".mcp-network .btn--line");
  const ready = await has('"day": 3');
  check(ready && await tab.js('document.querySelector(".mcp-app iframe").style.height === "188px"'), "the isolated view got the input and result, resized, and a model-only tool was refused", await look());
  if (!ready) throw new Error(JSON.stringify({ errors: t.errors, reads: calls("mcpServer/resource/read") }));
  const read = calls("mcpServer/resource/read")[0]?.params;
  check(read?.threadId === "th-live" && read?.server === "weather" && read?.originCallId === step.id && read?.uri === "ui://weather/forecast", "read came from the original thread and tool");
  await tab.shot("mcp-confirm");
  await tab.click(".mcp-confirm .btn--line");
  check(await has('"day": 4') && !calls("mcpServer/tool/call").length, "declining ran nothing", await look());
  await tab.click(".mcp-confirm .btn--dark");
  check(await has("Pack a raincoat"), "the view got the approved tool's response and proposed a draft", await look());
  const sent = calls("mcpServer/tool/call");
  check(sent.length === 1 && sent[0].params.server === "weather" && sent[0].params.tool === "detail" && sent[0].params.arguments.day === 4, "only the approved call reached the right server");
  await tab.click(".mcp-confirm .btn--dark");
  check(await until(() => tab.js('Array.from(document.querySelectorAll("[data-draft]")).some(e => (e.value || e.innerText).includes("Pack a raincoat"))'), 3000) && calls("turn/start").length === 1, "the message is a draft, not a turn");
  check(await tab.js('document.documentElement.scrollWidth <= innerWidth'), "the app fits a phone");
  await tab.click(".mcp-head button[aria-expanded]");
  check(await tab.js('!document.querySelector(".mcp-app iframe")'), "closing drops the frame");
  await tab.click(".mcp-head button[aria-expanded]");
  await tab.click(".mcp-network .btn--dark");
  check(await tab.js('document.querySelector(".mcp-app iframe").src.includes("assets.example.org")'), "a fresh grant names the allowed origin");
  check(await has('"day": 3') && calls("mcpServer/tool/call").length === 1, "opening again does not rerun a tool", await look());
  await tab.click(".mcp-head button:first-of-type");
  check(await has("original result"), "the save control explains who will see the inputs");
  await tab.click(".mcp-save button");
  const saved = await until(() => tab.js('document.querySelector(".mcp-head a")?.hash?.split("/").pop()'), 8000);
  check(saved, "saved a copy in Artifacts", await look());
  const files = await req("GET", "/api/pages/" + saved + "/files?path=mcp-app.json", { cookie });
  const record = JSON.parse(files.file?.text || "{}");
  check(record?.uri === "ui://weather/forecast" && record?.arguments?.city === "Lisbon" && record?.result?.structuredContent?.degrees === 19 && !record?.result?._meta && files.files?.length === 3, "Open Relics files preserve the original inputs and result without the private metadata", JSON.stringify(files.files));
  await tab.click(".mcp-head a");
  const player = await t.frame(/\/api\/artifact\/.*\/index\.html/);
  if (!player) throw new Error("Missing saved app player: " + await tab.js("document.body.innerText.slice(-300)"));
  // Chrome runs the saved page's nested frame in the player's process.
  const sid = (await t.send("Target.attachToTarget", { targetId: player.id, flatten: true })).result.sessionId;
  const offline = await until(async () => {
    const tree = (await t.send("Page.getFrameTree", {}, sid)).result.frameTree;
    const child = tree.childFrames?.find((x) => x.frame.url.endsWith("/mcp-app.html"));
    if (!child) return false;
    const { executionContextId: contextId } = (await t.send("Page.createIsolatedWorld", { frameId: child.frame.id }, sid)).result;
    return (await t.send("Runtime.evaluate", { expression: 'document.title === "Offline forecast" && document.body.innerText.includes("Lisbon 19")', contextId, returnByValue: true }, sid)).result.result.value;
  }, 5000);
  check(offline && calls("mcpServer/tool/call").length === 1, "the copy plays offline and answers live requests locally", JSON.stringify((await t.send("Page.getFrameTree", {}, sid)).result?.frameTree?.childFrames?.map((x) => x.frame.url)));
  check(!t.errors.length, "no browser errors", JSON.stringify(t.errors));
} catch (e) {
  check(false, "MCP app flow", String(e.stack || e));
} finally {
  await t.end();
}
