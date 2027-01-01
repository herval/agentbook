#!/usr/bin/env node
// The page itself, in a real browser: every screen of the demo (test/demo.ts), opened in headless Chrome as a desktop
// at 1440 wide and as an iPhone at 390, each one drawing something, with no error on the page, and on the iPhone not
// wider than the screen. And the iPhone gets maximum-scale=1, so tapping a box with text under 16px doesn't zoom the
// page in and leave it zoomed (the React port lost that once: "Mobile isn't holding the viewport proportions").
// The screens are the main ones below, then two of each kind of address they link to, found on them.
// Run: node test/page.ts   (needs Chrome: CHROME=<path> if it isn't where Chrome usually is)

import { type ChildProcess, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { THEMES } from "../plugin/shared/themes.ts";
import { freePort, spawnTied } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { pageCalled } from "./harness-ids.ts";
import { stateOf } from "./harness-state.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

// Chrome: CHROME, or where it usually is on a Mac and on Linux (GitHub's runners have google-chrome).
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
  // Not a failure on a machine without Chrome; CI has it, and says so if it's gone.
  if (process.env.GITHUB_ACTIONS) check(false, "Chrome is on the runner");
  else console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(failures ? 1 : 0);
}

/* ---------- the demo ---------- */

const PORT = await freePort(6630, 20);
const BASE = `http://127.0.0.1:${PORT}`;
const fakeAgy = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-page-agy-"));
const env: NodeJS.ProcessEnv = { ...process.env, DEMO_PORT: String(PORT), AGENTBOOK_MACHINE: "workstation01", AGENTBOOK_AGY: "1", AGENTBOOK_AGY_BIN: path.join(TEST, "fake-agy.ts"), AGENTBOOK_AGY_DATA: fakeAgy, FAKE_AGY_DIR: fakeAgy };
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

/* ---------- Chrome, over the DevTools protocol ---------- */

// What Chrome sends: an answer (id, result) or an event (method, params), from a tab when it has a sessionId.
type Msg = { id?: number; method?: string; sessionId?: string; params?: Json; result?: Json; error?: { message: string } };
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-page-chrome-"));
// Use classic scrollbars even on a Mac with a trackpad so a visible track takes up measurable space.
// Each tab is a window of its own, all in one spot, and on a Mac Chrome can count one as covered by the others and hide
// it, more often on a busy machine. A hidden tab's clicks wait 5 s or never land, and WebAuthn refuses it ("the page
// does not have focus"): the passkey check failed 2 runs in 4 with four of this test running at once, and none in 12
// with --disable-backgrounding-occluded-windows.
const chrome: ChildProcess = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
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
  } catch {} // Chrome still writing to it as it stops
});
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(1));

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

// What each tab is ready to tell once a screen has settled: fetches still out, and when the page last changed. And
// what it posted (__posts: where, what, and the answer's status), for the buttons that send.
const TRACKER = `(() => {
  window.__out = 0;
  window.__posts = [];
  const f = window.fetch;
  window.fetch = (...a) => {
    window.__out++;
    const o = a[1] || {};
    const sent = o.method === 'POST' ? { url: String(a[0]), body: typeof o.body === 'string' ? o.body : '', status: 0 } : null;
    if (sent) window.__posts.push(sent);
    return f(...a).then((r) => { if (sent) sent.status = r.status; return r; }).finally(() => window.__out--);
  };
  window.__changed = performance.now();
  new MutationObserver(() => { window.__changed = performance.now(); }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
})();`;
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";

// A tab: a desktop, or an iPhone (its size, touch, and Safari's user agent, which the page looks at when it starts).
// Each in a window of its own: two tabs in one window leave the one behind undrawn, and every click there then waited
// 5 s on its mouse move (100 of the 170 s this took).
async function tab(kind: "desktop" | "iphone") {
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
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: TRACKER });
  if (kind === "iphone") {
    await cdp("Emulation.setUserAgentOverride", { userAgent: IPHONE, platform: "iPhone" });
    await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  } else await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  // Until nothing is being fetched and the page hasn't changed for a moment (clocks tick each second), or 8 s. An error
  // ends it sooner: React takes the whole page down on one, and it won't draw again.
  const settle = async () => {
    const end = Date.now() + 8000;
    await sleep(150);
    while (Date.now() < end && !errors.length && !(await js<boolean>(`window.__out === 0 && performance.now() - window.__changed > 300 && !!document.querySelector('#root')?.children.length`))) await sleep(100);
  };
  const load = async (url: string) => {
    await cdp("Page.navigate", { url: "about:blank" }); // or one address to another with only its # changed wouldn't load anything
    await cdp("Page.navigate", { url });
    await settle();
  };
  // Another screen the way a link opens one: the address after the # changes, the page stays. After a screen that
  // broke, the page loads afresh at it instead, so one broken screen fails alone.
  let broken = false;
  const open = async (hash: string) => {
    if (broken) await load(`${BASE}/${hash}`);
    else {
      await js(`location.hash = ${JSON.stringify(hash.slice(1))}`);
      await settle();
    }
    broken = !!errors.length || !(await js<number>(`(document.querySelector('#root')?.innerText || '').trim().length`));
  };
  // A click as a person makes one, with the mouse, at the middle of what the selector finds: not el.click(), which
  // runs the button's default (a form's submit) before React draws again, so it can pass where a real click fails.
  // Pressed only once it's still where the mouse went: a message or a row that came in between moved it, and the press
  // then landed on what took its place (another preset's pencil, a message over the reply box).
  const click = async (selector: string): Promise<boolean> => {
    const where = () => js<{ x: number; y: number } | null>(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    let at = await where();
    for (let i = 0; at && i < 10; i++) {
      await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y, button: "left", clickCount: 0 });
      const now = await where();
      const still = !!now && Math.abs(now.x - at.x) < 1 && Math.abs(now.y - at.y) < 1;
      at = now;
      if (still) break;
    }
    if (!at) return false;
    for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
    await sleep(150);
    return true;
  };
  // Words typed into the box the selector finds (the reply box is contenteditable).
  const type = async (selector: string, text: string) => {
    await click(selector);
    await cdp("Input.insertText", { text });
  };
  return { kind, errors, js, load, open, click, type, cdp };
}

check(await ready, `the demo starts${(await ready) ? "" : `:\n${demoLog.slice(-2000)}`}`);
if (!(await ready)) process.exit(1);
const desktop = await tab("desktop");
const iphone = await tab("iphone");
await desktop.load(`${BASE}/`);
const cutoutOn = (t: typeof desktop) => t.js<boolean>(`document.documentElement.dataset.edition === "cutout" &&
  document.querySelector('link[rel="icon"]').href.endsWith('/themes/tabs/cutout.svg') &&
  document.querySelector('link[rel="apple-touch-icon"]').href.endsWith('/themes/icons/cutout.png') &&
  document.querySelector('link[rel="manifest"]').href.endsWith('/theme-cutout.webmanifest')`);
check(await cutoutOn(desktop), "the signed-out page uses Cutout and its icons");
const signedIn = await desktop.js<number>(`fetch('/api/auth/test-person', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'demo' }) }).then((r) => r.status)`);
check(signedIn === 200, `signs in to the demo (${signedIn})`);

/* ---------- the viewport ---------- */

const viewport = (t: Awaited<ReturnType<typeof tab>>) => t.js<string>(`document.querySelector('meta[name="viewport"]').content`);
await desktop.load(`${BASE}/`);
await iphone.load(`${BASE}/`);
check((await cutoutOn(desktop)) && (await cutoutOn(iphone)), "Cutout is the default on desktop and phone");
check(/maximum-scale=1\b/.test(await viewport(iphone)), `an iPhone gets maximum-scale=1 (${await viewport(iphone)})`);
check(!/maximum-scale/.test(await viewport(desktop)), "anything else can zoom");

/* ---------- scrolling the feed ---------- */

const nativeTrack = await desktop.js<number>(`(() => {
  const box = document.createElement('div');
  box.style.cssText = 'position: fixed; width: 60px; height: 60px; overflow-y: scroll';
  document.body.append(box);
  const gutter = box.offsetWidth - box.clientWidth;
  box.remove();
  return gutter;
})()`);
check(nativeTrack > 0, `Chrome reserves space for a native scrollbar (${nativeTrack}px)`);
// At this height the demo has more navigation rows and tasks than either sidebar can show.
await desktop.cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 700, deviceScaleFactor: 1, mobile: false });
for (const [label, selector] of [["navigation sidebar", ".shell > aside:first-child"], ["Tasks sidebar", ".shell > .rail"], ["feed", "html"]]) {
  const el = `document.querySelector(${JSON.stringify(selector)})`;
  const { x, y, gutter } = await desktop.js<{ x: number; y: number; gutter: number }>(`(() => {
    const scroller = ${el}, page = scroller === document.scrollingElement;
    const box = (page ? document.querySelector('.shell > main') : scroller).getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + 100, gutter: (page ? innerWidth : scroller.offsetWidth) - scroller.clientWidth };
  })()`);
  check(gutter === 0, `the ${label} has no scrollbar track (${gutter}px)`);
  await desktop.cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY: 80 });
  for (let i = 0; i < 20 && !(await desktop.js<number>(`${el}.scrollTop`)); i++) await sleep(50);
  check(await desktop.js<number>(`${el}.scrollTop`) > 0, `the ${label} scrolls with the wheel`);
}
await desktop.cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

/* ---------- machine enrollment and passkeys ---------- */
await desktop.open("#/people/demo/machines");
check(await desktop.click('a[href$="?open=machine"]') && await desktop.js(`document.querySelector('.connect-card pre code')?.textContent === 'agentbook login'`), "Add a machine opens account enrollment");
await desktop.click(".connect-card button[aria-expanded]");
check(await desktop.js(`document.querySelector('.connect-card input[name="code"]') && document.querySelector('.connect-card pre code').textContent.startsWith('agentbook-cli login ')`), "direct page pairing still has its command and code entry");
await desktop.open("#/people/demo/settings/passkeys");
check(await desktop.js(`!!document.querySelector('#set-passkeys') && document.querySelector('.set-nav .is-on')?.textContent.includes('Passkeys')`), "a signing error can link directly to passkey management");

