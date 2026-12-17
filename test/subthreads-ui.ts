#!/usr/bin/env node
// Subthreads opening in place, in a real browser, on the demo (test/demo.ts): each is a card under the conversation,
// whenever it started, but a subagent's that ended, which stays among the messages where it ended, and the Subthreads
// dock leaves them out. egret's running subagent starts closed, with Stop on
// its line; open, what it said on its own with the tool steps between folded, and a box to egret about it; one that
// ended is a line with how it ended, and opens on a click; a row in the side column opens its card instead of its
// page. quail's side thread ibis and egret's guest piper are threads of their own: their cards start open, with their
// messages (what you sent on the side, what you wrote to the guest, its replies), none of them among the thread's
// own, and a box that writes to them (ibis's the reply box its own page has); the one with the latest message is
// last. One whose parent has said more since starts as a line, but doesn't fold while you're on the page. Archived, it
// folds and stays where it was archived, with what's said after below it, until it's brought back. Open in a
// page's threads column, a thread has the same cards there, under it, closed. One you send on the side while the page is
// open has a line that says how its start goes, then its card, with nothing reloaded.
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
// Nothing of the thread's own comes after the first subthread's card, in what's drawn at `root`.
const cardsLast = (root: string) => js<boolean>(`(() => { const all = [...document.querySelectorAll('${root} .comments > .cmt, ${root}.comments > .cmt')]; const i = all.findIndex((c) => c.matches('.cmt-marks')); return i > 0 && all.slice(i).every((c) => c.matches('.cmt-marks')); })()`);
const open = (id: string) => js<boolean>(`document.querySelector('[data-sub-card="${id}"] [data-sub-toggle]')?.getAttribute('aria-expanded') === 'true'`);

await cdp("Page.navigate", { url: `${BASE}/test-sign-in?as=demo` });
await sleep(1500);

/* ---------- egret: its subagents ---------- */

