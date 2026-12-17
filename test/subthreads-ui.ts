#!/usr/bin/env node
// Subthreads as tabs over their thread's conversation, in a real browser, on the demo (test/demo.ts): the thread's own,
// then each that's going, one open at a time with its messages, steps and box in place of the others'. egret's running
// subagent has one, with Stop, what it said and the tool steps between folded, and a box; one that ended is a line where
// it ended, which opens it in a tab until you leave it, as its row in the side column does. quail's side thread ibis and
// egret's guest piper are threads of their own: what you sent on the side, what you wrote to the guest and its replies
// are in their tabs, not among the thread's own, with the reply box their own pages have. An unread reply or a question
// marks a tab, and one that asks you something is open when you get to the page. Archived, one is a line where that was,
// until it's brought back. The same on a phone, on the feed's card (but for one with nothing new), in the Workbench and
// in a page's threads column. One you send on the side while the page is open has a line that says how its start goes,
// then its tab, with nothing reloaded.
// Run: node test/subthreads-ui.ts   (needs Chrome: CHROME=<path> if it isn't where Chrome usually is)

import { type ChildProcess, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { freePort, spawnTied } from "./harness.ts";
import type { Json } from "./harness-types.ts";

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
const chrome: ChildProcess = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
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

/* ---------- egret: its subagents ---------- */

const EGRET = "egret-0000-4000-8000-demo-egret";
check(await load(`/threads/${EGRET}`, `document.querySelectorAll('[data-sub-tab]').length === 2`), "egret has a tab, and the subagent that runs has one");
check((await tabs()) === "own,w:ea1" && (await on()) === "own", `its own is first, and open (${await tabs()})`);
check(await dot("w:ea1", ".pulse"), "the subagent's tab shows it works");
// The two that ended are a line each where they did, over what egret says after.
await api("/api/procs/demo-egret/messages", { from: "agent", text: "The browser profile failed on an API error." });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('The browser profile failed'))`), "egret says something after two of them ended");
check((await rows()) === "w:ea3 | w:ea2 | The browser profile", `those that ended are lines where they ended, and what egret said is the last thing in its conversation (${await rows()})`);
check((await text('[data-sub-line="w:ea3"]')).includes("failed: Profile the orders page in a browser · API Error: overloaded") && (await text('[data-sub-line="w:ea2"]')).includes("Subagent finished: "), "a line says how each ended, and why one failed");
const boxOf = (id: string) => js<string>(`document.querySelector('form[data-comment="${id}"] ab-box') ? 'box' : ''`);
check((await boxOf(EGRET)) === "box", "egret's box is under its own tab");
const ABOUT = "Three subagents audit core-api";
check((await below(".post-text", ".post--full")) && (await below(".post-acts", ".post--full")) && !(await below(".post-title", ".post--full")) && (await has(".post--full .post-text", ABOUT)), "so are what it's about and its buttons, with its title over the tabs");
check((await acts(".post--full")) === "Pin,Hide,Archive", `Pin, Hide and Archive (${await acts(".post--full")})`);

await pick("w:ea1");
check((await on()) === "w:ea1" && (await js(`!document.querySelector('#convo')`)) && (await boxOf(EGRET)) === "", "a click on the subagent's tab shows it in place of egret's conversation and box");
const EA1 = pane("w:ea1");
check(await until(`!!document.querySelector('${EA1} li.said')`), "with its steps");
check((await text(`${EA1} li.said`)).includes("50 orders, 51 queries"), "what it said shows on its own");
check(await js(`[...document.querySelectorAll('${EA1} [data-sub-fold]')].map((b) => b.innerText.trim()).join('|') === '3 steps|3 steps'`), "the tool steps between what it said fold, three and three");
check(await js(`!!document.querySelector('${EA1} li.run')?.innerText.includes('Benchmark the orders endpoint')`), "the step it's on shows, out of its run");
await click(`${EA1} [data-sub-fold]`);
check((await text(`${EA1} .subx-steps`)).includes("Read list.ts core-api/src/orders"), "a folded run opens on a click, each file by name, its folder after it");
check(await js(`!!document.querySelector('${EA1} [data-sub-stop="w:ea1"]') && document.querySelector('[data-sub-ask] textarea')?.placeholder === 'Write to this subagent'`), "it has Stop, and a box that writes to it, while it runs");
check((await acts(".post--full")) === "Watch,Stop" && !(await has(".post--full .post-text", ABOUT)), `a subagent's only buttons are Watch and Stop, and what egret is about isn't over it (${await acts(".post--full")})`);
await pick("");
check((await on()) === "own" && (await js(`!!document.querySelector('#convo')`)) && (await boxOf(EGRET)) === "box", "egret's own tab goes back to its conversation and box");

const before = await js<string>(`location.hash`);
await click('[data-sub-line="w:ea2"]');
check((await on()) === "w:ea2" && (await tabs()) === "own,w:ea1,w:ea2", "the line of one that ended opens it in a tab, the last");
check((await until(`(document.querySelector('${pane("w:ea2")} li.said')?.innerText || '').includes('Every query the orders page makes uses an index')`)) && (await js<string>(`location.hash`)) === before, "with what it said, on egret's page");
await click('[data-subs-card] [data-sub="w:ea3"] a.sr-btn');
check((await on()) === "w:ea3" && (await tabs()) === "own,w:ea1,w:ea3" && (await js<string>(`location.hash`)) === before, "its row in the side column opens the other in its place, not its page");
check((await text(pane("w:ea3"))).includes("Executable doesn't exist") && (await text(`${pane("w:ea3")} .spane-res`)).includes("API Error: overloaded"), "a step that failed shows, unfolded, and why it ended");
await pick("");
check((await tabs()) === "own,w:ea1", "and its tab goes once you leave it");
check((await js<string>(`[...document.querySelectorAll('[data-subs-card] [data-sub]')].map((x) => x.dataset.sub).join()`)) === "w:ea2,w:ea3" && (await text("[data-subs-card]")).startsWith("Ended subthreads"), "the side column has those that ended, not the one with a tab");

/* ---------- quail: a side thread ---------- */

const QUAIL = "quail-0000-4000-8000-demo-quail";
const IBIS = "ibis-0000-4000-8000-demo-ibis";
check(await load(`/threads/${QUAIL}`, `!!document.querySelector('[data-sub-tab="${IBIS}"]')`), "quail's side thread ibis has a tab");
check((await on()) === "own", "quail asks you something itself, so its own is open");
check(!(await has("#convo [data-msg]", "Check whether marked is safe")), "what you sent on the side isn't among quail's own messages");
await pick(IBIS);
check(await until(`!!document.querySelector('${pane(IBIS)} [data-msg]')`), "ibis's tab has its messages");
check(await has(`${pane(IBIS)} [data-msg]`, "Check whether marked is safe"), "what you sent on the side starts them");
check(await js(`!!document.querySelector('${pane(IBIS)} [data-side-back]')`), "Bring back is in it");
check(await js(`document.querySelector('[data-sub-acts="${IBIS}"] a')?.getAttribute('href') === '#/threads/${IBIS}'`), "and Watch, which goes to its own page");
check((await acts(".post--full")) === "Watch,Archive", `with Archive, as it's a thread of its own, but no Pin or Hide (${await acts(".post--full")})`);
// Its box is the one on its own page, which writes to ibis, with what it runs on under it.
const box = `form[data-comment="${IBIS}"] ab-box`;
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
check(await until(`!!document.querySelector('[data-sub-tab="${PIPER}"] .pulse') && !!document.querySelector('[data-sub-acts="${PIPER}"] [data-sub-stop="${PIPER}"]')`), "while it works its tab shows so, and it has Stop");
check(await until(`[...document.querySelectorAll('${pane(PIPER)} [data-msg]')].some((m) => m.innerText.includes('orders index migration'))`), "what you wrote to it is in it");
check(await until(`!!document.querySelector('[data-sub-now="${PIPER}"]')`), "and that it's working, under it");
// egret goes on, then piper replies: each in its own tab.
await pick("");
check(!(await has("#convo [data-msg]", "orders index migration")), "what you wrote to it isn't among egret's own messages");
await api("/api/procs/demo-egret/messages", { from: "agent", text: "The ledger audit is still going.", at: at(30) });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('The ledger audit is still going'))`), "egret says something after");
check((await rows()) === "w:ea3 | w:ea2 | The browser profile | The ledger audit is", `which is the last thing in its conversation, with two more going (${await rows()})`);
check((await tabs()) === `own,${PIPER},w:ea1`, `the newest to start is first of the tabs (${await tabs()})`);
await api("/api/procs/demo-piper/messages", { from: "agent", text: "It builds the index without CONCURRENTLY, so it locks writes. Split it out.", at: at(5) });
await api("/api/procs/demo-piper/status", { state: "idle", turn: "end" });
check(await until(`!!document.querySelector('[data-sub-tab="${PIPER}"] .is-new')`), "piper's reply marks its tab unread");
check(!(await has("#convo [data-msg]", "without CONCURRENTLY")) && (await on()) === "own" && (await tabs()) === `own,${PIPER},w:ea1`, "and nothing else changes: not egret's messages, nor what's open, nor the order");
await pick(PIPER);
check(await until(`[...document.querySelectorAll('${pane(PIPER)} [data-msg]')].some((m) => m.innerText.includes('without CONCURRENTLY'))`), "the reply is in its tab");
check((await until(`!document.querySelector('[data-sub-tab="${PIPER}"] .is-new')`)) && (await until(`fetch('/api/q/thread/${PIPER}?n=1').then((r) => r.json()).then((q) => !q.records[q.thread].unread)`)), "which reads it");
const gbox = `form[data-comment="${PIPER}"] ab-box`;
check(await until(`(document.querySelector(${JSON.stringify(gbox)})?.dataset.ph || "").startsWith("Reply to piper")`), "its box says it writes to piper");
await click(gbox);
await cdp("Input.insertText", { text: "Split it into its own migration" });
await enter();
check(await got(PIPER, "Split it into its own migration"), "what you write there goes to piper itself");
await shot(process.env.SHOT);

// It asks you something: its tab says so, is the first, and opens by itself the next time you open egret.
await pick("");
const ask = await api("/api/procs/demo-piper/questions", { title: "Build the index tonight, or in Sunday's window?", options: ["Tonight", "Sunday"] });
check(await until(`!!document.querySelector('[data-sub-tab="${PIPER}"] .is-needs')`), "a question of its marks its tab");
check((await on()) === "own" && !(await has("#convo", "Build the index tonight")), "but doesn't open it while you read egret's, nor show there");
check((await load(`/threads/${EGRET}`, `document.querySelectorAll('[data-sub-tab]').length === 3`)) && (await on()) === PIPER && (await until(`!!document.querySelector('${pane(PIPER)} [data-ask="${ask.id}"]')`)), "opened again, egret opens on piper, with the question");
await pick("");
check((await load(`/threads/${EGRET}?ask=${ask.id}`, `!!document.querySelector('[data-ask="${ask.id}"]')`)) && (await on()) === PIPER, "a link to the question opens its tab");
check((await load(`/threads/${EGRET}?changes=1`, `!!document.querySelector('[data-sub-tab]')`)) && (await on()) === "own", "a link to what a turn of egret's changed opens egret's own, where its Changes are");
await js(`fetch('/api/questions/${ask.id}/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: 'Sunday' }) })`);
check(await until(`!document.querySelector('[data-sub-tab="${PIPER}"] .is-needs')`), "answered, the mark goes");

// On a phone: the same tabs on one line, which scrolls sideways and brings the open one into it; the page doesn't.
await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
check(await load(`/threads/${EGRET}`, `document.querySelectorAll('[data-sub-tab]').length === 3`), "egret's page on a phone");
check(await js(`(() => { const el = document.querySelector('[data-sub-tabs]'); return el.scrollWidth > el.clientWidth && document.documentElement.scrollWidth === 390 && new Set([...el.children].map((t) => t.getBoundingClientRect().top)).size === 1; })()`), "its tabs are one line that scrolls, and the page doesn't");
await js(`document.querySelector('[data-sub-tab="w:ea1"]').click()`);
check((await until(`!!document.querySelector('${EA1} li.said')`)) && (await js(`(() => { const r = document.querySelector('[data-sub-tab="w:ea1"]').getBoundingClientRect(); const s = document.querySelector('[data-sub-tabs]').getBoundingClientRect(); return r.right <= s.right + 1 && document.documentElement.scrollWidth === 390; })()`)), "the last one opens, whole in the line, and fits the screen");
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
check((await tabs(ecard)) === `own,${PIPER},w:ea1` && (await on(ecard)) === "own", `and its own, open, and the subagent's (${await tabs(ecard)})`);
check(await js(`[...document.querySelectorAll('${ecard} .comments [data-msg]')].every((m) => !/CONCURRENTLY|orders index migration/.test(m.innerText))`), "with none of piper's messages among its own");
await pick(PIPER, ecard);
check((await until(`[...document.querySelectorAll('${ecard} ${pane(PIPER)} [data-msg]')].some((m) => m.innerText.includes('Split it into its own migration'))`)) && (await until(`!!document.querySelector('${ecard} ${gbox}')`)) && (await js(`document.querySelectorAll('${ecard} form[data-comment]').length === 1`)), "a click shows piper's messages and box in the card, in place of egret's");
check((await js<string>(`location.hash`)).replace("#", "") === "/", "and stays on the feed");
check((await acts(ecard)) === "Watch,Archive" && !(await has(`${ecard} .post-text`, ABOUT)), `the card's buttons are piper's now (${await acts(ecard)})`);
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
check(await until(`[...document.querySelectorAll('${ecard} [data-sub-tab]')].map((t) => t.dataset.subTab || 'own').join() === 'own,w:ea1'`), `once egret has said more, the card keeps the tab of the one that runs, not of one you've read (${await tabs(ecard)})`);

/* ---------- in the Workbench, and in a page's threads column ---------- */

await js(`localStorage.setItem('agentbook.feedView', 'workbench')`);
const WB = ".wb-mid";
check(await load(`/?open=${EGRET}`, `document.querySelectorAll('${WB} [data-sub-tab]').length === 3`), "in the Workbench, egret has its tabs");
await pick(PIPER, WB);
check((await until(`!!document.querySelector('${WB} .wb-chat ${pane(PIPER)} [data-msg]')`)) && (await until(`!!document.querySelector('${WB} .wb-reply ${gbox}')`)), "piper's shows its conversation, and its box is the one at the bottom");
check(await js(`document.querySelector('${WB} [data-sub-tabs]').getBoundingClientRect().bottom <= document.querySelector('${WB} .wb-chat').getBoundingClientRect().top + 1`), "with the tabs over what scrolls");
await js(`localStorage.removeItem('agentbook.feedView')`);

// Open in a page's threads column, a thread has them too: quail's side thread ibis (quail is on Reliability: platform),
// and egret's guest piper once egret is on it.
const BAR = ".pg-bar";
check(await load(`/pages/reliability-platform/threads/${QUAIL}`, `!!document.querySelector('${BAR} [data-sub-tab="${IBIS}"]')`), "in a page's threads column, quail has ibis's tab");
check(await js(`[...document.querySelectorAll('${BAR} [data-msg]')].length > 0 && [...document.querySelectorAll('${BAR} [data-msg]')].every((m) => !m.innerText.includes('Check whether marked is safe'))`), "and what you sent on the side isn't among quail's messages");
await pick(IBIS, BAR);
check((await until(`[...document.querySelectorAll('${BAR} ${pane(IBIS)} [data-msg]')].some((m) => m.innerText.includes('Does DOMPurify keep'))`)) && (await until(`!!document.querySelector('${BAR} .bar-reply ${box}')`)), "its tab has its messages, and its box at the foot");
check(await js(`fetch('/api/pages/reliability-platform/threads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ post: '${EGRET}' }) }).then((r) => r.ok)`), "egret goes on the page");
check(await load(`/pages/reliability-platform/threads/${EGRET}`, `!!document.querySelector('${BAR} [data-sub-tab="${PIPER}"]')`), "there, egret has piper's tab");
check(await js(`[...document.querySelectorAll('${BAR} [data-msg]')].every((m) => !/CONCURRENTLY|orders index migration|Split it into its own migration/.test(m.innerText))`), "and none of piper's messages among egret's");
await shot(process.env.SHOT_BAR);

/* ---------- a subagent that ends while you're on its thread ---------- */

// With its tab open, it stays, with what you're writing in its box. Once you leave it, it's a line where it ended, and
// what egret says after goes below that.
const abox = '[data-sub-ask="w:ea1"] textarea';
check(await load(`/threads/${EGRET}`, `!!document.querySelector('[data-sub-tab="w:ea1"]')`), "egret's page, with one subagent running");
await pick("w:ea1");
await click(abox);
await cdp("Input.insertText", { text: "Check the invoices too" });
fs.appendFileSync(path.join(HOME, "egret.jsonl"), `${JSON.stringify({ type: "user", timestamp: at(0), message: { content: '<task-notification>\n<task-id>a7c1</task-id>\n<tool-use-id>ea1</tool-use-id>\n<status>completed</status>\n<summary>Agent "Find N+1 queries in core-api" finished</summary>\n</task-notification>' } })}\n`);
check(await until(`document.querySelector('[data-sub-head="w:ea1"]')?.innerText.includes('Done')`, 20e3), "it ends");
check((await on()) === "w:ea1" && (await js<string>(`document.querySelector(${JSON.stringify(abox)})?.value`)) === "Check the invoices too", "its tab is still open, with what you were writing");
await pick("");
check((await tabs()) === `own,${PIPER}` && (await js(`!!document.querySelector('#convo [data-sub-line="w:ea1"]')`)), `left, it's a line in the conversation (${await tabs()})`);
await sleep(1100);
await api("/api/procs/demo-egret/messages", { from: "agent", text: "One query per order: fixed." , at: at(-6) });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('One query per order'))`), "egret says what came of it");
check((await rows()).includes("w:ea1 |") && (await rows()).endsWith("| One query per order"), `under its line (${await rows()})`);

/* ---------- one you archive while you're on its parent ---------- */

// quail's side thread ibis, archived: a line where that was, and what quail says after goes below it. Brought back, it
// has its tab again. The same in a page's threads column.
const flag = (id: string, archived: boolean) => js<boolean>(`fetch('/api/sessions/${id}/flag', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archived: ${archived} }) }).then((r) => r.ok)`);
check(await load(`/threads/${QUAIL}`, `!!document.querySelector('[data-sub-tab="${IBIS}"]')`), "quail's page, with ibis's tab");
await pick(IBIS);
check((await click(`[data-sub-acts="${IBIS}"] [data-flag="archived"]`)) && (await until(`!!document.querySelector('[data-sub-tab=""][aria-selected="true"]') || !document.querySelector('[data-sub-tab]')`)), "Archive in ibis's tab goes back to quail's own");
check(await until(`fetch('/api/q/thread/${IBIS}?n=1').then((r) => r.json()).then((q) => !!q.records[q.thread].archived)`), "ibis is archived");
check(await until(`!document.querySelector('[data-sub-tab="${IBIS}"]') && !!document.querySelector('#convo [data-sub-line="${IBIS}"]')`), "its tab goes, and it's a line in the conversation");
check((await text(`#convo [data-sub-line="${IBIS}"]`)).startsWith("Side thread archived: ") && (await text(`[data-subs-card] [data-sub="${IBIS}"] .sr-m`)).startsWith("Archived ·"), `which says so, as its row in the side column does (${await text(`#convo [data-sub-line="${IBIS}"]`)})`);
await sleep(1100);
await api("/api/procs/demo-quail/messages", { from: "agent", text: "DOMPurify is in now." });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('DOMPurify is in now'))`), "quail says something after");
const under = `${IBIS} | DOMPurify is in now`;
check((await rows()).includes(under), `under its line, which stays where it was archived (${await rows()})`);
check((await load(`/threads/${QUAIL}`, `!!document.querySelector('#convo [data-sub-line="${IBIS}"]')`)) && (await rows()).includes(under), "opened again too");
check(await load(`/pages/reliability-platform/threads/${QUAIL}`, `!!document.querySelector('${BAR} [data-sub-line="${IBIS}"]')`), "in a page's threads column, it's a line too");
check(await js(`(() => { const line = document.querySelector('${BAR} [data-sub-line="${IBIS}"]'); const said = [...document.querySelectorAll('${BAR} [data-msg]')].find((m) => m.innerText.includes('DOMPurify is in now')); return !!said && !!(line.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING); })()`), "where it was archived there too");
check((await load(`/threads/${QUAIL}`, `!!document.querySelector('#convo [data-sub-line="${IBIS}"]')`)) && (await flag(IBIS, false)), "ibis is brought back");
check(await until(`!!document.querySelector('[data-sub-tab="${IBIS}"]') && !document.querySelector('#convo [data-sub-line="${IBIS}"]')`), "and has its tab again, and no line");

/* ---------- a reply box: Enter sends on a computer, and is a new line on a phone ---------- */

const rbox = `form[data-comment="${EGRET}"] ab-box`;
const boxValue = () => js<string>(`document.querySelector(${JSON.stringify(rbox)}).value`);
check(await load(`/threads/${EGRET}`, `!!document.querySelector(${JSON.stringify(rbox)})`), "egret has its reply box");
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

check(!errors.length, `no error on the page${errors.length ? `: ${errors[0]}` : ""}`);
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