// Use localhost for WebAuthn. The demo's numeric loopback address cannot be a passkey RP.
const keyPage = await tab("desktop");
const local = `http://localhost:${PORT}`;
await keyPage.load(local);
await keyPage.js(`fetch('/api/auth/test-person', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'demo' }) }).then(r => r.status)`);
await keyPage.load(local + "/#/people/demo/settings/passkeys");
await keyPage.cdp("WebAuthn.enable");
await keyPage.cdp("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
await keyPage.click("#set-passkeys .set-act");
const keyAppeared = await keyPage.js(`(async () => { for (let i = 0; i < 50 && !document.querySelector('#set-passkeys .set-name button'); i++) await new Promise(r => setTimeout(r, 100)); return !!document.querySelector('#set-passkeys .set-name button'); })()`);
check(keyAppeared, "Settings adds a passkey through Chrome WebAuthn");
if (keyAppeared) {
  // Each change is a request, then the list read again.
  const keyUntil = (cond: string) => keyPage.js<boolean>(`(async () => { for (let i = 0; i < 50; i++) { if (${cond}) return true; await new Promise((r) => setTimeout(r, 100)); } return false; })()`);
  await keyPage.click("#set-passkeys .set-name button");
  await keyPage.click("dialog[open] .modal-f .btn");
  await keyPage.js(`document.querySelector('input[aria-label="Passkey name"]').select()`);
  await keyPage.cdp("Input.insertText", { text: "Backup phone" });
  await keyPage.click("dialog[open] form button[type=submit]");
  check(await keyUntil(`document.querySelector('#set-passkeys .set-name')?.textContent === 'Backup phone' && document.querySelector('dialog[open] .viewer-t')?.textContent === 'Backup phone'`), "Settings renames the registered key, in its panel and its row");
  await keyPage.click("dialog[open] .modal-f .set-red");
  check(await keyPage.js(`document.querySelector('dialog[open] .modal-f .set-red')?.textContent === 'Remove Backup phone?'`), "removing a passkey asks first, by name");
  await keyPage.click("dialog[open] .modal-f .set-red");
  check(await keyUntil(`!document.querySelector('#set-passkeys .set-name') && !document.querySelector('dialog[open]')`), "Settings removes the passkey after confirmation");
}
await keyPage.cdp("WebAuthn.disable");

/* ---------- machine and cloud agent setup ---------- */

await desktop.open("#/people/demo/agents");
const laptopGroup = '.machine-card[aria-label="laptop"]';
const otherGroup = '.machine-card:not([aria-label="laptop"])';
const laptopFold = laptopGroup + ' button[aria-expanded]';
const laptopAdd = laptopGroup + ' button[aria-label="Add agent on laptop"]';
check(await desktop.js(`document.querySelector('${laptopFold}')?.getAttribute('aria-expanded') === 'true' && document.querySelector('${laptopAdd}')?.getAttribute('aria-haspopup') === 'dialog'`), "each machine starts expanded with its own add button");
check(await desktop.js(`(() => {
  const labels = [...document.querySelectorAll('nav[aria-label=Profile] a')].map(a => a.firstChild?.textContent?.trim());
  return labels.includes('Workspaces') && labels.includes('Agents') && labels.includes('Flows') && labels.includes('Machines')
    && !labels.includes('Routines') && !labels.includes('Pipelines') && !!document.querySelector('nav[aria-label=Profile] a[href="#/flows"]')
    && !!document.querySelector('.machine-agents-table') && !document.querySelector('.machine-routines-table') && !document.querySelector('.machine-workspaces-table') && !document.querySelector('#set-machines');
})()`), "Profile links to Flows alongside Workspaces, Agents and Machines, with Agents showing only agent tables");
await desktop.click(laptopFold);
check(await desktop.js(`document.querySelector('${laptopFold}')?.getAttribute('aria-expanded') === 'false' && !document.querySelector('${laptopGroup} .machine-card-body') && !!document.querySelector('${otherGroup} .machine-card-body')`), "collapsing one machine hides only its body");
await desktop.click(laptopFold);
check(await desktop.js(`!!document.querySelector('${laptopGroup} .machine-card-body')`), "the laptop expands again");
await desktop.click(laptopAdd);
check(await desktop.js(`location.hash === '#/people/demo/agents' && document.querySelector('dialog[open]')?.getAttribute('aria-label') === 'Add agent on laptop' && !!document.querySelector('dialog[open] .new-agent')`), "Add agent opens the laptop's add-only picker in place");
await desktop.click('dialog[open] button[aria-label="Close"]');
check(await desktop.js(`!document.querySelector('dialog[open]') && document.activeElement === document.querySelector('${laptopAdd}')`), "closing returns focus to Add agent");
// The demo's own machine is named after the computer the test runs on.
const host = await desktop.js<string>(`document.querySelector('${otherGroup}')?.getAttribute('aria-label') || ''`);
const hostGroup = `.machine-card[aria-label="${host}"]`;
check(await desktop.js(`![...document.querySelectorAll('.machine-card a, .machine-card button')].some(el => el.textContent.trim() === 'Manage')`), "machine cards no longer show a Manage button");
check(await desktop.js(`!!document.querySelector('${hostGroup} .machine-counters .chip') && !!document.querySelector('${hostGroup} .machine-status-chips .chip')`), "inline status counters appear in the machine header and agent rows");
const codexRow = `${hostGroup} .machine-agents-table tbody tr:nth-child(2)`;
const codexName = await desktop.js<string>(`document.querySelector('${codexRow} b')?.textContent`);
await desktop.click(`${codexRow} .ag-rename-btn`);
check(await desktop.js(`document.activeElement === document.querySelector('${codexRow} .ag-rename input') && document.activeElement.value === ${JSON.stringify(codexName)}`), "an agent's pencil on Agents opens its name in a box, in place");
await desktop.js(`document.activeElement.select()`);
await desktop.cdp("Input.insertText", { text: "Codex for reviews" });
await desktop.click(`${codexRow} .ag-rename button[type=submit]`);
check(await desktop.js(`(async () => { for (let i = 0; i < 40; i++) { if (document.querySelector('${codexRow} a.machine-agent-name b')?.textContent === 'Codex for reviews') return true; await new Promise(r => setTimeout(r, 50)); } return false; })()`), "saving renames it there");
await desktop.js(`(() => { const id = decodeURIComponent(document.querySelector('${codexRow} a.machine-agent-name').hash.split('/')[2]); return fetch('/api/agents/' + encodeURIComponent(id) + '/name', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: ${JSON.stringify(codexName)} }) }).then(r => r.ok); })()`);
// A disabled agent leaves the list for a fold at its end.
const hostRows = `${hostGroup} .machine-agents-table tbody tr`;
const offToggle = `${hostGroup} .machine-off-toggle`;
const until = (cond: string) => desktop.js<boolean>(`(async () => { for (let i = 0; i < 40; i++) { if (${cond}) return true; await new Promise(r => setTimeout(r, 50)); } return false; })()`);
const listed = `[...document.querySelectorAll('${hostRows} b')].map(b => b.textContent)`;
await desktop.click(`${codexRow} button[aria-label^="Disable "]`);
check(await until(`document.querySelector('${offToggle}')?.textContent === '1 disabled agent' && document.querySelector('${offToggle}').getAttribute('aria-expanded') === 'false' && !${listed}.includes(${JSON.stringify(codexName)})`), "disabling an agent folds it behind a count");
await desktop.click(offToggle);
check(await until(`${listed}.at(-1) === ${JSON.stringify(codexName)}`), "opening the fold shows it, last in the list");
await desktop.click(`${hostRows}:last-child button[aria-label^="Enable "]`);
check(await until(`!document.querySelector('${offToggle}') && ${listed}.includes(${JSON.stringify(codexName)})`), "enabling it puts it back, and the fold goes");
await desktop.open("#/people/demo/machines");
check(await desktop.js(`document.querySelector('nav[aria-label=Profile] a.is-on')?.firstChild?.textContent?.trim() === 'Machines' && !document.querySelector('.machine-agents-table') && !document.querySelector('.machine-routines-table') && !document.querySelector('.machine-workspaces-table')`), "Machines tab lists machines without agent, routine or workspace tables");
const hostRow = `[...document.querySelectorAll('#set-machines .set-name button')].find((b) => b.textContent === '${host}')`;
check(await until(`/This machine/.test(${hostRow}?.closest('li').textContent) && /Online/.test(${hostRow}.closest('li').querySelector('.set-end').textContent)`), "a machine's row says which one this is, and that it's on");
await desktop.js(`${hostRow}.click()`);
const machineRow = (name: string) => `[...document.querySelectorAll('dialog[open] .set-rows > li')].find((li) => li.querySelector('.set-name').textContent === '${name}')`;
const openTitle = "document.querySelector('dialog[open] .viewer-t')?.textContent";
check(await until(`${openTitle} === '${host}' && location.hash.endsWith('?machine=${host}') && /macOS|Linux|Windows/.test(${machineRow("System")}?.textContent) && !!${machineRow("agentbook-cli")}`), "pressing it opens its panel, with its OS and agentbook-cli version");
check(await until(`/\\d/.test(${machineRow("Threads run")}?.querySelector('.set-end').textContent)`), "and how many threads it ran");
await desktop.js(`${machineRow("Access")}.querySelector('button').click()`);
check(await until(`location.hash.endsWith('&open=access') && ${openTitle} === 'Access' && !!${machineRow("Commands from")}`), "Access is a step of it, at a link of its own");
await desktop.click('dialog[open] button[aria-label="Back"]');
check(await until(`${openTitle} === '${host}' && location.hash.endsWith('?machine=${host}')`), "Back goes back to the machine");
await desktop.js(`${machineRow("Activity")}.querySelector('button').click()`);
check(await until(`location.hash.endsWith('&open=activity') && ${openTitle} === 'Activity'`), "and Activity is another");
await desktop.click('dialog[open] button[aria-label="Close"]');
check(await until(`!document.querySelector('dialog[open]') && location.hash === '#/people/demo/machines'`), "Close goes back to the list");
const archivedId = await desktop.js<string | null>(`(async () => {
  const res = await fetch('/api/routines', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Archived smoke check', prompt: 'Check status', agent: 'claude', schedule: 'manual' }) });
  const r = await res.json();
  if (!r.id) return null;
  await fetch('/api/routines/' + encodeURIComponent(r.id) + '/remove', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  return r.id;
})()`);
await desktop.open("#/people/demo/routines");
check(await desktop.js(`!!document.querySelector('.machine-agents .card.rl') && !document.querySelector('.machine-card') && !document.querySelector('.machine-agents-table') && !document.querySelector('.machine-workspaces-table')`), "old profile links still open the single routine list without machine, agent or workspace tables");
check(!!archivedId, "the demo archives a flow");
if (archivedId) {
  const archivedPill = `[...document.querySelectorAll('.rl-pills .pill')].find((b) => b.textContent.trim().startsWith('Archived'))`;
  const pillShown = await desktop.js<boolean>(`(async () => { for (let i = 0; i < 40 && !${archivedPill}; i++) await new Promise(r => setTimeout(r, 100)); return !!${archivedPill}; })()`);
  check(pillShown, "archived routines are behind the list's Archived pill on Routines");
  if (pillShown) {
    await desktop.js(`${archivedPill}.click()`);
    check(await desktop.js(`(async () => { const ok = () => [...document.querySelectorAll('.rl-list .rl-row.is-off')].some((li) => li.textContent.includes('Archived smoke check') && li.textContent.includes('Restore')); for (let i = 0; i < 40 && !ok(); i++) await new Promise(r => setTimeout(r, 50)); return ok(); })()`), "and it lists the archived routines, each with Restore");
    await desktop.js(`[...document.querySelectorAll('.rl-pills .pill')].find((b) => b.textContent.trim().startsWith('All'))?.click()`);
  }
  await desktop.click('nav[aria-label=Profile] a[href="#/flows"]');
  const filter = `document.querySelector('select[aria-label="Filter flows"]')`;
  const archived = `document.querySelector('.flow-entry button[aria-label="Restore · Archived smoke check"]')`;
  check(await until(`location.hash === '#/flows' && ${filter} && !${archived}`), "the profile opens Flows with archived entries hidden");
  await desktop.js(`(() => { const f = ${filter}; f.value = 'archived'; f.dispatchEvent(new Event('change', {bubbles:true})); })()`);
  check(await until(`!!${archived}`), "Archived in Flows offers Restore for the same routine");
}
await desktop.open(`#/machines/${host}`);
check(await desktop.js(`location.hash === '#/people/demo/machines?machine=${host}' && document.querySelector('dialog[open] .viewer-t')?.textContent === '${host}'`), "old #/machines/:name links redirect to that machine on the Machines tab");

await desktop.open("#/people/demo/workspaces");
check(await desktop.js(`document.querySelector('nav[aria-label=Profile] a.is-on')?.firstChild?.textContent?.trim() === 'Workspaces' && !!document.querySelector('.machine-workspaces-table') && !document.querySelector('.machine-agents-table') && !document.querySelector('.machine-routines-table')`), "Workspaces tab groups workspaces by machine without agent or routine tables");
const addWs = '.machine-card[aria-label="laptop"] button[aria-label="Add workspace on laptop"]';
await desktop.click(addWs);
check(await desktop.js(`location.hash === '#/people/demo/workspaces' && document.querySelector('dialog[open]')?.getAttribute('aria-label') === 'Add a workspace on laptop'`), "Workspaces opens its laptop-scoped workspace dialog in place");
await desktop.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
await desktop.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
check(await desktop.js(`!document.querySelector('dialog[open]') && document.activeElement === document.querySelector('${addWs}')`), "Escape returns to the same workspace button");

await desktop.open("#/people/demo/settings/agents");
const machineKinds = await desktop.js<string[]>(`[...document.querySelectorAll('.new-agent-types b')].map((b) => b.textContent)`);
check(machineKinds.includes("Codex") && machineKinds.includes("Claude Code") && !machineKinds.includes("Devin") && !machineKinds.includes("OpenClaw"), "the picker keeps repeatable local types and excludes an already connected OpenClaw");
check(await desktop.js(`location.hash === '#/people/demo/agents?open=add' && !!document.querySelector('dialog[open] .new-agent')`), "the old settings link opens the add-only picker on Agents");
await desktop.click('.new-agent-types button[aria-label="Add Claude Code agent"]');
check(await desktop.js(`!!document.querySelector('#new-agent-directory') && document.querySelector('.new-agent-form button')?.textContent === 'Create agent'`), "another Claude Code agent can have its own optional config directory");
await desktop.click('dialog[open] button[aria-label="Close"]');
await desktop.open("#/people/demo/settings/agents?open=devin");
const cloudEditor = "#set-cloud-agents .is-open";
check(await desktop.js(`location.hash === '#/people/demo/agents?open=devin' && !!document.querySelector('${cloudEditor} input[name=key]')`), "a saved Devin setup link opens its cloud API key form");
await desktop.open("#/people/demo/settings/cloud-agents?open=devin&machine=laptop");
check(await desktop.js(`document.querySelector('${cloudEditor} select')?.value === 'laptop' && document.querySelector('${cloudEditor}')?.innerText.includes('offline') && !document.querySelector('${cloudEditor} input[name=key]')`), "a provider profile can target its offline credential host without offering a write");

await desktop.open("#/people/demo/settings");
check(!await desktop.js(`document.querySelector('.set-nav a[href*="settings/agents"], .set-nav a[href*="settings/cloud-agents"]')`), "Settings no longer offers agent setup tabs");

// The theme: Settings' Appearance card pins Dark over a light OS, the pick outlives a reload (theme.js applies it
// before the page draws), every card on the feed is dark under it, and System hands it back to the OS.
const themeNow = `({ theme: document.documentElement.dataset.theme || 'system', bg: getComputedStyle(document.body).backgroundColor, bar: document.querySelector('meta[name="theme-color"]')?.content })`;
await desktop.click('#set-appearance .theme-pick button[value="dark"]');
const pinned = await desktop.js<{ theme: string; bg: string; bar: string }>(themeNow);
check(pinned?.theme === "dark" && pinned.bg === "rgb(16, 17, 17)" && pinned.bar === "#232323", `Settings' Appearance pins the dark theme (${JSON.stringify(pinned)})`);
await desktop.load(`${BASE}/#/`);
const darkCards = await desktop.js<{ theme: string; light: string[] }>(`({ theme: document.documentElement.dataset.theme, light: [...document.querySelectorAll('.card')].filter((e) => {
  const [r, g, b] = getComputedStyle(e).backgroundColor.match(/[\\d.]+/g).map(Number);
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5;
}).map((e) => e.className) })`);
check(darkCards?.theme === "dark" && darkCards.light.length === 0, `the dark theme outlives a reload, and every card on the feed is dark in it (${JSON.stringify(darkCards)})`);
await desktop.open("#/people/demo/settings");
await desktop.click('#set-appearance .theme-pick button[value="system"]');
const system = await desktop.js<{ theme: string; bg: string }>(themeNow);
check(system?.theme === "system" && system.bg === "rgb(255, 255, 255)", `System hands the theme back to the OS (${JSON.stringify(system)})`);

// A saved theme follows the account to an open tab, survives a fresh load, and resets from either tab.
const editionOn = (t: typeof desktop, theme: string) => t.js<boolean>(`(async () => {
  for (let i = 0; i < 60; i++) {
    if ((document.documentElement.dataset.edition || "original") === ${JSON.stringify(theme)}) return true;
    await new Promise(r => setTimeout(r, 100));
  }
  return false;
})()`);
check(await desktop.js(`document.querySelector('#set-appearance .theme-tiles button[aria-pressed=true]')?.value === "cutout"`), "Appearance shows Cutout before any theme has been saved");
check(await desktop.js(`Array.from(document.querySelectorAll('#set-appearance .theme-tiles button'), b => b.value).join()`) === THEMES.join(), "Appearance offers every theme in order");
// Feed cards, a dialog rendered outside the feed, and Settings should all change on the same pick.
await iphone.load(`${BASE}/#/`);
await iphone.click(".top .search-btn");
const surface = (selector: string) => `(() => {
  const box = document.querySelector('${selector}');
  if (!box) return null;
  const css = getComputedStyle(box);
  return [css.borderTopRightRadius, css.backgroundColor].join('/');
})()`;
const looks = new Set<string>();
for (const theme of ["cutout", "slip", "courier", "longhand", "crt", "getaway"]) {
  await desktop.click(`#set-appearance .theme-tiles button[value="${theme}"]`);
  const changed = await editionOn(iphone, theme);
  const post = await iphone.js<string>(surface(".feed .card.post:not(.post--ask)"));
  const dialog = await iphone.js<string>(surface("dialog.goto[open]"));
  const settings = await desktop.js<string>(surface("#set-appearance"));
  const heading = await iphone.js<string>(`getComputedStyle(document.querySelector('.feed .post-title')).fontFamily`);
  const title = await desktop.js<string>(`getComputedStyle(document.querySelector('#set-appearance h3')).fontFamily`);
  check(changed && !!post && post === settings && dialog === settings && heading === title && !looks.has(post), `${theme} follows the account across the mobile feed, open search and desktop settings (${post}, ${dialog}, ${settings})`);
  looks.add(post);
  if (theme === "crt") {
    check(await iphone.js(`(() => {
      const needs = document.querySelector(".needs-pill"), pencil = document.querySelector("[data-compose-fab]");
      if (!needs || !pencil) return false;
      const a = needs.getBoundingClientRect(), b = pencil.getBoundingClientRect();
      const key = getComputedStyle(needs);
      return a.top === b.top && a.bottom === b.bottom && a.right < b.left
        && key.color === getComputedStyle(pencil).backgroundColor && key.borderColor === key.color && key.borderStyle === "solid"
        && key.backgroundColor === getComputedStyle(document.querySelector(".feed .card.post")).backgroundColor;
    })()`), "CRT aligns the phone's Needs you button with the pencil and outlines the count in the same green");
    const raster = `getComputedStyle(document.querySelector(".feed .card.post")).backgroundImage.includes("repeating-linear-gradient")`;
    const glow = `getComputedStyle(document.querySelector(".top .wordmark")).filter !== "none"`;
    await iphone.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-contrast", value: "no-preference" }] });
    check(await iphone.js(`${raster} && ${glow}`), "CRT has scanlines behind cards and a glowing wordmark");
    await iphone.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-contrast", value: "more" }] });
    check(await iphone.js(`!(${raster}) && !(${glow})`), "increased contrast removes both CRT effects");
    await iphone.cdp("Emulation.setEmulatedMedia", { features: [] });
  }
}
await iphone.load(`${BASE}/#/people/demo/settings`);
check(await editionOn(iphone, "getaway") && await iphone.js(`document.querySelector('link[rel="icon"]').href.endsWith('/themes/tabs/getaway.svg')`), "the theme and tab icon survive a reload");
check(await iphone.js(`(async () => {
  const root = document.documentElement;
  root.style.fontSize = '175%';
  await document.fonts.ready;
  await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  const tab = document.querySelector('.tabs a.is-on');
  const link = tab.getBoundingClientRect(), strip = tab.parentElement.getBoundingClientRect();
  const fits = root.scrollWidth <= innerWidth && link.left >= strip.left - 1 && link.right <= strip.right + 1;
  root.style.fontSize = '';
  return fits;
})()`), "the phone's selected tab and actions stay in view after the text grows");
await iphone.click('#set-appearance .theme-tiles button[value="original"]');
check(await editionOn(desktop, "original") && await desktop.js(`document.querySelector('link[rel="icon"]').href.endsWith('/favicon.ico')`), "Original on the phone restores the desktop's duck icon");
await desktop.load(`${BASE}/#/people/demo/settings`);
check(await editionOn(desktop, "original") && await desktop.js(`document.querySelector('link[rel="manifest"]').href.endsWith('/manifest.webmanifest')`), "a saved Original choice survives a reload");
// The same themes from search (Goto.tsx), as a gallery over whatever page you're on.
await desktop.click(".search-trigger");
await desktop.cdp("Input.insertText", { text: "themes" });
check(await desktop.js(`(async () => { for (let i = 0; i < 50; i++) { const row = [...document.querySelectorAll('dialog[open] a, dialog[open] button')].find((e) => /^Themes/.test(e.textContent.trim())); if (row) return row.click(), true; await new Promise(r => setTimeout(r, 100)); } return false; })()`), "search finds Themes");
check(await desktop.js(`(async () => { for (let i = 0; i < 30; i++) { if (document.querySelector('.edition-grid button[aria-pressed=true]')?.value === 'original') return true; await new Promise(r => setTimeout(r, 100)); } return false; })()`), "and opens the gallery on the theme you have");
await desktop.click('.edition-grid button[value="cutout"]');
check(await editionOn(iphone, "cutout") && await cutoutOn(iphone), "choosing Cutout there switches the other tab back too");
// Search is in the middle of the bar, at any width, and the Workbench's filters fit beside it.
const barView = await desktop.js<string | null>(`localStorage.getItem('agentbook.feedView')`);
for (const view of ["cards", "workbench"]) {
  await desktop.js(`localStorage.setItem('agentbook.feedView', '${view}')`);
  await desktop.load(`${BASE}/#/`);
  await desktop.js(`(async () => { for (let i = 0; i < 100 && !document.querySelector('${view === "workbench" ? ".top-mid .fb-opt" : ".feed .post"}'); i++) await new Promise((r) => setTimeout(r, 100)); })()`);
  for (const width of [862, 1100, 1280, 1440]) {
    await desktop.cdp("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(150);
    const bar = await desktop.js<{ off: number; clear: boolean; names: number; wide: boolean }>(`(() => {
      const at = (el) => el.getBoundingClientRect(), search = at(document.querySelector('.top .search'));
      const right = [...document.querySelectorAll('.top-right button, .top-right a')].map(at).filter((r) => r.width);
      const you = Math.min(...[...document.querySelectorAll('.top-right :is(button, a):not(.top-mid *)')].map(at).filter((r) => r.width).map((r) => r.left));
      return {
        off: Math.round(Math.abs((search.left + search.right) / 2 - document.documentElement.clientWidth / 2)),
        clear: at(document.querySelector('.top .wordmark')).right <= search.left && right.length > 0 && right.every((r) => r.left >= search.right && r.right <= innerWidth) && [...document.querySelectorAll('.top-mid button')].map(at).every((r) => r.right <= you + 1),
        names: [...document.querySelectorAll('.top-mid .fb-opt > span')].filter((el) => at(el).width).length,
        wide: document.documentElement.scrollWidth > innerWidth,
      };
    })()`);
    check(bar.off <= 1 && bar.clear && !bar.wide && (view === "cards" || width < 1280 || bar.names === (width < 1440 ? 5 : 6)), `at ${width}px, ${view}: search is in the middle of the bar, clear of what's on both sides (${JSON.stringify(bar)})`);
  }
}
await desktop.cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await desktop.js(barView == null ? `localStorage.removeItem('agentbook.feedView')` : `localStorage.setItem('agentbook.feedView', ${JSON.stringify(barView)})`);

/* ---------- the screens ---------- */

const HUBS = ["#/", "#/agents", "#/tasks", "#/worktrees", "#/pages", "#/dashboards", "#/notes", "#/groups", "#/connectors", "#/people", "#/people/demo", "#/people/demo/workspaces", "#/people/demo/agents", "#/people/demo/routines", "#/people/demo/settings", "#/people/demo/machines", "#/agents/claude", "#/agents/claude/skills", "#/threads/wren-0000-4000-8000-demo-wren", "#/threads/avocet-0000-4000-8000-demo-avocet", `#/machines/${host}`, "#/agents/openclaw-main"];
// An address's kind: its ids (anything with a digit in it) and the name after the first part stood in for.
const kindOf = (href: string) => href.replace(/\/[^/]*[0-9][^/]*/g, "/:id").replace(/^(#\/[a-z-]+\/)[^/]+/, "$1:x");
const screens = [...HUBS];
const kinds = new Map<string, number>();
for (const h of HUBS) {
  desktop.errors.length = 0;
  await desktop.open(h);
  const hrefs = await desktop.js<string[]>(`[...document.querySelectorAll('a[href^="#/"]')].map((a) => a.getAttribute('href').replace(/\\?.*$/, ''))`);
  for (const href of hrefs || []) {
    if (screens.includes(href) || /\/(new|edit)$|logout|signout/.test(href)) continue;
    const k = kindOf(href);
    if ((kinds.get(k) || 0) >= 2) continue;
    kinds.set(k, (kinds.get(k) || 0) + 1);
    screens.push(href);
  }
}
check(screens.length >= 60, `the main screens link to the rest (${screens.length} screens, at least 60)`);

type Seen = { text: number; errors: string[]; wide?: { page: number; screen: number; what: string } };
async function look(t: Awaited<ReturnType<typeof tab>>, h: string): Promise<Seen> {
  t.errors.length = 0;
  await t.open(h);
  const text = await t.js<number>(`(document.querySelector('#root')?.innerText || '').trim().length`);
  // Sideways: the page wider than the screen, and the widest thing that sticks out past its right edge.
  const wide = t.kind === "iphone" ? await t.js<Seen["wide"]>(`(() => {
    // The layout's width, not innerWidth: a phone zoomed out to fit a page too wide (as one without maximum-scale=1
    // does) has an innerWidth as wide as the page.
    const page = document.documentElement.scrollWidth, screen = document.documentElement.clientWidth;
    if (page <= screen + 1) return undefined;
    // It, as the two above it and it would be written in CSS, and the start of what it says.
    const name = (el) => el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\\s+/).join('.') : '');
    // Not one cut off inside a box that fits (overflow: hidden or a scroller), nor one in a drawer off the screen
    // (position: fixed): neither widens the page.
    const apart = (el) => {
      for (let a = el; a && a !== document.body; a = a.parentElement) {
        const st = getComputedStyle(a);
        if (st.position === 'fixed') return true;
        if (a !== el && st.overflowX !== 'visible' && a.getBoundingClientRect().right <= screen + 1) return true;
      }
      return false;
    };
    let what = '', most = 0;
    for (const el of document.querySelectorAll('#root *')) {
      const r = el.getBoundingClientRect();
      if (r.right > screen + 1 && r.width > most && !apart(el)) {
        most = r.width;
        const path = [el.parentElement?.parentElement, el.parentElement, el].filter(Boolean).map(name).join(' > ');
        what = path + ': "' + (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60) + '"';
      }
    }
    return { page, screen, what };
  })()`) : undefined;
  return { text, errors: [...t.errors], wide };
}

const bad: string[] = [];
const started = Date.now();
for (const h of screens) {
  const [d, p] = await Promise.all([look(desktop, h), look(iphone, h)]);
  for (const [who, s] of [["desktop", d], ["iPhone", p]] as const) {
    if (!s.text) bad.push(`${h} on the ${who}: draws nothing`);
    for (const e of s.errors) bad.push(`${h} on the ${who}: ${String(e).split("\n")[0].slice(0, 200)}`);
    if (s.wide) bad.push(`${h} on the iPhone: ${s.wide.page}px wide on a ${s.wide.screen}px screen (${s.wide.what || "?"})`);
  }
}
for (const b of bad) console.log(`      ${b}`);
check(!bad.length, `${screens.length} screens, on a desktop and an iPhone, each draw, with no error and no sideways scroll (${Math.round((Date.now() - started) / 1000)}s)`);

/* ---------- the feed with long filenames and header chips ---------- */

// The demo's short names fit while real cards didn't: a change line's implicit grid column took a long filename's
// minimum width, and header chips could be wider than the space beside the avatar. Supply those records through
// the page's usual queries, so the real card components draw them, without changing what the demo keeps.
const LONG_FILE = "specs/2026_11_20_the_main_feed_keeps_long_filenames_and_linked_task_names_inside_the_phone_viewport.md";
const LONG_TASK = "Review the mobile feed with long metadata and attachments before the next release";
await iphone.cdp("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
  const original = window.fetch;
  window.fetch = async (...args) => {
    const response = await original(...args);
    const url = String(args[0]);
    if (!response.ok || !/^\\/api\\/q\\/(feed|side)(?:\\?|$)/.test(url)) return response;
    const q = await response.json();
    for (const [key, record] of Object.entries(q.records || {})) {
      if (key.startsWith('task:')) record.text = ${JSON.stringify(LONG_TASK)};
      if (key.startsWith('thread:') && url.startsWith('/api/q/feed') && !record.talk) {
        record.repo = 'github.com-example-team-responsive-feed';
        record.updates = [...(record.updates || []), {
          at: new Date().toISOString(), text: 'Changed ' + ${JSON.stringify(LONG_FILE)} + ', +74', link: null,
          changes: { turn: 9999, files: 1, add: 74, del: 0, last: 'viewport-regression',
            tiles: [{ path: ${JSON.stringify(LONG_FILE)}, add: 74, del: 0 }],
            reach: { folders: [], changed: 1, importers: 0, untested: 0 } }
        }];
      }
    }
    return new Response(JSON.stringify(q), { status: response.status, headers: response.headers });
  };
})();` });
await iphone.load(`${BASE}/`);
check(await iphone.js<boolean>(`[...document.querySelectorAll('.chg-line.has-tiles a')].some((a) => a.textContent.includes(${JSON.stringify(LONG_FILE)})) && [...document.querySelectorAll('.post-meta .chip--set')].some((a) => a.textContent.includes(${JSON.stringify(LONG_TASK)}))`), "the feed draws the long filename and linked task fixtures");
const overflow: string[] = [];
for (const width of [320, 360, 375, 390, 414, 440]) {
  await iphone.cdp("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 3, mobile: true });
  const seen = await look(iphone, "#/");
  if (seen.wide) overflow.push(`${width}px: ${seen.wide.page}px (${seen.wide.what})`);
  overflow.push(...seen.errors);
}
check(!overflow.length, `the feed stays within 320–440px phone viewports with long filenames and chips${overflow.length ? `: ${overflow.join('; ')}` : ""}`);
await iphone.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });

/* ---------- sending while it works ---------- */
// quail is working, so its box's send button queues, and its caret's menu has Send now and Send on the side. Each
// one picked posts the message: now (no queue), and on the side (side: true).
const QUAIL = "quail-0000-4000-8000-demo-quail";
// quail's own box: its side thread ibis's card in the conversation has a reply box too, and comes first.
const RF = `form[data-comment="${QUAIL}"]`;
const QBOX = `${RF} .text-box [contenteditable]`;
await desktop.load(`${BASE}/#/threads/${QUAIL}`);
type Post = { url: string; body: string; status: number };
async function sendBy(how: "now" | "side", text: string): Promise<Post | undefined> {
  await desktop.js(`window.__posts.length = 0`);
  await desktop.type(QBOX, text);
  const opened = (await desktop.click(`${RF} [data-send-menu]`)) && (await desktop.click(`.q-menu [data-how="${how}"]`));
  if (!opened) return undefined;
  for (let i = 0; i < 30; i++) {
    const posts = await desktop.js<Post[]>(`window.__posts`);
    const sent = posts.find((p) => p.url.includes(`/api/sessions/${QUAIL}/messages`) && p.body.includes(text) && p.status);
    if (sent) return sent;
    await sleep(100);
  }
  return undefined;
}
const now = await sendBy("now", "Send this one now");
check(now?.status === 200 && !JSON.parse(now.body).queue, `Send now, from the send button's menu, sends it at once (${now ? `${now.status} ${now.body}` : "nothing sent"})`);
const side = await sendBy("side", "Try it on the side");
check(side && JSON.parse(side.body).side === true, `Send on the side, from the menu, sends it on the side (${side ? `${side.status} ${side.body}` : "nothing sent"})`);

/* ---------- who a reply goes to, and on which model ---------- */
// One chip under the box says who a message goes to and how they run, and opens the panel that sets each: the composer's,
// with your presets and the same agents in its Agent list, under who's in the conversation. Picking someone there writes
// to their thread; a preset, another agent, or another model, turns the button into New subthread.
const panelOpen = (t: typeof desktop) => t.js<boolean>(`!!document.querySelector('.run-menu')`);
const shutPanel = async (t = desktop) => {
  await t.js(`document.querySelector('.pk-menu') && document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(100);
};
// Sets one thing in the panel of the chip in `root`: a switch's value, or a row of a list.
const setIn = async (t: typeof desktop, root: string, key: string, value: string) => {
  if (!(await panelOpen(t))) await t.click(`${root} [data-pk$=":agent"] > button`);
  const line = `.run-menu [data-set="${key}"]`;
  const ok = (await t.js<boolean>(`!!document.querySelector('${line}[role="radiogroup"]')`)) ? await t.click(`${line} [data-pk-value="${value}"]`) : (await t.click(line)) && (await t.click(`.pk-menu:not(.run-menu) [data-pk-value="${value}"]`));
  await sleep(150);
  return ok;
};
const IBIS = "ibis-0000-4000-8000-demo-ibis";
const CHIPS = `${RF} + .cmt-opts`;
const buttonSays = () => desktop.js<string>(`document.querySelector('${RF} button[type="submit"]')?.getAttribute('aria-label') || ''`);
const chipSays = (chip: string) => desktop.js<string>(`document.querySelector('${CHIPS} [data-pk$=":agent"] ${chip === "model" ? ".opt-model" : ".opt-v--strong"}')?.textContent || ''`);
const pickChip = async (chip: string, value: string) => {
  const ok = await setIn(desktop, CHIPS, chip, value);
  await shutPanel();
  await sleep(200);
  return ok;
};
// What's posted as the button is clicked. `stub`: the page is told it went, and the server never hears of it.
const sendPicked = async (text: string, to: string, stub = false): Promise<Post | undefined> => {
  await desktop.js(`window.__posts.length = 0`);
  if (stub) await desktop.js(`(() => { const f = window.fetch; window.fetch = (...a) => { if (!String(a[0]).endsWith('${to}')) return f(...a); window.__posts.push({ url: String(a[0]), body: a[1].body, status: 200 }); return Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })); }; })()`);
  await desktop.type(QBOX, text);
  await desktop.click(`${RF} button[type="submit"]`);
  for (let i = 0; i < 30; i++) {
    const sent = (await desktop.js<Post[]>(`window.__posts`)).find((p) => p.url.endsWith(to) && p.body.includes(text) && p.status);
    if (sent) return sent;
    await sleep(100);
  }
  return undefined;
};
// What the Agent list of a box's panel has: the presets, each with what it sets and how many of the pencil and × it shows,
// and the row they come after; the other rows with the headings between them; and how wide the panel and the list are.
interface BoxPanel { presets: string[]; sets: string[]; after: string; agents: string[]; texts: string[]; wide: number[] }
const panelOf = async (chip: string): Promise<BoxPanel> => {
  const wide = () => desktop.js<number>(`document.querySelector('.pk-menu')?.offsetWidth || 0`);
  await desktop.click(`${chip} [data-pk$=":agent"] > button`);
  const panel = await wide();
  await desktop.click('.run-menu [data-set="agent"]');
  const [presets, sets] = await desktop.js<string[][]>(`(() => { const rows = [...document.querySelectorAll('.who-list [data-pk-value^="preset:"]')]; return [rows.map((r) => r.querySelector('.fb-nm').textContent + ' ' + r.querySelectorAll('[data-pk-rename], [data-pk-remove]').length), rows.map((r) => r.title)]; })()`);
  // What each row picks, and what each says. A heading's is "# " and its name.
  const [picks, says] = await desktop.js<[string[], string[]]>(`(() => { const rows = [...document.querySelectorAll('.pk-menu .pk-div, .pk-menu [data-pk-value]')]; return [rows.map((x) => x.matches('.pk-div') ? '# ' + x.textContent : x.dataset.pkValue), rows.map((x) => x.textContent)]; })()`);
  const at = picks.indexOf("# Presets");
  const [agents, texts] = [picks, says].map((l) => l.filter((_, i) => i < at || i > at + presets.length));
  const list = await wide();
  await desktop.click(".pk-menu [data-pk-back]");
  await shutPanel();
  return { presets, sets, after: picks[at - 1] ?? "", agents, texts, wide: [panel, list] };
};
await desktop.load(`${BASE}/`);
const post = await panelOf("[data-launch]");
// The three boxes a task is written in.
await desktop.click(".tasks [data-task-new]");
const forTask: Record<string, BoxPanel> = { "the quick line": await panelOf(".task-add") };
// In the right column, narrower than what a preset picks: every chip is in view, as high as the others.
await desktop.click('.task-add [data-pk$=":agent"] > button');
await desktop.click('.run-menu [data-set="agent"]');
await desktop.click('.who-list [data-pk-value^="preset:"]');
const pills = await desktop.js<{ room: number; past: number; all: string[]; high: number[] }>(`(() => { const row = document.querySelector('.task-add .chips'), all = [...row.querySelectorAll('.opt-pair, .opt')]; return { room: row.clientWidth, past: row.scrollWidth - row.clientWidth, all: all.map((x) => x.textContent + ' ' + x.offsetWidth), high: [...new Set(all.map((x) => x.offsetHeight))] }; })()`);
check(pills.all.length > 2 && pills.past <= 0 && pills.high.length === 1, `what's picked for a new task is all in view there (${JSON.stringify(pills)})`);
await desktop.load(`${BASE}/#/tasks`);
forTask["the new task box"] = await panelOf(".compose--task-new");
await desktop.click('.task button[aria-label="Edit"]');
forTask["a task's edit"] = await panelOf(".task-edit");
await desktop.load(`${BASE}/#/threads/${QUAIL}`);
const reply = await panelOf(CHIPS);
const newAt = reply.agents.findIndex((x) => x.startsWith("# New subthread on "));
const inThread = reply.agents.slice(1, newAt);
check(reply.agents[0] === "# In this thread" && inThread[0] === `to:${QUAIL}` && inThread.includes(`to:${IBIS}`) && inThread.every((x) => x.startsWith("to:")) && reply.agents.slice(newAt).includes("new:codex"), `the Agent list under a reply has who's in the thread first, then the agents a subthread can start with (${reply.agents.join(", ")})`);
const inTexts = reply.texts.slice(1, newAt);
check(inTexts.length > 1 && inTexts.some((x) => x.startsWith("Claude quail")) && inTexts.some((x) => x.startsWith("Claude ibis")), `each by its agent's name and its bird (${inTexts.join(" | ")})`);
const asPost = reply.agents.slice(newAt).map((x) => x.replace(/^# New subthread on /, "# ").replace(/^new:/, ""));
check(post.agents.at(-1) === "~you" && post.agents.at(-2) === "# " && asPost.length > 3 && asPost.join() === post.agents.slice(0, -2).join() && reply.texts.slice(newAt).map((x) => x.replace("New subthread on ", "")).join() === post.texts.slice(0, -2).join(), `those are the new post box's, under the same machines (${asPost.join(", ")}; ${post.agents.join(", ")})`);
check(post.presets[0] === "gannet 2" && !post.after && reply.after === inThread.at(-1) && reply.presets.join() === post.presets.join() && reply.sets.every((x, i) => x && post.sets[i].startsWith(x)) && reply.wide.join() === post.wide.join() && reply.wide[0] === reply.wide[1], `and over them the same presets, with the pencil and ×, first in the new post's list and under who's in the thread in a reply's, as wide (${JSON.stringify([post.presets, post.sets, post.after, post.wide])}; ${JSON.stringify([reply.presets, reply.sets, reply.after, reply.wide])})`);
for (const [box, { presets, sets, after, agents, texts, wide }] of Object.entries(forTask)) {
  // (You, whom it can be for as well as an agent, come between, with a letter for a picture.)
  check(agents[0] === "" && texts[0] === "Any agent" && agents[1].startsWith("@") && /^\w?You$/.test(texts[1]) && agents.slice(2).join() === post.agents.slice(0, -2).join() && texts.slice(2).join() === post.texts.slice(0, -2).join(), `${box} has the new post box's agents too, under Any agent and You (${texts.join(", ")})`);
  check(after === agents[1] && presets.join() === post.presets.join() && sets.join() === post.sets.map((x) => x.replace(/ · Feed$/, "")).join() && wide.join() === post.wide.join(), `with its presets between, and none of them on the feed (${JSON.stringify([presets, sets, wide])})`);
}
await pickChip("agent", `to:${IBIS}`);
check((await buttonSays()) === "Send to Claude ibis" && (await chipSays("agent")) === "Claude ibis", `picking a subthread writes to that subthread (${await buttonSays()})`);
const toIbis = await sendPicked("Only for ibis", `/api/sessions/${IBIS}/messages`);
check(toIbis?.status === 200 && !JSON.parse(toIbis.body).side, "and what you send goes to its thread");
await pickChip("agent", `to:${QUAIL}`);
check((await buttonSays()) === "Enqueue", `picking the thread's own agent goes back to it (${await buttonSays()})`);
const wasOn = await chipSays("model");
await pickChip("model", "sonnet");
const switchLink = await desktop.js<string>(`document.querySelector('${CHIPS} [data-switch-model]')?.textContent || ''`);
check((await buttonSays()) === "New subthread" && (await chipSays("model")) === "Sonnet" && switchLink === "Switch Claude quail to Sonnet", `picking another model turns the button into New subthread, with switching the thread a click away (${await buttonSays()}; ${switchLink})`);
await pickChip("model", "opus");
check((await buttonSays()) === "Enqueue" && (await chipSays("model")) === wasOn, "picking the thread's own model turns it back");
await pickChip("model", "sonnet");
const onSonnet = await sendPicked("Try this one on Sonnet", `/api/sessions/${QUAIL}/messages`);
const sonnetBody = onSonnet ? JSON.parse(onSonnet.body) : {};
check(onSonnet?.status === 200 && sonnetBody.side === true && sonnetBody.model === "sonnet", `and sends a side thread on that model (${onSonnet?.status} ${onSonnet?.body})`);
for (let i = 0; i < 30 && (await buttonSays()) === "New subthread"; i++) await sleep(100);
check((await buttonSays()) !== "New subthread" && (await chipSays("model")) === wasOn, "then the box writes to the thread again, on the model it runs on");
await pickChip("agent", "new:codex");
check((await buttonSays()) === "New subthread" && (await chipSays("agent")) === "Codex" && /GPT/i.test(await chipSays("model")), `picking another agent offers a subthread on its models (${await buttonSays()}; ${await chipSays("model")})`);
await pickChip("effort", "high");
const toCodex = await sendPicked("Codex, have a look", `/api/sessions/${QUAIL}/guests`, true);
const codexBody = toCodex ? JSON.parse(toCodex.body) : {};
check(codexBody.agent === "codex" && codexBody.effort === "high", `and brings it in with what you picked (${toCodex?.body})`);
await iphone.load(`${BASE}/#/threads/${QUAIL}`);
await setIn(iphone, CHIPS, "model", "sonnet");
await shutPanel(iphone);
await sleep(300);
const phoneFits = await iphone.js<{ says: string; wide: number }>(`({ says: document.querySelector('${RF} button[type="submit"]')?.getAttribute('aria-label') || '', wide: document.documentElement.scrollWidth })`);
check(phoneFits.says === "New subthread" && phoneFits.wide <= 390, `on a phone the button and the chips fit (${phoneFits.says}, ${phoneFits.wide}px)`);

// The box is the same wherever a thread is written to: on its card on the feed, in the Inbox and in the Chat, with who
// it goes to and what they run on under it.
const boxIn = (within: string) => desktop.js<string>(`(() => { const f = document.querySelector('${within} form[data-comment]'); const chips = f?.nextElementSibling; return [...(chips?.matches('.cmt-opts') ? chips.querySelectorAll('[data-pk], .opt--static') : [])].map((x) => (x.dataset.pk || 'static').split(':').pop()).join(' ') + ' / ' + (f?.querySelector('[data-send-menu]') ? 'menu' : 'one'); })()`);
const viewWas = await desktop.js<string | null>(`localStorage.getItem('agentbook.feedView')`);
await desktop.load(`${BASE}/`);
check((await boxIn(`[data-thread="${QUAIL}"]`)).startsWith("agent /"), `a card on the feed has the box with the one chip (${await boxIn(`[data-thread="${QUAIL}"]`)})`);
await pickChip("model", "sonnet");
check((await buttonSays()) === "New subthread", `and another model there offers a subthread too (${await buttonSays()})`);
await pickChip("model", "opus");
check((await buttonSays()) === "Enqueue", "as the thread's own turns it back");
await desktop.js(`localStorage.setItem('agentbook.feedView', 'chat')`);
await desktop.load(`${BASE}/#/?open=${QUAIL}`);
check(/^agent \/ menu$/.test(await boxIn(".cm-reply")), `the Chat has the same box (${await boxIn(".cm-reply")})`);
await desktop.js(`localStorage.setItem('agentbook.feedView', 'inbox')`);
await desktop.load(`${BASE}/`);
check((await boxIn(".inbox-card-dock")).startsWith("agent "), `and so does the Inbox (${await boxIn(".inbox-card-dock")})`);
await desktop.js(`document.activeElement?.blur(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true, cancelable: true }))`);
check(await desktop.js<boolean>(`!!document.activeElement?.closest('.inbox-card-dock [data-draft]')`), "where R puts the cursor in it");
await desktop.js(`localStorage.${viewWas === null ? "removeItem('agentbook.feedView')" : `setItem('agentbook.feedView', '${viewWas}')`}`);

/* ---------- unified dark reply send button ---------- */
// Idle side-capable thread (Codex) uses the dark split button with Send and Send on the side inside its menu
// (no standalone side icon); idle non-side thread (OpenClaw) uses the dark circular send button with no menu.
await desktop.load(`${BASE}/#/threads/th-live`);
const idleCodexMenu = await desktop.click(".cmt-form [data-send-menu]");
const idleCodexOk = await desktop.js<boolean>(`!document.querySelector('.cmt-form.is-queueing') && !document.querySelector('.cmt-form .st-btn') && !!document.querySelector('.cmt-form .q-main.btn--dark') && !!document.querySelector('.q-menu [data-how="now"]') && !!document.querySelector('.q-menu [data-how="side"]')`);
check(idleCodexMenu && idleCodexOk, "idle Codex uses a dark split send button with Send on the side inside the menu");
await desktop.click(".cmt-form [data-send-menu]");
await desktop.load(`${BASE}/#/threads/weekly-0000-4000-8000-demo-reel`);
const idleNonSideOk = await desktop.js<boolean>(`!!document.querySelector('.cmt-form .reply-send.btn--dark') && !document.querySelector('.cmt-form [data-send-menu]') && !document.querySelector('.cmt-form .st-btn')`);
check(idleNonSideOk, "idle non-side thread uses a dark send button with no split menu or side icon");
// What the button says: words on a computer, in every box, and New subthread while ⌘⇧ (Ctrl+Shift off a Mac) is held.
const faceSays = (t: typeof desktop) => t.js<string>(`(() => { const b = document.querySelector('.cmt-form .q-main, .cmt-form .reply-send'); const at = [...b.querySelectorAll('.q-face')].find((f) => getComputedStyle(f).opacity === '1') || b; return at.innerText.trim(); })()`);
check((await faceSays(desktop)) === "Send", `a button with no menu says Send (${await faceSays(desktop)})`);
await desktop.load(`${BASE}/#/threads/th-live`);
check((await faceSays(desktop)) === "Send", `so does one with a menu (${await faceSays(desktop)})`);
await desktop.click(".cmt-form .text-box [contenteditable]");
const onMac = await desktop.js<boolean>(`/Mac/.test(navigator.platform)`);
const nowKeyIs = onMac ? { key: "Meta", code: "MetaLeft", windowsVirtualKeyCode: 91, modifiers: 12 } : { key: "Control", code: "ControlLeft", windowsVirtualKeyCode: 17, modifiers: 10 };
await desktop.cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16, modifiers: 8 });
await desktop.cdp("Input.dispatchKeyEvent", { type: "rawKeyDown", ...nowKeyIs });
await sleep(500);
const heldSays = await faceSays(desktop);
const heldFits = await desktop.js<boolean>(`(() => { const b = document.querySelector('.cmt-form .q-main'), f = b.querySelector('.q-face--side'); return f.getBoundingClientRect().width <= b.getBoundingClientRect().width && f.scrollWidth <= f.clientWidth + 1; })()`);
await desktop.cdp("Input.dispatchKeyEvent", { type: "keyUp", ...nowKeyIs, modifiers: 8 });
await desktop.cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16, modifiers: 0 });
await sleep(300);
check(heldSays === "New subthread" && heldFits && (await faceSays(desktop)) === "Send", `holding the keys for a subthread says so in full, and letting go says Send again (${heldSays}, fits: ${heldFits})`);
await iphone.load(`${BASE}/#/threads/th-live`);
check((await faceSays(iphone)) === "", `a phone keeps the arrow alone (${await faceSays(iphone)})`);
await desktop.load(`${BASE}/`);
const startSays = await desktop.js<string>(`document.querySelector('.compose--rail .compose-send')?.innerText.trim()`);
check(startSays === "Start", `and the feed's composer says Start (${startSays})`);

