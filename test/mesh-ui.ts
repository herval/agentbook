#!/usr/bin/env node
// Whether this page's machine syncs your others, on the Machines tab, in a real browser (web/components/people/
// MachineAgents.tsx's MachineDetails, MeshLine and RetryLinks in Machines.tsx). While it isn't syncing, the tab says
// why and since when, with Retry; the left nav's Machines "!" leads there. A machine that isn't linked says when it
// last linked and whether agentbook stopped trying, with Retry. While it syncs, a quiet line says the relay answers.
// What the page is answered about your machines is the browser's (Fetch); server/mesh.ts's status is the server's.
// Run: node test/mesh-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-mesh-ui-")));
const PORT = testPort(7140, 30);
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

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES"]) delete env[k];

const server = spawnAgentbook({ env, stdio: "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-mesh-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;

// What the browser is answered instead of the server, by path and method: a function of the request's body, or
// undefined to let it through.
type Fake = (body: string) => { status?: number; json: unknown } | undefined;
const fakes = new Map<string, Fake>();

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
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, resolve);
      ws!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  ws.addEventListener("message", (e) => {
    const m: Json = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!(m);
      waiting.delete(m.id);
      return;
    }
    if (m.method !== "Fetch.requestPaused") return;
    const { requestId, request } = m.params;
    const out = fakes.get(`${request.method} ${new globalThis.URL(request.url).pathname}`)?.(request.postData || "");
    if (!out) return void send("Fetch.continueRequest", { requestId }, m.sessionId);
    void send("Fetch.fulfillRequest", { requestId, responseCode: out.status || 200, responseHeaders: [{ name: "content-type", value: "application/json" }], body: Buffer.from(JSON.stringify(out.json)).toString("base64") }, m.sessionId);
  });
  return {
    async openTab(cookie: string, width = 1280, height = 900) {
      const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
      const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
      const cdp = (method: string, params: object = {}) => send(method, params, sid);
      await cdp("Runtime.enable");
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
      await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/people/*" }, { urlPattern: "*/api/mesh/*" }] });
      const eq = cookie.indexOf("=");
      if (eq > 0) await cdp("Network.setCookie", { url: URL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
      const js = async (expression: string) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
      let loads = 0;
      const go = (hash: string) => cdp("Page.navigate", { url: `${URL}/?load=${++loads}${hash}` });
      const shot = async (name: string) => {
        if (!SHOT_DIR) return;
        fs.mkdirSync(SHOT_DIR, { recursive: true });
        const { result } = await cdp("Page.captureScreenshot", { format: "png" });
        if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${name}.png`), Buffer.from(result.data, "base64"));
      };
      return { js, go, shot };
    },
  };
}

const BAD = "document.querySelector('.mesh-line--bad')?.textContent || ''";
const QUIET = "document.querySelector('.mesh-line.muted')?.textContent || ''";
const NOT_LINKED = "document.querySelector('[data-not-linked]')?.textContent || ''";
const TOAST = "document.querySelector('.toast')?.textContent || ''";
const pressRetry = (where: string) => `document.querySelector(${JSON.stringify(where)})?.querySelector('button')?.click()`;

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const auth = await req("POST", "/api/auth/test-person", { body: { username: "herval", display_name: "Herval" } });
  const cookie = auth.cookie as string;
  const real = await req("GET", "/api/people/herval", { cookie });
  check(real.status === 200 && real.user, "herval's own page answers");

  // hervalm5's page can't reach the relay, and brick-3-herval stopped linking a while ago.
  const ago = (min: number) => new Date(Date.now() - min * 60e3).toISOString();
  const at = ago(0);
  const devices = [{ id: "d1", name: "hervalm5", created: at, online: true }];
  let mesh: Json = { relay: { ok: ago(90), error: "fetch failed", since: ago(42) }, iroh: null, trouble: "agentbook's relay isn't answering this machine." };
  let notLinked: Json[] = [{ id: "m3", name: "brick-3-herval", platform: "darwin", seen: ago(30), why: "connect ECONNREFUSED 192.0.2.3:4311", linked_at: ago(180), gave_up: true }];
  fakes.set("GET /api/people/herval", () => ({ json: { ...real, status: undefined, cookie: undefined, devices, mesh, not_linked: notLinked } }));
  const retries: number[] = [];
  fakes.set("POST /api/mesh/retry", () => {
    retries.push(Date.now());
    mesh = { relay: { ok: ago(0), error: null, since: null }, iroh: null, trouble: null };
    notLinked = [];
    return { json: { status: mesh } };
  });

  const browser = await connectChrome();
  const tab = await browser.openTab(cookie);

  // ---------- not syncing: why, since when, and Retry ----------
  await tab.go("#/people/herval/machines");
  check(await until(async () => /Not syncing/.test(String(await tab.js(BAD)))), `the Machines tab says it isn't syncing (${await tab.js(BAD)})`);
  const bad = String(await tab.js(BAD));
  check(/relay isn't answering this machine/.test(bad) && /Since 42m ago/.test(bad) && /last answered/.test(bad), `with why, since when, and when the relay last answered (${bad})`);
  check((await tab.js(`document.querySelector('.mesh-line--bad button')?.textContent`)) === "Retry", "and a Retry button");
  const off = String(await tab.js(NOT_LINKED));
  check(/brick-3-herval/.test(off) && /ECONNREFUSED 192\.0\.2\.3:4311\./.test(off) && /Last linked 3h ago/.test(off) && /stopped trying: Retry tries again/.test(off), `a machine that isn't linked says when it last linked and that agentbook stopped trying (${off})`);
  check((await tab.js(`document.querySelector('[data-not-linked] button')?.textContent`)) === "Retry", "with Retry beside it");
  await tab.shot("mesh-not-syncing");

  // On a phone, Retry stays on the screen.
  const phone = await browser.openTab(cookie, 390, 844);
  await phone.go("#/people/herval/machines");
  check(await until(async () => (await phone.js(`(document.querySelector('.mesh-line--bad button')?.getBoundingClientRect().right || 999) <= 390`)) === true), "on a phone Retry fits on the screen");
  await phone.shot("mesh-phone");

  // ---------- Retry: this page tries again, and says how it went ----------
  await tab.js(pressRetry(".mesh-line--bad"));
  check(await until(() => Promise.resolve(retries.length === 1)), "Retry asks this page's machine to try again");
  check(await until(async () => /Tried again: your machines are linked/.test(String(await tab.js(TOAST)))), `and says it worked (${await tab.js(TOAST)})`);
  check(await until(async () => !(await tab.js(BAD)) && /Syncing through agentbook's relay/.test(String(await tab.js(QUIET)))), `then the tab says it syncs (${await tab.js(QUIET)})`);
  check(!(await tab.js(NOT_LINKED)), "and the machine that wasn't linked is off the Not linked list");
  await tab.shot("mesh-syncing");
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
