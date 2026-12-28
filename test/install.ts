#!/usr/bin/env node
// Mobile Home Screen and desktop app install support: surface detection and copy (web/lib/install.ts),
// Chrome PWA installability, and the banner, modal, sidebar link, and Settings card on both desktop and phone.
// Run: node test/install.ts

import assert from "node:assert/strict";
import { type ChildProcess, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { detectSurface, installGuide, isMac, isMobileSurface, isStandalone } from "../web/lib/install.ts";
import { freePort, spawnTied } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

// ---------- pure surface detection & copy ----------

const UA = {
  iosSafari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
  iosChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/135.0.0.0 Mobile/15E148 Safari/604.1",
  ipadDesktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15",
  androidChrome: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36",
  androidFirefox: "Mozilla/5.0 (Android 15; Mobile; rv:136.0) Gecko/136.0 Firefox/136.0",
  macChrome: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36",
  winEdge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36 Edg/135.0.0.0",
  macSafari: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15",
  linuxFirefox: "Mozilla/5.0 (X11; Linux x86_64; rv:136.0) Gecko/20100101 Firefox/136.0",
};

assert.equal(detectSurface({ userAgent: UA.iosSafari }), "ios-safari");
assert.equal(detectSurface({ userAgent: UA.iosChrome }), "ios-other");
assert.equal(detectSurface({ userAgent: UA.ipadDesktop, platform: "MacIntel", maxTouchPoints: 5 }), "ios-safari");
assert.equal(detectSurface({ userAgent: UA.androidChrome }), "android-chromium");
assert.equal(detectSurface({ userAgent: UA.androidFirefox }), "android-firefox");
assert.equal(detectSurface({ userAgent: UA.macChrome }), "desktop-chrome");
assert.equal(detectSurface({ userAgent: UA.winEdge }), "desktop-edge");
assert.equal(detectSurface({ userAgent: UA.macSafari, platform: "MacIntel", maxTouchPoints: 0 }), "desktop-safari");
assert.equal(detectSurface({ userAgent: UA.linuxFirefox }), "desktop-firefox");
check(true, "detectSurface distinguishes iOS Safari/other, iPadOS desktop mode, Android, and desktop browsers");

assert.equal(isMobileSurface("ios-safari"), true);
assert.equal(isMobileSurface("android-chromium"), true);
assert.equal(isMobileSurface("desktop-chrome"), false);
assert.equal(isMac({ userAgent: UA.macChrome, platform: "MacIntel", maxTouchPoints: 0 }), true);
assert.equal(isMac({ userAgent: UA.ipadDesktop, platform: "MacIntel", maxTouchPoints: 5 }), false);
assert.equal(isMac({ userAgent: UA.winEdge, platform: "Win32" }), false);
check(true, "isMobileSurface and isMac classify iPadOS and desktop OSes accurately");

assert.equal(isStandalone({ userAgent: UA.iosSafari, standalone: true }), true);
assert.equal(isStandalone({ userAgent: UA.androidChrome, referrer: "android-app://com.example" }), true);
assert.equal(isStandalone({ userAgent: UA.macChrome, matchMedia: (q) => ({ matches: q === "(display-mode: standalone)" }) }), true);
assert.equal(isStandalone({ userAgent: UA.macChrome, matchMedia: () => ({ matches: false }) }), false);
check(true, "isStandalone detects iOS navigator.standalone, display-mode standalone, and Android TWA");

const iosGuide = installGuide("ios-safari", { canPrompt: false, mac: false, secure: true });
assert.equal(iosGuide.mobile, true);
assert.equal(iosGuide.bannerShareIcon, true);
assert.ok(iosGuide.steps.some((s) => s.shareIcon));

const chromePromptGuide = installGuide("desktop-chrome", { canPrompt: true, mac: true, secure: true });
assert.equal(chromePromptGuide.bannerButton, "Install");
assert.equal(chromePromptGuide.bookmarkShortcut, "⌘D");
assert.equal(chromePromptGuide.secureNote, undefined);

const chromeInsecureGuide = installGuide("desktop-chrome", { canPrompt: false, mac: false, secure: false });
assert.equal(chromeInsecureGuide.bookmarkShortcut, "Ctrl+D");
assert.ok(chromeInsecureGuide.secureNote?.includes("HTTPS"));

const safariDesktopGuide = installGuide("desktop-safari", { canPrompt: false, mac: true, secure: true });
assert.ok(safariDesktopGuide.bannerTitle.includes("Dock"));
check(true, "installGuide produces platform-accurate copy, shortcuts, and secure-context notes");

// ---------- browser verification (desktop + iPhone) ----------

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

const PORT = await freePort(6710, 20);
const BASE = `http://127.0.0.1:${PORT}`;
const env: NodeJS.ProcessEnv = { ...process.env, DEMO_PORT: String(PORT) };
delete env.AGENTBOOK_PLUGIN_DIR;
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
  setTimeout(() => resolve(false), 120e3);
});

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-install-chrome-"));
const chrome: ChildProcess = spawnTied(
  CHROME,
  ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"],
  { stdio: "ignore", detached: true },
);

