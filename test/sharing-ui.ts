#!/usr/bin/env node
// Who's on something of yours, the same everywhere (web/components/people/Sharing.tsx), in a real browser: a group's
// Members, a page's (a dashboard's, an artifact's) Contributors, a note's and a task's Share, a thread's About. Each
// lists its owner and the people on it, invites one by a contact's chip or by @username, takes one off, says with Undo
// what it did, and lists the invites still open to people on other agentbooks. Inviting someone who'd see private
// threads of yours on it, or the notes inside a note, says which first, and nobody is on it until you say so.
// Run: node test/sharing-ui.ts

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

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sharing-")));
const PORT = testPort(7980, 20);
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
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sharing-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;

// What the browser is answered instead of the server, by method and path; and what it sent them.
const fakes = new Map<string, () => { json: unknown }>();
const sent: { at: string; body: Json }[] = [];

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
    const at = `${request.method} ${new globalThis.URL(request.url).pathname}`;
    if (request.method === "POST") {
      let body: Json = {};
      try {
        body = JSON.parse(request.postData || "{}");
      } catch {}
      sent.push({ at, body });
    }
    const out = fakes.get(at)?.();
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
      await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/spaces/*" }, { urlPattern: "*/people" }, { urlPattern: "*/members" }, { urlPattern: "*/contributors" }] });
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

