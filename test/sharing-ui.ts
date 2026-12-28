#!/usr/bin/env node
// Who something is shared with, the same everywhere (web/components/people/Sharing.tsx), in a real browser: a group's
// Members, a page's (a dashboard's, an artifact's) People, a doc's and a task's Share, a thread's card. Each lists whoever
// made it and the people on it with their roles; Add has the contacts who aren't on it, and then the roles, with none
// picked; a row's role is a menu, which changes it or takes them off; each says with Undo what it did. A role that shows
// someone private threads of yours, or the docs inside a doc, or lets them run an agent of yours, says so first, and
// nothing happens until you say so. By mouse or keyboard, with a lot of contacts and with none. And who you pick in the
// box for a new thread goes with what that pulls from the cloud.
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
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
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
      await cdp("Fetch.enable", { patterns: [{ urlPattern: "*/api/spaces/*" }, { urlPattern: "*/people" }, { urlPattern: "*/members" }, { urlPattern: "*/contributors" }, { urlPattern: "*/api/cloud/pull" }] });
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

const BOX = "document.querySelector('.sharing')";
const TEXT = `(${BOX}?.innerText || '').replace(/\\s+/g, ' ').trim()`;
// Each row of it, by whose it is, and the role it says: the thing's own agents apart.
const rowOf = (user: string) => `${BOX}?.querySelector('.ctb[data-on="${user}"]')`;
const ON = `[...(${BOX}?.querySelectorAll('.ctb[data-on]') || [])].filter((r) => r.querySelector('.role--owner') || [${JSON.stringify(["alice", "maya", "theo"]).slice(1, -1)}].includes(r.dataset.on)).map((r) => r.dataset.on).join()`;
const role = (user: string) => `(${rowOf(user)}?.querySelector('.role, .role-pick')?.textContent || '').trim()`;
const TOASTS = "[...document.querySelectorAll('[class*=toast]')].map((t) => t.innerText.replace(/\\s+/g, ' ')).join(' | ')";
const button = (scope: string, label: string) => `[...(${scope}?.querySelectorAll('button') || [])].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;
// Add, the menu it and a role open, and what's in it: contacts, roles, and the sentence with its button.
const ADD = `${BOX}?.querySelector('.ctb-add')`;
const MENU = "document.querySelector('.role-pop')";
const CONTACTS = `[...(${MENU}?.querySelectorAll('[data-add]') || [])].filter((b) => /@/.test(b.textContent))`;
const ROLES = `[...(${MENU}?.querySelectorAll('[role=menuitemradio]') || [])].map((b) => b.textContent.trim()).join()`;
const SURE = `(${MENU}?.querySelector('.role-sure')?.textContent || '').trim()`;
const GO = `${MENU}?.querySelector('.role-go')`;
const pick = (user: string) => `${rowOf(user)}?.querySelector('.role-pick')`;
const item = (r: string) => `${MENU}?.querySelector('[data-role=${r}]')`;
const type = (text: string) => `(() => { const i = ${MENU}.querySelector('.fb-find input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`;
const inWindow = `(() => { const r = ${MENU}.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && document.documentElement.scrollWidth <= innerWidth; })()`;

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
  // A thread of his, on each of them.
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
  check((await mine(`/api/groups/${group}/threads`, { post: "h1" })).status === 200 && (await mine(`/api/tasks/${task}/link`, { post: "h1" })).status === 200 && (await mine(`/api/pages/${page}/threads`, { post: "h1" })).status === 200, "his thread is in the group, and on the task and the page");

  const OPEN = { username: "leandro", handle: "leandro", name: null, state: "asked", at: new Date(Date.now() - 5 * 60e3).toISOString() };
  const browser = await connectChrome();
  const tab = await browser.openTab(cookie, 1280, 900);
  type Tab = typeof tab;
  const press = async (what: string, t: Tab = tab) => !!(await until(() => t.js(`(() => { const b = ${what}; b?.click(); return !!b; })()`), 5000));
  const open = async (p: { at: string; open?: string }, t: Tab = tab) => {
    await t.go(p.at);
    if (p.open) await press(`document.querySelector('${p.open} [data-share]')`, t);
    return until(() => t.js(`!!${BOX}`));
  };
  // Add's menu open, and the contacts in it; one of them picked, and a role for them.
  const offered = async (t: Tab = tab) => {
    if (!(await t.js(`!!${MENU}`))) await t.js(`${ADD}?.click()`);
    await sleep(60);
    return String(await t.js(`${CONTACTS}.map((r) => r.dataset.add).join()`));
  };
  const add = async (user: string, r: string) => {
    await until(async () => (await offered()).split(",").includes(user));
    await press(`${CONTACTS}.find((r) => r.dataset.add === '${user}')`);
    await press(item(r));
  };
  const said = (words: string) => until(async () => String(await tab.js(TOASTS)).includes(words), 6000);
  const ALL = "Viewer,Commenter,Editor,Owner";
  const FEW = "Viewer,Editor,Owner";
  const SEES = /^@alice can see your thread: Import the ledger\.$/;
  // Each: where it is, what opens it, the roles there are, who made it, and what a Viewer and an Editor of it are said to get.
  const PLACES: { kind: string; what?: string; id: string; at: string; open?: string; roles: string; view: RegExp | null; edit: RegExp | null }[] = [
    { kind: "group", id: group, at: `#/groups/${group}/members`, roles: FEW, view: SEES, edit: SEES },
    { kind: "page", id: page, at: `#/pages/${page}/contributors`, roles: ALL, view: null, edit: SEES },
    { kind: "page", what: "dashboard", id: dash, at: `#/pages/${dash}/contributors`, roles: ALL, view: null, edit: SEES },
    { kind: "page", what: "artifact", id: artifact, at: `#/pages/${artifact}/contributors`, roles: ALL, view: null, edit: SEES },
    { kind: "task", id: task, at: `#/tasks/${task}`, open: ".tk-page", roles: FEW, view: SEES, edit: SEES },
    { kind: "note", id: note, at: `#/notes/${note}`, open: ".nh-tools", roles: ALL, view: /^@alice can read the doc inside: Pricing\.$/, edit: /^@alice can read the doc inside: Pricing\.$/ },
    { kind: "thread", id: talk, at: `#/threads/${talk}`, open: ".post--full", roles: "Viewer,Commenter,Owner", view: null, edit: null },
    { kind: "thread", what: "thread of an agent's", id: "h2", at: "#/threads/h2", open: ".post--full", roles: "Viewer,Commenter,Owner", view: null, edit: null },
  ];
  const peopleOf = async (p: Json): Promise<Json[]> => {
    if (p.kind === "thread") return (await req("GET", `/api/q/thread/${p.id}?n=1`, { cookie })).records?.[`thread:${p.id}`]?.people || [];
    const r = await req("GET", `/api/${p.kind}s/${p.id}`, { cookie });
    return (p.kind === "page" ? r.contributors : p.kind === "group" ? r.members : p.kind === "task" ? r.task?.people : r.people) || [];
  };
  for (const p of PLACES) {
    const what = p.what || p.kind;
    const pic = `sharing-${what.split(" ").at(-1)!.replace("agent's", "agent")}`;
    console.log(`\n-- ${/^[aeiou]/.test(what) ? "an" : "a"} ${what}`);
    let asked = p.kind === "thread" ? [] : [OPEN];
    fakes.set(`GET /api/spaces/${p.kind}/${p.id}/elsewhere`, () => ({ json: { people: asked, threads: [] } }));
    fakes.set(`POST /api/spaces/${p.kind}/${p.id}/elsewhere/leandro/take-back`, () => ((asked = []), { json: {} }));
    await open(p);
    check(await until(async () => await tab.js(`!!${ADD}`)), `it has Add (${await tab.js(TEXT)})`);
    check((await tab.js(ON)) === "oscar" && (await tab.js(role("oscar"))) === "Owner", "only he is on it, its Owner");
    await tab.shot(`${pic}-alone`);

    // alice, from the menu: the roles come after her name, and none is picked.
    check(await until(async () => (await offered()) === "alice,maya"), `its menu has his contacts (${await offered()})`);
    check(await tab.js(inWindow), "all of it in the window");
    await tab.shot(`${pic}-menu`);
    await press(`${CONTACTS}.find((r) => r.dataset.add === 'alice')`);
    check((await until(async () => (await tab.js(ROLES)) === p.roles, 3000)) && !(await tab.js(`!!${MENU}.querySelector('.is-on')`)), `then the roles there are on it, with none picked (${await tab.js(ROLES)})`);
    await tab.shot(`${pic}-roles`);
    const before = sent.length;
    await press(item("view"));
    if (p.view) {
      check(await until(async () => p.view!.test(String(await tab.js(SURE)))), `making alice a Viewer says what she'll see first (${await tab.js(SURE)})`);
      check(!sent.slice(before).some((r) => r.body.user === "alice"), "and nothing is sent until he says so");
      await tab.shot(`${pic}-sure`);
      await press(`${MENU}.querySelector('[aria-label=Back]')`);
      check((await until(async () => (await tab.js(ROLES)) === p.roles, 3000)) && (await tab.js(ON)) === "oscar", "Back goes to the roles, and leaves her off it");
      await press(item("view"));
      check(await until(async () => (await tab.js(`${GO}?.textContent`)) === "Add as Viewer", 3000), "the button says which role");
      await press(GO);
    }
    check(await until(async () => (await tab.js(ON)) === "oscar,alice" && (await tab.js(role("alice"))) === "Viewer"), `she's on it, a Viewer (${await tab.js(TEXT)})`);
    check(await said("@alice added as Viewer."), `and it says so (${await tab.js(TOASTS)})`);
    check(await until(async () => (await peopleOf(p)).find((x) => x.user === "alice")?.role === "view", 6000), "and so does the server");
    await tab.shot(`${pic}-one`);
    check(await until(async () => (await offered()) === "maya"), `she's not offered again (${await offered()})`);
    await press(`${CONTACTS}.find((r) => r.dataset.add === 'maya')`);
    await press(item("own"));
    const name = String(await tab.js(SURE));
    check(/^@maya can add people\b/.test(name), `an Owner is said to add people (${name})`);
    await press(GO);
    check(await until(async () => (await tab.js(ON)) === "oscar,alice,maya" && (await tab.js(role("maya"))) === "Owner"), `maya, an Owner too (${await tab.js(TEXT)})`);

    // alice, given more: what more she gets is said, when there's any.
    if (p.roles.includes("Editor")) {
      await press(pick("alice"));
      check((await until(async () => await tab.js(`${item("view")}?.getAttribute('aria-checked') === 'true'`), 3000)) === true, "a row's role is a menu, with the one they have ticked");
      await press(item("edit"));
      if (p.edit && !p.view) {
        check(await until(async () => p.edit!.test(String(await tab.js(SURE)))), `an Editor gets more, said first (${await tab.js(SURE)})`);
        await tab.shot(`${pic}-raise`);
        check((await tab.js(`${GO}?.textContent`)) === "Make Editor", "with one button");
        await press(GO);
      }
      check((await until(async () => (await tab.js(role("alice"))) === "Editor")) && (await said("@alice is now an Editor.")), `she's an Editor (${await tab.js(TOASTS)})`);
      await press(button("document", "Undo"));
      check(await until(async () => (await tab.js(role("alice"))) === "Viewer"), "Undo makes her a Viewer again");
    }
    await tab.shot(`${pic}`);

    // Off, and back with Undo: but out of a group, whose threads left with them, if there were any.
    await press(pick("maya"));
    await press(item("off"));
    check((await until(async () => (await tab.js(ON)) === "oscar,alice")) && (await said("@maya removed.")), `Remove takes her off it (${await tab.js(TOASTS)})`);
    await press(button("document", "Undo"));
    check(await until(async () => (await tab.js(ON)) === "oscar,alice,maya" && (await tab.js(role("maya"))) === "Owner"), "Undo puts her back, an Owner as she was");
    if (p.kind !== "thread") {
      // The invite still open on another agentbook.
      check(/Pending · invited \d+m ago/.test(String(await tab.js(`${rowOf("leandro")}?.innerText || ''`))), `someone on another agentbook, invited and not in yet, is a row too (${await tab.js(TEXT)})`);
      await press(pick("leandro"));
      check((await until(async () => (await tab.js(`${item("off")}?.textContent`)) === "Cancel invite", 3000)) === true, "whose menu cancels the invite");
      await press(item("off"));
      check((await until(async () => !/leandro/.test(String(await tab.js(TEXT))))) && (await said("Canceled your invite to @leandro.")), "and it's gone");
      asked = [OPEN];
    }
  }

  console.log("\n-- a thread on things with people on them");
  await tab.go("#/threads/h1");
  await press(`document.querySelector('.post--full [data-share]')`);
  const through = `(${BOX}?.innerText || '').replace(/\\s+/g, ' ')`;
  check(await until(async () => /Alice Lee Through .*Ledger import/.test(String(await tab.js(through))) && /Maya Cruz Through .*Ledger import/.test(String(await tab.js(through)))), `its list has who sees it through them, each with what lets them (${await tab.js(through)})`);
  check(!(await tab.js(`!!${pick("alice")}`)) && (await tab.js(`[...${BOX}.querySelectorAll('.ctb p a[href]')].some((a) => a.getAttribute('href').includes('/groups/${group}'))`)), "they come off it there, by a link, not here");
  await tab.shot("sharing-thread-through");

  console.log("\n-- by keyboard");
  await open(PLACES[1]);
  await until(async () => await tab.js(`!!${pick("alice")}`));
  await tab.js(`${pick("alice")}.focus()`);
  await tab.key("Enter");
  check(await until(async () => await tab.js(`document.activeElement === ${item("view")}`), 3000), "Enter opens a role's menu, on the role they have");
  await tab.key("Escape");
  check(await until(async () => await tab.js(`!${MENU} && document.activeElement === ${pick("alice")}`)), "Escape closes it and goes back to its button");
  await tab.key("Enter");
  await until(async () => await tab.js(`!!${MENU}`));
  await tab.key("ArrowDown");
  await tab.key("Enter");
  check((await until(async () => (await tab.js(role("alice"))) === "Commenter")) && (await tab.js(`document.activeElement === ${pick("alice")}`)), "and an arrow and Enter pick");

  // In dark, and on a phone.
  await tab.dark(true);
  const thing = (w: string) => PLACES.find((x) => x.kind === w)!;
  for (const [name, p] of [["page", thing("page")], ["note", thing("note")]] as const) {
    for (const [size, w] of [["desk", 1280], ["phone", 390]] as const) {
      for (const scheme of ["light", "dark"]) {
        const t = await browser.openTab(cookie, w, w === 390 ? 844 : 800);
        await t.dark(scheme === "dark");
        await open(p, t);
        await until(async () => await t.js(`!!${pick("maya")}`));
        await t.js(`${BOX}.scrollIntoView({ block: 'center' })`);
        await sleep(250);
        await t.shot(`panel-${name}-${size}-${scheme}`);
        await t.js(`${pick("maya")}.click()`);
        await until(async () => await t.js(`!!${MENU}`));
        await sleep(150);
        if (w === 390 && scheme === "light") check(await t.js(inWindow), `the ${name === "note" ? "doc" : name}'s menu fits a phone`);
        await t.shot(`panel-${name}-menu-${size}-${scheme}`);
      }
    }
  }
  await tab.dark(false);

  console.log("\n-- on a phone");
  const phone = await browser.openTab(cookie, 390, 844);
  for (const p of PLACES) {
    if (p.kind === "thread") continue; // its About is in a sheet there
    await open(p, phone);
    await until(async () => /Pending · invited \d+m ago/.test(String(await phone.js(TEXT))));
    const what = p.what || p.kind;
    check(await phone.js(`[...${BOX}.querySelectorAll('*')].every((e) => e.getBoundingClientRect().right <= 390) && document.documentElement.scrollWidth <= 390`), `${/^[aeiou]/.test(what) ? "an" : "a"} ${what}'s fits`);
    await phone.js(`${BOX}.scrollIntoView({ block: 'center' })`);
    await sleep(200);
    await phone.shot(`sharing-phone-${what}`);
  }

  console.log("\n-- pulling from the cloud, in the box for a new thread");
  const TASK = "https://chatgpt.com/codex/tasks/task_e_0123456789abcdef";
  const SHARE = "document.querySelector('[data-launch] [data-share]')";
  fakes.set("POST /api/cloud/pull", () => ({ json: { ok: true, id: "h2", kind: "codex" } }));
  await tab.go("#/");
  await press(SHARE);
  await add("alice", "view");
  check(await until(async () => (await tab.js(role("alice"))) === "Viewer"), `alice is picked as a Viewer (${await tab.js(TEXT)})`);
  await press(SHARE);
  await press("document.querySelector('[data-launch] [aria-label=\"Pull from the cloud\"]')");
  const paste = `(() => { const i = document.querySelector('[data-cloud-url]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(TASK)}); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`;
  await until(() => tab.js(paste));
  await tab.shot("sharing-cloud-pull");
  await press("document.querySelector('[data-cloud-pull]')");
  const pull = await until(async () => sent.find((r) => r.at === "POST /api/cloud/pull"));
  check(pull?.body.ref === TASK && JSON.stringify(pull.body.people) === JSON.stringify([{ user: "alice", role: "view" }]), `Pull says who's on the thread (${JSON.stringify(pull?.body)})`);
  // The same page still, not loaded again: who's picked is only kept there.
  await until(() => tab.js("location.hash.startsWith('#/threads/')"));
  await tab.js("location.hash = '#/'");
  check(await until(async () => (await tab.js(`${SHARE}?.title`)) === "Share: only you"), `and the next one starts with nobody picked (${await tab.js(`${SHARE}?.title`)})`);

  console.log("\n-- with more than ten contacts");
  for (const [user, name] of ["Ana Reis", "Bo Lind", "Cora Diaz", "Dov Katz", "Eli Moss", "Fay Wong", "Gus Holt", "Hana Ito", "Ivo Berg", "Jun Park", "Kit Vale"].map((n) => [n.split(" ")[0].toLowerCase(), n])) await contact(user, name);
  for (const [size, w] of [["desk", 1280], ["phone", 390]] as const) {
    const t = await browser.openTab(cookie, w, w === 390 ? 844 : 900);
    await t.go(`#/groups/${group}/members`);
    await until(async () => await t.js(`!!${ADD}`));
    await t.js(`${ADD}.scrollIntoView({ block: 'center' })`);
    await sleep(200);
    check(await until(async () => (await offered(t)).split(",").length === 11), `${size}: the menu has the eleven who aren't in (${await offered(t)})`);
    check(await t.js(inWindow), "in the window");
    await t.shot(`sharing-many-${size}`);
    await t.js(type("katz"));
    check(await until(async () => (await t.js(`${CONTACTS}.map((r) => r.dataset.add).join()`)) === "dov"), "and a box to find one in, by name");
    await t.js(type("@hana"));
    check(await until(async () => (await t.js(`${CONTACTS}.map((r) => r.dataset.add).join()`)) === "hana"), "or by @username");
  }

  console.log("\n-- with no contacts");
  const lone = await signIn("zed", "Zed Roy");
  const doc = (await req("POST", "/api/notes", { cookie: lone, body: { title: "Alone" } })).id;
  const own = (await req("POST", "/api/talks", { cookie: lone, body: { text: "Where do I start?" } })).id;
  const t = await browser.openTab(lone, 1280, 900);
  const addContact = async () => {
    if (!(await t.js(`!!${MENU}`))) await t.js(`${ADD}?.click()`);
    await sleep(60);
    return t.js(`[...(${MENU}?.querySelectorAll('a') || [])].find((a) => a.textContent.trim() === 'Add contact')?.getAttribute('href')`);
  };
  await t.go(`#/threads/${own}`);
  await press(`document.querySelector('.post--full [data-share]')`, t);
  check(await until(async () => (await addContact()) === "#/people/zed"), `a thread has the way to add one instead (${await t.js(TEXT)})`);
  await t.shot("sharing-no-contacts-thread");
  await t.go(`#/notes/${doc}`);
  await press(button("document.querySelector('.nh-tools')", "Share"), t);
  check(await until(async () => (await addContact()) === "#/people/zed"), `and so does a doc (${await t.js(TEXT)})`);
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
