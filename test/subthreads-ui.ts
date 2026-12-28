#!/usr/bin/env node
// Subthreads and background tasks, in a real browser, on the demo (test/demo.ts). A subthread is a tab over its thread's
// conversation: the thread's own, then each that's going, one open at a time with its messages and box in place of the
// others'. A background task has no tab and no box: egret's running subagent is a row at the end of egret's conversation,
// with Stop, which opens in place to what it said with the tool steps between folded, as a command's does to what it
// printed; one that ended is a line where it ended, which opens the same way. quail's side thread ibis and
// egret's guest piper are threads of their own: what you sent on the side, what you wrote to the guest and its replies
// are in their tabs, not among the thread's own, with the reply box their own pages have. An unread reply or a question
// marks a tab, and one that asks you something is open when you get to the page. Archived, one keeps its
// tab, greyed, and is a line where that was, which opens the tab, until it's brought back. The same on a phone, on the feed's card (but for one with nothing new), in the Workbench and
// in a page's threads column. One you send on the side while the page is open has a line that says how its start goes,
// then its tab, with nothing reloaded. A subthread's own page has its parent's tabs, its own open, each of the others a
// link to its page. Subthreads are one level: what one starts is its parent's, with a tab beside it. The files one hands
// over show in its tab, wherever that is.
// Run: node test/subthreads-ui.ts   (needs Chrome: CHROME=<path> if it isn't where Chrome usually is)

import { type ChildProcess, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, spawnTied } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { pageCalled } from "./harness-ids.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const PORT = await freePort(6680, 20);
const BASE = `http://127.0.0.1:${PORT}`;
const env: NodeJS.ProcessEnv = { ...process.env, DEMO_PORT: String(PORT) };
delete env.AGENTBOOK_PLUGIN_DIR; // a session's own plugin folder would start that copy instead
const demo = spawnTied(process.execPath, [path.join(TEST, "demo.ts")], { env, stdio: ["ignore", "pipe", "pipe"], detached: true });
let demoLog = "";
const ready = new Promise<boolean>((resolve) => {
  const seen = (d: Buffer) => {
    demoLog += d;
    if (demoLog.includes("Demo agentbook ready")) resolve(true);
  };
  demo.stdout.on("data", seen);
  demo.stderr.on("data", seen);
  demo.on("exit", () => resolve(false));
  setTimeout(() => resolve(false), 150e3);
});

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-subthreads-chrome-"));
const chrome: ChildProcess = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
process.on("exit", () => {
  for (const p of [chrome, demo])
    try {
      process.kill(-p.pid!, "SIGTERM");
    } catch {}
  try {
    fs.rmSync(profile, { recursive: true, force: true });
  } catch {}
});
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => process.exit(1));

check(await ready, "the demo starts");
if (!(await ready)) {
  console.log(demoLog.slice(-2000));
  process.exit(1);
}

