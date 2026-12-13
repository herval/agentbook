// node shoot.mjs <base> <out-prefix> <width> [height]
// Headless Chrome over CDP: signs in to a demo agentbook (<base>/test-sign-in?as=demo), opens the feed, screenshots the
// top of it, then opens each composer menu in turn and screenshots that, and dumps the page's DOM to <out-prefix>.html.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [, , base, out, widthArg = "1440", heightArg = "900"] = process.argv;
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
await send("Page.navigate", { url: `${base}/#/` });
await sleep(6000);
await shot(`${out}-feed.png`);
// Each composer menu, opened in turn.
const n = await evaluate(`document.querySelectorAll('.compose .launch-opts .pk > button, .compose .launch-opts button.pk, .compose .launch-opts [aria-haspopup]').length`);
console.log("menus", n, await evaluate(`[...document.querySelectorAll('.compose .launch-opts [aria-haspopup]')].map(b=>b.getAttribute('aria-label')||b.textContent.trim()).join(' | ')`));
const box = await evaluate(`(()=>{const r=document.querySelector('.compose')?.getBoundingClientRect();return r&&{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
console.log("composer", JSON.stringify(box));
fs.writeFileSync(`${out}.html`, await evaluate(`'<!doctype html>'+document.documentElement.outerHTML`));
for (let i = 0; i < (n || 0); i++) {
  await evaluate(`document.querySelectorAll('.compose .launch-opts [aria-haspopup]')[${i}].click()`);
  await sleep(700);
  await shot(`${out}-menu${i}.png`, box ? { x: 0, y: Math.max(0, box.y - 20), width, height: Math.min(height, 720) } : undefined);
  await evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await sleep(300);
}
ws.close();
chrome.kill();
