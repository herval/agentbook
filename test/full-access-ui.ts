#!/usr/bin/env node
// Claude Code's warning about Full access in a real browser (web/components/FullAccess.tsx): on the card of a thread that
// couldn't start, on its row in a compact feed, and under a message that couldn't wake a thread, with Accept and retry.
// Run: node test/full-access-ui.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGate } from "../plugin/cli/gate.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";
const TEST = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEST, "..", "plugin");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-full-access-ui-"));
const PORT = testPort(7560);
const URL = `http://127.0.0.1:${PORT}`;
const FAKE = path.join(HOME, "fake-claude");
fs.mkdirSync(FAKE);
const env = {
  ...process.env,
  AGENTBOOK_HOME: HOME,
  AGENTBOOK_PORT: String(PORT),
  AGENTBOOK_URL: URL,
  AGENTBOOK_CODEX: "0",
  AGENTBOOK_HERMES: "0",
  AGENTBOOK_OPENCLAW: "0",
  AGENTBOOK_TERMINAL: "0",
  AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"),
  FAKE_CLAUDE_DIR: FAKE,
  CLAUDE_CONFIG_DIR: path.join(HOME, "claude"),
  CLAUDE_PLUGIN_ROOT: ROOT,
  CLAUDE_CODE_ENTRYPOINT: "cli",
  AGENTBOOK_RUNTIME_MS: "300",
  AGENTBOOK_SLEEP_AFTER_MIN: "0",
  AGENTBOOK_MAX_AWAKE: "0",
};
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR", "CLAUDE_PID", "ZDOTDIR"]) delete env[k];
const CLAUDE = env.CLAUDE_CONFIG_DIR;
const WORK = path.join(HOME, "claude-work"); // the folder of an agent of its own
const project = path.join(HOME, "dev", "app");
for (const d of [project, CLAUDE, WORK]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(FAKE, "asks-full"), "");
createGate({ home: HOME }).allow(project);
fs.writeFileSync(path.join(WORK, "settings.json"), JSON.stringify({ theme: "dark", permissions: { deny: ["Bash(rm:*)"] } }));

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const until = async <T>(fn: () => T | Promise<T>, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
};
let COOKIE = "";
const call = (p: string, opts: Omit<RequestInit, "headers"> & { headers?: Record<string, string> } = {}) => fetch(URL + p, { ...opts, headers: { ...(opts.headers || {}), cookie: COOKIE } });
const get = async (p: string): Promise<Json> => (await call(p)).json();
const post = async (p: string, body?: unknown): Promise<Json> => {
  const r = await call(p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, ...data };
};
const thread = (id: string) => get(`/api/sessions/${id}`);
const hook = (event, input, pid, cwd) => spawnSync(process.execPath, [path.join(ROOT, "hooks", "hook.ts"), event], { input: JSON.stringify({ cwd, ...input }), env: { ...env, AGENTBOOK_PID: String(pid) }, encoding: "utf8", timeout: 15000 });
// A background session, idle between turns, the way `claude agents` lists it, saved in Full access.
const IDLE = "bg-idle";
fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ id: IDLE, sessionId: IDLE, kind: "background", state: "working", status: "idle", cwd: project, pid: 5000, name: IDLE }]));
fs.mkdirSync(path.join(CLAUDE, "jobs", IDLE), { recursive: true });
fs.writeFileSync(path.join(CLAUDE, "jobs", IDLE, "state.json"), JSON.stringify({ state: "working", tempo: "idle", respawnFlags: ["--permission-mode", "bypassPermissions"], sessionId: IDLE, inFlight: { tasks: 0, queued: 0, kinds: [] }, fan: [] }));
const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-ca-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;

