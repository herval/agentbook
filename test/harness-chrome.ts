// An agentbook of its own with a headless Chrome on it, for a test that uses a page as a person does: `start` gives the
// address, a person signed in, a thread of theirs, and tabs to open. A test that has one ends with `end()`.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { openChrome } from "../plugin/cli/chrome-profile.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
export const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";
export const hasChrome = !!CHROME && fs.existsSync(CHROME);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// What a frame's script answers when it threw (`frame` below): no answer to anything asked of the frame.
const THREW = "threw: ";
const threw = (v: unknown) => typeof v === "string" && v.startsWith(THREW);
export const until = async <T>(f: () => Promise<T>, ms = 20e3): Promise<T | null> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await f().catch(() => null);
    if (v && !threw(v)) return v;
    await sleep(150);
  }
  return null;
};
let failures = 0;
export const check = (cond: unknown, label: string, more = "") => {
  const ok = cond && !threw(cond);
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${!ok && (more || cond) ? `\n      ${more || cond}` : ""}`);
  if (!ok) failures++;
};
const KEYS: Record<string, number> = { Enter: 13, Tab: 9, Escape: 27, Backspace: 8, ArrowDown: 40, ArrowUp: 38 };

// `name`: the test's, for its folders. `port` and `span`: its band of ports (harness-ports.ts). `more`: what else its
// agentbook has in its environment, given its folder, before it starts. `args`: what else Chrome starts with.
export async function start(name: string, port: number, span = 30, more: (home: string) => NodeJS.ProcessEnv = () => ({}), extension?: string, args: string[] = []) {
  if (!hasChrome) {
    console.log("SKIP  no Chrome here (set CHROME to its path)");
    process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
  }
  const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `agentbook-${name}-`)));
  fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
  fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
  const PORT = testPort(port, span);
  const URL = `http://127.0.0.1:${PORT}`;
  const project = path.join(HOME, "dev", "app");
  fs.mkdirSync(project, { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), AGENTBOOK_CLAUDE_ROUTINES: "0" };
  for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_PREVIEW_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];
  Object.assign(env, more(HOME));
  const server = spawnAgentbook({ env, stdio: "ignore" });

  async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
    const raw = body instanceof Uint8Array;
    const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": raw ? "application/octet-stream" : "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? (raw ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body)) : undefined });
    const text = await r.text();
    let data: Json = {};
    try {
      data = JSON.parse(text);
    } catch {}
    return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], text, headers: r.headers, ...data };
  }
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const cookie = (await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } })).cookie as string;
  const hello = (more: object = {}) => req("POST", "/api/hello", { body: { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project, ...more } });
  await hello();

  const { openTab, frame, errors, close, send } = await browserFor(name, URL, cookie, extension, args).catch((err) => {
    server.kill("SIGTERM");
    throw err;
  });
  // `stop` alone: for a test with another of these after.
  const stop = async () => {
    try {
      server.kill("SIGTERM");
    } catch {}
    await close();
    fs.rmSync(HOME, { recursive: true, force: true });
  };
  const end = async () => {
    await stop();
    console.log(failures ? `\n${failures} failed` : "\nAll passed");
    process.exit(failures ? 1 : 0);
  };
  return { HOME, URL, project, cookie, req, hello, openTab, frame, errors, stop, end, send, restart: server.restart };
}