let browserUrl = "";
for (let i = 0; i < 200 && !browserUrl; i++) {
  await sleep(100);
  try {
    const [port, at] = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n");
    if (port && at) browserUrl = `ws://127.0.0.1:${port}${at}`;
  } catch {}
}
if (!browserUrl) {
  check(false, "Chrome starts headless");
  process.exit(1);
}
const ws = new WebSocket(browserUrl);
await new Promise((r) => ws.addEventListener("open", r));
let nextId = 0;
const waiting = new Map<number, (m: Json) => void>();
const errors: string[] = [];
ws.addEventListener("message", (e) => {
  const m: Json = JSON.parse(String(e.data));
  if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)!(m);
    waiting.delete(m.id);
  } else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
  new Promise((resolve) => {
    const id = ++nextId;
    waiting.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
const { targetId } = (await send("Target.createTarget", { url: "about:blank", newWindow: true })).result;
const sid: string = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
const cdp = (method: string, params: object = {}) => send(method, params, sid);
const js = async <T = unknown>(expression: string): Promise<T> => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value as T;
await cdp("Runtime.enable");
await cdp("Page.enable");
await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
const until = async (expr: string, ms = 10e3): Promise<boolean> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await js<boolean>(expr).catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
const load = async (hash: string, ready: string) => {
  await cdp("Page.navigate", { url: "about:blank" });
  await cdp("Page.navigate", { url: `${BASE}/#${hash}` });
  return until(ready, 15e3);
};
// A click as a person makes one, at the middle of what the selector finds.
const click = async (selector: string): Promise<boolean> => {
  const at = await js<{ x: number; y: number } | null>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  if (!at) return false;
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await cdp("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
  await sleep(200);
  return true;
};
const text = (selector: string) => js<string>(`document.querySelector(${JSON.stringify(selector)})?.innerText || ""`);
// The tabs over a conversation, at `root`: each by its subthread's address ("" for the thread's own), the open one, what
// opens one, and what the open one shows (its thread's own conversation, or the subthread's).
const tabs = (root = "") => js<string>(`[...document.querySelectorAll('${root} [data-sub-tab]')].map((t) => t.dataset.subTab || 'own').join(',')`);
const on = (root = "") => js<string>(`(() => { const t = document.querySelector('${root} [data-sub-tab][aria-selected="true"]'); return t ? t.dataset.subTab || 'own' : ''; })()`);
const pick = (id: string, root = "") => click(`${root} [data-sub-tab="${id}"]`);
const pane = (id: string) => `[data-sub-pane="${id}"]`;
// The buttons under the tabs at `root`, the open one's, by their words; and whether something there is under the tabs.
const acts = (root = "") => js<string>(`[...document.querySelectorAll('${root} .post-acts > button, ${root} .post-acts > a')].map((b) => b.innerText.trim()).join()`);
const below = (selector: string, root = "") => js<boolean>(`(() => { const el = document.querySelector('${root} ${selector}'); const t = document.querySelector('${root} [data-sub-tabs]'); return !!el && !!t && !!(t.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING); })()`);
// The background tasks at the end of a conversation, at `root`, by their addresses; and one's row, its toggle, what's under it.
const tasks = (root = "") => js<string>(`[...document.querySelectorAll('${root} [data-bg-task]')].map((t) => t.dataset.bgTask).join(',')`);
const task = (id: string) => `[data-bg-task="${id}"]`;
const dot = (id: string, what: string) => js<boolean>(`!!document.querySelector('[data-sub-tab="${id}"] ${what}')`);
const has = (selector: string, words: string) => js<boolean>(`[...document.querySelectorAll(${JSON.stringify(selector)})].some((m) => m.innerText.includes(${JSON.stringify(words)}))`);
const enter = async () => {
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
};
// Whether thread `id` got a message saying `said`.
const got = async (id: string, said: string): Promise<boolean> => {
  for (let i = 0; i < 50; i++) {
    await sleep(200);
    const q = await js<Json>(`fetch('/api/q/thread/${id}?n=5').then((r) => r.json())`);
    if (q?.messages?.some((k: string) => q.records[k]?.text === said)) return true;
  }
  return false;
};
const at = (ago: number) => new Date(Date.now() - ago * 1000).toISOString();
const api = (p: string, body: unknown): Promise<Json> => fetch(BASE + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
// The page's reads of a thread, held until letRead().
const holdRead = (id: string) => `(() => { const real = window.fetch; const go = new Promise((r) => (window.letRead = r)); window.fetch = (u, o) => (String(u).includes('/api/q/thread/${id}') ? go.then(() => real(u, o)) : real(u, o)); })()`;
// The conversation in order: its messages by how they start, its lines by their subthreads.
const rows = () => js<string>(`[...document.querySelectorAll('#convo > .cmt, #convo > .sline')].map((c) => c.dataset.subLine || (c.querySelector('.md, .plain')?.innerText || '').trim().slice(0, 19)).join(' | ')`);
// The window, or a phone's, as a picture, when asked for one.
const shot = async (file: string | undefined, phone = false) => {
  if (!file) return;
  if (phone) await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await js(`document.querySelector('[data-sub-tabs]')?.scrollIntoView({ block: 'center' })`);
  await sleep(400);
  fs.writeFileSync(file, Buffer.from((await cdp("Page.captureScreenshot", { format: "png" })).result.data, "base64"));
  if (phone) await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
};

await cdp("Page.navigate", { url: `${BASE}/test-sign-in?as=demo` });
await sleep(1500);

/* ---------- egret: its background tasks ---------- */

const EGRET = "egret-0000-4000-8000-demo-egret";
const EA1 = task("w:ea1");
check(await load(`/threads/${EGRET}`, `!!document.querySelector('${EA1}')`), "egret's running subagent is a row in its conversation");
check((await tabs()) === "" && (await tasks()) === "w:ea1", `with no tab for it, so no tabs at all, nor a row for one that ended (${await tabs()}; ${await tasks()})`);
check(await js(`!!document.querySelector('${EA1} .pulse') && /Find N\\+1 queries in core-api[\\s\\S]*Benchmark the orders endpoint[\\s\\S]*step 7/.test(document.querySelector('${EA1}').innerText)`), `it shows it works, what it's on and how far it is (${await text(EA1)})`);
// At the end, whatever egret says after it started.
const last = () => js<boolean>(`(() => { const t = document.querySelector('[data-bg]'); const m = [...document.querySelectorAll('#convo > *')].at(-1); const b = document.querySelector('form[data-comment]'); return !!t && !!(m.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(t.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING); })()`);
// The two that ended are a line each where they did, over what egret says after.
await api("/api/procs/demo-egret/messages", { from: "agent", text: "The browser profile failed on an API error." });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('The browser profile failed'))`), "egret says something after two of them ended");
check((await rows()) === "w:ea3 | w:ea2 | The browser profile", `those that ended are lines where they ended, and what egret said is the last thing in its conversation (${await rows()})`);
check(await last(), "the one that runs is under that, over the box");
check((await text('[data-sub-line="w:ea3"]')).includes("failed: Profile the orders page in a browser · API Error: overloaded") && (await text('[data-sub-line="w:ea2"]')).includes("Subagent finished: "), "a line says how each ended, and why one failed");
const boxOf = (id: string) => js<string>(`document.querySelector('form[data-comment="${id}"] ab-box') ? 'box' : ''`);
check((await boxOf(EGRET)) === "box" && (await js(`document.querySelectorAll('.post--full form').length === 1`)), "the one box is egret's");
const ABOUT = "Three subagents audit core-api";

const before = await js<string>(`location.hash`);
await click(`${EA1} [data-bg-toggle]`);
check((await until(`!!document.querySelector('${EA1} li.said')`)) && (await js(`!!document.querySelector('#convo')`)) && (await boxOf(EGRET)) === "box", "a click on the row opens it to its steps, in egret's conversation, with egret's box still the one under it");
check((await text(`${EA1} li.said`)).includes("50 orders, 51 queries"), "what it said shows on its own");
check(await js(`[...document.querySelectorAll('${EA1} [data-sub-fold]')].map((b) => b.innerText.trim()).join('|') === '3 steps|3 steps'`), "the tool steps between what it said fold, three and three");
check(await js(`!!document.querySelector('${EA1} li.run')?.innerText.includes('Benchmark the orders endpoint')`), "the step it's on shows, out of its run");
await click(`${EA1} [data-sub-fold]`);
check((await text(`${EA1} .subx-steps`)).includes("Read list.ts core-api/src/orders"), "a folded run opens on a click, each file by name, its folder after it");
check(await js(`!!document.querySelector('${EA1} [data-sub-stop="w:ea1"]') && !document.querySelector('[data-sub-ask]') && document.querySelectorAll('.post--full form').length === 1`), "it has Stop, and no box");
await click(`${EA1} [data-bg-toggle]`);
check(await js(`!document.querySelector('${EA1} li')`), "another click folds it");

const ended = (id: string) => `[data-sub-open="${id}"]`;
await click('[data-sub-line="w:ea2"]');
check((await until(`(document.querySelector('${ended("w:ea2")} li.said')?.innerText || '').includes('Every query the orders page makes uses an index')`)) && (await tabs()) === "" && (await js<string>(`location.hash`)) === before, "the line of one that ended opens under itself to what it said, with no tab, on egret's page");
await click('[data-subs-card] [data-sub="w:ea3"] a.sr-btn');
check((await until(`!!document.querySelector('${ended("w:ea3")}')`)) && (await js<string>(`location.hash`)) === before, "its row in the side column opens the other's line, not its page");
check((await until(`document.querySelector('${ended("w:ea3")}').innerText.includes("Executable doesn't exist")`)) && (await text(`${ended("w:ea3")} .bgt-res`)).includes("API Error: overloaded"), "a step that failed shows, unfolded, and why it ended");
await click('[data-sub-line="w:ea3"]');
await click('[data-sub-line="w:ea2"]');
check(await js(`!document.querySelector('[data-sub-open]')`), "a click on each folds it");
check((await js<string>(`[...document.querySelectorAll('[data-subs-card] [data-sub]')].map((x) => x.dataset.sub).join()`)) === "w:ea2,w:ea3" && (await text("[data-subs-card]")).startsWith("Ended background tasks"), "the side column has those that ended, not the one that runs");

/* ---------- quail: a side thread ---------- */

const QUAIL = "quail-0000-4000-8000-demo-quail";
const IBIS = "ibis-0000-4000-8000-demo-ibis";
check(await load(`/threads/${QUAIL}`, `!!document.querySelector('[data-sub-tab="${IBIS}"]')`), "quail's side thread ibis has a tab");
check((await on()) === "own", "quail asks you something itself, so its own is open");
check(!(await has("#convo [data-msg]", "Check whether marked is safe")), "what you sent on the side isn't among quail's own messages");
// The box doesn't wait for what the tab reads: held up here, you write in it meanwhile, and stay in it as that comes.
const box = `form[data-comment="${IBIS}"] ab-box`;
await js(holdRead(IBIS));
await pick(IBIS);
check((await until(`!!document.querySelector(${JSON.stringify(box)})`, 2000)) && (await js(`!document.querySelector('${pane(IBIS)} [data-msg]')`)), "ibis's box is there before its messages are read");
check(!(await has(".post--full .ended", "This thread has ended")), "and doesn't say it takes no messages, which isn't known yet");
await click(box);
await cdp("Input.insertText", { text: "While it reads" });
await js(`window.letRead()`);
check(await until(`!!document.querySelector('${pane(IBIS)} [data-msg]')`), "ibis's tab has its messages");
check(await js(`(() => { const b = document.querySelector(${JSON.stringify(box)}); return b.value === "While it reads" && document.activeElement === b; })()`), "what you were writing is still there, with the cursor in it");
await js(`document.execCommand("selectAll"), document.execCommand("delete")`);
check(await has(`${pane(IBIS)} [data-msg]`, "Check whether marked is safe"), "what you sent on the side starts them");
check(await js(`!!document.querySelector('${pane(IBIS)} [data-side-back]')`), "Bring back is in it");
check(await js(`document.querySelector('[data-sub-acts="${IBIS}"] a')?.getAttribute('href') === '#/threads/${IBIS}'`), "and Watch, which goes to its own page");
check((await acts(".post--full")) === "Watch,Archive subthread", `with Archive, as it's a thread of its own, but no Pin or Hide (${await acts(".post--full")})`);
// Its box is the one on its own page, which writes to ibis, with what it runs on under it.
check((await until(`!!document.querySelector(${JSON.stringify(box)})`)) && (await js(`document.querySelectorAll('form[data-comment]').length === 1`)), "the one box on the page is a reply box that writes to ibis");
await shot(process.env.SHOT_SIDE);
await click(box);
await cdp("Input.insertText", { text: "Does DOMPurify keep the frame's links?" });
await enter();
check(await got(IBIS, "Does DOMPurify keep the frame's links?"), "what you write there goes to ibis itself");
check(await until(`[...document.querySelectorAll('${pane(IBIS)} [data-msg]')].some((m) => m.innerText.includes("Does DOMPurify keep the frame's links?"))`), "and shows in its tab");
await pick("");
check(!(await has("#convo [data-msg]", "Does DOMPurify keep")) && (await js(`![...document.querySelectorAll('#convo [data-sub-line]')].length`)), "and nothing of it in quail's conversation");

/* ---------- egret: a guest you brought in ---------- */

// An agent you @ in egret's box joins it as a guest, a thread of its own: while it starts its tab goes by its agent's
// name, then it has what you wrote to it and what it says back, none of it among egret's own messages, and a box that
// writes to it.
const HOME = /Demo agentbook ready.*data in (\S+)\)/.exec(demoLog)?.[1] || "";
const PIPER = "piper-0000-4000-8000-demo-piper";
const ASKED = "@Claude is the orders index migration safe to run on a big table?";
fs.writeFileSync(path.join(HOME, "fake-claude", "next.txt"), PIPER);
const brought = await js<Json>(`fetch('/api/sessions/${EGRET}/guests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'claude', text: ${JSON.stringify(ASKED)} }) }).then((r) => r.json())`);
check(brought?.ok && brought.guest, "@-ing an agent in egret brings it in");
check(await load(`/threads/${EGRET}`, `!!document.querySelector('[data-sub-tab="${brought.guest}"]')`), "a guest still starting has a tab");
check((await text(`[data-sub-tab="${brought.guest}"]`)).includes("Claude"), "it goes by its agent's name while it starts");
check(await js(`![...document.querySelectorAll('[data-sub-tab], [data-sub]')].some((el) => /\\bnull\\b/.test(el.innerText))`), "no 'null' for a name anywhere");
await pick(brought.guest);

// It's up: its session says hello, with a turn in its transcript (what it said, between tool steps).
const turn = [
  { type: "user", timestamp: at(60), message: { content: ASKED } },
  { type: "assistant", timestamp: at(55), message: { content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "db/migrate/0042_orders_index.sql" } }] } },
  { type: "user", timestamp: at(54), message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } },
  { type: "assistant", timestamp: at(50), message: { content: [{ type: "text", text: "It builds the index without CONCURRENTLY, so it locks writes." }] } },
  { type: "assistant", timestamp: at(45), message: { content: [{ type: "tool_use", id: "t2", name: "Grep", input: { pattern: "CONCURRENTLY" } }] } },
  { type: "user", timestamp: at(44), message: { content: [{ type: "tool_result", tool_use_id: "t2", content: "ok" }] } },
  { type: "assistant", timestamp: at(40), message: { content: [{ type: "tool_use", id: "t3", name: "Read", input: { file_path: "db/migrate/0041_users.sql" } }] } },
  { type: "user", timestamp: at(39), message: { content: [{ type: "tool_result", tool_use_id: "t3", content: "ok" }] } },
];
const tfile = path.join(HOME, "piper.jsonl");
fs.writeFileSync(tfile, turn.map((e) => JSON.stringify(e)).join("\n") + "\n");
const platform = path.join(HOME, "dev", "platform");
await api("/api/hello", { proc: "demo-piper", label: "piper", agent: "Claude", session_id: PIPER, transcript: tfile, cwd: platform, root: platform, host: "orchard", pid: 1010 });
await api("/api/procs/demo-piper/messages", { from: "human", via: "terminal", text: ASKED, at: at(60) });
await api("/api/procs/demo-piper/status", { state: "working", turn: "start" });
check(await until(`!!document.querySelector('[data-sub-tab="${PIPER}"]')`), "once it's up, its tab is its thread's");
check((await on()) === PIPER, "and stays open, if you had opened it as it started");
check((await text(`[data-sub-tab="${PIPER}"]`)).includes("piper"), "it goes by its thread's label");
check(await until(`!!document.querySelector('[data-sub-tab="${PIPER}"] .pulse')`), "while it works its tab shows so");
check(await until(`[...document.querySelectorAll('${pane(PIPER)} [data-msg]')].some((m) => m.innerText.includes('orders index migration'))`), "what you wrote to it is in it");
check(await until(`!!document.querySelector('[data-sub-now="${PIPER}"]')`), "and that it's working, under it");
check(await until(`!!document.querySelector('[data-sub-now="${PIPER}"] [data-stop="${PIPER}"]') && !document.querySelector('[data-sub-acts="${PIPER}"] [data-sub-stop]')`), "with Stop on that line, by the box, and not over the messages too");
await shot(process.env.SHOT_STOP);
// egret goes on, then piper replies: each in its own tab.
await pick("");
check(!(await has("#convo [data-msg]", "orders index migration")), "what you wrote to it isn't among egret's own messages");
await api("/api/procs/demo-egret/messages", { from: "agent", text: "The ledger audit is still going.", at: at(30) });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('The ledger audit is still going'))`), "egret says something after");
check((await rows()) === "w:ea3 | w:ea2 | The browser profile | The ledger audit is" && (await last()), `which is the last thing in its conversation, with the one that runs under it (${await rows()})`);
check((await tabs()) === `own,${PIPER}` && (await tasks()) === "w:ea1", `piper has the one tab beside egret's own (${await tabs()})`);
check((await below(".post-text", ".post--full")) && (await below(".post-acts", ".post--full")) && !(await below(".post-title", ".post--full")) && (await has(".post--full .post-text", ABOUT)), "under egret's own are what it's about and its buttons, with its title over the tabs");
check((await acts(".post--full")) === "Pin,Hide,Archive", `Pin, Hide and Archive (${await acts(".post--full")})`);
await api("/api/procs/demo-piper/messages", { from: "agent", text: "It builds the index without CONCURRENTLY, so it locks writes. Split it out.", at: at(5) });
await api("/api/procs/demo-piper/status", { state: "idle", turn: "end" });
check(await until(`!!document.querySelector('[data-sub-tab="${PIPER}"] .is-new')`), "piper's reply marks its tab unread");
check(!(await has("#convo [data-msg]", "without CONCURRENTLY")) && (await on()) === "own" && (await tabs()) === `own,${PIPER}`, "and nothing else changes: not egret's messages, nor what's open, nor the order");
await pick(PIPER);
check(await until(`[...document.querySelectorAll('${pane(PIPER)} [data-msg]')].some((m) => m.innerText.includes('without CONCURRENTLY'))`), "the reply is in its tab");
check((await tasks()) === "", "egret's subagent isn't: it's at the end of egret's own");
check((await until(`!document.querySelector('[data-sub-tab="${PIPER}"] .is-new')`)) && (await until(`fetch('/api/q/thread/${PIPER}?n=1').then((r) => r.json()).then((q) => !q.records[q.thread].unread)`)), "which reads it");
const gbox = `form[data-comment="${PIPER}"] ab-box`;
check(await until(`(document.querySelector(${JSON.stringify(gbox)})?.dataset.ph || "").startsWith("Reply to Claude piper")`), "its box says it writes to piper");
await click(gbox);
await cdp("Input.insertText", { text: "Split it into its own migration" });
await enter();
check(await got(PIPER, "Split it into its own migration"), "what you write there goes to piper itself");
// agentbook wakes piper with it, and piper is working from then on. Claude Code would start its turn (this stand-in
// doesn't): it starts, and ends.
const piperIs = (cond: string) => `fetch('/api/q/thread/${PIPER}?n=1').then((r) => r.json()).then((q) => { const t = q.records[q.thread]; return ${cond}; })`;
check(await until(piperIs(`t.waking === true && t.effective === "working"`)), "agentbook wakes piper with it, and piper shows it's working");
await api("/api/procs/demo-piper/status", { state: "working", turn: "start" });
await api("/api/procs/demo-piper/status", { state: "idle", turn: "end" });
check(await until(piperIs(`!t.waking && t.effective === "idle"`)), "until its turn is over");
await shot(process.env.SHOT);

