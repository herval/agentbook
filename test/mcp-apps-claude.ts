// A real Agentbook thread, Claude's transcript format and control pipe, and the same app as Codex.
import fs from "node:fs";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";

const t = await start("mcp-apps-claude", 5750, 20, (home) => ({
  AGENTBOOK_CLAUDE: path.join(import.meta.dirname, "fake-claude-mcp.ts"), FAKE_CLAUDE_DIR: home, CLAUDE_CONFIG_DIR: home,
}));
const { req, cookie, HOME, project } = t;
const file = (name: string) => path.join(HOME, name);
const log = () => fs.existsSync(file("mcp.jsonl")) ? fs.readFileSync(file("mcp.jsonl"), "utf8").trim().split("\n").map((s) => JSON.parse(s)) : [];
const calls = (name: string) => log().filter((m) => m.request?.subtype === name);
const transcript = file("sess-a.jsonl");
function write(...entries: object[]) {
  for (const e of entries) fs.appendFileSync(transcript, JSON.stringify({ sessionId: "sess-a", timestamp: new Date().toISOString(), ...e }) + "\n");
}
function add(id: string, tool: string, extra: object = {}, error = false) {
  write({ type: "assistant", uuid: id, message: { content: [{ type: "tool_use", name: "mcp__weather__" + tool, id, input: { city: "Lisbon" } }] } },
    { type: "user", sourceToolAssistantUUID: id, message: { content: [{ type: "tool_result", tool_use_id: id, content: "sun", is_error: error }] },
      mcpMeta: { structuredContent: { degrees: 19 }, _meta: { token: "private-result" } }, ...extra });
}