function stopAll(): void {
  for (const p of [chrome, demo]) {
    try {
      process.kill(-p.pid!, "SIGTERM");
    } catch {}
  }
}
process.on("exit", () => {
  stopAll();
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch {}
});
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(1));

type Msg = { id?: number; method?: string; sessionId?: string; params?: Json; result?: Json; error?: { message: string } };
let browserUrl = "";
for (let i = 0; i < 200 && !browserUrl; i++) {
  await sleep(100);
  try {
    const [port, at] = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n");
    if (port && at) browserUrl = `ws://127.0.0.1:${port}${at}`;
  } catch {}
}
check(browserUrl && (await ready), "demo and headless Chrome started");
if (!browserUrl) process.exit(1);

const ws = new WebSocket(browserUrl);
await new Promise((r) => ws.addEventListener("open", r));
let nextId = 0;
const waiting = new Map<number, (m: Msg) => void>();
const listeners = new Map<string, (m: Msg) => void>();
ws.addEventListener("message", (e) => {
  const m: Msg = JSON.parse(String(e.data));
  if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)!(m);
    waiting.delete(m.id);
  } else if (m.sessionId) listeners.get(m.sessionId)?.(m);
});
const send = (method: string, params: object = {}, sessionId?: string): Promise<Msg> =>
  new Promise((resolve) => {
    const id = ++nextId;
    waiting.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

async function openTab(kind: "desktop" | "iphone") {
  const { targetId } = (await send("Target.createTarget", { url: "about:blank", newWindow: true })).result;
  const sid: string = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
  const errors: string[] = [];
  listeners.set(sid, (m) => {
    if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a: { value?: unknown; description?: string }) => a.value ?? a.description ?? "").join(" "));
  });
  const cdp = (method: string, params: object = {}) => send(method, params, sid);
  const js = async <T = unknown>(expression: string): Promise<T> => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value as T;
  await cdp("Runtime.enable");
  await cdp("Page.enable");
  if (kind === "iphone") {
    await cdp("Emulation.setUserAgentOverride", { userAgent: UA.iosSafari, platform: "iPhone" });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  } else {
    await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  }
  const waitFor = async (expr: string, ms = 12000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await js<boolean>(`Boolean(${expr})`)) return true;
      await sleep(80);
    }
    return false;
  };
  const shot = async (file: string) => {
    const r = await cdp("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(file, Buffer.from(r.result.data, "base64"));
  };
  return { cdp, js, waitFor, errors, shot };
}