const EGRET = "egret-0000-4000-8000-demo-egret";
check(await load(`/threads/${EGRET}`, `document.querySelectorAll('#convo [data-sub-card]').length === 3`), "egret's three subagents are a card each");
check(!(await open("w:ea1")) && (await js(`!!document.querySelector('[data-sub-card="w:ea1"] .subx-h [data-sub-stop="w:ea1"]')`)), "the one running starts closed, with Stop on its line");
check(await js(`!document.querySelector('[data-subs]')`), "no Subthreads dock: each has its card, so none shows twice");
// The two that ended stay where they did, over what egret says after; the one running is under it.
const at = (ago: number) => new Date(Date.now() - ago * 1000).toISOString();
const api = (p: string, body: unknown) => fetch(BASE + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
await api("/api/procs/demo-egret/messages", { from: "agent", text: "The browser profile failed on an API error." });
// The conversation in order: its messages by how they start, its cards by their subthreads.
const rows = () => js<string>(`[...document.querySelectorAll('#convo > .cmt')].map((c) => c.matches('.cmt-marks') ? [...c.querySelectorAll('[data-sub-card]')].map((x) => x.dataset.subCard).join('+') : (c.querySelector('.md, .plain')?.innerText || '').trim().slice(0, 19)).join(' | ')`);
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('The browser profile failed'))`), "egret says something after two of them ended");
check((await rows()) === "w:ea3+w:ea2 | The browser profile | w:ea1", `those that ended stay where they ended, and the one running is under it all (${await rows()})`);
if (process.env.SHOT_ENDED) fs.writeFileSync(process.env.SHOT_ENDED, Buffer.from((await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: await js(`(() => { const r = document.querySelector('#convo').getBoundingClientRect(); return { x: r.left - 10, y: r.top + scrollY - 10, width: r.width + 20, height: r.height + 20, scale: 2 }; })()`) })).result.data, "base64"));
await click('[data-sub-card="w:ea1"] [data-sub-toggle]');
check(await open("w:ea1"), "a click opens it");
check(await until(`!!document.querySelector('[data-sub-card="w:ea1"] li.said')`), "it reads its steps when it opens");
const said = await text('[data-sub-card="w:ea1"] li.said');
check(said.includes("50 orders, 51 queries"), "what it said shows on its own");
check(await js(`[...document.querySelectorAll('[data-sub-card="w:ea1"] [data-sub-fold]')].map((b) => b.innerText.trim()).join('|') === '3 steps|3 steps'`), "the tool steps between what it said fold, three and three");
check(await js(`!!document.querySelector('[data-sub-card="w:ea1"] li.run')?.innerText.includes('Benchmark the orders endpoint')`), "the step it's on shows, out of its run");
await click('[data-sub-card="w:ea1"] [data-sub-fold]');
check((await text('[data-sub-card="w:ea1"] .subx-steps')).includes("Read list.ts core-api/src/orders"), "a folded run opens on a click, each file by name, its folder after it");
check(await js(`!!document.querySelector('[data-sub-card="w:ea1"] [data-sub-stop="w:ea1"]') && document.querySelector('[data-sub-card="w:ea1"] [data-sub-ask] ab-box')?.getAttribute('data-ph') === 'Write to this subagent, through Claude egret'`), "it has Stop, and a box that writes to it through egret, while it runs");

check(!(await open("w:ea2")) && !(await js(`!!document.querySelector('[data-sub-card="w:ea2"] .subx-body')`)), "one that ended starts closed");
check((await text('[data-sub-card="w:ea3"] .subx-res')).includes("API Error: overloaded"), "one that failed says why, closed");
const before = await js<string>(`location.hash`);
await click('[data-sub-card="w:ea2"] [data-sub-toggle]');
check((await open("w:ea2")) && (await until(`(document.querySelector('[data-sub-card="w:ea2"] li.said')?.innerText || '').includes('Every query the orders page makes uses an index')`)), "one that ended opens on a click, with what it said");
check((await js<string>(`location.hash`)) === before, "opening it stays on egret's page");

await click('[data-sub-card="w:ea2"] [data-sub-toggle]');
check(!(await open("w:ea2")), "and closes again");
await click('[data-subs-card] [data-sub="w:ea3"] a.sr-btn');
check((await open("w:ea3")) && (await js<string>(`location.hash`)) === before, "its row in the side column opens its card in place, not its page");
check((await text('[data-sub-card="w:ea3"] .subx-steps')).includes("Executable doesn't exist"), "a step that failed shows, unfolded");

/* ---------- quail: a side thread ---------- */

const QUAIL = "quail-0000-4000-8000-demo-quail";
const IBIS = "ibis-0000-4000-8000-demo-ibis";
check(await load(`/threads/${QUAIL}`, `!!document.querySelector('#convo [data-sub-card="${IBIS}"]')`), "quail's side thread ibis has its card in the conversation");
check(await open(IBIS), "a thread of its own's card starts open");
check(await until(`!!document.querySelector('[data-sub-card="${IBIS}"] [data-sub-msg]')`), "with ibis's messages");
check(await js(`[...document.querySelectorAll('#convo [data-msg]')].every((m) => !m.innerText.includes('Check whether marked is safe'))`), "what you sent on the side isn't among quail's own messages");
check(await js(`[...document.querySelectorAll('[data-sub-card="${IBIS}"] [data-sub-msg]')].some((m) => m.innerText.includes('Check whether marked is safe'))`), "it's in ibis's card, which it started");
check(await js(`!!document.querySelector('[data-sub-card="${IBIS}"] [data-side-back]')`), "Bring back is in it");
// Its box is the one on its own page, which writes to ibis, with what it runs on under it.
const box = `[data-sub-card="${IBIS}"] form[data-comment="${IBIS}"] ab-box`;
check(await until(`!!document.querySelector(${JSON.stringify(box)})`), "its box is a reply box that writes to ibis");
check(await js(`!document.querySelector('[data-sub-card="${IBIS}"] [data-sub-ask]')`), "not the bare one a subagent's has");
if (process.env.SHOT_SIDE) fs.writeFileSync(process.env.SHOT_SIDE, Buffer.from((await cdp("Page.captureScreenshot", { format: "png", clip: await js(`(() => { const c = document.querySelector('[data-sub-card="${IBIS}"]'); c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect(); return { x: r.left - 10, y: r.top + scrollY - 10, width: r.width + 20, height: r.height + 20, scale: 1 }; })()`) })).result.data, "base64"));
await click(box);
await cdp("Input.insertText", { text: "Does DOMPurify keep the frame's links?" });
await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
let landed = false;
for (let i = 0; i < 50 && !landed; i++) {
  await sleep(200);
  const q = await js<Json>(`fetch('/api/q/thread/${IBIS}?n=5').then((r) => r.json())`);
  landed = !!q?.messages?.some((k: string) => q.records[k]?.text === "Does DOMPurify keep the frame's links?");
}
check(landed, "what you write there goes to ibis itself");
check(await until(`(document.querySelector('[data-sub-card="${IBIS}"] .subx-chat')?.innerText || '').includes("Does DOMPurify keep the frame's links?")`), "and shows in its card");
check(await until(`(() => { const all = [...document.querySelectorAll('#convo > .cmt')]; return all.at(-1)?.querySelector('[data-sub-card="${IBIS}"]') != null; })()`), "which moves down to it, the last thing in quail's conversation");
check(await cardsLast("#convo"), "with every other subthread's, under quail's messages");

/* ---------- egret: a guest you brought in ---------- */

// An agent you @ in egret's box joins it as a guest, a thread of its own: while it starts it goes by its agent's name,
// then it's a card with what you wrote to it and what it says back, none of it among egret's own messages, with a box
// that writes to it. Its card sits at its latest message.
const HOME = /Demo agentbook ready.*data in (\S+)\)/.exec(demoLog)?.[1] || "";
const PIPER = "piper-0000-4000-8000-demo-piper";
const ASKED = "@Claude is the orders index migration safe to run on a big table?";
fs.writeFileSync(path.join(HOME, "fake-claude", "next.txt"), PIPER);
const brought = await js<Json>(`fetch('/api/sessions/${EGRET}/guests', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: 'claude', text: ${JSON.stringify(ASKED)} }) }).then((r) => r.json())`);
check(brought?.ok && brought.guest, "@-ing an agent in egret brings it in");
check(await load(`/threads/${EGRET}`, `!!document.querySelector('#convo [data-sub-card="${brought.guest}"]')`), "a guest still starting has a card in the conversation");
check((await text(`[data-sub-card="${brought.guest}"] .subx-t b`)) === "Claude" && (await text(`[data-sub-card="${brought.guest}"] .subx-t small`)).includes("Guest"), "it goes by its agent's name while it starts");
check(await js(`![...document.querySelectorAll('[data-sub-card], [data-sub]')].some((el) => /\\bnull\\b/.test(el.innerText))`), "no 'null' for a name anywhere");
check(await js(`!document.querySelector('[data-subs]')`), "and no Subthreads dock: its card is in the conversation");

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
check(await load(`/threads/${EGRET}`, `!!document.querySelector('#convo [data-sub-card="${PIPER}"]')`), "once it's up, its card is its thread's");
check((await text(`[data-sub-card="${PIPER}"] .subx-t b`)) === "piper", "it goes by its thread's label");
check(await js(`[...document.querySelectorAll('#convo [data-msg]')].every((m) => !m.innerText.includes('orders index migration'))`), "what you wrote to it isn't among egret's own messages");
check((await open(PIPER)) && (await js(`!!document.querySelector('[data-sub-card="${PIPER}"] .subx-h [data-sub-stop="${PIPER}"]')`)), "its card starts open, with Stop on its line while it works");
check(await js(`[...document.querySelectorAll('[data-sub-card="${PIPER}"] [data-sub-msg]')].some((m) => m.innerText.includes('orders index migration'))`), "what you wrote to it is in its card");
check(await js(`!!document.querySelector('[data-sub-card="${PIPER}"] .subx-now')`), "and that it's working, under it");
// egret goes on, then piper replies: its reply is in its card, which stays below what egret said.
await api("/api/procs/demo-egret/messages", { from: "agent", text: "The ledger audit is still going.", at: at(30) });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('The ledger audit is still going'))`), "egret says something after");
const cardLast = `(() => { const all = [...document.querySelectorAll('#convo > .cmt')]; return all.at(-1)?.querySelector('[data-sub-card="${PIPER}"]') != null; })()`;
check((await rows()) === `w:ea3+w:ea2 | The browser profile | The ledger audit is | w:ea1 | ${PIPER}`, `and piper's card stays under it, as the running subagent's does, while those that ended stay where they were (${await rows()})`);
await api("/api/procs/demo-piper/messages", { from: "agent", text: "It builds the index without CONCURRENTLY, so it locks writes. Split it out.", at: at(5) });
await api("/api/procs/demo-piper/status", { state: "idle", turn: "end" });
check(await until(`[...document.querySelectorAll('[data-sub-card="${PIPER}"] [data-sub-msg]')].some((m) => m.innerText.includes('without CONCURRENTLY'))`), "piper's reply shows in its card");
check(await js(`[...document.querySelectorAll('#convo [data-msg]')].every((m) => !m.innerText.includes('without CONCURRENTLY'))`), "and not among egret's own messages");
check(await js(cardLast), "its card is still the last, below what egret said");
const gbox = `[data-sub-card="${PIPER}"] form[data-comment="${PIPER}"] ab-box`;
check(await until(`!!document.querySelector(${JSON.stringify(gbox)})`), "its box is the one on its own page, which writes to piper");
await click(gbox);
await cdp("Input.insertText", { text: "Split it into its own migration" });
await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
let toGuest = false;
for (let i = 0; i < 50 && !toGuest; i++) {
  await sleep(200);
  const q = await js<Json>(`fetch('/api/q/thread/${PIPER}?n=5').then((r) => r.json())`);
  toGuest = !!q?.messages?.some((k: string) => q.records[k]?.text === "Split it into its own migration");
}
check(toGuest, "what you write there goes to piper itself");
if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, Buffer.from((await cdp("Page.captureScreenshot", { format: "png", clip: await js(`(() => { const r = document.querySelector('[data-sub-card="${PIPER}"]').closest('.cmt').previousElementSibling.getBoundingClientRect(); const b = document.querySelector('[data-sub-card="${PIPER}"]').closest('.cmt').getBoundingClientRect(); return { x: r.left - 10, y: r.top + scrollY - 10, width: Math.max(r.width, b.width) + 60, height: b.bottom - r.top + 20, scale: 1 }; })()`) })).result.data, "base64"));

