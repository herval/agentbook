#!/usr/bin/env node
// Your machines' roles on the Machines tab, in a real browser (web/components/people/MachinesTab.tsx, HubSwitch in
// Machines.tsx; design/hubs-and-spokes.md). Each card has two options, Hub and Spoke. With no list signed neither is
// picked, and picking Hub asks this page to sign [that machine] (your passkey is the confirmation). Signed, the card's
// role is picked; a hub's card says how many changes it lacks of another machine; the last hub can't be made a spoke;
// and a spoke's page shows the roles without letting you change them. Its facts say what they mean in plain words. A machine logged out
// (Disconnect, Unlink) is off the Machines, Agents and Workspaces tabs, though its agent and checkout are still on the page.
// What the page is answered about your machines is the browser's (Fetch), as a page linked to others has them:
// test/hubs.ts checks what the server says and does for real.
// Run: node test/hubs-ui.ts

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

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-hubs-ui-")));
const PORT = testPort(7100, 30);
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
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-hubs-chrome-")));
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
      await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/people/*" }, { urlPattern: "*/api/mesh/*" }, { urlPattern: "*/api/q/side*" }] });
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

// A machine's card; its role options, the role they show (hub, spoke or unset), and pressing one.
const card = (name: string) => `document.querySelector('.machine-card[aria-label=${JSON.stringify(name)}]')`;
const seg = (name: string) => `${card(name)}?.querySelector('[data-role]')`;
const roleOf = (name: string) => `${seg(name)}?.dataset.role || ''`;
const options = (name: string) => `[...(${seg(name)}?.querySelectorAll('button') || [])].map((b) => b.textContent + (b.getAttribute('aria-checked') === 'true' ? '*' : '') + (b.disabled ? '-' : '')).join(' ')`;
const press = (name: string, label: string) => `[...(${seg(name)}?.querySelectorAll('button') || [])].find((b) => b.textContent === ${JSON.stringify(label)})?.click()`;
const cardText = (name: string) => `${card(name)}?.textContent || ''`;
const TOAST = "document.querySelector('.toast')?.textContent || ''";
const NOTE = "document.querySelector('[data-hubs-note]')?.textContent || ''";

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const auth = await req("POST", "/api/auth/test-person", { body: { username: "herval", display_name: "Herval" } });
  const cookie = auth.cookie as string;
  const real = await req("GET", "/api/people/herval", { cookie });
  check(real.status === 200 && real.user, "herval's own page answers");

  // Three machines of his: two with a page, one without; brick-3-herval's work isn't all on hervalm5 yet.
  const at = new Date().toISOString();
  const devices = [
    { id: "d1", name: "hervalm5", created: at, online: true },
    { id: "d2", name: "brick-3-sandbox", created: at, online: true, signs: false, server_here: true },
    { id: "d3", name: "brick-3-herval", created: at, online: true, sent: { hervalm5: { behind: 3, all_at: null } } },
  ];
  let hubs: Json = { signed: null, here: "hub", can: true, machines: [{ id: "m1", name: "hervalm5", hub: true, page: true }, { id: "m2", name: "brick-3-sandbox", hub: true, page: true }, { id: "m3", name: "brick-3-herval", hub: false, page: false }] };
  const door = { ...(real.door || {}), machine: "brick-3-sandbox", state: "up" };
  fakes.set("GET /api/people/herval", () => ({ json: { ...real, status: undefined, cookie: undefined, devices, hubs, door } }));
  const signed: Json[] = [];
  fakes.set("POST /api/mesh/hubs", (body) => {
    const b = JSON.parse(body || "{}");
    signed.push(b);
    hubs = { ...hubs, signed: at, machines: hubs.machines.map((m: Json) => ({ ...m, hub: b.hubs.includes(m.id) })) };
    return { json: { hubs: b.hubs } };
  });

  const browser = await connectChrome();
  const tab = await browser.openTab(cookie);

  // ---------- no list signed: Hub and Spoke on each card, neither picked ----------
  await tab.go("#/people/herval/machines");
  check(await until(() => tab.js(`!!${card("brick-3-herval")}`)), "the Machines tab has a card for each machine");
  check(await until(async () => (await tab.js(options("hervalm5"))) === "Hub Spoke"), `hervalm5's card offers Hub and Spoke, neither picked (${await tab.js(options("hervalm5"))})`);
  check((await tab.js(roleOf("brick-3-sandbox"))) === "unset" && (await tab.js(roleOf("brick-3-herval"))) === "unset", "and so do the others");
  check(/No hub picked yet/.test(String(await tab.js(NOTE))), `the tab says no hub is picked yet (${await tab.js(NOTE)})`);
  check(/3 changes from brick-3-herval aren't here yet/.test(String(await tab.js(cardText("hervalm5")))), "a hub's card says how many changes of another machine it lacks");
  const sandbox = String(await tab.js(cardText("brick-3-sandbox")));
  check(/contacts reach you here/.test(sandbox) && /runs its own page/.test(sandbox) && !/door|Its own server/.test(sandbox), `its facts say what they mean (${sandbox.slice(0, 160)})`);
  await tab.shot("hubs-unset");

  // ---------- Hub on hervalm5: one press asks this page to sign [it] ----------
  await tab.js(press("hervalm5", "Hub"));
  check(await until(() => Promise.resolve(signed.length === 1)), "picking Hub asks this page to sign the list");
  check(JSON.stringify(signed[0]?.hubs) === JSON.stringify(["m1"]), `with hervalm5 alone on it (${JSON.stringify(signed[0])})`);
  check(await until(async () => (await tab.js(options("hervalm5"))) === "Hub* Spoke"), `then hervalm5 has Hub picked (${await tab.js(options("hervalm5"))})`);
  check(await until(async () => (await tab.js(roleOf("brick-3-sandbox"))) === "spoke" && (await tab.js(roleOf("brick-3-herval"))) === "spoke"), "and the others Spoke");
  check(/A new machine is a spoke/.test(String(await tab.js(NOTE))), `the tab says what hubs and spokes are (${await tab.js(NOTE)})`);
  await tab.shot("hubs-signed");

  // On a phone, too: the options fit on each card.
  const phone = await browser.openTab(cookie, 390, 844);
  await phone.go("#/people/herval/machines");
  check(await until(async () => (await phone.js(`(${seg("brick-3-herval")}?.getBoundingClientRect().right || 999) <= 390`)) === true), "on a phone the options fit on the card");
  await phone.shot("hubs-phone");

  // ---------- your only hub can't become a spoke ----------
  await tab.js(press("hervalm5", "Spoke"));
  check(await until(async () => /Keep at least one hub/.test(String(await tab.js(TOAST)))), "Spoke on your only hub says to keep one");
  check(signed.length === 1, "and signs nothing");

  // ---------- Hub on a second machine: both on the list ----------
  await tab.js(press("brick-3-sandbox", "Hub"));
  check(await until(() => Promise.resolve(signed.length === 2)), "Hub on another machine signs again");
  check(JSON.stringify(signed[1]?.hubs) === JSON.stringify(["m1", "m2"]), `with both hubs on it (${JSON.stringify(signed[1])})`);
  check(await until(async () => (await tab.js(roleOf("brick-3-sandbox"))) === "hub"), "and brick-3-sandbox is a hub");

  // ---------- a spoke's page: the roles, not to change ----------
  hubs = { ...hubs, here: "spoke", can: false };
  await tab.go("#/people/herval/machines");
  check(await until(async () => /This machine is a spoke/.test(String(await tab.js(NOTE)))), "a spoke's page says it's a spoke");
  check(await until(async () => (await tab.js(options("hervalm5"))) === "Hub*- Spoke-"), `and shows each role, not to change (${await tab.js(options("hervalm5"))})`);

  // ---------- a machine logged out: off the tabs ----------
  // brick-3, off, with an agent and a checkout of a workspace on the page; then logged out (server/api/views.ts):
  // its agent says machine_gone, and the page's data names it in machines_gone.
  hubs = { ...hubs, here: "hub", can: true };
  const side = await req("GET", "/api/q/side", { cookie });
  check(side.status === 200 && side.records && side.order, "the page's own data answers");
  const sideWith = (gone: boolean) => ({
    records: {
      ...side.records,
      "agent:old-claude": { id: "old-claude", name: "Claude", kind: "claude", machine: "brick-3", mine: true, owner: "herval", visibility: "private", offline: true, ...(gone ? { machine_gone: true } : { machine_off: true }) },
      "folder:brick-3|/Users/herval/dev/old": { root: "/Users/herval/dev/old", name: "old", remote: "github.com/herval/old", machine: "brick-3", sessions: 1 },
      "workspace:ws-old": { id: "ws-old", name: "old", repo: "github.com/herval/old", folders: [], owner: "herval", visibility: "private", created: at },
    },
    order: { ...side.order, agent: [...(side.order.agent || []), "agent:old-claude"], folder: [...(side.order.folder || []), "folder:brick-3|/Users/herval/dev/old"], workspace: [...(side.order.workspace || []), "workspace:ws-old"] },
    data: { ...side.data, machines_gone: gone ? ["brick-3"] : [] },
  });
  const cards = () => tab.js(`[...document.querySelectorAll('.machine-card')].map((c) => c.getAttribute('aria-label')).join(',')`);
  fakes.set("GET /api/q/side", () => ({ json: sideWith(false) }));
  await tab.go("#/people/herval/machines");
  check(await until(async () => /brick-3,|brick-3$/.test(String(await cards()))), `off, brick-3 has its card on Machines, from its agent and checkout (${await cards()})`);
  await tab.go("#/people/herval/workspaces");
  check(await until(async () => /brick-3,|brick-3$/.test(String(await cards()))), `and on Workspaces (${await cards()})`);
  fakes.set("GET /api/q/side", () => ({ json: sideWith(true) }));
  await tab.go("#/people/herval/machines");
  check(await until(async () => !!(await tab.js(`!!${card("hervalm5")}`))) && !/brick-3,|brick-3$/.test(String(await cards())), `logged out, it's off Machines (${await cards()})`);
  check(/^3 machines/.test(String(await tab.js(`document.querySelector('.machine-page-head .muted')?.textContent || ''`))), `which counts your three others (${await tab.js(`document.querySelector('.machine-page-head .muted')?.textContent || ''`)})`);
  await tab.shot("machine-gone");
  await tab.go("#/people/herval/agents");
  check(await until(async () => !!(await tab.js(`!!${card("hervalm5")}`))) && !/brick-3,|brick-3$/.test(String(await cards())), `and off Agents (${await cards()})`);
  await tab.go("#/people/herval/workspaces");
  check(await until(async () => !!(await tab.js(`!!${card("hervalm5")}`))) && !/brick-3,|brick-3$/.test(String(await cards())), `and off Workspaces (${await cards()})`);
  check(/Workspaces without a checkout/.test(String(await tab.js("document.querySelector('.machine-agents')?.textContent || ''"))), "where its workspace has no checkout now");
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
