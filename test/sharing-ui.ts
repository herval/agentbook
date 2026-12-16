#!/usr/bin/env node
// Who's on something of yours, the same everywhere (web/components/people/Sharing.tsx), in a real browser: a group's
// Members, a page's (a dashboard's, an artifact's) People, a note's and a task's Share, a thread's About. Each
// lists its owner and the people on it, invites a contact picked in Invite's menu, takes one off, says with Undo
// what it did, and lists the invites still open to people on other agentbooks. Inviting someone who'd see private
// threads of yours on it, or the notes inside a note, says which first, and nobody is on it until you say so. On a page
// and a doc, what each of them may do is picked too: as they're invited, and on their row after, by mouse or keyboard.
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
      const key = async (k: string) => {
        for (const type of ["rawKeyDown", ...(k === "Enter" ? ["char"] : []), "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38 }[k] || 0, ...(type === "char" ? { text: "\r" } : {}) });
        await sleep(80);
      };
      const dark = (on: boolean) => cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: on ? "dark" : "light" }] });
      return { js, go, shot, key, dark };
    },
  };
}

const BOX = "document.querySelector('.sharing, .kv-people')"; // a thread's is a row of its About
const TEXT = `(${BOX}?.innerText || '').replace(/\\s+/g, ' ').trim()`;
const ON = `[...(${BOX}?.querySelectorAll('.ctb:not(.ctb--asked) b, .kv-person > a') || [])].map((b) => b.textContent.trim()).join()`;
const ASK = `(${BOX}?.querySelector('.sharing-ask p')?.textContent || '').trim()`;
const TOASTS = "[...document.querySelectorAll('[class*=toast]')].map((t) => t.innerText.replace(/\\s+/g, ' ')).join(' | ')";
const button = (scope: string, label: string) => `[...(${scope}?.querySelectorAll('button') || [])].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
// Invite, and its menu of contacts: who's in it, and one of them.
const INVITE = `${BOX}?.querySelector('.pk > button[aria-label="Invite"]')`;
const CONTACTS = `[...(${BOX}?.querySelectorAll('.pk-menu [data-pk-value]:not([hidden])') || [])]`;
const x = (user: string) => `${BOX}?.querySelector('button[aria-label^="Take @${user} "], button[aria-label="Remove @${user}"]')`;
// What someone on it may do: the button on their row (its words, its focus), and the menu it opens.
const pick = (user: string) => `${BOX}?.querySelector('button[aria-label^="What @${user} can do"]')`;
const NEW_PICK = `${BOX}?.querySelector('.ctb--new button[aria-label^="What they can do"]')`;
const MENU = "document.querySelector('.vis-pop[role=menu]')";
const row = (name: string) => `[...(${MENU}?.querySelectorAll('[role=menuitemradio]') || [])].find((b) => b.textContent.trim().startsWith(${JSON.stringify(name)}))`;
const can = (user: string) => `(${pick(user)}?.textContent || '').trim()`;
const type = (text: string) => `(() => { const i = ${BOX}.querySelector('.pk-menu [data-pk-q]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`;

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const signIn = async (username: string, display_name: string) => (await req("POST", "/api/auth/test-person", { body: { username, display_name } })).cookie as string;
  const cookie = await signIn("oscar", "Oscar");
  const mine = (p: string, body: unknown = {}) => req("POST", p, { cookie, body });
  const cookies: Record<string, string> = {};
  const contact = async (user: string, name: string) => {
    const theirs = (cookies[user] = await signIn(user, name));
    await mine(`/api/people/${user}/contact`, { act: "ask" });
    await req("POST", "/api/people/oscar/contact", { cookie: theirs, body: { act: "yes" } });
  };
  await contact("alice", "Alice Lee");
  await contact("maya", "Maya Cruz");
  // A private thread of his, on each of them.
  const cwd = path.join(HOME, "dev", "app");
  fs.mkdirSync(cwd, { recursive: true });
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "wren", agent: "Claude", session_id: "h1", cwd } });
  await req("POST", "/api/procs/box-1/post", { body: { title: "Import the ledger" } });
  // And another, on nothing.
  await req("POST", "/api/hello", { body: { proc: "box-2", label: "robin", agent: "Claude", session_id: "h2", cwd } });
  await req("POST", "/api/procs/box-2/post", { body: { title: "Tidy the docs" } });
  const group = (await mine("/api/groups", { name: "Ledger import", emoji: "📒", brief: "" })).id;
  const page = (await mine("/api/pages", { title: "Launch plan" })).id;
  const task = (await mine("/api/tasks", { text: "Check the import totals" })).id;
  // Its agent makes a dashboard and an artifact: pages both, which the thread that made them is on.
  const dash = (await req("POST", "/api/procs/box-1/dashboards", { body: { title: "Checkout health", panels: [{ id: "n", type: "note", title: "What it is", data: { text: "Latency and errors." } }] } })).id;
  const artifact = (await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Demo", files: { "index.html": Buffer.from("<!doctype html><title>Demo</title><h1>Hello</h1>").toString("base64") } } })).id;
  const note = (await mine("/api/notes", { title: "Plans" })).id;
  const inside = (await mine("/api/notes", { title: "Pricing", parent: note })).id;
  const talk = (await mine("/api/talks", { text: "Who takes the launch?" })).id;
  check(group && page && dash && artifact && task && note && inside && talk, "a group, a page, a dashboard, an artifact, a task, a doc with a doc inside it, and a thread of his own");
  check((await mine(`/api/groups/${group}/threads`, { post: "h1" })).status === 200 && (await mine(`/api/tasks/${task}/link`, { post: "h1" })).status === 200 && (await mine(`/api/pages/${page}/threads`, { post: "h1" })).status === 200, "his private thread is in the group, and on the task and the page");

  const OPEN = { username: "leandro", handle: "leandro", name: null, state: "asked", at: new Date(Date.now() - 5 * 60e3).toISOString() };
  const browser = await connectChrome();
  const tab = await browser.openTab(cookie, 1280, 900);
  type Tab = typeof tab;
  // Invite's menu open, and who it has; one of them picked.
  const offered = async (t: Tab = tab) => {
    if (!(await t.js(`${CONTACTS}.length`))) await t.js(`${INVITE}?.click()`);
    await sleep(60);
    return String(await t.js(`${CONTACTS}.map((r) => r.dataset.pkValue).join()`));
  };
  const invite = async (user: string) => {
    await until(async () => (await offered()).split(",").includes(user));
    await tab.js(`${CONTACTS}.find((r) => r.dataset.pkValue === '${user}').click()`);
  };
  // Each: where it is, what opens it, its heading, its name in what's said, and what inviting someone says first.
  const PLACES = [
    { kind: "group", id: group, at: `#/groups/${group}/members`, title: "Members", name: "Ledger import", first: /^@alice will see your thread in it, with its steps and changes: .+\.$/ },
    { kind: "page", id: page, at: `#/pages/${page}/contributors`, title: "People", name: '"Launch plan"', first: /^@alice will see your thread on it, with its steps and changes: .+\.$/ },
    { kind: "page", what: "dashboard", id: dash, at: `#/pages/${dash}/contributors`, title: "People", name: '"Checkout health"', first: /^@alice will see your thread on it, with its steps and changes: .+\.$/ },
    { kind: "page", what: "artifact", id: artifact, at: `#/pages/${artifact}/contributors`, title: "People", name: '"Demo"', first: /^@alice will see your thread on it, with its steps and changes: .+\.$/ },
    { kind: "task", id: task, at: `#/tasks/${task}`, open: ".tk-acts", title: "People", name: "the task", first: /^@alice will see your thread on it, with its steps and changes: .+\.$/ },
    { kind: "note", id: note, at: `#/notes/${note}`, open: ".nh-tools", title: "People", name: '"Plans"', first: /^@alice will see the doc inside it: Pricing\.$/ },
    { kind: "thread", id: talk, at: `#/threads/${talk}`, title: "People", name: "the thread", first: null },
    { kind: "thread", what: "thread of an agent's", id: "h2", at: "#/threads/h2", title: "People", name: "the thread", first: null },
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
    check(await until(async () => await tab.js(`!!${INVITE}`)), `it has Invite (${await tab.js(TEXT)})`);
    check((await tab.js(ON)) === (p.kind === "thread" ? "" : "You"), "only he is on it");
    const roles = p.kind === "page" || p.kind === "note";
    check(roles ? (await tab.js(`(${NEW_PICK}?.textContent || '').trim()`)) === "Can edit" : !(await tab.js(`!!${NEW_PICK}`)), roles ? "whoever he invites can edit it, unless he picks less" : "with nothing to pick of what they may do");
    await tab.shot(`${pic}-alone`);

    // alice, from the menu.
    check(await until(async () => (await offered()) === "alice,maya"), `its menu has his contacts (${await offered()})`);
    check(await tab.js(`(() => { const r = ${BOX}.querySelector('.pk-menu').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })()`), "all of it in the window");
    await tab.shot(`${pic}-menu`);
    await invite("alice");
    if (p.first) {
      check(await until(async () => p.first.test(String(await tab.js(ASK)))), `inviting alice says what she'll see first (${await tab.js(ASK)})`);
      check(!sent.some((r) => r.at.startsWith("POST ") && r.body.user === "alice" && r.at.includes(p.id)), "and nothing is sent until he says so");
      await tab.shot(`${pic}-ask`);
      await tab.js(`${button(`${BOX}.querySelector('.sharing-ask')`, "Cancel")}.click()`);
      check(await until(async () => await tab.js(`!${BOX}.querySelector('.sharing-ask') && !!${INVITE}`)) && (await tab.js(ON)) === "You", "Cancel leaves her off it");
      await invite("alice");
      await until(async () => await tab.js(ASK));
      await tab.js(`${button(`${BOX}.querySelector('.sharing-ask')`, "Invite @alice")}.click()`);
    }
    const you = p.kind === "thread" ? "" : "You,";
    check(await until(async () => (await tab.js(ON)) === `${you}@alice`), `she's on it (${await tab.js(ON)})`);
    check(await until(async () => String(await tab.js(TOASTS)).includes(`@alice is ${p.kind === "group" ? "in" : "on"} ${p.name} now.`)), `and it says so (${await tab.js(TOASTS)})`);
    if (p.kind !== "thread") check(String(await tab.js(TEXT)).startsWith(`${p.title} 2 `) && /Joined just now/.test(String(await tab.js(TEXT))), `under ${p.title}, since when (${await tab.js(TEXT)})`);
    await tab.shot(`${pic}-one`);
    check(await until(async () => (await offered()) === "maya"), `and not offered again (${await offered()})`);
    await invite("maya");
    if (p.first) {
      await until(async () => await tab.js(ASK));
      await tab.js(`${button(`${BOX}.querySelector('.sharing-ask')`, "Invite @maya")}.click()`);
    }
    check(await until(async () => (await tab.js(ON)) === `${you}@alice,@maya`), `maya too (${await tab.js(ON)})`);
    check(await until(async () => !(await tab.js(`!!${INVITE}`)) && !(await tab.js(`!!${NEW_PICK}`))), "then there's nobody left to offer, so no Invite");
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
      check(/@leandro Invited 5m ago Cancel( Invite)?$/.test(String(await tab.js(TEXT))), "someone on another agentbook, invited and not in yet, is a row under them");
      await tab.js(`${button(`${BOX}.querySelector('.ctb--asked')`, "Cancel")}.click()`);
      check(await until(async () => !/leandro/.test(String(await tab.js(TEXT))) && String(await tab.js(TOASTS)).includes("Canceled your invite to @leandro.")), "Cancel takes it back");
      open = [OPEN];
    }
  }

  console.log("\n-- a thread on things with people on them");
  await tab.go("#/threads/h1");
  check(await until(async () => (await tab.js(ON)) === "@alice,@maya"), `its People has who sees it through them (${await tab.js(ON)})`);
  const through = String(await tab.js(TEXT));
  check(/@alice Through Check the import totals, Ledger import and Launch plan/.test(through) && /@maya Through Check the import totals and Launch plan/.test(through), `each with what lets them (${through})`);
  check(!(await tab.js(`!!${x("alice")}`)) && (await tab.js(`[...${BOX}.querySelectorAll('small a[href]')].some((a) => a.getAttribute('href').includes('/groups/${group}/members'))`)), "they come off it there, by a link, not here");
  await tab.shot("sharing-thread-through");

  console.log("\n-- what each may do");
  await contact("theo", "Theo Park");
  const peopleOf = async (p: Json): Promise<Json[]> => {
    const r = await req("GET", `/api/${p.kind}s/${p.id}`, { cookie });
    return (p.kind === "page" ? r.contributors : r.people) || [];
  };
  const roleOf = async (p: Json, user: string) => (await peopleOf(p)).find((c) => c.user === user)?.role || null;
  const said = (words: string) => until(async () => String(await tab.js(TOASTS)).includes(words));
  // A role picked in the menu a button opens, which a late scroll can close: opened again then.
  const choose = (btn: string, name: string) =>
    until(async () => {
      if (!(await tab.js(`!!${MENU}`))) await tab.js(`${btn}.click()`);
      await sleep(60);
      return await tab.js(`(() => { const r = ${row(name)}; r?.click(); return !!r; })()`);
    });
  for (const p of PLACES.filter((x) => x.kind === "page" || x.kind === "note")) {
    const what = p.what || p.kind;
    console.log(`\n-- ${what === "artifact" ? "an" : "a"} ${what}, by role`);
    await tab.go(p.at);
    if (p.open) {
      await until(async () => await tab.js(`!!${button(`document.querySelector('${p.open}')`, "Share")}`));
      await tab.js(`${button(`document.querySelector('${p.open}')`, "Share")}.click()`);
    }
    await until(async () => await tab.js(`!!${INVITE} && !!${pick("maya")}`));
    check((await tab.js(can("alice"))) === "Can edit" && (await tab.js(can("maya"))) === "Can edit", "alice and maya, invited as ever, can edit it");
    // maya, let comment: by mouse.
    await tab.js(`${pick("maya")}.click()`);
    await until(async () => await tab.js(`!!${MENU}`));
    check((await tab.js(`[...${MENU}.querySelectorAll('[role=menuitemradio] .fb-nm')].map((b) => b.textContent).join()`)) === "Can view,Can comment,Can edit" && (await tab.js(`document.activeElement === ${row("Can edit")} && ${row("Can edit")}.getAttribute('aria-checked')`)) === "true", "her menu has the three, the one she has ticked and focused");
    await tab.shot(`roles-${what}-menu`);
    await tab.js(`${row("Can comment")}.click()`);
    check((await until(async () => (await tab.js(can("maya"))) === "Can comment")) && (await said(`@maya can comment on ${p.name} now.`)) && (await roleOf(p, "maya")) === "comment", `she can comment on it, and it says so (${await tab.js(TOASTS)})`);
    await tab.js(`${button("document", "Undo")}.click()`);
    check((await until(async () => (await tab.js(can("maya"))) === "Can edit")) && (await roleOf(p, "maya")) !== "comment", "Undo lets her edit it again");
    // By keyboard: Enter opens it, the arrows go through it, Enter picks; Escape leaves it, and the button has the focus.
    await tab.js(`${pick("maya")}.focus()`);
    await tab.key("Enter");
    await until(async () => await tab.js(`!!${MENU}`));
    await tab.key("Escape");
    check(await until(async () => await tab.js(`!${MENU} && document.activeElement === ${pick("maya")}`)), "from the keyboard, Escape closes it and goes back to its button");
    await tab.key("Enter");
    await until(async () => await tab.js(`!!${MENU}`));
    await tab.key("ArrowUp");
    await tab.key("Enter");
    check((await until(async () => (await tab.js(can("maya"))) === "Can comment")) && (await tab.js(`document.activeElement === ${pick("maya")}`)), "and an arrow and Enter pick");
    // theo, invited to view it: whoever's invited takes what's picked, and no thread of his shows, so it isn't said to.
    await choose(NEW_PICK, "Can view");
    check(await until(async () => (await tab.js(`(${NEW_PICK}?.textContent || '').trim()`)) === "Can view"), "Invite, on Can view");
    await tab.shot(`roles-${what}-invite`);
    await invite("theo");
    if (p.kind === "note") {
      check(await until(async () => p.first!.test(String(await tab.js(ASK)).replace("@theo", "@alice"))), `the doc inside it is said first, to whoever it is (${await tab.js(ASK)})`);
      await tab.js(`${button(`${BOX}.querySelector('.sharing-ask')`, "Invite @theo")}.click()`);
    }
    check((await until(async () => (await tab.js(can("theo"))) === "Can view")) && (await said(`@theo can view ${p.name} now.`)) && (await roleOf(p, "theo")) === "view", `theo can view it, with nothing said of his threads (${await tab.js(TOASTS)})`);
    await tab.js(`${BOX}.scrollIntoView({ block: 'center' })`);
    await tab.shot(`roles-${what}`);
    // Let edit it, he'd see the private thread on it: said first.
    await choose(pick("theo"), "Can edit");
    if (p.kind === "page") {
      check((await until(async () => /^@theo will see your thread on it, with its steps and changes: .+\.$/.test(String(await tab.js(ASK))))) && (await roleOf(p, "theo")) === "view", `letting him edit it says what he'd see first (${await tab.js(ASK)})`);
      await tab.shot(`roles-${what}-raise`);
      await tab.js(`${button(`${BOX}.querySelector('.sharing-ask')`, "Cancel")}.click()`);
      check((await until(async () => !(await tab.js(ASK)))) && (await tab.js(can("theo"))) === "Can view", "Cancel leaves him viewing it");
    } else {
      check(await until(async () => (await tab.js(can("theo"))) === "Can edit"), "he can edit it: no thread of his on it to say");
      await tab.js(`${button("document", "Undo")}.click()`);
      await until(async () => (await tab.js(can("theo"))) === "Can view");
    }
    // Off it and back: as he was.
    await tab.js(`${x("theo")}.click()`);
    await until(async () => !String(await tab.js(ON)).includes("@theo"));
    await tab.js(`${button("document", "Undo")}.click()`);
    check((await until(async () => (await tab.js(can("theo"))) === "Can view")) && (await roleOf(p, "theo")) === "view", "taken off it and back with Undo, he can do what he could");
  }
  // In dark, and on a phone.
  await tab.dark(true);
  for (const [name, p] of [["page", PLACES[1]], ["note", PLACES[5]]] as const) {
    for (const [size, w] of [["desk", 1280], ["phone", 390]] as const) {
      for (const scheme of ["light", "dark"]) {
        const t = await browser.openTab(cookie, w, w === 390 ? 844 : 800);
        await t.dark(scheme === "dark");
        await t.go(p.at);
        if (p.open) {
          await until(async () => await t.js(`!!${button(`document.querySelector('${p.open}')`, "Share")}`));
          await t.js(`${button(`document.querySelector('${p.open}')`, "Share")}.click()`);
        }
        await until(async () => await t.js(`!!${pick("theo")}`));
        await t.js(`${BOX}.scrollIntoView({ block: 'center' })`);
        await sleep(250);
        await t.shot(`panel-${name}-${size}-${scheme}`);
        await t.js(`${pick("maya")}.click()`);
        await until(async () => await t.js(`!!${MENU}`));
        await sleep(150);
        if (w === 390 && scheme === "light") check(await t.js(`(() => { const r = ${MENU}.getBoundingClientRect(); return r.left >= 0 && r.right <= 390 && r.top >= 0 && r.bottom <= 844 && document.documentElement.scrollWidth <= 390; })()`), `the ${name === "note" ? "doc" : name}'s menu fits a phone`);
        await t.shot(`panel-${name}-menu-${size}-${scheme}`);
      }
    }
  }
  await tab.dark(false);

  console.log("\n-- on a phone");
  const phone = await browser.openTab(cookie, 390, 844);
  for (const p of PLACES) {
    if (p.kind === "thread") continue; // its About is in a sheet there
    await phone.go(p.at);
    if (p.open) {
      await until(async () => await phone.js(`!!${button(`document.querySelector('${p.open}')`, "Share")}`));
      await phone.js(`${button(`document.querySelector('${p.open}')`, "Share")}.click()`);
    }
    await until(async () => /Invited 5m ago/.test(String(await phone.js(TEXT))));
    const what = p.what || p.kind;
    check(await phone.js(`[...${BOX}.querySelectorAll('*')].every((e) => e.getBoundingClientRect().right <= 390) && document.documentElement.scrollWidth <= 390`), `${/^[aeiou]/.test(what) ? "an" : "a"} ${what}'s fits`);
    await phone.js(`${BOX}.scrollIntoView({ block: 'center' })`);
    await sleep(200);
    await phone.shot(`sharing-phone-${what}`);
  }

  console.log("\n-- with more than ten contacts");
  for (const [user, name] of ["Ana Reis", "Bo Lind", "Cora Diaz", "Dov Katz", "Eli Moss", "Fay Wong", "Gus Holt", "Hana Ito", "Ivo Berg", "Jun Park", "Kit Vale"].map((n) => [n.split(" ")[0].toLowerCase(), n])) await contact(user, name);
  for (const [size, w] of [["desk", 1280], ["phone", 390]] as const) {
    const t = await browser.openTab(cookie, w, w === 390 ? 844 : 900);
    await t.go(`#/groups/${group}/members`);
    await until(async () => await t.js(`!!${INVITE}`));
    check(await until(async () => (await offered(t)).split(",").length === 13), `${size}: the menu has the thirteen who aren't in (${await offered(t)})`);
    check(await t.js(`(() => { const r = ${BOX}.querySelector('.pk-menu').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth; })()`), "in the window");
    await t.shot(`sharing-many-${size}`);
    await t.js(type("katz"));
    check(await until(async () => (await t.js(`${CONTACTS}.map((r) => r.dataset.pkValue).join()`)) === "dov"), "and a box to find one in, by name");
    await t.js(type("@hana"));
    check(await until(async () => (await t.js(`${CONTACTS}.map((r) => r.dataset.pkValue).join()`)) === "hana"), "or by @username");
  }

  console.log("\n-- with no contacts");
  const lone = await signIn("zed", "Zed Roy");
  const doc = (await req("POST", "/api/notes", { cookie: lone, body: { title: "Alone" } })).id;
  const own = (await req("POST", "/api/talks", { cookie: lone, body: { text: "Where do I start?" } })).id;
  const t = await browser.openTab(lone, 1280, 900);
  const add = `${BOX} && [...${BOX}.querySelectorAll('a')].find((a) => a.textContent.trim() === 'Add contact')?.getAttribute('href')`;
  await t.go(`#/threads/${own}`);
  check(await until(async () => (await t.js(add)) === "#/people/zed"), `a thread has the way to add one instead (${await t.js(TEXT)})`);
  await t.shot("sharing-no-contacts-thread");
  await t.go(`#/notes/${doc}`);
  await until(async () => await t.js(`!!${button("document.querySelector('.nh-tools')", "Share")}`));
  await t.js(`${button("document.querySelector('.nh-tools')", "Share")}.click()`);
  check(await until(async () => (await t.js(add)) === "#/people/zed" && !(await t.js(`!!${NEW_PICK}`))), `and so does a doc (${await t.js(TEXT)})`);
  await t.shot("sharing-no-contacts");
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