// It asks you something: its tab says so, is the first, and opens by itself the next time you open egret.
await pick("");
const ask = await api("/api/procs/demo-piper/questions", { title: "Build the index tonight, or in Sunday's window?", options: ["Tonight", "Sunday"] });
check(await until(`!!document.querySelector('[data-sub-tab="${PIPER}"] .is-needs')`), "a question of its marks its tab");
check((await on()) === "own" && !(await has("#convo", "Build the index tonight")), "but doesn't open it while you read egret's, nor show there");
check((await load(`/threads/${EGRET}`, `document.querySelectorAll('[data-sub-tab]').length === 2`)) && (await on()) === PIPER && (await until(`!!document.querySelector('${pane(PIPER)} [data-ask="${ask.id}"]')`)), "opened again, egret opens on piper, with the question");
// Over the Board too, where the box has a card of its own: with nothing in it, that was a line for as long as the read took.
const hold = (await cdp("Page.addScriptToEvaluateOnNewDocument", { source: holdRead(PIPER) })).result.identifier;
const feedView = await js<string | null>(`localStorage.getItem('agentbook.feedView')`);
await js(`localStorage.setItem('agentbook.feedView', 'board')`);
check((await load(`/?open=${EGRET}`, `!!document.querySelector('.bmodal ${pane(PIPER)}')`)) && (await until(`document.querySelector('.bmodal .wb-replycard')?.offsetHeight > 40 && !!document.querySelector('.bmodal form[data-comment="${PIPER}"] ab-box')`, 2000)), `over the Board, piper's box is there in full before its messages are read (${await js(`document.querySelector('.bmodal .wb-replycard')?.offsetHeight`)} px)`);
await shot(process.env.SHOT_READING);
await js(`window.letRead()`);
await cdp("Page.removeScriptToEvaluateOnNewDocument", { identifier: hold });
await js(feedView === null ? `localStorage.removeItem('agentbook.feedView')` : `localStorage.setItem('agentbook.feedView', ${JSON.stringify(feedView)})`);
await load(`/threads/${EGRET}`, `document.querySelectorAll('[data-sub-tab]').length === 2`);
await pick("");
check((await load(`/threads/${EGRET}?ask=${ask.id}`, `!!document.querySelector('[data-ask="${ask.id}"]')`)) && (await on()) === PIPER, "a link to the question opens its tab");
check((await load(`/threads/${EGRET}?changes=1`, `!!document.querySelector('[data-sub-tab]')`)) && (await on()) === "own", "a link to what a turn of egret's changed opens egret's own, where its Changes are");
await js(`fetch('/api/questions/${ask.id}/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: 'Sunday' }) })`);
check(await until(`!document.querySelector('[data-sub-tab="${PIPER}"] .is-needs')`), "answered, the mark goes");

