// A real Agentbook thread, Claude's transcript format and control pipe, and the same app as Codex.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { check, start, until } from "./harness-chrome.ts";

const t = await start("mcp-apps-claude", 5750, 20, (home) => ({
  AGENTBOOK_CLAUDE: path.join(import.meta.dirname, "fake-claude-mcp.ts"), FAKE_CLAUDE_DIR: home, CLAUDE_CONFIG_DIR: home, AGENTBOOK_APPS_AGAIN_MS: "1",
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
const steps = async (): Promise<any[]> => (await req("GET", base + "/steps", { cookie })).steps || [];
const step = (id: string, ok = (s: any) => !!s) => until(async () => { const s = (await steps()).find((x) => x.id === id); return ok(s) && s; }, 12e3);
const helpers = () => log().filter((m) => m.args).length;
const quiet = () => new Promise((r) => setTimeout(r, 2500));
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
  await step("normal");
  await quiet();
  check(!log().length && !(await steps()).some((s) => s.mcpApp), "a folder that isn't trusted in Claude Code starts no helper");
  const other = (await req("POST", "/api/auth/test-person", { body: { username: "lena" } })).cookie;
  check([403, 404].includes((await post({ step: "forecast-step" }, other)).status), "only the thread owner can open an app");
  check((await post({})).status === 400, "opening needs a step");
  check((await post({ step: "forecast-step" })).error?.includes("trust") && !log().length, "opening never trusts a folder");
  const gate = file("cli/gate.json");
  const settings = fs.readFileSync(gate, "utf8");
  fs.writeFileSync(gate, JSON.stringify({ ...JSON.parse(settings), never: [project] }));
  fs.writeFileSync(file(".claude.json"), JSON.stringify({ projects: { [project]: { hasTrustDialogAccepted: true } } }));
  add("kept-out", "plain");
  await step("kept-out");
  await quiet();
  check((await post({ step: "forecast-step" })).status === 403 && !log().length, "a folder excluded in agentbook stays excluded even when trusted in Claude Code");
  fs.writeFileSync(gate, settings);

  add("allowed", "plain");
  const found = await step("forecast-step", (s) => s?.mcpApp);
  check(JSON.stringify(found?.mcpApp) === JSON.stringify({ server: "weather", title: "weather", tool: "forecast" }), "a call whose tool has a screen is marked with no click", JSON.stringify(found));
  const all = await steps();
  check(all.filter((s) => s.mcpApp).map((s) => s.id).join() === "forecast-step" && !/private-|ui:\/\//.test(JSON.stringify(all)), "only successful, unscreened calls to that tool, and the metadata stays local", JSON.stringify(all));
  const start = log()[0];
  check(helpers() === 1 && start?.cwd === project && start?.off === "1" && start?.config === HOME && start?.args.includes("--no-session-persistence") && !start?.args.includes("--resume"), "Claude starts in the trusted folder and profile without resuming the thread", JSON.stringify(start));
  check(!calls("mcp_read_resource").length && !calls("mcp_call").length && !log().some((r) => r.type === "user"), "looking reads no screen, calls no tool and sends no prompt");
  add("later", "forecast");
  write({ type: "assistant", uuid: "tab", message: { content: [{ type: "tool_use", name: "mcp__claude-in-chrome__computer", id: "tab", input: {} }] } },
    { type: "user", sourceToolAssistantUUID: "tab", message: { content: [{ type: "tool_result", tool_use_id: "tab", content: "ok" }] } });
  check((await step("later", (s) => s?.mcpApp)) && await step("tab", (s) => s?.done), "a later call to a known tool is marked too");
  await quiet();
  check(helpers() === 1, "known tools and Claude Code's own Chrome start no helper");
  const gone = (id: string) => write({ type: "assistant", uuid: id, message: { content: [{ type: "tool_use", name: "mcp__gone__" + id, id, input: {} }] } },
    { type: "user", sourceToolAssistantUUID: id, message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });
  gone("first");
  check(await until(async () => helpers() === 2, 6000), "a server that's new is asked about");
  await new Promise((r) => setTimeout(r, 5500));
  gone("second");
  await step("second", (s) => s?.done);
  await quiet();
  check(helpers() === 2 && !(await steps()).some((s) => /^(first|second)$/.test(s.id) && s.mcpApp), "a server Claude Code doesn't list is asked about once and shows nothing");
  const kept = fs.readFileSync(file("cli/mcp-apps.json"), "utf8");
  check(JSON.parse(kept)[""].weather.apps.forecast === "forecast" && !/private-(?!query)|Lisbon/.test(kept), "what's known is kept for the next start, without settings or results", kept);

  // A worktree has no trust of its own, and the repo it's of does.
  const repo = path.join(HOME, "dev", "repo");
  const tree = path.join(repo, ".claude", "worktrees", "side");
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.test", ...a], { cwd: repo, stdio: "ignore" });
  fs.mkdirSync(repo, { recursive: true });
  git("init", "-b", "main");
  git("commit", "--allow-empty", "-m", "first");
  git("worktree", "add", tree, "-b", "side");
  const trust = (dirs: string[]) => fs.writeFileSync(file(".claude.json"), JSON.stringify({ projects: Object.fromEntries(dirs.map((d) => [d, { hasTrustDialogAccepted: true }])) }));
  const side = file("sess-b.jsonl");
  const said = (id: string, name: string) => fs.appendFileSync(side, [
    { type: "assistant", uuid: id, message: { content: [{ type: "tool_use", name, id, input: {} }] } },
    { type: "user", sourceToolAssistantUUID: id, message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } },
  ].map((e) => JSON.stringify({ sessionId: "sess-b", timestamp: new Date().toISOString(), cwd: tree, ...e }) + "\n").join(""));
  const sideStep = async (id: string) => ((await req("GET", "/api/sessions/sess-b/steps", { cookie })).steps || []).find((s: any) => s.id === id);
  said("side-forecast", "mcp__weather__forecast");
  said("side-new", "mcp__late__thing");
  await t.hello({ proc: "box-2", label: "heron", session_id: "sess-b", cwd: tree, root: repo, repo: "repo", branch: "side", transcript: side });
  await until(async () => (await sideStep("side-new"))?.done, 8000);
  await quiet();
  check(helpers() === 2 && !(await sideStep("side-forecast"))?.mcpApp, "a worktree of a repo that isn't trusted shows nothing and starts no helper");
  trust([project, repo]);
  said("side-more", "mcp__weather__plain");
  check(await until(async () => (await sideStep("side-forecast"))?.mcpApp, 8000) && await until(async () => helpers() === 3, 8000) && log().filter((m) => m.args).at(-1).cwd === repo,
    "a worktree of a trusted repo shows apps, and Claude Code is asked in the repo", JSON.stringify(log().filter((m) => m.args).map((m) => m.cwd)));
  await quiet();

  const tab = await t.openTab(cookie, 390, 844);
  await tab.go("#/threads/sess-a");
  await tab.js('localStorage.setItem("agentbook.thinking", "0")');
  await tab.go("#/threads/sess-a");
  const look = () => tab.js('document.querySelector("#convo")?.innerText || document.body.innerText.slice(-700)');
  const has = (s: string) => until(async () => String(await look()).includes(s), 6000);
  check(await has("forecast") && await tab.js('document.querySelectorAll(".mcp-app").length === 2') && !/Find apps|plain/.test(await look()), "the thread shows the apps and nothing for the other calls", await look());
  check(!calls("mcp_read_resource").length && helpers() === 3, "viewing a thread starts no helper");
  await tab.shot("claude-mcp-app-closed");
  await tab.click('[data-mcp-app="forecast-step"] button[aria-expanded]');
  check(await has('"day": 3') && calls("mcp_read_resource").length === 1, "the sandbox receives Claude's original input, structured result and metadata", await look());
  await tab.click(".mcp-confirm .btn--line");
  check(await has('"day": 4') && !calls("mcp_call").length, "declining calls no tool");
  await tab.shot("claude-mcp-app");
  await tab.click(".mcp-confirm .btn--dark");
  check(await has("Pack a raincoat"), "the app got the live result", await look());
  const sent = calls("mcp_call")[0]?.request;
  check(sent?.tool === "mcp__weather__detail" && sent.check_permissions === true && sent.result_not_for_model === true && sent.arguments.day === 4 && !log().some((r) => r.type === "user"), "one approved, permission-checked call without a model turn");
  check(await tab.js("document.documentElement.scrollWidth <= innerWidth") && !t.errors.length, "fits a phone without browser errors", JSON.stringify(t.errors));

  const key = { step: "forecast-step" };
  const call = (name = "detail") => post({ ...key, call: { name, arguments: { city: "Porto" } } });
  check((await post({ step: "later", call: { name: "detail", arguments: {} } })).status >= 400 && (await post({ step: "normal" })).status >= 400 && calls("mcp_call").length === 1, "follow-ups require an open view, and a tool with no screen opens nothing");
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
  const drop = async () => {
    fs.writeFileSync(file("exit"), "");
    const r = await call();
    fs.unlinkSync(file("exit"));
    return r;
  };
  const before = helpers();
  check((await drop()).status >= 400 && (await call()).result && helpers() === before + 1 && calls("mcp_call").length === 4, "an open app reconnects after the helper ends", JSON.stringify(calls("mcp_call").length));
  await drop();
  fs.writeFileSync(file("legacy"), "");
  check((await post(key)).view?.tools.length === 0 && (await call()).status >= 400 && calls("mcp_call").length === 4, "no unchecked calls on an older CLI");
  fs.unlinkSync(file("legacy"));
  await drop();
  write({ type: "permission-mode", permissionMode: "plan" });
  const plan = await until(async () => (await req("GET", base, { cookie })).mode === "plan", 4000);
  check(plan && (await post(key)).view?.tools.length === 0 && (await call()).status >= 400 && calls("mcp_call").length === 4, "a change to plan mode blocks live calls");
} catch (e) {
  check(false, "Claude Code MCP apps", String(e.stack || e));
} finally {
  await t.end();
}
