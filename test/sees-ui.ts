#!/usr/bin/env node
// What each contact sees of yours (server/api/sees.ts, web/components/people/Sees.tsx): the list on their profile has every
// thread of yours they can open and no other, each under what lets them (a page, a group, a task, a doc, or the
// thread itself), and takes each back there. And a thread that something shows to someone says so: on its Share button,
// and to its agent.
// Run: node test/sees-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sees-")));
const PORT = testPort(7885, 15);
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
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], text, ...data };
}

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_MACHINE: "orchard", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES"]) delete env[k];

const server = spawnAgentbook({ env, stdio: "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sees-chrome-")));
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
  });
  return {
    async openTab(cookie: string, width = 1280, height = 900) {
      const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
      const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
      const cdp = (method: string, params: object = {}) => send(method, params, sid);
      await cdp("Runtime.enable");
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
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
      const dark = (on: boolean) => cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: on ? "dark" : "light" }] });
      return { js, go, shot, dark };
    },
  };
}


const VIEW = "document.querySelector('.sees')";
const CARD = (key: string) => `document.querySelector('[data-sees="${key}"]')`;
const text = (el: string) => `(${el}?.innerText || '').replace(/\\s+/g, ' ').trim()`;
const TOASTS = "[...document.querySelectorAll('[class*=toast]')].map((t) => t.innerText.replace(/\\s+/g, ' ')).join(' | ')";
const button = (scope: string, label: string) => `[...(${scope}?.querySelectorAll('button') || [])].find((b) => b.textContent.trim() === ${JSON.stringify(label)})`;

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const signIn = async (username: string, display_name: string) => (await req("POST", "/api/auth/test-person", { body: { username, display_name } })).cookie as string;
  const cookie = await signIn("oscar", "Oscar");
  const mine = (p: string, body: unknown = {}, method = "POST") => req(method, p, { cookie, body });
  const cookies: Record<string, string> = {};
  for (const [user, name] of [["alice", "Alice Lee"], ["maya", "Maya Cruz"]]) {
    cookies[user] = await signIn(user, name);
    await mine(`/api/people/${user}/contact`, { act: "ask" });
    await req("POST", "/api/people/oscar/contact", { cookie: cookies[user], body: { act: "yes" } });
  }
  const bo = await signIn("bo", "Bo Stranger");
  const sees = async (user: string): Promise<Json> => await req("GET", `/api/people/${user}/sees`, { cookie });
  const on = (s: Json, kind: string, id: string): Json | undefined => s.on.find((x: Json) => x.kind === kind && x.id === id);
  const ids = (list: Json[] | undefined) => (list || []).map((t) => t.id).sort().join();
  // Every thread on the list, under whatever; and every one of oscar's that person's own page has: the same ones.
  const listed = (s: Json) => [...new Set<string>([...s.threads, ...s.on.flatMap((x: Json) => x.threads)].map((t: Json) => t.id))].sort().join();
  const opens = async (user: string) => {
    const out: string[] = [];
    for (const id of THREADS) if ((await req("GET", `/api/q/thread/${id}?n=1`, { cookie: cookies[user] })).status === 200) out.push(id);
    return out.sort().join();
  };

  const cwd = path.join(HOME, "dev", "app");
  fs.mkdirSync(cwd, { recursive: true });
  const TITLES = { s1: "Rank for bookkeeping", s2: "Fix the sitemap", s3: "Salary spreadsheet", s4: "Beta invites", s5: "Only mine", s6: "Open source it" };
  for (const [i, [id, title]] of Object.entries(TITLES).entries()) {
    await req("POST", "/api/hello", { body: { proc: `box-${i}`, label: `wren${i}`, agent: "Claude", session_id: id, cwd } });
    await req("POST", `/api/procs/box-${i}/post`, { body: { title } });
  }
  const page = (await mine("/api/pages", { title: "SEO plan: bookkeeping.example" })).id;
  const group = (await mine("/api/groups", { name: "Beta test", emoji: "🧪", brief: "" })).id;
  const task = (await mine("/api/tasks", { text: "Ship the beta" })).id;
  const note = (await mine("/api/notes", { title: "Plans" })).id;
  await mine("/api/notes", { title: "Pricing", parent: note });
  const talk = (await mine("/api/talks", { text: "Who takes the launch?" })).id;
  const THREADS = [...Object.keys(TITLES), talk];
  for (const id of ["s1", "s2", "s3"]) await mine(`/api/pages/${page}/threads`, { post: id });
  for (const id of ["s3", "s4"]) await mine(`/api/groups/${group}/threads`, { post: id });

  console.log("\n-- what a contact sees");
  let s = await sees("alice");
  check(s.status === 200 && !s.on.length && !s.threads.length && !s.agents.length && !Object.keys(s.counts).length, "a contact on nothing of his sees nothing of his");
  check((await req("GET", "/api/people/alice/sees")).status !== 200 || !(await req("GET", "/api/people/oscar/sees", { cookie: bo })).threads?.length, "and the list is each person's own");
  await mine(`/api/pages/${page}/contributors`, { user: "alice" });
  await mine(`/api/groups/${group}/members`, { user: "alice" });
  s = await sees("alice");
  check(ids(on(s, "page", page)?.threads) === "s1,s2,s3" && on(s, "page", page)?.role === "edit", `put on a page to edit it, she sees the three threads on it (${ids(on(s, "page", page)?.threads)})`);
  check(ids(on(s, "group", group)?.threads) === "s3,s4", `in a group, the two in it, one of them the page's too (${ids(on(s, "group", group)?.threads)})`);
  check(s.counts.threads === 4 && s.counts.artifacts === 1 && s.counts.groups === 1, `a thread she sees two ways is counted once (${JSON.stringify(s.counts)})`);
  await mine("/api/threads/s5/people", { user: "alice" });
  await mine(`/api/threads/${talk}/people`, { user: "alice" });
  await mine("/api/threads/s6/people", { user: "alice" });
  await mine("/api/threads/s6/people", { user: "maya" });
  const agent = (await stateOf((p) => req("GET", p, { cookie }))).agents[0].id as string;
  await mine(`/api/agents/${agent}/people`, { user: "alice" });
  await mine(`/api/tasks/${task}/people`, { user: "alice" });
  await mine(`/api/tasks/${task}/link`, { post: "s2" });
  await mine(`/api/notes/${note}/people`, { user: "alice", role: "view" });
  s = await sees("alice");
  check(ids(s.threads) === ["s5", "s6", talk].sort().join(), `put on three threads, those are under Threads (${ids(s.threads)})`);
  check(s.agents.length === 1 && s.agents[0].id === agent && s.agents[0].role === "comment", `and the agent shared with her is under Agents (${ids(s.agents)})`);
  check(ids(on(s, "task", task)?.threads) === "s2" && on(s, "note", note)?.role === "view" && on(s, "note", note)?.inside?.[0]?.title === "Pricing", "and a task with its thread, and a doc with the doc inside it");
  check(listed(s) === (await opens("alice")) && s.counts.threads === 7, `the list is every thread of his she can open, and no other (${listed(s)} | ${await opens("alice")})`);
  const m = await sees("maya");
  check(listed(m) === "s6" && (await opens("maya")) === "s6", `maya, on one thread, sees that one (${listed(m)})`);
  const counts = (await req("GET", "/api/contacts/sees", { cookie })).people;
  check(JSON.stringify(counts.alice) === JSON.stringify(s.counts) && counts.maya.threads === 1 && counts.alice.agents === 1 && !counts.bo, `and every contact's counts come at once (${JSON.stringify(counts)})`);

  console.log("\n-- taken back");
  await mine(`/api/pages/${page}/contributors`, { user: "alice", role: "view" });
  s = await sees("alice");
  check(on(s, "page", page)?.role === "view" && !on(s, "page", page)?.threads.length && listed(s) === (await opens("alice")) && !listed(s).includes("s1"), `let only view the page, she loses its threads, but for those she sees by something else (${listed(s)})`);
  await mine(`/api/pages/${page}/contributors`, { user: "alice", role: "edit" });
  // A group put away still shows its threads: it's on the list while it does.
  await mine(`/api/groups/${group}/archive`, { archived: true });
  s = await sees("alice");
  check(on(s, "group", group)?.archived === true && on(s, "group", group)?.on === true, "and she can still be taken out of it");
  check(listed(s) === (await opens("alice")), `archiving the group changes nothing unsaid (${listed(s)} | ${await opens("alice")})`);
  await mine(`/api/groups/${group}/archive`, { archived: false });

  console.log("\n-- in the browser");
  const browser = await connectChrome();
  const tab = await browser.openTab(cookie, 1280, 1000);
  await tab.go("#/people/oscar/contacts");
  const ROW = "[...document.querySelectorAll('.fl-sees')].map((a) => a.textContent.trim()).join(' | ')";
  check(await until(async () => /Sees 7 threads, 3 artifacts, 1 group, 1 task and 1 agent/.test(String(await tab.js(ROW)))), `each contact's row says what they see (${await tab.js(ROW)})`);
  await tab.shot("contacts");
  await tab.js(`[...document.querySelectorAll('.fl-sees')].find((a) => a.href.includes('alice')).click()`);
  check(await until(async () => await tab.js(`!!${CARD(`page:${page}`)} && !!${CARD(`group:${group}`)} && !!${CARD("threads")} && !!${CARD("agents")}`)), "and opens the list, on their profile");
  check(/SEO plan: bookkeeping.example 3 threads Editor/.test(String(await tab.js(text(CARD(`page:${page}`))))), `a page: how many threads, and her role (${await tab.js(text(CARD(`page:${page}`)))})`);
  check(/Shared by you ?13$/.test(String(await tab.js(text("document.querySelector('.tabs[aria-label=Profile]')")))), `its tab says how many things (${await tab.js(text("document.querySelector('.tabs[aria-label=Profile]')"))})`);
  await tab.shot("sees");
  await tab.dark(true);
  await sleep(200);
  await tab.shot("sees-dark");
  await tab.dark(false);

  // Less to do on the page: its threads leave the list.
  await tab.js(`${CARD(`page:${page}`)}.querySelector('.role-pick').click()`);
  const MENU = "document.querySelector('.vis-pop[role=menu]')";
  await until(async () => await tab.js(`!!${MENU}`));
  await sleep(150);
  await tab.shot("sees-role");
  await tab.js(`[...${MENU}.querySelectorAll('[role=menuitemradio]')].find((b) => b.textContent.trim().startsWith('Viewer')).click()`);
  check(await until(async () => !/Rank for bookkeeping/.test(String(await tab.js(text(VIEW)))) && /SEO plan: bookkeeping.example Viewer/.test(String(await tab.js(text(CARD(`page:${page}`)))))), `Viewer takes the page's threads away (${await tab.js(text(CARD(`page:${page}`)))})`);
  check(/@alice is now a Viewer\./.test(String(await tab.js(TOASTS))), `and says so (${await tab.js(TOASTS)})`);
  await tab.js(`${button("document", "Undo")}.click()`);
  check(await until(async () => /SEO plan: bookkeeping.example 3 threads/.test(String(await tab.js(text(CARD(`page:${page}`)))))), "Undo brings them back");
  // Off the group.
  await tab.js(`${CARD(`group:${group}`)}.querySelector('.role-pick').click()`);
  await until(async () => await tab.js(`!!${MENU}`));
  await tab.js(`${MENU}.querySelector('[data-role=off]').click()`);
  check(await until(async () => await tab.js(`!${CARD(`group:${group}`)}`)), "Remove takes her out of the group, and the group off the list");
  // Off a thread.
  await tab.js(`[...${CARD("threads")}.querySelectorAll('.sees-row')].find((r) => r.textContent.includes('Only mine')).querySelector('.role-pick').click()`);
  await until(async () => await tab.js(`!!${MENU}`));
  await tab.js(`${MENU}.querySelector('[data-role=off]').click()`);
  check(await until(async () => !/Only mine/.test(String(await tab.js(text(VIEW))))), "and Remove there takes her off a thread");
  // Off the agent: its new threads don't start with her any more.
  await tab.js(`${CARD("agents")}.querySelector('.role-pick').click()`);
  await until(async () => await tab.js(`!!${MENU}`));
  await sleep(150);
  await tab.shot("sees-agent");
  await tab.js(`${MENU}.querySelector('[data-role=off]').click()`);
  check(await until(async () => await tab.js(`!${CARD("agents")}`)), "and off the agent, which leaves the list");
  s = await sees("alice");
  check(listed(s) === (await opens("alice")) && listed(s) === ["s1", "s2", "s3", "s6", talk].sort().join(), `and that's what she can open now (${listed(s)} | ${await opens("alice")})`);

  console.log("\n-- on the thread itself");
  await tab.go("#/threads/s1");
  const SHARE = "document.querySelector('[data-share]')";
  check(await until(async () => await tab.js(`!!${SHARE}`)), "its Share button is there");
  const said = `[${SHARE}.title, ${SHARE}.getAttribute('aria-label')].join(' ')`;
  check(/you, @alice/.test(String(await tab.js(said))) && !/only you/.test(String(await tab.js(said))), `a thread a page shows to alice says so, not "only you" (${await tab.js(said)})`);
  await tab.shot("thread");
  await tab.go("#/threads/s4");
  await until(async () => await tab.js(`!!${SHARE}`));
  check(/only you/.test(String(await tab.js(said))), `one nobody else sees says only you (${await tab.js(said)})`);
  const told = String((await req("GET", "/api/procs/box-0/context")).text || "");
  check(told.includes('Who sees this thread: only Oscar; and @alice, through the dashboard "SEO plan: bookkeeping.example", sees it too'), `its agent is told who, and through what (${told.match(/Who sees this thread:[^\n]*/)?.[0]})`);

  console.log("\n-- what's new to a contact, on Needs you");
  // How these rows come to be, as things go to someone's agentbook, is people.ts's.
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path.join(HOME, "storage.db"));
  db.exec("pragma busy_timeout = 5000");
  const uid = (user: string) => (db.prepare("select id from users where username = ?").get(user) as Json).id as string;
  const isNew = (user: string, kind: string, id: string, way: Json) => db.prepare("insert into contact_sees (user_id, kind, id, at, way, done) values (?, ?, ?, ?, ?, 0)").run(uid(user), kind, id, new Date().toISOString(), JSON.stringify(way));
  const pageWay = { kind: "page", id: page, name: "SEO plan" };
  for (const id of ["s1", "s2"]) isNew("alice", "thread", id, pageWay);
  for (const user of ["alice", "maya"]) isNew(user, "thread", "s4", { kind: "group", id: group, name: "Beta test" });
  await mine("/api/tasks", { text: "Something else" });
  await tab.go("#/");
  const CARD_NEEDS = "document.querySelector('.rail-card[aria-label=\"Needs you\"]')";
  const ROWS = `[...(${CARD_NEEDS}?.querySelectorAll('[data-invite=sees]') || [])].map((r) => ({ text: r.innerText.replace(/\\s+/g, ' ').trim(), href: r.getAttribute('href') }))`;
  const rows = (await until(async () => {
    const x = (await tab.js(ROWS)) as Json[];
    return x?.length === 2 ? x : null;
  })) as Json[] | null;
  const hers = rows?.find((x) => x.href === "#/people/alice/sees");
  const theirs = rows?.find((x) => x.href === `#/groups/${group}/members`);
  check(/^(A )?2 threads Now visible to @alice through SEO plan: bookkeeping.example/.test(hers?.text || ""), `two threads on a page alice is on: one line, to her list (${JSON.stringify(rows)})`);
  check(/^Beta invites Now visible to your contacts through Beta test/.test(theirs?.text || ""), "one in a group two contacts see: one line, to the group's members");
  await tab.shot("needs");
  await tab.js(`[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Open Inbox').click()`);
  const DECK = "document.querySelector('.inbox-card--top:has([data-invite=sees])')";
  check(await until(async () => await tab.js(`!!${DECK}`)), "each is a card in the Inbox");
  await sleep(300);
  await tab.shot("inbox");
  const deck = String(await tab.js(text(DECK)));
  check(/Now visible to/.test(deck) && /Open/.test(deck) && /Dismiss/.test(deck), `with what's new, Open and Dismiss (${deck.slice(0, 300)})`);
  // Opened: off Needs you, and marked where they are.
  await tab.js("localStorage.setItem('agentbook.feedView', 'cards')");
  await tab.go("#/");
  await until(async () => ((await tab.js(ROWS)) as Json[])?.length === 2);
  await tab.js(`[...${CARD_NEEDS}.querySelectorAll('[data-invite=sees]')].find((r) => r.getAttribute('href') === '#/people/alice/sees').click()`);
  const NEW = `[...${CARD(`page:${page}`)}.querySelectorAll('.sees-row')].filter((r) => [...r.querySelectorAll('.chip')].some((c) => c.textContent === 'New')).map((r) => r.querySelector('b').textContent).sort().join()`;
  check((await until(async () => (await tab.js(NEW)) === "Fix the sitemap,Rank for bookkeeping")) === true, `opened, the list marks which are new (${await tab.js(NEW)})`);
  await tab.shot("sees-new");
  const left = async () => ((await req("GET", "/api/q/side", { cookie })).data?.added || []).filter((x: Json) => x.kind === "sees").map((x: Json) => x.title).join();
  check(await until(async () => (await left()) === "Beta invites"), `and the line is off Needs you, the other still there (${await left()})`);
  check((db.prepare("select count(*) n from contact_sees where done = 1").get() as Json).n === 2, "for good: kept as dealt with");
  db.close();

  console.log("\n-- on a phone");
  const phone = await browser.openTab(cookie, 390, 844);
  await phone.go("#/people/alice/sees");
  await until(async () => await phone.js(`!!${CARD(`page:${page}`)}`));
  await sleep(250);
  check(await phone.js("document.documentElement.scrollWidth <= 390"), "the list fits");
  check(await phone.js("(() => { const r = document.querySelector('.tabs[aria-label=Profile] a.is-on').getBoundingClientRect(); return r.left >= 0 && r.right <= 390; })()"), "and its tab is in view");
  await phone.shot("sees-phone");
  await phone.js("localStorage.setItem('agentbook.feedView', 'cards')");
  await phone.go("#/");
  await until(async () => await phone.js("!!document.querySelector('.needs-pill')"));
  await phone.js("document.querySelector('.needs-pill').click()");
  const SHEET = "document.querySelector('.sheet [data-invite=sees]')";
  check(await until(async () => await phone.js(`!!${SHEET}`)), "what's new to a contact is among what needs you");
  const inSheet = String(await phone.js(text(SHEET)));
  check(/^Beta invites Now visible to your contacts through Beta test/.test(inSheet) && (await phone.js(`(() => { const r = ${SHEET}.getBoundingClientRect(); return r.left >= 0 && r.right <= 390; })()`)), `and fits (${inSheet})`);
  await sleep(300);
  await phone.shot("needs-phone");
  await phone.js("localStorage.setItem('agentbook.feedView', 'inbox')");
  await phone.go("#/");
  check(await until(async () => await phone.js(`!!${DECK}`)), "and a card in the Inbox");
  await sleep(300);
  const line = `${DECK}.querySelector('.inbox-who-l2')`;
  check(await phone.js(`document.documentElement.scrollWidth <= 390 && ${line}.scrollWidth <= ${line}.clientWidth && /just now$|ago$/.test(${line}.innerText.trim())`), "which fits too, with none of its line cut off");
  await phone.shot("inbox-phone");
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
