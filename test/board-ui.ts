#!/usr/bin/env node
// The Feed's board in a real browser (web/views/feed/Board.tsx, BoardThread.tsx): its columns in order, and a card that
// opens its thread over the board, to read and write to, with the board still there when it shuts.
// Run: node test/board-ui.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { THEMES } from "../plugin/shared/themes.ts";
import { issue, startLinear } from "./fake-linear.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-board-ui-")));
const PORT = testPort(7200, 30);
const URL = `http://127.0.0.1:${PORT}`;
const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(f: () => Promise<T>, ms = 15e3): Promise<T | null> => {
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
  const data: Json = await r.json().catch(() => ({}));
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}

const linear = await startLinear({ key: "lin_api_test" });
linear.issues.push(issue("ENG", 7, "Versioned, shareable files"), issue("ENG", 8, "Read-only apps in the chat"));

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_LINEAR_URL: linear.url, AGENTBOOK_LINEAR_WEB_URL: linear.web };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_LINEAR_CLIENT_ID", "LINEAR_API_KEY"]) delete env[k];

const server = spawnAgentbook({ env, stdio: "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-board-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;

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
  ws.addEventListener("message", (e) => {
    const m: Json = JSON.parse(String(e.data));
    if (!m.id || !waiting.has(m.id)) return;
    waiting.get(m.id)!(m);
    waiting.delete(m.id);
  });
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, resolve);
      ws!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  return async (url: string, cookie: string, width: number, height: number, mobile = false) => {
    const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
    const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
    const cdp = (method: string, params: object = {}) => send(method, params, sid);
    await cdp("Runtime.enable");
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
    const eq = cookie.indexOf("=");
    await cdp("Network.setCookie", { url: URL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
    await cdp("Page.navigate", { url });
    const js = async (expression: string) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
    // A real click, where the pointer would be: what's on top there gets it.
    const clickAt = async (x: number, y: number) => {
      for (const type of ["mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    };
    const click = async (el: string) => {
      const at = await js(`(() => { const r = (${el})?.getBoundingClientRect(); return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`);
      if (at) await clickAt(at.x, at.y);
      return !!at;
    };
    const key = async (k: string) => {
      for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: k, code: k, windowsVirtualKeyCode: k === "Escape" ? 27 : 0 });
    };
    const type = (text: string) => cdp("Input.insertText", { text });
    const shot = async (name: string) => {
      if (!SHOT_DIR) return;
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      const { result } = await cdp("Page.captureScreenshot", { format: "png" });
      if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${name}.png`), Buffer.from(result.data, "base64"));
    };
    return { cdp, js, clickAt, click, key, type, shot };
  };
}

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const cookie = (await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } })).cookie as string;

  const thread = async (name: string, title: string, says: string, status: object, label = name) => {
    await req("POST", "/api/hello", { body: { proc: `p-${name}`, label, agent: "Claude", session_id: `${name}-0001`, cwd: HOME } });
    await req("POST", `/api/procs/p-${name}/post`, { body: { title } });
    await req("POST", `/api/procs/p-${name}/messages`, { body: { from: "agent", text: says } });
    await req("POST", `/api/procs/p-${name}/status`, { body: status });
  };
  await thread("lark", "Dinner on Friday", "Tasca do Chico has a table for four at 20:30.", { state: "idle", turn: "end" });
  await thread("robin", "Speed up the importer", "Reading the importer's slow query.", { state: "working", turn: "start" });
  await thread("swift", "Update the release notes", "Drafting the changes.", { state: "working", turn: "start" });
  await req("POST", "/api/procs/p-swift/shape", { body: { verdict: "done", stage: "done", line: "Release notes published." } });
  await req("POST", "/api/procs/p-swift/messages", { body: { from: "agent", text: "Release notes published." } });
  await req("POST", "/api/procs/p-swift/status", { body: { state: "idle", turn: "end" } });
  await thread("heron", "Ship the queue", "The queue change is ready: tests pass.", { state: "working", turn: "start" });
  await req("POST", "/api/procs/p-heron/questions", { body: { title: "Merge the queue change now?", options: ["Merge now", "Merge after the next release, on Tuesday", "Not yet"] } });

  // What it asked a while ago: it has gone on talking since, past the window's height.
  for (let i = 1; i <= 25; i++) await req("POST", "/api/procs/p-heron/messages", { body: { from: "agent", text: `Checked part ${i} of the queue while you decide.\n\nNothing to change there.` } });

  // More pull requests than the thread over the board has room for at once.
  for (let n = 1; n <= 9; n++) await req("POST", "/api/sessions/robin-0001/prs", { cookie, body: { url: `https://github.com/acme/importer/pull/${n}` } });

  // The queue's thread is on a group, a page and a task; the dinner's on nothing.
  const billing = await req("POST", "/api/groups", { cookie, body: { name: "Billing", brief: "Invoices and the queue behind them." } });
  const queuePage = await req("POST", "/api/pages", { cookie, body: { title: "A page about the queue and everything that waits in line behind it until Tuesday" } });
  const queueTask = await req("POST", "/api/tasks", { cookie, body: { text: "Empty the queue" } });
  const idOf = (r: Json) => r.id || r.group?.id || r.page?.id || r.task?.id;
  await req("POST", `/api/groups/${idOf(billing)}/threads`, { cookie, body: { post: "heron-0001" } });
  await req("POST", `/api/pages/${idOf(queuePage)}/threads`, { cookie, body: { post: "heron-0001" } });
  await req("POST", `/api/tasks/${idOf(queueTask)}/link`, { cookie, body: { post: "heron-0001" } });
  const releaseTask = await req("POST", "/api/tasks", { cookie, body: { text: "Announce the release" } });
  await req("POST", `/api/tasks/${idOf(releaseTask)}/link`, { cookie, body: { post: "swift-0001" } });

  // To do has the open tasks with no thread still going: not the queue's, whose thread asks, but the release's, whose thread is done.
  for (const text of ["Renew the passport", "Order toner"]) await req("POST", "/api/tasks", { cookie, body: { text } });
  await req("POST", "/api/tasks", { cookie, body: { text: "Send the invoices", group: idOf(billing) } });

  const openTab = await connectChrome();
  const card = (name: string) => `document.querySelector('.fcard[data-thread="${name}-0001"]')`;
  const modal = `document.querySelector(".bmodal")`;
  const board = async (width: number, height: number, mobile = false, hash = "") => {
    const tab = await openTab(`${URL}/`, cookie, width, height, mobile);
    await until(() => tab.js("!!document.querySelector('.feed-shell')"));
    await tab.js(`localStorage.setItem('agentbook.feedView', 'board'); location.hash = ${JSON.stringify(hash)}`);
    await tab.cdp("Page.reload");
    await until(() => tab.js("document.querySelectorAll('.fcard[data-thread]').length === 4"));
    return tab;
  };
  await req("POST", "/api/me/prefs", { cookie, body: { theme: "cutout" } });
  const tab = await board(1720, 900);
  const opened = (name: string) => until(() => tab.js(`${modal}?.dataset.boardOpen === "${name}-0001" && !!${modal}.querySelector(".wb-reply")`));
  const shut = () => until(() => tab.js(`!${modal}`));

  const lanes = await tab.js("[...document.querySelectorAll('.fboard .board-h span:nth-child(2)')].map((h) => h.textContent).join()");
  check(lanes === "To do,Idle,Running,Needs you,Done", `the columns, in order (${lanes})`);
  const homes = await tab.js(`["lark", "robin", "heron", "swift"].map((n) => document.querySelector('.fcard[data-thread="' + n + '-0001"]').closest(".board-col").dataset.boardLane).join()`);
  check(homes === "idle,running,needs,done", `each thread in its column (${homes})`);
  // On white, a translucent white column and a finished card without an outline both disappear.
  const edges = await tab.js(`(() => {
    const lanes = [...document.querySelectorAll(".fboard .board-col:not([data-board-lane=todo])")];
    const shadow = el => getComputedStyle(el).boxShadow;
    const [idle, running, needs, done] = lanes.map(lane => shadow(lane.querySelector(".fcard")));
    return { columns: lanes.every(lane => shadow(lane) !== "none"), idle, running, needs, done };
  })()`);
  check(edges?.columns && edges.idle !== "none" && edges.running === edges.idle && edges.done === edges.idle, "Cutout outlines every board column and keeps the same edge on Idle, Running and Done cards");
  check(edges?.needs && edges.needs !== "none" && edges.needs !== edges.idle, "Needs you keeps a distinct outline");
  const wide = await tab.js(`(() => { const b = document.querySelector(".fboard").getBoundingClientRect(); return { left: b.left, right: innerWidth - b.right, nav: !!document.querySelector(".shell > .col-side:not(.rail)"), menu: getComputedStyle(document.querySelector(".menu-btn")).display }; })()`);
  check(wide.left < 24 && wide.right < 24 && !wide.nav && wide.menu !== "none", `the board is the window's width, the menu behind ☰ (${JSON.stringify(wide)})`);
  await tab.click(`document.querySelector(".menu-btn")`);
  check(await until(() => tab.js(`document.body.classList.contains("drawer-left") && /Artifacts/.test(document.querySelector(".drawer--left").innerText)`)), "☰ opens the menu over the board");
  await tab.key("Escape");
  await until(() => tab.js(`!document.body.classList.contains("drawer-left")`));
  await sleep(400);
  await tab.shot("board");

  const todos = (t = tab) => t.js(`[...document.querySelectorAll('[data-board-lane="todo"] .bcard-t')].map((x) => x.textContent).join("|")`);
  const task = (text: string) => `[...document.querySelectorAll('[data-board-lane="todo"] [data-bcard]')].find((c) => c.innerText.includes(${JSON.stringify(text)}))`;
  const todoN = () => tab.js(`document.querySelector('[data-board-lane="todo"] .board-h .n').textContent`);
  check((await todos()) === "Send the invoices|Order toner|Renew the passport|Announce the release" && (await todoN()) === "4", `To do has the open tasks with no thread still going (${await todos()})`);
  const sent = await tab.js(`(() => { const c = ${task("Announce the release")}; return { says: c.innerText }; })()`);
  check(/done/i.test(sent.says), `one whose thread is done says so (${JSON.stringify(sent)})`);
  await tab.click(`document.querySelector('[data-board-lane="todo"] [data-task-new]')`);
  await until(() => tab.js(`document.activeElement?.matches('[data-board-lane="todo"] .task-add input')`));
  // Who it's for, picked before a word is typed: a click in the list, which is gone by the time the page hears of it, isn't
  // a click away from the empty box.
  const line = (key: string) => `document.querySelector('.run-menu [data-set="${key}"]')`;
  const openLine = async (root: string, key: string) => {
    await tab.click(`${root}?.querySelector('[data-pk$=":agent"] > button')`);
    await until(() => tab.js(`!!${line(key)}`));
    await tab.click(line(key));
    return until(() => tab.js(`!!document.querySelector(".pk-menu:not(.run-menu) [data-pk-value]")`));
  };
  const pickIn = async (root: string, key: string, name: string) => {
    await openLine(root, key);
    await tab.click(`[...document.querySelectorAll(".pk-menu [data-pk-value]")].find((x) => x.querySelector(".fb-nm").textContent === ${JSON.stringify(name)})`);
    await until(() => tab.js(`!!${line(key)}`));
    await tab.key("Escape");
    await sleep(150);
  };
  const pickFor = async (root: string, name: string) => {
    await pickIn(root, "agent", name);
    return tab.js(`${root}?.querySelector('[data-pk$=":agent"] .opt-v')?.textContent || "shut"`);
  };
  const quick = `document.querySelector('[data-board-lane="todo"] .task-add')`;
  const quickFor = [await pickFor(quick, "Claude"), await pickFor(quick, "Any agent")];
  check(quickFor[0].startsWith("Claude") && quickFor[1] === "Any agent", `the empty box stays open while you pick who the task is for (${quickFor.join(", ")})`);
  await tab.js(`${quick}.querySelector("input").focus()`);
  await tab.type("Book the dentist");
  await tab.shot("board-todo-new");
  await tab.js(`document.activeElement.form.requestSubmit()`);
  check(await until(async () => (await todos()).startsWith("Book the dentist|")), "its + adds a task, on top");
  await tab.js(`document.activeElement.blur(); document.body.click()`);
  check(await until(() => tab.js(`!document.querySelector('[data-board-lane="todo"] .task-add')`)), "and a click away shuts the empty box");
  await tab.click(`${task("Order toner")}.querySelector(".tick-box")`);
  check(await until(async () => (await tab.js(`!${task("Order toner")}`)) && (await todoN()) === "4"), "one ticked leaves To do, and isn't counted");
  const undo = `[...document.querySelectorAll(".toast button")].find((b) => b.textContent === "Undo")`;
  await until(() => tab.js(`!!${undo}`));
  await tab.shot("board-todo-ticked");
  await tab.click(undo);
  check(await until(async () => (await todos()) === "Book the dentist|Send the invoices|Order toner|Renew the passport|Announce the release" && (await todoN()) === "5"), `Undo puts the task back where it was (${await todos()})`);
  await tab.click(`${task("Order toner")}.querySelector(".tick-box")`);
  await until(() => tab.js(`!${task("Order toner")}`));
  // Dragged as a mouse would: the events the browser sends for one.
  const drag = (text: string, to: string) => tab.js(`(() => {
    const from = ${task(text)}, over = ${to}, dataTransfer = new DataTransfer(), r = over.getBoundingClientRect();
    const send = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: r.x + 20, clientY: r.y + 2 }));
    send(from, "dragstart"); send(over, "dragover"); send(over, "drop"); send(from, "dragend");
  })()`);
  await drag("Renew the passport", task("Book the dentist"));
  check(await until(async () => (await todos()).startsWith("Renew the passport|Book the dentist")), "one dragged up To do stays there");
  await drag("Announce the release", task("Renew the passport"));
  check(await until(async () => (await todos()).startsWith("Announce the release|Renew the passport")), "so does one whose thread is done");
  await drag("Book the dentist", `document.querySelector('[data-board-lane="running"]')`);
  await sleep(300);
  check(await tab.js(`!document.querySelector(".compose").innerText.includes("Book the dentist") && !document.querySelector(".board-col.is-over")`), "and Running takes no task");
  await tab.shot("board-todo");
  // A task opens over the board from anywhere on its card, as a thread does.
  const over = `document.querySelector(".bmodal[data-board-task]")`;
  const overShut = () => until(() => tab.js(`!${over} && !location.hash.includes("open=")`));
  const corner = async (text: string) => {
    const at = await tab.js(`(() => { const r = ${task(text)}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.bottom - 6 }; })()`);
    await tab.clickAt(at.x, at.y);
  };
  await corner("Send the invoices");
  const opensTask = await until(() => tab.js(`(() => { const m = ${over}; return m?.querySelector(".tk-title") && m.querySelector(".compose") && { title: m.querySelector(".tk-title").textContent, hash: decodeURIComponent(location.hash), board: !!document.querySelector(".fboard"), inert: document.querySelector("[data-view]").inert, crumbs: !!m.querySelector(".crumbs"), wide: m.scrollWidth > m.clientWidth }; })()`));
  check(opensTask?.title === "Send the invoices" && opensTask.hash.includes("open=task:") && opensTask.board && opensTask.inert && !opensTask.crumbs && !opensTask.wide, `a click on a task's card opens the task over the board (${JSON.stringify(opensTask)})`);
  await sleep(300);
  await tab.shot("board-task");
  // Share, the agent's menu and the links' Add: drawn whole over the task, and Esc shuts them first.
  for (const [name, button] of [["Share", ".wip-ref button"], ["the agent's menu", ".compose .opt, .compose .run-btn, .compose .menu-btn-x"], ["Add", ".tk-links-h button, .tk-h-end button, .tk-h button"]]) {
    const had = await tab.js(`document.querySelectorAll(".share-pop, .fb-menu, .put-menu, [role=menu], [role=listbox]").length`);
    await tab.click(`${over}.querySelector(${JSON.stringify(button)})`);
    const pop = await until(() => tab.js(`(() => { const all = [...document.querySelectorAll(".share-pop, .fb-menu, .put-menu, [role=menu], [role=listbox]")].filter((x) => x.offsetWidth); if (!all.length || all.length <= ${had} - 1) return null; const r = all[0].getBoundingClientRect(); return { cls: all[0].className, seen: all[0].contains(document.elementFromPoint(r.x + r.width / 2, r.y + 12)), fits: r.bottom <= innerHeight }; })()`), 4e3);
    await tab.shot(`board-task-${name.replace(/\W/g, "")}`);
    await tab.key("Escape");
    await sleep(250);
    const after = await tab.js(`({ task: !!${over}, menus: [...document.querySelectorAll(".share-pop, .fb-menu, .put-menu, [role=menu], [role=listbox]")].filter((x) => x.offsetWidth).length })`);
    check(pop?.seen && pop.fits && after.task && !after.menus, `${name} opens over the task, and Esc shuts only that (${JSON.stringify({ pop, after })})`);
    if (!after.task) await corner("Send the invoices"), await until(() => tab.js(`!!${over}?.querySelector(".tk-title")`));
  }
  await tab.click(`${over}.querySelector(".tk-title")`);
  const edits = await until(() => tab.js(`(() => { const n = [...document.querySelectorAll(".task-edit")].filter((f) => f.offsetWidth).length; return n && { n, on: ${over}.contains(document.activeElement) }; })()`));
  check(edits?.n === 1 && edits.on, `the title is edited there, and only there (${JSON.stringify(edits)})`);
  // Who it's for, in the same edit. A press alone moves no focus: in Safari a button you press takes none, so the box
  // would lose it to nothing, and leaving the edit is what saves it.
  // The Tasks card behind the board, out of sight, has the edit too.
  const edit = `${over}?.querySelector(".task-edit")`;
  const invoices = await tab.js(`${edit}.querySelector('[data-pk$=":agent"]').dataset.pk.replace(/^task-|:agent$/g, "")`);
  const billingId = idOf(billing);
  const savedTask = async () => ((await req("GET", `/api/tasks/${invoices}`, { cookie })) as Json).task;
  const savedFor = async () => (await savedTask())?.agent ?? null;
  const savedIn = async () => (await savedTask())?.group ?? null;
  const focusOn = () => tab.js(`(() => { const a = document.activeElement; return a.matches(".task-edit > input") ? "title" : a.closest(".pk-menu") ? "list" : a.matches(".opt") ? "chip" : a.tagName; })()`);
  const press = async (type: string) => {
    const at = await tab.js(`(() => { const r = ${edit}.querySelector('[data-pk$=":agent"] > button').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await tab.cdp("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
    await sleep(150);
    return focusOn();
  };
  const pressed = [await press("mousePressed"), await press("mouseReleased")];
  check(pressed.join() === "title,list", `pressing its agent leaves the focus in the title until the panel opens (${pressed.join(", ")})`);
  await tab.key("Escape");
  await sleep(150);
  check((await tab.js(`!!${edit} && !document.querySelector(".pk-menu")`)) && (await focusOn()) === "chip", "Esc there shuts the panel, and not the edit");
  await openLine(edit, "agent");
  await tab.key("Escape");
  await sleep(150);
  const back = await tab.js(`!!${edit} && !!${line("agent")}`);
  await tab.key("Escape");
  await sleep(150);
  check(back && (await tab.js(`!!${edit} && !document.querySelector(".pk-menu")`)), "Esc in its Agent list goes back to the panel, then shuts that");
  const editFor = await pickFor(edit, "Claude");
  check(editFor.startsWith("Claude") && (await focusOn()) === "chip" && (await savedFor()) === null, `an agent picked is in the edit, which goes on (${editFor}, ${await focusOn()}, ${await savedFor()})`);
  // A chip that changes, or goes, with what's picked in it leaves the focus in the edit: a repo's, which its branch comes
  // beside, and the group's.
  const repo = path.join(HOME, "ledger");
  for (const args of [["init", "-q", "-b", "main", repo], ["-C", repo, "-c", "user.email=oscar@example.com", "-c", "user.name=Oscar", "commit", "-q", "--allow-empty", "-m", "First"]]) spawnSync("git", args);
  await req("POST", "/api/workspaces", { cookie, body: { folder: { path: repo } } });
  const pickOn = async (chip: string, name: string) => {
    await tab.click(`${edit}.querySelector('[data-pk$=":${chip}"] > button')`);
    const row = `[...document.querySelectorAll(".pk-menu [data-pk-value]")].find((x) => x.querySelector(".fb-nm").textContent.startsWith(${JSON.stringify(name)}))`;
    await until(() => tab.js(`!!${row}`));
    await tab.click(row);
    await sleep(150);
    return `${await focusOn()} ${await tab.js(`document.activeElement.closest("[data-pk]")?.dataset.pk.split(":").pop()`)}`;
  };
  const ofWs = await pickOn("ws", "ledger");
  await until(() => tab.js(`${edit}.querySelector('[data-pk$=":branch"]')`));
  const ofPage = await pickOn("page", "Your Tasks");
  const chipsNow = await tab.js(`[...${edit}.querySelectorAll(".chips .opt")].map((x) => x.textContent).join("|")`);
  check(ofWs === "chip ws" && ofPage === "chip agent" && chipsNow.includes("ledger|main") && !chipsNow.includes("Billing") && (await savedIn()) === billingId, `and so do a workspace and somewhere else to put the task (${ofWs}, ${ofPage}, ${chipsNow}, ${await savedIn()})`);
  await tab.key("Escape");
  await sleep(200);
  check(await tab.js(`!!${over} && !document.querySelector(".task-edit")`), "Esc leaves the edit, and not the task");
  await tab.click(`${over}.querySelector(".tk-title")`);
  await until(() => tab.js(`!!${edit}`));
  const putBack = await tab.js(`[...${edit}.querySelectorAll(".chips .opt")].map((x) => x.textContent).join("|")`);
  check(/^Any agent\|Date\|No workspace\|\W*Billing$/.test(putBack), `and drops what was picked in there (${putBack})`);
  await pickFor(edit, "Claude");
  await pickIn(edit, "page", "Your Tasks");
  await tab.click(`${over}.querySelector(".tk-links h2")`);
  check(await until(async () => (await tab.js(`!document.querySelector(".task-edit")`)) && (await savedFor()) === "claude" && (await savedIn()) === null), `a click away saves the task with the agent, out of its group (${await savedFor()}, ${await savedIn()})`);
  await req("POST", `/api/tasks/${invoices}`, { cookie, body: { group: billingId } });
  await tab.cdp("Page.reload");
  check(await until(() => tab.js(`${over}?.querySelector(".tk-title")?.textContent === "Send the invoices"`)), "a reload brings the open task back");
  await tab.key("Escape");
  check(await overShut(), "Esc shuts the task");
  await until(() => tab.js(`!!${task("Renew the passport")}`));
  await corner("Renew the passport");
  await until(() => tab.js(`!!${over}?.querySelector(".tk-title")`));
  await tab.js("history.back()");
  check(await overShut(), "Back does too");
  await tab.click(`${task("Renew the passport")}.querySelector(".tick-box")`);
  check((await until(() => tab.js(`!${task("Renew the passport")}`))) && (await tab.js(`!${over}`)), "the tick box ticks, and opens nothing");
  await until(() => tab.js(`!!${undo}`));
  await tab.click(undo);
  await until(() => tab.js(`!!${task("Renew the passport")}`));
  // A chip on a thread's card, then that thread from the task.
  await tab.click(`${card("heron")}.querySelector('.put-in a[href^="#/tasks/"], a.put-in[href^="#/tasks/"], .put-in > a')`);
  check(await until(() => tab.js(`${over}?.querySelector(".tk-title")?.textContent === "Empty the queue"`)), "a task's chip on a thread's card opens the task there too");
  await tab.js(`${over}.querySelector('.tk-links a[href*="heron-0001"], a[href*="heron-0001"]').click()`);
  check((await opened("heron")) && (await tab.js(`!${over}`)), "a thread on the task opens in its place");
  await tab.js("history.back()");
  check(await until(() => tab.js(`!!${over} && !document.querySelector("[data-board-open]")`)), "and Back is the task again");
  await tab.click(`${over}.querySelector('[aria-label="Open page"]')`);
  check(await until(() => tab.js(`!${over} && !!document.querySelector(".shell .tk-page") && location.hash.startsWith("#/tasks/") && !document.querySelector("[data-view]").inert`)), "Open page leaves for the task's page");
  await tab.js(`location.hash = "#/"`);
  await until(() => tab.js(`!!${task("Book the dentist")}`));
  await corner("Book the dentist");
  await until(() => tab.js(`!!${over}?.querySelector(".tk-acts")`));
  await tab.click(`[...${over}.querySelectorAll(".tk-acts button")].find((b) => /Delete/.test(b.textContent))`);
  check((await overShut()) && !(await todos()).includes("Book the dentist"), "deleted there, the task shuts and leaves To do");
  // Its thread at work again, then done again.
  await req("POST", "/api/procs/p-swift/status", { body: { state: "working", turn: "start" } });
  check(await until(async () => !(await todos()).includes("Announce the release")), "a task leaves To do as its thread goes on");
  await req("POST", "/api/procs/p-swift/shape", { body: { verdict: "done", stage: "done", line: "Release notes published." } });
  await req("POST", "/api/procs/p-swift/messages", { body: { from: "agent", text: "Release notes published." } });
  await req("POST", "/api/procs/p-swift/status", { body: { state: "idle", turn: "end" } });
  check(await until(async () => (await todos()).includes("Announce the release")), "and is back once the thread is done");
  const five = `(() => { const b = document.querySelector(".fboard"); return { cols: b.children.length, narrow: Math.min(...[...b.children].map((c) => c.offsetWidth)), page: document.documentElement.scrollWidth <= innerWidth }; })()`;
  const mid = await board(1000, 800);
  await sleep(400);
  const midFit = await mid.js(five);
  check(midFit.cols === 5 && midFit.narrow >= 220 && midFit.page, `a narrow window scrolls the five sideways (${JSON.stringify(midFit)})`);
  await mid.shot("board-mid");
  const mobile = await board(390, 844, true);
  await sleep(400);
  const phoneFit = await mobile.js(five);
  check(phoneFit.cols === 5 && phoneFit.narrow >= 260 && phoneFit.page, `so does a phone (${JSON.stringify(phoneFit)})`);
  await mobile.shot("board-todo-phone");
  await mobile.js(`document.querySelector('[data-board-lane="todo"] a.bcard-t').click()`);
  const whole = await until(() => mobile.js(`(() => { const m = ${over}; if (!m?.querySelector(".tk-title")) return null; const r = m.getBoundingClientRect(), b = m.querySelector(".bmodal-in"); return { w: r.width, h: r.height, wide: b.scrollWidth > b.clientWidth }; })()`));
  check(whole?.w === 390 && whole.h === 844 && !whole.wide, `on a phone a task is the whole window (${JSON.stringify(whole)})`);
  await sleep(300);
  await mobile.shot("board-task-phone");
  // A group's page has the group's tasks, with or without threads.
  const inGroup = await openTab(`${URL}/#/groups/${idOf(billing)}`, cookie, 1500, 900);
  await inGroup.js(`localStorage.setItem('agentbook.feedView', 'board')`);
  await inGroup.cdp("Page.reload");
  check(await until(async () => (await todos(inGroup)) === "Send the invoices"), `a group's board has the group's tasks (${await todos(inGroup)})`);
  await inGroup.shot("board-group");

  // What a thread is on, in its card's head and in the head of the thread it opens; only the open one has its page's + and ×.
  const on = (box: string, t = tab) => t.js(`(() => { const b = ${box}; return b && { chips: [...b.querySelectorAll(".put-in > .chip")].map((c) => c.lastElementChild.textContent.trim()).join("|"), add: b.querySelectorAll(".put-add").length, off: b.querySelectorAll(".put-x").length, wide: b.scrollWidth > b.clientWidth, tall: Math.max(0, ...[...b.querySelectorAll(".put-in")].map((c) => c.offsetHeight)) }; })()`);
  const all = "Empty the queue|A page about the queue and everything that waits in line behind it until Tuesday|Billing";
  const heronOn = await until(async () => { const o = await on(card("heron")); return o?.chips ? o : null; });
  check(heronOn?.chips === all && !heronOn.add && !heronOn.off && !heronOn.wide && heronOn.tall < 24, `a card says the task, page and group its thread is on, a line each at most, with no + or × (${JSON.stringify(heronOn)})`);
  // On a phone, the thread it opens has them on one line under its title, with its state before them and the + after, and
  // the title beside the buttons.
  for (const width of [440, 390, 320]) {
    const small = await openTab(`${URL}/#/?open=heron-0001`, cookie, width, 844, true);
    await until(() => small.js(`${modal}?.querySelectorAll(".put-in").length === 3 && !!${modal}.querySelector(".wb-reply")`));
    await sleep(300);
    const line = await small.js(`(() => {
      const h = ${modal}.querySelector(".bmodal-h"), r = (e) => e.getBoundingClientRect(), mid = (e) => Math.round(r(e).y + r(e).height / 2);
      const labels = [...h.querySelectorAll(".bmodal-on > *")], t = h.querySelector("h2"), x = h.querySelector('[aria-label="Close"]'), who = h.querySelector(".bmodal-who");
      return { state: labels[0].textContent.trim(), n: labels.length, lines: new Set(labels.map(mid)).size, least: Math.round(Math.min(...labels.slice(1, -1).map((e) => r(e).width))), right: Math.round(Math.max(...labels.map((e) => r(e).right))), title: Math.abs(mid(t) - mid(x)) < 3, under: r(who).top >= r(t).bottom, tall: Math.round(r(h).height), wide: h.scrollWidth > h.clientWidth };
    })()`);
    check(line?.state === "Needs you" && line.n === 5 && line.lines === (width === 320 ? 2 : 1) && line.least >= 45 && line.right <= width && line.title && line.under && !line.wide, `at ${width} px the open thread's state, task, page, group and + share ${width === 320 ? "two lines" : "a line"} (${JSON.stringify(line)})`);
    await small.shot(`board-open-phone-${width}`);
    await small.click(`${modal}.querySelector(".put-add")`);
    await until(() => small.js(`!!${modal}.querySelector(".put-menu")`));
    await sleep(300);
    const menuAt = await small.js(`(() => { const r = ${modal}.querySelector(".put-menu").getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right) }; })()`);
    check(menuAt && menuAt.left >= 0 && menuAt.right <= width, `and the + menu stays on the screen (${JSON.stringify(menuAt)})`);
    await small.shot(`board-open-phone-${width}-menu`);
    await small.cdp("Page.close");
  }
  const larkOn = await on(card("lark"));
  check(larkOn && !larkOn.chips && !larkOn.add && (await tab.js(`!${card("lark")}.querySelector(".fcard-on").offsetHeight`)), `one on nothing has no + and no empty line (${JSON.stringify(larkOn)})`);
  await tab.click(card("lark"));
  await opened("lark");
  const head = `${modal}?.querySelector(".bmodal-sub")`;
  const plus = `${modal}.querySelector(".put-add")`;
  const row = `${modal}.querySelector('.put-menu [data-pk-value="group|${idOf(billing)}"]')`;
  const bare = await until(() => on(head));
  check(bare && !bare.chips && bare.add === 1, `the thread it opens has the + in its head (${JSON.stringify(bare)})`);
  await tab.click(plus);
  await until(() => tab.js(`!!${row}`));
  await sleep(300);
  const menu = await tab.js(`(() => {
    const m = ${modal}.querySelector(".put-menu"), r = m.getBoundingClientRect(), rows = [...m.querySelectorAll("[data-pk-value]")].filter((x) => !x.hidden);
    return { over: rows.every((x) => { const b = x.getBoundingClientRect(); return b.bottom > r.bottom || m.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)); }) && r.bottom <= innerHeight, rows: rows.map((x) => x.textContent.trim()).join("|") };
  })()`);
  check(menu?.over && /Empty the queue.*Billing.*A page about/.test(menu.rows), `its menu has the tasks, groups and pages, drawn over the conversation (${JSON.stringify(menu)})`);
  await tab.key("Escape");
  await sleep(200);
  check(await tab.js(`!!${modal} && !${modal}.querySelector(".put-menu")`), "Esc shuts the menu, and not the thread");
  await tab.click(plus);
  await until(() => tab.js(`!!${row}`));
  await tab.click(row);
  check(await until(async () => (await on(head))?.chips === "Billing" && (await on(card("lark")))?.chips === "Billing"), "a group picked there is in its head, and on its card");
  await tab.click(plus);
  await until(() => tab.js(`!!${row}`));
  await tab.shot("board-open-put");
  await tab.click(row);
  check(await until(async () => (await on(head))?.chips === "" && (await on(card("lark")))?.chips === ""), "picked again, the group is off both");
  await tab.click(plus);
  await until(() => tab.js(`!!${row}`));
  await tab.click(row);
  await until(async () => (await on(head))?.off === 1);
  // With a mouse, the × over its chip does too. With none (hover: none, as headless Chrome on Linux says it is) there's
  // no × to press, and the + is the way.
  const off = `${modal}.querySelector(".bmodal-sub .put-x")`;
  const mouse = !(await tab.js("matchMedia('(hover: none)').matches"));
  if (mouse) await tab.click(off);
  else {
    check(await tab.js(`!${off}.offsetWidth`), "with no mouse, its chip there has no ×");
    await tab.click(plus);
    await until(() => tab.js(`!!${row}`));
    await tab.click(row);
  }
  check(await until(async () => (await on(head))?.chips === "" && (await on(card("lark")))?.chips === ""), `and ${mouse ? "the × on its chip there" : "the + there"} takes the group off too`);
  await tab.key("Escape");
  await shut();

  // Hold the first thread so even a fast machine shows the loading stroke.
  await tab.js(`(() => {
    const fetch = window.fetch;
    const gate = new Promise(resolve => window.showThread = resolve);
    window.fetch = async (url, ...args) => {
      if (String(url).includes("/api/q/thread/")) {
        window.fetch = fetch;
        await gate;
      }
      return fetch(url, ...args);
    };
  })()`);
  const scene = `${modal}?.querySelector('.loading-scene[role="status"]')`;
  const motion = (value: string) => tab.cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value }] });
  await motion("no-preference");
  // Anywhere on the card, not just its title.
  await tab.click(`${card("lark")}.querySelector(".fcard-say")`);
  check(await until(() => tab.js(`(() => {
    const status = ${scene}, art = status?.querySelector('svg[aria-hidden="true"]');
    if (!art || status.textContent !== "Loading…" || !art.querySelector('path:only-child')?.getAnimations().length) return false;
    const r = art.getBoundingClientRect(), b = ${modal}.getBoundingClientRect();
    return r.width > 0 && Math.abs(r.x + r.width / 2 - (b.x + b.width / 2)) < 1 && Math.abs(r.y + r.height / 2 - (b.y + b.height / 2)) < 1;
  })()`)), "a single animated stroke marks the center of the loading area");
  await motion("reduce");
  check(await until(() => tab.js(`${scene}?.getAnimations({ subtree: true }).length === 0 && getComputedStyle(${scene}.querySelector('span')).clipPath === 'none'`)), "reduced motion shows the still line with a loading label");
  await tab.shot("board-loading");
  const stroke = `getComputedStyle(${scene}.querySelector('path')).stroke`;
  const cutout = await tab.js(stroke);
  await req("POST", "/api/me/prefs", { cookie, body: { theme: "slip" } });
  check(await until(() => tab.js(`${stroke} !== ${JSON.stringify(cutout)}`)), "the stroke follows a theme change while the thread loads");
  await req("POST", "/api/me/prefs", { cookie, body: { theme: "cutout" } });
  await motion("");
  await tab.js("window.showThread()");
  check(await opened("lark"), "a click on a card's text opens its thread over the board");
  check(await tab.js(`!${scene}`), "the conversation replaces the loading scene");
  const at = await tab.js(`({ hash: location.hash, cards: document.querySelectorAll('.fcard[data-thread]').length, page: !!document.querySelector('.sess-shell'), said: ${modal}.innerText.includes("Tasca do Chico has a table"), title: ${modal}.querySelector("h2").textContent })`);
  check(at.hash.includes("open=lark-0001") && at.cards === 4 && !at.page && at.said && at.title === "Dinner on Friday", `with its conversation, the board still under it and the thread in the address (${JSON.stringify(at)})`);
  check(await tab.js(`${modal}.contains(document.activeElement) && document.querySelector("[data-view]").inert`), "the keys are the modal's while it's up");
  check(await tab.js(`!${modal}.querySelector("[data-board-prs]")`), "a thread with no pull request has no section for them");
  await tab.shot("board-open");

  // Written to, and what's half written kept as it shuts.
  await tab.click(`${modal}.querySelector('[data-draft="c:lark-0001"]')`);
  await tab.type("Book it");
  await tab.key("Escape");
  check((await shut()) && !(await tab.js("location.hash")).includes("open="), "Esc shuts it, from its box too");
  check(await tab.js(`!document.querySelector("[data-view]").inert && document.querySelectorAll('.fcard[data-thread]').length === 4`), "and the board is there, as it was");
  await tab.click(card("lark"));
  await opened("lark");
  const draft = await until(() => tab.js(`(() => { const b = ${modal}.querySelector('[data-draft="c:lark-0001"]'); return b.value || b.textContent; })()`));
  check(draft === "Book it", `what was half written is still there (${draft})`);

  // The @ list is over it, and Esc shuts that first.
  await tab.click(`${modal}.querySelector('[data-draft="c:lark-0001"]')`);
  await tab.type(" @");
  const pop = await until(() => tab.js(`(() => { const p = document.querySelector(".mention-pop"); if (!p) return null; const r = p.getBoundingClientRect(); return { on: p.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }; })()`));
  check(pop?.on, "the @ list is drawn over it");
  await tab.key("Escape");
  await sleep(300);
  check(await tab.js(`!!${modal} && !document.querySelector(".mention-pop")`), "Esc shuts the list, and not the thread");

  // Back, the ✕, and beside it.
  await tab.js("history.back()");
  check(await shut(), "Back shuts it");
  await tab.click(card("robin"));
  await opened("robin");
  // Its pull requests, over its conversation: how many, until you open them; then all of them, scrolling, with about half
  // the window still the conversation's.
  const prs = `(() => {
    const m = ${modal}, s = m.querySelector("[data-board-prs]"), l = s?.querySelector("ul") || s;
    if (!s) return null;
    const r = s.getBoundingClientRect(), w = m.getBoundingClientRect(), c = m.querySelector(".wb-chat").getBoundingClientRect(), b = m.querySelector(".wb-replycard").getBoundingClientRect();
    return { head: s.querySelector(".sec-h").textContent.trim(), rows: s.querySelectorAll("[data-pr-row]").length, again: m.querySelectorAll(".bmodal-h .fcard-pr").length, over: r.bottom <= c.top + 1, scrolls: l !== s && l.scrollHeight > l.clientHeight, spills: s.scrollHeight > s.clientHeight + 1, wide: l.scrollWidth > l.clientWidth, chat: c.height / w.height, reply: b.bottom <= w.bottom && b.height > 0 };
  })()`;
  const prsFit = (p: Json | null) => p && /^Pull requests\s*9$/.test(p.head) && p.rows === 9 && !p.again && p.over && p.scrolls && !p.spills && !p.wide && p.reply;
  const folded = await until(() => tab.js(prs));
  check(folded && /^Pull requests\s*9$/.test(folded.head) && !folded.rows && !folded.again, `its pull requests start folded, saying how many (${JSON.stringify(folded)})`);
  await tab.shot("board-prs-folded");
  await tab.click(`${modal}.querySelector('[data-sec="board-prs"]')`);
  const many = await until(() => tab.js(`(() => { const p = ${prs}; return p?.rows ? p : null; })()`));
  check(prsFit(many) && folded.chat > many.chat && many.chat > 0.4, `opened, they're a row each over its conversation, and scroll under their heading (${JSON.stringify(many)})`);
  // A row's repo and number go to GitHub, and the rest of the row where its title does: what a click there lands on.
  const lands = await tab.js(`(() => {
    const li = ${modal}.querySelector("[data-pr-row]"), num = li.querySelector("small .pr-gh"), row = li.querySelector(".sr-btn").getBoundingClientRect(), n = num.getBoundingClientRect();
    const at = (x, y) => document.elementFromPoint(x, y)?.closest("a");
    return { num: num.textContent.trim(), href: num.href, blank: num.target === "_blank", url: li.dataset.prRow, on: at(n.x + n.width / 2, n.y + n.height / 2) === num, rest: [at(row.x + 4, row.y + row.height / 2), at(n.right + 12, n.y + n.height / 2), at(row.right - 6, row.y + 6)].every((a) => a?.matches(".prr-go")) };
  })()`);
  check(lands?.on && lands.href === lands.url && lands.blank && /^importer #\d$/.test(lands.num) && lands.rest, `a pull request's repo and number open GitHub, and the rest of its row goes where its title does (${JSON.stringify(lands)})`);
  await tab.shot("board-prs");
  await tab.click(`${modal}.querySelector('[aria-label="Close"]')`);
  check(await shut(), "so does its ✕");
  await tab.click(card("robin"));
  await opened("robin");
  check(await until(() => tab.js(`${modal}.querySelectorAll("[data-pr-row]").length === 9`)), "its pull requests stay open the next time");
  await tab.clickAt(20, 450);
  check(await shut(), "and a click beside it");

  // What else is on a card does its own thing.
  await tab.click(`${card("heron")}.querySelector(".bcard-acts .btn")`);
  await opened("heron");
  const asks = await until(() => tab.js(`(() => { const c = ${modal}.querySelector(".wb-chat"), a = c.querySelector("[data-ask]"); if (!a) return null; const r = a.getBoundingClientRect(), b = c.getBoundingClientRect(); return { tall: c.scrollHeight > 2 * c.clientHeight, after: c.scrollHeight - (a.offsetTop + a.offsetHeight), seen: r.top >= b.top && r.bottom <= b.bottom }; })()`));
  check(asks?.tall && asks.seen, `Answer opens the thread at its question (${JSON.stringify(asks)})`);
  await tab.shot("board-ask");
  await tab.cdp("Page.reload");
  check(await opened("heron"), "a reload brings the open thread back");
  await tab.js(`location.hash = "#/threads/robin-0001"`);
  check(await opened("robin"), "another thread's address opens there in its place");
  await tab.click(`${modal}.querySelector('[aria-label="Open page"]')`);
  check(await until(() => tab.js(`!${modal} && !!document.querySelector(".sess-shell") && location.hash === "#/threads/robin-0001?page=1" && !document.querySelector("[data-view]").inert`)), "Open page leaves for the thread's page");
  await tab.js(`location.hash = "#/"`);
  await until(() => tab.js(`!!${card("robin")}`));
  await tab.click(`${card("lark")}.querySelector(".fcard-x")`);
  check(await until(() => tab.js(`!${card("lark")} && !${modal} && !!document.querySelector(".toast-act")`)), "Archive on a card archives it, and opens nothing");
  await tab.click(card("robin"));
  await opened("robin");
  await tab.click(`${modal}.querySelector('[aria-label="Archive"]')`);
  check(await until(() => tab.js(`!${modal} && !${card("robin")} && /Archived/.test(document.querySelector(".toast")?.textContent || "")`)), "Archive in the thread shuts it, and its card goes");

  // The thread you have open in another mode comes with you, over the board.
  await tab.js(`localStorage.setItem('agentbook.feedView', 'workbench'); location.hash = "#/?open=heron-0001"`);
  await tab.cdp("Page.reload");
  await until(() => tab.js("!!document.querySelector('.wb-chat')"));
  // Workbench uses plain text in Original. Switching themes adds edges around the replies and About cards.
  for (const theme of THEMES) {
    await req("POST", "/api/me/prefs", { cookie, body: { theme } });
    const spacing = await until(() => tab.js(`(() => {
      if ((document.documentElement.dataset.edition || "original") !== "${theme}") return;
      const bubble = document.querySelector(".wb-chat .cmt-agent .cmt-bub");
      const pane = document.querySelector(".wb-pane--about");
      const card = pane?.querySelector(".rail-card");
      if (!bubble || !card) return;
      const inset = el => Math.min(...["paddingLeft", "paddingRight", "paddingTop", "paddingBottom"].map(k => parseFloat(getComputedStyle(el)[k])));
      return { reply: inset(bubble), card: inset(card), gap: parseFloat(getComputedStyle(pane).rowGap), fits: pane.scrollWidth <= pane.clientWidth };
    })()`));
    const expected = theme === "original" ? (n: number) => n === 0 : (n: number) => n >= 8;
    check(spacing?.fits && [spacing.reply, spacing.card, spacing.gap].every(expected), `${theme} Workbench reply and sidebar spacing (${JSON.stringify(spacing)})`);
    const joined = await tab.js(`(() => {
      const main = document.querySelector(".wb-reply .q-main");
      const caret = document.querySelector(".wb-reply .q-caret");
      if (!main || !caret) return false;
      const a = getComputedStyle(main), b = getComputedStyle(caret);
      return [a.borderTopRightRadius, a.borderBottomRightRadius, b.borderTopLeftRadius, b.borderBottomLeftRadius].every(v => v === "0px") &&
        main.getBoundingClientRect().right === caret.getBoundingClientRect().left && main.offsetHeight === caret.offsetHeight;
    })()`);
    check(joined, `${theme} joins the Send button and its menu along a straight edge`);
  }
  const showView = async (name: string) => {
    await tab.click(`document.querySelector(".mp-now")`);
    await until(() => tab.js("!!document.querySelector('.mp-list')"));
    await tab.click(`document.querySelector('.mp-list [data-mode="${name}"]')`);
  };
  await showView("board");
  check((await opened("heron")) && (await tab.js(`!!${card("heron")} && location.hash === "#/?open=heron-0001"`)), "picking Board from the Workbench keeps the open thread, over the board");
  await tab.key("Escape");
  check((await shut()) && (await tab.js(`!location.hash.includes("open=")`)), "and Esc leaves the board");
  await showView("cards");
  check(await until(() => tab.js(`!document.querySelector(".fboard") && !!document.querySelector(".shell > .col-side:first-child .side-nav, .shell > .col-side:first-child a")`)), "Cards has the menu beside the feed again");

  // Group panels also appear in a hidden copy for narrow screens. Measure only the visible cards,
  // including the final edge after scrolling, on both sides of the group and beside the Feed and Tasks.
  const checkSidebars = async (shell: string, name: string, count: number) => {
    for (const theme of THEMES) {
      await req("POST", "/api/me/prefs", { cookie, body: { theme } });
      const edges = await until(() => tab.js(`(() => {
        if ((document.documentElement.dataset.edition || "original") !== "${theme}") return;
        const main = document.querySelector("${shell} > main");
        if (!main) return;
        const columns = [...document.querySelectorAll("${shell} > .col-side")];
        const heads = [], sides = [];
        for (const side of columns) {
          const cards = [...side.querySelectorAll(".rail-card")].filter(c => c.offsetWidth);
          const head = cards[0] || side;
          heads.push(head);
          if (!cards.length) continue;
          const outer = side.getBoundingClientRect(), first = cards[0].getBoundingClientRect();
          side.scrollTop = side.scrollHeight;
          const bottom = outer.bottom - cards.at(-1).getBoundingClientRect().bottom;
          side.scrollTop = 0;
          const gap = Math.min(first.left - outer.left, outer.right - first.right, first.top - outer.top, bottom);
          const level = Math.abs(head.getBoundingClientRect().top - main.getBoundingClientRect().top) < 1;
          const painted = cards.every(c => getComputedStyle(c).boxShadow !== "none");
          sides.push({ gap, level, painted });
        }
        if (sides.length !== ${count}) return;
        // Page scroll and panel scroll are independent. The header must not cover a panel at the end of the page.
        const page = document.scrollingElement;
        page.scrollTop = page.scrollHeight;
        const tops = heads.map(el => el.getBoundingClientRect().top);
        const header = document.querySelector(".top").getBoundingClientRect().bottom;
        page.scrollTop = 0;
        const aligned = Math.max(...tops) - Math.min(...tops) < 1 && Math.min(...tops) > header;
        return { sides, tops, ok: aligned && sides.every(s => s.gap >= 1 && s.level && s.painted) };
      })()`));
      check(edges?.ok, `${theme} ${name} sidebar cards keep their edges and alignment (${JSON.stringify(edges)})`);
    }
  };
  await checkSidebars(".feed-shell", "Feed", 1);

  // Workbench may have marked the last thread read. Keep a card in the Inbox while switching themes.
  await req("POST", "/api/threads/heron-0001/unread", { cookie, body: {} });
  await showView("inbox");
  for (const theme of THEMES) {
    await req("POST", "/api/me/prefs", { cookie, body: { theme } });
    const columns = await until(() => tab.js(`(() => {
      if ((document.documentElement.dataset.edition || "original") !== "${theme}") return;
      const inbox = document.querySelector(".feed-shell--inbox");
      const nav = inbox?.querySelector(":scope > .col-side:first-child");
      const card = inbox?.querySelector(".inbox-card--top");
      const rail = inbox?.querySelector(".rail .rail-card");
      if (!nav || !card || !rail) return;
      const shadow = el => getComputedStyle(el).boxShadow;
      return { nav: shadow(nav), card: shadow(card), rail: shadow(rail), border: getComputedStyle(nav).borderLeftStyle };
    })()`));
    if (theme === "original") check(columns?.nav === "none" && columns.border === "none", "Original keeps the plain Inbox menu");
    else if (theme === "cutout") check(columns?.border === "solid" && columns.card === "none" && columns.rail.includes("inset"), "Cutout keeps the Inbox outlines");
    else check(columns && columns.nav !== "none" && columns.nav === columns.card && columns.nav === columns.rail, `${theme} shadows match across all three Inbox columns`);
  }

  await tab.cdp("Emulation.setDeviceMetricsOverride", { width: 1280, height: 700, deviceScaleFactor: 1, mobile: false });
  const group = await req("POST", "/api/groups", { cookie, body: { name: "Layout" } });
  await tab.js(`location.hash = "#/groups/${group.id}"`);
  await checkSidebars(".gr-shell", "Group", 2);
  await tab.js(`location.hash = "#/tasks"`);
  await checkSidebars(".tasks-shell", "Tasks", 1);

  await req("POST", "/api/sessions/lark-0001/flag", { body: { archived: false }, cookie });
  await req("POST", "/api/sessions/robin-0001/flag", { body: { archived: false }, cookie });
  const phone = await board(390, 844, true);
  const small = await on(card("heron"), phone);
  check(small?.chips === all && !small.add && !small.off && !small.wide && small.tall < 24, `a card on a phone has them too, inside the card (${JSON.stringify(small)})`);
  await phone.js(`${card("heron")}.scrollIntoView({ inline: "center" })`);
  await sleep(300);
  await phone.shot("board-phone");
  await phone.js(`${card("lark")}.querySelector("a.bcard-t").click()`);
  await until(() => phone.js(`!!${modal}?.querySelector(".wb-reply")`));
  const fits = await phone.js(`(() => { const r = ${modal}.getBoundingClientRect(); const b = ${modal}.querySelector(".wb-replycard").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: b.right, bottom: b.bottom }; })()`);
  check(fits.x === 0 && fits.y === 0 && fits.w === 390 && fits.h === 844 && fits.right <= 390 && fits.bottom <= 844, `on a phone it's the whole window, its box in view (${JSON.stringify(fits)})`);
  await sleep(300);
  await phone.shot("board-phone-open");
  await phone.js(`location.hash = "#/?open=robin-0001"`);
  const onPhone = await until(() => phone.js(`${modal}?.dataset.boardOpen === "robin-0001" && ${prs}`));
  check(prsFit(onPhone) && onPhone.chat > 0.35, `and its pull requests leave room for the conversation there too (${JSON.stringify(onPhone)})`);
  await phone.shot("board-phone-prs");

  // The board would have the group's page to itself, with no drawer.
  await phone.js(`localStorage.setItem('agentbook.feedView', 'cards'); location.hash = "#/groups/${group.id}"`);
  await phone.cdp("Page.reload");
  await until(() => phone.js(`!!document.querySelector(".gr-shell > .rail .gr-about")`));
  await phone.click('document.querySelector(".panel-btn")');
  const clearsBar = await until(() => phone.js(`(() => {
    const drawer = document.querySelector("body.drawer-right .gr-shell > .rail");
    const cards = [...(drawer?.querySelectorAll(".rail-card") || [])].filter(c => c.offsetWidth);
    if (!cards.length || !drawer.querySelector(".gr-about")?.offsetWidth) return;
    const gap = cards[0].getBoundingClientRect().top - document.querySelector(".drawer-bar").getBoundingClientRect().bottom;
    return { gap };
  })()`));
  check(clearsBar && clearsBar.gap >= 1, `the phone's Group drawer shows both columns below the close bar (${clearsBar?.gap}px)`);

  // A long agent name beside the task's source stays in its card, on a line of its own where the row is full.
  await req("POST", "/api/connectors", { cookie, body: { kind: "linear", api_key: "lin_api_test" } });
  const narrow = await board(1240, 900);
  const lineOf = (text: string) => narrow.js(`(() => {
    const c = ${task(text)}, pill = c?.querySelector(".st-pill"), row = c?.querySelector(".bcard-meta");
    if (!pill) return null;
    const edge = c.getBoundingClientRect(), r = pill.getBoundingClientRect(), age = c.querySelector(".task-at").getBoundingClientRect(), src = c.querySelector(".chip--src").getBoundingClientRect(), name = pill.querySelector(".st-who");
    return { room: edge.right - Math.max(r.right, age.right), under: r.top >= src.bottom, age: Math.abs(age.top + age.height / 2 - src.top - src.height / 2) < 3, wide: row.scrollWidth > row.clientWidth, name: name.textContent, cut: name.scrollWidth > name.clientWidth, tip: pill.parentElement.title };
  })()`);
  for (const [text, label] of [["Versioned, shareable files", "rosella 5"], ["Read-only apps in the chat", "Telepatia of the green hills rosella 5"]]) {
    const id = label.replace(/\W+/g, "-").toLowerCase();
    const card = await until(() => narrow.js(`${task(text)}?.dataset.bcard`));
    await thread(id, `Work on ${text}`, "Looking.", { state: "idle", turn: "end" }, label);
    await req("POST", `/api/tasks/${card}/link`, { cookie, body: { post: `${id}-0001` } });
    // Archived, a thread isn't going, so its task is back in To do with its name.
    await req("POST", `/api/sessions/${id}-0001/flag`, { cookie, body: { archived: true } });
  }
  const short = await until(() => lineOf("Versioned, shareable files"));
  const long = await until(() => lineOf("Read-only apps in the chat"));
  await sleep(400);
  await narrow.shot("board-long-name");
  check(short?.room > 0 && !short.wide && !short.cut && short.name === "Claude rosella 5" && short.age, `an agent's name on a task's card is whole where it fits (${JSON.stringify(short)})`);
  check(long?.room > 0 && !long.wide && long.cut && long.under && long.age && long.tip.includes("Telepatia of the green hills rosella 5"), `a longer one gets a line of its own, cut at the card's edge (${JSON.stringify(long)})`);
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
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