// Tests with more than one agentbook can open a tab on a server they already started.
export async function browserFor(name: string, URL: string, cookie: string, extension?: string, args: string[] = []) {
  const load = extension ? ["--disable-background-networking", "--disable-sync", `--load-extension=${extension}`, `--disable-extensions-except=${extension}`] : [];
  // --use-mock-keychain, here and wherever a test starts a browser: without it a browser asks for the Mac's keychain, and
  // prompts nobody answers pile up until nothing on the Mac can read it, Claude Code's login included.
  // --disable-renderer-backgrounding: a tab behind another one gets little of a busy computer, and shows what changed there
  // seconds late.
  const began = Date.now();
  const { ws, close } = await openChrome(`agentbook-${name}-chrome-`, (profile) => {
    return spawnTied(CHROME!, [...(process.env.AGENTBOOK_TEST_HEADED ? [] : ["--headless=new"]), "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), ...load, ...args, "about:blank"], { stdio: "ignore", detached: true });
  }, 60e3);
  if (Date.now() - began > 10e3) console.log(`NOTE  Chrome took ${Math.round((Date.now() - began) / 1000)} s to start`);
  let seq = 0;
  const waiting = new Map<number, { done: (r: Json) => void; sid?: string }>();
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, { done: resolve, sid: sessionId });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const errors: string[] = [];
  const heard: { sid: string; method: string; f: (params: Json) => unknown }[] = [];
  ws.addEventListener("message", (e) => {
    const m: Json = JSON.parse(String(e.data));
    for (const h of heard) if (m.method === h.method && m.sessionId === h.sid) void h.f(m.params);
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!.done(m);
      waiting.delete(m.id);
    } else if (m.method === "Target.detachedFromTarget") {
      // A frame that went (the click that reloads it, say) answers nothing more: what was asked of it ends here.
      for (const [id, w] of waiting) if (w.sid === m.params?.sessionId) waiting.delete(id), w.done({});
    } else if (m.method === "Runtime.exceptionThrown") errors.push([m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text || "an error", ...(m.params?.exceptionDetails?.stackTrace?.callFrames || []).slice(0, 6).map((c: Json) => `  at ${c.functionName || "?"} ${c.lineNumber}:${c.columnNumber}`)].join("\n"));
  });
  // A page's frame that Chrome runs on its own (a sandboxed one), by its address: scripts run in it, and clicks. `not`:
  // the ids of ones it isn't (another tab's, or one a reload replaced). `ms`: how long to wait for one.
  async function frame(url: RegExp, not: string[] = [], ms = 8000) {
    const t = await until(async () => ((await send("Target.getTargets")).result?.targetInfos || []).find((x: Json) => x.type === "iframe" && url.test(x.url) && !not.includes(x.targetId)), ms);
    if (!t) return null;
    const sid = (await send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result?.sessionId;
    const js = async (expression: string) => {
      const { result } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
      return result?.exceptionDetails ? `${THREW}${result.exceptionDetails.exception?.description || result.exceptionDetails.text}` : result?.result?.value;
    };
    await send("Runtime.enable", {}, sid);
    const mouse = (type: string, x: number, y: number, more: object = {}) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, ...more }, sid);
    const click = async (x: number, y: number, more: object = {}) => {
      await mouse("mouseMoved", x, y, { button: "none", buttons: 0 });
      for (const type of ["mousePressed", "mouseReleased"]) await mouse(type, x, y, { clickCount: 1, ...more });
    };
    // A finger's tap, once the frame has been drawn twice: Chrome finds what's under a finger in what it drew last, and a
    // tap on a frame that has only just come landed on nothing 2 times in 100.
    const tap = async (x: number, y: number) => {
      await js("new Promise((done) => (requestAnimationFrame(() => requestAnimationFrame(done)), setTimeout(done, 500)))");
      await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }, sid);
      await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }, sid);
      await sleep(60);
    };
    // Held from one place to another, through some on the way.
    const drag = async (x: number, y: number, tx: number, ty: number) => {
      await mouse("mouseMoved", x, y, { button: "none", buttons: 0 });
      await mouse("mousePressed", x, y, { clickCount: 1 });
      for (let i = 1; i <= 6; i++) await mouse("mouseMoved", x + ((tx - x) * i) / 6, y + ((ty - y) * i) / 6);
      await mouse("mouseReleased", tx, ty, { clickCount: 1 });
      await sleep(60);
    };
    // Keys as they're pressed: each letter, or one by its name with Shift (8), Cmd (4) or another modifier's bit.
    const type = async (text: string) => {
      for (const c of text) {
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: c, text: c, unmodifiedText: c }, sid);
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: c }, sid);
      }
      await sleep(40);
    };
    const key = async (k: string, modifiers = 0) => {
      await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code: k, windowsVirtualKeyCode: KEYS[k] || k.toUpperCase().charCodeAt(0), modifiers }, sid);
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, modifiers }, sid);
      await sleep(60);
    };
    return { js, click, tap, mouse, drag, type, key, id: t.targetId as string, url: t.url as string };
  }
  // Each person's tabs are in a browser of their own: tabs share cookies, so one's would sign the other's in as them.
  const browsers = new Map<string, string>();
  async function openTab(as = cookie, width = 1280, height = 900) {
    if (as !== cookie && !browsers.has(as)) browsers.set(as, (await send("Target.createBrowserContext")).result.browserContextId);
    const browserContextId = browsers.get(as);
    const targetId = (await send("Target.createTarget", { url: "about:blank", ...(browserContextId ? { browserContextId } : {}) })).result.targetId;
    const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
    const cdp = (method: string, params: object = {}) => send(method, params, sid);
    // What Chrome tells of this tab, once its domain is on (Fetch.requestPaused, say).
    const on = (method: string, f: (params: Json) => unknown) => void heard.push({ sid, method, f });
    await cdp("Runtime.enable");
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    const eq = as.indexOf("=");
    if (eq > 0) await cdp("Network.setCookie", { url: URL, name: as.slice(0, eq), value: as.slice(eq + 1) });
    const js = async (expression: string) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true })).result?.result?.value;
    let loads = 0;
    const go = async (hash: string) => {
      await cdp("Page.navigate", { url: `${URL}/?load=${++loads}${hash}` });
      await until(() => js("document.readyState === 'complete' && !!document.querySelector('header.top')"));
    };
    const shot = async (file: string) => {
      if (!SHOT_DIR) return;
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      const { result } = await cdp("Page.captureScreenshot", { format: "png" });
      if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${file}.png`), Buffer.from(result.data, "base64"));
    };
    // Pressed and let go in one go: nothing can move from under the mouse in between.
    const clickAt = async (x: number, y: number) => {
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await Promise.all(["mousePressed", "mouseReleased"].map((type) => cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 })));
    };
    // A click on what a selector finds, in the middle of it. That can move between the look at where it is and the press (a
    // thread's row goes down its list once the thread is read), which would land on what took its place. The page turns
    // such a press away before its own code hears of it, and the click is made again, up to 10 times.
    const click = async (sel: string) => {
      for (let tries = 1; ; tries++) {
        const at = await until(() => js(`(async () => {
          const find = () => document.querySelector(${JSON.stringify(sel)});
          const e = find();
          if (!e) return null;
          // The sticky Threads bar resizes on scroll. Leave visible controls in place and measure after the resize.
          const bar = e.closest(".pg-bar");
          e.scrollIntoView({ block: bar ? "nearest" : "center" });
          if (bar) await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          const middle = () => {
            const r = find()?.getBoundingClientRect();
            return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          };
          const at = middle();
          if (!at) return null;
          const events = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"];
          let late = false;
          const guard = (ev) => {
            if (ev.type === "pointerdown" && ${tries < 10}) {
              const now = middle();
              late = !now || Math.abs(now.x - at.x) >= 1 || Math.abs(now.y - at.y) >= 1;
            }
            if (late) ev.preventDefault(), ev.stopImmediatePropagation();
          };
          for (const k of events) addEventListener(k, guard, true);
          window.testClickWasLate = () => {
            for (const k of events) removeEventListener(k, guard, true);
            return late;
          };
          return at;
        })()`), 6000);
        if (!at) return false;
        await clickAt(at.x, at.y);
        if (!(await js("window.testClickWasLate?.()"))) break;
      }
      await sleep(120);
      return true;
    };
    const type = (text: string) => cdp("Input.insertText", { text });
    // A key, with Shift (8) or another modifier's bit.
    const key = async (k: string, modifiers = 0) => {
      for (const t of ["rawKeyDown", ...(k === "Enter" ? ["char"] : []), "keyUp"]) await cdp("Input.dispatchKeyEvent", { type: t, key: k, code: k, windowsVirtualKeyCode: KEYS[k] || 0, modifiers, ...(t === "char" ? { text: "\r" } : {}) });
      await sleep(60);
    };
    return { js, go, shot, click, clickAt, type, key, cdp, on };
  }
  return { openTab, frame, errors, close, send };
}
