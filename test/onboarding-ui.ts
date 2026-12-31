#!/usr/bin/env node
// The setup wizard in a real browser (web/components/welcome/Wizard.tsx): someone new gets Theme, Agents, History and
// Mode in place of the app, with no sidebar, menu or feed until Open agentbook. A theme picked changes the wizard at
// once and is saved; an agent installed there turns into a switch with what's left to do; Include terminal threads
// and the mode picked are saved at the end; Skip brings nothing in and Import brings the threads to the feed, also
// before the page has read them. On a phone the button stays in reach and nothing is wider than the screen. A machine
// added later gets its card on the feed: the agents it can install are rows with their own Install, as in Add agent,
// and with nothing to import it doesn't say so.
// Run: node test/onboarding-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { THEMES } from "../plugin/shared/themes.ts";
import { fakeRelay } from "./fake-relay.ts";
import { poolPort, spawnTied, testPort, cliKey } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAIN = path.join(REPO, "plugin", "cli", "main.mjs");
const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";
const DAY = 86400e3;

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(f: () => Promise<T>, ms = 25e3): Promise<T | null> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await f().catch(() => null);
    if (v) return v;
    await sleep(150);
  }
  return null;
};

function writeTranscript(claudeDir: string, id: string, cwd: string, days: number, prompt: string, reply: string) {
  const dir = path.join(claudeDir, "projects", cwd.replace(/[/.]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${id}.jsonl`);
  const at = (min: number) => new Date(Date.now() - days * DAY + min * 60e3).toISOString();
  const lines = [
    { type: "permission-mode", permissionMode: "default", sessionId: id },
    { parentUuid: null, isSidechain: false, uuid: `${id}-0`, timestamp: at(0), cwd, sessionId: id, version: "2.1.0", gitBranch: "main", type: "user", message: { role: "user", content: prompt } },
    { parentUuid: null, isSidechain: false, uuid: `${id}-1`, timestamp: at(1), cwd, sessionId: id, version: "2.1.0", gitBranch: "main", type: "assistant", message: { role: "assistant", model: "claude-opus-5-5", content: [{ type: "text", text: reply }] } },
  ];
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const t = new Date(Date.now() - days * DAY);
  fs.utimesSync(file, t, t);
}

async function startFresh(label: string, portBase: number) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `agentbook-ob-ui-${label}-`)));
  const claude = path.join(root, "claude-config");
  const alpha = path.join(root, "work", "alpha");
  const beta = path.join(root, "work", "beta");
  writeTranscript(claude, "11111111-1111-4111-8111-111111111111", alpha, 1, "Fix auth redirect", "Fixed the redirect path.");
  writeTranscript(claude, "22222222-2222-4222-8222-222222222222", alpha, 3, "Add dark theme tokens", "Added theme variables.");
  writeTranscript(claude, "33333333-3333-4333-8333-333333333333", beta, 5, "Clean up stale tests", "Removed unused fixtures.");

  const relay = await fakeRelay();
  const ada = { sub: "google:1001", acct: `0193a000-0000-7000-8000-00000000${portBase}`, email: "ada@example.com", name: "Ada Lovelace" };
  relay.person = ada;
  const port = testPort(portBase, 30);
  const cliPort = poolPort();
  const page = `http://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    AGENTBOOK_ROOT: root,
    AGENTBOOK_PORT: String(cliPort),
    AGENTBOOK_SERVER_PORT: String(port),
    CLAUDE_CONFIG_DIR: claude,
    AGENTBOOK_CODEX: "0",
    AGENTBOOK_OPENCLAW: "0",
    AGENTBOOK_HERMES: "0",
    AGENTBOOK_TERMINAL: "0",
    AGENTBOOK_DSH: "0",
    AGENTBOOK_AGY: "0",
    AGENTBOOK_GROK: "0",
    AGENTBOOK_DESKTOP_DIRS: "",
    AGENTBOOK_CLAUDE: "/usr/bin/false",
    AGENTBOOK_RELAY_URL: relay.url,
    AGENTBOOK_MACHINE: `fresh-${label}`,
    AGENTBOOK_RELOAD: "0",
  };
  for (const k of ["AGENTBOOK_HOME", "AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "CLAUDE_JOB_DIR", "AGENTBOOK_TEST_PEOPLE"]) delete env[k];

  const pids = new Set<number>();
  const daemon = spawnTied(process.execPath, [MAIN, "run", "--webui"], { env, stdio: "ignore", detached: true });
  pids.add(daemon.pid!);
  await until(async () => (await fetch(`${page}/`)).ok);
  const started = (await (await fetch(`${page}/api/first-run/start`, { method: "POST", headers: { origin: page } })).json()) as Json;
  relay.approve(started.code);
  const cliStatus = async () => (await (await fetch(`http://127.0.0.1:${cliPort}/api/status`, { headers: cliKey(root) })).json()) as Json;
  const handed = await until(async () => {
    const s = await cliStatus();
    return s.pid && s.pid !== daemon.pid && s.page === page ? s : null;
  }, 60e3);
  if (handed?.pid) pids.add(handed.pid);
  await until(async () => {
    const r = await fetch(`${page}/api/auth/me`);
    return r.ok ? ((await r.json()) as Json) : null;
  }, 30e3);

  // Sign in once via the fake relay so the browser gets a real session cookie.
  const jar = new Map<string, string>();
  const get = async (url: string) => {
    const r = await fetch(url, { redirect: "manual", headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
    for (const c of r.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const eq = pair.indexOf("=");
      if (/Max-Age=0\b/.test(c)) jar.delete(pair.slice(0, eq));
      else jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    return r;
  };
  const toRelay = (await get(`${page}/api/auth/relay/start?${new URLSearchParams({ origin: page })}`)).headers.get("location") || "";
  const back = (await get(toRelay)).headers.get("location") || "";
  await get(back);
  await until(async () => (await cliStatus()).connected, 30e3);
  const cookie = [...jar].map(([k, v]) => ({ name: k, value: v }));
  return {
    root,
    page,
    home: path.join(root, "accounts", ada.acct),
    cookie,
    close: async () => {
      for (const pid of pids) {
        try {
          process.kill(pid, "SIGTERM");
        } catch {}
      }
      await sleep(400);
      await relay.close();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-ob-ui-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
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
    async openTab(url: string, cookies: { name: string; value: string }[], width = 1280, height = 800, before = "") {
      const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
      const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
      const cdp = (method: string, params: object = {}) => send(method, params, sid);
      await cdp("Runtime.enable");
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
      if (before) {
        await cdp("Page.enable");
        await cdp("Page.addScriptToEvaluateOnNewDocument", { source: before });
      }
      for (const c of cookies) await cdp("Network.setCookie", { url, name: c.name, value: c.value });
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

// A second machine, as the page hears of one: new, with agents found, agents it can install, and no past sessions.
// Installing one takes two reads, then it's there, waiting for its provider.
const NEW_MACHINE = "build-box";
const secondMachine = `(() => {
  const real = window.fetch;
  const json = (x) => new Response(JSON.stringify(x), { headers: { "content-type": "application/json" } });
  const row = (kind, agent, name, more) => ({ kind, agent, name, ok: true, status: "Connected", detail: "", ...more });
  const recipe = { state: "available", source: "https://example.com/guide", after: "" };
  const missing = { ok: false, status: "Not connected", detail: "" };
  let reads = -1;
  window.__installs = [];
  window.fetch = async (input, init) => {
    const u = new URL(typeof input === "string" ? input : input.url, location.href);
    if (u.pathname === "/api/q/side") {
      const d = await (await real(input, init)).json();
      d.records["machine:${NEW_MACHINE}"] = { name: "${NEW_MACHINE}", mine: true, online: true, here: false, history: "pending" };
      d.order.machine = [...(d.order.machine || []), "machine:${NEW_MACHINE}"];
      return json(d);
    }
    if (u.searchParams.get("machine") !== "${NEW_MACHINE}") return real(input, init);
    if (u.pathname === "/api/history") return json({ machine: "${NEW_MACHINE}", pending: true, today: new Date().toISOString().slice(0, 10), agents: [], folders: [], sessions: [] });
    if (u.pathname === "/api/openclaw") return json({});
    if (u.pathname === "/api/runtimes/install") {
      window.__installs.push(JSON.parse(init.body).kind);
      reads = 0;
      return json({ ok: true });
    }
    if (u.pathname !== "/api/runtimes") return real(input, init);
    if (reads >= 0) reads++;
    const hermes = reads < 0 ? { ...missing, install: recipe } : reads < 3 ? { ...missing, install: { ...recipe, state: "installing", output: "Downloading" } } : { install: { ...recipe, state: "installed" }, provider: { configured: false } };
    return json({ machine: "${NEW_MACHINE}", runtimes: [
      row("claude-code", "claude", "Claude Code", { detail: "Threads you start from agentbook run in the background." }),
      row("codex", "codex", "Codex", { ...missing, status: "Not found", install: recipe }),
      row("hermes", "hermes", "Hermes", hermes),
      row("dsh", "dsh", "DeepSeek Harness", { ...missing, install: recipe }),
      row("grok", "grok", "Grok", { ...missing, status: "Off", install: recipe }),
      row("devin", "devin", "Devin", { remote: true }),
    ] });
  };
})()`;

// The machine the wizard sets up, as the page hears of it: Hermes, which it can install, takes two reads to install,
// then waits for its provider.
const installsHermes = `(() => {
  const real = window.fetch;
  const json = (x) => new Response(JSON.stringify(x), { headers: { "content-type": "application/json" } });
  const recipe = { state: "available", source: "https://example.com/guide", after: "Run hermes setup to choose your model provider before starting a thread." };
  const missing = { ok: false, status: "Not connected", detail: "" };
  let reads = -1;
  window.__installs = [];
  window.fetch = async (input, init) => {
    const u = new URL(typeof input === "string" ? input : input.url, location.href);
    if (u.pathname === "/api/runtimes/install") {
      window.__installs.push(JSON.parse(init.body).kind);
      reads = 0;
      return json({ ok: true });
    }
    if (u.pathname !== "/api/runtimes") return real(input, init);
    const d = await (await real(input, init)).json();
    if (reads >= 0) reads++;
    const hermes = reads < 0 ? { ...missing, install: recipe } : reads < 3 ? { ...missing, install: { ...recipe, state: "installing" } } : { ok: true, status: "Connected", detail: "", install: { ...recipe, state: "installed" }, provider: { configured: false } };
    d.runtimes = [...(d.runtimes || []).filter((r) => r.kind !== "hermes"), { kind: "hermes", agent: "hermes", name: "Hermes", ...hermes }];
    return json(d);
  };
})()`;
// A machine that's slow to say what its past is: the wizard never hears.
const slowPast = `(() => {
  const real = window.fetch;
  window.fetch = (input, init) => {
    const u = new URL(typeof input === "string" ? input : input.url, location.href);
    if (u.pathname === "/api/history" && !init?.method && document.querySelector("[data-onboarding]")) return new Promise(() => {});
    return real(input, init);
  };
})()`;
const STEP = 'document.querySelector(".sw-steps [aria-current]")?.textContent.trim()';
const tap = (sel: string) => `(() => { const b = document.querySelector(${JSON.stringify(sel)}); return b && !b.disabled ? (b.click(), true) : null; })()`;
const inView = (sel: string) => `(() => { const r = document.querySelector(${JSON.stringify(sel)})?.getBoundingClientRect(); return !!r && r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight; })()`;

let skipEnv: Awaited<ReturnType<typeof startFresh>> | null = null;
let importEnv: Awaited<ReturnType<typeof startFresh>> | null = null;
let slowEnv: Awaited<ReturnType<typeof startFresh>> | null = null;

try {
  const browser = await connectChrome();

  // ---------- 1. Every step, an install, and Skip ----------
  skipEnv = await startFresh("skip", 6800);
  const tab1 = await browser.openTab(`${skipEnv.page}/#/`, skipEnv.cookie, 1280, 800, installsHermes);
  check(await until(() => tab1.js(`!!document.querySelector("[data-onboarding]") && ${STEP} === "Theme" || null`)), "someone new lands on the setup wizard, on Theme");
  const first = (await tab1.js(`(() => ({
    steps: [...document.querySelectorAll(".sw-steps button")].map((b) => b.textContent.trim()).join(),
    lede: document.querySelector(".sw-lede")?.textContent,
    themes: document.querySelectorAll(".sw-themes button").length,
    chrome: [".nav--top", ".col-side", ".menu-btn", "[data-menu]", ".compose"].filter((s) => document.querySelector(s)),
  }))()`)) as Json;
  check(first.steps === "Theme,Agents,History,Mode", `four steps, named (${first.steps})`);
  check(first.lede === "Choose the look of your agentbook." && first.themes === THEMES.length, `all ${THEMES.length} themes, under one line (${first.lede})`);
  check(!first.chrome.length, `no sidebar, menu or feed until setup is done (${first.chrome.join()})`);
  check(await tab1.js(inView("[data-sw-next]")), "Next is in reach without scrolling");
  await tab1.js('[...document.querySelectorAll(".sw-themes button")].find((b) => b.textContent.includes("Getaway")).click()');
  check(await until(() => tab1.js('document.documentElement.dataset.edition === "getaway" || null')), "a theme picked changes the wizard at once");
  check(await until(() => tab1.js('fetch("/api/auth/me").then((r) => r.json()).then((j) => j.prefs?.theme === "getaway" || null)')), "and is saved");
  await tab1.shot("wizard-theme");
  await tab1.js('location.hash = "#/pages"');
  await sleep(250);
  check(await tab1.js('!!document.querySelector("[data-onboarding]") && !document.querySelector(".nav--top")'), "another address keeps the wizard until setup is done");

  await tab1.js(tap("[data-sw-next]"));
  check(await until(() => tab1.js(`${STEP} === "Agents" && !!document.querySelector(".sw-agent-li[data-kind=hermes]") || null`)), "Next opens Agents, with the machine's agents");
  await tab1.js('[...document.querySelectorAll(".sw-agent-li[data-kind=hermes] button")].find((b) => b.textContent.includes("Install")).click()');
  check(await until(() => tab1.js('/Installing on fresh-skip/.test(document.querySelector(".sw-agent-li[data-kind=hermes]").textContent) || null')), "Install runs on the machine, and the row says so");
  check(await until(() => tab1.js('(() => { const li = document.querySelector(".sw-agent-li[data-kind=hermes]"); return (li.querySelector("input[role=switch]")?.checked && /hermes setup/.test(li.textContent)) || null; })()'), 20e3), "once in, the row is a switch, on, with what's left to do");
  await tab1.js('[...document.querySelectorAll(".sw-agent-li[data-kind=hermes] button")].find((b) => b.textContent === "Set up").click()');
  check(await until(() => tab1.js('!!document.querySelector(".sw-agent-li[data-kind=hermes] .provider-setup") || null')), "Set up opens the provider's setup under the row");
  check((await tab1.js("window.__installs.join()")) === "hermes", "and only Hermes was installed");
  const TERMINALS = `document.querySelector("input[aria-label='Include terminal threads']")`;
  check(await tab1.js(`${TERMINALS}?.checked`), "Include terminal threads starts on");
  await tab1.js(`${TERMINALS}.click()`);
  await tab1.shot("wizard-agents");

  // A phone, while the machine waits: the button in reach on each step, nothing wider than the screen.
  const phone = await browser.openTab(`${skipEnv.page}/#/`, skipEnv.cookie, 393, 852, installsHermes);
  check(await until(() => phone.js(`${STEP} === "Theme" || null`)), "the wizard on a phone");
  await phone.js(tap(".sw-themes button[value=crt]"));
  check(await until(() => phone.js('document.documentElement.dataset.edition === "crt" && !!document.querySelector(".sw-themes button[value=crt][aria-pressed=true]")')), "CRT is selectable from the phone wizard");
  const fits: string[] = [];
  for (const s of ["Theme", "Agents", "History", "Mode"]) {
    await phone.js(`[...document.querySelectorAll(".sw-steps button")].find((b) => b.textContent.trim() === "${s}").click()`);
    await until(() => phone.js(`${STEP} === "${s}" || null`));
    await sleep(s === "History" ? 1200 : 200);
    const ok = await phone.js(`${inView(".sw-acts .btn--dark")} && document.documentElement.scrollWidth <= window.innerWidth`);
    if (!ok) fits.push(s);
    await phone.shot(`wizard-phone-${s.toLowerCase()}`);
  }
  check(!fits.length, `on a phone each step's button is in reach and nothing is wider than the screen (${fits.join() || "all fit"})`);

  await tab1.js(tap("[data-sw-next]"));
  const hist = (await until(() => tab1.js(`(() => { const t = document.querySelector(".sw-total"); return ${STEP} === "History" && t && document.querySelector("[data-sw-import]") ? { total: t.textContent, lede: document.querySelector(".sw-lede").textContent, skip: ${inView("[data-sw-skip]")}, imp: ${inView("[data-sw-import]")} } : null; })()`))) as Json;
  check(/^3 threads$/.test(hist?.total || ""), `History counts the past sessions (${hist?.total})`);
  check(hist?.skip && hist?.imp, "Skip and Import are both in reach without scrolling");
  await tab1.shot("wizard-history");
  await tab1.js(tap("[data-sw-skip]"));
  check(await until(() => tab1.js(`${STEP} === "Mode" && document.querySelectorAll(".sw-modes button").length === 7 || null`)), "Skip opens Mode, with the seven modes");
  check(/If you're used to Conductor or Cursor\./.test(await tab1.js('document.querySelector(".sw-modes [data-mode=workbench]").textContent')), "each mode says what the mode is like");
  await tab1.js('document.querySelector(".sw-modes [data-mode=board]").click()');
  await tab1.shot("wizard-mode");
  await tab1.js(tap("[data-sw-open]"));
  const afterSkip = await until(() => tab1.js('!document.querySelector("[data-onboarding]") && !!document.querySelector(".nav--top") && !!document.querySelector(".col-side") || null'));
  check(afterSkip, "Open agentbook opens the app, sidebar and all");
  check((await tab1.js('localStorage.getItem("agentbook.feedView")')) === '"board"' || (await tab1.js('localStorage.getItem("agentbook.feedView")')) === "board", "in the mode picked");
  check(await until(() => tab1.js('fetch("/api/auth/me").then((r) => r.json()).then((j) => j.prefs?.private_terminals === true || null)')), "Include terminal threads, switched off, is saved");
  check(await until(() => tab1.js('fetch("/api/history?machine=fresh-skip").then((r) => r.json()).then((h) => (!h.pending && !!h.progress?.finished) || null)'), 15e3), "the machine has the pick, with nothing to bring in");
  await tab1.js("location.reload(); true");
  await sleep(500);
  check(await until(() => tab1.js('!!document.querySelector(".nav--top") || null')), "the app opens again, not the wizard");
  await sleep(1500);
  check(!(await tab1.js('!!document.querySelector(".ob-card")')), "and no card is left on the feed to say nothing came in");
  await tab1.shot("after-skip-desktop");
  const gateAfterSkip = JSON.parse(fs.readFileSync(path.join(skipEnv.home, "cli", "gate.json"), "utf8"));
  check(gateAfterSkip.history_pick && gateAfterSkip.history_pick !== "pending", "skipping records the pick in gate.json");

  // ---------- 2. Import ----------
  importEnv = await startFresh("imp", 6840);
  const tab2 = await browser.openTab(`${importEnv.page}/#/`, importEnv.cookie, 1280, 800);
  check(await until(() => tab2.js(`${STEP} === "Theme" || null`)), "a second fresh user lands on the wizard");
  await tab2.js('window.__errs = []; window.addEventListener("error", (e) => window.__errs.push(String(e.error?.stack || e.message))); window.addEventListener("unhandledrejection", (e) => window.__errs.push(String(e.reason?.stack || e.reason))); true');
  await tab2.js(tap("[data-sw-next]"));
  await until(() => tab2.js(`${STEP} === "Agents" || null`));
  await tab2.js(tap("[data-sw-next]"));
  check(await until(() => tab2.js(tap("[data-sw-import]"))), "History offers Import");
  check(await until(() => tab2.js(tap("[data-sw-open]"))), "and Mode, Open agentbook");
  const afterImport = await until(() => tab2.js('!document.querySelector("[data-onboarding]") && !!document.querySelector(".nav--top") && document.body.textContent.includes("Fix auth redirect")'), 30e3);
  if (!afterImport) {
    const diag = await tab2.js('JSON.stringify({ errs: window.__errs, url: location.href, len: document.body.innerHTML.length, text: document.body.textContent.slice(0, 300) })');
    console.log("DIAG tab2:", diag);
  }
  check(afterImport, "Import, then Open agentbook, opens the app and brings the threads into the feed");
  await tab2.shot("after-import-desktop");

  // ---------- 3. Its last word, dismissed on one page, is gone from every page ----------
  const said = await until(() => tab2.js('(() => { const b = [...document.querySelectorAll(".ob-done button")].find((x) => x.textContent.trim() === "Dismiss"); return b && document.querySelector(".ob-done").textContent.includes("Brought in") ? (b.click(), true) : null; })()'), 30e3);
  check(said, "once they're in, the card says so, with a Dismiss");
  check(await until(() => tab2.js('!document.querySelector(".ob-done") || null')), "Dismiss takes it away");
  // Another page of yours (another address, browser or phone) remembers nothing of this one's.
  check(await until(() => tab2.js('fetch("/api/history?machine=fresh-imp").then((r) => r.json()).then((h) => !!h.progress?.seen || null)'), 15e3), "the machine is told it was dismissed");
  await tab2.js('Object.keys(localStorage).filter((k) => k.startsWith("agentbook.welcome.")).forEach((k) => localStorage.removeItem(k)); location.reload(); true');
  await sleep(500);
  const fresh = await until(() => tab2.js('!!document.querySelector(".nav--top") && document.body.textContent.includes("Fix auth redirect") || null'), 20e3);
  check(fresh && !(await tab2.js('!!document.querySelector(".ob-done")')), "and it stays away on a page that never saw it dismissed: the machine stopped saying it");

  // ---------- 4. Import before the past is read ----------
  slowEnv = await startFresh("slow", 6870);
  const tab3 = await browser.openTab(`${slowEnv.page}/#/`, slowEnv.cookie, 1280, 800, slowPast);
  check(await until(() => tab3.js(`${STEP} === "Theme" || null`)), "a third fresh user lands on the wizard");
  await tab3.js(tap("[data-sw-next]"));
  await until(() => tab3.js(`${STEP} === "Agents" || null`));
  await tab3.js(tap("[data-sw-next]"));
  check(await until(() => tab3.js(`(${STEP} === "History" && /Reading past sessions on fresh-slow/.test(document.querySelector(".sw-body").textContent)) || null`)), "whose machine is still reading its past sessions at History");
  await tab3.shot("wizard-history-reading");
  check((await tab3.js('[...document.querySelectorAll(".sw-acts button")].map((b) => b.textContent.trim()).join()')) === "Skip,Import", `Skip and Import are there all the same (${await tab3.js('[...document.querySelectorAll(".sw-acts button")].map((b) => b.textContent.trim()).join()')})`);
  await tab3.js(tap("[data-sw-import]") + " || " + tap("[data-sw-next]"));
  await until(() => tab3.js(tap("[data-sw-open]")));
  check(await until(() => tab3.js('!document.querySelector("[data-onboarding]") && document.body.textContent.includes("Fix auth redirect") || null'), 30e3), "and Import brings the threads into the feed");

  // ---------- 5. A machine added later: its card on the feed ----------
  const tab4 = await browser.openTab(`${importEnv.page}/#/`, importEnv.cookie, 393, 852, secondMachine);
  const CARD = `document.querySelector('[aria-label="Set up ${NEW_MACHINE}"]')`;
  check(await until(() => tab4.js(`!!${CARD}?.querySelector(".setup-row") || null`)), "a machine added later has its card on the feed");
  const card = (await tab4.js(`(() => {
    const c = ${CARD};
    return {
      title: c.querySelector("h1").textContent,
      heads: [...c.querySelectorAll("h2")].map((x) => x.textContent),
      numbers: c.querySelectorAll(".ob-h .n").length,
      follows: [...c.querySelectorAll(".ob-row .t b")].map((x) => x.textContent),
      installs: [...c.querySelectorAll(".setup-row")].map((x) => [x.querySelector("b").textContent, x.querySelector(".setup-line .btn")?.textContent].join(": ")),
      text: c.textContent,
      captions: c.querySelectorAll(".ob-hello + p, .ob-note").length,
      over: c.scrollWidth - c.clientWidth,
    };
  })()`)) as Json;
  check(card.title === `Configure ${NEW_MACHINE}`, `it's titled for what it's for (${card.title})`);
  check(card.captions === 0, "with no caption under the title, and no note under the agents");
  check(card.heads.join() === `Agents on ${NEW_MACHINE}` && card.numbers === 0 && !/past/i.test(card.text), `with nothing to import, it has no import step, and no step numbers (${card.heads.join()})`);
  check(card.follows.join() === "Claude Code" && card.installs.join() === "Codex: Install,Hermes: Install,DeepSeek Harness: Install", `each agent it can install has its own Install, and one turned off there isn't listed (${card.installs.join()})`);
  check(!/cloud|Devin/i.test(card.text), "no cloud agents: they don't install on a machine");
  check(card.over <= 0, "nothing is wider than the card on a phone");
  await tab4.shot("new-machine-phone");
  const press = (label: string, on = "") => tab4.js(`(() => { const b = [...${CARD}.querySelectorAll(".setup-row button")].find((x) => x.textContent === ${JSON.stringify(label)} && x.closest(".setup-row").textContent.includes(${JSON.stringify(on)})); return b ? (b.click(), true) : null; })()`);
  await press("Install", "Hermes");
  check(await until(() => press(`Install on ${NEW_MACHINE}`)), "Install opens the same step as in Add agent, in the card");
  check(await until(() => tab4.js(`/Installing…/.test(${CARD}.textContent) || null`)), "the card follows the install");
  await tab4.shot("new-machine-installing");
  check(await until(() => tab4.js(`!!${CARD}.querySelector(".provider-setup") || null`)), "once it's in, its provider is set up right there");
  check((await tab4.js("window.__installs.join()")) === "hermes" && (await tab4.js("location.hash")) === "#/", "and the page never left the feed");
  await tab4.shot("new-machine-installed");
} finally {
  ws?.close();
  try {
    process.kill(-chrome.pid!, "SIGTERM");
  } catch {}
  await skipEnv?.close();
  await importEnv?.close();
  await slowEnv?.close();
  fs.rmSync(chromeProfile, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