const base = "/api/sessions/sess-a";
const post = (body: object, who = cookie) => req("POST", base + "/mcp-app", { cookie: who, body });
try {
  add("forecast-step", "forecast");
  add("normal", "plain");
  add("screened", "forecast", { toolResultScreened: true });
  add("failed", "forecast", {}, true);
  write({ type: "attachment", attachment: { type: "prompt_snapshot", systemPrompt: "private-prompt", tools: [
    { name: "mcp__weather__forecast", server: "weather", schema: { input_schema: { type: "object", required: ["city"] } } },
    { name: "mcp__other__elsewhere", server: "other", description: "private-other-tool" },
  ] } });
  await t.hello({ transcript });
  const steps = await until(async () => {
    const s = (await req("GET", base + "/steps", { cookie })).steps;
    return s?.length && s;
  });
  check(steps?.filter((s) => s.mcpAppCandidate).map((s) => s.id).join() === "forecast-step,normal" && !/private-result|ui:\/\//.test(JSON.stringify(steps)), "only successful, unscreened calls are candidates and the metadata stays local", JSON.stringify(steps));
  const other = (await req("POST", "/api/auth/test-person", { body: { username: "lena" } })).cookie;
  check([403, 404].includes((await post({ find: true }, other)).status), "only the thread owner can discover apps");
  check((await post({ find: true, step: "forecast-step" })).status === 400, "discovery never accepts a step");
  check((await post({ find: true })).error?.includes("trust") && !log().length, "discovery never trusts a folder");
  fs.writeFileSync(file(".claude.json"), JSON.stringify({ projects: { [project]: { hasTrustDialogAccepted: true } } }));
  const gate = file("cli/gate.json");
  const settings = fs.readFileSync(gate, "utf8");
  fs.writeFileSync(gate, JSON.stringify({ ...JSON.parse(settings), never: [project] }));
  check((await post({ find: true })).status === 403 && !log().length, "a folder excluded in agentbook stays excluded even when trusted in Claude Code");
  fs.writeFileSync(gate, settings);
  const tab = await t.openTab(cookie, 390, 844);
  await tab.go("#/threads/sess-a");
  await tab.js('localStorage.setItem("agentbook.thinking", "0")');
  await tab.go("#/threads/sess-a");
  const look = () => tab.js('document.querySelector("#convo")?.innerText || document.body.innerText.slice(-700)');
  const has = (s: string) => until(async () => String(await look()).includes(s), 6000);
  check(await has("Find apps") && !log().length, "viewing a thread starts no helper", await look());
  await tab.click("[data-mcp-find]");
  check(await has("forecast") && !calls("mcp_read_resource").length && await tab.js('document.querySelectorAll(".mcp-app").length === 1'), "only tools with a view get an Open button", await look());
  const start = log()[0];
  check(start?.cwd === project && start?.off === "1" && start?.config === HOME && start?.args.includes("--no-session-persistence") && !start?.args.includes("--resume"), "Claude starts in the trusted folder and profile without resuming the thread", JSON.stringify(start));
  await tab.click(".mcp-head button[aria-expanded]");
  check(await has('"day": 3') && calls("mcp_read_resource").length === 1, "the sandbox receives Claude's original input, structured result and metadata", await look());
  await tab.click(".mcp-confirm .btn--line");
  check(await has('"day": 4') && !calls("mcp_call").length, "declining calls no tool");
  await tab.shot("claude-mcp-app");
  await tab.click(".mcp-confirm .btn--dark");
  check(await has("Pack a raincoat"), "the app got the live result", await look());
  const sent = calls("mcp_call")[0]?.request;
  check(sent?.tool === "mcp__weather__detail" && sent.check_permissions === true && sent.result_not_for_model === true && sent.arguments.day === 4 && !log().some((r) => r.type === "user"), "one approved, permission-checked call without a model turn");
  check(await tab.js("document.documentElement.scrollWidth <= innerWidth") && !t.errors.length, "fits a phone without browser errors", JSON.stringify(t.errors));

  const list = await post({ find: true });
  check(list.apps?.length === 1 && !/private-|ui:\/\/|Lisbon/.test(list.text), "discovery returns just the connection and labels");
  const key = { instance: list.instance, step: "forecast-step" };
  const call = (name = "detail") => post({ ...key, call: { name, arguments: { city: "Porto" } } });
  check((await call()).status >= 400 && (await post({ ...key, instance: "wrong" })).status >= 400 && (await post({ ...key, step: "normal" })).status >= 400, "follow-ups require an open view and matching connection");
  const view = (await post(key)).view;
  check(view?.tool.inputSchema.required?.[0] === "city" && !/private-prompt|private-other-tool/.test(JSON.stringify(view)), "the app receives only the matching tool schema from the snapshot");
  check(view?.tools.includes("detail") && !view.tools.includes("hidden") && view.result.content[0].text === "sun" && view.input.city === "Lisbon", "the original result and only app-visible tools");
  check((await call("hidden")).status >= 400 && (await call("elsewhere")).status >= 400 && calls("mcp_call").length === 1, "the machine blocks model-only and other servers' tools");
  check(!view?.tools.includes("private_query") && (await call("private_query")).status >= 400, "two tools with the same Claude spelling are unavailable");
  for (const flag of ["changed", "ambiguous"]) {
    fs.writeFileSync(file(flag), "");
    check((await call()).status >= 400 && calls("mcp_call").length === 1, "rejects " + flag + " servers or apps");
    fs.unlinkSync(file(flag));
  }
  fs.writeFileSync(file("mismatch"), "");
  const denied = await call();
  check(denied.status >= 400 && denied.error === "Claude Code blocked the call." && log().at(-1)?.response?.response?.behavior === "deny", "different arguments get denied and private errors stay local");
  fs.unlinkSync(file("mismatch"));
  check((await call("hourly.v2")).result && calls("mcp_call").at(-1)?.request.tool === "mcp__weather__hourly_v2", "the view uses the original dotted tool name and Claude receives the qualified spelling");
  fs.writeFileSync(file("legacy"), "");
  const old = { ...key, instance: (await post({ find: true })).instance };
  check((await post(old)).view?.tools.length === 0 && (await post({ ...old, call: { name: "detail", arguments: {} } })).status >= 400 && calls("mcp_call").length === 3, "no unchecked calls on an older CLI");
  write({ type: "permission-mode", permissionMode: "plan" });
  const plan = await until(async () => (await req("GET", base, { cookie })).mode === "plan", 4000);
  check(plan && (await call()).status >= 400 && calls("mcp_call").length === 3, "a change to plan mode blocks live calls");
} catch (e) {
  check(false, "Claude Code MCP apps", String(e.stack || e));
} finally {
  await t.end();
}
