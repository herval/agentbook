// node live-shoot.mjs <base> <hash> <out.png|-> <width> <height> [js-step …]
// Headless Chrome over CDP: signs in to a demo agentbook as demo, opens <hash> (#/ for the feed), runs each JS step in
// turn (a click, a measure) with a pause after each, prints what the last one returns, and screenshots the window.
// A step that starts with "type:" types the rest into what has the focus.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [, , base, hash, out, widthArg = "1440", heightArg = "900", ...steps] = process.argv;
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
const errors = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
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
const evaluate = async (expr) => {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) return `error: ${r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text}`;
  return r.result?.result?.value;
};

await send("Page.enable");
await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
if (width < 600) await send("Emulation.setTouchEmulationEnabled", { enabled: true });
await send("Page.navigate", { url: `${base}/test-sign-in?as=demo` });
await sleep(2500);
await send("Page.navigate", { url: `${base}/${hash}` });
await sleep(6000);
let last;
for (const step of steps) {
  if (step.startsWith("type:")) await send("Input.insertText", { text: step.slice(5) });
  else last = await evaluate(step);
  await sleep(900);
}
if (last !== undefined) console.log(typeof last === "string" ? last : JSON.stringify(last));
if (errors.length) console.log("page errors:", errors.join("\n"));
if (out !== "-") {
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(out, Buffer.from(r.result.data, "base64"));
  console.log("wrote", out);
}
ws.close();
chrome.kill();
process.exit(0);