/* ---------- @ a name agents on two machines have ---------- */
// This machine's Claude and the laptop's: @Claude in a thread neither is in brings in one of them, not both.
await desktop.load(`${BASE}/#/threads/th-live`);
await desktop.type(".cmt-form .text-box [contenteditable]", "@Claude your take?");
const namesakeHint = await desktop.js<string>(`document.querySelector('.cmt-form .to-hint')?.textContent || ''`);
check(/\bClaude joins this thread\b/.test(namesakeHint) && !/Claude and Claude/.test(namesakeHint), `@Claude brings in one Claude, not each machine's (${namesakeHint})`);
await desktop.js(`(() => { const el = document.querySelector('.cmt-form .text-box [contenteditable]'); el.innerHTML = ''; el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' })); })()`);

/* ---------- an explicit reply recipient ---------- */
// Join a real demo Codex thread to the busy Claude thread. Plain replies must follow the picker, and its state
// (idle vs working) follows that recipient too. These exercise the actual form and outgoing API requests.
const joined = await desktop.js<number>(`fetch('/api/sessions/${QUAIL}/guests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ thread: 'th-live', text: 'Please review this with me' }) }).then((r) => r.status)`);
check(joined === 200, `a second agent joins the thread (${joined})`);
// The stand-in Codex asks its color question when the conversation note contains "ask". Answer it so this
// fixture is idle, while Claude's fixture keeps working.
for (let i = 0; i < 40; i++) {
  const idle = await desktop.js<boolean>(`fetch('/api/sessions/th-live').then((r) => r.json()).then(async (s) => {
    for (const q of s.questions || []) if (!q.answered) await fetch('/api/questions/' + encodeURIComponent(q.id) + '/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: 'Blue' }) });
    return !s.busy && s.messages?.some((m) => m.from === 'agent' && m.text === 'You picked Blue');
  })`);
  if (idle) break;
  await sleep(150);
}
await desktop.load(`${BASE}/#/threads/${QUAIL}?messages=all`);
// Its own reply box (RF): a guest's card in the conversation has a box of its own.
const split = `${RF} .q-split`;
const editor = ".cmt-form .text-box [contenteditable]"; // a thread's box where it's the only one (not quail's: QBOX)
const chosen = () => desktop.js<string>(`document.querySelector(${JSON.stringify(split)})?.dataset.recipient ?? null`);
const choose = async (id: string) => {
  await desktop.click(`${RF} [data-send-menu]`);
  await sleep(100);
  await desktop.click(`.q-menu [data-recipient="${id}"]`);
  await sleep(150);
};
const submitReply = async (text: string) => {
  await desktop.js(`window.__posts.length = 0`);
  await desktop.click(`${RF} button[type="submit"]:not([data-how="side"])`);
  for (let i = 0; i < 40; i++) {
    const sent = (await desktop.js<Post[]>(`window.__posts`)).find((p) => /\/messages$/.test(p.url) && p.body.includes(text) && p.status);
    if (sent) return sent;
    await sleep(100);
  }
};
const sentReply = async (text: string) => {
  await desktop.type(QBOX, text);
  return submitReply(text);
};
check(await chosen() === QUAIL && await desktop.js<boolean>(`!document.querySelector('${RF} .reply-recipient') && !document.querySelector('${RF} select') && !!document.querySelector('${RF} button.btn--dark.send-to-agent[aria-label="Enqueue for Claude quail"]')`), "the dark send button names its current recipient without a separate Reply to dropdown");
await desktop.click(`${RF} [data-send-menu]`);
await sleep(100);
check(await desktop.js<boolean>(`!!document.querySelector('.q-menu [data-recipient="${QUAIL}"][aria-checked="true"]') && document.querySelector('.q-menu [data-recipient="${QUAIL}"]')?.textContent.includes('Send to Claude quail') && document.querySelector('.q-menu [data-recipient="th-live"]')?.textContent.includes('Send to Codex')`), "the dark send button menu lists Send to options for each agent");
await desktop.click('.q-menu [data-recipient="th-live"]');
await sleep(150);
check(await chosen() === "th-live" && await desktop.js<boolean>(`!!document.querySelector('${RF} button.btn--dark[aria-label^="Send to Codex "]') && !document.querySelector('${RF}.is-queueing') && !!document.querySelector('${RF} [data-send-menu][data-side]')`), "choosing idle Codex changes the dark send label, keeps Send on the side in the menu, and does not enqueue for busy Claude");
const toGuest = await sentReply("Only Codex should get this");
check(toGuest?.url === "/api/sessions/th-live/messages" && toGuest.status === 200 && !JSON.parse(toGuest.body).queue, `a plain reply goes only to the selected guest (${toGuest ? `${toGuest.status} ${toGuest.url} ${toGuest.body}` : "nothing sent"})`);
await desktop.open("#/agents");
await desktop.open(`#/threads/${QUAIL}?messages=all`);
check(await chosen() === "th-live", "the recipient selection survives leaving and returning to the thread");
// Codex's words are in its tab, not among the thread's own, and its tab has a box that writes to it.
check(await desktop.js<boolean>(`!document.querySelector('[data-reply-to="th-live"]') && !!document.querySelector('[data-sub-tab="th-live"]') && !document.querySelector('form[data-comment="th-live"]')`), "Codex has its own tab, and its words no Reply to of their own");
check(await desktop.click(`[data-reply-to="${QUAIL}"]`) && await chosen() === QUAIL && await desktop.js<boolean>(`document.activeElement === document.querySelector(${JSON.stringify(QBOX)})`), "Reply to Claude selects the message's agent, and puts the cursor in the thread's own box, not its side thread's");
await choose("th-live");
await desktop.type(QBOX, "@Claude explicit mention");
check(await desktop.js<boolean>(`!!document.querySelector('${RF} button.btn--dark[aria-label="Enqueue for Claude quail"]') && !!document.querySelector('${RF} .to-hint')?.textContent.includes('only')`), "an explicit @mention shows its actual recipient and queue state");
const toHost = await submitReply("@Claude explicit mention");
check(toHost?.url === `/api/sessions/${QUAIL}/messages` && toHost.status === 200 && await desktop.js<boolean>(`!window.__posts.some((p) => p.url.endsWith('/guests'))`), "@Claude addresses the host without also bringing in another machine's Claude");
check(await chosen() === "th-live", "after sending an @mention, the composer restores the selected recipient");
// The command lookup and its request must use Codex; @Claude in its arguments is text, not another address.
const cmd = await sentReply("/review @Claude inspect this");
check(cmd?.url === "/api/sessions/th-live/messages" && JSON.parse(cmd.body).command === "review", "slash commands run on the selected recipient, including arguments with @names");
await iphone.load(`${BASE}/#/threads/${QUAIL}`);
const replyOverflow: string[] = [];
for (const width of [320, 390]) {
  await iphone.cdp("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 3, mobile: true });
  const seen = await look(iphone, `#/threads/${QUAIL}`);
  if (seen.wide) replyOverflow.push(`${width}px: ${seen.wide.what}`);
  replyOverflow.push(...seen.errors);
}
check(!replyOverflow.length && await iphone.js<boolean>(`!!document.querySelector('${RF} .q-split [data-send-menu]') && !document.querySelector('${RF} .reply-recipient')`), `the dark send button with recipient menu fits 320px and 390px phone screens${replyOverflow.length ? `: ${replyOverflow.join('; ')}` : ""}`);
// Where the words and a button that names its agent don't both fit, the buttons go under the words, which keep the box's
// width: beside them, a page's threads bar had 52px for what you write.
const boxRoom = (t: typeof desktop) => t.js<{ words: number; box: number; under: boolean }>(`(() => { const r = (q) => document.querySelector('${RF} ' + q).getBoundingClientRect(); const w = r('.text-box [contenteditable]'), b = r('.q-split'); return { words: Math.round(w.width), box: Math.round(r('.text-box').width), under: b.top >= w.bottom }; })()`);
const onPhone = await boxRoom(iphone);
const onDesktop = await boxRoom(desktop);
const RELIABILITY = await desktop.js<string>(pageCalled("Reliability: platform"));
await desktop.open(`#/pages/${RELIABILITY}/threads/${QUAIL}`);
const inBar = await boxRoom(desktop);
await desktop.open(`#/threads/${QUAIL}?messages=all`);
check([inBar, onPhone].every((x) => x.under && x.words > x.box - 12) && !onDesktop.under, `the send buttons sit under the words in a page's threads bar and on a phone, and beside them on a thread's page (${JSON.stringify({ inBar, onPhone, onDesktop })})`);
await iphone.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
await sleep(500);
await desktop.type(QBOX, "Keep this draft for Codex");
const removed = await desktop.js<number>(`fetch('/api/sessions/${QUAIL}/guests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ remove: 'th-live' }) }).then((r) => r.status)`);
await desktop.open("#/agents");
await desktop.open(`#/threads/${QUAIL}`);
check(removed === 200 && await chosen() === "" && await desktop.js<boolean>(`document.querySelector('${RF} button.send-to-agent')?.disabled && !document.querySelector('${RF} [data-send-menu]')?.disabled && document.querySelector(${JSON.stringify(QBOX)})?.textContent.includes('Keep this draft for Codex')`), "if the selected guest leaves, the draft stays and sending waits for another recipient");
await choose(QUAIL);
check(await chosen() === QUAIL && await desktop.js<boolean>(`!document.querySelector('${RF} button[type="submit"]:not([data-how="side"])')?.disabled`), "choosing another recipient makes the preserved draft sendable again");

// A screen opened from its address, not from another one: the thread page, on the iPhone.
iphone.errors.length = 0;
await iphone.load(`${BASE}/#/threads/wren-0000-4000-8000-demo-wren`);
check((await iphone.js<number>(`(document.querySelector('#root')?.innerText || '').trim().length`)) > 0 && !iphone.errors.length, `a thread opened from its address draws, with no error${iphone.errors.length ? `: ${iphone.errors[0]}` : ""}`);

// Its head on a phone: its chips run the whole width, under Mark unread, its link and its corner, not in the column
// beside them, where they stood one per line (the machine, the folder, each group on a line of its own).
await iphone.load(`${BASE}/#/threads/finch-0000-4000-8000-demo-finch`);
const head = await iphone.js<{ who: number; meta: number; paired: boolean } | null>(`(() => {
  const h = [...document.querySelectorAll('header.post-head')].find((e) => e.querySelector('.post-tools .read-toggle') && e.getBoundingClientRect().height);
  const who = h?.querySelector('.post-who'), meta = who?.querySelector('.post-meta');
  const top = (sel) => meta?.querySelector(sel)?.getBoundingClientRect().top;
  if (!meta) return null;
  return { who: Math.round(who.getBoundingClientRect().width), meta: Math.round(meta.getBoundingClientRect().width), paired: top('.chip--machine') != null && top('.chip--machine') === top('.chip--ws') };
})()`);
check(head && head.meta >= head.who - 1 && head.paired, `a thread's chips on a phone take its head's whole width, the machine and folder side by side (${JSON.stringify(head)})`);

/* ---------- what a turn attached, on its reply ---------- */
// A reply that says "attached to the thread" has a chip for each thing its turn attached (ab_attach), and the chip
// opens it under the reply. Before, it was only at the end of the thread's Results.
await desktop.load(`${BASE}/#/threads/plover-0000-4000-8000-demo-plover`);
await sleep(500);
const attChips = await desktop.js<string[]>(`[...document.querySelectorAll('.cmt-bub .rc-thing[data-att]')].map((b) => b.dataset.att).sort()`);
const attOpen = () => desktop.js<number>(`document.querySelectorAll('.cmt-bub > .att').length`);
const attBefore = await attOpen();
await desktop.click('.cmt-bub .rc-thing[data-att="requests"]');
await sleep(250);
const attAfter = await desktop.js<boolean>(`document.querySelector('.cmt-bub > .att .att-title')?.textContent === 'Requests by service, k per day' && document.querySelector('.cmt-bub .rc-thing[data-att="requests"]').getAttribute('aria-expanded') === 'true'`);
await desktop.click('.cmt-bub .rc-thing[data-att="requests"]');
await sleep(250);
check(attChips.join() === "p95-vs-traffic,requests" && attBefore === 0 && attAfter && (await attOpen()) === 0, `a reply has a chip for each thing its turn attached, which opens it under the reply and closes it again (chips: ${attChips.join(", ") || "none"}; open before: ${attBefore}; opened: ${attAfter})`);
// Its Results are a card in the side column, open, with its latest six lines until you ask for the rest.
for (let i = 1; i <= 8; i++) await fetch(`${BASE}/api/procs/demo-plover/updates`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `Checked service ${i}` }) });
const resLines = () => desktop.js<number>(`document.querySelectorAll('.sess-side .updates > li').length`);
// All eight, not just the seventh, which brings the button: they reach the page one by one.
for (let i = 0; i < 50 && !(await desktop.js(`document.querySelector('.sess-side [data-results-all]')?.textContent === 'Show 2 earlier'`)); i++) await sleep(200);
const resAt = await desktop.js<string>(`[...document.querySelectorAll('[data-sec="results"]')].map((b) => (b.closest('.sess-side') ? 'side' : 'main') + ':' + b.getAttribute('aria-expanded')).join()`);
const resCut = await resLines();
const resMore = await desktop.js<string>(`document.querySelector('.sess-side [data-results-all]')?.textContent || ''`);
await desktop.click(".sess-side [data-results-all]");
await sleep(250);
check(resAt === "side:true" && resCut === 6 && resMore === "Show 2 earlier" && (await resLines()) === 8, `a thread's Results are a card in its side column, with its latest six lines, then all of them (${resAt}; ${resCut}; ${resMore}; ${await resLines()})`);
// Its pull requests aren't among them, nor in About: they're rows over its tabs and what it's about, as over a board's
// thread, folded to how many until you open them, and the side column's button opens the form to link one there, unfolding it.
await desktop.load(`${BASE}/#/threads/finch-0000-4000-8000-demo-finch`);
for (let i = 0; i < 50 && !(await desktop.js(`!!document.querySelector('[data-sec="prs"]') && !!document.querySelector('[data-sec="results"]')`)); i++) await sleep(200);
const prsAt = () =>
  desktop.js<string>(`(() => {
    const rows = [...document.querySelectorAll('.thread-page [data-pr-row]')];
    const sec = document.querySelector('[data-sec="prs"]'), about = document.querySelector('.thread-page [data-key="about"]');
    const over = !!sec && !!about && !!(sec.compareDocumentPosition(about) & 4) && !!(sec.compareDocumentPosition(document.querySelector('.thread-page [data-key="subs"]')) & 4);
    return [rows.length, over ? 'over' : 'under', sec?.textContent.trim(), sec?.getAttribute('aria-expanded'), document.querySelectorAll('.sess-side .pr-line, .sess-side [data-pr-row], .thread-page .post > [data-key] > .prl').length].join(', ');
  })()`);
const prsFirst = await prsAt();
await desktop.click('[data-sec="prs"]');
await sleep(250);
const prsShown = await prsAt();
await desktop.click('[data-sec="prs"]');
await sleep(250);
const prsFolded = await prsAt();
check(prsFirst === "0, over, Pull requests1, false, 0" && prsShown === "1, over, Pull requests1, true, 0" && prsFolded === prsFirst, `a thread's pull requests are rows over its tabs, folded to how many until opened (${prsFirst}; ${prsShown}; ${prsFolded})`);
// Link a pull request, in the side column: a menu to find one in, under its button.
const PRPK = '.sess-side [data-pk^="pr:"]';
interface PrMenu {
  rows: string[];
  focus: boolean;
  seen: boolean;
}
const prMenu = (tab: typeof desktop) =>
  tab.js<PrMenu | null>(`(() => {
    const m = document.querySelector('${PRPK} .pr-menu'), i = m?.querySelector('[data-pk-q]');
    if (!m) return null;
    const r = m.getBoundingClientRect(), q = i.getBoundingClientRect();
    return { rows: [...m.querySelectorAll('[data-pk-value]:not([hidden])')].map((e) => e.innerText.replace(/\\s+/g, ' ').trim() + (e.getAttribute('aria-disabled') ? ' (off)' : '')), focus: document.activeElement === i, seen: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && document.elementFromPoint(q.left + 20, q.top + q.height / 2) === i };
  })()`);