const BOX = "document.querySelector('.sharing')";
const TEXT = `(${BOX}?.innerText || '').replace(/\\s+/g, ' ').trim()`;
const ON = `[...(${BOX}?.querySelectorAll('.ctb b') || [])].map((b) => b.textContent.trim()).join()`;
const ASK = `(${BOX}?.querySelector('.sharing-ask p')?.textContent || '').trim()`;
const TOASTS = "[...document.querySelectorAll('[class*=toast]')].map((t) => t.innerText.replace(/\\s+/g, ' ')).join(' | ')";
const button = (scope: string, label: string) => `[...(${scope}?.querySelectorAll('button') || [])].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
const chip = (user: string) => `[...(${BOX}?.querySelectorAll('.sharing-sugg button') || [])].find((b) => b.title === 'Invite @${user}')`;
const x = (user: string) => `${BOX}?.querySelector('button[aria-label^="Take @${user} "]')`;
const type = (text: string) => `(() => { const i = ${BOX}.querySelector('input[name=user]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`;

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const signIn = async (username: string, display_name: string) => (await req("POST", "/api/auth/test-person", { body: { username, display_name } })).cookie as string;
  const cookie = await signIn("oscar", "Oscar");
  const mine = (p: string, body: unknown = {}) => req("POST", p, { cookie, body });
  for (const [user, name] of [["alice", "Alice Lee"], ["maya", "Maya Cruz"]]) {
    const theirs = await signIn(user, name);
    await mine(`/api/people/${user}/contact`, { act: "ask" });
    await req("POST", "/api/people/oscar/contact", { cookie: theirs, body: { act: "yes" } });
  }
  // A private thread of his, on each of them.
  const cwd = path.join(HOME, "dev", "app");
  fs.mkdirSync(cwd, { recursive: true });
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "wren", agent: "Claude", session_id: "h1", cwd } });
  await req("POST", "/api/procs/box-1/post", { body: { title: "Import the ledger" } });
  const group = (await mine("/api/groups", { name: "Ledger import", emoji: "📒", brief: "" })).id;
  const page = (await mine("/api/pages", { title: "Launch plan" })).id;
  const task = (await mine("/api/tasks", { text: "Check the import totals" })).id;
  // Its agent makes a dashboard and an artifact: pages both, which the thread that made them is on.
  const dash = (await req("POST", "/api/procs/box-1/dashboards", { body: { title: "Checkout health", panels: [{ id: "n", type: "note", title: "What it is", data: { text: "Latency and errors." } }] } })).id;
  const artifact = (await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Demo", files: { "index.html": Buffer.from("<!doctype html><title>Demo</title><h1>Hello</h1>").toString("base64") } } })).id;
  const note = (await mine("/api/notes", { title: "Plans" })).id;
  const inside = (await mine("/api/notes", { title: "Pricing", parent: note })).id;
  const talk = (await mine("/api/talks", { text: "Who takes the launch?" })).id;
  check(group && page && dash && artifact && task && note && inside && talk, "a group, a page, a dashboard, an artifact, a task, a note with a note inside it, and a thread of his own");
  check((await mine(`/api/groups/${group}/threads`, { post: "h1" })).status === 200 && (await mine(`/api/tasks/${task}/link`, { post: "h1" })).status === 200 && (await mine(`/api/pages/${page}/threads`, { post: "h1" })).status === 200, "his private thread is in the group, and on the task and the page");

  const OPEN = { username: "leandro", handle: "leandro", name: null, state: "asked", at: new Date(Date.now() - 5 * 60e3).toISOString() };
  const browser = await connectChrome();
  const tab = await browser.openTab(cookie, 1280, 900);
  // Each: where it is, what opens it, its heading, its name in what's said, and what inviting someone says first.
  const PLACES = [
    { kind: "group", id: group, at: `#/groups/${group}/members`, title: "Members", name: "Ledger import", first: /^@alice will see your thread in it, with its steps and changes: .+\.$/ },
    { kind: "page", id: page, at: `#/pages/${page}/contributors`, title: "Contributors", name: '"Launch plan"', first: /^@alice will see your thread on it, with its steps and changes: .+\.$/ },
    { kind: "page", what: "dashboard", id: dash, at: `#/pages/${dash}/contributors`, title: "Contributors", name: '"Checkout health"', first: /^@alice will see your thread on it, with its steps and changes: .+\.$/ },
    { kind: "page", what: "artifact", id: artifact, at: `#/pages/${artifact}/contributors`, title: "Contributors", name: '"Demo"', first: /^@alice will see your thread on it, with its steps and changes: .+\.$/ },
    { kind: "task", id: task, at: `#/tasks/${task}`, open: ".tk-acts", title: "People", name: "the task", first: /^@alice will see your thread on it, with its steps and changes: .+\.$/ },
    { kind: "note", id: note, at: `#/notes/${note}`, open: ".nh-tools", title: "People", name: '"Plans"', first: /^@alice will see the note inside it: Pricing\.$/ },
    { kind: "thread", id: talk, at: `#/threads/${talk}`, title: "People", name: "it", first: null },
    { kind: "thread", what: "thread of an agent's", id: "h1", at: "#/threads/h1", title: "People", name: "it", first: null },
  ];
  for (const p of PLACES) {
    const what = p.what || p.kind;
    const pic = `sharing-${what.split(" ").at(-1)!.replace("agent's", "agent")}`;
    console.log(`\n-- ${/^[aeiou]/.test(what) ? "an" : "a"} ${what}`);
    let open = p.kind === "thread" ? [] : [OPEN];
    fakes.set(`GET /api/spaces/${p.kind}/${p.id}/elsewhere`, () => ({ json: { people: open, threads: [] } }));
    fakes.set(`POST /api/spaces/${p.kind}/${p.id}/elsewhere/leandro/take-back`, () => ((open = []), { json: {} }));
    await tab.go(p.at);
    if (p.open) {
      await until(async () => await tab.js(`!!${button(`document.querySelector('${p.open}')`, "Share")}`));
      await tab.js(`${button(`document.querySelector('${p.open}')`, "Share")}.click()`);
    }
    check(await until(async () => await tab.js(`!!${chip("alice")} && !!${chip("maya")}`)), `it offers his contacts (${await tab.js(TEXT)})`);
    check((await tab.js(ON)) === (p.kind === "thread" ? "" : "You"), "only he is on it");
    await tab.shot(`${pic}-alone`);

    // alice, by her chip.
    await tab.js(`${chip("alice")}.click()`);
    if (p.first) {
      check(await until(async () => p.first.test(String(await tab.js(ASK)))), `inviting alice says what she'll see first (${await tab.js(ASK)})`);
      check(!sent.some((r) => r.at.startsWith("POST ") && r.body.user === "alice" && r.at.includes(p.id)), "and nothing is sent until he says so");
      await tab.shot(`${pic}-ask`);
      await tab.js(`${button(`${BOX}.querySelector('.sharing-ask')`, "Cancel")}.click()`);
      check(await until(async () => await tab.js(`!${BOX}.querySelector('.sharing-ask') && !!${chip("alice")}`)), "Cancel leaves her off it");
      await tab.js(`${chip("alice")}.click()`);
      await until(async () => await tab.js(ASK));
      await tab.js(`${button(`${BOX}.querySelector('.sharing-ask')`, "Invite @alice")}.click()`);
    }
    const you = p.kind === "thread" ? "" : "You,";
    check(await until(async () => (await tab.js(ON)) === `${you}@alice`), `she's on it (${await tab.js(ON)})`);
    check(await until(async () => String(await tab.js(TOASTS)).includes(`@alice is ${p.kind === "group" ? "in" : "on"} ${p.name} now.`)), `and it says so (${await tab.js(TOASTS)})`);
    check(String(await tab.js(TEXT)).startsWith(`${p.title} ${p.kind === "thread" ? 1 : 2} `) && /Joined just now/.test(String(await tab.js(TEXT))) && !(await tab.js(`!!${chip("alice")}`)), `under ${p.title}, since when, and not offered again (${await tab.js(TEXT)})`);

    // maya, typed: the chips narrow to her.
    await tab.js(type("cruz"));
    check(await until(async () => (await tab.js(`[...${BOX}.querySelectorAll('.sharing-sugg button')].map((b) => b.textContent.trim()).join()`)).endsWith("@maya")), "typing narrows his contacts, by name too");
    await tab.js(type("@maya"));
    await sleep(60);
    await tab.js(`${BOX}.querySelector('form').requestSubmit()`);
    if (p.first) {
      await until(async () => await tab.js(ASK));
      await tab.js(`${button(`${BOX}.querySelector('.sharing-ask')`, "Invite @maya")}.click()`);
    }
    check(await until(async () => (await tab.js(ON)) === `${you}@alice,@maya`), `maya by @username (${await tab.js(ON)})`);
    check(/No contacts to invite\./.test(String(await tab.js(TEXT))), "then there's nobody left to offer");
    await tab.shot(`${pic}`);

    // Off, and back with Undo: but out of a group, whose threads left with them.
    await tab.js(`${x("maya")}.click()`);
    check(await until(async () => (await tab.js(ON)) === `${you}@alice` && String(await tab.js(TOASTS)).includes(`@maya is ${p.kind === "group" ? "out of" : "off"} ${p.name}.`)), `× takes her off it (${await tab.js(TOASTS)})`);
    const undo = button("document", "Undo");
    if (p.kind === "group") check(!(await tab.js(`!!${undo}`)), "without Undo, as her threads left with her");
    else {
      await tab.js(`${undo}.click()`);
      check(await until(async () => (await tab.js(ON)) === `${you}@alice,@maya`), "Undo puts her back");
    }

    // The invite still open on another agentbook.
    if (p.kind !== "thread") {
      check(/Open invites @leandro 5m ago Cancel Invite/i.test(String(await tab.js(TEXT))), "the invite to someone on another agentbook is open, above Invite");
      await tab.js(`${button(`${BOX}.querySelector('.sharing-open')`, "Cancel")}.click()`);
      check(await until(async () => !/Open invites/i.test(String(await tab.js(TEXT))) && String(await tab.js(TOASTS)).includes("Canceled your invite to @leandro.")), "Cancel takes it back");
      open = [OPEN];
    }
  }

  console.log("\n-- on a phone");
  const phone = await browser.openTab(cookie, 390, 844);
  for (const p of PLACES) {
    if (p.kind === "thread") continue; // its About is in a sheet there
    await phone.go(p.at);
    if (p.open) {
      await until(async () => await phone.js(`!!${button(`document.querySelector('${p.open}')`, "Share")}`));
      await phone.js(`${button(`document.querySelector('${p.open}')`, "Share")}.click()`);
    }
    await until(async () => /Open invites/i.test(String(await phone.js(TEXT))));
    const what = p.what || p.kind;
    check(await phone.js(`[...${BOX}.querySelectorAll('*')].every((e) => e.getBoundingClientRect().right <= 390) && document.documentElement.scrollWidth <= 390`), `${/^[aeiou]/.test(what) ? "an" : "a"} ${what}'s fits`);
    await phone.js(`${BOX}.scrollIntoView({ block: 'center' })`);
    await sleep(200);
    await phone.shot(`sharing-phone-${what}`);
  }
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