// egret says more: piper's card doesn't fold under you, and is a line the next time you open egret's page.
await api("/api/procs/demo-piper/messages", { from: "agent", text: "Split out, in 0043.", at: at(3) });
await api("/api/procs/demo-piper/status", { state: "idle", turn: "end" });
check(await until(`[...document.querySelectorAll('[data-sub-card="${PIPER}"] [data-sub-msg]')].some((m) => m.innerText.includes('in 0043'))`), "piper answers");
await api("/api/procs/demo-egret/messages", { from: "agent", text: "The ledger audit is done.", at: at(-1) });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('The ledger audit is done'))`), "egret has the last word");
check((await open(PIPER)) && (await js(cardLast)), "piper's card stays open, under it, while you're on the page");
check((await load(`/threads/${EGRET}`, `!!document.querySelector('#convo [data-sub-card="${PIPER}"]')`)) && !(await open(PIPER)), "opened again, piper's card starts as a line");
check((await text(`[data-sub-card="${PIPER}"] .subx-res`)).includes("in 0043") && (await js(cardLast)), "with its latest reply, still under egret's conversation");

// On the feed, egret's card has piper's, closed, with its latest reply under its line, and none of piper's messages
// among egret's own.
const ecard = `[data-thread="${EGRET}"]`;
// (egret is past the feed's first cards: scrolling down loads more.)
await load(`/`, `!!document.querySelector('[data-thread]')`);
for (let i = 0; i < 20 && !(await js(`!!document.querySelector('${ecard}')`)); i++) {
  await js(`window.scrollTo(0, document.documentElement.scrollHeight)`);
  await sleep(400);
}
check(await until(`!!document.querySelector('${ecard} [data-sub-card="${PIPER}"]')`), "on the feed, egret's card has piper's card");
check(await js(`[...document.querySelectorAll('${ecard} .comments [data-msg]')].every((m) => !/CONCURRENTLY|orders index migration/.test(m.innerText))`), "and none of piper's messages among its own");
check(!(await open(PIPER)) && (await text(`${ecard} [data-sub-card="${PIPER}"] .subx-res`)).includes("in 0043"), "closed there, with its latest reply under its line");
check(await js(`[...document.querySelectorAll('${ecard} [data-sub-card="${PIPER}"]')].length === 1`), "once");
if (process.env.SHOT_FEED) fs.writeFileSync(process.env.SHOT_FEED, Buffer.from((await cdp("Page.captureScreenshot", { format: "png", clip: await js(`(() => { document.querySelector('${ecard}').scrollIntoView({ block: 'start' }); const r = document.querySelector('${ecard} .comments').getBoundingClientRect(); return { x: r.left - 10, y: r.top + scrollY - 10, width: r.width + 20, height: r.height + 20, scale: 1 }; })()`) })).result.data, "base64"));

/* ---------- in a page's threads column ---------- */

// Open in a page's threads column, a thread draws its conversation small, and what's a subthread's is in its card
// there too, closed, as the column is narrow: quail's side thread ibis (quail is on Reliability: platform), and
// egret's guest piper once egret is on it.
const BAR = `[data-bar-body]`;
check(await load(`/pages/reliability-platform/threads/${QUAIL}`, `!!document.querySelector('${BAR} [data-sub-card="${IBIS}"]')`), "in a page's threads column, quail has ibis's card");
check(!(await open(IBIS)), "closed there");
check(await js(`(() => { const all = [...document.querySelectorAll('${BAR} .cmt')].filter((c) => !c.parentElement.closest('.cmt')); const i = all.findIndex((c) => c.matches('.cmt-marks')); return i > 0 && all.slice(i).every((c) => c.matches('.cmt-marks') || c.matches('.cmt-now, .cmt-trail')); })()`), "under its messages");
check(await js(`[...document.querySelectorAll('${BAR} [data-msg]')].length > 0 && [...document.querySelectorAll('${BAR} [data-msg]')].every((m) => !m.innerText.includes('Check whether marked is safe'))`), "and what you sent on the side isn't among quail's messages");
check(await js(`fetch('/api/pages/reliability-platform/threads', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ post: '${EGRET}' }) }).then((r) => r.ok)`), "egret goes on the page");
check(await load(`/pages/reliability-platform/threads/${EGRET}`, `!!document.querySelector('${BAR} [data-sub-card="${PIPER}"]')`), "there, egret has piper's card");
check(!(await open(PIPER)) && (await text(`${BAR} [data-sub-card="${PIPER}"] .subx-res`)).includes("in 0043"), "closed, with its latest reply under its line");
check(await js(`[...document.querySelectorAll('${BAR} [data-msg]')].every((m) => !/CONCURRENTLY|orders index migration|Split it into its own migration/.test(m.innerText))`), "and none of piper's messages among egret's");
if (process.env.SHOT_BAR) fs.writeFileSync(process.env.SHOT_BAR, Buffer.from((await cdp("Page.captureScreenshot", { format: "png", clip: await js(`(() => { const r = document.querySelector('.pg-bar').getBoundingClientRect(); return { x: r.left, y: r.top + scrollY, width: r.width, height: r.height, scale: 1 }; })()`) })).result.data, "base64"));

/* ---------- a subagent that ends while you're on its thread ---------- */

// Its card doesn't move as it ends, and keeps what you're writing in its box; what egret says after goes below it, and
// piper's card, a guest's, stays under that.
const abox = '[data-sub-card="w:ea1"] [data-sub-ask] ab-box';
check(await load(`/threads/${EGRET}`, `[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('The ledger audit is done'))`), "egret's page, with one subagent running");
check((await rows()).endsWith(`| The ledger audit is | w:ea1 | ${PIPER}`), `its card is under what egret last said (${await rows()})`);
if (!(await open("w:ea1"))) await click('[data-sub-card="w:ea1"] [data-sub-toggle]');
await click(abox);
await cdp("Input.insertText", { text: "Check the invoices too" });
fs.appendFileSync(path.join(HOME, "egret.jsonl"), `${JSON.stringify({ type: "user", timestamp: at(0), message: { content: '<task-notification>\n<task-id>a7c1</task-id>\n<tool-use-id>ea1</tool-use-id>\n<status>completed</status>\n<summary>Agent "Find N+1 queries in core-api" finished</summary>\n</task-notification>' } })}\n`);
check(await until(`document.querySelector('[data-sub-card="w:ea1"] .subx-t')?.innerText.includes('Done')`, 20e3), "it ends");
check((await rows()).endsWith(`| The ledger audit is | w:ea1 | ${PIPER}`), `its card is where it was (${await rows()})`);
check((await open("w:ea1")) && (await js<string>(`document.querySelector(${JSON.stringify(abox)})?.value`)) === "Check the invoices too", "still open, with what you were writing");
await sleep(1100);
await api("/api/procs/demo-egret/messages", { from: "agent", text: "One query per order: fixed." });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('One query per order'))`), "egret says what came of it");
check((await rows()).endsWith(`| w:ea1 | One query per order | ${PIPER}`), `under its card (${await rows()})`);
if (process.env.SHOT_DONE) fs.writeFileSync(process.env.SHOT_DONE, Buffer.from((await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: await js(`(() => { const r = document.querySelector('#convo').getBoundingClientRect(); return { x: r.left - 10, y: r.top + scrollY - 10, width: r.width + 20, height: r.height + 20, scale: 2 }; })()`) })).result.data, "base64"));

