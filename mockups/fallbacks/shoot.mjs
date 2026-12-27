// node shoot.mjs <out-dir>: index.html's states in Chrome, at a desktop's width and a phone's.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const out = process.argv[2] || import.meta.dirname;
const page = `file://${import.meta.dirname}/index.html`;
const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "shot-"));
const chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--disable-features=MacAppCodeSignClone", "--hide-scrollbars", "--no-first-run", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const url = await new Promise((res, rej) => { let b = ""; chrome.stderr.on("data", (d) => { b += d; const m = b.match(/listening on (ws:\/\/\S+)/); if (m) res(m[1]); }); setTimeout(() => rej(Error("no Chrome")), 15000); });
const root = `http://127.0.0.1:${new URL(url).port}`;
async function shot([name, query, width, height, act]) {
  const t = await (await fetch(`${root}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0; const wait = new Map();
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); wait.get(m.id)?.(m); if (m.method === "Runtime.exceptionThrown") console.log(name, m.params.exceptionDetails.exception?.description); });
  const send = (method, params = {}) => new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send("Page.enable"); await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
  await send("Page.navigate", { url: page + query });
  await new Promise((r) => setTimeout(r, 1500));
  const r = await send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async()=>{${act || ""};document.querySelector('${query.includes("view=thread") ? "#mk-thread" : "#fbk"}').scrollIntoView({block:'${query.includes("view=thread") ? "start" : "center"}'});await new Promise(r=>setTimeout(r,200));return JSON.stringify({wide:document.documentElement.scrollWidth-innerWidth,rows:[...document.querySelectorAll('.fbk-t')].map(x=>x.innerText)})})()` });
  console.log(name, r.result?.result?.value || JSON.stringify(r.result));
  const p = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(out, `${name}.png`), Buffer.from(p.result.data, "base64"));
  ws.close();
}
const drag = `const g=document.querySelector('[data-i="2"] .fbk-grip'),r=g.getBoundingClientRect(),ev=(t,el,y)=>el.dispatchEvent(new PointerEvent(t,{bubbles:true,clientX:r.x+5,clientY:y}));ev('pointerdown',g,r.y+20);ev('pointermove',window,r.y-90);ev('pointerup',window,r.y-90)`;
const add = `document.querySelector('[data-remove="2"]').click();document.querySelector('[data-add]').click()`;
await Promise.all([
  ["desktop", "", 1320, 900], ["edit", "?edit=0", 1320, 900], ["empty", "?empty", 1320, 900], ["dragged", "", 1320, 900, drag],
  ["phone", "", 390, 844], ["phone-add", "", 390, 844, add], ["thread", "?view=thread", 900, 560], ["thread-off", "?view=thread&off", 900, 560], ["phone-thread", "?view=thread&off", 390, 700],
].map(shot));
chrome.kill();
