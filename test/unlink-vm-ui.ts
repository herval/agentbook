#!/usr/bin/env node
// Which cloud a machine runs in, on its row, and Unlink asking what becomes of the VM, in a real browser
// (web/components/people/MachinesTab.tsx, machines/UnlinkMachine.tsx). A machine that joined by hand in an exe.dev VM
// or a Fly.io Sprite says so on its row, and one of your own doesn't. Disconnect (Unlink, for one linked through the
// relay) has one switch, to delete the VM too: the one it says it's in, or one you pick when it doesn't say, with the
// ones another machine of yours is in not offered. With no connector for that cloud, it offers to connect one. Deleted, the VM is
// gone from the stand-in exe.dev and the machine from the page; left, only the machine is. Your own machine keeps its
// two presses. Your seat on someone else's machine has nothing to set about its sandbox, which is theirs. What the
// server refuses and does is test/unlink-vm.ts's.
// Run: node test/unlink-vm-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { startExe } from "./fake-exe.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-unlink-vm-ui-")));
const PORT = testPort(7180);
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
let cookie = "";
async function req(method: string, p: string, body?: unknown): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...((await r.json().catch(() => ({}))) as Json) };
}

const exe = await startExe({ vms: ["web", "api-box", "spare"].map((vm_name) => ({ vm_name, status: "running" })) });
const common: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", CLAUDE_CONFIG_DIR: path.join(BASE, "claude"), AGENTBOOK_CLONE_DIR: path.join(BASE, "dev") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_HUB_TOKEN", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_VM", "CLAUDE_JOB_DIR"]) delete common[k];
const servers = [spawnAgentbook({ env: { ...common, AGENTBOOK_HOME: path.join(BASE, "orchard"), AGENTBOOK_PORT: String(PORT), AGENTBOOK_MACHINE: "orchard", AGENTBOOK_EXE_API_URL: exe.url }, stdio: "ignore" })];
// A machine of oscar's that logs in by hand, in the VM it says it's in (none: his own).
async function join(name: string, at: number, vm: string) {
  const asked = await req("POST", "/api/devices/start", { name });
  await req("POST", "/api/devices/approve", { code: asked.code });
  const token = (await req("GET", `/api/devices/poll?poll=${encodeURIComponent(asked.poll)}`)).token;
  const port = PORT + at;
  servers.push(spawnAgentbook({ env: { ...common, AGENTBOOK_PORT: String(port), AGENTBOOK_HOME: path.join(BASE, name), AGENTBOOK_MACHINE: name, AGENTBOOK_URL: `http://127.0.0.1:${port}`, AGENTBOOK_HUB: URL, AGENTBOOK_HUB_TOKEN: token, ...(vm ? { AGENTBOOK_VM: vm } : {}) }, stdio: "ignore" }));
  return until(async () => (await req("GET", `/api/machines/${name}`)).online);
}
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-unlink-vm-chrome-")));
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
      await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/people/*" }, { urlPattern: "*/api/mesh/*" }, { urlPattern: "*/api/machines/*" }] });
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

// A machine's row, and the red button at the foot of its panel: Unlink or Disconnect.
const row = (name: string) => `[...document.querySelectorAll('#set-machines .set-name button')].find((b) => b.textContent === ${JSON.stringify(name)})?.closest('li')`;
const LEAVE = "document.querySelector('dialog[open] .modal-f .set-red')";
const cloudOn = (name: string) => `${row(name)}?.querySelector('[data-cloud]')?.textContent || ''`;
const MODAL = "document.querySelector('dialog[open] form')";
const text = "(document.querySelector('dialog[open]')?.textContent || '')";
const vms = `[...(${MODAL}?.querySelectorAll('select option') || [])].map((o) => o.textContent + (o.selected ? '*' : '')).join(', ')`;
const button = `${MODAL}?.querySelector('button[type=submit]')`;
const flip = `${MODAL}?.querySelector('input[role=switch]')`;
const buttons = `[...document.querySelectorAll('dialog[open] button')].map((b) => b.getAttribute('aria-label') || b.textContent).join(', ')`;

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  cookie = (await req("POST", "/api/auth/test-person", { username: "oscar", display_name: "Oscar" })).cookie as string;
  check((await join("web", 60, "exe/web")) && (await join("api", 120, "exe")) && (await join("shop", 180, "sprites")) && (await join("tower", 240, "")), "four machines of oscar's log in: two in exe.dev VMs, one in a Sprite, one of his own");
  const made = await req("POST", "/api/connectors", { kind: "exe", api_key: exe.token });
  check(made.status === 200, `with exe.dev connected (${made.error || made.status})`);

  // shop is linked through the relay, as the browser is told: its panel says Unlink, and its first press is refused.
  const unlinks: Json[] = [];
  const real = await req("GET", "/api/people/oscar");
  const linked = { url: null, signs: true, takes: true, path: null, why: null };
  fakes.set("GET /api/people/oscar", () => ({ json: { ...real, status: undefined, cookie: undefined, devices: real.devices.map((d: Json) => (d.name === "shop" ? { ...d, linked } : d)) } }));
  fakes.set("POST /api/mesh/shop/unlink", (body) => {
    unlinks.push(JSON.parse(body || "{}"));
    return unlinks.length > 1 ? { json: { unlinked: "shop", told: true } } : { status: 409, json: { error: "shop is off, and hadn't sent everything to your hubs: orchard lacks 3 changes. Unlinked now, shop keeps the only copy.", sure: true } };
  });

  const browser = await connectChrome();
  const tab = await browser.openTab(cookie);
  const phone = await browser.openTab(cookie, 390, 844);
  type Tab = typeof tab;
  const open = async (t: Tab, name: string) => {
    await t.js(`${row(name)}?.querySelector('.set-name button').click()`);
    await until(() => t.js(`!!${LEAVE}`));
    await t.js(`${LEAVE}.click()`);
  };

  // ---------- which cloud, on the row ----------
  await tab.go("#/people/oscar/machines");
  await until(() => tab.js(`!!${row("tower")} && !!${row("web")}`));
  const says = async () => [await tab.js(cloudOn("web")), await tab.js(cloudOn("api")), await tab.js(cloudOn("shop")), await tab.js(cloudOn("tower")), await tab.js(cloudOn("orchard"))].join("|");
  check(await until(async () => (await says()) === "exe.dev|exe.dev|Fly.io||"), `each row says which cloud its machine runs in, and nothing for your own (${await says()})`);
  await tab.shot("machines");

  // ---------- no connector: leave it, or connect ----------
  await open(tab, "shop");
  check(await until(async () => /Unlink shop\?/.test(String(await tab.js(text)))), "Unlink asks, for a machine in a Sprite");
  check(await until(async () => /Connect Fly\.io to delete the Sprite too/.test(String(await tab.js(text)))) && !(await tab.js(`!!${flip}`)), `with no Fly.io connected, it offers to connect it (${await tab.js(text)})`);
  await tab.shot("unlink-no-connector");
  await tab.js(`${button}.click()`);
  check(await until(async () => /orchard lacks 3 changes/.test(String(await tab.js(text)))) && (await tab.js(`${button}.textContent`)) === "Unlink anyway", `a hub that lacks some of its work is said, and the button says Unlink anyway (${await tab.js(`${button}.textContent`)})`);
  await tab.js(`${button}.click()`);
  check(await until(async () => unlinks.length === 2 && unlinks[1].sure === true && !(await tab.js(`!!${MODAL}`))), `pressed again, it's unlinked (${JSON.stringify(unlinks)})`);
  fakes.clear();

  // ---------- left there ----------
  await tab.go("#/people/oscar/machines");
  await until(() => tab.js(`!!${row("tower")}`));
  await open(tab, "tower");
  check(await until(async () => (await tab.js(`${LEAVE}?.textContent`)) === "Disconnect tower?") && !(await tab.js(`!!${MODAL}`)), "your own machine asks nothing about a VM: a second press, as before");
  await tab.js("document.querySelector('dialog[open] [aria-label=Close]').click()");
  await until(() => tab.js("!document.querySelector('dialog[open]')"));

  // ---------- your seat on someone else's machine ----------
  // As the server tells it: the sandbox is the machine's owner's.
  const tower = await req("GET", "/api/machines/tower");
  fakes.set("GET /api/machines/tower", () => ({ json: { ...tower, status: undefined, cookie: undefined, seat: "oscar", cloud: { kind: "exe", sandbox: "ada-box", connector: null, waking: false, error: null, shared: { machine: "ada-box", owner: "ada" } } } }));
  await tab.go("#/people/oscar/machines?machine=tower");
  const rows = "[...document.querySelectorAll('dialog[open] .set-name')].map((x) => x.textContent.trim()).join()";
  check(await until(async () => /Your seat/.test(String(await tab.js(rows)))), `your seat on ada's machine is a row of its panel (${await tab.js(rows)})`);
  check(!/\bVM\b/.test(String(await tab.js(rows))), "with none for the VM: only ada links or sets that");
  await tab.shot("shared-seat");
  // This test's folders have long names, which its row for where it clones into shows.
  check(await tab.js("(() => { const b = document.querySelector('dialog[open] .modal-body'); return /Clones into/.test(b.textContent) && b.scrollWidth <= b.clientWidth; })()"), "a long folder name doesn't make the panel scroll sideways");
  await tab.go("#/people/oscar/machines?machine=tower&open=sandbox");
  check(await until(async () => /Your seat/.test(String(await tab.js(rows)))) && !/Unlink|GitHub/.test(String(await tab.js(text))), `an old address of the VM's step opens the panel, with no Unlink and no GitHub switch (${await tab.js(rows)})`);
  await tab.js("[...document.querySelectorAll('dialog[open] button')].find((b) => /Your seat/.test(b.textContent)).click()");
  check(await until(async () => /Owner@ada/.test(String(await tab.js(text)))), `and the seat says whose machine it is (${await tab.js(text)})`);
  fakes.clear();
  await tab.js("document.querySelector('dialog[open] [aria-label=Close]').click()");
  await until(() => tab.js("!document.querySelector('dialog[open]')"));

  // ---------- deleted: on a phone ----------
  await phone.go("#/people/oscar/machines");
  await until(() => phone.js(`!!${row("web")}`));
  await open(phone, "web");
  check(await until(() => phone.js(`!!${flip}`)) && !(await phone.js(`${flip}.checked`)), "Disconnect offers to delete the VM, off until you say so");
  check((await phone.js(text)) === "Disconnect web?Delete VM web on exe.devDisconnect" && (await phone.js(buttons)) === "Back, Close, Disconnect", `with nothing else to read or press (${await phone.js(text)}; ${await phone.js(buttons)})`);
  await phone.shot("unlink-phone");
  await phone.js(`${flip}.click()`);
  check(await until(async () => !(await phone.js(`${button}.disabled`))) && !(await phone.js(vms)), `on, it deletes the VM the machine says it's in, with no list to pick from (${await phone.js(vms)})`);
  check((await phone.js(`${MODAL}.getBoundingClientRect().right <= 390`)) === true, "and fits on a phone");
  await phone.shot("unlink-delete-phone");
  check(exe.vms.has("web"), "nothing is deleted before the button is pressed");
  await phone.js(`${button}.click()`);
  check(await until(async () => !exe.vms.has("web")) && exe.vms.size === 2, `pressed, web's VM is deleted, and no other (${[...exe.vms.keys()]})`);
  const off = await until(() => phone.js(`!${MODAL} && !${row("web")}`), 4000);
  await phone.shot("after-delete-phone");
  check(off, `and web is off the machines at once (${await phone.js(`[!!${MODAL}, !!${row("web")}, ${text}, document.querySelector('.toast')?.textContent].join(' / ')`)})`);

  // ---------- one that doesn't say which: you pick ----------
  await open(tab, "api");
  await until(() => tab.js(`!!${flip}`));
  await tab.js(`${flip}.click()`);
  check(await until(async () => /Which VM\?\*, api-box, spare$/.test(String(await tab.js(vms)))), `one that doesn't say which VM it's in has you pick (${await tab.js(vms)})`);
  check(await tab.js(`${button}.disabled`), "and deletes nothing before you do");
  await tab.js(`(() => { const s = ${MODAL}.querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, [...s.options].find((o) => /api-box/.test(o.textContent)).value); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  check(await until(async () => !(await tab.js(`${button}.disabled`))) && (await tab.js(`${button}.textContent`)) === "Disconnect and delete", `picked, the button says what it does (${await tab.js(`${button}.textContent`)})`);
  await tab.shot("unlink-delete");
  await tab.js(`${flip}.click()`);
  check((await tab.js(`${button}.textContent`)) === "Disconnect" && !(await tab.js(vms)), "switched off again, it's Disconnect alone");
  await tab.js(`${button}.click()`);
  check(await until(() => tab.js(`!${MODAL} && !${row("api")}`), 4000), "left there, api is off the machines at once");
  check(exe.vms.has("api-box") && exe.vms.has("spare"), `and both VMs are still on exe.dev (${[...exe.vms.keys()]})`);
} catch (e) {
  console.log(`FAIL  ${e.stack || e.message}`);
  failures++;
} finally {
  ws?.close();
  try {
    process.kill(-chrome.pid!, "SIGTERM");
  } catch {}
  for (const s of servers) {
    try {
      s.kill("SIGTERM");
    } catch {}
  }
  await exe.close();
  await sleep(500);
  fs.rmSync(chromeProfile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  fs.rmSync(BASE, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
