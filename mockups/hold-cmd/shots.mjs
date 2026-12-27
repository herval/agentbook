// node shots.mjs <jobs.json>: headless Chrome over CDP, one browser for every job.
// A job: { url, out?, save?, width, height, js?, pref? }: js runs before the shot, and save keeps what it returns.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const jobs = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "shot-"));
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${dir}`, "--disable-features=MacAppCodeSignClone", "--hide-scrollbars", "--no-first-run", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise((res, rej) => {
  let buf = "";
  chrome.stderr.on("data", (d) => {
    buf += d;
    const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
    if (m) res(m[1]);
  });
  setTimeout(() => rej(new Error("no devtools")), 15000);
});
const targets = await (await fetch(`http://127.0.0.1:${new URL(wsUrl).port}/json`)).json();
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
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
const send = (method, params = {}) => new Promise((res) => {
  const i = ++id;
  waiting.set(i, res);
  ws.send(JSON.stringify({ id: i, method, params }));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evaluate = async (expression) => {
  const r = (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result;
  if (r?.exceptionDetails) console.log("js error:", r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r?.result?.value;
};
// Until the page stops changing, up to `max`.
const settle = async (max = 8000) => {
  let last = "";
  let same = 0;
  for (const end = Date.now() + max; Date.now() < end && same < 4; ) {
    await sleep(200);
    const now = await evaluate("document.readyState + document.body.innerHTML.length + ':' + [...document.images].filter((i) => !i.complete).length");
    same = now === last ? same + 1 : 0;
    last = now;
  }
};
await send("Page.enable");
if (process.env.BEFORE) await send("Page.addScriptToEvaluateOnNewDocument", { source: fs.readFileSync(process.env.BEFORE, "utf8") });
const signed = new Set();
for (const j of jobs) {
  const { width = 1440, height = 900 } = j;
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
  const { origin, protocol } = new URL(j.url);
  if (protocol === "http:" && !j.anon && !signed.has(origin)) {
    await send("Page.navigate", { url: `${origin}/test-sign-in?as=demo` });
    await settle();
    signed.add(origin);
  }
  if (j.pref) await evaluate(`Object.entries(${JSON.stringify(j.pref)}).forEach(([k, v]) => localStorage.setItem(k, v))`);
  await send("Page.navigate", { url: "about:blank" });
  await send("Page.navigate", { url: j.url });
  await settle();
  if (j.js) {
    const r = await evaluate(j.js.startsWith("@") ? fs.readFileSync(j.js.slice(1), "utf8") : j.js);
    if (j.save) fs.writeFileSync(j.save, r);
    else if (r !== undefined) console.log(typeof r === "string" ? r : JSON.stringify(r, null, 1));
    await settle(3000);
  }
  if (j.out) fs.writeFileSync(j.out, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).result.data, "base64"));
  console.log("done", j.out || j.save);
}
ws.close();
chrome.kill();
process.exit(0);