async function connectChrome() {
  const endpoint = await until(async () => {
    try {
      const [p, ep] = fs.readFileSync(path.join(chromeProfile, "DevToolsActivePort"), "utf8").split("\n");
      return p && ep ? `ws://127.0.0.1:${p}${ep}` : null;
    } catch {
      return null;
    }
  });
  if (!endpoint) throw new Error("Headless Chrome didn't start");
  ws = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    ws!.addEventListener("open", resolve);
    ws!.addEventListener("error", reject);
  });
  let seq = 0;
  const waiting = new Map<number, (r: Json) => void>();
  ws.addEventListener("message", (e) => {
    const m: Json = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!(m);
      waiting.delete(m.id);
    }
  });
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, resolve);
      ws!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  return {
    async openTab(url: string, cookie: string, width = 1280, height = 960, mobile = false) {
      const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
      const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
      const cdp = (method: string, params: object = {}) => send(method, params, sid);
      await cdp("Runtime.enable");
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
      const eq = cookie.indexOf("=");
      if (eq > 0) await cdp("Network.setCookie", { url: URL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
      await cdp("Page.navigate", { url });
      const js = async (expression: string) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
      const shot = async (name: string) => {
        if (!SHOT_DIR) return;
        fs.mkdirSync(SHOT_DIR, { recursive: true });
        const { result } = await cdp("Page.captureScreenshot", { format: "png" });
        if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${name}.png`), Buffer.from(result.data, "base64"));
      };
      return { cdp, js, shot };
    },
  };
}

try {
  await until(async () => (await fetch(`${URL}/api/health`).catch(() => null))?.ok, 10000);
  const setup = await fetch(URL + "/api/auth/test-person", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: "oscar" }) });
  COOKIE = (setup.headers.get("set-cookie") || "").split(";")[0];
  await until(async () => (await get("/api/runtimes?machine=" + encodeURIComponent((await stateOf(get)).machine || ""))).runtimes?.some((r) => r.kind === "claude-code" && r.ok), 8000);
  const work = await post("/api/agents", { kind: "claude-code", name: "Claude work", config_dir: WORK });
  await until(async () => (await stateOf(get)).agents?.some((a) => a.id === work.id));
  await post("/api/launch", { agent: work.id, root: project, mode: "full", prompt: "Read who has the flag on" });
  hook("SessionStart", { session_id: IDLE, source: "startup" }, 7000, project);
  hook("UserPromptSubmit", { prompt: "Fix the build" }, 7000, project);
  hook("Stop", { stop_hook_active: false, last_assistant_message: "Fixed. Commit it?" }, 7000, project);
  await until(async () => (await thread(IDLE)).rt?.kind === "background" && !(await thread(IDLE)).busy, 6000);
  await post(`/api/sessions/${IDLE}/messages`, { text: "Commit it" });
  await until(async () => (await thread(IDLE)).messages?.some((m) => m.failed), 10000);

  const browser = await connectChrome();
  type Tab = Awaited<ReturnType<typeof browser.openTab>>;
  const box = `[...document.querySelectorAll(".err-box")].find((b) => b.querySelector("[data-fix='accept']"))`;
  const said = (tab: Tab): Promise<string> => tab.js(`${box}?.innerText.replace(/\\s+/g, " ").trim() ?? ""`);
  const press = (tab: Tab) => tab.js(`${box}.querySelector("[data-fix='accept']").click()`);
  const fits = (tab: Tab) => tab.js("document.documentElement.scrollWidth <= innerWidth");

  // Under a message that couldn't wake its thread.
  const talk = await browser.openTab(`${URL}/#/threads/${IDLE}`, COOKIE, 1100, 900);
  await until(() => said(talk), 20000);
  check(/without asking you/.test(await said(talk)) && /accept all responsibility/.test(await said(talk)) && /Accept and retry Delete$/.test(await said(talk)), `a message that couldn't wake its thread says what Full access is, with Accept and retry (${await said(talk)})`);
  check((await talk.js(`document.querySelectorAll("[data-fix='accept']").length`)) === 1, "once on its thread");
  await talk.shot("full-access-message");
  const phone = await browser.openTab(`${URL}/#/threads/${IDLE}`, COOKIE, 390, 844, true);
  await until(() => said(phone), 20000);
  check(await fits(phone), "it fits a phone");
  await phone.shot("full-access-message-phone");
  await press(talk);
  check(!!(await until(() => talk.js(`!document.querySelector("[data-fix='accept']")`), 10000)), "pressed, the message is sent and no longer says so");
  check(!(await thread(IDLE)).messages.some((m) => m.failed), "to its agent");

  // On the card of a thread that couldn't start, and its row in a compact feed.
  const feed = await browser.openTab(`${URL}/`, COOKIE, 1100, 900);
  await until(() => said(feed), 20000);
  check(/Covers every Claude work thread in Full access/.test(await said(feed)) && /Accept and retry Archive$/.test(await said(feed)), `a thread that couldn't start says which agent accepting covers (${await said(feed)})`);
  await feed.shot("full-access-card");
  await feed.js("localStorage.setItem('agentbook.feedView', 'compact')");
  await feed.cdp("Page.reload");
  await until(() => feed.js(`!!document.querySelector(".feed-rows .row-box [data-fix='accept']")`), 20000);
  check((await feed.js(`document.querySelector(".feed-rows .act-row small").innerText`)).includes("Claude work"), "its row in a compact feed has it in a box under it");
  await feed.shot("full-access-row");
  await press(feed);
  check(!!(await until(() => feed.js(`!document.querySelector("[data-fix='accept']")`), 10000)) && JSON.parse(fs.readFileSync(path.join(WORK, "settings.json"), "utf8")).skipDangerousModePermissionPrompt === true, "pressed, it starts");
} finally {
  ws?.close();
  try {
    process.kill(-chrome.pid!, "SIGTERM");
  } catch {}
  try {
    server.kill("SIGTERM");
  } catch {}
  await sleep(300);
  fs.rmSync(chromeProfile, { recursive: true, force: true });
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