// With nobody waiting for you, it opens where the latest message is, at the end of it, with the box to go on in view. So
// does each tab as you open it. Back and a reload go to the tab and the place you left, not to the latest.
const atEnd = (id: string) => `(() => { const r = document.querySelector('form[data-comment="${id}"]')?.getBoundingClientRect(); return !!r && r.top > 0 && r.bottom <= innerHeight && scrollY > 0 && Math.abs(scrollY + innerHeight - document.documentElement.scrollHeight) < 2; })()`;
const place = () => js<string>(`JSON.stringify([scrollY, innerHeight, document.documentElement.scrollHeight])`);
const seen = async () => `${await on()} at ${await place()}`;
for (const phone of [false, true]) {
  await cdp("Emulation.setDeviceMetricsOverride", phone ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true } : { width: 1440, height: 500, deviceScaleFactor: 1, mobile: false });
  const where = phone ? "on a phone" : "on a computer";
  check((await load(`/threads/${EGRET}`, `!!document.querySelector('${pane(PIPER)} [data-msg]')`)) && (await on()) === PIPER, `${where}, egret opens on piper, which spoke last (${await seen()})`);
  check(await until(atEnd(PIPER), 3000), `scrolled to the end, with piper's box in view (${await seen()})`);
  await pick("");
  check((await until(`!!document.querySelector('#convo') && ${atEnd(EGRET)}`, 3000)) && (await on()) === "own", `egret's own tab opens at its end too (${await seen()})`);
  const mid = await js<number>(`(async () => { scrollTo(0, Math.round(scrollY / 2)); await new Promise((r) => setTimeout(r, 400)); return scrollY; })()`);
  await js(`location.hash = '#/tasks'`);
  await until(`!document.querySelector('[data-sub-tabs]')`);
  await js(`history.back()`);
  const same = `!!document.querySelector('#convo') && Math.abs(scrollY - ${mid}) < 2`;
  check(mid > 0 && (await until(same)) && (await on()) === "own", `Back goes to egret's own, where you were (${mid}; ${await seen()})`);
  await cdp("Page.reload");
  await sleep(500);
  check((await until(same)) && (await on()) === "own", `and so does a reload (${mid}; ${await seen()})`);
}
// A thread that's read a moment after its page opens is at the top meanwhile, which isn't a place you left: Forward and a
// reload go to its end again.
await load("/", `document.querySelectorAll('.posts article').length > 3 && document.documentElement.scrollHeight > 2400`);
await js(holdRead(EGRET));
await js(`(scrollTo(0, 1200), location.hash = '#/threads/${EGRET}')`);
const topFirst = await until(`location.hash.includes('${EGRET}') && !document.querySelector('.posts') && scrollY === 0`);
await sleep(300);
await js(`window.letRead()`);
check(topFirst && (await until(atEnd(PIPER))), `a thread that's read late opens at its end (${await seen()})`);
await js(`history.back()`);
await until(`!!document.querySelector('.posts article')`);
await js(`history.forward()`);
check(await until(atEnd(PIPER), 5000), `Forward goes to its end again (${await seen()})`);
await cdp("Page.reload");
await sleep(500);
check(await until(atEnd(PIPER), 5000), `and so does a reload (${await seen()})`);
await load("/", `document.querySelectorAll('.posts article').length > 3 && document.documentElement.scrollHeight > 2400`);
await js(holdRead(EGRET));
await js(`(scrollTo(0, 1200), location.hash = '#/threads/${EGRET}')`);
const unread = await until(`location.hash.includes('${EGRET}') && !document.querySelector('.posts') && scrollY === 0`);
await sleep(300);
await cdp("Page.reload");
await sleep(500);
check(unread && (await until(atEnd(PIPER), 5000)), `one reloaded before it's read opens at its end (${await seen()})`);
await js(`scrollTo(0, 0)`);
await sleep(300);
await cdp("Page.reload");
await sleep(500);
await until(`!!document.querySelector('${pane(PIPER)} [data-msg]')`);
await sleep(500);
check(await js<boolean>(`scrollY === 0 && document.documentElement.scrollHeight > innerHeight + 100`), `but one you scrolled to the top stays there (${await seen()})`);
await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
const toOwn = `[data-sub-tabs="${EGRET}"] a[data-sub-tab=""]`;
check((await load(`/threads/${PIPER}`, `!!document.querySelector('${toOwn}')`)) && (await click(toOwn)) && (await until(`!!document.querySelector('form[data-comment="${EGRET}"]')`)) && (await on()) === "own", `from piper's page, egret's tab goes to egret's own, though piper spoke last (${await js(`location.hash`)}, ${await on()})`);

// On a phone: the same tabs on one line, which scrolls sideways where they don't fit; the page doesn't. A task's name is
// on a line of its row, how long it's run under that.
await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
check(await load(`/threads/${EGRET}?tab=${EGRET}`, `document.querySelectorAll('[data-sub-tab]').length === 2 && !!document.querySelector('${EA1}')`), "egret's page on a phone, on its own tab by a link to that");
check(await js(`(() => { const el = document.querySelector('[data-sub-tabs]'); return getComputedStyle(el).overflowX === 'auto' && document.documentElement.scrollWidth === 390 && new Set([...el.children].map((t) => t.getBoundingClientRect().top)).size === 1; })()`), "its tabs are one line, and the page doesn't scroll sideways");
check(await js(`(() => { const b = document.querySelector('${EA1} b'); const m = document.querySelector('${EA1} .sr-m').getBoundingClientRect(); const r = b.getBoundingClientRect(); return b.scrollWidth <= b.clientWidth && m.top >= r.bottom - 2 && m.left >= r.left - 1; })()`), "its subagent's name is whole, with how long it's run under it");
await js(`document.querySelector('${EA1} [data-bg-toggle]').click()`);
check((await until(`!!document.querySelector('${EA1} li.said')`)) && (await js(`document.documentElement.scrollWidth === 390`)), "its steps open there, and fit the screen");
check(await js(`(async () => { window.scrollTo(0, 99999); await new Promise((r) => setTimeout(r, 300)); const top = document.querySelector('[data-sub-tabs]').getBoundingClientRect().top; return scrollY > 0 ? top >= 59 : true; })()`), "they stay under the top bar as the page scrolls");
await shot(process.env.SHOT_PHONE, true);
await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

/* ---------- on the feed ---------- */