/* ---------- one you archive while you're on its parent ---------- */

// quail's side thread ibis, archived: its card folds where it is, and what quail says after goes below it. Brought back,
// it's under the conversation again. The same in a page's threads column.
const flag = (id: string, archived: boolean) => js<boolean>(`fetch('/api/sessions/${id}/flag', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ archived: ${archived} }) }).then((r) => r.ok)`);
check(await load(`/threads/${QUAIL}`, `!!document.querySelector('#convo [data-sub-card="${IBIS}"]')`), "quail's page, with ibis in it");
check((await rows()).endsWith(`| ${IBIS}`) && (await open(IBIS)), `ibis's card is under it, open (${await rows()})`);
check(await flag(IBIS, true), "ibis is archived");
check(await until(`document.querySelector('[data-sub-card="${IBIS}"] [data-sub-toggle]')?.getAttribute('aria-expanded') === 'false'`), "its card folds");
const stateOfIbis = () => text(`#convo [data-sub-card="${IBIS}"] .sr-m`);
check((await stateOfIbis()).startsWith("Archived ·") && (await text(`[data-subs-card] [data-sub="${IBIS}"] .sr-m`)).startsWith("Archived ·"), `and says Archived, as its row in the side column does (${await stateOfIbis()})`);
await sleep(1100);
await api("/api/procs/demo-quail/messages", { from: "agent", text: "DOMPurify is in now." });
check(await until(`[...document.querySelectorAll('#convo [data-msg]')].some((m) => m.innerText.includes('DOMPurify is in now'))`), "quail says something after");
const under = `| ${IBIS} | DOMPurify is in now`;
check((await rows()).includes(under) && !(await rows()).endsWith(IBIS), `under ibis's card, which stays where it was archived (${await rows()})`);
if (process.env.SHOT_ARCHIVED) fs.writeFileSync(process.env.SHOT_ARCHIVED, Buffer.from((await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: await js(`(() => { const r = document.querySelector('#convo').getBoundingClientRect(); return { x: r.left - 10, y: r.top + scrollY - 10, width: r.width + 20, height: r.height + 20, scale: 2 }; })()`) })).result.data, "base64"));
check((await load(`/threads/${QUAIL}`, `!!document.querySelector('#convo [data-sub-card="${IBIS}"]')`)) && (await rows()).includes(under) && !(await open(IBIS)), "opened again too, as a line");
check(await load(`/pages/reliability-platform/threads/${QUAIL}`, `!!document.querySelector('${BAR} [data-sub-card="${IBIS}"]')`), "in a page's threads column, quail has ibis's card");
check(await js(`(() => { const card = document.querySelector('${BAR} [data-sub-card="${IBIS}"]'); const said = [...document.querySelectorAll('${BAR} [data-msg]')].find((m) => m.innerText.includes('DOMPurify is in now')); return !!said && !!(card.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING); })()`), "where it was archived there too");
check((await load(`/threads/${QUAIL}`, `!!document.querySelector('#convo [data-sub-card="${IBIS}"]')`)) && (await flag(IBIS, false)), "ibis is brought back");
check(await until(`[...document.querySelectorAll('#convo > .cmt')].at(-1)?.querySelector('[data-sub-card="${IBIS}"]') != null`), "its card is under the conversation again");
check(!(await stateOfIbis()).includes("Archived"), `and no longer says Archived (${await stateOfIbis()})`);

