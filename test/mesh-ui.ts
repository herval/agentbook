#!/usr/bin/env node
// Whether this page's machine syncs your others, on the Machines tab, in a real browser (web/components/people/
// MachinesTab.tsx, with RetryLinks and RemoveMachine in Machines.tsx). While it isn't syncing, the tab says why and
// since when, with Retry; the left nav's Machines "!" leads there. A machine that isn't linked says why and when it last
// linked, with Remove, which takes it off your agentbook, and one Retry for all of them. While it syncs, the tab says
// nothing of it. On a phone a long name leaves its row, and its panel's roles and Unlink, on the screen.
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
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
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

const BAD = "document.querySelector('#set-machines .set-needs')?.textContent || ''";
const NOT_LINKED = "document.querySelector('#set-not-linked')?.textContent || ''";
const retryIn = (where: string) => `[...(document.querySelector(${JSON.stringify(where)})?.querySelectorAll('button') || [])].find((b) => b.textContent === 'Retry')`;
const TOAST = "document.querySelector('.toast')?.textContent || ''";

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const auth = await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } });
  const cookie = auth.cookie as string;
  const real = await req("GET", "/api/people/oscar", { cookie });
  check(real.status === 200 && real.user, "oscar's own page answers");

  // orchard's page can't reach the relay, and tower-2-oscar stopped linking a while ago.
  const ago = (min: number) => new Date(Date.now() - min * 60e3).toISOString();
  const at = ago(0);
  const devices = [{ id: "d1", name: "orchard", created: at, online: true }];
  let mesh: Json = { relay: { ok: ago(90), error: "fetch failed", since: ago(42) }, iroh: null, trouble: "agentbook's relay isn't answering this machine." };
  let hubs: Json | undefined;
  let notLinked: Json[] = [{ id: "m3", name: "tower-2-oscar", platform: "darwin", seen: ago(30), why: "connect ECONNREFUSED 192.0.2.3:4311", linked_at: ago(180), gave_up: true }];
  fakes.set("GET /api/people/oscar", () => ({ json: { ...real, status: undefined, cookie: undefined, devices, mesh, not_linked: notLinked, ...(hubs ? { hubs } : {}) } }));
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
  await tab.go("#/people/oscar/machines");
  check(await until(async () => /Not syncing/.test(String(await tab.js(BAD)))), `the Machines tab says this machine isn't syncing (${await tab.js(BAD)})`);
  const bad = String(await tab.js(BAD));
  check(/relay isn't answering this machine/.test(bad) && /Since 42m ago/.test(bad), `with why, and since when (${bad})`);
  check(await tab.js(`!!${retryIn("#set-machines .set-needs")}`), "and a Retry button");
  const off = String(await tab.js(NOT_LINKED));
  check(/tower-2-oscar/.test(off) && /ECONNREFUSED 192\.0\.2\.3:4311\./.test(off) && /Last linked 3h ago/.test(off), `a machine that isn't linked says why, and when it last linked (${off})`);
  check(!(await tab.js(`!!${retryIn("#set-not-linked")}`)) && /Remove/.test(off), "with Remove, and no second Retry");
  await tab.shot("mesh-not-syncing");

  // On a phone, Retry stays on the screen.
  const phone = await browser.openTab(cookie, 390, 844);
  await phone.go("#/people/oscar/machines");
  check(await until(async () => (await phone.js(`(${retryIn("#set-machines .set-needs")}?.getBoundingClientRect().right || 999) <= 390`)) === true), "on a phone Retry fits on the screen");
  await phone.shot("mesh-phone");

  // ---------- Retry: this page tries again, and says how it went ----------
  await tab.js(`${retryIn("#set-machines .set-needs")}.click()`);
  check(await until(() => Promise.resolve(retries.length === 1)), "Retry asks this page's machine to try again");
  check(await until(async () => /Your machines are linked\./.test(String(await tab.js(TOAST)))), `and says it worked (${await tab.js(TOAST)})`);
  check(await until(async () => !(await tab.js(BAD))), `then the tab says nothing of it (${await tab.js(BAD)})`);
  check(!(await tab.js(NOT_LINKED)), "and the machine that wasn't linked is off the Not linked list");
  await tab.shot("mesh-syncing");

  // ---------- Remove: three of one name, each by its id, after a second press ----------
  const row = (i: number) => `document.querySelectorAll('#set-not-linked li')[${i}]`;
  const remove = (i: number) => `[...(${row(i)}?.querySelectorAll('button') || [])].find((b) => /Remove/.test(b.textContent))`;
  const rowsNow = async () => Number(await phone.js("document.querySelectorAll('#set-not-linked li').length"));
  const why = "This machine can't reach harbor-runtime over iroh (no answer in 10 s).";
  notLinked = ["r1", "r2", "r3"].map((id) => ({ id, name: "harbor-runtime", platform: "linux", seen: ago(60), why, linked_at: null, gave_up: false }));
  const removed: string[] = [];
  for (const id of ["r1", "r2", "r3"])
    fakes.set(`POST /api/mesh/not-linked/${id}/remove`, () => {
      removed.push(id);
      notLinked = notLinked.filter((m) => m.id !== id);
      return { json: { removed: "harbor-runtime" } };
    });
  // With a linked machine whose name is long, off, and your hubs' roles beside it.
  const long = "harbor-bot-vm-16067601";
  devices.push({ id: "d2", name: long, created: at, online: false, linked: { url: null, takes: false, signs: true, iroh: true, path: null, linked_at: null } } as Json as (typeof devices)[number]);
  hubs = { signed: true, can: true, here: "hub", primary: null, machines: [{ id: "m1", name: "orchard", hub: true }, { id: "m2", name: long, hub: false }] };
  await phone.go("#/people/oscar/machines");
  check(await until(async () => (await rowsNow()) === 3), `three machines of one name aren't linked (${await rowsNow()})`);
  check(await phone.js(`!!${retryIn("#set-not-linked")}`), "with one Retry for all three");
  const ROW = `[...document.querySelectorAll('#set-machines .set-name button')].find((b) => b.textContent === "${long}")`;
  check((await phone.js(`(() => { const li = ${ROW}.closest('li'), r = li.getBoundingClientRect(); return [...li.querySelectorAll('.set-name, .set-end')].every((x) => x.getBoundingClientRect().right <= r.right) && r.right <= 390 && document.documentElement.scrollWidth <= 390; })()`)) === true, "on a phone, a long name leaves its row on the screen");
  await phone.js(`${ROW}.scrollIntoView({ block: "center" })`);
  await phone.shot("mesh-phone-long-name");
  await phone.js(`${ROW}.click()`);
  await until(() => phone.js("!!document.querySelector('dialog[open] [data-role]')"));
  check((await phone.js(`(() => { const d = document.querySelector('dialog[open]'); return [d, ...d.querySelectorAll('.seg, .modal-f .btn')].every((x) => x.getBoundingClientRect().right <= 390) && d.querySelector('.modal-f .btn').textContent === 'Unlink'; })()`)) === true, "and its panel's roles and Unlink too");
  await phone.js("document.querySelector('dialog[open] [aria-label=Close]').click()");
  check((await phone.js(`(${remove(1)}?.getBoundingClientRect().right || 999) <= 390`)) === true, "and so does Remove");
  await phone.js("document.querySelector('#set-not-linked').scrollIntoView()");
  await phone.shot("mesh-phone-remove");
  await phone.js(`${remove(1)}.click()`);
  check(await until(async () => (await phone.js(`${remove(1)}?.textContent`)) === "Remove?"), "Remove asks first");
  check(!removed.length, "and takes nothing off yet");
  await phone.js(`${remove(1)}.click()`);
  check(await until(async () => removed.join() === "r2" && (await rowsNow()) === 2), `a second press takes off that one alone (${removed})`);
  check(/Removed harbor-runtime\./.test(String(await phone.js(TOAST))), `and says so (${await phone.js(TOAST)})`);
  check((await phone.js(`${remove(1)}?.textContent`)) === "Remove", "the next one's Remove asks again");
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
