#!/usr/bin/env node
// Make a passkey for this page, in a real browser: a page where you have no passkey, while machines of yours take only
// what's signed, asks for one as you sign in (web/components/people/PasskeyAsk.tsx). Not now keeps it from asking
// again in that browser; a page with no such machine never asks. Something that didn't go for want of a passkey here
// (needs_passkey) asks again, Not now or not, naming the machine. Make a passkey makes a real one (a virtual
// authenticator) and hands it to each machine that keeps none of yours. Another one, added in Settings, is signed in by
// the first as it's made; when that one doesn't sign, its panel has Approve, and the command that does without.
// In agentbook for Mac only the app's own key signs: a machine that doesn't take it yet is named, with a button that
// opens that key in a browser, where another passkey approves it.
// What machines this page has is answered by the browser (Fetch), as a page linked to others has them: test/mesh.ts
// and test/no-page.ts check what the server says for real.
// Run: node test/passkey-ask-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { banner } from "./demo-shots.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-passkey-ask-ui-")));
const PORT = testPort(6560, 30);
// localhost, not 127.0.0.1: passkeys take a name, not an IP address (passkeysOff).
const URL = `http://localhost:${PORT}`;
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
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-pk-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;

// What the browser is answered instead of the server, by path and method: a function of the request's body, or
// undefined to let it through.
type Fake = (body: string) => { status?: number; json: unknown } | undefined;
const fakes = new Map<string, Fake>();
const seen: string[] = [];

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
    const key = `${request.method} ${new globalThis.URL(request.url).pathname}`;
    seen.push(key);
    const out = fakes.get(key)?.(request.postData || "");
    if (!out) return void send("Fetch.continueRequest", { requestId }, m.sessionId);
    void send("Fetch.fulfillRequest", { requestId, responseCode: out.status || 200, responseHeaders: [{ name: "content-type", value: "application/json" }], body: Buffer.from(JSON.stringify(out.json)).toString("base64") }, m.sessionId);
  });
  return {
    async openTab(cookie: string, { width = 1280, height = 900, before = "" } = {}) {
      const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
      const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
      const cdp = (method: string, params: object = {}) => send(method, params, sid);
      await cdp("Runtime.enable");
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
      await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/passkeys*" }, { urlPattern: "*/api/machines/*" }, { urlPattern: "*/api/sessions/*/messages*" }] });
      // A passkey made and used with no one at the device: Touch ID always says yes.
      await cdp("WebAuthn.enable");
      const added = await cdp("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
      if (before) await cdp("Page.enable");
      if (before) await cdp("Page.addScriptToEvaluateOnNewDocument", { source: before });
      const eq = cookie.indexOf("=");
      if (eq > 0) await cdp("Network.setCookie", { url: URL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
      const js = async (expression: string) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
      // A load of its own each time, as a new visit is: a change of only the address's #… isn't one.
      let loads = 0;
      const go = (hash: string) => cdp("Page.navigate", { url: `${URL}/?load=${++loads}${hash}` });
      const shot = async (name: string) => {
        if (!SHOT_DIR) return;
        fs.mkdirSync(SHOT_DIR, { recursive: true });
        const { result } = await cdp("Page.captureScreenshot", { format: "png" });
        if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${name}.png`), Buffer.from(result.data, "base64"));
      };
      // The finger on Touch ID is yours, or isn't: then nothing's made, nor signed.
      const finger = (isUserVerified: boolean) => cdp("WebAuthn.setUserVerified", { authenticatorId: added.result.authenticatorId, isUserVerified });
      return { js, go, shot, finger };
    },
  };
}

const OPEN = "!!document.querySelector('dialog.modal--passkey[open]')";
const TEXT = "document.querySelector('dialog.modal--passkey[open]')?.textContent || ''";
const TOAST = "document.querySelector('.toast')?.textContent || ''";

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const auth = await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } });
  const cookie = auth.cookie as string;
  const browser = await connectChrome();

  // ---------- no machine of yours takes only signed: nothing to ask ----------
  const tab = await browser.openTab(cookie);
  await tab.go("#/");
  check(await until(() => tab.js("!!document.querySelector('[data-view]')")), "the page opens signed in");
  check(await until(() => Promise.resolve(seen.includes("GET /api/passkeys"))), "it looks at your passkeys here as it opens");
  await sleep(800);
  check(!(await tab.js(OPEN)), "with no machine that takes only signed, it doesn't ask for a passkey");

  // ---------- two machines that take only signed, no passkey here: it asks as you sign in ----------
  let made = false;
  const machines = () => [{ name: "studio", keys: made ? ["fp"] : [], online: true, source: "page" }, { name: "rack-2", keys: [], online: true, source: "page" }];
  fakes.set("GET /api/passkeys", () => (made ? undefined : { json: { passkeys: [], machines: machines() } }));
  await tab.go("#/");
  check(await until(() => tab.js(OPEN)), "with machines that take only signed and no passkey here, it asks for one");
  const text = String(await tab.js(TEXT));
  check(/studio and rack-2/.test(text) && text.includes(`localhost:${PORT}`), `it names them, and this page's address (${text.slice(0, 160)})`);
  await tab.shot("passkey-ask");

  // Not now: gone, and not again in this browser.
  await tab.js("document.querySelector('[data-passkey-later]').click()");
  check(await until(async () => !(await tab.js(OPEN))), "Not now closes it");
  await tab.go("#/people");
  await tab.go("#/");
  await until(() => tab.js("!!document.querySelector('[data-view]')"));
  await sleep(1200);
  check(!(await tab.js(OPEN)), "and it doesn't ask again in this browser");

  // ---------- something didn't go for want of a passkey here: it asks again, naming the machine ----------
  const coverA = path.join(HOME, "cover-a.png");
  const coverB = path.join(HOME, "cover-b.png");
  fs.writeFileSync(coverA, banner({ accent: "#4f7cf7" }));
  fs.writeFileSync(coverB, banner({ accent: "#2f9e6b" }));
  const tid = "passkey-ask-0001";
  await req("POST", "/api/hello", { body: { proc: "p-pk", label: "wren 1", agent: "Claude", session_id: tid, cwd: HOME } });
  await req("POST", "/api/procs/p-pk/post", { body: { title: "Pick a cover" } });
  await req("POST", "/api/procs/p-pk/shape", { body: { verdict: "needs_you", line: "Pick cover A or B", compare: { kind: "options", title: "Cover: which one goes out?", action: "Use this cover", pictures: [{ picture: coverB, label: "B", pick: true, says: "Go with cover B" }, { picture: coverA, label: "A", says: "Go with cover A" }] } } });
  await req("POST", "/api/procs/p-pk/messages", { body: { from: "agent", text: "Pick one of the two covers below." } });
  fakes.set(`POST /api/sessions/${tid}/messages`, () => ({ status: 409, json: { error: "You have no passkey on studio's page yet.", needs_passkey: "studio" } }));
  await tab.go(`#/threads/${tid}`);
  check(await until(() => tab.js('document.querySelectorAll(".vz-opt").length === 2')), "a thread with a choice to send");
  await tab.js('document.querySelectorAll(".vz-opt")[1].querySelector("button").click()');
  check(await until(() => tab.js(OPEN)), "a message that didn't go for want of a passkey here asks for one, Not now or not");
  check(/didn't go: studio takes it/.test(String(await tab.js(TEXT))), `it says which machine didn't take it (${String(await tab.js(TEXT)).slice(0, 120)})`);
  fakes.delete(`POST /api/sessions/${tid}/messages`);

  // ---------- Make a passkey: a real one, handed to each machine that keeps none of yours ----------
  const handed: string[] = [];
  fakes.set("POST /api/passkeys", () => {
    made = true;
    return undefined;
  });
  for (const m of ["studio", "rack-2"])
    fakes.set(`POST /api/machines/${m}/signing`, (body) => {
      const b = JSON.parse(body || "{}");
      handed.push(`${m} ${b.on} ${b.rp_id}`);
      return { json: { signs: true } };
    });
  // After it's made, the server's own answer has the passkey but no machines: say them as they'd be.
  fakes.set("GET /api/passkeys", () => (made ? { json: { passkeys: [{ id: "x", name: "p", created: "", fingerprint: "fp" }], machines: machines() } } : { json: { passkeys: [], machines: machines() } }));
  await tab.js("document.querySelector('[data-passkey-make]').click()");
  check(await until(async () => !(await tab.js(OPEN))), "Make a passkey closes it once it's made");
  const mine = await req("GET", "/api/passkeys", { cookie });
  check(mine.passkeys?.length === 1, `the server keeps the passkey this browser made (${JSON.stringify(mine.passkeys)})`);
  check(handed.length === 1 && handed[0] === "rack-2 true localhost", `it's handed to the machine that keeps none of yours, for this page (${JSON.stringify(handed)})`);
  check(await until(async () => /Passkey made: rack-2 takes what you sign here now/.test(String(await tab.js(TOAST)))), "and it says so");

  // ---------- another one, in Settings: the first signs it in ----------
  fakes.clear();
  // Made for another device: this browser has the one authenticator, which the server says has a passkey already.
  const another = async (id: string) => {
    const o = await req("POST", "/api/passkeys/options", { body: {}, cookie });
    fakes.set("POST /api/passkeys/options", () => ({ json: { challenge: o.challenge, user: { ...o.user, id }, exclude: [] } }));
  };
  const kept = async (): Promise<Json[]> => (await req("GET", "/api/passkeys", { cookie })).passkeys;
  const ADD = "#set-passkeys [aria-label='Add passkey']";
  const PANEL = "document.querySelector('dialog[open]')?.textContent || ''";
  await another("c2Vjb25k");
  await tab.go("#/people/oscar/settings/passkeys");
  check(await until(() => tab.js(`!!document.querySelector("${ADD}:not([disabled])")`)), "Settings has your passkeys, and Add");
  await tab.js(`document.querySelector("${ADD}").click()`);
  check(await until(async () => (await kept()).filter((k) => !k.waiting).length === 2), `Add makes another, which the one you have signs in (${JSON.stringify(await kept())})`);
  check(await until(async () => /Passkey added\./.test(String(await tab.js(TOAST)))), "and it says so");

  // Made, and the one you have doesn't sign: it waits, with what to do about it.
  await another("dGhpcmQ");
  seen.length = 0;
  fakes.set("POST /api/passkeys", () => {
    // Once it's made, before yours is asked.
    void tab.finger(false);
    return undefined;
  });
  await tab.js(`document.querySelector("${ADD}").click()`);
  check(await until(async () => (await kept()).some((k) => k.waiting)), "one that yours doesn't sign for waits");
  check(await until(async () => /Approve/.test(String(await tab.js(PANEL))), 30e3), "its panel opens, with Approve");
  const third = (await kept()).find((k) => k.waiting);
  const panel = String(await tab.js(PANEL));
  check(panel.includes(third?.recover?.command) && panel.includes(third?.fingerprint), `and the command that does without a passkey (${panel.slice(0, 400)})`);
  check(await until(() => tab.js("[...document.querySelectorAll('#set-passkeys .chip--sun')].some((x) => x.textContent === 'Needs approval')")), "in the list, it needs approval");
  await tab.js("document.querySelector('dialog[open] details')?.setAttribute('open', '')");
  await tab.shot("passkey-waits");
  await tab.finger(true);
  await tab.js("document.querySelector('[data-passkey-approve]').click()");
  check(await until(async () => (await kept()).filter((k) => !k.waiting).length === 3), "Approve, signed this time, puts it on the list");
  check(await until(() => tab.js("!document.querySelector('[data-passkey-approve]')")), "and the panel has no more to approve");
  await tab.shot("passkey-approved");

  // ---------- in agentbook for Mac: a machine that takes your other passkeys, and not the app's own key ----------
  fakes.clear();
  const [first, , macs] = await kept();
  const print = (k: Json) => k.fingerprint as string;
  fakes.set("GET /api/passkeys", () => ({
    json: {
      passkeys: [{ ...first, name: "Passkey on iPhone" }, { ...macs, name: "agentbook on studio" }],
      machines: [{ name: "brick", keys: [print(first)], online: true, source: "page" }],
      pages: [{ name: "brick", url: "https://brick.example.ts.net:4410" }],
    },
  }));
  const app = await browser.openTab(cookie, {
    before: `if (window === top) {
      window.opened = [];
      window.open = (url) => (window.opened.push(url), null);
      window.asked = [];
      Object.defineProperty(window, "agentbookShell", { value: Object.freeze({ v: 1, platform: "macos", key: ${JSON.stringify(macs.id)}, request: async (t) => {
        window.asked.push(t);
        return t === "tabs" ? { tabs: [] } : t === "session" ? null : {};
      } }) });
    }`,
  });
  fakes.set(`POST /api/sessions/${tid}/messages`, () => ({ status: 428, json: { error: "Sign it.", sign: { v: 1, kind: "message", machine: "m" }, keys: [first.id], session: 12, signs_for: "brick" } }));
  await app.go(`#/threads/${tid}`);
  await until(() => app.js('document.querySelectorAll(".vz-opt").length === 2'));
  await app.js('document.querySelectorAll(".vz-opt")[1].querySelector("button").click()');
  check(await until(async () => /brick hasn't approved this Mac\./.test(String(await app.js(TOAST)))), `in the app, a message for a machine that doesn't take the app's key names that machine (${await app.js(TOAST)})`);
  check(!(await app.js("window.asked.includes('sign')")), "and the Mac isn't asked to sign for nothing");
  await app.shot("passkey-app-toast");
  await app.js("[...document.querySelectorAll('.toast button')].find((b) => b.textContent === 'Approve in browser')?.click()");
  const link = String(await app.js("window.opened[0]"));
  const at = `#/people/oscar/settings/passkeys?open=${encodeURIComponent(macs.id)}`;
  check(link === `${URL}/index.html${at}`, `Approve in browser opens the app's key in one (${link})`);
  await app.go(at);
  check(await until(async () => /Approve in browser/.test(String(await app.js(PANEL)))), `the app's own Settings has the same button (${await app.js(PANEL)})`);
  check(!(await app.js("[...document.querySelectorAll('dialog[open] button')].some((b) => b.textContent === 'Approve')")), "and no Approve, which can't be signed there");
  await app.shot("passkey-app-settings");

  // The link, in the browser: that key's panel, open, with Approve beside the machine.
  await tab.js(`location.href = ${JSON.stringify(link)}`);
  check(await until(async () => /agentbook on studio/.test(String(await tab.js(PANEL)))), "in the browser, the link opens that key");
  const beside = String(await tab.js(PANEL));
  check(await tab.js("[...document.querySelectorAll('dialog[open] button')].some((b) => b.textContent === 'Approve')"), `with Approve (${beside.slice(0, 200)})`);
  check(/Sign with Passkey on iPhone\./.test(beside), "and which passkey signs it");
  await tab.shot("passkey-approve-link");
  check(await tab.js("document.querySelector('#set-passkeys a[href^=\"https://brick.example.ts.net:4410/\"]')?.textContent.includes('Passkeys on brick')"), "the list has a link to your passkeys on brick's page");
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