// egret's card has the same tabs, over its messages and its box, and none of piper's messages among its own.
const ecard = `[data-thread="${EGRET}"]`;
// (egret is past the feed's first cards: scrolling down loads more.)
await load(`/`, `!!document.querySelector('[data-thread]')`);
for (let i = 0; i < 20 && !(await js(`!!document.querySelector('${ecard}')`)); i++) {
  await js(`window.scrollTo(0, document.documentElement.scrollHeight)`);
  await sleep(400);
}
check(await until(`!!document.querySelector('${ecard} [data-sub-tab="${PIPER}"]')`), "on the feed, egret's card has piper's tab");
check((await tabs(ecard)) === `own,${PIPER}` && (await on(ecard)) === PIPER, `after its own, open, as piper spoke last (${await tabs(ecard)}, on ${await on(ecard)})`);
await pick("", ecard);
check((await tasks(ecard)) === "w:ea1" && (await js(`(() => { const t = document.querySelector('${ecard} [data-bg]'); const m = [...document.querySelectorAll('${ecard} .comments [data-msg]')].at(-1); return !!(m.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING) && !!(t.compareDocumentPosition(document.querySelector('${ecard} form[data-comment]')) & Node.DOCUMENT_POSITION_FOLLOWING); })()`)), "with its subagent a row between its last message and its box");
check(await js(`[...document.querySelectorAll('${ecard} .comments [data-msg]')].every((m) => !/CONCURRENTLY|orders index migration/.test(m.innerText))`), "with none of piper's messages among its own");
await pick(PIPER, ecard);
check((await until(`[...document.querySelectorAll('${ecard} ${pane(PIPER)} [data-msg]')].some((m) => m.innerText.includes('Split it into its own migration'))`)) && (await until(`!!document.querySelector('${ecard} ${gbox}')`)) && (await js(`document.querySelectorAll('${ecard} form[data-comment]').length === 1`)), "a click shows piper's messages and box in the card, in place of egret's");
check((await js<string>(`location.hash`)).replace("#", "") === "/", "and stays on the feed");
check((await acts(ecard)) === "Watch,Archive subthread" && !(await has(`${ecard} .post-text`, ABOUT)), `the card's buttons are piper's now (${await acts(ecard)})`);
await pick("", ecard);
check((await acts(ecard)) === "Pin,Watch,Hide,Archive" && (await below(".post-text", ecard)) && (await below(".post-acts", ecard)) && !(await below(".post-title", ecard)), `and egret's, with what it's about, under its own tab (${await acts(ecard)})`);
await pick(PIPER, ecard);
await shot(process.env.SHOT_FEED);
// One that has nothing new has no tab on the card: it's on egret's page.
for (const n of [1, 2, 3, 4]) await api("/api/procs/demo-egret/messages", { from: "agent", text: `Ledger part ${n} is checked.`, at: at(-n) });
await load(`/`, `!!document.querySelector('[data-thread]')`);
for (let i = 0; i < 20 && !(await js(`!!document.querySelector('${ecard}')`)); i++) {
  await js(`window.scrollTo(0, document.documentElement.scrollHeight)`);
  await sleep(400);
}
check(await until(`!!document.querySelector('${ecard} ${EA1}') && !document.querySelector('${ecard} [data-sub-tab]')`), `once egret has said more, the card keeps the row of the one that runs, and no tab of one you've read (${await tabs(ecard)})`);
// A later message in another tab: the card stays while you can see it, and has gone there when you're back, but not with
// something unsent in the box it shows.
const said = (text: string) => api("/api/procs/demo-piper/messages", { from: "agent", text });
const seeCard = async () => {
  await js(`document.querySelector('${ecard}').scrollIntoView({ block: 'center' })`);
  await sleep(500);
};
const leaveCard = async () => {
  await js(`document.activeElement?.blur(); window.scrollTo(0, 0)`);
  await until(`document.querySelector('${ecard}').getBoundingClientRect().top > innerHeight`);
  await sleep(500);
};
await seeCard();
await said("The index is built on staging.");
check(await until(`!!document.querySelector('${ecard} [data-sub-tab="${PIPER}"]')`), "piper says something with egret's card on screen, and has a tab there");
await sleep(500);
check((await on(ecard)) === "own", `but the card stays on what you're reading (${await on(ecard)})`);
await leaveCard();
check((await on(ecard)) === PIPER, `and is on piper's once the card is below the screen (${await on(ecard)})`);
await seeCard();
await pick("", ecard);
await leaveCard();
check((await on(ecard)) === "own", `one you picked stays while nothing new comes (${await on(ecard)})`);
await seeCard();
await click(`${ecard} form[data-comment="${EGRET}"] ab-box`);
await cdp("Input.insertText", { text: "Hold the" });
await leaveCard();
await said("Production is next.");
await sleep(1500);
check((await on(ecard)) === "own" && (await text(`${ecard} form[data-comment="${EGRET}"] ab-box`)).trim() === "Hold the", `a card with something unsent stays on that (${await on(ecard)})`);
await seeCard();
await click(`${ecard} form[data-comment="${EGRET}"] ab-box`);
await js(`document.execCommand('selectAll')`);
for (const type of ["keyDown", "keyUp"]) await cdp("Input.dispatchKeyEvent", { type, key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
await leaveCard();
check((await on(ecard)) === PIPER, `and goes to the latest once that's gone (${await on(ecard)})`);
// egret has the last word again, and piper's is read, as before.
await js(`fetch('/api/threads/${PIPER}/read', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then((r) => r.ok)`);
await sleep(1100);
await api("/api/procs/demo-egret/messages", { from: "agent", text: "Ledger part 5 is checked." });

/* ---------- in the Workbench, and in a page's threads column ---------- */

await js(`localStorage.setItem('agentbook.feedView', 'workbench')`);
const WB = ".wb-mid";
check(await load(`/?open=${EGRET}`, `document.querySelectorAll('${WB} [data-sub-tab]').length === 2 && !!document.querySelector('${WB} .wb-etabs [data-sub-tab="${PIPER}"]') && !document.querySelector('${WB} .stabs')`), "in the Workbench, egret has its tabs, among the editor's after its own");
check((await tasks(`${WB} .wb-chat`)) === "w:ea1" && (await js(`(() => { const t = document.querySelector('${WB} [data-bg]').getBoundingClientRect(); const c = document.querySelector('${WB} .wb-chat').getBoundingClientRect(); return t.bottom <= c.bottom && t.top >= c.top; })()`)), "and its subagent at the end of the messages, in view");
await pick(PIPER, WB);
check((await until(`!!document.querySelector('${WB} .wb-chat ${pane(PIPER)} [data-msg]')`)) && (await until(`!!document.querySelector('${WB} .wb-reply ${gbox}')`)) && (await js(`document.querySelector('${WB} .wb-etab.is-on')?.dataset.ed === 's:${EGRET}|${PIPER}'`)), "piper's shows its conversation in its tab, and its box is the one at the bottom");
check(await js(`document.querySelector('${WB} [data-sub-tabs]').getBoundingClientRect().bottom <= document.querySelector('${WB} .wb-chat').getBoundingClientRect().top + 1`), "with the tabs over what scrolls");
await js(`localStorage.removeItem('agentbook.feedView')`);

// Open in a page's threads column, a thread has them too: quail's side thread ibis (quail is on Reliability: platform),
// and egret's guest piper once egret is on it.
const BAR = ".pg-bar";
const RELIABILITY = await js<string>(pageCalled("Reliability: platform"));
check(await load(`/pages/${RELIABILITY}/threads/${QUAIL}`, `!!document.querySelector('${BAR} [data-sub-tab="${IBIS}"]')`), "in a page's threads column, quail has ibis's tab");
check(await js(`[...document.querySelectorAll('${BAR} [data-msg]')].length > 0 && [...document.querySelectorAll('${BAR} [data-msg]')].every((m) => !m.innerText.includes('Check whether marked is safe'))`), "and what you sent on the side isn't among quail's messages");
await pick(IBIS, BAR);
check((await until(`[...document.querySelectorAll('${BAR} ${pane(IBIS)} [data-msg]')].some((m) => m.innerText.includes('Does DOMPurify keep'))`)) && (await until(`!!document.querySelector('${BAR} .bar-reply ${box}')`)), "its tab has its messages, and its box at the foot");
check(await js(`fetch('/api/pages/${RELIABILITY}/threads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ post: '${EGRET}' }) }).then((r) => r.ok)`), "egret goes on the page");
check(await load(`/pages/${RELIABILITY}/threads/${EGRET}`, `!!document.querySelector('${BAR} [data-sub-tab="${PIPER}"]')`), "there, egret has piper's tab");
check(await js(`[...document.querySelectorAll('${BAR} [data-msg]')].every((m) => !/CONCURRENTLY|orders index migration|Split it into its own migration/.test(m.innerText))`), "and none of piper's messages among egret's");
check((await tasks(BAR)) === "w:ea1", "with its subagent at their end");
await pick(PIPER, BAR);
await pick("", BAR);
check(await until(`(() => { const t = document.querySelector('${BAR} [data-bg]').getBoundingClientRect(); const c = document.querySelector('${BAR} [data-bar-body]').getBoundingClientRect(); return t.bottom <= c.bottom + 1 && t.top >= c.top; })()`), "in view as egret's own tab opens again");
await shot(process.env.SHOT_BAR);

/* ---------- a subagent that ends while you're on its thread ---------- */

// Open, it stays open: as a line where it ended now, with its steps under it, and no row at the end. What egret says
// after goes below that.
check(await load(`/threads/${EGRET}`, `!!document.querySelector('${EA1}')`), "egret's page, with one subagent running");
await click(`${EA1} [data-bg-toggle]`);
check(await until(`!!document.querySelector('${EA1} li.said')`), "its row open");
fs.appendFileSync(path.join(HOME, "egret.jsonl"), `${JSON.stringify({ type: "user", timestamp: at(0), message: { content: '<task-notification>\n<task-id>a7c1</task-id>\n<tool-use-id>ea1</tool-use-id>\n<status>completed</status>\n<summary>Agent "Find N+1 queries in core-api" finished</summary>\n</task-notification>' } })}\n`);
check(await until(`!!document.querySelector('#convo [data-sub-line="w:ea1"]') && !document.querySelector('[data-bg]')`, 20e3), "it ends: it's a line in the conversation, and no row at the end");
check(await until(`(document.querySelector('${ended("w:ea1")} li.said')?.innerText || '').includes('50 orders, 51 queries')`), "with the steps you were reading still open under it");
await click('[data-sub-line="w:ea1"]');
await sleep(1100);
await api("/api/procs/demo-egret/messages", { from: "agent", text: "One query per order: fixed." , at: at(-6) });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('One query per order'))`), "egret says what came of it");
check((await rows()).includes("w:ea1 |") && (await rows()).endsWith("| One query per order"), `under its line (${await rows()})`);

/* ---------- a command it left running, and a subthread's own ---------- */

// egret's terminal is open, with a dev server it left running, whose output this machine has where Claude Code keeps it,
// and a command whose output it hasn't. Both are rows; the first opens to what it printed, the other has nothing to open.
const OUTS = path.join(os.tmpdir(), `claude-${process.getuid?.() ?? ""}`, path.basename(HOME));
process.on("exit", () => fs.rmSync(OUTS, { recursive: true, force: true }));
fs.mkdirSync(path.join(OUTS, EGRET, "tasks"), { recursive: true });
fs.writeFileSync(path.join(OUTS, EGRET, "tasks", "bdev1.output"), "listening on :3000\n");
const AGENTS = path.join(HOME, "fake-claude", "agents.json");
fs.writeFileSync(AGENTS, JSON.stringify([...JSON.parse(fs.readFileSync(AGENTS, "utf8")), { id: "egret-00", sessionId: EGRET, kind: "interactive", state: "working", status: "idle", pid: 5005, cwd: platform }]));
const inBg = (id: string, name: string, input: object, result: object) => [
  { type: "assistant", timestamp: at(20), message: { content: [{ type: "tool_use", id, name, input: { ...input, run_in_background: true } }] } },
  { type: "user", timestamp: at(19), message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] }, toolUseResult: result },
];
const left = [...inBg("bg1", "Bash", { command: "npm run dev", description: "Run core-api locally" }, { backgroundTaskId: "bdev1" }), ...inBg("bg2", "Bash", { command: "gh run watch", description: "Wait for the CI run" }, { backgroundTaskId: "bwait2" })];
fs.appendFileSync(path.join(HOME, "egret.jsonl"), left.map((e) => JSON.stringify(e)).join("\n") + "\n");
await api("/api/procs/demo-egret/status", { state: "working", turn: "start" });
await api("/api/procs/demo-egret/status", { state: "idle", turn: "end" });
check(await until(`document.querySelectorAll('[data-bg-task]').length === 2`, 30e3), `two commands egret left running are a row each (${await tasks()})`);
check(!!(await js(`!document.querySelector('${task("g:bwait2")} button')`)) && (await text(task("g:bwait2"))).includes("Wait for the CI run"), "one with no output to read has nothing to open, nor Stop");
await click(`${task("g:bdev1")} [data-bg-toggle]`);
check((await until(`document.querySelector('${task("g:bdev1")} pre')?.innerText.includes('listening on :3000')`)) && (await js(`!!document.querySelector('${task("g:bdev1")} [data-sub-stop]')`)), "the other opens to what it printed, with Stop");
// piper's own, which it started: at the end of piper's conversation, in its tab, and not in egret's.
fs.appendFileSync(tfile, inBg("pa1", "Agent", { description: "Time the migration on a copy", prompt: "Time it" }, { isAsync: true, status: "async_launched", agentId: "p7c1" }).map((e) => JSON.stringify(e)).join("\n") + "\n");
await api("/api/procs/demo-piper/status", { state: "working", turn: "start" });
await api("/api/procs/demo-piper/status", { state: "idle", turn: "end" });
await pick(PIPER);
check(await until(`[...document.querySelectorAll('${pane(PIPER)} [data-bg-task]')].map((t) => t.innerText).join().includes('Time the migration on a copy') && document.querySelectorAll('[data-bg-task]').length === 1`, 20e3), `a subagent of piper's is a row in piper's tab (${await text(`${pane(PIPER)} [data-bg]`)})`);
await pick("");
check((await tasks()).split(",").sort().join() === "g:bdev1,g:bwait2", "not among egret's");

/* ---------- one you archive while you're on its parent ---------- */

// quail's side thread ibis, the only one it has, archived: its tab stays, greyed, and a line says where that was, with what
// quail says after below it. Brought back, its tab is as it was. The same in a page's threads column and on the feed's card.
const flag = (id: string, archived: boolean) => js<boolean>(`fetch('/api/sessions/${id}/flag', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archived: ${archived} }) }).then((r) => r.ok)`);
check(await load(`/threads/${QUAIL}`, `!!document.querySelector('[data-sub-tab="${IBIS}"]')`), "quail's page, with ibis's tab");
await pick(IBIS);
check((await click(`[data-sub-acts="${IBIS}"] [data-flag="archived"]`)) && (await until(`!!document.querySelector('[data-sub-tab=""][aria-selected="true"]')`)), "Archive in ibis's tab goes back to quail's own");
check(await until(`fetch('/api/q/thread/${IBIS}?n=1').then((r) => r.json()).then((q) => !!q.records[q.thread].archived)`), "ibis is archived");
check((await until(`!!document.querySelector('[data-sub-tab="${IBIS}"].is-archived') && !!document.querySelector('#convo [data-sub-line="${IBIS}"]')`)) && (await tabs()) === `own,${IBIS}`, `its tab stays, greyed, with no other subthread there, and it's a line in the conversation (${await tabs()})`);
await pick(IBIS);
check((await on()) === IBIS && (await until(`!!document.querySelector('${pane(IBIS)} [data-msg]')`)) && (await acts(".post--full")) === "Watch,Unarchive subthread", `a click on it opens ibis, with Unarchive subthread (${await acts(".post--full")})`);
await pick("");
check((await text(`#convo [data-sub-line="${IBIS}"]`)).startsWith("Side thread archived: ") && (await text(`[data-subs-card] [data-sub="${IBIS}"] .sr-m`)).startsWith("Archived ·"), `which says so, as its row in the side column does (${await text(`#convo [data-sub-line="${IBIS}"]`)})`);
await sleep(1100);
await api("/api/procs/demo-quail/messages", { from: "agent", text: "DOMPurify is in now." });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('DOMPurify is in now'))`), "quail says something after");
const under = `${IBIS} | DOMPurify is in now`;
check((await rows()).includes(under), `under its line, which stays where it was archived (${await rows()})`);
check((await load(`/threads/${QUAIL}`, `!!document.querySelector('#convo [data-sub-line="${IBIS}"]')`)) && (await rows()).includes(under), "opened again too");
check(await load(`/pages/${RELIABILITY}/threads/${QUAIL}`, `!!document.querySelector('${BAR} [data-sub-line="${IBIS}"]')`), "in a page's threads column, it's a line too");
check((await tabs(BAR)) === `own,${IBIS}` && (await js(`!!document.querySelector('${BAR} [data-sub-tab="${IBIS}"].is-archived')`)), `with its greyed tab (${await tabs(BAR)})`);
check(await js(`(() => { const line = document.querySelector('${BAR} [data-sub-line="${IBIS}"]'); const said = [...document.querySelectorAll('${BAR} [data-msg]')].find((m) => m.innerText.includes('DOMPurify is in now')); return !!said && !!(line.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING); })()`), "where it was archived there too");
// The feed, read anew: the server sends the row of one archived since the card's oldest message.
const qcard = `[data-thread="${QUAIL}"]`;
await load("/", `!!document.querySelector('[data-thread]')`);
for (let i = 0; i < 20 && !(await js(`!!document.querySelector('${qcard}')`)); i++) {
  await js(`window.scrollTo(0, document.documentElement.scrollHeight)`);
  await sleep(400);
}
check(await until(`!!document.querySelector('${qcard} [data-sub-tab="${IBIS}"].is-archived')`), `and on the feed's card (${await tabs(qcard)})`);
await pick(IBIS, qcard);
check((await on(qcard)) === IBIS && (await until(`!!document.querySelector('${qcard} ${pane(IBIS)} [data-msg]')`)), "where it opens too");
check((await load(`/threads/${QUAIL}`, `!!document.querySelector('#convo [data-sub-line="${IBIS}"]')`)) && (await click(`#convo [data-sub-line="${IBIS}"]`)) && (await until(`!!document.querySelector('[data-sub-tab="${IBIS}"][aria-selected="true"]')`)), "a click on its line opens it in a tab");
const look = (id: string) => js<string>(`(() => { const t = document.querySelector('[data-sub-tab="${id}"]'); return getComputedStyle(t).color + " " + getComputedStyle(t.querySelector('.av')).opacity; })()`);
await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
const [greyed, plain] = [await look(IBIS), await look("")];
check((await js(`!!document.querySelector('[data-sub-tab="${IBIS}"].is-archived[title$="· Archived"]') && !document.querySelector('[data-sub-tab="${IBIS}"] svg.i') && !document.querySelector('[data-sub-tab=""].is-archived')`)) && greyed !== plain && greyed.endsWith(" 0.6"), `greyed, as it's archived, with no icon; quail's own isn't (${greyed}; ${plain})`);
await shot(process.env.SHOT_ARCHIVED);
await shot(process.env.SHOT_ARCHIVED_PHONE, true);
check(await flag(IBIS, false), "ibis is brought back");
check(await until(`!!document.querySelector('[data-sub-tab="${IBIS}"]:not(.is-archived)') && !document.querySelector('[data-sub-tab="${IBIS}"][title$="· Archived"]') && !document.querySelector('#convo [data-sub-line="${IBIS}"]')`), "and has its tab as it was, and no line");

