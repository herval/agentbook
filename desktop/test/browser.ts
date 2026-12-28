// The person's browser, while the app is tried (try.ts): Chrome in a window, told what to do over its debugging port.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const AT = process.platform === "win32" ? ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"] : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
type Said = { id?: number; result?: { targetInfos?: { type: string; targetId: string }[]; sessionId?: string; result?: { value?: unknown } } };

export async function browser(url: string, { x = 40, y = 40, w = 760, h = 640 } = {}): Promise<{ js: (code: string) => Promise<unknown>; go: (url: string) => Promise<unknown>; close: () => void }> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-try-chrome-"));
  const chrome: ChildProcess = spawn(AT.find((p) => fs.existsSync(p)) || "google-chrome", ["--remote-debugging-port=0", `--user-data-dir=${profile}`, "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--disable-search-engine-choice-screen", "--password-store=basic", "--disable-features=Translate", `--window-position=${x},${y}`, `--window-size=${w},${h}`, url], { stdio: "ignore" });
  let port = "";
  for (let i = 0; i < 100 && !port; i++) {
    await new Promise((r) => setTimeout(r, 200));
    try {
      const [p, at] = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n");
      if (at) port = `ws://127.0.0.1:${p}${at}`;
    } catch {}
  }
  const ws = new WebSocket(port);
  await new Promise((done, no) => (ws.addEventListener("open", done), ws.addEventListener("error", no)));
  let seq = 0;
  const waiting = new Map<number, (m: Said) => void>();
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)) as Said;
    if (m.id) waiting.get(m.id)?.(m), waiting.delete(m.id);
  });
  const send = (method: string, params: object = {}, sessionId?: string) =>
    new Promise<Said>((done, no) => {
      waiting.set(++seq, done);
      setTimeout(() => no(new Error(`The browser didn't answer ${method}.`)), 20e3).unref();
      ws.send(JSON.stringify({ id: seq, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const page = (await send("Target.getTargets")).result?.targetInfos?.find((t) => t.type === "page");
  const session = (await send("Target.attachToTarget", { targetId: page?.targetId, flatten: true })).result?.sessionId;
  const js = async (expression: string) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true }, session)).result?.result?.value;
  return { js, go: (to) => send("Page.navigate", { url: to }, session), close: () => void chrome.kill() };
}
