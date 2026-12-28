#!/usr/bin/env node
// A thread's folder that isn't a workspace, added as one from its chip, in a real browser, on the demo (test/demo.ts).
// heron works in tinyshop, which isn't a workspace there: its chip is a button whose menu says so and adds it, and you
// stay on the thread, whose chip then goes to the workspace, with a toast that opens it. petrel's dashy is a
// workspace already: its chip goes to it, with no menu. (Adding a folder itself is test/smoke.ts's.)
// Run: node test/track-folder-ui.ts   (needs Chrome: CHROME=<path> if it isn't where Chrome usually is)

import { type ChildProcess, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, spawnTied } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const PORT = await freePort(7980, 20);
const BASE = `http://127.0.0.1:${PORT}`;
const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";
const env: NodeJS.ProcessEnv = { ...process.env, DEMO_PORT: String(PORT) };
delete env.AGENTBOOK_PLUGIN_DIR; // a session's own plugin folder would start that copy instead
const demo = spawnTied(process.execPath, [path.join(TEST, "demo.ts")], { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
let demoLog = "";
const ready = new Promise<boolean>((resolve) => {
  const seen = (d: Buffer) => {
    demoLog += d;
    if (demoLog.includes("Demo agentbook ready")) resolve(true);
  };
  demo.stdout.on("data", seen);
  demo.stderr.on("data", seen);
  demo.on("exit", () => resolve(false));
  setTimeout(() => resolve(false), 150e3);
});

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-track-folder-chrome-"));
const chrome: ChildProcess = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
process.on("exit", () => {
  for (const p of [chrome, demo])
    try {
      process.kill(-p.pid!, "SIGTERM");
    } catch {}
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch {}
});
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(1));

check(await ready, "the demo starts");
if (!(await ready)) {
  console.log(demoLog.slice(-2000));
  process.exit(1);
}

let browserUrl = "";
for (let i = 0; i < 200 && !browserUrl; i++) {
  await sleep(100);
  try {
    const [port, at] = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n");
    if (port && at) browserUrl = `ws://127.0.0.1:${port}${at}`;
  } catch {}
}
if (!browserUrl) {
  check(false, "Chrome starts headless");
  process.exit(1);
}
const ws = new WebSocket(browserUrl);
await new Promise((r) => ws.addEventListener("open", r));
let nextId = 0;
const waiting = new Map<number, (m: Json) => void>();
const errors: string[] = [];
ws.addEventListener("message", (e) => {
  const m: Json = JSON.parse(String(e.data));
  if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)!(m);
    waiting.delete(m.id);
  } else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
  new Promise((resolve) => {
    const id = ++nextId;
    waiting.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
const { targetId } = (await send("Target.createTarget", { url: "about:blank", newWindow: true })).result;
const sid: string = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
const cdp = (method: string, params: object = {}) => send(method, params, sid);
const js = async <T = unknown>(expression: string): Promise<T> => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value as T;
await cdp("Runtime.enable");
await cdp("Page.enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
const until = async (expr: string, ms = 10e3): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await js<boolean>(expr).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
const load = async (hash: string, ready: string) => {
  await cdp("Page.navigate", { url: "about:blank" });
  await cdp("Page.navigate", { url: `${BASE}/#${hash}` });
  return until(ready, 15e3);
};
// A click as a person makes one, at the middle of what the selector finds.
const click = async (selector: string): Promise<boolean> => {
  const at = await js<{ x: number; y: number } | null>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!at) return false;
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
  await sleep(200);
  return true;
};
const text = (selector: string) => js<string>(`document.querySelector(${JSON.stringify(selector)})?.innerText || ""`);
const shot = async (name: string) => {
  if (!SHOT_DIR) return;
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const { result } = await cdp("Page.captureScreenshot", { format: "png" });
  if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${name}.png`), Buffer.from(result.data, "base64"));
};

await cdp("Page.navigate", { url: `${BASE}/test-sign-in?as=demo` });
await sleep(1500);

const TRACK = ".post-head .chip--track";
const WS_LINK = ".post-head a.chip--ws";

/* ---------- petrel: dashy is a workspace ---------- */

const PETREL = "petrel-0000-4000-8000-demo-petrel";
check(await load(`/threads/${PETREL}`, `!!document.querySelector(${JSON.stringify(WS_LINK)})`), "petrel's dashy chip is a link");
check(/^#\/workspaces\/w/.test(await js<string>(`document.querySelector(${JSON.stringify(WS_LINK)}).getAttribute('href')`)), "to its workspace");
check(await js(`!document.querySelector(${JSON.stringify(TRACK)})`), "with no menu to add it");

/* ---------- heron: tinyshop isn't one ---------- */

const HERON = "heron-0000-4000-8000-demo-heron";
check(await load(`/threads/${HERON}`, `!!document.querySelector(${JSON.stringify(TRACK)})`), "heron's tinyshop chip is a button");
check((await text(TRACK)) === "tinyshop", `that says its folder (${await text(TRACK)})`);
check(await js(`!document.querySelector(${JSON.stringify(WS_LINK)})`), "not a link to a workspace");
const tip = await js<string>(`document.querySelector(${JSON.stringify(TRACK)}).title`);
check(/\/dev\/tinyshop( on orchard)?: not a workspace yet\. Add it as one$/.test(tip), `pointing at it says where it is, and that it isn't a workspace yet (${tip})`);
check(await js(`(() => { const a = document.querySelector('.post-head .chip--machine').getBoundingClientRect(), b = document.querySelector(${JSON.stringify(TRACK)}).getBoundingClientRect(); return Math.abs(a.height - b.height) < 1 && Math.abs(a.top - b.top) < 1; })()`), "the same height as the machine chip beside it, on its line");

await click(TRACK);
check(await until(`!!document.querySelector('.track-menu')`), "a click opens its menu");
check(/\/dev\/tinyshop( on orchard)?: not a workspace yet$/.test(await text(".track-menu .pk-div")), `which says where it is, and that it isn't one (${await text(".track-menu .pk-div")})`);
check((await text(".track-menu .fb-row")) === "Add it as a workspace", `and offers to add it (${await text(".track-menu .fb-row")})`);
await shot("track-folder-menu");

const before = await js<string>("location.hash");
await click(".track-menu .fb-row");
check(await until(`(document.querySelector('.toast')?.innerText || '').startsWith('Added tinyshop. Threads in it show there.')`, 4e3), `Add it as a workspace says it's added (${await text(".toast")})`);
check(await until(`!!document.querySelector(${JSON.stringify(WS_LINK)})`, 3e3), "and makes its chip a link at once, without asking for the thread again");
const href = await js<string>(`document.querySelector(${JSON.stringify(WS_LINK)})?.getAttribute('href') || ''`);
check(/^#\/workspaces\/w/.test(href), `to the new workspace (${href})`);
check((await text(WS_LINK)) === "tinyshop" && (await js(`!document.querySelector(${JSON.stringify(TRACK)})`)), "named as before, with no menu now");
check((await js<string>("location.hash")) === before, "you stay on the thread");
await shot("track-folder-added");

await click(".toast .toast-act");
check(await until(`location.hash === ${JSON.stringify(href)}`), "its Open goes to the workspace");
check(await until(`(document.querySelector('.ws-head .prof-name')?.innerText || '').startsWith('tinyshop')`), `which is tinyshop's (${await text(".ws-head .prof-name")})`);
check(await until(`!!document.querySelector('.ws-head') && document.body.innerText.includes('Build the menubar popover')`), "with heron's thread in it");

check(!errors.length, `no error on the page${errors.length ? `: ${errors[0]}` : ""}`);
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