/* ---------- a reply box: Enter sends on a computer, and is a new line on a phone ---------- */

const rbox = `form[data-comment="${EGRET}"] ab-box`;
const boxValue = () => js<string>(`document.querySelector(${JSON.stringify(rbox)}).value`);
check(await load(`/threads/${EGRET}?tab=${EGRET}`, `!!document.querySelector(${JSON.stringify(rbox)})`), "egret has its reply box");
await click(rbox);
await cdp("Input.insertText", { text: "Check the index first" });
await enter();
check(await until(`!document.querySelector(${JSON.stringify(rbox)}).value`), "on a computer, Enter sends it");
// A finger for a pointer, as a phone's: (pointer: coarse).
await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
check(await js(`matchMedia("(pointer: coarse)").matches`), "touch, as a phone has it");
await click(rbox);
await cdp("Input.insertText", { text: "Check the index first" });
await enter();
await cdp("Input.insertText", { text: "then run it" });
await sleep(400);
check((await boxValue()) === "Check the index first\nthen run it", "on a phone, Enter is a new line, and doesn't send it");
await click(`form[data-comment="${EGRET}"] button[type="submit"]`);
check(await until(`!document.querySelector(${JSON.stringify(rbox)}).value`), "and its Send button sends it");
await cdp("Emulation.setTouchEmulationEnabled", { enabled: false });

/* ---------- one you send on the side while you're on its parent ---------- */

