// node shoot.mjs <url> <out.png> <width> [js-to-run-before-shot] [fullPage=1]
// Headless Chrome over CDP: opens <url> (after signing in to the demo), waits, runs optional JS, saves a full-page PNG.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [, , url, out, widthArg, js = "", full = "1", heightArg = "900"] = process.argv;
const width = Number(widthArg || 1440);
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

await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
const base = new URL(url);
await send("Page.navigate", { url: `${base.origin}/test-sign-in?as=demo` });
await sleep(2500);
await send("Page.navigate", { url });
await sleep(5000);
if (js) {
  const r = await evaluate(js.startsWith("@") ? fs.readFileSync(js.slice(1), "utf8") : js);
  if (r !== undefined) console.log(typeof r === "string" ? r : JSON.stringify(r, null, 1));
  await sleep(800);
}
if (out && out !== "-") {
  let clip;
  if (full === "1") {
    const h = await evaluate("Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)");
    await send("Emulation.setDeviceMetricsOverride", { width, height: h, deviceScaleFactor: 2, mobile: width < 600 });
    await sleep(800);
    clip = { x: 0, y: 0, width, height: h, scale: 1 };
  }
  const shot = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip, captureBeyondViewport: true } : {}) });
  fs.writeFileSync(out, Buffer.from(shot.result.data, "base64"));
  console.log("saved", out);
}
ws.close();
chrome.kill();
await sleep(300);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(0);