try {
  const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";
  if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

  // 1. Sign in to the demo once (cookies are shared across tabs in the same Chrome profile).
  const desk = await openTab("desktop");
  await desk.cdp("Page.navigate", { url: `${BASE}/` });
  await desk.waitFor('document.querySelector("#root")?.children.length');
  const signedIn = await desk.js<number>(`fetch('/api/auth/test-person', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'demo' }) }).then((r) => r.status)`);
  check(signedIn === 200, `signed in to demo (${signedIn})`);

  // 2. iPhone Safari: Home Screen banner, dialog, overflow check, and dismiss persistence.
  const phone = await openTab("iphone");
  await phone.cdp("Page.navigate", { url: `${BASE}/#/` });
  const phoneBanner = await phone.waitFor('document.querySelector("[data-install-banner]")');
  const phoneInfo = await phone.js<{ title: string; hasShare: boolean; overflow: boolean; scrollW: number; innerW: number }>(`(() => {
    const b = document.querySelector("[data-install-banner]");
    return {
      title: b?.querySelector("b")?.textContent || "",
      hasShare: !!b?.querySelector('use[href="#i-share"]'),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      scrollW: document.documentElement.scrollWidth,
      innerW: window.innerWidth,
    };
  })()`);
  check(phoneBanner && phoneInfo.title === "Add agentbook to your Home Screen" && phoneInfo.hasShare && !phoneInfo.overflow, `iPhone shows compact Home Screen banner with Share icon and no horizontal overflow (${phoneInfo.scrollW}/${phoneInfo.innerW})`);
  if (SHOT_DIR) await phone.shot(path.join(SHOT_DIR, "phone-banner.png"));

  await phone.js('document.querySelector("[data-install-how]")?.click()');
  const phoneDlg = await phone.waitFor('document.querySelector("dialog.modal--install[open]")');
  const phoneSteps = await phone.js<number>('document.querySelectorAll("dialog.modal--install .install-steps li").length');
  check(phoneDlg && phoneSteps === 3, `iPhone How button opens 3-step Home Screen guide (${phoneSteps} steps)`);
  if (SHOT_DIR) await phone.shot(path.join(SHOT_DIR, "phone-dialog.png"));

  await phone.js('document.querySelector("dialog.modal--install .icon-btn")?.click()');
  await phone.js('document.querySelector("[data-install-dismiss]")?.click()');
  await phone.waitFor('!document.querySelector("[data-install-banner]")');
  await phone.cdp("Page.reload");
  await phone.waitFor('document.querySelector(".top")');
  await sleep(300);
  const stayedOff = await phone.js<boolean>('!document.querySelector("[data-install-banner]")');
  check(stayedOff && phone.errors.length === 0, `dismissing the banner persists across reloads with no errors (${phone.errors.join("; ")})`);
  // Clear dismiss pref before checking the desktop banner (both tabs share the origin's localStorage).
  await phone.js('localStorage.removeItem("agentbook.installBannerDismissed")');

  // 3. Desktop Chrome: manifest installability, banner, beforeinstallprompt 1-click install, dialog, and Settings card.
  await desk.cdp("Page.navigate", { url: `${BASE}/#/` });
  await desk.cdp("Page.reload");
  const deskBanner = await desk.waitFor('document.querySelector("[data-install-banner]")');
  const installability = await desk.cdp("Page.getInstallabilityErrors");
  const installErrors: { errorId: string }[] = installability.result?.installabilityErrors || [];
  check(installErrors.length === 0, `Chrome reports zero PWA installability errors (${installErrors.map((e) => e.errorId).join(", ") || "none"})`);
  const deskSidebar = await desk.js<boolean>('!!document.querySelector(\'[data-nav="install"]\')');
  check(deskBanner && deskSidebar, "desktop shows both the install banner and the sidebar install entry");
  if (SHOT_DIR) await desk.shot(path.join(SHOT_DIR, "desktop-banner.png"));

  await desk.js('document.querySelector("[data-install-how]")?.click()');
  const deskDlg = await desk.waitFor('document.querySelector("dialog.modal--install[open]")');
  const deskTips = await desk.js<{ tips: number; hasUrl: boolean }>(`({
    tips: document.querySelectorAll("dialog.modal--install .install-tips li").length,
    hasUrl: !!document.querySelector("dialog.modal--install .install-url code")?.textContent,
  })`);
  check(deskDlg && deskTips.tips === 2 && deskTips.hasUrl, "desktop dialog offers standalone app steps, pin/bookmark tips, and copyable address");
  if (SHOT_DIR) await desk.shot(path.join(SHOT_DIR, "desktop-dialog.png"));
  await desk.js('document.querySelector("dialog.modal--install .icon-btn")?.click()');

  // Fire a synthetic beforeinstallprompt and confirm the banner switches to 1-click Install and calls prompt().
  const promptResult = await desk.js<{ switched: boolean; prompted: boolean; hiddenAfter: boolean }>(`(async () => {
    let prompted = false;
    const ev = new Event("beforeinstallprompt", { cancelable: true });
    ev.prompt = async () => { prompted = true; };
    ev.userChoice = Promise.resolve({ outcome: "accepted", platform: "web" });
    window.dispatchEvent(ev);
    await new Promise((r) => setTimeout(r, 120));
    const btn = document.querySelector("[data-install-trigger]");
    const switched = btn?.textContent?.trim() === "Install";
    btn?.click();
    await new Promise((r) => setTimeout(r, 120));
    const hiddenAfter = !document.querySelector("[data-install-banner]") && !document.querySelector('[data-nav="install"]');
    return { switched, prompted, hiddenAfter };
  })()`);
  check(promptResult.switched && promptResult.prompted && promptResult.hiddenAfter, "beforeinstallprompt switches banner to one-click Install and hides prompts once accepted");

  // Settings -> App card renders cleanly.
  const me = await desk.js<string>('document.querySelector("[data-me] a.me")?.getAttribute("href") || ""');
  await desk.cdp("Page.navigate", { url: `${BASE}/${me}/settings` });
  const appCard = await desk.waitFor('document.getElementById("set-app")');
  check(appCard && desk.errors.length === 0, `Settings includes the App card with no errors (${desk.errors.join("; ")})`);
} finally {
  ws.close();
  stopAll();
}

console.log(failures ? `${failures} failed` : "All install checks passed.");
process.exit(failures ? 1 : 0);
