#!/usr/bin/env node
// The yellow banner under the top bar while a machine of yours runs an older agentbook, in a real browser
// (web/components/machines/UpdateBanner.tsx). It names the machine, the version it runs and the one that's out, and
// links to your Machines tab at that machine; with several, to the tab. One that couldn't update says so. Not for a
// machine that's off, updating, not updated from here, someone else's, or one that follows main while main has the
// same version. It isn't on your Machines tab, where each card says it. ✕ hides it until what's behind changes.
// What the page holds of your machines is the browser's (Fetch), as test/hubs-ui.ts fakes it: the server's own say in
// it is test/self-update.ts's.
// And Settings › Updates, for a machine that one of agentbook's apps runs: the Alpha releases switch, on or off as the
// machine says, off for one that's offline, not there on any other machine, and what pressing it sends.
// Run: node test/update-banner-ui.ts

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

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-update-banner-")));
const PORT = testPort(7170, 30);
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

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_MACHINE: "orchard", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES"]) delete env[k];

const server = spawnAgentbook({ env, stdio: "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-update-banner-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;

// What the browser is answered instead of the server, by path and method.
const fakes = new Map<string, () => { json: unknown }>();
// What it was sent, of those.
const sent: { path: string; body: string }[] = [];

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
    const out = fakes.get(`${request.method} ${new globalThis.URL(request.url).pathname}`)?.();
    if (request.method === "POST") sent.push({ path: new globalThis.URL(request.url).pathname, body: request.postData || "" });
    if (!out) return void send("Fetch.continueRequest", { requestId }, m.sessionId);
    void send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "application/json" }], body: Buffer.from(JSON.stringify(out.json)).toString("base64") }, m.sessionId);
  });
  return {
    async openTab(cookie: string, width = 1280, height = 900) {
      const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
      const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
      const cdp = (method: string, params: object = {}) => send(method, params, sid);
      await cdp("Runtime.enable");
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
      await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/q/side*" }, { urlPattern: "*/api/machines/*/alpha" }] });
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

const BANNER = "document.querySelector('[data-update-banner]')";
const TEXT = `${BANNER}?.querySelector('p')?.textContent || ''`;
const HREF = `${BANNER}?.querySelector('a')?.getAttribute('href') || ''`;
const SHOWN = `!!${BANNER}`;
const TOP = "!!document.querySelector('header.top')";

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const auth = await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } });
  const cookie = auth.cookie as string;
  const side = await req("GET", "/api/q/side", { cookie });
  check(side.status === 200 && side.records && side.order, "the page's own data answers");

  // The page's data with these machines of oscar's put in it, besides the server's own.
  const machine = (name: string, more: Json): Json => ({ name, mine: true, online: true, cli: "0.4.0", ...more });
  const auto = (more: Json = {}) => ({ mode: "auto", state: "behind", to: "0.4.2", ...more });
  const sideWith = (list: Json[]) => ({
    records: { ...side.records, ...Object.fromEntries(list.map((m) => [`machine:${m.name}`, m])) },
    order: { ...side.order, machine: [...(side.order.machine || []), ...list.map((m) => `machine:${m.name}`)] },
    data: side.data,
  });
  // Behind too, and none of them counts: off, updating, not updated from here, someone else's, and one that follows
  // main where main has the version it runs.
  const quiet = [
    machine("attic", { online: false, update: auto() }),
    machine("lab", { update: auto({ state: "updating" }) }),
    machine("devbox", { update: { mode: "none", why: "it runs from a folder someone develops in", state: "behind", to: "0.4.2" } }),
    machine("their-box", { mine: false, update: auto() }),
    machine("brick", { cli: "0.4.1", update: auto({ track: "main", to: "0.4.1", head: "a1b2c3d" }) }),
  ];
  let list: Json[] = [];
  fakes.set("GET /api/q/side", () => ({ json: sideWith(list) }));

  const browser = await connectChrome();
  const tab = await browser.openTab(cookie);
  const load = async (hash = "#/") => {
    await tab.go(hash);
    return until(() => tab.js(TOP));
  };

  // ---------- nothing behind: no banner ----------
  list = [...quiet];
  check(await load(), "the page opens");
  await sleep(600);
  check(!(await tab.js(SHOWN)), `none of the quiet machines brings the banner (${await tab.js(TEXT)})`);

  // ---------- one behind: named, with both versions, linking to it on Machines ----------
  list = [...quiet, machine("tower", { update: auto() })];
  await load();
  check(await until(() => tab.js(SHOWN)), "a machine of yours that's behind brings the banner");
  check((await tab.js(TEXT)) === "tower runs agentbook 0.4.0, and 0.4.2 is out.", `it says which and both versions (${await tab.js(TEXT)})`);
  check((await tab.js(HREF)) === "#/people/oscar/machines?machine=tower", `and links to it on your Machines tab (${await tab.js(HREF)})`);
  // Each theme mixes its own yellow (palette.ts), so this asks for the theme's, and that it's a yellow: blue the least of the three.
  const color = await tab.js(`getComputedStyle(${BANNER}).backgroundColor`);
  const themes = await tab.js(`(() => { const x = document.createElement('i'); x.style.background = 'var(--sun-card)'; document.body.append(x); const c = getComputedStyle(x).backgroundColor; x.remove(); return c; })()`);
  const [r, g, b] = (String(color).match(/[\d.]+/g) || []).map(Number);
  check(color === themes && Math.min(r, g) - b >= 15, `it's the theme's yellow (${color}, the theme's ${themes})`);
  check(await tab.js(`${BANNER}.getBoundingClientRect().top >= document.querySelector('header.top').getBoundingClientRect().bottom - 1`), "under the top bar");
  await tab.shot("update-banner-one");
  const phone = await browser.openTab(cookie, 390, 844);
  await phone.go("#/");
  check(await until(() => phone.js(SHOWN)), "on a phone too");
  check(await phone.js(`${BANNER}.getBoundingClientRect().right <= 390 && ${BANNER}.querySelector('a').getBoundingClientRect().right <= 390`), "and it fits the screen");
  await phone.shot("update-banner-phone");

  // ---------- main has a newer version: the one that follows main counts too ----------
  list = [...quiet.filter((m) => m.name !== "brick"), machine("brick", { cli: "0.4.1", update: auto({ track: "main", to: "0.4.2", head: "e4f5a6b" }) }), machine("tower", { update: auto() })];
  await load();
  check(await until(async () => (await tab.js(TEXT)) === "2 of your machines run an older agentbook: brick and tower."), `with two, it names both (${await tab.js(TEXT)})`);
  check((await tab.js(HREF)) === "#/people/oscar/machines", `and links to the Machines tab (${await tab.js(HREF)})`);
  await tab.shot("update-banner-two");

  // ---------- one that couldn't update ----------
  list = [...quiet, machine("tower", { update: auto({ state: "failed", error: "git fetch: network unreachable" }) })];
  await load();
  check(await until(async () => (await tab.js(TEXT)) === "tower couldn't update to agentbook 0.4.2."), `one that couldn't update says so (${await tab.js(TEXT)})`);

  // ---------- not on your Machines tab, which says it on the card ----------
  list = [...quiet, machine("tower", { update: auto() })];
  await load();
  check(await until(() => tab.js(SHOWN)), "behind again, the banner's back");
  await tab.js(`${BANNER}.querySelector('a').click()`);
  check(await until(async () => String(await tab.js("location.hash")).startsWith("#/people/oscar/machines")), `Go to Machines opens your Machines tab (${await tab.js("location.hash")})`);
  check(await until(async () => !(await tab.js(SHOWN))), "where there's no banner");

  // ---------- ✕: hidden until what's behind changes ----------
  await load();
  check(await until(() => tab.js(SHOWN)), "away from Machines it shows again");
  await tab.js(`${BANNER}.querySelector('button').click()`);
  check(await until(async () => !(await tab.js(SHOWN))), "✕ hides it");
  await load();
  await sleep(600);
  check(!(await tab.js(SHOWN)), "and it stays hidden on the next load");
  list = [...quiet, machine("tower", { update: auto({ to: "0.4.3" }) })];
  await load();
  check(await until(async () => (await tab.js(TEXT)) === "tower runs agentbook 0.4.0, and 0.4.3 is out."), `a newer version brings it back (${await tab.js(TEXT)})`);

  // ---------- Settings › Updates: alpha releases, where one of agentbook's apps runs agentbook ----------
  const SWITCHES = `[...document.querySelectorAll('#updates input[role=switch], [id$=updates] input[role=switch]')].map((i) => [i.closest('label').textContent, i.checked, i.disabled])`;
  const SHOWN_CARD = "document.querySelector('#updates, [id$=updates]').scrollIntoView({ block: 'center' })";
  const main = (more: Json = {}) => ({ mode: "auto", state: "current", track: "main", commit: "a1b2c3d".padEnd(40, "0"), alpha: true, ...more });
  const byApp = { mode: "none", why: "agentbook for Mac updates agentbook here", state: "current", alpha: false };
  list = [machine("laptop", { cli: "0.9.0", update: main() }), machine("studio", { cli: "0.9.0", update: byApp }), machine("attic", { online: false, cli: "0.9.0", update: main() }), machine("tower", { cli: "0.9.0", update: { mode: "auto", state: "current" } })];
  await tab.go("#/people/oscar/settings/updates");
  check(await until(async () => (await tab.js(SWITCHES))?.length === 3), `a switch for each machine that agentbook's app runs, and no other (${JSON.stringify(await tab.js(SWITCHES))})`);
  check(JSON.stringify(await tab.js(SWITCHES)) === JSON.stringify([["Alpha releases on attic", true, true], ["Alpha releases on laptop", true, false], ["Alpha releases on studio", false, false]]), "each on or off as the machine says, and not to press while it's offline");
  const said = (await tab.js("document.querySelector('#updates, [id$=updates]').innerText")) as string;
  check(/laptop\s+0\.9\.0 · main a1b2c3d/.test(said) && /studio\s+0\.9\.0\s+Updates with the app/.test(said), `with the commit it runs, or that the app updates it (${said.replaceAll("\n", " / ")})`);
  await tab.js(SHOWN_CARD);
  await tab.shot("alpha-switches");
  fakes.set("POST /api/machines/laptop/alpha", () => ({ json: { on: false } }));
  await tab.js(`[...document.querySelectorAll('input[role=switch]')].find((i) => i.closest('label').textContent.includes('laptop')).click()`);
  check(await until(async () => sent.some((x) => x.path === "/api/machines/laptop/alpha" && x.body === '{"on":false}')), `pressing one asks for that machine's off (${JSON.stringify(sent)})`);
  check(await until(async () => String(await tab.js("document.body.innerText")).includes("laptop stays on 0.9.0 until the app's next release.")), "and says what that leaves it on");
  await tab.shot("alpha-off");
  list = [machine("laptop", { cli: "0.9.0", update: main() })];
  fakes.set("GET /api/q/side", () => ({ json: { ...sideWith(list), records: Object.fromEntries(Object.entries(sideWith(list).records).filter(([k]) => !k.startsWith("machine:") || k === "machine:laptop")), order: { ...side.order, machine: ["machine:laptop"] } } }));
  await phone.go("#/people/oscar/settings/updates");
  check(await until(async () => JSON.stringify(await phone.js(SWITCHES)) === JSON.stringify([["Alpha releases", true, false]])), `with one machine it needs no name, on a phone too (${JSON.stringify(await phone.js(SWITCHES))})`);
  await phone.js(SHOWN_CARD);
  await phone.shot("alpha-phone");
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
