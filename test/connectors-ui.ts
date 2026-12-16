#!/usr/bin/env node
// Connectors and Add machine, in a real browser. Add machine (Machines) lists the clouds agentbook makes machines on,
// connected or not: Connect asks for a key in a step of the same modal, and goes on to a new machine there. Connectors
// (your profile's Settings) is one list, a card to a row, then the kinds there are, the ones you don't have first; and
// connecting one, changing it, a new machine or image on it and removing it are each a modal, whose Cancel changes
// nothing. Against stand-ins for boat, exe.dev, GitHub and OpenAI.
// Run: node test/connectors-ui.ts   (AGENTBOOK_SHOT_DIR: a folder for its pictures, in light and dark, and on a phone)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { startApis } from "./fake-apis.ts";
import { startBoat } from "./fake-boat.ts";
import { startDatadog } from "./fake-datadog.ts";
import { startExe } from "./fake-exe.ts";
import { startGitHub } from "./fake-github.ts";
import { issue, startLinear } from "./fake-linear.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-connectors-ui-")));
const PORT = testPort(7860, 20);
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
    await sleep(100);
  }
  return null;
};
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = (await r.json().catch(() => ({}))) as Json;
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}

// ---------- the stand-ins ----------
const ghFile = path.join(HOME, "gh.json");
fs.writeFileSync(ghFile, JSON.stringify({ repos: { "acme/shop": { pushedAt: new Date().toISOString(), pulls: [], issues: [] }, "acme/ledger": { pushedAt: new Date().toISOString(), pulls: [], issues: [] } } }));
const github = await startGitHub({ ghFile, people: { oscar: { name: "Oscar", repos: ["acme/shop", "acme/ledger"], installations: [{ account: "acme", all: true }] } } });
const linear = await startLinear({ key: "lin_api_test" });
linear.issues.push(issue("ENG", 412, "Retry the sync when its token expires", { priority: 2, state: "doing" }));
const dd = await startDatadog();
const apis = await startApis();
const exe = await startExe();
const boat = await startBoat();

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_MACHINE: "orchard", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_GITHUB_URL: github.url, AGENTBOOK_GITHUB_API_URL: github.url, AGENTBOOK_GITHUB_APP_CLIENT_ID: github.clientId, AGENTBOOK_LINEAR_URL: linear.url, AGENTBOOK_LINEAR_WEB_URL: linear.web, AGENTBOOK_DATADOG_URL: dd.url, AGENTBOOK_OPENAI_URL: `${apis.url}/openai`, AGENTBOOK_EXE_API_URL: exe.url, AGENTBOOK_BOAT_API_URL: boat.url, AGENTBOOK_CLOUD_ANYWHERE: "1", AGENTBOOK_IMAGE_POLL_MS: "150" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_HUB_TOKEN", "AGENTBOOK_TOKEN", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_FILES", "AGENTBOOK_LINEAR_CLIENT_ID", "LINEAR_API_KEY", "GH_TOKEN", "GITHUB_TOKEN", "CLAUDE_JOB_DIR"]) delete env[k];

const server = spawnAgentbook({ env, stdio: ["ignore", "ignore", process.env.DEBUG ? "inherit" : "ignore"] });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-connectors-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--no-first-run", "--no-default-browser-check", "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;
// What the page sent, by method and path.
const sent: { at: string; body: string }[] = [];
const errors: string[] = [];
// What's said where a label's enough: "Its name", or a caption beside a label rather than on a line under it.
const wordy: string[] = [];
const WORDY = `[...document.querySelectorAll('dialog[open] *, .cn-panel *')].filter((e) => (!e.children.length && /^\\s*Its\\b/.test(e.textContent)) || e.matches('.field > span small, legend small')).map((e) => e.textContent.trim())`;