// Under what you sent, a line says how its start goes, without your words again. Once it's up, it has a tab, and what you
// sent is in it, with the page left as it is: nothing reads the thread again.
const DUNNOCK = "dunnock-0000-4000-8000-demo-dunnock";
const SIDE = "Is there a newer version of marked, or a faster one?";
fs.writeFileSync(path.join(HOME, "fake-claude", "next.txt"), DUNNOCK);
check(await load(`/threads/${QUAIL}`, `!!document.querySelector('[data-sub-tab="${IBIS}"]')`), "quail's page again");
const rereads = () => js<number>(`performance.getEntriesByType('resource').filter((e) => /\\/api\\/q\\/thread\\/${QUAIL}\\?(.*&)?n=1(&|$)/.test(e.name)).length`);
check(await js(`fetch('/api/sessions/${QUAIL}/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: ${JSON.stringify(SIDE)}, side: true }) }).then((r) => r.ok)`), "sent on the side, with the page open");
const sideMark = `[...document.querySelectorAll('#convo [data-msg]')].find((m) => m.innerText.includes(${JSON.stringify(SIDE)}))?.querySelector('[data-sub-mark]')`;
check(await until(`!!${sideMark}`), "a line under it says how its start goes");
const markText = await js<string>(`${sideMark}?.innerText || ""`);
check(/Starting/.test(markText) && !markText.includes("marked"), `"Starting", not what you sent again (${markText.replace(/\s+/g, " ")})`);
await shot(process.env.SHOT_STARTING, true);
await api("/api/hello", { proc: "demo-dunnock", label: "dunnock", agent: "Claude", session_id: DUNNOCK, cwd: platform, root: platform, host: "orchard", pid: 1011 });
await api("/api/procs/demo-dunnock/messages", { from: "human", via: "terminal", text: SIDE });
await api("/api/procs/demo-dunnock/status", { state: "working", turn: "start" });
check(await until(`!!document.querySelector('[data-sub-tab="${DUNNOCK}"]')`), "once it's up, its tab shows, with the page still open");
check((await on()) === "own" && (await js(`!${sideMark} && [...document.querySelectorAll('#convo [data-msg]')].every((m) => !m.innerText.includes(${JSON.stringify(SIDE)}))`)), "in place of what you sent and its line");
await pick(DUNNOCK);
const side = pane(DUNNOCK);
check(await until(`[...document.querySelectorAll('${side} [data-msg]')].some((m) => m.innerText.includes(${JSON.stringify(SIDE)}))`), "which starts it, in its tab");

// Its replies reach the page as they come too: Bring back with the first, and what it brings is the latest.
check(await js(`!document.querySelector('${side} [data-side-back]')`), "no Bring back before it has replied");
await api("/api/procs/demo-dunnock/messages", { from: "agent", text: "marked 16 is the newest." });
check(await until(`!!document.querySelector('${side} [data-side-back="${DUNNOCK}"]')`), "Bring back shows with its first reply, with the page still open");
await api("/api/procs/demo-dunnock/messages", { from: "agent", text: "And markdown-it is no faster." });
await api("/api/procs/demo-dunnock/status", { state: "idle", turn: "end" });
check(await until(`[...document.querySelectorAll('${side} [data-msg]')].some((m) => m.innerText.includes('markdown-it is no faster'))`), "and its latest reply");
await shot(process.env.SHOT_BACK, true);
await sleep(500);
await click(`${side} [data-side-back]`);
const n = await rereads();
check(n >= 2 && n <= 5, `the page read its side threads again as this one spoke, not over and over (${n} times)`);
let brought2 = "";
for (let i = 0; i < 50 && !brought2; i++) {
  await sleep(200);
  const q = await js<Json>(`fetch('/api/q/thread/${QUAIL}?n=10').then((r) => r.json())`);
  brought2 = q?.messages?.map((k: string) => q.records[k]?.text || "").find((t: string) => t.startsWith("From my side thread")) || "";
}
check(brought2.includes("markdown-it is no faster") && !brought2.includes("marked 16"), `which Bring back sends quail, not the one before (${brought2.slice(-40)})`);

/* ---------- a subthread from a subthread's tab ---------- */

// ibis is neither the open thread nor on the feed, so the page has only its row: its box's New subthread still starts one.
const FROM_TAB = "Is DOMPurify enough on its own?";
fs.writeFileSync(path.join(HOME, "fake-claude", "next.txt"), "whinchat-0000-4000-8000-demo-whinchat");
check(await load(`/threads/${QUAIL}`, `!!document.querySelector('[data-sub-tab="${IBIS}"]')`), "quail's page once more");
await pick(IBIS);
check(await until(`!!document.querySelector(${JSON.stringify(box)})`), "ibis's tab has its box");
await click(box);
await cdp("Input.insertText", { text: FROM_TAB });
await click(`form[data-comment="${IBIS}"] [data-send-menu]`);
check(await click(`form[data-comment="${IBIS}"] .q-menu [data-how="side"]`), "whose menu has New subthread");
check(await until(`document.querySelector(${JSON.stringify(box)})?.value === ""`), "which sends what you wrote");
const onSide = () => js<boolean>(`fetch('/api/q/thread/${IBIS}?n=10').then((r) => r.json()).then((q) => q.messages.some((k) => q.records[k]?.text === ${JSON.stringify(FROM_TAB)} && q.records[k]?.via === 'side'))`);
let fromTab = false;
for (let i = 0; i < 50 && !fromTab; i++) {
  await sleep(200);
  fromTab = await onSide();
}
check(fromTab, "on the side, from ibis");

/* ---------- a subthread's own page ---------- */

// It has the tabs of the thread it's under, its own open. Each of the others is a link to that thread's own page.
const WHINCHAT = "whinchat-0000-4000-8000-demo-whinchat";
const QT = `[data-sub-tabs="${QUAIL}"]`;
check(await load(`/threads/${IBIS}`, `!!document.querySelector('${QT}')`), "ibis's own page has quail's tabs");
check((await tabs(QT)) === `own,${DUNNOCK},${IBIS}` && (await on(QT)) === IBIS, `quail's own, then dunnock and ibis, with ibis's open (${await tabs(QT)}; ${await on(QT)})`);
check((await text(`${QT} [data-sub-tab=""]`)).includes("quail") && (await js(`!!document.querySelector('#convo') && !document.querySelector('[data-sub-pane]')`)) && (await acts(".post--full")) === "Pin,Hide,Archive subthread", "over ibis's own conversation, whole, with its page's buttons");
check((await until(`!!document.querySelector(${JSON.stringify(box)})`)) && (await js(`document.querySelectorAll('form[data-comment]').length === 1`)), "and its box");
check(await js(`(async () => { window.scrollTo(0, 99999); await new Promise((r) => setTimeout(r, 300)); const top = document.querySelector('${QT}').getBoundingClientRect().top; return scrollY > 0 ? top >= 59 : true; })()`), "they stay under the top bar as the page scrolls");
await shot(process.env.SHOT_OWN);
await shot(process.env.SHOT_OWN_PHONE, true);
await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
check(await until(`(() => { const mid = [...document.querySelectorAll('.post--full .post-acts--opts button')].map((b) => b.getBoundingClientRect()).map((r) => r.top + r.height / 2); return mid.length > 3 && Math.max(...mid) - Math.min(...mid) < 8; })()`), "on a phone, Archive subthread and the conversation's switches are on one line");
await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await click(`${QT} [data-sub-tab="${DUNNOCK}"]`);
check((await until(`location.hash.startsWith('#/threads/${DUNNOCK}?') && !!document.querySelector('form[data-comment="${DUNNOCK}"]')`)) && (await until(`document.querySelector('${QT} [aria-selected="true"]')?.dataset.subTab === '${DUNNOCK}'`)), "a click on dunnock's goes to dunnock's page, with its tab open there");
await click(`${QT} [data-sub-tab=""]`);
check((await until(`location.hash.startsWith('#/threads/${QUAIL}?') && !!document.querySelector('form[data-comment="${QUAIL}"]')`)) && (await on()) === "own", "and on quail's to quail's, on its own tab");