/* ---------- a reply box: Enter sends on a computer, and is a new line on a phone ---------- */

const rbox = `form[data-comment="${EGRET}"] ab-box`;
const enter = async () => {
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
};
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

// Under what you sent, a line says how its start goes, without your words again. Once it's up, its card is under the
// conversation and what you sent is in it, with the page left as it is: nothing reads the thread again.
const DUNNOCK = "dunnock-0000-4000-8000-demo-dunnock";
const SIDE = "Is there a newer version of marked, or a faster one?";
const shot = async (file: string | undefined) => {
  if (!file) return;
  await cdp("Emulation.setDeviceMetricsOverride", { width: 430, height: 930, deviceScaleFactor: 2, mobile: true });
  await js(`[...document.querySelectorAll('#convo > .cmt')].at(-1).scrollIntoView({ block: 'center' })`);
  await sleep(400);
  fs.writeFileSync(file, Buffer.from((await cdp("Page.captureScreenshot", { format: "png" })).result.data, "base64"));
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
};
fs.writeFileSync(path.join(HOME, "fake-claude", "next.txt"), DUNNOCK);
check(await load(`/threads/${QUAIL}`, `!!document.querySelector('#convo [data-sub-card="${IBIS}"]')`), "quail's page again");
const rereads = () => js<number>(`performance.getEntriesByType('resource').filter((e) => /\\/api\\/q\\/thread\\/${QUAIL}\\?(.*&)?n=1(&|$)/.test(e.name)).length`);
check(await js(`fetch('/api/sessions/${QUAIL}/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: ${JSON.stringify(SIDE)}, side: true }) }).then((r) => r.ok)`), "sent on the side, with the page open");
const sideMark = `[...document.querySelectorAll('#convo [data-msg]')].find((m) => m.innerText.includes(${JSON.stringify(SIDE)}))?.querySelector('[data-sub-mark]')`;
check(await until(`!!${sideMark}`), "a line under it says how its start goes");
const markText = await js<string>(`${sideMark}?.innerText || ""`);
check(/Starting/.test(markText) && !markText.includes("marked"), `"Starting", not what you sent again (${markText.replace(/\s+/g, " ")})`);
await shot(process.env.SHOT_STARTING);
await api("/api/hello", { proc: "demo-dunnock", label: "dunnock", agent: "Claude", session_id: DUNNOCK, cwd: platform, root: platform, host: "orchard", pid: 1011 });
await api("/api/procs/demo-dunnock/messages", { from: "human", via: "terminal", text: SIDE });
await api("/api/procs/demo-dunnock/status", { state: "working", turn: "start" });
check(await until(`!!document.querySelector('#convo [data-sub-card="${DUNNOCK}"]')`), "once it's up, its card shows, with the page still open");
check(await js(`!${sideMark} && [...document.querySelectorAll('#convo [data-msg]')].every((m) => !m.innerText.includes(${JSON.stringify(SIDE)}))`), "in place of what you sent and its line");
check(await until(`[...document.querySelectorAll('[data-sub-card="${DUNNOCK}"] [data-sub-msg]')].some((m) => m.innerText.includes(${JSON.stringify(SIDE)}))`), "which starts it, in its card");
await shot(process.env.SHOT_STARTED);

// Its replies reach the page as they come too: Bring back with the first, and what it brings is the latest.
const card = `[data-sub-card="${DUNNOCK}"]`;
check(await js(`!document.querySelector('${card} [data-side-back]')`), "no Bring back before it has replied");
await api("/api/procs/demo-dunnock/messages", { from: "agent", text: "marked 16 is the newest." });
check(await until(`!!document.querySelector('${card} [data-side-back="${DUNNOCK}"]')`), "Bring back shows with its first reply, with the page still open");
await api("/api/procs/demo-dunnock/messages", { from: "agent", text: "And markdown-it is no faster." });
await api("/api/procs/demo-dunnock/status", { state: "idle", turn: "end" });
check(await until(`document.querySelector('${card} .subx-t small')?.innerText.includes('Replied')`), "its line says it replied");
await click(`${card} [data-sub-toggle]`);
check(await until(`document.querySelector('${card} .subx-res')?.innerText.includes('markdown-it is no faster')`), "closed, it has its latest reply");
await click(`${card} [data-sub-toggle]`);
await shot(process.env.SHOT_BACK);
await click(`${card} [data-side-back]`);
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