async function connectChrome() {
  const endpoint = await until(async () => {
    const [p, ep] = fs.readFileSync(path.join(chromeProfile, "DevToolsActivePort"), "utf8").split("\n");
    return p && ep ? `ws://127.0.0.1:${p}${ep}` : null;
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
    } else if (m.method === "Network.requestWillBeSent" && m.params.request.method === "POST") sent.push({ at: new globalThis.URL(m.params.request.url).pathname, body: m.params.request.postData || "" });
    else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
    else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push((m.params.args || []).map((a: Json) => a.value ?? a.description).join(" "));
  });
  return async (cookie: string, width = 1280, height = 900) => {
    const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
    const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
    const cdp = (method: string, params: object = {}) => send(method, params, sid);
    await cdp("Runtime.enable");
    await cdp("Network.enable");
    await cdp("Emulation.setFocusEmulationEnabled", { enabled: true }); // so the cursor goes where it would in the tab in front
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
    const eq = cookie.indexOf("=");
    if (eq > 0) await cdp("Network.setCookie", { url: URL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
    const js = async (expression: string): Promise<any> => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    let loads = 0;
    const go = (hash: string) => cdp("Page.navigate", { url: `${URL}/?load=${++loads}${hash}` });
    const shot = async (name: string, { full = false } = {}) => {
      wordy.push(...((await js(WORDY)) || []).map((w: string) => `${name}: ${w}`));
      if (!SHOT_DIR) return;
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      for (const scheme of ["light", "dark"]) {
        await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
        await sleep(120);
        const tall = full ? Number(await js("document.documentElement.scrollHeight")) : 0;
        const { result } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: full, ...(full ? { clip: { x: 0, y: 0, width, height: tall, scale: 1 } } : {}) });
        if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${name}-${scheme}.png`), Buffer.from(result.data, "base64"));
      }
      await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
    };
    const key = (k: string, code: number) => cdp("Input.dispatchKeyEvent", { type: "keyDown", key: k, code: k, windowsVirtualKeyCode: code }).then(() => cdp("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: code }));
    return { js, go, shot, key, sees: (expression: string, ms?: number) => until(() => js(expression), ms) };
  };
}

// ---------- what's on the page ----------
const DLG = "document.querySelector('dialog[open]')";
const TITLE = `(${DLG}?.querySelector('.viewer-t')?.textContent || '')`;
const text = (el: string) => `(${el}?.innerText || '').replace(/\\s+/g, ' ').trim()`;
const button = (scope: string, label: string) => `[...(${scope}?.querySelectorAll('button') || [])].find((b) => (b.getAttribute('aria-label') || b.textContent).trim() === ${JSON.stringify(label)})`;
const click = (scope: string, label: string) => `(() => { const b = ${button(scope, label)}; b?.click(); return !!b; })()`;
const type = (name: string, v: string) => `(() => { const i = ${DLG}?.querySelector('[name="${name}"]'); if (!i) return false; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(i), 'value').set.call(i, ${JSON.stringify(v)}); i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true; })()`;
const card = (name: string) => `document.querySelector('.cl-card[aria-label="${name}"]')`;
const row = (name: string) => `[...document.querySelectorAll('.sbx-row, .cl-av')].find((r) => r.querySelector('b').textContent === ${JSON.stringify(name)})`;
const ERR = text(`${DLG}?.querySelector('.auth-err')`);
// Nothing in the modal, or on the page, runs past the screen; and the modal's buttons are on it.
const FITS = `document.documentElement.scrollWidth <= innerWidth && (() => { const d = ${DLG}; if (!d) return true; const r = d.getBoundingClientRect(), f = d.querySelector('.modal-f')?.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && (!f || f.bottom <= innerHeight) && [...d.querySelectorAll('.modal-body, .modal-form')].every((b) => b.scrollWidth <= b.clientWidth); })()`;

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const cookie = (await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } })).cookie as string;
  const get = (p: string) => req("GET", p, { cookie });
  const post = (p: string, body: unknown = {}) => req("POST", p, { cookie, body });
  const conn = async (kind: string) => ((await get("/api/connectors")).connectors || []).find((c: Json) => c.kind === kind);
  for (const repo of ["shop", "ledger", "mobile", "infra", "docs", "bench", "site"]) await post("/api/workspaces", { repo: `acme/${repo}` });

  const open = await connectChrome();
  const tab = await open(cookie);

  console.log("\n-- Add machine, with no cloud connected");
  const MACHINES = "#/people/oscar/machines?open=machine";
  await tab.go(MACHINES);
  check(await tab.sees(`${TITLE} === 'Add machine' && ${DLG}.querySelector('.connect-card pre')?.textContent === 'agentbook login'`), "it still joins a machine of yours with a command");
  check((await tab.js(`[...${DLG}.querySelectorAll('.sbx-row')].map((r) => r.querySelector('b').textContent + ':' + (r.querySelector('.sbx-st')?.textContent || '') + ':' + r.querySelector('button').textContent).join()`)) === "exe.dev::Connect,boat::Connect,Fly.io::Connect", "Cloud Sandbox lists exe.dev, boat and Fly.io before any has a key");
  await tab.shot("machine-none");

  await tab.js(click(row("exe.dev"), "Connect exe.dev"));
  check(await tab.sees(`${TITLE} === 'Connect exe.dev' && /^ssh exe\\.dev ssh-key generate-api-key .*--cmds=.*ssh$/.test(${DLG}.querySelector('.cmd code')?.textContent)`), "Connect is a step of the same modal, with the command that makes its key");
  check(await tab.sees("document.activeElement?.name === 'api_key'"), "with the cursor in the key's box");
  await tab.shot("machine-connect");
  await tab.js(click(DLG, "Back"));
  check(await tab.sees(`${TITLE} === 'Add machine'`), "Back goes back");
  await tab.js(click(row("exe.dev"), "Connect exe.dev"));
  await tab.sees(type("api_key", "exe1.not-it"));
  await tab.js(click(DLG, "Connect and continue"));
  check(await tab.sees(`/token|key/i.test(${ERR})`), `a key exe.dev refuses is said in the form (${await tab.js(ERR)})`);
  check(!(await conn("exe")), "and nothing is connected");
  await tab.js(type("api_key", exe.token));
  await tab.js(click(DLG, "Connect and continue"));
  check(await tab.sees(`${TITLE} === 'New machine on exe.dev' && !!${DLG}.querySelector('input[name=repo]')`), "a key it takes goes straight on to a new machine there");
  await tab.shot("machine-new-exe");
  await tab.js(click(DLG, "Back"));
  check(await tab.sees(`/Connected/.test(${text(row("exe.dev"))}) && /New machine/.test(${text(row("exe.dev"))}) && ${text(`${row("boat")}.querySelector('button')`)} === 'Connect'`), "back on the list, exe.dev is connected and boat still isn't");
  await tab.shot("machine-one");
  await tab.js(click(row("exe.dev"), "New machine on exe.dev"));
  await tab.sees(type("name", "shop-exe"));
  await tab.js(click(DLG, "Make the machine"));
  check(await tab.sees("/shop-exe/.test(location.hash) && !document.querySelector('dialog[open] .modal-form')"), `Make the machine makes it, and opens on it (${await tab.js("location.hash")})`);
  check([...exe.vms.keys()].includes("shop-exe"), "on exe.dev");
  // Delete asks first: pressed once, it says what goes, in as few words as that takes.
  const DEL = "[...document.querySelectorAll('.set-row')].find((r) => [...r.querySelectorAll('button')].some((b) => /^Delete( it| shop-exe)?$/.test(b.textContent.trim())))";
  const asks = async (named: string, sure: string, says: RegExp) => {
    await tab.sees(`!!${DEL}`);
    const before = await tab.js(text(DEL));
    await tab.js(click(DEL, "Delete"));
    await tab.sees(`!!${button(DEL, sure)}`);
    const said = await tab.js(text(DEL));
    check(says.test(said) && !/\bits\b/i.test(`${before} ${said}`), `${named}'s Delete asks first, with no "its" (${said})`);
  };
  await tab.go("#/people/oscar/machines?machine=shop-exe&open=sandbox");
  await asks("a machine on exe.dev", "Delete shop-exe", /^Delete shop-exe\? The VM and disk are deleted from exe\.dev\./);
  await tab.shot("machine-delete");

  console.log("\n-- Connectors");
  const SETTINGS = "#/people/oscar/settings/connectors";
  await tab.go(SETTINGS);
  check(await tab.sees(`!!${card("exe.dev")} && document.querySelectorAll('.cl-av').length === 9`), "your connectors are cards, and every kind there is has a row");
  check((await tab.js("[...document.querySelectorAll('.cl-av')].at(-1).querySelector('b').textContent")) === "exe.dev", "the ones you don't have come first");
  await tab.js(click(row("boat"), "Connect boat"));
  check(await tab.sees(`${TITLE} === 'Connect boat' && /^boat api-key create agentbook --actions /.test(${DLG}.querySelector('.cmd code')?.textContent) && !!${DLG}.querySelector('[name="setting:idle"]')`), "Connect opens a modal with what boat asks");
  await tab.shot("connect-boat");
  await tab.js(type("api_key", "boat_test_0123456789abcdef"));
  await tab.js(`${DLG}.querySelector('[name="setting:idle"]').value = '5'`);
  await tab.js(click(DLG, "Connect"));
  check(await tab.sees(`!${DLG} && /5m idle/.test(${text(card("boat"))})`), "connected, the modal closes and its card is on the list");

  // GitHub by signing in: a code to enter there, in the modal, which closes once it's entered.
  await tab.js(click(row("GitHub"), "Connect GitHub"));
  check(await tab.sees(`${TITLE} === 'Connect GitHub' && !!${button(DLG, "Sign in with GitHub")} && !${DLG}.querySelector('[name=api_key]')`), "GitHub's is signed in with, no key asked for");
  check(!(await tab.js(`/token/i.test(${text(DLG)})`)), "and no token offered");
  await tab.sees(click(DLG, "Sign in with GitHub"));
  const code = await tab.sees(`${DLG}?.querySelector('.gh-code code')?.textContent`);
  check(/^[0-9A-F]{4}-[0-9A-F]{4}$/.test(String(code)), `then there's a code to enter on GitHub (${code})`);
  await tab.shot("connect-github-code");
  github.approve(String(code), "oscar");
  check(await tab.sees(`!${DLG} && !!${card("GitHub")}`), "entered there, the modal closes and its card is on the list");

  // Linear by signing in, and nothing else: no key to paste, and nothing on where its tasks go.
  await tab.js(click(row("Linear"), "Connect Linear"));
  check(await tab.sees(`${TITLE} === 'Connect Linear' && !!${button(DLG, "Sign in with Linear")} && !${DLG}.querySelector('[name=api_key], select') && !/API key/i.test(${text(DLG)})`), "Linear's is only signed in with");
  await tab.shot("connect-linear");
  await tab.js(click(DLG, "Cancel"));
  await tab.sees(`!${DLG}`);

  // OpenAI by its form: a key, its APIs each with a switch, and the ones switched on are on once it's connected.
  await tab.js(click(row("OpenAI"), "Connect OpenAI"));
  const API = (name: string) => `[...${DLG}.querySelectorAll('.api-picks label')].find((l) => l.textContent === '${name}')`;
  check(await tab.sees(`${TITLE} === 'Connect OpenAI' && [...${DLG}.querySelectorAll('.api-picks label')].map((l) => l.textContent).join() === 'Text,Images,Speech,Transcription,Embeddings,Moderation,Decide' && !${DLG}.querySelector('.api-picks input:checked')`), "OpenAI's lists its APIs, each with a switch, all off");
  await tab.js(type("api_key", "sk-test-openai-0123456789abcdef"));
  await tab.js(`${API("Text")}.click(), ${API("Speech")}.click()`);
  await tab.shot("connect-openai");
  await tab.js(click(DLG, "Connect"));
  check(await tab.sees(`!${DLG} && /2 on/.test(${text(`${card("OpenAI")}?.querySelector('.cn-st')`)})`), "and the two switched on there are on");
  const on = (await conn("openai")).settings;
  check(on.api_text === "on" && on.api_speech === "on" && on.api_image !== "on" && on.day_limit === "5", `no others (${JSON.stringify(on)})`);

  // The rest by the API, as their forms would.
  for (const b of [
    { kind: "linear", api_key: "lin_api_test", workspace: "shop" },
    { kind: "datadog", api_key: "dd-api-0123456789abcdef", app_key: "dd-app-0123456789abcdef0123" },
  ]) {
    const r = await post("/api/connectors", b);
    check(r.status === 200, `${b.kind} connects (${r.error || r.connector?.name})`);
  }
  check(await tab.sees("document.querySelectorAll('.cl-card').length === 6"), "six connectors, six cards");
  check(await tab.js("new Set([...document.querySelectorAll('.cl-card')].map((c) => Math.round(c.getBoundingClientRect().left))).size === 1"), "in one column");
  await tab.sees(`/Connected|just now/.test(${text(card("Linear"))})`);
  if (SHOT_DIR) await tab.sees("!document.querySelector('.toast')");
  await tab.shot("connectors", { full: true });

  console.log("\n-- changing one");
  check(/0 of 7 on/.test(await tab.js(text(card("GitHub")))), "GitHub's card says how many workspaces it syncs");
  await tab.js(click(card("GitHub"), "0 of 7 on"));
  const REPO = (name: string) => `[...${DLG}.querySelectorAll('.cn-repo-row')].find((r) => r.querySelector('b').textContent === '${name}')`;
  const ON = (name: string) => `${REPO(name)}?.querySelector('.is-on')?.textContent`;
  check(await tab.sees(`${TITLE} === 'Edit GitHub' && ${DLG}.querySelectorAll('.cn-repo-row').length === 7`), "which opens Edit, with every one of them");
  await tab.js(click(REPO("shop"), "Assigned"));
  await tab.js(click(REPO("ledger"), "All"));
  check(await tab.sees(`${ON("shop")} === 'Assigned' && ${ON("ledger")} === 'All' && /2 of 7 on/.test(${text(`${DLG}.querySelector('.sec-t')`)})`), "each is Off, Assigned or All");
  check(!(await tab.js(`${DLG}.querySelector('[name=api_key]')`)), "with no token to paste, signed in as it is");
  await tab.shot("edit-github");
  check(!sent.some((s) => /\/issues$/.test(s.at)), "and nothing is sent as you pick");
  await tab.js(click(DLG, "Cancel"));
  check((await tab.sees(`!${DLG}`)) && /0 of 7 on/.test(await tab.js(text(card("GitHub")))), "Cancel leaves them as they were");
  await tab.js(click(card("GitHub"), "Edit GitHub"));
  await tab.sees(`!!${REPO("shop")}`);
  check((await tab.js(ON("shop"))) === "Off", "opened again, they're as they were");
  await tab.js(click(REPO("shop"), "Assigned"));
  await tab.js(click(DLG, "Save"));
  check(await tab.sees(`!${DLG} && /1 of 7 on/.test(${text(card("GitHub"))})`), "Save saves them, and the card says so");
  await tab.js(click(card("OpenAI"), "Edit OpenAI"));
  await tab.sees(`${TITLE} === 'Edit OpenAI'`);
  await tab.js(`${DLG}.querySelector('[name="setting:day_limit"]').value = '12'`);
  await tab.shot("edit-openai");
  await tab.js(click(DLG, "Save"));
  check(await tab.sees(`!${DLG} && /of \\$12/.test(${text(card("OpenAI"))})`), "an API connector's day limit changes in its modal");
  await tab.js(click(`[...${card("OpenAI")}.querySelectorAll('.cn-api-row')][1]`, "Ask first"));
  check(await tab.sees(`/3 on/.test(${text(`${card("OpenAI")}?.querySelector('.cn-st')`)})`), "and its switches stay on its card");
  await tab.js(click(card("Linear"), "Edit Linear"));
  await tab.sees(`${TITLE} === 'Edit Linear'`);
  check((await tab.js(`${DLG}.querySelector('[name=api_key]').placeholder`)) === "Paste a new API key here", "the key's box says what goes in it");
  await tab.shot("edit-linear");
  await tab.key("Escape", 27);
  check(await tab.sees(`!${DLG}`), "Escape closes it");
  await tab.js(click(card("Linear"), "Edit Linear"));
  await tab.sees(`${TITLE} === 'Edit Linear'`);
  await tab.js(type("teams", "ENG"));
  await tab.js(click(DLG, "Save"));
  check((await tab.sees(`!${DLG} && /Teams ENG Destination shop/.test(${text(card("Linear"))})`)) && (await conn("linear")).workspace, `a save keeps where its tasks went before (${await tab.js(text(card("Linear")))})`);
  await tab.js(click(card("Linear"), "Clear"));
  check((await tab.sees(`!/Destination/.test(${text(card("Linear"))})`)) && !(await conn("linear")).workspace, "until Clear ends that");
  await tab.js(click(card("Datadog"), "Edit Datadog"));
  await tab.sees(`${TITLE} === 'Edit Datadog'`);
  await tab.shot("edit-datadog");
  await tab.go("#/tasks");
  await tab.sees("/tasks/.test(location.hash)");

  // With no GitHub App here (its answer made to say so), a token is the only way in, so it's asked for.
  await tab.js(`(() => { const f = window.fetch; window.fetch = (u, ...a) => (String(u).endsWith('/api/github/app') ? Promise.resolve(new Response('{"app":null}', { headers: { 'content-type': 'application/json' } })) : f(u, ...a)); location.hash = '${SETTINGS}'; })()`);
  await tab.sees(click(row("GitHub"), "Connect another GitHub"));
  check(await tab.sees(`${TITLE} === 'Connect GitHub' && !!${DLG}.querySelector('[name=api_key]') && !!${button(DLG, "Connect")}`), "with no GitHub App, GitHub takes a token");
  await tab.shot("connect-github-token");

  console.log("\n-- a cloud's machines and images");
  await tab.go(SETTINGS);
  await tab.sees(`!!${card("boat")}`);
  await tab.js(click(card("boat"), "New machine on boat"));
  check(await tab.sees(`${TITLE} === 'New machine on boat' && !!${DLG}.querySelector('select[name=size]') && !${button(DLG, "Back")}`), "New machine opens over the list, on that account");
  await tab.shot("new-boat");
  await tab.js(type("name", "shop-boat"));
  await tab.js(click(DLG, "Cancel"));
  await tab.sees(`!${DLG}`);
  await tab.js(click(card("boat"), "New image"));
  check(await tab.sees(`${TITLE} === 'New image'`), "so does New image");
  await tab.shot("new-image");
  await tab.js(type("name", "node-and-postgres"));
  await tab.js(click(DLG, "Create"));
  check(await tab.sees("/^#\\/images\\//.test(location.hash)"), `which goes to its page (${await tab.js("location.hash")})`);
  await asks("an image", "Delete it", /^Delete node-and-postgres\? The saved snapshots are deleted from boat\./);
  await tab.js(`${DEL}.scrollIntoView({ block: 'center' })`);
  await tab.shot("image-delete");
  await tab.go(SETTINGS);
  check(await tab.sees(`/node-and-postgres/.test(${text(card("boat"))})`), "and is on boat's card");

  console.log("\n-- removing one");
  const remove = async (name: string) => {
    await tab.js(`${card(name)}.querySelector('.cn-more .menu-btn-x').click()`);
    await tab.sees(click(`${card(name)}.querySelector('.cn-more-menu')`, "Remove"));
    return tab.sees(`${TITLE} === 'Remove ${name}?'`);
  };
  check(await remove("Datadog"), "Remove, from its menu, asks in a modal");
  await tab.js(click(DLG, "Cancel"));
  check((await tab.sees(`!${DLG}`)) && (await conn("datadog")), "Cancel keeps it");
  await remove("Datadog");
  await tab.js(click(DLG, "Remove"));
  check((await tab.sees(`!${DLG} && !${card("Datadog")}`)) && !(await conn("datadog")), "Remove removes it");
  await remove("exe.dev");
  check(await tab.sees(`/1 machine on exe\\.dev/i.test(${text(DLG)}) && /Leave it there/.test(${text(DLG)}) && ${DLG}.querySelector('input[type=radio]').checked`), "one with a machine asks what becomes of it, and leaves it there unless you say");
  await tab.shot("remove-exe");
  await tab.js(`[...${DLG}.querySelectorAll('input[type=radio]')][1].click()`);
  check(await tab.sees(`!!${button(DLG, "Remove, and delete 1 machine")} && /can't be undone/.test(${text(DLG)})`), "the button says when it deletes it");
  await tab.js(click(DLG, "Cancel"));
  await tab.sees(`!${DLG}`);

  console.log("\n-- on a phone");
  const phone = await open(cookie, 390, 844);
  await phone.go(MACHINES);
  await phone.sees(`!!${row("boat")}`);
  check(await phone.js(FITS), "Add machine fits");
  await phone.shot("phone-machine");
  await phone.js(click(row("boat"), "New machine on boat"));
  await phone.sees(`!!${DLG}.querySelector('select[name=size]')`);
  check(await phone.js(FITS), "a new machine fits, its buttons on the screen");
  await phone.shot("phone-new-boat");
  await phone.go(SETTINGS);
  await phone.sees(`!!${card("boat")} && !!${card("GitHub")}`);
  check(await phone.js(`${FITS} && [...document.querySelectorAll('.cl-card *, .cl-av *')].every((e) => e.getBoundingClientRect().right <= innerWidth)`), "the list fits");
  check(await phone.js("[...document.querySelectorAll('.cl-head .cn-st span')].every((e) => e.scrollWidth <= e.clientWidth)"), "with how each one's doing said whole");
  await phone.shot("phone-connectors", { full: true });
  await phone.js(`${card("GitHub")}.querySelector('.cn-more .menu-btn-x').click()`);
  check(await phone.sees(`(() => { const r = ${card("GitHub")}.querySelector('.cn-more-menu')?.getBoundingClientRect(); return !!r && r.width > 0 && r.left >= 0 && r.right <= innerWidth; })()`), "and its menu on the screen");
  await phone.js(click(card("GitHub"), "Edit GitHub"));
  await phone.sees(`!!${REPO("shop")}`);
  check(await phone.js(FITS), "and so does Edit GitHub");
  await phone.shot("phone-edit-github");

  check(!wordy.length, `a label says what its box is, and no more${wordy.length ? `: ${wordy.join(" | ")}` : ""}`);
  check(!errors.length, `the page logged no errors${errors.length ? `: ${[...new Set(errors)].join(" | ").slice(0, 600)}` : ""}`);
} finally {
  ws?.close();
  try {
    process.kill(-chrome.pid!, "SIGTERM");
  } catch {}
  server.kill("SIGTERM");
  for (const s of [github, linear, dd, apis, exe, boat]) s.close();
  await sleep(300);
  fs.rmSync(chromeProfile, { recursive: true, force: true });
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