const prTyped = async (tab: typeof desktop, text: string, want: (m: PrMenu) => boolean) => {
  await tab.js(`(() => { const i = document.querySelector('${PRPK} [data-pk-q]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  let m = await prMenu(tab);
  for (let i = 0; i < 40 && !(m && want(m)); i++) {
    await sleep(100);
    m = await prMenu(tab);
  }
  return m;
};
await desktop.click(`${PRPK} > button`);
await sleep(250);
const prMine = await prMenu(desktop);
check(!!prMine?.focus && prMine.seen && prMine.rows.length > 0 && !prMine.rows.some((r) => r.includes("#16613")) && !(await desktop.js<boolean>(`!!document.querySelector('.thread-page .post form.prl-link, .thread-page .prl-more')`)), `Link a pull request opens a menu of yours, less the one linked, ready to type in (${JSON.stringify(prMine)})`);
const prHas = await prTyped(desktop, "16613", (m) => m.rows.length === 1);
check(/#16613 · Linked \(off\)$/.test(prHas?.rows[0] || "") && prHas?.rows.length === 1, `one that's linked says so, once (${JSON.stringify(prHas?.rows)})`);
const prPasted = await prTyped(desktop, "https://github.com/acme/elsewhere/pull/7", (m) => m.rows.length === 1);
check(prPasted?.rows.join() === "elsewhere #7 acme/elsewhere", `a pasted link to one GitHub doesn't show is a row too (${JSON.stringify(prPasted?.rows)})`);
await desktop.click(`${PRPK} [data-pk-value="https://github.com/acme/elsewhere/pull/7"]`);
let prsLinked = "";
for (let i = 0; i < 40 && !prsLinked.startsWith("2, over, Pull requests2, true"); i++) {
  await sleep(100);
  prsLinked = await prsAt();
}
check(prsLinked.startsWith("2, over, Pull requests2, true") && !(await prMenu(desktop)), `picking it links it, and opens the thread's pull requests on it (${prsLinked})`);
await desktop.js(`fetch('/api/sessions/finch-0000-4000-8000-demo-finch/prs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://github.com/acme/elsewhere/pull/7', off: true }) }).then((r) => r.ok)`);
// On a phone the button is in the side column's drawer, and its menu over that.
await iphone.load(`${BASE}/#/threads/finch-0000-4000-8000-demo-finch`);
await iphone.click('[aria-label="Side column"]');
await sleep(300);
const linkDrawer = await iphone.js<boolean>(`document.body.classList.contains('drawer-right')`);
await iphone.click(`${PRPK} > button`);
await sleep(400);
const linkSeen = await prMenu(iphone);
check(linkDrawer && !!linkSeen?.seen && linkSeen.rows.length > 0, `on a phone, its menu is on the screen, over the side column (open: ${linkDrawer}; ${JSON.stringify(linkSeen)})`);

// On a phone the Chat has the same rows over the conversation, folded to how many until opened; the Workbench has them
// in its sidebar, a button away, and not over the conversation too.
const phoneView = await iphone.js<string | null>(`localStorage.getItem('agentbook.feedView')`);
const openIn = async (mode: string, there: string) => {
  await iphone.js(`localStorage.setItem('agentbook.feedView', '${mode}')`);
  await iphone.load(`${BASE}/#/?open=finch-0000-4000-8000-demo-finch`);
  for (let i = 0; i < 50 && !(await iphone.js(`!!document.querySelector('${there}')`)); i++) await sleep(100);
};
{
  await openIn("chat", "[data-board-prs]");
  const strip = () => iphone.js<string>(`(() => { const s = document.querySelector('[data-board-prs]'), c = document.querySelector('.cm-convo'); return [s?.querySelector('.sec-h').textContent.trim(), s?.querySelectorAll('[data-pr-row]').length, !!s && !!c && s.getBoundingClientRect().bottom <= c.getBoundingClientRect().top + 1, document.documentElement.scrollWidth <= innerWidth].join(); })()`);
  const shut = await strip();
  await iphone.click('[data-sec="board-prs"]');
  await sleep(250);
  const shown = await strip();
  await iphone.click('[data-sec="board-prs"]'); // the fold is kept, so shut again for what comes next
  await sleep(250);
  check(shut === "Pull requests1,0,true,true" && shown === "Pull requests1,1,true,true", `on a phone, the Chat has a thread's pull requests over its conversation, folded until opened (${shut}; ${shown})`);
  await openIn("workbench", ".wb-chat .cmt");
  const over = await iphone.js<boolean>(`!!document.querySelector('[data-board-prs]')`);
  await iphone.click('.wb-acts [aria-label="Sidebar"]');
  const row = () => iphone.js<boolean>(`(() => { const r = document.querySelector('[data-prs-card] [data-pr-row]'); r?.scrollIntoView({ block: 'center' }); const b = r?.getBoundingClientRect(); return !!b && b.width > 0 && b.left >= 0 && b.right <= innerWidth && r.contains(document.elementFromPoint(b.left + b.width / 2, b.top + 8)); })()`);
  let beside = false;
  for (let i = 0; i < 30 && !beside; i++) {
    await sleep(100);
    beside = await row();
  }
  check(!over && beside, `on a phone, the Workbench has them in its sidebar alone (over: ${over}; in the sidebar: ${beside})`);
  await iphone.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
}
await iphone.js(phoneView == null ? `localStorage.removeItem('agentbook.feedView')` : `localStorage.setItem('agentbook.feedView', ${JSON.stringify(phoneView)})`);
await iphone.load(`${BASE}/#/threads/finch-0000-4000-8000-demo-finch`);
await iphone.click('[data-sec="prs"]');
await iphone.click('[aria-label="Side column"]');
await sleep(300);
await iphone.click(`${PRPK} > button`); // the menu, open again
await sleep(400);

// A live theme switch on a narrow thread with failed checks and a pinned action.
// Keep the menu open while the other tab changes the theme.
await desktop.load(`${BASE}/#/people/demo/settings`);
for (const theme of ["slip", "longhand", "getaway", "courier", "crt", "original", "cutout"]) {
  await desktop.click(`#set-appearance .theme-tiles button[value="${theme}"]`);
  const changed = await editionOn(iphone, theme);
  const thread = await iphone.js<{ label: string; gh: boolean; fits: boolean; menu: boolean }>(`(() => {
    const card = document.querySelector('.thread-page [data-key=prs]');
    return {
      label: card?.querySelector('[data-sec=prs]')?.textContent,
      gh: !!card?.querySelector('[data-pr-row] .pr-gh')?.href.endsWith('/pull/16613'),
      fits: document.documentElement.scrollWidth <= innerWidth,
      menu: !!document.querySelector('${PRPK} .pr-menu'),
    };
  })()`);
  check(changed && thread.label === "Pull requests1" && thread.gh && thread.fits && thread.menu, `${theme} keeps the PR, its actions and the open link menu on screen (${JSON.stringify(thread)})`);
}

// On the Worktrees page, a pull request's #number goes to GitHub and the rest of its row to its page, as a list and as
// a timeline, on both screens. Who's on it and when keep their tooltips, and a click on one goes to its page too.
for (const t of [desktop, iphone])
  for (const [view, row] of [["list", ".wl-row"], ["timeline", ".tl-card"]] as const) {
    await t.js(`localStorage.setItem('agentbook.worktreesView', '${view}')`);
    await t.load(`${BASE}/#/worktrees`);
    const at = await t.js<{ n: number; plain: number; bad: string[]; tips: number }>(`(() => {
      const bad = [];
      let tips = 0;
      const rows = [...document.querySelectorAll('.wips ${row}.wt-two')];
      const on = (x, y) => document.elementFromPoint(x, y);
      const mid = (el) => { const r = el.getBoundingClientRect(); return on(r.x + r.width / 2, r.y + r.height / 2); };
      for (const r of rows) {
        r.scrollIntoView({ block: 'center' });
        const gh = r.querySelector('.pr-gh'), go = r.querySelector('.wt-go'), b = r.getBoundingClientRect();
        const n = gh.textContent.trim();
        if (mid(gh)?.closest('a') !== gh || !gh.href.endsWith('/pull/' + n.slice(1)) || gh.target !== '_blank') bad.push(n + ' to GitHub');
        if (!go.getAttribute('href').startsWith('#/') || [on(b.left + 5, b.top + 5), on(b.right - 5, b.bottom - 5), mid(go)].some((el) => el?.closest('a') !== go)) bad.push(n + ' to its page');
        for (const tip of r.querySelectorAll('time, .wl-who')) if (++tips && mid(tip)?.closest('[title]') !== tip) bad.push(n + ' ' + (tip.className || 'time') + ' tooltip');
      }
      return { n: rows.length, plain: document.querySelectorAll('.wips a${row}').length, bad, tips };
    })()`);
    const to = await t.js<string>(`document.querySelector('.wips ${row}.wt-two:has(time) .wt-go')?.getAttribute('href')`);
    await t.click(`.wips ${row}.wt-two time`);
    const went = await t.js<string>(`location.hash`);
    check(at.n > 0 && at.plain > 0 && at.tips > 0 && !at.bad.length && went === to, `${t.kind}, ${view}: a pull request's number on the Worktrees page opens GitHub, and the rest of it its page (${JSON.stringify({ ...at, to, went })})`);
  }
for (const t of [desktop, iphone]) await t.js(`localStorage.removeItem('agentbook.worktreesView')`);

// Highlighted spans must leave the source text intact and pass clicks through to the line.
await iphone.load(`${BASE}/#/threads/petrel-0000-4000-8000-demo-petrel`);
const wasFolded = await iphone.click('[data-sec="changes"][aria-expanded="false"]');
await iphone.click('[data-chg-file="plugin/ui/app.js"]');
const token = '.chg-body .dv-add .dv-call';
for (let i = 0; i < 40 && !(await iphone.js(`!!document.querySelector('${token}')`)); i++) await sleep(100);
const source = await iphone.js<string>(`document.querySelector('${token}')?.closest('td').textContent`);
await iphone.click(token);
const commenting = await iphone.js<boolean>(`!!document.querySelector('.chg-body .dv-add.is-sel + .dv-cmt [data-dvc]')`);
check(source?.includes("bullets(w);") && commenting, `a highlighted call keeps the changed line and opens a comment under the same line (${source}; ${commenting})`);
// A box that opens where you comment keeps what you wrote when it closes. `answered`: the next POST to `url` gets
// `answer`, and what it said is kept for `went`, with nothing sent.
type Tab = typeof desktop;
const answered = (t: Tab, url: string, status: number, answer: object) =>
  t.js(`(() => { window.went = null; const f = window.fetch; window.fetch = (u, o) => { if (o?.method !== "POST" || !String(u).includes(${JSON.stringify(url)})) return f(u, o); window.fetch = f; window.went = JSON.parse(o.body); return Promise.resolve(new Response(${JSON.stringify(JSON.stringify(answer))}, { status: ${status}, headers: { "content-type": "application/json" } })); }; })()`);
const went = (t: Tab) => t.js<Record<string, unknown> | null>("window.went");
const typeIn = (t: Tab, box: string, text: string) => t.js(`(() => { const b = document.querySelector('${box} ab-box'); b.focus(); document.execCommand('insertText', false, ${JSON.stringify(text)}); })()`);
const inBox = (t: Tab, box: string) => t.js<string | null>(`document.querySelector('${box} ab-box')?.textContent ?? null`);
await typeIn(iphone, "[data-dvc]", "Why a list here?");
await iphone.click("[data-dvc] .cmt-x");
await sleep(200);
const dvcShut = await inBox(iphone, "[data-dvc]");
await iphone.click(token);
await sleep(300);
const dvcKept = await inBox(iphone, "[data-dvc]");
await answered(iphone, "/messages", 200, {});
await iphone.click("[data-dvc] [type=submit]");
await sleep(500);
const dvcWent = await went(iphone);
check(dvcShut === null && dvcKept === "Why a list here?" && /line 34:\n```diff\n\+.*bullets\(w\);\n```\nWhy a list here\?$/.test(String(dvcWent?.text)) && (await inBox(iphone, "[data-dvc]")) === null, `a comment on a line goes to the thread with the line, and what's written stays through a close (${JSON.stringify({ dvcShut, dvcKept, dvcWent })})`);
if (wasFolded) await iphone.click('[data-sec="changes"]');

// So on a pull request: a reply to one of its threads, with the button that resolves it too.
await desktop.load(`${BASE}/#/worktrees`);
const prPage = await desktop.js<string>(`[...document.querySelectorAll('.wips a[href]')].map((a) => a.getAttribute('href')).find((h) => h.startsWith('#/') && /16613|daring-swan/.test(h))`);
await desktop.load(`${BASE}/${prPage}`);
const tabTo = (name: string) => `[...document.querySelectorAll('.wip-tabs button, .wip-tabs a')].find((x) => x.textContent.trim().startsWith('${name}'))`;
await until(`!!${tabTo("Review")}`);
await desktop.js(`${tabTo("Review")}.click()`);
const replyBtn = `[...document.querySelectorAll('.thread .rp-foot button')].find((x) => x.textContent.trim() === 'Reply')`;
await until(`!!${replyBtn}`);
await desktop.js(`${replyBtn}.click()`);
const prForm = ".thread [data-pr-form]";
await until(`!!document.querySelector('${prForm} ab-box')`);
await typeIn(desktop, prForm, "Fixed in the next commit.");
await desktop.click(`${prForm} .cmt-x`);
await sleep(200);
const prShut = await inBox(desktop, prForm);
await desktop.js(`${replyBtn}.click()`);
await sleep(300);
const prKept = await inBox(desktop, prForm);
// The two ways to send it, in a form this wide: where each is, and what's left of the box on its far side.
type Way = { left: number; right: number; top: number; bottom: number; width: number };
const waysIn = (width: string) =>
  desktop.js<{ words: Way; a: Way; b: Way }>(`(() => { const f = document.querySelector('${prForm}'); f.style.width = '${width}'; const box = f.querySelector('.text-box').getBoundingClientRect(); const at = (e) => { const r = e.getBoundingClientRect(); return { left: Math.round(r.left - box.left), right: Math.round(box.right - r.right), top: Math.round(r.top - box.top), bottom: Math.round(r.bottom - box.top), width: Math.round(r.width) }; }; const [a, b] = [...f.querySelectorAll('.text-acts > .btn')].map(at); const words = at(f.querySelector('ab-box')); f.style.width = ''; return { words, a, b }; })()`);
const [beside, snug, halves, stacked] = [await waysIn(""), await waysIn("513px"), await waysIn("320px"), await waysIn("240px")]; // 513px: this column in a 1280px window
const together = (w: typeof beside) => w.a.top === w.b.top && w.b.right <= 8 && w.a.right - w.b.right - w.b.width <= 8;
check(
  [beside, snug].every((w) => together(w) && w.a.top < w.words.bottom && w.a.left > 100) &&
    together(halves) && halves.a.top >= halves.words.bottom && halves.a.left <= 8 && Math.abs(halves.a.width - halves.b.width) <= 2 &&
    stacked.b.top >= stacked.a.bottom && [stacked.a, stacked.b].every((w) => w.left <= 8 && w.right <= 8),
  `Reply and resolve is right beside Send, half the line each under the words, and over it in a column too narrow for both (${JSON.stringify({ beside, snug, halves, stacked })})`,
);
await answered(desktop, "/api/pulls/reply", 502, { error: "GitHub refused the reply." });
await desktop.js(`[...document.querySelectorAll('${prForm} button')].find((x) => x.textContent.trim() === 'Reply and resolve').click()`);
await sleep(500);
const prWent = await went(desktop);
check(prShut === null && prKept === "Fixed in the next commit." && prWent?.body === prKept && prWent?.resolve === true && (await inBox(desktop, prForm)) === prKept, `a reply on a pull request is written in the same box, and stays there when GitHub refuses it (${JSON.stringify({ prShut, prKept, prWent })})`);

// Questions from a turn show in the conversation, not as dead-link ID chips inside the reply bubble.
await desktop.load(`${BASE}/#/threads/sandpiper-0000-4000-8000-demo-sandpiper`);
await sleep(500);
const qChips = await desktop.js<string[]>(`[...document.querySelectorAll('.cmt-bub .rc-thing')].filter((el) => /answered|open/.test(el.querySelector('small')?.textContent || '')).map((el) => el.textContent?.trim() || '')`);
const hasDiffChip = await desktop.js<boolean>(`!!document.querySelector('.cmt-bub .rc-thing[href*="?changes="]')`);
check(!qChips.length && hasDiffChip, `a shaped reply does not show question reference chips while keeping its turn chips (question chips: ${qChips.join(", ") || "none"}; diff chip: ${hasDiffChip})`);

/* ---------- the / list ---------- */
// Typed a key at a time, a thread's box shows one / list, which follows what's typed, and Esc takes it away. With the
// list and the line under the box on one React key (216772d), each key left the list before it on the page for good.
const press = (key: string, extra: object = {}) => desktop.cdp("Input.dispatchKeyEvent", { type: "keyDown", key, ...extra }).then(() => desktop.cdp("Input.dispatchKeyEvent", { type: "keyUp", key, ...extra }));
const lists = () => desktop.js<number>(`document.querySelectorAll('.cmd-pop').length`);
await desktop.load(`${BASE}/#/threads/wren-0000-4000-8000-demo-wren`);
await desktop.click(editor);
const listsTyping: number[] = [];
for (const k of "/mod") {
  await press(k, { text: k });
  await sleep(250);
  listsTyping.push(await lists());
}
await press("Escape", { code: "Escape", windowsVirtualKeyCode: 27 });
await sleep(250);
const listsAfter = await lists();
check(listsTyping.every((n) => n === 1) && listsAfter === 0, `typing /mod a key at a time shows one / list, and Esc closes it (lists after each key: ${listsTyping.join(", ")}; after Esc: ${listsAfter})`);

/* ---------- the composer keeps Full access ---------- */
// Full access picked in the composer is kept for its agent, as the other modes are. It used to be for one thread
// only, so it went back to Auto on the next post and on a reload ("it doesnt stick, when creating posts").
const settingsChip = `[data-launch] [data-pk$=":agent"] > button`;
const modeShown = (t = desktop) => t.js<string>(`(() => { const c = document.querySelector(${JSON.stringify(settingsChip)}); return c ? c.querySelector('[data-access]')?.dataset.access || 'auto' : ''; })()`);
await desktop.load(`${BASE}/`);
const modeBefore = await modeShown();
const pickedFull = await setIn(desktop, "[data-launch]", "mode", "full");
const fullNow = await modeShown();
await desktop.load(`${BASE}/`);
const fullAfter = await modeShown();
check(pickedFull && fullNow === "full" && fullAfter === "full", `Full picked in the composer is still picked after a reload (before: ${modeBefore || "no chip"}; picked: ${fullNow || "nothing"}; after: ${fullAfter || "nothing"})`);

/* ---------- presets in the feed composer (bar/presets.tsx) ---------- */
// The settings chip, first in the row, opens a panel with the agent, model, effort, access and where the thread goes, then
// Save as preset. The presets are in its Agent list, last used first, over the agents. One picked sets every field to what
// it keeps and shuts the panel. Change a field and the chip follows: no preset when none matches, another's bird when one
// does. × takes one out, the fields left as they are, and Undo puts it back.
const menuNow = () => desktop.js<{ rows: string[]; ticked: string[] }>(`(() => { const rows = [...document.querySelectorAll('.pk-menu .fb-row[data-pk-value]')]; const v = (l) => l.map((e) => e.getAttribute('data-pk-value')); return { rows: v(rows), ticked: v(rows.filter((e) => e.matches('[aria-checked="true"], [aria-pressed="true"]'))) }; })()`);
const barNow = () => desktop.js<string[]>(`[...document.querySelectorAll('[data-launch] .launch-opts [data-pk]')].map((e) => e.getAttribute('data-pk').split(':').pop())`);
const chipWords = (t = desktop) => t.js<string>(`document.querySelector(${JSON.stringify(settingsChip)})?.getAttribute('aria-label') || ''`);
// The preset that what's picked is: the chip's words start with its bird.
const presetNow = async () => (await chipWords()).match(/^([^:,]+): /)?.[1] || "";
const birdsNow = () => desktop.js<string[]>(`fetch('/api/auth/me').then((r) => r.json()).then((r) => (r.presets?.list || []).map((p) => p.bird))`);
const pickMode = async (v: string) => {
  await setIn(desktop, "[data-launch]", "mode", v);
  await shutPanel();
};
const openAgents = async (t = desktop) => {
  await t.click(settingsChip);
  await t.click('.run-menu [data-set="agent"]');
};
// Who the panel's Agent line says is picked: a preset's name comes first, then its agent and machine.
const agentLine = () => desktop.js<string>(`document.querySelector('.run-menu [data-set="agent"] .run-val')?.innerText.replace(/\\s+/g, ' ').trim() || ''`);
await desktop.load(`${BASE}/`);
const rowBefore = await barNow();
const presetBefore = await presetNow();
await desktop.click(settingsChip);
const panelRows = (await menuNow()).rows;
const panelLines = await desktop.js<string[]>(`[...document.querySelectorAll('.run-menu .run-row')].map((e) => (e.matches('[data-set]') ? e : e.querySelector('[data-set]')).dataset.set)`);
const panelFits = await desktop.js<boolean>(`(() => { const l = document.querySelector('.run-menu .fb-list'), r = document.querySelector('.run-menu').getBoundingClientRect(); return l.scrollHeight <= l.clientHeight + 1 && r.top >= 0 && r.bottom <= innerHeight; })()`);
await desktop.click('.run-menu [data-set="agent"]');
const agentMenu = await menuNow();
const presetLines = await desktop.js<{ name: string; repo: string; title: string; high: number; cut: boolean; full: boolean }[]>(`[...document.querySelectorAll('.who-list [data-pk-value^="preset:"]')].map((r) => { const n = r.querySelector('.fb-nm'); return { name: n.textContent, repo: r.querySelector('.fb-n').textContent, title: r.title, high: r.offsetHeight, cut: n.scrollWidth > n.clientWidth, full: !!r.querySelector('.ps-full') }; })`);
const plainHigh = await desktop.js<number>(`document.querySelector('.who-list [data-pk-value="claude"]').offsetHeight`);
check(presetLines.every((x) => !x.cut && x.high === plainHigh) && presetLines[0].name === "gannet" && presetLines[0].repo === "platform", `each preset is one line, as high as an agent's, with its name whole and its repo beside it (${JSON.stringify(presetLines.map((x) => [x.name, x.repo, x.high]))}; an agent's: ${plainHigh})`);
check(/^Claude @ \S+ · platform\b.* · Auto · Opus high\b/.test(presetLines[0].title), `its tooltip has the rest: its agent and machine, its repo and branch, its mode, then its model (${presetLines[0].title})`);
check(presetLines.some((x) => x.full) && presetLines.every((x) => x.full === / · Full access\b/.test(x.title)), `one with full access is marked, and no other (${presetLines.filter((x) => x.full).map((x) => x.name).join(", ")})`);
check(rowBefore[0] === "agent" && !presetBefore && !rowBefore.includes("page") && panelRows.join() === "~save" && panelLines.join() === "agent,model,effort,mode,page" && panelFits, `the row starts with the settings chip, whose panel has every setting and Save as preset, in view at once, and no presets (row: ${rowBefore.join(", ")}; panel: ${panelRows.join(", ")}; ${panelLines.join(", ")}; fits: ${panelFits})`);
check(presetLines.length > 3 && agentMenu.rows[0] === "preset:gannet" && agentMenu.rows.slice(0, presetLines.length).every((v) => v.startsWith("preset:")) && agentMenu.rows[presetLines.length] === "claude" && agentMenu.rows.at(-1) === "~you" && agentMenu.ticked.join() === "claude", `the Agent list has every preset first, then the agents, and You last, with the one in use ticked (${agentMenu.rows.join(", ")}; ticked: ${agentMenu.ticked.join(", ")})`);
await desktop.click('.pk-menu [data-pk-value="preset:gannet"]');
await sleep(150);
const gannetRow = await barNow();
const gannetWords = await chipWords();
const gannetMode = await modeShown();
check(gannetRow[0] === "agent" && gannetRow.includes("page") && /^gannet: Claude @ \S+, Opus/.test(gannetWords) && gannetMode === "auto" && !(await panelOpen(desktop)), `picking gannet sets every field to it, says so on the chip, shows the group it posts to beside it and shuts the panel (row: ${gannetRow.join(", ")}; chip: ${gannetWords}; access: ${gannetMode})`);
await pickMode("plan");
const planPreset = await presetNow();
check(!planPreset, `Plan in place of gannet's Auto matches no preset (${planPreset || "none"})`);
const birdsBefore = await birdsNow();
await desktop.click(settingsChip);
await desktop.click('.pk-menu [data-pk-value="~save"]');
let savedBird = "";
for (let i = 0; i < 30 && !savedBird; i++) {
  savedBird = (await birdsNow()).find((b) => !birdsBefore.includes(b)) || "";
  if (!savedBird) await sleep(100);
}
await sleep(150);
const savedNow = await presetNow();
const saveGone = await desktop.js<boolean>(`!document.querySelector('.run-menu [data-pk-value="~save"]')`);
const savedLine = await agentLine();
await shutPanel();
check(!!savedBird && savedNow === savedBird && saveGone && savedLine.startsWith(`${savedBird} Claude @ `), `Save as preset keeps gannet's settings with Plan as a new one, which the chip and the Agent line then say, with nothing left to save (${savedBird || "none saved"}; chip: ${savedNow}; line: ${savedLine}; Save gone: ${saveGone})`);
await pickMode("auto");
const backNow = await presetNow();
await openAgents();
const { ticked } = await menuNow();
check(backNow === "gannet" && ticked.join() === "preset:gannet", `Auto again matches gannet: the chip says so, and its Agent list ticks gannet alone (${backNow}; ticked: ${ticked.join(", ")})`);
// Its agent picked as it is: the same settings, and no preset, until one of them changes.
await desktop.click('.who-list [data-pk-value="claude"]');
await sleep(150);
const plainNow = await presetNow();
const plainLine = await agentLine();
const plainSave = await desktop.js<boolean>(`!!document.querySelector('.run-menu [data-pk-value="~save"]')`);
await desktop.click('.run-menu [data-set="agent"]');
const plainTick = (await menuNow()).ticked.join();
await shutPanel();
check(!plainNow && /^Claude @ \S+$/.test(plainLine) && plainTick === "claude" && !plainSave, `picking gannet's agent as it is leaves gannet, with nothing to save that gannet hasn't (${plainNow || "none"}; ${plainLine}; ticked: ${plainTick}; Save: ${plainSave})`);
await pickMode("plan");
const againNow = await presetNow();
const birdsOn = await birdsNow();
await openAgents();
const onMenu = await menuNow();
// The pencil and × are on every row, not only the one under the mouse.
const rowIcons = await desktop.js<number[]>(`['[data-pk-value^="preset:"]', '[data-pk-rename]', '[data-pk-remove]'].map((s) => [...document.querySelectorAll('.pk-menu ' + s)].filter((e) => e.offsetWidth > 0).length)`);
check(rowIcons[0] > 1 && rowIcons[1] === rowIcons[0] && rowIcons[2] === rowIcons[0], `every preset in the list shows the pencil and ×, hovered or not (presets, pencils, ×: ${rowIcons.join(", ")})`);
await desktop.click('.pk-menu [data-pk-value="preset:gannet"]');
await sleep(150);
const switched = await presetNow();
const switchedMode = await modeShown();
const birdsStill = await birdsNow();
check(againNow === savedBird && onMenu.ticked.join() === `preset:${savedBird}` && switched === "gannet" && switchedMode === "auto" && birdsStill.join() === birdsOn.join(), `the list ticks ${savedBird} while it's what's picked, and picking gannet switches to it, with none taken out (list: ${JSON.stringify(onMenu)}; now: ${switched}, ${switchedMode}; ${birdsStill.join(", ")})`);
// × on the one that's on takes it out, its settings left as they are, and Undo puts it back.
await pickMode("plan");
await openAgents();
const onRow = await desktop.js<{ x: number; y: number }>(`(() => { const r = document.querySelector('.pk-menu [data-pk-value="preset:${savedBird}"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
await desktop.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...onRow });
await desktop.click(`.pk-menu [data-pk-value="preset:${savedBird}"] [data-pk-remove]`);
const hasSaved = async (want: boolean) => {
  for (let i = 0; i < 30; i++) {
    if ((await birdsNow()).includes(savedBird) === want) return true;
    await sleep(100);
  }
  return false;
};
const presetGone = await hasSaved(false);
await sleep(150);
const offNow = await presetNow();
const stillPlan = await modeShown();
const stillOpen = await desktop.js<boolean>(`!!document.querySelector('.who-list')`);
await shutPanel();
const undone = (await desktop.js<boolean>(`(() => { const b = [...document.querySelectorAll('button')].find((e) => e.textContent === 'Undo'); b?.click(); return !!b; })()`)) && (await hasSaved(true));
await sleep(150);
const undoNow = await presetNow();
check(presetGone && !offNow && stillOpen && stillPlan === "plan" && undone && undoNow === savedBird, `× on ${savedBird} in the list takes it out with Plan still picked and the list still open, and Undo puts it back (gone: ${presetGone}; open: ${stillOpen}; after: ${offNow || "none"}; access: ${stillPlan}; undone: ${undone}, ${undoNow})`);
await desktop.js(`fetch('/api/me/presets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ remove: ${JSON.stringify(savedBird)} }) }).then((r) => r.ok)`);
// Off the page too, where the stream takes it out: its row going moves the ones under it, in the list opened next.
for (let i = 0; i < 30 && (await presetNow()) === savedBird; i++) await sleep(100);
// The pencil puts a box where the name is: another preset's name is refused under it, Esc leaves the
// name, and Enter saves the new one, with the menu still open and nothing sent.
const penOn = async (bird: string) => {
  const at = await desktop.js<{ x: number; y: number }>(`(() => { const r = document.querySelector('.pk-menu [data-pk-value="preset:${bird}"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await desktop.cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...at });
  await desktop.click(`.pk-menu [data-pk-value="preset:${bird}"] [data-pk-rename]`);
};
const enter = () => desktop.cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
const waitFor = async (js: string) => {
  for (let i = 0; i < 30; i++) {
    if (await desktop.js<boolean>(js)) return true;
    await sleep(100);
  }
  return false;
};
const launchesBefore = await desktop.js<number>(`window.__posts.filter((p) => p.url.endsWith('/api/launch')).length`);
await openAgents();
await penOn("gannet");
const penBox = await desktop.js<{ value: string; focused: boolean }>(`(() => { const i = document.querySelector('.pk-menu [data-pk-name]'); return { value: i?.value || '', focused: document.activeElement === i }; })()`);
await desktop.cdp("Input.insertText", { text: "falcon" });
await enter();
const penNo = await waitFor(`document.querySelector('.pk-rename [role="alert"]')?.textContent === 'Another preset is called falcon.'`);
await press("Escape", { code: "Escape", windowsVirtualKeyCode: 27 });
const penLeft = await desktop.js<boolean>(`!document.querySelector('.pk-rename') && !!document.querySelector('.pk-menu [data-pk-value="preset:gannet"]')`);
await penOn("gannet");
await desktop.cdp("Input.insertText", { text: "Code reviewer" });
await enter();
const penSaved = await waitFor(`document.querySelector('.pk-menu [data-pk-value="preset:Code reviewer"] .fb-nm')?.textContent === 'Code reviewer' && !document.querySelector('.pk-rename')`);
const penKept = await birdsNow();
await desktop.click('.pk-menu [data-pk-value="preset:Code reviewer"]');
await sleep(150);
const penNow = await presetNow();
const launchesAfter = await desktop.js<number>(`window.__posts.filter((p) => p.url.endsWith('/api/launch')).length`);
check(penBox.value === "gannet" && penBox.focused && penNo && penLeft, `the pencil on a preset opens a box with the name in it; another preset's name is refused, and Esc leaves the name and the menu (${JSON.stringify(penBox)}; refused: ${penNo}; left: ${penLeft})`);
check(penSaved && penKept.includes("Code reviewer") && !penKept.includes("gannet") && penNow === "Code reviewer" && launchesAfter === launchesBefore, `Enter renames gannet, which the list and the chip then say, and starts nothing (${penKept.join(", ")}; ${penNow})`);
await desktop.js(`fetch('/api/me/presets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rename: 'Code reviewer', to: 'gannet' }) }).then((r) => r.ok)`);
await desktop.load(`${BASE}/`);
await pickMode("plan");
// With none of yours, the Agent list has only agents, and the panel Save as preset. (The demo's go back after.)
const allPresets = await desktop.js<Json[]>(`fetch('/api/auth/me').then((r) => r.json()).then((r) => r.presets.list)`);
const tellPresets = (body: object) => desktop.js(`fetch('/api/me/presets', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.ok)`);
for (const p of allPresets) await tellPresets({ remove: p.bird });
await desktop.load(`${BASE}/`);
await desktop.click(settingsChip);
const noneRows = (await menuNow()).rows;
await desktop.click('.run-menu [data-set="agent"]');
const noneList = await desktop.js<string>(`document.querySelector('.who-list').innerText.replace(/\\s+/g, ' ')`);
await desktop.click(".pk-menu [data-pk-back]");
await desktop.click('.run-menu [data-pk-value="~save"]');
const firstSaved = await waitFor(`!!document.querySelector('.run-menu [data-set="agent"] .run-preset')`);
const firstBirds = await birdsNow();
await desktop.click('.run-menu [data-set="agent"]');
const firstRow = (await menuNow()).rows[0];
await shutPanel();
check(noneRows.join() === "~save" && !/preset/i.test(noneList) && firstSaved && firstBirds.length === 1 && firstRow === `preset:${firstBirds[0]}`, `with no presets, the panel saves one in a click, then the Agent list has it first (before: ${noneRows.join(", ")}; ${noneList}; saved: ${firstBirds.join(", ") || "none"}; first: ${firstRow})`);
for (const bird of firstBirds) await tellPresets({ remove: bird });
for (const { made: _, ...p } of allPresets) await tellPresets({ save: p });
await tellPresets({ used: "gannet" });
check((await birdsNow()).join() === allPresets.map((p) => p.bird).join(), "the demo's presets are back");
await desktop.load(`${BASE}/`);
// Full again, as the tests after these had it.
await pickMode("full");

// The same browser, with a Codex draft open in a second tab. Seed the format used before modes had their own keys.
await desktop.js(`localStorage.removeItem('agentbook.compose.mode.codex'); localStorage.setItem('agentbook.compose', JSON.stringify({ modePick: { codex: 'plan' } }))`);
const codexWall = `${BASE}/#/agents/codex`;
await desktop.load(codexWall);
await openAgents();
const codexPresets = (await menuNow()).rows.filter((r) => r.startsWith("preset:"));
check(codexPresets.join() === "preset:raven", `an agent's own box only offers that agent's presets (${codexPresets})`);
await shutPanel();
await iphone.load(codexWall);
check(await modeShown(iphone) === "plan", "the Codex composer keeps a previously saved Plan preference");
await iphone.type("[data-launch] [contenteditable]", "Test the mode of this Codex thread");
await pickMode("auto");
check(await modeShown(iphone) === "auto", "selecting Auto updates an already-open Codex composer with a draft");
await iphone.click("[data-launch] [data-start]");
const launchMode = await iphone.js<string>(`JSON.parse(window.__posts.find(p => p.url.endsWith('/api/launch'))?.body || '{}').mode`);
check(launchMode === "auto", "the older tab sends Auto with the thread it starts");
// A tab still running the previous page can save its stale preferences before it reloads.
await iphone.js(`localStorage.setItem('agentbook.compose', JSON.stringify({ modePick: { codex: 'plan' } }))`);
await desktop.load(codexWall);
check(await modeShown() === "auto", "a stale tab saving Plan with its other picks can't undo the explicit Auto choice on reload");

/* ---------- guest launches use the invited agent's saved mode ---------- */
const modeTalk = await desktop.js<string>(`fetch('/api/talks', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Check the guest launch mode' }) }).then(r => r.json()).then(r => r.id)`);
await desktop.load(`${BASE}/#/threads/${modeTalk}`);
check(await desktop.js<boolean>(`!!document.querySelector('.cmt-form .reply-send.btn--dark') && !document.querySelector('.cmt-form [data-send-menu]')`), "your own thread uses the same dark send button without a split menu");
await desktop.type(editor, "@Codex review this checkout");
await desktop.click('.cmt-form button[type="submit"]:not([data-how="side"])');
let talkLaunch: Post | undefined;
for (let i = 0; i < 40 && !talkLaunch; i++) {
  talkLaunch = (await desktop.js<Post[]>(`window.__posts`)).find((p) => p.url === `/api/talks/${modeTalk}/send` && p.status);
  if (!talkLaunch) await sleep(100);
}
check(talkLaunch?.status === 200 && JSON.parse(talkLaunch.body).agent === "codex" && JSON.parse(talkLaunch.body).mode === "auto", "@Codex in your own thread sends the saved Auto mode");

await desktop.load(codexWall);
await pickMode("full");
await desktop.load(`${BASE}/#/threads/${QUAIL}`);
await desktop.type(QBOX, "@Codex review this checkout too");
await desktop.click(`${RF} button[type="submit"]:not([data-how="side"])`);
let guestLaunch: Post | undefined;
for (let i = 0; i < 40 && !guestLaunch; i++) {
  guestLaunch = (await desktop.js<Post[]>(`window.__posts`)).find((p) => p.url === `/api/sessions/${QUAIL}/guests` && p.status);
  if (!guestLaunch) await sleep(100);
}
check(guestLaunch?.status === 200 && JSON.parse(guestLaunch.body).agent === "codex" && JSON.parse(guestLaunch.body).mode === "full", "@Codex in another agent's thread sends Codex's saved Full access mode");

/* ---------- the same retry box for Claude, Antigravity and Codex quota errors ---------- */
const claudeLimit = await fetch(BASE + "/api/procs/demo-osprey/status", {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ state: "idle", turn: "end", failed: "rate_limit", text: "Usage resets at noon", settle_permissions: true }),
});
await iphone.load(`${BASE}/#/threads/osprey-0000-4000-8000-demo-osprey`);
const retry = '.err-box[role="alert"] .err-box-acts button';
const box = `document.querySelector('${retry}')?.closest('.err-box')`;
const claudeButton = await iphone.js<string>(`document.querySelector('${retry}')?.outerHTML`);
check(claudeLimit.ok && claudeButton && await iphone.js<boolean>(`${box}?.textContent.includes('Usage resets at noon')`), "Claude shows Retry inside its usage-limit error box");

const launched = await iphone.js<number>(`fetch('/api/launch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'antigravity', prompt: 'Hit the quota' }) }).then(r => r.status)`);
const sessionFile = fs.readdirSync(fakeAgy).find((name) => /^session-.*\.json$/.test(name));
check(launched === 200 && sessionFile, "Antigravity started the quota-limited session");
if (sessionFile) {
  const id = sessionFile.slice("session-".length, -".json".length);
  await iphone.load(`${BASE}/#/threads/${id}`);
  const offered = await iphone.js<boolean>(`${box}?.querySelector('b')?.textContent === 'Usage limit' && ${box}?.textContent.includes('Resets in 2h23m20s') && !document.querySelector('#convo .sh-next')`);
  check(offered && (await iphone.js<string>(`document.querySelector('${retry}')?.outerHTML`)) === claudeButton && await iphone.click(retry), "Antigravity shows the reset time and Claude's Retry control inside the error box");
  let resumed = false;
  for (let i = 0; offered && i < 40 && !resumed; i++) {
    resumed = await iphone.js<boolean>(`document.querySelector('#convo')?.textContent.includes('Done: Retry') && !document.querySelector('${retry}')`);
    if (!resumed) await sleep(100);
  }
  check(resumed, "Retry gets an answer in the same thread and disappears from the earlier error");
}

// Codex's limit ends its thread too, so Retry picks up one that's over: its own thread's, and a guest's in another's.
const limitBox = `[...document.querySelectorAll('.err-box[role="alert"]')].find((x) => x.querySelector('b')?.textContent === 'Usage limit' && x.textContent.includes('try again at Dec 26th, 2026 6:58 PM'))`;
async function codexLimited(where: string, id: string, tab = ""): Promise<void> {
  await iphone.load(`${BASE}/#/threads/${id}`);
  if (tab) check(await iphone.click(`[data-sub-tab="${tab}"]`), `${where}: opened`);
  let shown = false;
  for (let i = 0; i < 60 && !shown; i++) {
    shown = await iphone.js<boolean>(`!!${limitBox}?.querySelector('.err-box-acts button')`);
    if (!shown) await sleep(100);
  }
  check(shown && await iphone.js<boolean>(`${limitBox}.querySelector('.err-box-acts button').outerHTML === ${JSON.stringify(claudeButton)} && !!${limitBox}.querySelector('a[href="https://chatgpt.com/settings/usage"]') && !document.querySelector('main').textContent.includes('Stopped: Codex')`), `${where}: Codex's limit has Claude's Retry, when the limit ends, and a link to buy more`);
  await iphone.js(`${limitBox}?.querySelector('.err-box-acts button')?.click()`);
  let resumed = false;
  for (let i = 0; shown && i < 60 && !resumed; i++) {
    resumed = await iphone.js<boolean>(`document.querySelector('main')?.textContent.includes('Done: Retry') && !!${limitBox} && !${limitBox}.querySelector('button')`);
    if (!resumed) await sleep(100);
  }
  check(resumed, `${where}: Retry gets an answer from Codex and leaves the earlier error`);
}
const sent = (url: string, body: Json) => iphone.js<Json>(`fetch('${url}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then(r => r.json())`);
const limited = await sent("/api/launch", { agent: "codex", prompt: "Now hit the usage limit" });
const guestIn = await sent(`/api/sessions/${QUAIL}/guests`, { agent: "codex", text: "Now hit the usage limit" });
const talk = await sent("/api/talks", { text: "Now hit the usage limit" });
const inTalk = await sent(`/api/talks/${talk.id}/send`, { mid: talk.mid, agent: "codex" });
check(limited.ok && guestIn.ok && inTalk.ok, "Codex starts three threads that hit the limit: its own, a guest's in Claude's, and one in a thread of yours");
let stopped: Json[] = [];
for (let i = 0; i < 60 && stopped.length < 3; i++) {
  const { sessions } = await stateOf((p) => iphone.js<Json>(`fetch(${JSON.stringify(p)}).then((r) => r.json())`));
  stopped = sessions.filter((x: Json) => x.agent === "codex" && x.prompt === "Now hit the usage limit");
  if (stopped.length < 3) await sleep(100);
}
const hostOf = (x: Json): string | undefined => x.guest_of?.id || x.guest_of;
await codexLimited("its own thread", stopped.find((x) => !hostOf(x))?.id);
await codexLimited("a guest's tab", QUAIL, stopped.find((x) => hostOf(x) === QUAIL)?.id);
await codexLimited("a thread of yours", talk.id);

/* ---------- an agent's fallbacks ---------- */
const fbk = (what: string) => `document.querySelector('.fbk-card')${what}`;
const kept = async () => (await stateOf((p) => iphone.js<Json>(`fetch(${JSON.stringify(p)}).then((r) => r.json())`))).agents.find((a: Json) => a.id === "claude")?.fallbacks;
async function keeps(ok: (f: Json) => boolean): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    if (ok((await kept()) || { list: [] })) return true;
    await sleep(100);
  }
  return false;
}
// The machine keeps a change before the page has drawn it, and the next press needs its row.
const fbkRows = async (n: number) => {
  for (let i = 0; i < 40 && (await iphone.js<number>(`document.querySelectorAll('.fbk-card .fbk-row').length`)) !== n; i++) await sleep(100);
};
await iphone.load(`${BASE}/#/agents/claude/about`);
check(await iphone.js<boolean>(`${fbk("?.textContent.includes('No fallbacks yet.')")} && !${fbk(".querySelector('[role=\"switch\"]')")}`), "an agent's profile has its Fallbacks card, empty and with no switch");
for (const [n, id] of ["codex", "claude"].entries()) {
  await iphone.js(`${fbk(".querySelector('.fbk-add button').click()")}`);
  await iphone.js(`[...document.querySelectorAll('.fbk-add [data-pk-value="${id}"]')][0]?.click()`);
  check(await keeps((f) => f.list.length === n + 1 && f.list[n].agent === id && (id !== "claude" || !!f.list[n].model)), id === "claude" ? "the agent itself is one on another model" : "Codex goes on the list, and the machine keeps it");
}
await fbkRows(2);
check(await iphone.js<boolean>(`${fbk(".querySelector('[role=\"switch\"]')?.checked")} === true && document.documentElement.scrollWidth <= innerWidth`), "Switch automatically is on from the first one, and the card fits a phone");
await iphone.js(`${fbk(".querySelectorAll('.fbk-grip')[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))")}`);
check(await keeps((f) => f.list[0]?.agent === "claude" && f.list[1]?.agent === "codex"), "the grip's arrow keys reorder them");
await iphone.js(`${fbk(".querySelector('[role=\"switch\"]').click()")}`);
check(await keeps((f) => f.auto === false), "the switch turns switching by itself off");
for (let left = 1; left >= 0; left--) {
  await iphone.js(`${fbk(".querySelector('.fbk-row .icon-btn').click()")}`);
  check(await keeps((f) => f.list.length === left), `Remove leaves ${left}`);
  await fbkRows(left);
}

/* ---------- mobile feed composer: corner FAB + bottom sheet ---------- */
await desktop.load(`${BASE}/`);
await iphone.load(`${BASE}/`);
const desktopInline = await desktop.js<boolean>(`!!document.querySelector('.compose--rail:not(.compose--sheet)') && !document.querySelector('[data-compose-fab]')`);
const mobileFabState = await iphone.js<{ fab: boolean; inline: boolean; gapBelowHeader: number }>(`(() => {
  const top = (document.querySelector('.install-banner') || document.querySelector('.top'))?.getBoundingClientRect().bottom ?? 0;
  const head = document.querySelector('.list-head')?.getBoundingClientRect().top ?? 999;
  return {
    fab: !!document.querySelector('[data-compose-fab]'),
    inline: !!document.querySelector('.compose--rail'),
    gapBelowHeader: Math.round(head - top),
  };
})()`);
check(desktopInline, "desktop keeps the inline feed composer with no FAB");
check(mobileFabState.fab && !mobileFabState.inline && mobileFabState.gapBelowHeader <= 30, `phone hides the inline feed composer behind a FAB so the feed starts right below the header (fab: ${mobileFabState.fab}, inline: ${mobileFabState.inline}, gap: ${mobileFabState.gapBelowHeader}px)`);
// iOS scrolls the page under the sheet to make room for its keyboard, and leaves it there once the keyboard goes.
const feedAt = await iphone.js<number>(`(scrollTo(0, 240), scrollY)`);
await iphone.click("[data-compose-fab]");
await sleep(150);
const sheetOpened = await iphone.js<{ open: boolean; focused: boolean; boxWidth: number; chipsTop: boolean; oneLine: boolean; apronCovers: boolean }>(`(() => {
  const sheet = document.querySelector('.compose--sheet[role="dialog"]');
  const apron = document.querySelector('.compose-sheet-apron');
  const sr = sheet?.getBoundingClientRect();
  const ar = apron?.getBoundingClientRect();
  return {
    open: !!sheet,
    focused: document.activeElement === document.querySelector('.compose--sheet ab-box'),
    boxWidth: Math.round(document.querySelector('.compose--sheet ab-box')?.getBoundingClientRect().width ?? 0),
    chipsTop: !!document.querySelector('.compose--sheet .compose-sheet-head .launch-opts > [data-pk$=":agent"]:first-child') && document.querySelectorAll('.compose--sheet .launch-opts').length === 1,
    oneLine: (() => { const row = document.querySelector('.compose--sheet .launch-opts'); const mids = [...row.children].map((c) => { const r = c.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 2); }); return Math.max(...mids) - Math.min(...mids) <= 1 && getComputedStyle(row).overflowX === 'auto'; })(),
    apronCovers: !!sr && !!ar && getComputedStyle(apron).position === 'absolute' && ar.top > sr.top && ar.top < sr.bottom && ar.bottom >= sr.bottom + 100,
  };
})()`);
check(sheetOpened.open && sheetOpened.focused && sheetOpened.boxWidth > 300 && sheetOpened.chipsTop && sheetOpened.oneLine && sheetOpened.apronCovers, `tapping the FAB opens and focuses a full-width bottom sheet with the settings chip and the workspace on top, on one line that scrolls sideways, and a document-layer apron below it (${JSON.stringify(sheetOpened)})`);
// The panel fits over a phone's keyboard. Back in the Agent list, where the presets are, returns to the panel, with the
// keyboard still up.
await iphone.click('.compose--sheet [data-pk$=":agent"] > button');
const phonePanel = await iphone.js<{ fits: boolean; lines: string }>(`(() => { const m = document.querySelector('.compose--sheet .run-menu'), l = m.querySelector('.fb-list'), r = m.getBoundingClientRect(); return { fits: l.scrollHeight <= l.clientHeight + 1 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, lines: [...m.querySelectorAll('[data-set]')].map((e) => e.dataset.set).join() }; })()`);
check(phonePanel.fits && phonePanel.lines === "agent,model,effort,mode,page", `the sheet's panel shows every setting at once (${JSON.stringify(phonePanel)})`);
await iphone.click('.compose--sheet .run-menu [data-set="agent"]');
const backThere = await iphone.js<boolean>(`!!document.querySelector('.compose--sheet .pk-menu [data-pk-back]') && !!document.querySelector('.compose--sheet .pk-menu [data-pk-value="preset:gannet"]')`);
await iphone.click('.compose--sheet .pk-menu [data-pk-back]');
await sleep(80);
const backed = await iphone.js<{ panel: boolean; sheet: boolean; editor: boolean }>(`({ panel: !!document.querySelector('.compose--sheet .run-menu'), sheet: !!document.querySelector('.compose--sheet'), editor: document.activeElement === document.querySelector('.compose--sheet ab-box') })`);
check(backThere && backed.panel && backed.sheet && backed.editor, `the Agent list has the presets, and Back at its head, which returns to the panel with the box still focused (${JSON.stringify({ backThere, ...backed })})`);
await shutPanel(iphone);
await iphone.type(".compose--sheet [contenteditable]", "Draft saved across close");
await iphone.js(`scrollTo(0, ${feedAt} + 400)`);
await iphone.click(".compose-sheet-close");
await sleep(120);
const draftKept = await iphone.js<boolean>(`!document.querySelector('.compose--sheet') && !!document.querySelector('[data-compose-fab].has-draft')`);
check(draftKept, "closing the sheet keeps the typed draft and marks the FAB");
const feedBack = await iphone.js<number>(`scrollY`);
check(feedAt > 0 && feedBack === feedAt, `closing the sheet puts the page back where it was before the keyboard moved it (${feedAt}px, now ${feedBack}px)`);

// Enough groups that the sheet's Where it goes menu, and the feed's, get a box to find one in.
await iphone.js(`Promise.all(["Atlas", "Beacon", "Cobalt", "Delta", "Ember", "Flint", "Grove"].map((name) => fetch("/api/groups", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) })))`);
await sleep(600);
await iphone.click("[data-compose-fab]");
await sleep(120);
await iphone.click('.compose--sheet [data-pk$=":agent"] > button');
await iphone.click('.compose--sheet .run-menu [data-set="page"]');
const whereFind = await iphone.js<{ focused: boolean; placeholder: string }>(`(() => {
  const q = document.querySelector('.compose--sheet .pk-menu [data-pk-q]');
  return { focused: !!q && document.activeElement === q, placeholder: q?.getAttribute('placeholder') || '' };
})()`);
check(whereFind.focused && whereFind.placeholder === "Find a page or group", `a sheet menu with a find box puts the cursor in it as it opens (${JSON.stringify(whereFind)})`);
await iphone.cdp("Input.insertText", { text: "cobalt" });
await iphone.click('.compose--sheet .pk-menu [data-pk-value^="group:"]:not([hidden])');
const wherePicked = await iphone.js<{ editor: boolean; chip: string }>(`({ editor: document.activeElement === document.querySelector('.compose--sheet ab-box'), chip: document.querySelector('.compose--sheet [data-pk$=":page"] > button')?.getAttribute('aria-label') || '' })`);
check(wherePicked.editor && wherePicked.chip === "Post to: Cobalt", `picking from it puts the cursor back in the message box (${JSON.stringify(wherePicked)})`);
await iphone.click('.compose--sheet [data-pk$=":page"] > button');
await iphone.click('.compose--sheet .pk-menu [data-pk-value=""]');
const whereGone = await iphone.js<boolean>(`!document.querySelector('.compose--sheet [data-pk$=":page"]')`);
check(whereGone, "back on the feed, the sheet has no chip for where the thread goes");
const modeMenuFits = (await iphone.click('.compose--sheet [data-pk$=":agent"] > button')) && await iphone.js<boolean>(`(() => {
  const m = document.querySelector('.pk-menu');
  if (!m) return false;
  const r = m.getBoundingClientRect();
  const keptFocus = document.activeElement === document.querySelector('.compose--sheet ab-box');
  return keptFocus && r.top >= 0 && r.bottom <= innerHeight && r.width > 120;
})()`);
check(modeMenuFits, "picker menus opened inside the bottom sheet stay inside the viewport and keep focus in the editor");
await iphone.click('.run-menu [data-set="mode"] [data-pk-value="plan"]');
await iphone.click('.run-menu [data-set="mode"] [data-pk-value="auto"]');
await sleep(80);
const focusAfterPick = await iphone.js<boolean>(`document.activeElement === document.querySelector('.compose--sheet ab-box')`);
check(focusAfterPick, "picking an option in the bottom sheet keeps focus in the editor so the virtual keyboard stays up");
await shutPanel(iphone);
// Its machine can take up to a minute to answer: the sheet closes as soon as the message is on its way.
await iphone.js(`(() => {
  const was = window.fetch;
  window.__holdLaunch = new Promise((go) => (window.__letLaunch = go));
  window.fetch = function (url, opts) {
    return String(url).includes("/api/launch") ? window.__holdLaunch.then(() => was.call(this, url, opts)) : was.call(this, url, opts);
  };
})()`);
await iphone.click(".compose--sheet [data-start]");
const closedWhileSending = await iphone.js<boolean>(`!document.querySelector('.compose--sheet') && !!document.querySelector('[data-compose-fab]')`);
check(closedWhileSending, "the bottom sheet closes as soon as Start is tapped, before the launch answers");
await iphone.js(`window.__letLaunch()`);
let sheetClosedAfterSend = false;
for (let i = 0; i < 30 && !sheetClosedAfterSend; i++) {
  sheetClosedAfterSend = await iphone.js<boolean>(`!document.querySelector('.compose--sheet') && !!document.querySelector('[data-compose-fab]:not(.has-draft)')`);
  if (!sheetClosedAfterSend) await sleep(100);
}
check(sheetClosedAfterSend, "starting a thread from the bottom sheet launches it and closes the sheet");

// A tap on one of the feed's filters puts the cursor in its find box, and the page doesn't move for it: a card on the
// screen stays where it was (scrollY alone can change under it, as the thread just started lands above). On a tablet:
// a phone's filters are in a sheet.
const cardTop = `(() => {
  const a = [...document.querySelectorAll('.posts article[data-thread]')].find((x) => x.getBoundingClientRect().top > 150);
  return a ? { id: a.getAttribute('data-thread'), top: Math.round(a.getBoundingClientRect().top) } : null;
})()`;
// That thread is on the feed first: landing between the two looks, it moves the card by the part of a pixel that
// Chrome's scroll anchoring leaves (167.56px in, scrolled by 167).
for (let i = 0; i < 50 && !(await iphone.js<boolean>(`[...document.querySelectorAll('.posts > .post')].some((el) => el.textContent.includes('Draft saved across close'))`)); i++) await sleep(100);
await iphone.cdp("Emulation.setDeviceMetricsOverride", { width: 768, height: 844, deviceScaleFactor: 3, mobile: true });
await sleep(600);
const feedFind = await iphone.js<{ x: number; y: number; card: { id: string; top: number } | null }>(`(() => {
  scrollTo(0, 500);
  const r = document.querySelector('.list-head [data-fb="page"] .fb-opt').getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, card: ${cardTop} };
})()`);
for (const type of ["mousePressed", "mouseReleased"]) await iphone.cdp("Input.dispatchMouseEvent", { type, x: feedFind.x, y: feedFind.y, button: "left", clickCount: 1 });
await sleep(150);
const feedFound = await iphone.js<{ focused: boolean; top: number | null }>(`({ focused: !!document.activeElement?.matches('.fb-menu .fb-find input'), top: document.querySelector('.posts article[data-thread="${feedFind.card?.id}"]') ? Math.round(document.querySelector('.posts article[data-thread="${feedFind.card?.id}"]').getBoundingClientRect().top) : null })`);
check(feedFound.focused && !!feedFind.card && feedFound.top === feedFind.card.top, `tapping a feed filter focuses its find box without moving the page (${JSON.stringify({ ...feedFound, was: feedFind.card })})`);
await iphone.js(`document.activeElement?.blur(); document.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); scrollTo(0, 0)`);
await iphone.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });

/* ---------- a phone's bar, its menu, what needs you, and its filters ---------- */
// You, the wordmark in the middle and search: one button on each side. Your picture opens the menu, with the rows the
// feed's right column has on a wider screen, and Esc shuts it.
const phoneHas = async (test: string) => {
  for (let i = 0; i < 40; i++) {
    if (await iphone.js<boolean>(`!!(${test})`)) return true;
    await sleep(100);
  }
  return false;
};
const esc = () => iphone.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
await iphone.load(`${BASE}/#/`);
for (const width of [320, 390, 430, 768]) {
  await iphone.cdp("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 3, mobile: true });
  await sleep(150);
  const bar = await iphone.js<{ off: number; left: number; right: number }>(`(() => {
    const seen = (q) => [...document.querySelectorAll(q)].filter((b) => b.getBoundingClientRect().width).length;
    const r = document.querySelector('.top .wordmark').getBoundingClientRect();
    return { off: Math.round(Math.abs((r.left + r.right) / 2 - innerWidth / 2)), left: seen('.top-left button, .top-left a'), right: seen('.top-right button, .top-right a') };
  })()`);
  check(bar.off <= 1 && bar.left === 1 && bar.right === 1, `at ${width}px the wordmark is in the middle of the bar, with one button on each side (${JSON.stringify(bar)})`);
}
await iphone.cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
await iphone.click(".top-you");
await phoneHas(`document.body.classList.contains('drawer-left')`);
const phoneMenu = await iphone.js<string[]>(`[...document.querySelectorAll('.drawer--left .nav--top > li')].map((li) => (li.querySelector('a, button')?.textContent || '').replace(/\\d+$/, '').trim())`);
await esc();
const menuShut = await phoneHas(`!document.body.classList.contains('drawer-left')`);
await sleep(300); // out of the pill's way
check(["Feed", "Tasks", "Groups", "Machines", "Agents", "Flows"].every((x) => phoneMenu.includes(x)) && !phoneMenu.includes("Routines") && menuShut, `the phone menu includes Flows in place of Routines, and Esc closes the menu (${phoneMenu.join(", ")})`);

// iOS 27 can miss that its keyboard closed, and went on keeping room for one: a swipe up took the bar off the top and the
// pill and the pencil to the middle of the screen (web/lib/keyboard-gone.ts). A finger on the page has a box get and
// lose the focus, which clears it; not while a box has the keyboard, nor while Safari's Find on Page does.
const roomKept = await iphone.js<{ told: string[]; cleared: boolean; left: number; typing: string[]; finding: string[]; none: string[] }>(`(async () => {
  const real = Object.getOwnPropertyDescriptor(VisualViewport.prototype, 'height'), vv = visualViewport;
  let room = 0, heard = [];
  Object.defineProperty(vv, 'height', { get: () => real.get.call(vv) - room, configurable: true });
  const on = (e) => { heard.push(e.type + ' ' + e.target.tagName); if (e.type === 'focusout') room = 0; };
  for (const t of ['focusin', 'focusout']) document.addEventListener(t, on);
  const touch = (focus, kept) => { heard = []; room = kept; document.hasFocus = () => focus; for (const t of ['touchstart', 'touchend']) document.body.dispatchEvent(new Event(t, { bubbles: true })); return [...heard]; };
  document.activeElement?.blur();
  await new Promise((r) => setTimeout(r, 900));
  const boxes = document.querySelectorAll('input').length;
  const none = touch(true, 0), finding = touch(false, 347), told = touch(true, 347), cleared = room === 0;
  const left = document.querySelectorAll('input').length - boxes;
  const box = document.body.appendChild(document.createElement('textarea'));
  box.focus();
  await new Promise((r) => setTimeout(r, 900));
  const typing = touch(true, 347);
  for (const t of ['focusin', 'focusout']) document.removeEventListener(t, on);
  box.remove();
  delete vv.height;
  delete document.hasFocus;
  return { told, cleared, left, typing, finding, none };
})()`);
check(JSON.stringify(roomKept) === JSON.stringify({ told: ["focusin INPUT", "focusout INPUT"], cleared: true, left: 0, typing: [], finding: [], none: [] }), `on an iPhone that keeps room for a keyboard that closed, a touch clears it, and nothing else does (${JSON.stringify(roomKept)})`);

// What needs you: a pill with how many, on the feed alone; its sheet lists as many, and one opens its thread.
const pill = await iphone.js<{ says: string; clear: boolean }>(`(() => {
  const p = document.querySelector('.needs-pill'), a = p?.getBoundingClientRect(), b = document.querySelector('[data-compose-fab]')?.getBoundingClientRect();
  return { says: p?.textContent || '', clear: !!a && !!b && a.right < b.left };
})()`);
await iphone.click(".needs-pill");
await phoneHas(`document.querySelector('.sheet .rail-need-row')`);
const needRows = await iphone.js<number>(`document.querySelectorAll('.sheet .rail-need-row').length`);
check(pill.clear && needRows > 1 && pill.says === `${needRows} need you`, `the feed's pill says how many need you, beside the pencil, and its sheet lists them all (${JSON.stringify({ ...pill, needRows })})`);
await esc();
const needsShut = await phoneHas(`!document.querySelector('.sheet')`);
await iphone.click(".needs-pill");
await iphone.click('.sheet .rail-need-row[href^="#/threads/"], .sheet a.rail-need-row');
const needOpens = await phoneHas(`!document.querySelector('.sheet') && /^#\\/threads\\//.test(location.hash)`);
check(needsShut && needOpens, `Esc shuts the sheet, and one of its rows opens its thread and shuts it too (${JSON.stringify({ needsShut, needOpens })})`);

// A thread's bar: Back, its agent and how it's doing, and ▥. Back goes past the thread's own tabs, to where the feed was;
// a thread opened from its address goes back to the feed.
await iphone.load(`${BASE}/#/`);
const FINCH = "finch-0000-4000-8000-demo-finch";
// A real tap on its card: with 50 pages behind it, Chrome drops the oldest nobody touched, and Back would miss the feed.
const watch = `.posts article[data-thread="${FINCH}"] .post-acts a[href^="#/threads/"]`;
const feedWas = await iphone.js<number>(`(document.querySelector(${JSON.stringify(watch)}).scrollIntoView({ block: 'center' }), Math.round(scrollY))`);
await iphone.click(watch);
await phoneHas(`document.querySelector('.top-thread')`);
const threadBar = await iphone.js<{ says: string; logo: boolean; crumbs: boolean }>(`({ says: document.querySelector('.top-thread')?.innerText.replace(/\\s+/g, ' ') || '', logo: !!document.querySelector('.top .wordmark'), crumbs: !!document.querySelector('.crumbs')?.getBoundingClientRect().height })`);
await iphone.js(`location.hash = '#/threads/${FINCH}?messages=all'`);
await sleep(400);
await iphone.click(".top-back");
const backAtFeed = await phoneHas(`/^#\\/(\\?|$)/.test(location.hash || '#/') && Math.abs(scrollY - ${feedWas}) < 60`);
check(threadBar.says.startsWith("Claude finch") && /Working|Needs you/.test(threadBar.says) && !threadBar.logo && !threadBar.crumbs && feedWas > 100 && backAtFeed, `a thread's bar has its agent and how it's doing in place of the wordmark and breadcrumbs, and Back goes to the feed where it was (${JSON.stringify({ ...threadBar, backAtFeed, feedWas, y: await iphone.js(`scrollY`) })})`);
await iphone.load(`${BASE}/#/threads/${FINCH}`);
await iphone.click(".top-back");
check(await phoneHas(`/^#\\/(\\?|$)/.test(location.hash || '#/') && document.querySelector('.posts article')`), "Back on a thread opened from its address goes to the feed");

// Its cards: one line of chips, with the rest behind how many there are; all of a card's buttons on one line.
const short = await iphone.js<{ lines: number; says: string; acts: number } | null>(`(() => {
  const a = document.querySelector('.posts article[data-thread="${FINCH}"]');
  const tops = (q) => new Set([...a.querySelectorAll(q)].filter((e) => e.getBoundingClientRect().height).map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2))).size;
  return a && { lines: tops('.post-meta > *'), says: a.querySelector('.pm-more')?.textContent || '', acts: tops('.post-acts > *') };
})()`);
await iphone.click(`.posts article[data-thread="${FINCH}"] .pm-more`);
const chips = await iphone.js<number>(`document.querySelectorAll('.posts article[data-thread="${FINCH}"] .post-meta > :is(.chip, .put-in)').length`);
check(short?.lines === 1 && short.acts === 1 && /^\+[1-9]/.test(short.says) && chips > Number(short.says.slice(1)), `a card's chips are on one line, its buttons too, and +N shows the rest (${JSON.stringify({ ...short, chips })})`);

// Filter: every menu of the list but its mode's, in a sheet; a pick shuts it and shows on the button, whose × clears it.
const pickIn = async (menu: string, row: string) => {
  await iphone.click(".fb-filter .fb-opt");
  await iphone.click(`.sheet [data-fs="${menu}"]`);
  await iphone.click(`.sheet ${row}`);
  return phoneHas(`!document.querySelector('.sheet')`);
};
const filterBar = await iphone.js<number>(`document.querySelectorAll('.list-head .fb-f').length`);
const statusShut = await pickIn("status", ".fb-row:nth-child(3)");
const one = await iphone.js<string>(`document.querySelector('.fb-filter')?.textContent || ''`);
await pickIn("agent", ".fb-row:nth-child(1) .fb-nm");
const two = await iphone.js<string>(`document.querySelector('.fb-filter')?.textContent || ''`);
await iphone.click(".fb-filter .fb-x");
const cleared = await phoneHas(`document.querySelector('.fb-filter')?.textContent === 'Filter' && !/status|agent/.test(location.hash)`);
check(filterBar === 1 && statusShut && one.startsWith("Running") && two === "2 filters" && cleared, `the list's filters are one button, which says the one picked, or how many, and clears them (${JSON.stringify({ filterBar, statusShut, one, two, cleared })})`);

/* ---------- a page's threads on a phone: their box opens the feed's sheet ---------- */
// A box to type in inside the bar's own sheet went off screen once the keyboard came up, leaving the bar blank above it.
await iphone.load(`${BASE}/#/pages/${RELIABILITY}/threads`);
const barBox = await iphone.js<{ box: boolean; editor: boolean; fab: boolean }>(`({ box: !!document.querySelector('.pg-bar .bar-foot [data-compose-open]'), editor: !!document.querySelector('.pg-bar ab-box'), fab: !!document.querySelector('[data-compose-fab]') })`);
check(barBox.box && !barBox.editor && !barBox.fab, `a page's threads on a phone end in a box that opens the composer, with nothing to type in inside the bar and no FAB (${JSON.stringify(barBox)})`);
await iphone.click(".pg-bar [data-compose-open]");
await sleep(150);
const barSheet = await iphone.js<{ open: boolean; focused: boolean; over: boolean; ph: string }>(`(() => {
  const sheet = document.querySelector('.compose--sheet[role="dialog"]');
  const box = document.querySelector('.compose--sheet ab-box');
  return { open: !!sheet, focused: !!box && document.activeElement === box, over: !!sheet && +getComputedStyle(sheet).zIndex > +getComputedStyle(document.querySelector('.pg-bar')).zIndex, ph: box?.getAttribute('data-ph') || '' };
})()`);
check(barSheet.open && barSheet.focused && barSheet.over && barSheet.ph === "Ask about it, or @ a widget…", `tapping it opens the feed's bottom sheet over the bar, its box focused and asking about the page (${JSON.stringify(barSheet)})`);
await iphone.click('.compose--sheet [data-pk$=":agent"] > button');
await iphone.click('.compose--sheet .run-menu [data-set="agent"]');
await iphone.click('.compose--sheet .who-list [data-pk-value="preset:gannet"]');
check(await iphone.js<boolean>(`document.querySelector('.compose--sheet [data-pk$=":agent"] > button')?.getAttribute('aria-label').startsWith('gannet: ') && document.activeElement === document.querySelector('.compose--sheet ab-box') && !document.querySelector('.compose--sheet [data-pk$=":page"]')`), "a preset picked in the page's sheet returns the focus to the page draft");
await iphone.type(".compose--sheet [contenteditable]", "Which panel is slowest?");
await iphone.click(".compose-sheet-close");
await sleep(120);
const barDraft = await iphone.js<{ sheet: boolean; said: string }>(`({ sheet: !!document.querySelector('.compose--sheet'), said: document.querySelector('.pg-bar [data-compose-open]')?.textContent?.trim() || '' })`);
check(!barDraft.sheet && barDraft.said === "Which panel is slowest?", `closed, the bar's box shows what's written so far (${JSON.stringify(barDraft)})`);

/* ---------- feed sort selector & filter persistence ---------- */
await desktop.load(`${BASE}/#/`);
const orderOf = () => desktop.js<string[]>(`[...document.querySelectorAll('.posts article[data-thread]')].map((el) => el.getAttribute('data-thread') || '')`);
const startedOrder = await orderOf();
const sortOpened = await desktop.click('.fb-sort .fb-opt');
const sortLabels = await desktop.js<string[]>(`[...document.querySelectorAll('.fb-sort .fb-row .fb-nm')].map((el) => el.textContent?.trim() || '')`);
check(sortOpened && JSON.stringify(sortLabels) === JSON.stringify(["Newly started", "Latest activity", "Needs you first", "Oldest first"]), `feed sort selector lists all four orders (${JSON.stringify(sortLabels)})`);
const pickedOldest = await desktop.click('.fb-sort .fb-row:nth-child(4)');
let oldestOrder: string[] = [];
for (let i = 0; i < 40; i++) {
  oldestOrder = await orderOf();
  if (oldestOrder.length > 1 && JSON.stringify(oldestOrder) !== JSON.stringify(startedOrder)) break;
  await sleep(100);
}
const sortState = await desktop.js<{ hash: string; pref: string | null; label: string }>(`({ hash: location.hash, pref: localStorage.getItem('agentbook.feedSort'), label: document.querySelector('.fb-sort .fb-opt')?.textContent?.trim() || '' })`);
check(pickedOldest && sortState.hash.includes("sort=oldest") && sortState.pref === "oldest" && sortState.label === "Oldest" && oldestOrder.length > 1 && JSON.stringify(oldestOrder) !== JSON.stringify(startedOrder), `picking Oldest updates the URL, preference, label and feed order (${JSON.stringify({ ...sortState, startedOrder: startedOrder.slice(0, 3), oldestOrder: oldestOrder.slice(0, 3) })})`);

// Pick agent, workspace, status, and compact view alongside sort, then reload bare #/ and verify everything survives.
const clickBar = async (menu: string, rowSel: string) => (await desktop.click(`.list-head > [data-fb="${menu}"] .fb-opt`)) && (await desktop.click(`.list-head > [data-fb="${menu}"] ${rowSel}`));
await clickBar("agent", '.fb-row:first-child');
await clickBar("workspace", '.fb-row:first-child');
await clickBar("status", '.fb-row:nth-child(3)'); // Running
// The app's mode, from its row (web/components/ModePicker.tsx).
const toMode = async (t: typeof desktop, mode: string, within = "") => (await t.click(`${within}.mp-now`)) && (await t.click(`${within}.mp-list [data-mode="${mode}"]`));
await toMode(desktop, "compact");
const beforeReload = await desktop.js<string>(`location.hash`);
await desktop.load(`${BASE}/#/`);
let afterReload = "";
for (let i = 0; i < 30; i++) {
  afterReload = await desktop.js<string>(`location.hash`);
  if (afterReload === beforeReload) break;
  await sleep(100);
}
const keptView = await desktop.js<string | null>(`localStorage.getItem('agentbook.feedView')`);
check(beforeReload.includes("agent=") && beforeReload.includes("workspace=") && beforeReload.includes("status=working") && beforeReload.includes("sort=oldest") && afterReload === beforeReload && keptView === "compact", `reloading bare #/ restores agent, workspace, status, sort and view (${JSON.stringify({ beforeReload, afterReload, keptView })})`);

await desktop.click('.fb-clear');
await desktop.load(`${BASE}/#/`);
let afterClear = "";
for (let i = 0; i < 30; i++) {
  afterClear = await desktop.js<string>(`location.hash`);
  if (afterClear.includes("sort=oldest")) break;
  await sleep(100);
}
check(!afterClear.includes("agent=") && !afterClear.includes("workspace=") && !afterClear.includes("status=") && afterClear.includes("sort=oldest"), `Clear all clears saved filters on reload while keeping sort (${afterClear})`);
await desktop.js(`localStorage.removeItem('agentbook.feedScope'); localStorage.removeItem('agentbook.feedFilter'); localStorage.removeItem('agentbook.feedSort'); localStorage.removeItem('agentbook.feedView');`);

// Board, from the Mode row: the feed's threads in four columns by status, the right column's room too, and no
// Status menu, whatever its address says (test/board-status-ui.ts has the rest).
await desktop.load(`${BASE}/#/`);
const boardPicked = await toMode(desktop, "board");
let board = { lanes: [] as string[], cards: 0, needs: 0, rail: true, view: "" as string | null };
for (let i = 0; i < 50; i++) {
  board = await desktop.js<typeof board>(`({ lanes: [...document.querySelectorAll('.fboard .board-col')].map((c) => c.getAttribute('data-board-lane') || ''), cards: document.querySelectorAll('.fboard .fcard[data-thread]').length, needs: document.querySelectorAll('.fboard [data-board-lane="needs"] .fcard').length, rail: !!document.querySelector('.feed-shell.is-board > .rail') && getComputedStyle(document.querySelector('.feed-shell.is-board > .rail')).display !== 'none', view: localStorage.getItem('agentbook.feedView') })`);
  if (board.cards > 1) break;
  await sleep(100);
}
check(boardPicked && board.view === "board" && board.lanes.join() === "todo,idle,running,needs,done" && board.cards > 1 && board.needs > 0 && !board.rail, `Board, picked from the Mode row, shows To do, then the feed's threads in Idle, Running, Needs you and Done, without the right column (${JSON.stringify(board)})`);
await desktop.load(`${BASE}/#/?status=working`);
let boardStatus = { lanes: 0, label: "", status: true };
for (let i = 0; i < 40; i++) {
  boardStatus = await desktop.js<typeof boardStatus>(`({ lanes: document.querySelectorAll('.fboard .board-col').length, status: !!document.querySelector('.list-head [data-fb="status"]'), label: document.querySelector('.list-head .mp-now')?.innerText.replace(/\\s+/g, ' ').trim() || '' })`);
  if (boardStatus.lanes && boardStatus.label) break;
  await sleep(100);
}
check(boardStatus.lanes === 5 && !boardStatus.status && boardStatus.label === "Board", `the Board has every column with a status in its address, and no Status menu (${JSON.stringify(boardStatus)})`);
await desktop.js(`localStorage.removeItem('agentbook.feedFilter')`);

// Workbench, from the Mode row: the feed's threads in a rail, one open in the middle; a row opens its thread, ↑ the one
// above it.
await desktop.load(`${BASE}/#/`);
const wbPicked = await toMode(desktop, "workbench");
let wb = { rows: [] as string[], title: "", view: "" as string | null };
for (let i = 0; i < 50; i++) {
  wb = await desktop.js<typeof wb>(`({ rows: [...document.querySelectorAll('.wb-rail [data-wb-row]:not([data-wb-row^="launch:"])')].map((el) => el.getAttribute('data-wb-row') || ''), title: document.querySelector('.wb-mid .wb-title')?.textContent?.trim() || '', view: localStorage.getItem('agentbook.feedView') })`);
  if (wb.rows.length > 1 && wb.title) break;
  await sleep(100);
}
check(wbPicked && wb.view === "workbench" && wb.rows.length > 1 && !!wb.title, `Workbench, picked from the Mode row, lists the feed's threads in a rail and opens one (${JSON.stringify({ ...wb, rows: wb.rows.length })})`);
const wbOn = () => desktop.js<string>(`(localStorage.getItem('agentbook.wbOpen') || '') + '|' + (document.querySelector('.wb-rail [aria-current]')?.getAttribute('data-wb-row') || '')`);
const wbWait = async (want: string) => {
  let on = "";
  for (let i = 0; i < 40; i++) {
    on = await wbOn();
    if (on === want) break;
    await sleep(100);
  }
  return on;
};
await desktop.click(`.wb-rail [data-wb-row="${wb.rows[1]}"]`);
const wbClicked = await wbWait(`${wb.rows[1]}|${wb.rows[1]}`);
check(wbClicked === `${wb.rows[1]}|${wb.rows[1]}`, `a Workbench rail row opens its thread (${wbClicked})`);
await desktop.js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))`);
const wbUp = await wbWait(`${wb.rows[0]}|${wb.rows[0]}`);
check(wbUp === `${wb.rows[0]}|${wb.rows[0]}`, `↑ opens the Workbench row above (${wbUp})`);
// ▥ in the open thread's head hides the right sidebar and brings it back, and the page itself never scrolls.
const wbPane = () => desktop.js<{ side: boolean; scrolls: boolean }>(`({ side: !!document.querySelector('.wb-side'), scrolls: document.documentElement.scrollHeight > innerHeight + 1 })`);
const wbPaneWait = async (side: boolean) => {
  let p = await wbPane();
  for (let i = 0; i < 30 && p.side !== side; i++) {
    await sleep(100);
    p = await wbPane();
  }
  return p;
};
// It stays as another thread opens, whose head comes once it's loaded.
await waitFor(`!!document.querySelector('.wb-acts button[aria-label="Sidebar"]')`);
const wbShown = await wbPaneWait(true);
await desktop.click('.wb-acts button[aria-label="Sidebar"]');
const wbHidden = await wbPaneWait(false);
await desktop.click('.wb-acts button[aria-label="Sidebar"]');
const wbBack = await wbPaneWait(true);
check(wbShown.side && !wbHidden.side && wbBack.side && !wbShown.scrolls, `▥ hides the Workbench's sidebar and brings it back, and the page doesn't scroll (${JSON.stringify({ wbShown, wbHidden, wbBack })})`);
// As an IDE: the right sidebar has tabs (Details, Changes, Needs you), and nothing is at the window's left edge but the
// list; Details has About and the thread's assets; Changes lists the open thread's files, and a file opens in a tab
// beside the conversation's, with what changed in it; Needs you lists the threads that do, and one opens with the tab
// still on; the panel under the editor has its terminal (not docked under the conversation) and its steps; Preview is a
// tab.
const wbViews = await desktop.js<string[]>(`[...document.querySelectorAll('.wb-side [role="tab"][data-wb-view]')].map((el) => el.getAttribute('data-wb-view') || '')`);
const wbEdge = await desktop.js<string>(`document.elementFromPoint(6, innerHeight / 2)?.closest('.wb > *')?.className || ''`);
const wbUntil = async (expr: string, tries = 40) => {
  let v = "";
  for (let i = 0; i < tries && !v; i++) {
    v = await desktop.js<string>(expr);
    if (!v) await sleep(100);
  }
  return v;
};
const wbAssets = await wbUntil(`document.querySelector('.wb-pane--about [data-sec="wb-assets"]') ? 'assets' : ''`);
await desktop.click('.wb-side [data-wb-view="changes"]');
const wbList = await wbUntil(`document.querySelector('.wb-side [data-wb-file]') ? 'files' : document.querySelector('.wb-side .wb-chg .wb-note:not(:empty)') ? 'none' : ''`);
let wbFile = "none";
if (wbList === "files") {
  await desktop.click(".wb-side [data-wb-file]");
  wbFile = await wbUntil(`document.querySelector('.wb-etab.is-on[data-ed^="f:"]') && document.querySelector('.wb-etab[data-ed^="t:"]') && (document.querySelector('.wb-file table') || [...document.querySelectorAll('.wb-file .dv-wait')].some((e) => !/^Loading/.test(e.textContent))) ? 'tab' : ''`);
  await desktop.click('.wb-etab[data-ed^="t:"] .wb-etab-b');
}
await desktop.click('.wb-side [data-wb-view="needs"]');
const wbNeeds = await desktop.js<{ rows: string[]; badge: string }>(`({ rows: [...document.querySelectorAll('.wb-side [data-wb-row]')].map((el) => el.getAttribute('data-wb-row') || ''), badge: document.querySelector('.wb-side [data-wb-view="needs"] .wb-pn')?.textContent || '' })`);
const wbAsking = wbNeeds.rows.find((id) => id !== wb.rows[0]) || "";
await desktop.click(`.wb-side [data-wb-row="${wbAsking}"]`);
const wbAsked = await wbWait(`${wbAsking}|${wbAsking}`);
const wbStill = await wbUntil(`document.querySelector('.wb-side [data-wb-view="needs"][aria-selected="true"]') && document.querySelector('.wb-side [data-wb-row="${wbAsking}"][aria-current]') ? 'needs' : ''`);
check(wbNeeds.rows.length > 1 && wbNeeds.badge === String(wbNeeds.rows.length) && wbAsked === `${wbAsking}|${wbAsking}` && wbStill === "needs", `the sidebar's Needs you lists the threads that do, and one opens with the tab still on (${JSON.stringify({ rows: wbNeeds.rows.length, badge: wbNeeds.badge, wbAsked, wbStill })})`);
await desktop.click(`.wb-rail [data-wb-row="${wb.rows[0]}"]`);
await wbWait(`${wb.rows[0]}|${wb.rows[0]}`);
await desktop.click('.wb-side [data-wb-view="details"]');
// ▤ at the start of the head hides the list, and brings it back.
const wbListed = () => desktop.js<boolean>(`!!document.querySelector('.wb-railbox')?.offsetWidth`);
await wbUntil(`document.querySelector('.wb-acts') ? 'head' : ''`); // it comes with the thread, once it has loaded
await desktop.click('.wb-head [aria-label="Threads"]');
const wbAlone = (await wbUntil(`document.querySelector('.wb--nobar') ? 'hidden' : ''`)) && !(await wbListed());
await desktop.click('.wb-head [aria-label="Threads"]');
const wbAgain = (await wbUntil(`document.querySelector('.wb--nobar') ? '' : 'shown'`)) && (await wbListed());
check(!!wbAlone && !!wbAgain, `▤ hides the Workbench's list and brings it back (${JSON.stringify({ wbAlone, wbAgain })})`);
await desktop.click('.wb-acts button[aria-label="Panel"]');
const wbPtabs = (await wbUntil(`[...document.querySelectorAll('.wb-panel [data-wb-ptab]')].map((el) => el.getAttribute('data-wb-ptab')).join()`)).split(",");
const wbTerm = (await wbUntil(`document.querySelector('.wb-panel .term-pane') ? 'pane' : document.querySelector('.wb-panel .term-none [data-terminal]') ? 'button' : ''`)) + ((await desktop.js<boolean>(`!!document.querySelector('.term-dock')`)) ? "+dock" : "");
await desktop.click('.wb-panel [data-wb-ptab="steps"]');
const wbSteps = await wbUntil(`document.querySelector('.wb-pbody--steps') ? 'steps' : ''`);
await desktop.click('.wb-pacts button[aria-label="Close the panel"]');
await desktop.click('.wb-acts button[aria-label="Preview"]');
const wbPrev = await wbUntil(`document.querySelector('.wb-etab.is-on[data-ed^="p:"]') && (document.querySelector('.wb-pv [data-pv-frame]') ? 'frame' : document.querySelector('.wb-pv [data-pv-again]') ? 'none' : '')`, 50);
await desktop.click('.wb-etab[data-ed^="t:"] .wb-etab-b');
const wbBackToConvo = await wbUntil(`!document.querySelector('.wb-panel') && document.querySelector('.wb-etab.is-on[data-ed^="t:"]') && document.querySelector('.wb-mid #convo') ? 'convo' : ''`);
check(wbViews.join() === "details,changes,needs" && wbEdge.includes("wb-railbox") && wbAssets === "assets" && !!wbList && (wbFile === "tab" || wbList === "none") && wbPtabs.join() === "terminal,steps" && (wbTerm === "pane" || wbTerm === "button") && wbSteps === "steps" && !!wbPrev && wbBackToConvo === "convo", `the Workbench's sidebar has its tabs, Details with About and the assets, a file in a tab beside the conversation, its terminal and steps in the panel and its preview in a tab (${JSON.stringify({ wbViews, wbEdge, wbAssets, wbList, wbFile, wbPtabs, wbTerm, wbSteps, wbPrev, wbBackToConvo })})`);
// The open thread is in the address; a thread's address (⌘K, the bell, a link) opens it in the Workbench, and Back
// goes to the one before.
const wbHash = () => desktop.js<string>(`decodeURIComponent(location.hash)`);
const wbAddr = await wbHash();
await desktop.js(`location.hash = '#/threads/${wb.rows[2]}'`);
const wbLinked = await wbWait(`${wb.rows[2]}|${wb.rows[2]}`);
const wbLinkedHash = await wbHash();
await desktop.js(`history.back()`);
const wbBackTo = await wbWait(`${wb.rows[0]}|${wb.rows[0]}`);
check(wbAddr.includes(`open=${wb.rows[0]}`) && wbLinked === `${wb.rows[2]}|${wb.rows[2]}` && wbLinkedHash.startsWith("#/?") && wbLinkedHash.includes(`open=${wb.rows[2]}`) && wbBackTo === `${wb.rows[0]}|${wb.rows[0]}`, `the Workbench's open thread is in the address, a thread's address opens it there, and Back goes to the one before (${JSON.stringify({ wbAddr, wbLinked, wbLinkedHash, wbBackTo })})`);
// A rail row's Archive (shown on hover) archives its thread, and archiving the open one opens the row below it. The
// request is refused here, so the row comes back and the demo's threads stay as they are for what follows. Where nothing can point
// (hover: none, as headless Chrome on Linux says it is) it's always there: there's no hover to show it.
const wbArch = await desktop.js<{ hidden: boolean; sent: string }>(`(async () => {
  const box = document.querySelector('[data-wb-archive="${wb.rows[0]}"]');
  const hidden = !!box && (matchMedia('(hover: none)').matches || getComputedStyle(box).display === 'none');
  const real = window.fetch;
  let sent = '';
  window.fetch = async (u, o) => {
    if (!String(u).endsWith('/flag')) return real(u, o);
    sent = String(u) + ' ' + (o && o.body);
    return new Response('{"error":"Not in this test."}', { status: 409, headers: { 'content-type': 'application/json' } });
  };
  box?.click();
  for (let i = 0; i < 40 && !sent; i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 200));
  window.fetch = real;
  return { hidden, sent };
})()`);
const wbAfter = await wbWait(`${wb.rows[1]}|${wb.rows[1]}`);
check(wbArch.hidden && wbArch.sent === `/api/sessions/${encodeURIComponent(wb.rows[0])}/flag {"archived":true}` && wbAfter === `${wb.rows[1]}|${wb.rows[1]}`, `a Workbench row's Archive, hidden until you point at it, archives its thread and opens the row below (${JSON.stringify({ ...wbArch, wbAfter })})`);
// A thread started from its New thread opens there at once, while it starts (the launch is answered here, so the
// demo gets no new thread).
await desktop.click(".wb-newbtn");
await desktop.type(".wb-new [data-launch] [contenteditable]", "Tidy the README intro");
await desktop.js(`(() => {
  const was = window.fetch;
  window.fetch = function (url, opts) {
    if (String(url).includes("/api/launch")) {
      window.fetch = was;
      return Promise.resolve(new Response(JSON.stringify({ ok: true, lid: "wbtest" }), { headers: { "content-type": "application/json" } }));
    }
    return was.call(this, url, opts);
  };
})()`);
await desktop.click(".wb-new [data-start]");
let wbStarted = "";
for (let i = 0; i < 30 && !wbStarted.includes("launch"); i++) {
  wbStarted = await wbHash();
  if (!wbStarted.includes("launch")) await sleep(100);
}
const wbStartPane = await desktop.js<boolean>(`!document.querySelector('.wb-new') && !!document.querySelector('.wb-starting')`);
check(wbStarted.includes("open=launch:wbtest") && wbStartPane, `a thread started from the Workbench's New thread opens there while it starts (${JSON.stringify({ wbStarted, wbStartPane })})`);
// While it starts it shows as its thread will: your message first, where it is under it, and the right pane's About;
// then its thread opens in its place, with nothing moving or blinking (no "Loading…", nor a title it doesn't keep).
// The demo's stand-in Claude doesn't say hello, so the session's is sent here, as the one Claude named (next.txt).
{
  const demoHome = demoLog.match(/to stop; data in (\S+?)\)/)?.[1] || "";
  const sid = "wbstart0-0000-4000-8000-000000000001";
  fs.writeFileSync(path.join(demoHome, "fake-claude", "next.txt"), sid);
  const prompt = "Say what the dashy README's intro is for";
  const waitFor = async (ok: () => Promise<boolean>, ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await ok()) return true;
    return false;
  };
  // Started with Claude (the box's agent here is Antigravity, whose threads have no start to show), and opened by its
  // address, as the box does with what it started.
  const dashy = path.join(demoHome, "dev", "dashy");
  const launched = await desktop.js<Json>(`fetch('/api/launch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'claude', prompt: ${JSON.stringify(prompt)}, root: ${JSON.stringify(dashy)} }) }).then((r) => r.json())`);
  await desktop.js(`location.hash = '#/?open=launch:' + ${JSON.stringify(String(launched.lid || ""))}`);
  const startView = await waitFor(() => desktop.js<boolean>(`!!document.querySelector('.wb-chat .wb-starting .cmt-bub') && !!document.querySelector('.wb-side .wb-pane--about')`), 8000);
  const lid = String(launched.lid || "").split("~").pop();
  const starting = await desktop.js<{ bub: string; live: boolean; about: string; title: string }>(`({
    bub: document.querySelector('.wb-starting .cmt-bub')?.textContent || '',
    live: !!document.querySelector('.wb-starting .live'),
    about: [...document.querySelectorAll('.wb-side .kv dt')].map((e) => e.textContent).join(),
    title: document.querySelector('.wb-mid .wb-title')?.textContent || '',
  })`);
  // Each frame from here on: what the middle shows, how wide, where your message is, and its title.
  await desktop.js(`(() => {
    window.__wbFrames = [];
    const look = () => {
      const mid = document.querySelector('.wb > .wb-mid');
      const first = document.querySelector('.wb-chat .cmt');
      window.__wbFrames.push({ note: mid?.querySelector('.wb-note, .loading-scene')?.textContent || '', card: !!document.querySelector('.wb-mid .card.post'), w: mid ? Math.round(mid.getBoundingClientRect().width) : 0, top: first ? Math.round(first.getBoundingClientRect().top) : -1, title: document.querySelector('.wb-mid .wb-title')?.textContent || '', who: !!document.querySelector('.wb-head .wb-who'), hash: location.hash });
      if (window.__wbFrames.length < 2000) requestAnimationFrame(look);
    };
    look();
  })()`);
  const said = (p: string, body: unknown) => fetch(BASE + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<Json>);
  const hello = await said("/api/hello", { proc: "page-wbstart", label: "wagtail", agent: "Claude", kind: "claude-code", session_id: sid, cwd: dashy, root: dashy, host: "workstation01", pid: 4343, launch: lid });
  await said("/api/procs/page-wbstart/status", { state: "working" });
  const opened = await waitFor(async () => (await wbHash()).includes(`open=${hello.post}`) && desktop.js<boolean>(`!!document.querySelector('.wb-mid .wb-head .wb-acts')`), 8000);
  await sleep(600);
  await said("/api/procs/page-wbstart/messages", { from: "human", via: "terminal", text: prompt });
  const inConvo = await waitFor(() => desktop.js<boolean>(`!!document.querySelector('.wb-mid #convo .cmt')`), 8000);
  await sleep(300);
  const frames = await desktop.js<{ note: string; card: boolean; w: number; top: number; title: string; who: boolean; hash: string }[]>(`window.__wbFrames`);
  const odd = frames.filter((f) => f.note || f.card || f.w !== frames[0].w || f.top !== frames[0].top || f.title !== prompt || f.who);
  const about = await desktop.js<string>(`(() => { const dt = [...document.querySelectorAll('.wb-side .kv dt')].find((e) => e.textContent === 'Agent'); return dt?.nextElementSibling?.textContent || ''; })()`);
  check(startView && starting.bub.includes(prompt) && starting.live && starting.about.startsWith("Agent") && starting.title === prompt, `a thread starting in the Workbench shows your message, where it is, and its About, as its thread will (${JSON.stringify({ startView, starting })})`);
  check(opened && inConvo && frames.length > 20 && !odd.length, `and its thread opens in its place, with nothing moving, no "Loading…", and its title kept (${JSON.stringify({ opened, inConvo, frames: frames.length, odd: odd.slice(0, 3) })})`);
  check(/^Claude.*wagtail/.test(about), `its About names its agent and thread, which the top bar no longer does (${about})`);
  await said("/api/procs/page-wbstart/status", { state: "idle", turn: "end" });
}
// About has a thread's details first, its subthreads, then its pull requests under a heading of their own, a row
// each, without Link a pull request (on the thread's page).
{
  await desktop.js(`location.hash = '#/?open=finch-0000-4000-8000-demo-finch'`);
  await sleep(600);
  let order: { kids: string[]; head: string; rows: number; link: boolean } = { kids: [], head: "", rows: 0, link: true };
  for (let i = 0; i < 30 && !order.kids.includes("prs"); i++) {
    await sleep(100);
    order = await desktop.js<typeof order>(`({ kids: [...(document.querySelector('.wb-pane--about')?.children || [])].map((e) => e.matches('[data-prs-card]') ? 'prs' : e.matches('[data-subs-card]') ? 'subs' : e.querySelector('.kv') ? 'details' : e.className), head: document.querySelector('[data-prs-card] .rail-h')?.textContent.replace(/\\s+/g, ' ').trim() || '', rows: document.querySelectorAll('[data-prs-card] [data-pr-row]').length, link: !!document.querySelector('.wb-side [data-pk^="pr:"]') })`);
  }
  check(order.kids[0] === "details" && order.kids.indexOf("prs") === order.kids.indexOf("subs") + 1 && /^Pull requests \d/.test(order.head) && order.rows > 0 && !order.link, `the Workbench's About has its details, its subthreads, then its pull requests under their heading, a row each, and no Link a pull request (${JSON.stringify(order)})`);
}
// On the board, the thread a card opens has the same rows over its conversation, and not in its header as well.
{
  const rowsIn = (box: string) => desktop.js<string[]>(`[...document.querySelectorAll('${box} [data-pr-row]')].map((e) => e.textContent.replace(/\\s+/g, ' ').trim())`);
  const about = await rowsIn("[data-prs-card]");
  await desktop.js(`localStorage.setItem('agentbook.feedView', 'board')`);
  await desktop.load(`${BASE}/#/?open=finch-0000-4000-8000-demo-finch`);
  for (let i = 0; i < 100 && !(await desktop.js(`!!document.querySelector('[data-sec="board-prs"]')`)); i++) await sleep(100);
  await desktop.click('[data-sec="board-prs"]');
  let rows: string[] = [];
  for (let i = 0; i < 100 && rows.length < about.length; i++) {
    await sleep(100);
    rows = await rowsIn(".bmodal [data-board-prs]");
  }
  const again = await desktop.js<number>(`document.querySelectorAll('.bmodal-h .fcard-pr').length`);
  check(about.length > 0 && rows.join("|") === about.join("|") && !again, `a thread opened over the board lists its pull requests as the Workbench's About does (${JSON.stringify({ about, rows, again })})`);
  await desktop.js(`localStorage.setItem('agentbook.feedView', 'workbench')`);
  await desktop.load(`${BASE}/#/`);
}
// A subthread's pull requests show on its parent's About too, under its own, saying which subthread's. starling is a
// side thread of dunlin's (a Claude Desktop task); a pull request linked to it is on dunlin's About, and goes again.
{
  const SUBPR = "https://github.com/Acme-AI/platform/pull/16620";
  const link = (off: boolean) => desktop.js<number>(`fetch('/api/sessions/starling-0000-4000-8000-demo-starling/prs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: ${JSON.stringify(SUBPR)}${off ? ", off: true" : ""} }) }).then((r) => r.status)`);
  const linked = await link(false);
  await desktop.js(`location.hash = '#/?open=dunlin-0000-4000-8000-demo-dunlin'`);
  await sleep(600);
  const subPr = () => desktop.js<{ text: string; x: boolean }>(`(() => { const c = document.querySelector('[data-prs-card] [data-pr-row*="16620"]'); return { text: c ? c.textContent.replace(/\\s+/g, ' ').trim() : '', x: !!c?.querySelector('.prl-x') }; })()`);
  let seen = { text: "", x: false };
  for (let i = 0; i < 30 && !seen.text; i++) {
    await sleep(100);
    seen = await subPr();
  }
  check(linked === 200 && /from Claude starling/i.test(seen.text) && !seen.x, `a subthread's pull request shows on its parent's About in the Workbench, saying it's a subthread's, without unlinking there (${JSON.stringify({ linked, ...seen })})`);
  await link(true);
  // A guest's too, on the Workbench's About and on the thread's own page.
  const DUNLIN = "dunlin-0000-4000-8000-demo-dunlin";
  const GUESTPR = "https://github.com/Acme-AI/platform/pull/16621";
  const write = (path: string, body: unknown) => desktop.js<number>(`fetch(${JSON.stringify(path)}, { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
  const guestJoined = await write(`/api/sessions/${DUNLIN}/guests`, { thread: "th-live", text: "Please open the pull request" });
  const guestLinked = await write("/api/sessions/th-live/prs", { url: GUESTPR });
  const guestPr = async (sel: string) => {
    let text = "";
    for (let i = 0; i < 30 && !text; i++) {
      await sleep(100);
      text = await desktop.js<string>(`document.querySelector(${JSON.stringify(sel)})?.textContent.replace(/\\s+/g, ' ').trim() || ''`);
    }
    return text;
  };
  const onAbout = await guestPr('[data-prs-card] [data-pr-row*="16621"]');
  // A thread opens on its own page where the Workbench isn't the view picked.
  // Its pull requests start folded.
  await desktop.js(`localStorage.setItem('agentbook.feedView', 'cards'); localStorage.setItem('agentbook.threadSecs', '{"prs":true}')`);
  await desktop.load(`${BASE}/#/threads/${DUNLIN}`);
  const onPage = await guestPr('.thread-page [data-key=prs] [data-pr-row*="16621"]');
  check(guestJoined === 200 && guestLinked === 200 && / · from /.test(onAbout) && /#16621.* · from /.test(onPage), `a guest's pull request shows on its thread's About in the Workbench and on its page, saying whose (${JSON.stringify({ guestJoined, guestLinked, onAbout, onPage })})`);
  await write("/api/sessions/th-live/prs", { url: GUESTPR, off: true });
  await write(`/api/sessions/${DUNLIN}/guests`, { remove: "th-live" });
  await desktop.js(`localStorage.setItem('agentbook.feedView', 'workbench')`);
  await desktop.load(`${BASE}/#/?open=${DUNLIN}`);
}
// Its rail's workspaces are in name order, which their threads' comings and goings don't change; No workspace last.
{
  const names = await desktop.js<string[]>(`[...document.querySelectorAll('.wb-rail .wb-group .wb-gname')].map((e) => e.textContent.trim()).filter((n) => n !== 'Starting')`);
  const named = names.filter((n) => n !== "No workspace");
  const sorted = [...named].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }));
  check(named.length > 1 && named.join() === sorted.join() && (!names.includes("No workspace") || names.at(-1) === "No workspace"), `the Workbench's rail lists its workspaces by name, No workspace last (${JSON.stringify(names)})`);
}
// Group, by machine: yours by name (the demo's own, and the one its OpenClaw gateway is on), then the cloud's threads,
// then talks, which run on none; the same threads, and back to workspaces.
{
  const rail = () => desktop.js<{ names: string[]; rows: number; said: string }>(`({
    names: [...document.querySelectorAll('.wb-rail .wb-group .wb-gname')].map((e) => e.textContent.trim()).filter((n) => n !== 'Starting'),
    rows: document.querySelectorAll('.wb-rail [data-wb-row]:not([data-wb-row^="launch:"])').length,
    said: document.querySelector('.fb-group .fb-opt')?.textContent?.trim() || '',
  })`);
  const says = async (w: string) => {
    for (let i = 0; i < 50 && (await rail()).said !== w; i++) await sleep(100);
  };
  const was = await rail();
  await desktop.click(".fb-group .fb-opt");
  await desktop.click(".fb-group .fb-row:nth-child(3)");
  await says("By machine");
  const by = await rail();
  await desktop.click(".fb-group .fb-opt");
  await desktop.click(".fb-group .fb-row:nth-child(1)");
  await says("Group");
  const back = await rail();
  check(by.said === "By machine" && by.names.join() === "orchard,tower,Cloud,No machine" && by.rows === was.rows && back.names.join() === was.names.join(), `the Workbench's rail groups its threads by machine, and back by workspace (${JSON.stringify({ by, was: was.rows, back: back.said })})`);
}
// A thread started on a workspace's page stays there, where it shows while it starts: its Workbench, while that's the
// mode, has the box under New thread.
await desktop.open("#/people/demo/workspaces");
const wsHref = await desktop.js<string>(`document.querySelector('a[href^="#/workspaces/"]')?.getAttribute('href') || ''`);
await desktop.open(wsHref);
await desktop.click(".wb-newbtn");
await desktop.type("[data-launch] [contenteditable]", "Tidy the README intro");
await desktop.js(`(() => {
  const was = window.fetch;
  window.fetch = function (url, opts) {
    if (String(url).includes("/api/launch")) {
      window.fetch = was;
      return Promise.resolve(new Response(JSON.stringify({ ok: true, lid: "wstest" }), { headers: { "content-type": "application/json" } }));
    }
    return was.call(this, url, opts);
  };
})()`);
await desktop.click("[data-launch] [data-start]");
await sleep(500);
const wsStayed = await desktop.js<{ hash: string; wb: boolean; box: string }>(`({ hash: location.hash, wb: !!document.querySelector('.feed-shell--wb'), box: document.querySelector('[data-launch] [contenteditable]')?.textContent || '' })`);
check(!!wsHref && wsStayed.hash.startsWith(`${wsHref}?open=`) && wsStayed.hash.includes("wstest") && wsStayed.wb && !wsStayed.box, `a thread started in a workspace's Workbench stays on its page (${JSON.stringify({ wsHref, ...wsStayed })})`);
await desktop.js(`localStorage.removeItem('agentbook.feedView'); localStorage.removeItem('agentbook.wbOpen'); for (const k of ['wbSide', 'wbTabs', 'wbEd', 'wbPeek', 'wbView', 'wbBar', 'wbPanel']) localStorage.removeItem('agentbook.' + k);`);
// Chat, from the Mode row: the feed's threads in a list by what was last said in each, and one conversation beside it,
// with one box. The chips are the feed's filters, so picking one narrows the address; a thread's address opens it
// there, and Esc shuts it.
const chatSeen = (t: typeof desktop) =>
  t.js<{ view: string | null; hash: string; chips: string[]; on: string; rows: string[]; names: string[]; says: string[]; times: string[]; list: boolean; thread: string; where: string; fresh: boolean; boxes: number; work: string[]; scrolls: boolean }>(`({
  view: localStorage.getItem('agentbook.feedView'),
  hash: location.hash,
  chips: [...document.querySelectorAll('[data-chat-place]')].map((el) => el.getAttribute('data-chat-place') || ''),
  on: document.querySelector('[data-chat-place][aria-pressed=true]')?.getAttribute('data-chat-place') || '',
  rows: [...document.querySelectorAll('[data-chat-thread]')].map((el) => el.getAttribute('data-chat-thread') || ''),
  names: [...document.querySelectorAll('[data-chat-thread] b')].map((el) => el.textContent?.trim() || ''),
  says: [...document.querySelectorAll('[data-chat-thread] small')].map((el) => el.textContent?.trim() || ''),
  times: [...document.querySelectorAll('[data-chat-thread]')].filter((el) => !el.querySelector('.cm-row-r svg')).map((el) => el.getAttribute('data-chat-at') || ''),
  list: !!document.querySelector('.cm-list'),
  thread: document.querySelector('.cm-thread .cm-title h2')?.textContent?.trim() || '',
  where: document.querySelector('.cm-thread .cm-title p')?.textContent?.trim() || '',
  fresh: !!document.querySelector('.cm-new [data-launch]'),
  boxes: document.querySelectorAll('.cm form[data-launch], .cm form[data-comment]').length,
  work: [...document.querySelectorAll('.cm :is(.wb-pr, .branch, .cmt, .changes, .steps, .xterm, .pk--full, [id$=":model"], [id$=":mode"], [id$=":effort"])')].map((el) => el.className),
  scrolls: document.documentElement.scrollHeight > innerHeight + 1 || document.documentElement.scrollWidth > innerWidth,
})`);
const chatWait = async (t: typeof desktop, ok: (v: Awaited<ReturnType<typeof chatSeen>>) => boolean) => {
  let v = await chatSeen(t);
  for (let i = 0; i < 60 && !ok(v); i++) {
    await sleep(100);
    v = await chatSeen(t);
  }
  return v;
};
const chatSaid = (v: Awaited<ReturnType<typeof chatSeen>>) => JSON.stringify({ ...v, rows: v.rows.length, names: v.names.length, says: v.says.length, times: v.times.length });
await desktop.load(`${BASE}/#/`);
const chatPicked = await toMode(desktop, "chat");
const chat0 = await chatWait(desktop, (v) => v.rows.length > 1 && v.fresh && !v.scrolls);
check(chatPicked && chat0.view === "chat" && chat0.rows.length > 1 && chat0.on === "all:" && chat0.fresh && chat0.boxes === 1 && !chat0.thread && !chat0.scrolls, `Chat, picked from the Mode row, lists the feed's threads beside a new one's box (${chatSaid(chat0)})`);
check(chat0.times.join() === [...chat0.times].sort().reverse().join(), `the list is by when something was last said, the latest on top (${chat0.times.join()})`);
check(chat0.names.length === chat0.rows.length && chat0.names.every(Boolean) && chat0.says.length === chat0.rows.length && chat0.says.every(Boolean), `each is its title and what was last said (${chat0.names.map((n, i) => `${n}: ${chat0.says[i]}`).join(" | ")})`);
const chatWs = chat0.chips.find((p) => p.startsWith("ws:")) || "";
await desktop.click(`[data-chat-place="${chatWs}"]`);
const chat1 = await chatWait(desktop, (v) => v.on === chatWs && v.rows.length > 0);
check(!!chatWs && chat1.on === chatWs && chat1.hash === `#/?workspace=${chatWs.slice(3)}` && chat1.rows.length > 0 && chat1.rows.length <= chat0.rows.length, `a workspace's chip is the feed narrowed to it (${chatSaid(chat1)})`);
const chatOpen = chat1.rows[0] || "";
await desktop.click(`[data-chat-thread="${chatOpen}"]`);
const chat2 = await chatWait(desktop, (v) => !!v.thread && v.thread !== "Loading…");
check(chat2.hash === `#/?workspace=${chatWs.slice(3)}&open=${encodeURIComponent(chatOpen)}` && chat2.thread === chat1.names[0] && chat2.list && chat2.boxes === 1 && !chat2.work.length, `a row opens its thread beside the list, with one box and nothing about the work (${chatSaid(chat2)})`);
const chatFaces = await desktop.js<{ bare: number; head: string; box: string }>(`({
  bare: [...document.querySelectorAll('.cm-row > .av:not(.you)')].filter((el) => !el.querySelector('img, .em')).length,
  head: document.querySelector('.cm-head > .av img')?.src || '',
  box: document.querySelector('.cm-reply .av img')?.src || '',
})`);
check(!chatFaces.bare && !!chatFaces.head && chatFaces.head === chatFaces.box, `each thread has its agent's avatar, the one its box has (${chatFaces.bare} without; ${chatFaces.head.slice(0, 40)} ${chatFaces.box.slice(0, 40)})`);
await desktop.js(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
const chat3 = await chatWait(desktop, (v) => !v.thread);
check(!chat3.thread && chat3.fresh && chat3.hash === `#/?workspace=${chatWs.slice(3)}`, `Esc shuts it, and the chip stays (${chatSaid(chat3)})`);
// The open thread: yours on one side and its agent's on the other, with no card or fold. What its agent suggests you
// say is over the box, out of what scrolls. Read once the box is this thread's: the address changes before the one
// that was open goes.
const chatTalk = (id: string, to = desktop) => to.js<{ you: string[]; said: string[]; side: boolean; folds: number; under: string[]; parts: string[]; picks: string[]; words: string; asks: string; row: boolean; box: string }>(`(async () => {
  location.hash = '#/?open=${id}';
  const q = (sel) => [...document.querySelectorAll('.cm-convo ' + sel)];
  const here = () => document.querySelector('.cm-reply form')?.getAttribute('data-comment') === '${id}';
  for (let i = 0; i < 60 && !(here() && q('[data-chat-said]').length); i++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 300));
  const text = (el) => el.textContent.trim();
  const mine = q('.cm-say.is-you > .cm-bub'), theirs = q('.cm-say:not(.is-you):not([data-chat-part]) > .cm-bub');
  return {
    you: mine.map(text),
    said: theirs.map(text),
    side: !!mine.length && !!theirs.length && mine[0].getBoundingClientRect().right > theirs[0].getBoundingClientRect().right,
    folds: q(':is(button, summary, .cmt)').filter((el) => !el.closest('.ask, .cm-trays, .md, .cm-typing, [data-chat-part]')).length,
    under: q('[data-chat-under]').map((el) => el.getAttribute('data-chat-under')),
    parts: q('[data-chat-part]').map((el) => el.getAttribute('data-chat-part')),
    picks: [...document.querySelectorAll('.cm-thread > .quick-row .quick')].map(text),
    words: document.querySelector('.cm-reply ab-box')?.value || '',
    asks: document.querySelector('[data-chat-answers]')?.getAttribute('data-chat-answers') || '',
    row: !!document.querySelector('.cm-convo + .quick-row + .cm-reply'),
    box: document.querySelector('.cm-reply [data-draft]')?.getAttribute('data-ph') || '',
  };
})()`);
const DUNLIN = "dunlin-0000-4000-8000-demo-dunlin";
const SANDPIPER = "sandpiper-0000-4000-8000-demo-sandpiper";
const HERON = "heron-0000-4000-8000-demo-heron";
const chatGuest = `fetch('/api/sessions/${DUNLIN}/guests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(%) }).then((r) => r.status)`;
const chatBrought = await desktop.js<number>(chatGuest.replace("%", JSON.stringify({ thread: "th-live", text: "Is the notice period in there too?" })));
const talk1 = await chatTalk(DUNLIN);
check(talk1.you[0]?.startsWith("before i renew ledgerly") && talk1.said.length > 0 && talk1.side && !talk1.folds && talk1.parts.join() === "excerpts,next", `the open thread has yours on the right and its agent's on the left, with no card or fold, and what else a reply has is a message under it (${JSON.stringify(talk1)})`);
check(chatBrought === 200 && talk1.under.includes("th-live") && ![...talk1.you, ...talk1.said].join(" ").includes("notice period"), `an agent you brought in has a line there, its words in its own thread (${JSON.stringify(talk1)})`);
await desktop.js(chatGuest.replace("%", JSON.stringify({ remove: "th-live" })));
const talk2 = await chatTalk(SANDPIPER);
check(!talk2.folds && talk2.said.some((x) => x.includes("What else has the loop")), `a reply is whole there, in two bubbles where its agent would fold it (${JSON.stringify({ ...talk2, said: talk2.said.length })})`);
const nextKeys = () => desktop.js<string[]>(`[...document.querySelectorAll('.cm-keys label')].map((l) => l.textContent.trim())`);
const keys2 = await nextKeys();
check(!talk2.picks.length && !talk2.asks && !talk2.words && talk2.parts.at(-1) === "next" && keys2.length > 1, `what's next is lines to tick under the reply, with nothing in the box yet (${keys2.join(" | ")})`);
await desktop.click(".cm-keys label:last-child input");
await sleep(200);
const talkPicked = await chatTalk(SANDPIPER);
check(!talkPicked.row && !talkPicked.picks.length && talkPicked.words === `- ${keys2.at(-1)}` && talkPicked.you.length === talk2.you.length, `a tick puts that line in the box, with no row of buttons over it (${JSON.stringify(talkPicked.words)})`);
await desktop.click(".cm-reply button[type=submit]");
let talk3 = await chatTalk(SANDPIPER);
// The box empties at the press, the message shows once the server has it.
for (let i = 0; i < 30 && (talk3.words || talk3.you.length === talk2.you.length); i++) talk3 = await chatTalk(SANDPIPER);
check(!talk3.words && talk3.you.at(-1) === keys2.at(-1), `Send says that line as your message, and the box is empty (${JSON.stringify({ words: talk3.words, you: talk3.you })})`);
// What a reply decided and what's next are under it. What you pick of that is lines in the box,
// which sends all of it as one message; after that there's nothing left to pick.
const BARBET = "barbet-0000-4000-8000-demo-barbet";
const chatNext = () => desktop.js<{ ways: string[]; keys: number; on: number; box: string; words: string }>(`(() => {
  const part = [...document.querySelectorAll('[data-chat-part="next"]')].at(-1);
  const q = (sel) => [...(part?.querySelectorAll(sel) || [])];
  return {
    ways: q('.cm-way').map((el) => el.textContent.trim()),
    keys: q('.cm-keys input').length,
    on: q('.cm-way[aria-pressed="true"], .cm-keys input:checked').length,
    box: document.querySelector('.cm-reply ab-box')?.value || '',
    words: part?.textContent || '',
  };
})()`);
const pickA = await chatTalk(BARBET);
const pick0 = await chatNext();
check(pickA.parts.at(-1) === "next" && pick0.ways.includes("Ask me instead") && pick0.keys === 3 && !pick0.on && !pick0.box && pick0.words.includes("Decided"), `a reply says what its agent decided, with the other ways beside each, and what's next (${JSON.stringify(pick0)})`);
await desktop.click('[data-chat-part="next"] .cm-way');
await desktop.click(".cm-keys label:first-child input");
await desktop.click(".cm-keys label:last-child input");
await sleep(200);
const pick1 = await chatNext();
const pickB = await chatTalk(BARBET);
check(pick1.on === 3 && pick1.box.split("\n").filter((l) => l.startsWith("- ")).length === 3 && pickB.you.length === pickA.you.length, `a press on another way or a next step only picks it, a line each in the box (${JSON.stringify({ on: pick1.on, box: pick1.box, you: pickB.you.length })})`);
await desktop.click(".cm-reply button[type=submit]");
let pickC = await chatTalk(BARBET);
for (let i = 0; i < 30 && pickC.you.length === pickA.you.length; i++) pickC = await chatTalk(BARBET);
const pick2 = await chatNext();
const pickSaid = pickC.you.at(-1) || "";
check(pickC.you.length === pickA.you.length + 1 && /ask me which one/.test(pickSaid) && /Fix the threads doc/.test(pickSaid) && pickSaid.includes("Not now"), `Send sends all of them as one message (${JSON.stringify(pickSaid)})`);
check(!pick2.ways.length && !pick2.keys && !pick2.box && pick2.words.includes("Decided"), `and what it decided stays, with nothing to pick (${JSON.stringify(pick2)})`);
// A day that's past has its time too: the demo's Telegram chat starts four days ago, whatever the hour is now.
await desktop.js(`location.hash = '#/?open=' + encodeURIComponent('agent:main:telegram:direct:oscar')`);
type ChatWhen = { said: string; want: string; days: number };
let chatWhen: ChatWhen | null = null;
for (let i = 0; i < 60 && !chatWhen; i++) {
  await sleep(100);
  chatWhen = await desktop.js<ChatWhen | null>(`(() => {
    const el = document.querySelector('.cm-title h2')?.textContent.trim() === 'Dinner on Friday' && document.querySelector('.cm-when time');
    if (!el) return null;
    const d = new Date(el.dateTime);
    const day = d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
    return { said: el.textContent.trim(), want: day + ' ' + [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':'), days: Math.round((Date.now() - d) / 864e5) };
  })()`);
}
check(chatWhen?.days === 4 && chatWhen.said === chatWhen.want, `what was said on a day before says the day and the time (${JSON.stringify(chatWhen)})`);
// A question: its answers are over the box too, and a press answers it.
const talk4 = await chatTalk(HERON);
check(!!talk4.asks && talk4.row && talk4.picks.includes("Outline") && talk4.said.some((x) => x.includes("Which menubar icon")), `a question is a bubble, with its answers over the box (${JSON.stringify(talk4)})`);
await desktop.click("[data-chat-answers] .quick:nth-child(2)");
let talk5 = await chatTalk(HERON);
for (let i = 0; i < 30 && talk5.asks; i++) talk5 = await chatTalk(HERON);
check(!talk5.asks && talk5.you.includes(talk4.picks[1]), `a press answers it, as a message of yours (${JSON.stringify(talk5)})`);
// One with several agents is a conversation there too: each of them by face and name, and the box writes to the one you're answering.
// No workspace has one of those: All does.
await desktop.click('[data-chat-place="all:"]');
await chatWait(desktop, (v) => v.on === "all:" && v.names.includes("Why did signups drop Tuesday?"));
const GROUP = chat0.rows[chat0.names.indexOf("Why did signups drop Tuesday?")] || "";
// Its row, wherever the list has it by now.
const chatOpens = (id: string) => desktop.js(`document.querySelector('[data-chat-thread="${id}"]')?.click()`);
await chatOpens(GROUP);
const group0 = await chatWait(desktop, (v) => v.thread === "Why did signups drop Tuesday?" && !!v.boxes);
const group1 = await chatTalk(GROUP);
const groupBy = await desktop.js<{ who: string[]; faces: number; acts: string[] }>(`({
  who: [...new Set([...document.querySelectorAll('.cm-convo .cm-by')].map((el) => el.textContent.trim()))],
  faces: [...document.querySelectorAll('.cm-convo .cm-by')].filter((el) => !el.querySelector('.av')).length,
  acts: [...document.querySelectorAll('.cm-acts button')].map((el) => (el.getAttribute('aria-label') || '').split(':')[0]),
})`);
check(group0.list && group0.hash.includes(`open=${encodeURIComponent(GROUP)}`) && group0.where === "Claude wren" && group1.you[0]?.startsWith("Why did signups drop Tuesday?") && group1.said.some((x) => x.includes("The 14:02 deploy")) && groupBy.who.join() === "Claude wren" && !groupBy.faces, `a thread with several agents opens in the chat, with what each said by face and name (${JSON.stringify({ ...groupBy, where: group0.where, you: group1.you, said: group1.said.length })})`);
check(group1.box === "Message Claude wren" && !!group1.asks && group1.picks.includes("Yes, open it"), `its box writes to the one you're answering, and what one asks has its answers over the box (${JSON.stringify({ box: group1.box, picks: group1.picks })})`);
check(groupBy.acts.join() === "Share,Open page,Archive,More", `and its head shares it, opens its page and archives it (${groupBy.acts.join()})`);
// From a link too, as from the list: its address opens it in the chat, not on its page.
const groupLink = await desktop.js<string>(`(async () => {
  location.hash = '#/threads/${GROUP}';
  for (let i = 0; i < 40 && !location.hash.includes('open='); i++) await new Promise((r) => setTimeout(r, 100));
  return location.hash;
})()`);
check(groupLink.includes(`open=${encodeURIComponent(GROUP)}`) && !groupLink.startsWith("#/threads/"), `and a link to it opens it in the chat too (${groupLink})`);
// A conversation's head: Share, and a menu with Pin, Mark unread and Copy link. Esc shuts what's over it, not the thread.
// On one in the list that isn't pinned, at work or waiting for you, so its dot is for being unread.
const PLAIN = await desktop.js<string>(`[...document.querySelectorAll('[data-chat-thread*="-demo-"]')].find((el) => !el.querySelector('.cm-row-r svg, .cm-n, .is-live'))?.getAttribute('data-chat-thread') || ''`);
await chatTalk(PLAIN);
const chatEsc = async () => {
  for (const type of ["keyDown", "keyUp"]) await desktop.cdp("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await sleep(150);
};
const chatOver = () => desktop.js<{ share: boolean; menu: string[]; open: boolean }>(`({ share: !!document.querySelector('.share-pop'), menu: [...document.querySelectorAll('.cm-menu [role=menuitem]')].map((el) => el.textContent.trim()), open: !!document.querySelector('.cm-thread .cm-title h2') })`);
await desktop.click(".cm-acts [data-share]");
const over1 = await chatOver();
await chatEsc();
const over2 = await chatOver();
check(over1.share && !over2.share && over2.open, `Share opens from a conversation's head, and Esc shuts that alone (${JSON.stringify([over1, over2])})`);
await desktop.click(".cm-menu > button");
const over3 = await chatOver();
await chatEsc();
const over4 = await chatOver();
check(over3.menu.join() === "Pin,Mark unread,Copy link" && !over4.menu.length && over4.open, `its menu has Pin, Mark unread and Copy link (${JSON.stringify([over3, over4])})`);
// `name`: what the item says by then. The list's row has a change before the open thread does.
const chatDo = async (id: string, name = "") => {
  await desktop.click(".cm-menu > button");
  await until(`document.querySelector('.cm-menu [data-chat-do="${id}"]')?.textContent.includes(${JSON.stringify(name)})`);
  await desktop.click(`.cm-menu [data-chat-do="${id}"]`);
};
const chatRow = async (ok: (r: { pin: boolean; dot: boolean; first: boolean; open: boolean }) => boolean) => {
  const read = () => desktop.js<{ pin: boolean; dot: boolean; first: boolean; open: boolean }>(`(() => { const row = document.querySelector('[data-chat-thread="${PLAIN}"]'); return { pin: !!row?.querySelector('.cm-row-r svg'), dot: !!row?.querySelector('.cm-dot'), first: [...document.querySelectorAll('[data-chat-thread]')].slice(0, 2).includes(row), open: !!document.querySelector('.cm-thread') }; })()`);
  let r = await read();
  for (let i = 0; i < 50 && !ok(r); i++) await sleep(100).then(async () => (r = await read()));
  return r;
};
await chatDo("pin");
const pin1 = await chatRow((r) => r.pin && r.first);
await chatDo("pin", "Unpin");
const pin2 = await chatRow((r) => !r.pin);
check(pin1.pin && pin1.first && !pin2.pin && pin2.open, `Pin puts the thread on top, and Unpin puts it back (${JSON.stringify([pin1, pin2])})`);
await desktop.js(`navigator.clipboard.writeText = (t) => ((window.__copied = t), Promise.resolve())`);
await chatDo("link");
const chatLink = await desktop.js<string>(`window.__copied || ''`);
check(chatLink.includes(encodeURIComponent(PLAIN)), `Copy link copies the thread's address (${chatLink})`);
await chatDo("unread");
const unread1 = await chatRow((r) => r.dot && !r.open);
await chatOpens(PLAIN);
await chatWait(desktop, (v) => !!v.thread && v.thread !== "Loading…");
const unreadNow = () => desktop.js<boolean>(`fetch('/api/q/thread/${PLAIN}?n=1').then((r) => r.json()).then((d) => !!d.records['thread:${PLAIN}']?.unread)`);
let unread2 = await unreadNow();
for (let i = 0; i < 40 && unread2; i++) await sleep(150).then(async () => (unread2 = await unreadNow()));
check(unread1.dot && !unread1.open && !unread2, `Mark unread goes back to the list with the thread unread, and opening reads it again (${JSON.stringify({ unread1, unread2 })})`);
// The subagents at work are under what was said, each with what it's on: not those that ended, and no typing while its own
// turn is over. A click opens that one in the Workbench.
const HELPED = "egret-0000-4000-8000-demo-egret";
await desktop.js(`location.hash = '#/?open=${HELPED}'`);
await chatWait(desktop, (v) => v.hash.includes(HELPED) && v.thread === "Why is the orders page slow?");
const helpers = () => desktop.js<{ rows: string[]; typing: boolean }>(`({ rows: [...document.querySelectorAll('.cm-helpers [data-chat-helper]')].map((el) => [...el.querySelectorAll('b, small')].map((x) => x.textContent.trim()).join(': ')), typing: !!document.querySelector('.cm-typing') })`);
let help = await helpers();
for (let i = 0; i < 50 && !help.rows.length; i++) await sleep(100).then(async () => (help = await helpers()));
check(help.rows.length === 1 && help.rows[0].startsWith("Find N+1 queries in core-api: ") && !help.typing, `a subagent at work shows in its thread's conversation, with what it's on (${JSON.stringify(help)})`);
await desktop.click(".cm-helpers [data-chat-helper]");
const helpWb = await desktop.js<{ wb: boolean; open: string }>(`(async () => { const row = () => document.querySelector('.wb-mid .bgt-i.is-open'); for (let i = 0; i < 60 && !row(); i++) await new Promise((r) => setTimeout(r, 100)); return { wb: !!document.querySelector('.wb-mid .wb-title'), open: row()?.querySelector('b')?.textContent.trim() || '' }; })()`);
await desktop.js(`history.back()`);
const helpBack = await chatWait(desktop, (v) => v.view === "chat" && v.thread === "Why is the orders page slow?");
check(helpWb.wb && helpWb.open === "Find N+1 queries in core-api" && helpBack.view === "chat" && helpBack.list, `a click opens the subagent in the Workbench, and Back is the chat (${JSON.stringify(helpWb)} ${helpBack.view})`);
await desktop.click(`[data-chat-place="${chatWs}"]`);
await chatWait(desktop, (v) => v.on === chatWs && v.rows.length > 0);
await chatTalk(HERON);
// The Workbench has the work: a button opens the thread there, and Back shows the chat again.
await desktop.click('[data-chat-do="workbench"]');
const wbFrom = await desktop.js<{ view: string | null; wb: boolean; hash: string }>(`(async () => { for (let i = 0; i < 40 && !document.querySelector('.wb-mid .wb-title'); i++) await new Promise((r) => setTimeout(r, 100)); return { view: localStorage.getItem('agentbook.feedView'), wb: !!document.querySelector('.wb-mid .wb-title'), hash: location.hash }; })()`);
await desktop.js(`history.back()`);
const chat4 = await chatWait(desktop, (v) => v.view === "chat" && !!v.thread && v.thread !== "Loading…");
check(wbFrom.view === "workbench" && wbFrom.wb && wbFrom.hash.includes(encodeURIComponent(HERON)) && chat4.view === "chat" && chat4.list && chat4.hash.includes(encodeURIComponent(HERON)), `its button opens the thread in the Workbench, and Back is the chat with the thread open (${JSON.stringify(wbFrom)} ${chatSaid(chat4)})`);
await desktop.js(`location.hash = '#/threads/${encodeURIComponent(chat0.rows.at(-1) || "")}'`);
const chat5 = await chatWait(desktop, (v) => v.thread === chat0.names.at(-1));
check(chat5.list && chat5.hash.includes(`open=${encodeURIComponent(chat0.rows.at(-1) || "")}`), `a thread's address opens it in the chat (${chatSaid(chat5)})`);
// The pencil: a new thread's box, in the open one's place. What starts from it opens there.
await desktop.click("[data-chat-new]");
const chat6 = await chatWait(desktop, (v) => v.fresh && !v.thread);
check(await desktop.js<boolean>(`!!document.querySelector('.cm-list-h [data-chat-new]') && !document.querySelector('.compose-fab')`), "a computer's pencil is in the list's head");
const chatBar = await barNow();
check(chat6.hash.endsWith("open=new") && chat6.boxes === 1 && chatBar.join() === rowBefore.join(), `the pencil opens the feed's new thread box in Chat (${chatBar})`);
// One started there shows what you said and that it's starting, then is its thread, in the same place.
{
  const demoHome = demoLog.match(/to stop; data in (\S+?)\)/)?.[1] || "";
  const sid = "chatnew0-0000-4000-8000-000000000001";
  fs.writeFileSync(path.join(demoHome, "fake-claude", "next.txt"), sid);
  const prompt = "Say who the dashy README is for";
  const dashy = path.join(demoHome, "dev", "dashy");
  const launched = await desktop.js<Json>(`fetch('/api/launch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'claude', prompt: ${JSON.stringify(prompt)}, root: ${JSON.stringify(dashy)} }) }).then((r) => r.json())`);
  await desktop.js(`location.hash = '#/?open=launch:' + ${JSON.stringify(String(launched.lid || ""))}`);
  const seen = () => desktop.js<{ hash: string; title: string; you: string[]; typing: boolean; box: boolean }>(`({ hash: location.hash, title: document.querySelector('.cm-thread .cm-title h2')?.textContent?.trim() || '', you: [...document.querySelectorAll('.cm-say.is-you > .cm-bub')].map((el) => el.textContent.trim()), typing: !!document.querySelector('.cm-typing'), box: !!document.querySelector('.cm-reply form[data-comment]') })`);
  let at = await seen();
  for (let i = 0; i < 60 && !at.you.length; i++) await sleep(100).then(async () => (at = await seen()));
  const said = (p: string, body: unknown) => fetch(BASE + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json() as Promise<Json>);
  const hello = await said("/api/hello", { proc: "page-chatnew", label: "dotterel", agent: "Claude", kind: "claude-code", session_id: sid, cwd: dashy, root: dashy, host: "workstation01", pid: 4344, launch: String(launched.lid || "").split("~").pop() });
  await said("/api/procs/page-chatnew/status", { state: "working" });
  let on = await seen();
  for (let i = 0; i < 80 && !(on.hash.includes(`open=${hello.post}`) && on.box); i++) await sleep(100).then(async () => (on = await seen()));
  check(at.you.join() === prompt && at.typing && at.title === prompt && !at.box, `a thread starting in the chat shows what you said, and that it's starting (${JSON.stringify(at)})`);
  check(on.hash.includes(`open=${hello.post}`) && on.box && on.you.join() === prompt && on.title === prompt, `and its thread opens in its place, with what you said and the box to write to it (${JSON.stringify(on)})`);
  await said("/api/procs/page-chatnew/status", { state: "idle", turn: "end" });
  await desktop.click("[data-chat-new]");
  await chatWait(desktop, (v) => v.fresh);
}
await desktop.click('[data-chat-place="needs:"]');
const chat7 = await chatWait(desktop, (v) => v.on === "needs:" && v.rows.length > 0 && v.rows.length < chat0.rows.length);
check(chat7.hash === "#/?status=needs&open=new" && chat7.rows.length > 0, `Needs you is that status (${chatSaid(chat7)})`);
await desktop.click('[data-chat-place="all:"]');
const chat8 = await chatWait(desktop, (v) => v.on === "all:" && v.rows.length > chat0.rows.length);
check(chat8.rows.length === chat0.rows.length + 1, `All is the feed with no filter (${chatSaid(chat8)})`);
// On a phone there's the list, and then the thread in its place, with the way back.
await iphone.js(`localStorage.setItem('agentbook.feedView', 'chat'); localStorage.removeItem('agentbook.feedScope'); localStorage.removeItem('agentbook.feedFilter');`);
await iphone.load(`${BASE}/#/`);
const chatP0 = await chatWait(iphone, (v) => v.rows.length > 1);
check(chatP0.rows.length > 1 && chatP0.list && !chatP0.fresh && !chatP0.scrolls && (await iphone.js<boolean>(`!!document.querySelector('.cm-list-h .mp')?.offsetWidth`)), `a phone with Chat picked shows the list alone, under the Mode row (${chatSaid(chatP0)})`);
await iphone.click(`[data-chat-thread="${chatP0.rows[1]}"]`);
const chatP1 = await chatWait(iphone, (v) => !!v.thread && v.thread !== "Loading…");
check(chatP1.thread === chatP0.names[1] && !chatP1.list && chatP1.boxes === 1 && !chatP1.scrolls, `a row opens its thread in the list's place (${chatSaid(chatP1)})`);
await iphone.click(".cm-menu > button");
const chatPM = await iphone.js<{ acts: number; menu: string[]; inside: boolean }>(`(() => { const m = document.querySelector('.cm-menu .fb-menu')?.getBoundingClientRect(); return { acts: document.querySelectorAll('.cm-acts > .icon-btn').length, menu: [...document.querySelectorAll('.cm-menu [role=menuitem]')].map((el) => el.textContent.trim()), inside: !!m && m.left >= 0 && m.right <= innerWidth }; })()`);
check(!chatPM.acts && chatPM.inside && ["Pin", "Mark unread", "Copy link", "Archive"].every((x) => chatPM.menu.includes(x)), `a phone's menu has the head's other buttons too (${JSON.stringify(chatPM)})`);
await iphone.click(".cm-menu > button");
await iphone.click("[data-chat-close]");
const chatP2 = await chatWait(iphone, (v) => v.list && !v.thread);
// The pencil is a round button over the list's bottom right there, and not in its head; the last row scrolls clear of it.
const chatFab = await iphone.js<{ pencils: number; inHead: boolean; right: number; bottom: number; clear: boolean; onTop: boolean }>(`(() => {
  const fab = document.querySelector('.compose-fab[data-chat-new]');
  const r = fab?.getBoundingClientRect();
  const rows = document.querySelector('.cm-rows');
  if (rows) rows.scrollTop = rows.scrollHeight;
  const last = [...document.querySelectorAll('[data-chat-thread]')].at(-1)?.getBoundingClientRect();
  return {
    pencils: document.querySelectorAll('[data-chat-new]').length,
    inHead: !!document.querySelector('.cm-list-h [data-chat-new]'),
    right: r ? Math.round(innerWidth - r.right) : -1,
    bottom: r ? Math.round(innerHeight - r.bottom) : -1,
    clear: !!r && !!last && last.bottom <= r.top,
    onTop: !!r && !!fab?.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
  };
})()`);
check(chatFab.pencils === 1 && !chatFab.inHead && chatFab.right === 16 && chatFab.bottom === 20 && chatFab.clear && chatFab.onTop, `a phone's pencil is a round button at the list's bottom right, which the last row scrolls clear of (${JSON.stringify(chatFab)})`);
await iphone.click("[data-chat-new]");
const chatP3 = await chatWait(iphone, (v) => v.fresh);
check(chatP2.list && !chatP2.thread && chatP3.fresh && !chatP3.list && !chatP3.scrolls, `its arrow goes back to the list, and the pencil opens a new one's box (${chatSaid(chatP3)})`);
for (const t of [desktop, iphone]) await t.js(`for (const k of ['feedView', 'feedScope', 'feedFilter']) localStorage.removeItem('agentbook.' + k)`);

// Workbench on a phone: the open thread's conversation, the rail and the sidebar each a drawer, the panel a sheet from
// the bottom. The rail's button opens the rail, picking a thread there shuts it and opens the thread; ▥ opens the
// sidebar, the terminal button the panel, and a tap beside either shuts it. The feed's head has the Mode row.
await iphone.js(`localStorage.setItem('agentbook.feedView', 'workbench'); localStorage.removeItem('agentbook.wbOpen');`);
await iphone.load(`${BASE}/#/`);
const wbPhoneSeen = () => iphone.js<{ wb: string; title: string; railOpen: boolean; railInert: boolean; acts: boolean; side: boolean; scrim: boolean; open: string; rows: string[] }>(`({
  wb: document.querySelector('.wb')?.className || '',
  title: document.querySelector('.wb-mid .wb-title')?.textContent?.trim() || '',
  railOpen: !!document.querySelector('.wb-railbox.is-open'),
  railInert: !!document.querySelector('.wb-railbox')?.inert,
  acts: !!document.querySelector('.wb-acts [aria-label="Sidebar"]'),
  side: !!document.querySelector('.wb-side'),
  scrim: !!document.querySelector('.wb-scrim'),
  open: document.querySelector('.wb-rail [aria-current]')?.getAttribute('data-wb-row') || '',
  rows: [...document.querySelectorAll('.wb-rail [data-wb-row]')].map((el) => el.getAttribute('data-wb-row') || ''),
})`);
const wbPhoneWait = async (ok: (v: Awaited<ReturnType<typeof wbPhoneSeen>>) => boolean) => {
  let v = await wbPhoneSeen();
  for (let i = 0; i < 40 && !ok(v); i++) {
    await sleep(100);
    v = await wbPhoneSeen();
  }
  return v;
};
const wbP0 = await wbPhoneWait((v) => !!v.title && v.rows.length > 2);
check(wbP0.wb.includes("wb--raildrawer") && wbP0.wb.includes("wb--sidedrawer") && !!wbP0.title && wbP0.railInert && !wbP0.railOpen && !wbP0.side, `a phone with Workbench picked shows the open thread, its rail and right pane as shut drawers (${JSON.stringify({ ...wbP0, rows: wbP0.rows.length })})`);
await iphone.click(".wb-railbtn");
const wbP1 = await wbPhoneWait((v) => v.railOpen);
await sleep(300); // it slides in
const wbPick = wbP0.rows.find((r) => r !== wbP0.open && !r.startsWith("launch:")) || "";
await iphone.click(`.wb-rail [data-wb-row="${wbPick}"]`);
const wbP2 = await wbPhoneWait((v) => !v.railOpen && v.open === wbPick && v.acts); // ▥ comes with the thread, once it has loaded
check(wbP1.railOpen && !wbP1.railInert && wbP1.scrim && !wbP2.railOpen && wbP2.railInert && wbP2.open === wbPick, `on a phone the Workbench's rail opens from its button, and picking a thread there shuts it and opens the thread (${JSON.stringify({ opened: wbP1.railOpen, picked: wbPick, open: wbP2.open, shut: !wbP2.railOpen })})`);
await iphone.click('.wb-acts [aria-label="Sidebar"]');
const wbP3 = await wbPhoneWait((v) => v.side);
await sleep(300);
// beside the drawer: the scrim's strip at the screen's left edge
for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await iphone.cdp("Input.dispatchMouseEvent", { type, x: 10, y: 500, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
const wbP4 = await wbPhoneWait((v) => !v.side);
await iphone.click('.wb-acts [aria-label="Panel"]');
const wbSheet = () => iphone.js<{ sheet: boolean; scrim: boolean; bottom: number }>(`({ sheet: !!document.querySelector('.wb-panel'), scrim: !!document.querySelector('.wb-scrim'), bottom: Math.round(innerHeight - (document.querySelector('.wb-panel')?.getBoundingClientRect().bottom ?? 0)) })`);
let wbS1 = await wbSheet();
for (let i = 0; i < 30 && !wbS1.sheet; i++) {
  await sleep(100);
  wbS1 = await wbSheet();
}
await sleep(300); // it slides up
for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await iphone.cdp("Input.dispatchMouseEvent", { type, x: 200, y: 260, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
let wbS2 = await wbSheet();
for (let i = 0; i < 30 && wbS2.sheet; i++) {
  await sleep(100);
  wbS2 = await wbSheet();
}
check(wbS1.sheet && wbS1.scrim && wbS1.bottom <= 1 && !wbS2.sheet && !wbS2.scrim, `on a phone the Workbench's panel is a sheet from the bottom, and a tap above it shuts it (${JSON.stringify({ wbS1, wbS2 })})`);
await iphone.click(".list-head .mp-now");
const wbPhoneMenu = await iphone.js<string[]>(`[...document.querySelectorAll('.list-head .mp-list [data-mode]')].map((el) => el.getAttribute('data-mode') || '')`);
check(wbP3.side && wbP3.scrim && !wbP4.side && !wbP4.scrim && wbPhoneMenu.join() === "cards,compact,board,inbox,pictures,workbench,chat", `on a phone ▥ opens the Workbench's sidebar as a drawer, a tap beside it shuts it, and the Mode row over it has the seven (${JSON.stringify({ opened: wbP3.side, shut: !wbP4.side, menu: wbPhoneMenu })})`);
await iphone.js(`localStorage.removeItem('agentbook.feedView'); localStorage.removeItem('agentbook.wbOpen');`);

/* ---------- Solo posts: mobile composer header, feed card actions, page archive/pin, and guest replies ---------- */
await iphone.load(`${BASE}/#/`);
await iphone.click("[data-compose-fab]");
await sleep(120);
await iphone.click('.compose--sheet [data-pk$=":agent"] > button');
await sleep(100);
await iphone.click('.run-menu [data-set="agent"]');
await iphone.click('.pk-menu [data-pk-value="~you"]');
await sleep(120);
const youSheetHeader = await iphone.js<{ text: string; hasZero: boolean }>(`(() => {
  const el = document.querySelector('.compose--sheet .compose-sheet-picks');
  const text = (el?.textContent || '').trim();
  return { text, hasZero: /\\b0\\b/.test(text) };
})()`);
check(youSheetHeader.text.includes("You") && !youSheetHeader.hasZero, `picking You in the mobile composer sheet doesn't render a stray "0" (${JSON.stringify(youSheetHeader.text)})`);
await iphone.click(".compose-sheet-close");
await sleep(120);

const talkInfo = await iphone.js<{ soloId: string | null; soloCardHasArchive: boolean; aliceHead: string; withGuestId: string | null }>(`(() => {
  const cards = [...document.querySelectorAll('.talk-card')];
  const solo = cards.find((c) => c.textContent?.includes('Renew tinyshop.dev'));
  const alice = cards.find((c) => c.textContent?.includes('Which buckets can go?'));
  const withGuest = cards.find((c) => c.textContent?.includes('Why did signups drop Tuesday?'));
  return {
    soloId: solo?.getAttribute('data-thread') || null,
    soloCardHasArchive: !!solo?.querySelector('.post-acts [data-flag="archived"]') && !!solo?.querySelector('.post-acts [data-flag="pinned"]'),
    aliceHead: alice?.querySelector('.post-head')?.textContent?.trim() || '',
    withGuestId: withGuest?.getAttribute('data-thread') || null,
  };
})()`);
check(talkInfo.soloId && talkInfo.soloCardHasArchive, "a solo card on the feed has Pin and Archive actions");
check(talkInfo.aliceHead.includes("@alice") && !/Just/.test(talkInfo.aliceHead), `another person's solo post says whose it is (${JSON.stringify(talkInfo.aliceHead)})`);
if (talkInfo.soloId) {
  await iphone.load(`${BASE}/#/threads/${talkInfo.soloId}`);
  const hasPageArchive = await iphone.js<boolean>(`!!document.querySelector('main .talk-card .post-acts [data-flag="archived"]') && !!document.querySelector('main .talk-card .post-acts [data-flag="pinned"]')`);
  check(hasPageArchive, "a solo thread page shows Pin and Archive right in the post on mobile");
  await iphone.click('main .talk-card .post-acts [data-flag="archived"]');
  let archivedLabel = "";
  for (let i = 0; i < 30 && archivedLabel !== "Unarchive"; i++) {
    archivedLabel = await iphone.js<string>(`document.querySelector('main .talk-card .post-acts [data-flag="archived"]')?.textContent?.trim() || ''`);
    if (archivedLabel !== "Unarchive") await sleep(100);
  }
  check(archivedLabel === "Unarchive", "clicking Archive on a solo post archives it and flips the button to Unarchive");
  await iphone.click('main .talk-card .post-acts [data-flag="archived"]');
  let backLabel = "";
  for (let i = 0; i < 30 && backLabel !== "Archive"; i++) {
    backLabel = await iphone.js<string>(`document.querySelector('main .talk-card .post-acts [data-flag="archived"]')?.textContent?.trim() || ''`);
    if (backLabel !== "Archive") await sleep(100);
  }
  check(backLabel === "Archive", "clicking Unarchive brings the solo post back");
}
if (talkInfo.withGuestId) {
  await iphone.load(`${BASE}/#/threads/${talkInfo.withGuestId}`);
  const talkEnd = await iphone.js<{ y: number; end: number; box: boolean }>(`(() => { const b = document.querySelector('.talk-card.post--full form[data-talk]')?.getBoundingClientRect(); return { y: Math.round(scrollY), end: Math.round(document.documentElement.scrollHeight - innerHeight), box: !!b && b.top > 0 && b.bottom <= innerHeight }; })()`);
  check(talkEnd.end > 0 && Math.abs(talkEnd.y - talkEnd.end) < 2 && talkEnd.box, `a thread with several agents opens at its end on a phone, with its box in view (${JSON.stringify(talkEnd)})`);
  await desktop.load(`${BASE}/#/threads/${talkInfo.withGuestId}`);
  await desktop.type(editor, "@Claude check the server logs too");
  await sleep(100);
  const hint = await desktop.js<string>(`document.querySelector('.to-hint')?.textContent?.trim() || ''`);
  check(!/joins? this thread/i.test(hint), `mentioning an already-joined agent in a talk doesn't claim it's joining anew (${JSON.stringify(hint)})`);
}

/* ---------- @ mentions in guest threads route into their parent conversation ---------- */
{
  const WREN = "wren-0000-4000-8000-demo-wren";
  const EGRET = "egret-0000-4000-8000-demo-egret";
  const KITE = "kite-0000-4000-8000-demo-kite";
  const popSections = () =>
    desktop.js<{ headings: string[]; bySection: Record<string, string[]> }>(`(() => {
      const pop = document.querySelector('#mention-pop');
      if (!pop) return { headings: [], bySection: {} };
      const headings = [];
      const bySection = {};
      let cur = '';
      for (const el of pop.querySelectorAll('.mp-rows > *')) {
        if (el.classList.contains('mp-h')) { cur = [...el.childNodes].filter((n) => !n.classList?.contains('mp-h-note')).map((n) => n.textContent).join('').trim(); headings.push(cur); bySection[cur] = []; }
        else if (el.classList.contains('mp-row')) (bySection[cur] ||= []).push(el.querySelector('.mp-name')?.textContent?.trim() || el.textContent.trim());
      }
      return { headings, bySection };
    })()`);
  const clearEditor = async () => {
    await desktop.click(editor);
    await desktop.js(`(() => { const el = document.querySelector(${JSON.stringify(editor)}); if (!el) return; const r = document.createRange(); r.selectNodeContents(el); getSelection().removeAllRanges(); getSelection().addRange(r); })()`);
    await press("Backspace", { code: "Backspace", windowsVirtualKeyCode: 8 });
    await sleep(150);
  };
  const waitPost = async (pred: (p: Post) => boolean): Promise<Post | undefined> => {
    for (let i = 0; i < 40; i++) {
      const found = (await desktop.js<Post[]>(`window.__posts`)).find(pred);
      if (found) return found;
      await sleep(100);
    }
    return undefined;
  };

  // 1. Guest of a talk thread (wren in "Why did signups drop Tuesday?"):
  await desktop.load(`${BASE}/#/threads/${WREN}`);
  await desktop.click(editor);
  await press("@", { text: "@" });
  await sleep(250);
  const talkPop = await popSections();
  const talkTitle = "Why did signups drop Tuesday?";
  check(
    talkPop.headings.includes(`In ${talkTitle}`) &&
      talkPop.headings.includes(`Bring into ${talkTitle}`) &&
      (talkPop.bySection[`Bring into ${talkTitle}`] || []).includes("Codex"),
    `guest of a talk shows parent sections and Codex to bring in on @ (got: ${talkPop.headings.join(" | ")})`,
  );
  // Click Codex directly from the @ popup to verify chip insertion + routing into the parent talk:
  await desktop.js(`window.__posts.length = 0`);
  const clickedTalkCodex = await desktop.js<boolean>(`(() => {
    const row = [...document.querySelectorAll('#mention-pop .mp-row')].find((b) => b.querySelector('.mp-name')?.textContent?.trim() === 'Codex');
    if (!row) return false;
    row.click();
    return true;
  })()`);
  await sleep(150);
  await desktop.cdp("Input.insertText", { text: "check Tuesday's errors" });
  await sleep(150);
  const talkHint = await desktop.js<string>(`document.querySelector('.cmt-form .to-hint')?.textContent || ''`);
  check(clickedTalkCodex && talkHint.includes(`Codex joins ${talkTitle}`), `picking @Codex in talk guest names parent talk (${talkHint})`);
  await desktop.click('.cmt-form button[type="submit"]:not([data-how="side"])');
  const talkMsg = await waitPost((p) => /^\/api\/talks\/[^/]+\/messages$/.test(p.url) && !!p.status);
  const talkId = talkMsg?.url.match(/^\/api\/talks\/([^/]+)\/messages$/)?.[1] || "";
  const talkSent = talkId ? await waitPost((p) => p.url === `/api/talks/${talkId}/send` && !!p.status) : undefined;
  check(talkMsg?.status === 200 && talkSent?.status === 200 && JSON.parse(talkSent.body).agent === "codex", "@Codex from a talk guest routes into the parent talk's /messages and /send");

  await desktop.js(`window.__posts.length = 0`);
  await desktop.type(editor, "just for wren");
  await desktop.click('.cmt-form button[type="submit"]:not([data-how="side"])');
  const plainWren = await waitPost((p) => p.url === `/api/sessions/${WREN}/messages` && !!p.status);
  check(plainWren?.status === 200, "a plain reply in a talk guest still posts directly to the guest thread");

  // 2. Guest of a regular thread (join kite into egret, then open kite fresh without egret open):
  const joinedKite = await desktop.js<number>(`fetch('/api/sessions/${EGRET}/guests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ thread: '${KITE}', text: '@kite join egret' }) }).then(r => r.status)`);
  check(joinedKite === 200, "joined kite into egret as a guest");
  await desktop.load(`${BASE}/#/threads/${KITE}`);
  await desktop.click(editor);
  await press("@", { text: "@" });
  await sleep(250);
  const hostPop = await popSections();
  check(
    hostPop.headings.includes("In Claude egret") &&
      hostPop.headings.includes("Bring into Claude egret") &&
      (hostPop.bySection["In Claude egret"] || []).includes("Claude egret") &&
      (hostPop.bySection["In Claude egret"] || []).includes("Claude kite") &&
      (hostPop.bySection["Bring into Claude egret"] || []).includes("raven"),
    `guest of a regular thread shows In egret (egret + kite) and Bring into egret (Codex, by its preset raven) on @ (got: ${JSON.stringify(hostPop.bySection)})`,
  );

  // Typing @c caps running threads to <= 6, and lists each agent as it is, to bring in, once: not again as context, which
  // sent the message to the thread's own agent.
  await press("c", { text: "c" });
  await sleep(250);
  const searchPop = await popSections();
  const joinCount = (searchPop.bySection["Bring a running thread into Claude egret"] || []).length;
  const plainAgents = searchPop.bySection["Agents"] || [];
  check(joinCount <= 6 && plainAgents.includes("Codex") && !(searchPop.bySection["Agents (as context)"] || []).includes("Codex"), `searching @c caps join rows (${joinCount}) and lists Codex to bring in, not as context (got: ${JSON.stringify(searchPop.bySection)})`);
  await press("Escape", { code: "Escape", windowsVirtualKeyCode: 27 });
  await clearEditor();

  // An @ further on in a message only mentions an agent: the @ list there has who's in the conversation first, kite's own
  // agent last, then agents as context, and nobody to bring in;
  // the hint says it's mentioned; and it goes to kite as @agent:codex, which tells kite who that is, bringing nothing in.
  await desktop.type(editor, "ask ");
  await press("@", { text: "@" });
  await sleep(250);
  const midPop = await popSections();
  const midIn = midPop.bySection["In Claude egret"] || [];
  check(!midPop.headings.some((h) => h.startsWith("Bring ")) && midPop.headings[0] === "In Claude egret" && midIn[0] === "Claude egret" && midIn.at(-1) === "Claude kite" && midPop.headings.includes("Agents (as context)"), `an @ mid-sentence lists who's in the thread, then agents as context, none to bring in (got: ${JSON.stringify(midPop.bySection)})`);
  await press("Escape", { code: "Escape", windowsVirtualKeyCode: 27 });
  await clearEditor();
  await desktop.js(`window.__posts.length = 0`);
  await desktop.type(editor, "ask @Codex about kite's diff");
  const mentionHint = await desktop.js<string>(`document.querySelector('.cmt-form .to-hint')?.textContent || ''`);
  check(mentionHint.includes("Mentions Codex without bringing it in") && !mentionHint.includes("joins"), `a mid-sentence @Codex is a mention (${mentionHint})`);
  await desktop.click('.cmt-form button[type="submit"]:not([data-how="side"])');
  const mentionPost = await waitPost((p) => p.url === `/api/sessions/${KITE}/messages` && !!p.status);
  check(mentionPost?.status === 200 && JSON.parse(mentionPost.body).text === "ask @agent:codex about kite's diff" && !(await desktop.js<Post[]>(`window.__posts`)).some((p) => p.url.endsWith("/guests")), `a mid-sentence @Codex goes to kite as @agent:codex, and brings no one in (${mentionPost?.body})`);

  // It lands in the conversation, over the box it moves down.
  await until(`[...document.querySelectorAll('.cmt-bub')].some((el) => el.textContent.includes("about kite's diff"))`);

  // A thread is named by its agent's name and its bird, never its bird alone: in the nav, in chips that link to one.
  const bare = await desktop.js<string[]>(`[...document.querySelectorAll('.wip-nav .t, a.chip[href*="/threads/"]')].map((e) => e.textContent.trim()).filter((t) => /^[a-z]+( \\d+)?$/.test(t))`);
  const whole = await desktop.js<boolean>(`/Claude (kite|egret)/.test(document.body.innerText)`);
  check(!bare.length && whole, `threads go by their whole names, "Claude kite", not their birds (bare: ${JSON.stringify(bare)})`);

  // Inviting @Codex from kite's reply box posts to egret's /guests (not kite's):
  await desktop.js(`window.__posts.length = 0`);
  await desktop.type(editor, "@Codex check kite's diff");
  const inviteHint = await desktop.js<string>(`document.querySelector('.cmt-form .to-hint')?.textContent || ''`);
  check(inviteHint.includes("Codex joins Claude egret"), `hint in thread guest names parent thread (${inviteHint})`);
  await desktop.click('.cmt-form button[type="submit"]:not([data-how="side"])');
  const invitePost = await waitPost((p) => p.url === `/api/sessions/${EGRET}/guests` && !!p.status);
  check(invitePost?.status === 200 && JSON.parse(invitePost.body).agent === "codex", "@Codex from kite's reply box invites Codex into parent egret");

  // Addressing @egret from kite's reply box posts to egret's /messages:
  await desktop.js(`window.__posts.length = 0`);
  await desktop.type(editor, "@egret what did you find?");
  const peerHint = await desktop.js<string>(`document.querySelector('.cmt-form .to-hint')?.textContent || ''`);
  check(peerHint.includes("To Claude egret only"), `addressing parent thread shows To egret only (${peerHint})`);
  await desktop.click('.cmt-form button[type="submit"]:not([data-how="side"])');
  const peerPost = await waitPost((p) => p.url === `/api/sessions/${EGRET}/messages` && !!p.status);
  check(peerPost?.status === 200, "@egret from kite's reply box sends directly to parent egret");

  // A plain message in kite still posts directly to kite:
  await desktop.js(`window.__posts.length = 0`);
  await desktop.type(editor, "just for kite");
  await desktop.click('.cmt-form button[type="submit"]:not([data-how="side"])');
  const plainKite = await waitPost((p) => p.url === `/api/sessions/${KITE}/messages` && !!p.status);
  check(plainKite?.status === 200, "a plain reply in a thread guest still posts directly to the guest thread");
}

// Each screen keeps its own place in the window (web/lib/scroll.ts), though they all scroll the same one: a thread
// opened from far down the Feed starts at its end, where its box is; Back puts the Feed where it was, not where the thread was scrolled
// to, nor short of it (the browser put it back while the shorter thread was still drawn); Forward puts the thread
// where it was; and the Feed opened from a link starts at its top ("Scrolling the thread detail page scrolls the feed").
// The link it opens is to the thread itself: one to a change of its opens at that change.
{
  await iphone.load(`${BASE}/`);
  const feedY = await iphone.js<number>(`(scrollTo(0, 1500), Math.round(scrollY))`);
  const href = await iphone.js<string>(`(() => {
    const a = [...document.querySelectorAll('.posts a[href^="#/threads/"]:not([href*="?"])')].find((x) => { const r = x.getBoundingClientRect(); return r.top > 80 && r.bottom < innerHeight; });
    return a?.getAttribute('href') || '';
  })()`);
  await iphone.open(href);
  const threadEnd = await iphone.js<{ y: number; end: number; box: boolean }>(`(() => { const b = document.querySelector('.post--full form[data-comment]')?.getBoundingClientRect(); return { y: Math.round(scrollY), end: Math.round(document.documentElement.scrollHeight - innerHeight), box: !!b && b.top > 0 && b.bottom <= innerHeight }; })()`);
  check(feedY === 1500 && !!href && Math.abs(threadEnd.y - threadEnd.end) < 2 && threadEnd.box, `a thread opened from 1500px down the Feed starts at its end, with its box in view (${href}: ${JSON.stringify(threadEnd)})`);
  const threadY = await iphone.js<number>(`(scrollTo(0, document.documentElement.scrollHeight), Math.round(scrollY))`);
  await iphone.js(`history.back()`);
  await sleep(500);
  const backY = await iphone.js<number>(`Math.round(scrollY)`);
  check(threadY > 0 && backY === feedY, `Back from a thread scrolled to ${threadY}px puts the Feed where it was (${feedY}px, now ${backY}px)`);
  await iphone.js(`history.forward()`);
  await sleep(500);
  // The thread is asked for again, and gets back to its place as it's drawn.
  for (let i = 0; i < 40 && (await iphone.js<number>(`Math.round(scrollY)`)) !== threadY; i++) await sleep(100);
  const fwdY = await iphone.js<number>(`Math.round(scrollY)`);
  check(fwdY === threadY, `Forward puts the thread where it was (${threadY}px, now ${fwdY}px)`);
  await iphone.open("#/");
  const linkY = await iphone.js<number>(`Math.round(scrollY)`);
  check(linkY === 0, `the Feed opened from a link on that thread starts at its top (now ${linkY}px)`);
}

ws.close();
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
