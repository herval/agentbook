#!/usr/bin/env node
// Machines on Fly.io, on the page, in a real browser: Add machine connects Fly.io and goes on to a new machine there,
// with its sizes and what each costs at most; the machine's page shows the code to say yes to, its cost and its limit;
// and nothing of it says boat or exe.dev. Against a stand-in Fly.io (test/fake-sprites.ts).
// Run: node test/sprites-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { startSprites } from "./fake-sprites.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sprites-ui-")));
const PORT = testPort(7950, 30);
const URL = `http://127.0.0.1:${PORT}`;
const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(f: () => Promise<T>, ms = 20e3): Promise<T | null> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await f().catch(() => null);
    if (v) return v;
    await sleep(120);
  }
  return null;
};

async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}

const fly = await startSprites();
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_SPRITES_API_URL: fly.url, AGENTBOOK_IMAGE_POLL_MS: "200", AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES"]) delete env[k];

const server = spawnAgentbook({ env, stdio: "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-su-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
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
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const auth = await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } });
  const cookie = auth.cookie as string;

  const DLG = "document.querySelector('dialog[open]')";
  const TITLE = `(${DLG}?.querySelector('.viewer-t')?.textContent || '')`;
  const text = (el: string) => `(${el}?.innerText || '').replace(/\\s+/g, ' ').trim()`;
  const click = (label: string) => `(() => { const b = [...(${DLG}?.querySelectorAll('button') || [])].find((b) => (b.getAttribute('aria-label') || b.textContent).trim() === ${JSON.stringify(label)}); b?.click(); return !!b; })()`;
  const type = (name: string, v: string) => `(() => { const i = ${DLG}?.querySelector('[name="${name}"]'); if (!i) return false; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set.call(i, ${JSON.stringify(v)}); i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`;
  // What a form leaves out: "Its name", and a caption beside a label.
  const WORDY = `[...${DLG}.querySelectorAll('*')].filter((e) => (!e.children.length && /^\\s*Its\\b/.test(e.textContent)) || e.matches('.field > span small, legend small')).map((e) => e.textContent.trim()).join(' | ')`;

  const browser = await connectChrome();
  const tab = await browser.openTab(`${URL}/#/people/oscar/machines?open=machine`, cookie, 1180, 900, false);
  const sees = (expression: string) => until(() => tab.js(expression));

  // ---------- Add machine: connect Fly.io, and go straight on to a machine there ----------
  check(await sees(`${TITLE} === 'Add machine' && /Fly\\.io/.test(${text(DLG)})`), "Add machine lists Fly.io beside exe.dev and boat");
  await tab.shot("add-machine");
  await tab.js(click("Connect Fly.io"));
  check(await sees(`${TITLE} === 'Connect Fly.io' && /Sprites token/.test(${text(DLG)}) && /with full access/.test(${text(DLG)})`), "Connect asks for a Sprites token, and says where it's from");
  check(await tab.js(`[...${DLG}.querySelectorAll('select')].map((e) => e.name + '=' + e.selectedOptions[0].textContent).join()`) === "setting:size=default,setting:idle=15 minutes,setting:limit=25 dollars a month", "with a size, idle minutes and a limit picked already");
  const said = String(await tab.js(WORDY));
  await tab.shot("connect-fly");
  await tab.js(type("api_key", "fm2_not-it"));
  await tab.js(click("Connect and continue"));
  check(await sees(`/doesn't take this token/.test(${text(`${DLG}?.querySelector('.auth-err')`)})`), "a token Fly refuses is said in the form");
  await tab.js(type("api_key", fly.token));
  await tab.js(click("Connect and continue"));
  check(await sees(`${TITLE} === 'New machine on Fly.io' && ${DLG}.querySelector('select[name=size]')?.selectedOptions[0].textContent === 'default · 4 vCPU, 8 GB · up to $0.33 an hour'`), "a token it takes goes on to a new machine, each size with what it costs at most");
  check(await tab.js(`${DLG}.querySelector('input[name=name]').placeholder`) === "sprite-machine", "the name it would get says what it is");
  check(!/boat|exe\.dev/.test(String(await tab.js(text(DLG)))), "and nothing there says boat or exe.dev");
  const said2 = String(await tab.js(WORDY));
  check(!said && !said2, `a label says what its box is, and no more (${said}${said2})`);
  await tab.shot("new-fly");
  await tab.js(type("name", "web-1"));
  await tab.js(type("size", "small"));
  await tab.js(click("Make the machine"));
  check(await until(async () => fly.sprites.get("web-1")?.config?.max_cpus === 2), "Make the machine makes the Sprite, of the size picked");

  // ---------- its machine's page ----------
  fly.set({ log: { "web-1": "::step Node\n::ok 0\n::step agentbook\n::ok 11\n::step Sign in to your agentbook\nTo add web-1 to your agentbook, open this, sign in, and check it shows WDJB-MJHT:\n\n    https://relay.test/link?code=WDJB-MJHT\n\nWaiting for you…\n" } });
  await until(async () => !!fly.sprites.get("web-1").spend_limit);
  fly.sprites.get("web-1").spend_limit.month_spend_cents = 640;
  await until(async () => ((await req("GET", "/api/machines/web-1", { cookie })) as Json).cloud?.login);
  const SPRITE = `[...document.querySelectorAll('button')].find((b) => /^Sprite$/.test(b.textContent.trim()))`;
  const SHEET = "document.querySelector('.mc-sheet[open]')";
  const two = await browser.openTab(`${URL}/#/machines/web-1`, cookie, 1180, 1100, false);
  check(await until(() => two.js(`(() => { const b = ${SPRITE}; b?.click(); return !!b; })()`)), "its page has a Sprite tab");
  const page = String(await until(() => two.js(`/Say yes to/.test(${text(SHEET)}) && /6\\.40/.test(${text(SHEET)}) && ${text(SHEET)}`)));
  check(/Access Activity Sprite Sprite Sleeps when idle/.test(page) && /Say yes to WDJB-MJHT/.test(page), "which shows the code to say yes to");
  check(/\$6\.40 this month up to \$25 a month/.test(page), `what it cost this month, and the most it may (${(/.{0,10}this month.{0,24}/.exec(page) || [""])[0]})`);
  check(/fly sprites console -s web-1/.test(page) && !/boat|exe\.dev|\bIts\b/.test(page), `and Fly's own way to a shell, with nothing that says boat, exe.dev or "Its" (${(/.{0,30}(boat|exe\.dev|\bIts\b).{0,30}/.exec(page) || [""])[0]})`);
  await two.shot("sprites-machine");
  // Every tab of it: no line that starts with "Its", said or in a box.
  const ITS = `[...${SHEET}.querySelectorAll('*')].flatMap((e) => [e.children.length ? '' : e.textContent, e.getAttribute('placeholder') || '', e.getAttribute('aria-label') || '']).filter((t) => /^\\s*its\\b/i.test(t)).join(' | ')`;
  const its: string[] = [];
  for (const t of ["Access", "Activity", "Sprite"]) {
    await two.js(`[...${SHEET}.querySelectorAll('[role=tab]')].find((b) => b.textContent.startsWith('${t}')).click()`);
    await until(() => two.js(`${SHEET}.querySelector('[role=tab][aria-selected=true]').textContent.startsWith('${t}')`));
    its.push(String(await two.js(ITS)));
  }
  check(!its.join(""), `no line on any of its tabs starts with "Its" (${its.filter(Boolean).join(" | ")})`);

  // ---------- Connectors, and a phone ----------
  const three = await browser.openTab(`${URL}/#/people/oscar/settings/connectors`, cookie, 1180, 900, false);
  const CARD = `document.querySelector('.cl-card[aria-label="Fly.io"]')`;
  const card = String(await until(() => three.js(`/web-1/.test(${text(CARD)}) && ${text(CARD)}`)));
  check(/oscars-machines on Fly\.io/.test(card) && /default · 15m idle · up to \$25 a month/.test(card) && /New machine/.test(card) && !/wallet|boat|image/i.test(card), `its card says whose it is, its machine and its defaults (${card.slice(0, 160)})`);
  await three.shot("sprites-connector");
  const phone = await browser.openTab(`${URL}/#/machines/web-1`, cookie, 390, 844, true);
  await until(() => phone.js(`(() => { const b = ${SPRITE}; b?.click(); return !!b; })()`));
  await until(() => phone.js(`/6\\.40/.test(${text(SHEET)})`));
  check(await phone.js(`document.documentElement.scrollWidth <= innerWidth && ${SHEET}.scrollWidth <= ${SHEET}.clientWidth`), "on a phone nothing runs off the side");
  await phone.shot("sprites-phone");
} finally {
  ws?.close();
  try {
    process.kill(-chrome.pid!, "SIGTERM");
  } catch {}
  try {
    server.kill("SIGTERM");
  } catch {}
  await fly.close();
  await sleep(300);
  fs.rmSync(chromeProfile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