// Subthreads are one level: whinchat, which you started from ibis, a subthread itself, is quail's as ibis is. ibis's page
// has quail's tabs alone, with whinchat's among them, and what you sent stays in ibis's conversation, with a link to it.
await api("/api/hello", { proc: "demo-whinchat", label: "whinchat", agent: "Claude", session_id: WHINCHAT, cwd: platform, root: platform, host: "orchard", pid: 1012 });
await api("/api/procs/demo-whinchat/messages", { from: "human", via: "terminal", text: FROM_TAB });
await api("/api/procs/demo-whinchat/messages", { from: "agent", text: "Yes, on its own." });
await api("/api/procs/demo-whinchat/status", { state: "idle", turn: "end" });
const oneRow = () => js<boolean>(`document.querySelectorAll('[data-sub-tabs]').length === 1`);
const THREE = `own,${WHINCHAT},${DUNNOCK},${IBIS}`;
check((await load(`/threads/${IBIS}`, `!!document.querySelector('${QT} [data-sub-tab="${WHINCHAT}"]')`)) && (await tabs(QT)) === THREE && (await on(QT)) === IBIS && (await oneRow()), `whinchat, started from ibis, has its tab among quail's on ibis's page, in the one row there (${await tabs()})`);
await js(`document.querySelector('[data-convo-all]')?.click()`);
check((await until(`document.querySelector('[data-sub-above="${WHINCHAT}"]')?.getAttribute('href')?.startsWith('#/threads/${WHINCHAT}')`)) && (await js(`document.querySelector('[data-sub-above="${WHINCHAT}"]').closest('[data-msg]')?.innerText.includes(${JSON.stringify(FROM_TAB)})`)), "what you sent is in ibis's conversation, with a link to whinchat under it");
await shot(process.env.SHOT_OWN_ONE);
await click(`${QT} [data-sub-tab="${WHINCHAT}"]`);
check((await until(`location.hash.startsWith('#/threads/${WHINCHAT}?') && !!document.querySelector('form[data-comment="${WHINCHAT}"]')`)) && (await until(`document.querySelector('${QT} [aria-selected="true"]')?.dataset.subTab === '${WHINCHAT}'`)) && (await tabs(QT)) === THREE && (await oneRow()), "whinchat's page has the same row, its own open");
check(await until(`[...document.querySelectorAll('.chip--from')].some((c) => c.innerText.trim() === 'subthread of Claude quail')`), `and says it's a subthread of quail, not of ibis (${await text('.chip--from')})`);
check((await load(`/threads/${QUAIL}`, `!!document.querySelector('${QT} [data-sub-tab="${WHINCHAT}"]')`)) && (await tabs(QT)) === THREE, `and so has quail's (${await tabs(QT)})`);
await pick(WHINCHAT, QT);
check(await until(`[...document.querySelectorAll('${pane(WHINCHAT)} [data-msg]')].some((m) => m.innerText.includes('Yes, on its own'))`), "where it opens in place, with its messages");
// Its reply goes back to ibis, whose conversation it went on from, not to quail.
await click(`${pane(WHINCHAT)} [data-side-back]`);
const heardBack = async (id: string) => {
  const q = await js<Json>(`fetch('/api/q/thread/${id}?n=20').then((r) => r.json())`);
  return q?.messages?.map((k: string) => q.records[k]?.text || "").find((t: string) => t.includes("Yes, on its own")) || "";
};
let toIbis = "";
for (let i = 0; i < 50 && !toIbis; i++) {
  await sleep(200);
  toIbis = await heardBack(IBIS);
}
check(/^From my side thread Claude whinchat.*, which went on from this conversation:/.test(toIbis) && !(await heardBack(QUAIL)), `Bring back there sends its reply to ibis, which started it, not quail (${toIbis.slice(0, 120)})`);

// An agent brought into ibis is a subthread of quail's too, from its start.
const BRAMBLING = "brambling-0000-4000-8000-demo-brambling";
fs.writeFileSync(path.join(HOME, "fake-claude", "next.txt"), BRAMBLING);
check(await load(`/threads/${IBIS}`, `!!document.querySelector('${QT}')`), "ibis's page again");
const brought3 = await js<Json>(`(async () => { const { records } = await fetch('/api/q/side').then((r) => r.json()); const agent = records['thread:${IBIS}'].agent; const r = await fetch('/api/sessions/${IBIS}/guests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent, text: 'Check the sanitizer' }) }); return { status: r.status }; })()`);
check(brought3?.status === 200 && (await until(`document.querySelectorAll('${QT} [data-sub-tab]').length === 5`)) && (await oneRow()), `an agent brought into ibis has a tab in quail's row as it starts (${await tabs()})`);
await api("/api/hello", { proc: "demo-brambling", label: "brambling", agent: "Claude", session_id: BRAMBLING, cwd: platform, root: platform, host: "orchard", pid: 1013 });
check((await until(`!!document.querySelector('${QT} a[data-sub-tab="${BRAMBLING}"]')`)) && (await js(`document.querySelectorAll('${QT} [data-sub-tab]').length === 5`)), `then its thread's (${await tabs()})`);
check(await flag(BRAMBLING, true), "it's archived");

// One archived longer ago than quail's card shows, which the page has no row of but what this one's brings.
check(await flag(IBIS, true), "ibis is archived again");
await sleep(1100);
check(await js(`fetch('/api/q/thread/${WHINCHAT}?n=1').then((r) => r.json()).then((q) => !q.records[q.thread].archived)`), "and not whinchat, beside it now");
for (const n of [1, 2, 3, 4, 5, 6, 7]) await api("/api/procs/demo-quail/messages", { from: "agent", text: `Frame ${n} is clean.` });
check((await load(`/threads/${DUNNOCK}`, `!!document.querySelector('${QT}')`)) && (await until(`!!document.querySelector('${QT} [data-sub-tab="${IBIS}"].is-archived')`)) && (await tabs(QT)) === `own,${WHINCHAT},${DUNNOCK},${IBIS},${BRAMBLING}`, `dunnock's page has its tab, greyed, after those that go on (${await tabs(QT)})`);
check((await load(`/threads/${IBIS}`, `!!document.querySelector('${QT}')`)) && (await on(QT)) === IBIS, "and ibis's own page has the tabs still");
await flag(IBIS, false);

// An agent you bring in from a guest's page joins the thread the guest is in: its tab shows as it starts, and goes to
// the parent's page, open on it, since it has no page yet.
const ET = `[data-sub-tabs="${EGRET}"]`;
check((await load(`/threads/${PIPER}`, `!!document.querySelector('${ET}')`)) && (await tabs(ET)) === `own,${PIPER}` && (await on(ET)) === PIPER, `piper's page has egret's tabs (${await tabs(ET)})`);
check(await until(`(document.querySelector(${JSON.stringify(gbox)})?.dataset.ph || "").includes("piper")`), "and its box says it writes to piper");
fs.writeFileSync(path.join(HOME, "fake-claude", "next.txt"), "siskin-0000-4000-8000-demo-siskin");
await click(gbox);
await cdp("Input.insertText", { text: "@Claude rebase it" });
await js(`document.querySelector('form[data-comment="${PIPER}"] button[type="submit"]').click()`);
check(await until(`document.querySelectorAll('${ET} [data-sub-tab]').length === 3`), `an agent @-ed there has a tab as it starts (${await tabs(ET)})`);
await shot(process.env.SHOT_OWN_GUEST);
const coming = (await tabs(ET)).split(",").find((t) => t !== "own" && t !== PIPER) || "";
await click(`${ET} [data-sub-tab="${coming}"]`);
check((await until(`location.hash.startsWith('#/threads/${EGRET}?') && !!document.querySelector('[data-sub-pane="${coming}"]')`)) && (await on()) === coming, `which opens on egret's page (${await js(`location.hash`)})`);
check((await load(`/threads/${EGRET}`, `!!document.querySelector('[data-sub-tabs="${EGRET}"]')`)) && (await js(`document.querySelectorAll('[data-sub-tabs]').length === 1 && !document.querySelector('a[data-sub-tab]')`)), "a thread that's under no other has only its own tabs");

/* ---------- the files a subthread hands over ---------- */

// They show in its tab as on its own page: all in its reply, the pictures and then the file, though each was a message of
// its own before that. Its row has only how many files it has: their names are in its record (SubPane.tsx).
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const hands = (name: string, content_base64: string) => api("/api/procs/demo-piper/files", { name, content_base64 });
await hands("0043_orders_index.sql", Buffer.from("create index concurrently on orders (user_id);\n").toString("base64"));
for (const n of [1, 2, 3, 4, 5]) await hands(`plan-${n}.png`, PNG);
await api("/api/procs/demo-piper/messages", { from: "agent", text: "The migration, and the five plans I compared." });
const HANDED = "plan-1.png,plan-2.png,plan-3.png,plan-4.png,plan-5.png,0043_orders_index.sql in the five plans I compared";
const filesIn = (root: string) => `[...document.querySelectorAll('${root} ${pane(PIPER)} [data-msg]')].slice(-1).map((m) => [...m.querySelectorAll('[data-file]')].map((f) => f.dataset.name).join() + ' in ' + (/the five plans I compared/.exec(m.innerText) || ['nothing said'])[0]).join()`;
const showsFiles = async (root: string, where: string) => {
  await pick(PIPER, root);
  check((await until(`${filesIn(root)} === ${JSON.stringify(HANDED)}`)) && !(await has(`${root} ${pane(PIPER)} [data-msg]`, "Sent a file")), `${where} (${(await js<string>(filesIn(root))).replace(/\s+/g, " ")})`);
};
await load(`/`, `!!document.querySelector('[data-thread]')`);
for (let i = 0; i < 20 && !(await js(`!!document.querySelector('${ecard}')`)); i++) {
  await js(`window.scrollTo(0, document.documentElement.scrollHeight)`);
  await sleep(400);
}
await until(`!!document.querySelector('${ecard} [data-sub-tab="${PIPER}"]')`);
await showsFiles(ecard, "the file and the five pictures piper hands over show in its tab on the feed's card");
await load(`/threads/${EGRET}`, `!!document.querySelector('[data-sub-tab="${PIPER}"]')`);
await showsFiles("", "on egret's page");
await shot(process.env.SHOT_FILES);
await js(`localStorage.setItem('agentbook.feedView', 'workbench')`);
await load(`/?open=${EGRET}`, `!!document.querySelector('${WB} [data-sub-tab="${PIPER}"]')`);
await showsFiles(WB, "in the Workbench");
await js(`localStorage.removeItem('agentbook.feedView')`);
await load(`/pages/${RELIABILITY}/threads/${EGRET}`, `!!document.querySelector('${BAR} [data-sub-tab="${PIPER}"]')`);
await showsFiles(BAR, "and in a page's threads column");

check(!errors.length, `no error on the page${errors.length ? `: ${errors[0]}` : ""}`);
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
