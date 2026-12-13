// node mention-shoot.mjs <base> <out-prefix> <thread-id> <width> [height]
// Headless Chrome over CDP: signs in to a demo agentbook, opens a thread, types @ in its reply box, screenshots the @
// list, and dumps the page's DOM (the list included) to <out-prefix>.html.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [, , base, out, thread, widthArg = "1440", heightArg = "900"] = process.argv;
const width = Number(widthArg);
const height = Number(heightArg);
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "shot-"));
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--disable-features=MacAppCodeSignClone", "--disable-backgrounding-occluded-windows", "--hide-scrollbars", "--no-first-run", `--window-size=${width},${height}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise((res, rej) => {
  let buf = "";
  chrome.stderr.on("data", (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) res(m[1]);
  });
  setTimeout(() => rej(new Error("no devtools")), 15000);
});
const port = new URL(wsUrl).port;
const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const page = targets.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const waiting = new Map();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) {
    waiting.get(m.id)(m);
    waiting.delete(m.id);
  }
});
const send = (method, params = {}) =>
  new Promise((res) => {
    const i = ++id;
    waiting.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const shot = async (file, clip) => {
  const r = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  fs.writeFileSync(file, Buffer.from(r.result.data, "base64"));
  console.log("wrote", file);
};

await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
await send("Page.navigate", { url: `${base}/test-sign-in?as=demo` });
await sleep(2500);
await send("Page.navigate", { url: `${base}/#/threads/${thread}` });
await sleep(7000);
const box = await evaluate(`(() => { const b = [...document.querySelectorAll('[contenteditable="true"]')].pop(); if (!b) return null; b.scrollIntoView({ block: "center" }); b.focus(); const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`);
console.log("box", box);
await send("Input.insertText", { text: "@" });
await sleep(1500);
await shot(`${out}.png`);
const html = await evaluate(`document.documentElement.outerHTML`);
fs.writeFileSync(`${out}.html`, html);
console.log("wrote", `${out}.html`, html.length, "pop", await evaluate(`!!document.querySelector('.mention-pop')`));
ws.close();
chrome.kill();
process.exit(0);
