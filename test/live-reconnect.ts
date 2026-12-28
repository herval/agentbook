#!/usr/bin/env node
// A page whose live stream dropped reconnects even when the network swallowed the sign-in check it sends first, in a
// real browser (headless Chrome). A phone waking with its VPN still coming back loses requests that way: nothing
// answers and nothing fails, and the page used to wait on that check and say "reconnecting" for good.
// - on its own: the check is given up on, and the stream opens again;
// - back on screen (visibilitychange): it opens again at once, without waiting for the check.
// Run: node test/live-reconnect.ts   (needs Chrome: CHROME=<path> if it isn't where Chrome usually is)

import { type ChildProcess, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const until = async (cond: () => Promise<boolean>, ms: number): Promise<boolean> => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await cond()) return true;
  return cond();
};

function chromePath(): string | null {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (process.platform === "darwin") return fs.existsSync(mac) ? mac : null;
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const r = spawnSync("which", [name], { encoding: "utf8" });
    if (r.status === 0) return r.stdout.trim();
  }
  return null;
}
const CHROME = chromePath();
if (!CHROME) {
  if (process.env.GITHUB_ACTIONS) check(false, "Chrome is on the runner");
  else console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(failures ? 1 : 0);
}

/* ---------- agentbook ---------- */

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-live-reconnect-"));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
const PORT = testPort(5680);
const URL = `http://127.0.0.1:${PORT}`;
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_CLAUDE: path.join(TEST, "fake-claude.ts"), FAKE_CLAUDE_DIR: path.join(HOME, "fake-claude"), CLAUDE_CONFIG_DIR: path.join(HOME, "claude") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PROC"]) delete env[k];
fs.mkdirSync(env.FAKE_CLAUDE_DIR!);
const server = spawnAgentbook({ env, stdio: "ignore" });

async function req(method: string, p: string, body?: unknown): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
const healthy = async () => {
  try {
    return (await fetch(URL + "/api/health")).ok;
  } catch {
    return false;
  }
};

/* ---------- Chrome, over the DevTools protocol ---------- */

type Msg = { id?: number; method?: string; sessionId?: string; params?: Json; result?: Json };
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-live-reconnect-chrome-"));
const chrome: ChildProcess = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--disable-features=MacAppCodeSignClone", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
process.on("exit", () => {
  try {
    process.kill(-chrome.pid!, "SIGTERM");
  } catch {}
  server.kill();
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch {}
});
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(1));

try {
  await until(healthy, 30e3);
  const owner = await req("POST", "/api/auth/test-person", { username: "oscar" });

  let browserUrl = "";
  for (let i = 0; i < 200 && !browserUrl; i++) {
    await sleep(100);
    try {
      const [port, at] = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n");
      if (port && at) browserUrl = `ws://127.0.0.1:${port}${at}`;
    } catch {}
  }
  check(browserUrl, "Chrome starts headless");
  if (!browserUrl) process.exit(1);
  const ws = new WebSocket(browserUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let nextId = 0;
  const waiting = new Map<number, (m: Msg) => void>();
  let onEvent: (m: Msg) => void = () => {};
  ws.addEventListener("message", (e) => {
    const m: Msg = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!(m);
      waiting.delete(m.id);
    } else if (m.sessionId) onEvent(m);
  });
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Msg> =>
    new Promise((resolve) => {
      const id = ++nextId;
      waiting.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const { targetId } = (await send("Target.createTarget", { url: "about:blank" })).result;
  const sid: string = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
  const cdp = (method: string, params: object = {}) => send(method, params, sid);
  const js = async (expression: string) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  const [name, ...value] = owner.cookie.split("=");
  await cdp("Network.setCookie", { url: URL, name, value: value.join("=") });

  // The sign-in checks the page sends while the network swallows them: held, never answered (nor failed).
  let swallow = false;
  let held = 0;
  onEvent = (m) => {
    if (m.method !== "Fetch.requestPaused") return;
    if (swallow) return void held++;
    void cdp("Fetch.continueRequest", { requestId: m.params.requestId });
  };
  await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/auth/me*", requestStage: "Request" }] });
  await cdp("Page.navigate", { url: `${URL}/#/feed` });

  // The top bar says "reconnecting" while the stream is down, and nothing once it's open.
  const connected = async () => !!(await js(`document.querySelector("[data-conn]")?.hidden === true`));
  const reconnecting = async () => (await js(`(document.querySelector("[data-conn]")?.hidden === false && document.querySelector("[data-conn]").textContent) || ""`)) === "reconnecting";
  check(await until(connected, 30e3), "the page's stream opens");

  // The stream drops (its server restarts) while the network swallows what the page sends.
  async function drop(): Promise<boolean> {
    swallow = true;
    held = 0;
    await server.restart("agentbook-server");
    return until(async () => (await reconnecting()) && held > 0, 20e3);
  }

  // ---------- on its own ----------
  check(await drop(), "the stream drops, and the page's sign-in check goes unanswered");
  check(await until(healthy, 30e3), "the server is back");
  swallow = false;
  check(await until(connected, 25e3), "it gives up on the unanswered check and opens its stream again");

  // ---------- back on screen ----------
  check(await drop(), "the stream drops again, and its check goes unanswered again");
  await until(healthy, 30e3);
  swallow = false;
  check(await reconnecting(), "it still says reconnecting as it comes back on screen");
  const at = Date.now();
  await js(`document.dispatchEvent(new Event("visibilitychange"))`);
  check(await until(connected, 5e3), `back on screen, it opens its stream again at once (${Date.now() - at} ms), before the check would be given up on`);
} catch (e) {
  check(false, `it ran to the end: ${(e as Error).stack || e}`);
} finally {
  process.exit(failures ? 1 : 0);
}
