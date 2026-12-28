#!/usr/bin/env node
// Admin (plugin/shared/admin.ts) in a real browser: the last of the modes in the Mode chip under a thread's reply box and
// in its About, picked and taken off there; and in the box that starts one, over the feed or the group it's started in, for
// that one start. On a computer and a phone.
// Run: node test/admin-ui.ts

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
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-admin-ui-"));
const PORT = testPort(7580);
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
const project = path.join(HOME, "dev", "app");
for (const d of [project, CLAUDE]) fs.mkdirSync(d, { recursive: true });
createGate({ home: HOME }).allow(project);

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
// A background session, idle between turns, the way `claude agents` lists it.
const IDLE = "bg-idle";
fs.writeFileSync(path.join(FAKE, "agents.json"), JSON.stringify([{ id: IDLE, sessionId: IDLE, kind: "background", state: "working", status: "idle", cwd: project, pid: 5000, name: IDLE }]));
fs.mkdirSync(path.join(CLAUDE, "jobs", IDLE), { recursive: true });
fs.writeFileSync(path.join(CLAUDE, "jobs", IDLE, "state.json"), JSON.stringify({ state: "working", tempo: "idle", respawnFlags: ["--permission-mode", "auto"], sessionId: IDLE, inFlight: { tasks: 0, queued: 0, kinds: [] }, fan: [] }));
const server = spawnAgentbook({ env, stdio: process.env.DEBUG ? "inherit" : "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-gl-chrome-")));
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
  hook("SessionStart", { session_id: IDLE, source: "startup" }, 7000, project);
  hook("UserPromptSubmit", { prompt: "Look after my threads" }, 7000, project);
  hook("Stop", { stop_hook_active: false, last_assistant_message: "Ready." }, 7000, project);
  await until(async () => (await thread(IDLE)).rt?.kind === "background" && !(await thread(IDLE)).busy, 8000);

  const browser = await connectChrome();
  type Tab = Awaited<ReturnType<typeof browser.openTab>>;
  // The settings chip has Admin's key on, and the panel's Access switch is where Admin is picked.
  const CHIP = `[data-pk="thread:${IDLE}:agent"] > button`;
  const says = (sel: string) => `document.querySelector(${JSON.stringify(sel)})?.getAttribute("aria-label").split(", ").at(-1) ?? ""`;
  const chip = (tab: Tab): Promise<string> => tab.js(says(CHIP));
  const MODES = `[...document.querySelectorAll('.run-menu [data-set="mode"] button')].map((r) => r.title)`;
  const open = async (tab: Tab) => {
    await tab.js(`document.querySelector(".run-menu") || document.querySelector(${JSON.stringify(CHIP)})?.click()`);
    return until(() => tab.js(MODES).then((x) => (x?.length ? x : null)));
  };
  const pick = async (tab: Tab, text: string) => {
    await tab.js(`[...document.querySelectorAll('.run-menu [data-set="mode"] button')].find((r) => r.textContent === ${JSON.stringify(text)})?.click()`);
    await sleep(100);
  };
  const note = (tab: Tab): Promise<string> => tab.js(`document.querySelector(".run-note")?.textContent ?? ""`);
  const fits = (tab: Tab) => tab.js("document.documentElement.scrollWidth <= innerWidth");

  const wide = await browser.openTab(`${URL}/#/threads/${IDLE}`, COOKIE, 1280, 900);
  await until(() => chip(wide), 20000);
  const rows = (await open(wide)) as string[];
  check(/^Admin: never asks, runs all your threads on \S+$/.test(rows?.[4] || ""), `on the feed, for all your threads there (${rows?.[4]})`);
  check(rows?.length === 5 && /^Full/.test(rows[3]), `Admin is the last mode in the chip's panel, after Full (${rows})`);
  await wide.shot("admin-menu");
  await pick(wide, "Admin");
  check(!!(await until(async () => (await thread(IDLE)).admin, 8000)), "picked, the thread is on Admin");
  check(!!(await until(async () => /^Admin/.test(await chip(wide)), 8000)), `which its chip says (${await chip(wide)})`);
  check(await wide.js(`!!document.querySelector('.cmt-opts .opt-acc--risk[data-access="admin"]')`), "in Full access's color");
  await wide.shot("admin-on");
  const about = await wide.js(`(() => { const s = document.querySelector("[data-mode-pick]"); return s ? { at: s.value, all: [...s.options].map((o) => o.text) } : null; })()`);
  check(!about || (about.at === "admin" && about.all.at(-1) === "Admin"), `and its About too (${JSON.stringify(about)})`);

  const phone = await browser.openTab(`${URL}/#/threads/${IDLE}`, COOKIE, 390, 844, true);
  await until(() => chip(phone), 20000);
  check((await note(wide)).startsWith("Never asks, runs all your threads on "), `and its panel says over what (${await note(wide)})`);
  check(/^Admin/.test(await chip(phone)) && (await fits(phone)), "a phone shows it, and it fits");
  await open(phone);
  await phone.shot("admin-phone");

  await open(wide);
  await pick(wide, "Auto");
  check(!!(await until(async () => !(await thread(IDLE)).admin, 8000)) && !!(await until(async () => !/^(Admin|Full|Ask|Plan)/.test(await chip(wide)), 8000)), `another mode takes it off (${await chip(wide)})`);

  // In a group, for that one's.
  const group = (await post("/api/groups", { name: "Launch week" })).id;
  await post(`/api/groups/${group}/threads`, { post: IDLE });
  await until(async () => (await get(`/api/sessions/${IDLE}`)).admin_places?.length, 8000);
  const grouped = await until(async () => {
    const r = (await open(wide)) as string[];
    if (/Launch week/.test(r?.[4] || "")) return r;
    await wide.js(`document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
    return null;
  }, 10000);
  check(grouped?.[4] === "Admin: never asks, runs the threads in Launch week", `in a group, the menu says so (${grouped?.[4]})`);
  const cut = await wide.js(`[...document.querySelectorAll('.run-menu :is(.seg button, .run-note)')].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.innerText).join()`);
  check(cut === "", `with nothing in it cut (${cut})`);
  await wide.shot("admin-group");
  await pick(wide, "Admin");
  check(!!(await until(async () => (await thread(IDLE)).admin, 8000)) && !!(await until(async () => /^Admin/.test(await chip(wide)), 8000)), `picked there, the chip says it too (${await chip(wide)})`);
  await wide.shot("admin-group-on");
  // Its menu is still open there, from before.
  if (!(await phone.js(`!!document.querySelector(".run-menu")`))) await open(phone);
  await until(() => phone.js(`/Launch week/.test(document.querySelector('.run-menu [data-pk-value="admin"]')?.title || "")`), 8000);
  check(await fits(phone), "and the menu fits a phone");
  await phone.shot("admin-group-phone");
  await post(`/api/groups/${group}/threads`, { post: IDLE, remove: true });
  check(!!(await until(async () => !/^Admin/.test(await chip(wide)), 8000)), `out of the group, it's off (${await chip(wide)})`);

  // ---------- In the box that starts a thread ----------
  const MODE = `[data-launch] [data-pk$=":agent"] > button`;
  const modeChip = (tab: Tab): Promise<string> => tab.js(says(MODE));
  const over = (tab: Tab): Promise<string> => tab.js(`document.querySelector(${JSON.stringify(MODE)})?.title.split(", ").at(-1) ?? ""`);
  const openMode = async (tab: Tab) => {
    await tab.js(`document.querySelector(".run-menu") || document.querySelector(${JSON.stringify(MODE)})?.click()`);
    return until(() => tab.js(MODES).then((x) => (x?.length ? (x as string[]) : null)));
  };
  const cutOff = (tab: Tab) => tab.js(`[...document.querySelectorAll('.run-menu :is(.seg button, .run-note)')].filter((x) => x.scrollWidth > x.clientWidth + 1).map((x) => x.innerText).join()`);
  // Written and sent as a person does, in the box on the page.
  const start = async (tab: Tab, words: string) => {
    // What the box asks for: test/admin-reach.ts has what comes of that.
    await tab.js(`(() => { const f = window.fetch; window.fetch = (u, o) => { if (String(u).includes("/api/launch")) window.__launch = JSON.parse(o.body); return f(u, o); }; })()`);
    await tab.js(`document.querySelector("[data-launch] :is(textarea, [contenteditable])")?.focus()`);
    await tab.cdp("Input.insertText", { text: words });
    await sleep(200);
    await tab.js(`document.querySelector("[data-launch] .compose-send")?.click()`);
    await until(async () => (await stateOf(get)).launches?.some((l: Json) => l.prompt === words), 10000);
    return tab.js(`window.__launch ?? null`);
  };

  const feed = await browser.openTab(`${URL}/`, COOKIE, 1280, 900);
  await until(() => modeChip(feed), 20000);
  const before = await modeChip(feed);
  const starts = await openMode(feed);
  check(/^Admin: never asks, runs all your threads on \S+$/.test(starts?.at(-1) || "") && starts?.length === 5, `a new thread is offered Admin last, for all your threads there (${starts})`);
  check((await cutOff(feed)) === "", "with nothing in the menu cut");
  await feed.shot("start-menu");
  await pick(feed, "Admin");
  await until(async () => /^Admin/.test(await modeChip(feed)));
  check((await modeChip(feed)) === "Admin" && /runs all your threads on \S+\.$/.test(await over(feed)), `picked, the chip says over what (${await over(feed)})`);
  await feed.shot("start-on");
  const wideOne = await start(feed, "Run everything");
  check(wideOne?.mode === "admin" && wideOne.admin_in === false && !wideOne.group, `it starts on Admin over the feed (${JSON.stringify(wideOne)})`);
  check(!!(await until(async () => (await modeChip(feed)) === before, 8000)), `and the next one starts as before (${await modeChip(feed)})`);
  await openMode(feed);
  await pick(feed, "Admin");
  await until(async () => /^Admin/.test(await modeChip(feed)));
  await openMode(feed);
  await pick(feed, "Ask");
  check(!!(await until(async () => /^Ask/.test(await modeChip(feed)))), `another mode takes it off (${await modeChip(feed)})`);

  for (const [name, w, h, mobile] of [["", 1280, 900, false], ["-phone", 390, 844, true]] as const) {
    const at = await browser.openTab(`${URL}/#/groups/${group}`, COOKIE, w, h, mobile);
    await until(() => modeChip(at), 20000);
    const menu = await openMode(at);
    check(menu?.at(-1) === "Admin: never asks, runs the threads in Launch week" && (await cutOff(at)) === "", `in a group, for that one's${name} (${menu?.at(-1)})`);
    await at.shot(`start-group-menu${name}`);
    await pick(at, "Admin");
    await until(async () => /^Admin/.test(await modeChip(at)));
    check((await modeChip(at)) === "Admin" && (await over(at)).endsWith("runs the threads in Launch week.") && (await note(at)) === "Never asks, runs the threads in Launch week." && (await fits(at)), `which the chip and its panel say, and it fits${name} (${await over(at)}; ${await note(at)})`);
    await at.shot(`start-group${name}`);
    if (mobile) {
      // The same box over the whole screen, from the pencil on the feed.
      await at.js(`location.hash = "#/"`);
      const pencil = `document.querySelector(".compose-fab, .fab, [aria-label='New thread'], [aria-label='Start a thread']")`;
      await until(() => at.js(`!!${pencil}`), 8000);
      await at.js(`${pencil}?.click()`);
      await until(() => modeChip(at), 8000);
      await openMode(at);
      await pick(at, "Admin");
      await until(async () => /^Admin/.test(await modeChip(at)));
      check(/runs all your threads on \S+\.$/.test(await over(at)) && (await fits(at)), `and in the phone's own box, over the feed (${await over(at)})`);
      await at.shot("start-sheet-phone");
      continue;
    }
    const held = await start(at, "Run the launch");
    check(held?.mode === "admin" && held.admin_in === true && held.group === group, `and it starts held to the group (${JSON.stringify(held)})`);
  }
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
