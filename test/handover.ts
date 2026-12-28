#!/usr/bin/env node
// A handover: an agent drafts work for another of its person's agents (ab_draft kind "handover"), and their click
// starts that agent. ab_show lists the person's other agents by id; the draft is taken only for one of theirs that can
// join a thread, and keeps its id for the page's button; the button brings it in as a guest in the thread, with the
// prompt, working where the thread does.
// Run: node test/handover.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createGate } from "../plugin/cli/gate.ts";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Agentbook } from "./harness.ts";
import type { Json } from "./harness-types.ts";

let failures = 0;
const check = (cond: unknown, label: string, extra: unknown = ""): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && extra ? `  [${extra}]` : ""}`);
  if (!cond) failures++;
};

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-handover-"));
const APP = path.join(HOME, "app");
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
createGate({ home: APP }).allow(project);
const FAKE = path.join(HOME, "fake-claude");
const PERSONAL = path.join(HOME, "claude-personal");
for (const d of [FAKE, PERSONAL]) fs.mkdirSync(d, { recursive: true });
// Each Claude Code agent writes what it was started with to its own config folder.
const wrapper = path.join(HOME, "claude");
fs.writeFileSync(wrapper, `#!/usr/bin/env node\nprocess.env.FAKE_CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR;\nawait import(${JSON.stringify(path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"))});\n`, { mode: 0o755 });
const PORT = testPort(6900);
const URL = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, AGENTBOOK_HOME: APP, AGENTBOOK_MACHINE: "box", AGENTBOOK_PORT: String(PORT), AGENTBOOK_CLAUDE: wrapper, CLAUDE_CONFIG_DIR: FAKE, AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_ANTIGRAVITY: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE_ROUTINES: "0", AGENTBOOK_RUNTIME_MS: "200", AGENTBOOK_CLONE_DIR: path.join(HOME, "clones") };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_SERVER", "AGENTBOOK_URL", "AGENTBOOK_PROC", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_OWNER", "AGENTBOOK_AGENT_ID", "CLAUDE_JOB_DIR"]) delete env[k];

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = { text };
  }
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
async function until<T>(f: () => Promise<T> | T, ms = 10e3): Promise<T> {
  for (const end = Date.now() + ms; ; await sleep(100)) {
    const v = await f();
    if (v || Date.now() > end) return v;
  }
}

// The thread's page in headless Chrome, when there's one here: what it shows, and a click on its button. Without
// Chrome, the button's request is sent as the page sends it. `AGENTBOOK_SHOT_DIR` keeps a screenshot of the card.
const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
const hasChrome = !!CHROME && fs.existsSync(CHROME);
const profile = path.join(HOME, "chrome");
let chrome: ChildProcess | null = null;
let ws: WebSocket | null = null;
async function openPage(url: string, cookie: string) {
  fs.mkdirSync(profile, { recursive: true });
  chrome = spawnTied(CHROME!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--disable-features=MacAppCodeSignClone", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
  const endpoint = await until(() => {
    try {
      const [p, ep] = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n");
      return p && ep ? `ws://127.0.0.1:${p}${ep}` : null;
    } catch {
      return null;
    }
  });
  if (!endpoint) throw new Error("Headless Chrome didn't start");
  ws = new WebSocket(endpoint);
  await new Promise((resolve, reject) => (ws!.addEventListener("open", resolve), ws!.addEventListener("error", reject)));
  let seq = 0;
  const waiting = new Map<number, (r: Json) => void>();
  ws.addEventListener("message", (e) => {
    const m: Json = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) (waiting.get(m.id)!(m), waiting.delete(m.id));
  });
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, resolve);
      ws!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
  const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
  const cdp = (method: string, params: object = {}) => send(method, params, sid);
  await cdp("Runtime.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1100, height: 900, deviceScaleFactor: 2, mobile: false });
  const eq = cookie.indexOf("=");
  await cdp("Network.setCookie", { url: URL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
  await cdp("Page.navigate", { url });
  const js = async (expression: string) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
  const shot = async (name: string, selector: string) => {
    const dir = process.env.AGENTBOOK_SHOT_DIR;
    if (!dir) return;
    await js(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: "center" })`);
    await sleep(300);
    fs.mkdirSync(dir, { recursive: true });
    const { result } = await cdp("Page.captureScreenshot", { format: "png" });
    if (result?.data) fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(result.data, "base64"));
  };
  return { js, shot };
}

let server: Agentbook;
try {
  server = spawnAgentbook({ env, stdio: "ignore" });
  await until(() => fetch(URL + "/api/health").then((r) => r.ok).catch(() => false));
  const cookie = (await req("POST", "/api/auth/test-person", { body: { username: "owner" } })).cookie;
  const owner = { get: (p: string) => req("GET", p, { cookie }), post: (p: string, body?: unknown) => req("POST", p, { cookie, body: body || {} }) };
  await until(async () => (await owner.get("/api/runtimes?machine=box")).runtimes?.some((r: Json) => r.kind === "claude-code" && r.ok));
  const personal = await owner.post("/api/agents?machine=box", { kind: "claude-code", name: "Personal Claude", config_dir: PERSONAL });
  check(personal.status === 200 && personal.id, "a second Claude Code agent, with its own config folder", JSON.stringify(personal));

  // The thread that hands it over, on the machine's own Claude.
  await req("POST", "/api/hello", { body: { proc: "p-host", label: "jacamar", agent: "Claude", session_id: "sess-host", cwd: project } });
  const host = { get: (p: string) => req("GET", `/api/procs/p-host${p}`), post: (p: string, body?: unknown) => req("POST", `/api/procs/p-host${p}`, { body }) };

  const shown = (await req("GET", "/api/show?proc=p-host")).text || "";
  const theirs = shown.split("\n").filter((l) => /^ {2}\S/.test(l) && / agent:/.test(l));
  check(/Your person's other agents/.test(shown) && theirs.some((l) => l.includes("Personal Claude") && l.includes(`agent:${personal.id}`) && l.includes("on box")), "ab_show lists the person's other agents, by id and machine", shown);
  check(!theirs.some((l) => /^ {2}Claude /.test(l)), "but not the agent that's asking", theirs.join("\n"));

  const nobody = await host.post("/shape", { draft: { kind: "handover", to: "Gemini", body: "Rerun the export" } });
  check(nobody.status === 404 && /no agent Gemini/.test(nobody.error) && nobody.error.includes(`Personal Claude (agent:${personal.id}, on box)`), "a handover to an agent they don't have is refused, saying which they have", JSON.stringify(nobody));
  const self = await host.post("/shape", { draft: { kind: "handover", to: "Claude", body: "Rerun the export" } });
  check(self.status === 400 && /That's you/.test(self.error), "nor to the agent handing it over", JSON.stringify(self));
  check(/prompt/.test((await host.post("/shape", { draft: { kind: "handover", to: "Personal Claude" } })).error || ""), "nor one with no prompt");

  const prompt = "Rerun the Drive export with your Google Drive connector, then save the CSV in exports/.";
  const made = await host.post("/shape", { draft: { kind: "handover", to: "personal claude", title: "Drive export", body: prompt } });
  check(made.status === 200, "a handover named by its agent's name, in any case, is taken", JSON.stringify(made));
  await host.post("/messages", { from: "agent", text: "I don't have the Drive connector here: Personal Claude does." });
  const detail = await until(async () => {
    const d = await owner.get("/api/sessions/sess-host");
    return (d.messages || []).some((m: Json) => m.shape?.drafts?.length) && d;
  });
  const draft = (detail?.messages || []).find((m: Json) => m.shape?.drafts?.length)?.shape.drafts[0];
  check(draft?.kind === "handover" && draft.to === personal.id && draft.title === "Drive export" && draft.body === prompt, "the reply carries it, naming the agent by its id for the button", JSON.stringify(draft));

  // The button: that agent joins the thread, in a thread of its own, with the prompt.
  if (hasChrome) {
    const page = await openPage(`${URL}/#/threads/sess-host`, cookie);
    const card = await until(() => page.js(`(() => {
      const c = document.querySelector("[data-handover]");
      return c && { agent: c.getAttribute("data-handover"), kind: c.querySelector(".rs-kind")?.textContent, buttons: [...c.querySelectorAll("button")].map((b) => b.textContent.trim()), text: c.textContent };
    })()`));
    check(card?.agent === personal.id && /Handover to Personal Claude/.test(card.kind) && card.buttons[0] === "Start Personal Claude" && card.buttons.includes("Edit") && card.text.includes("Drive export") && card.text.includes("Rerun the Drive export") && /in this thread's folder/.test(card.text), "the reply shows the handover: to whom, what for, the prompt, where it'll work, and its button", JSON.stringify(card));
    await page.shot("handover-card", "[data-handover]");
    await page.js(`[...document.querySelectorAll("[data-handover] button")].find((b) => b.textContent.trim() === "Start Personal Claude").click()`);
    const taken = await until(() => page.js(`(() => { const t = document.querySelector("[data-handover] .rs-done")?.textContent || ""; return /took it/.test(t) && t; })()`), 15e3);
    check(/Personal Claude took it/.test(String(taken || "")), "once it's in, the card says it took it, with its thread", taken);
    await page.shot("handover-taken", "[data-handover]");
  } else {
    console.log("SKIP  the page itself: no Chrome here (set CHROME to its path); sending the button's request instead");
    const went = await owner.post("/api/sessions/sess-host/guests", { agent: draft.to, text: draft.body });
    check(went.status === 200 && went.guest, "the click brings it in as a guest", JSON.stringify(went));
  }
  const calls = await until(() => {
    const f = path.join(PERSONAL, "calls.jsonl");
    const t = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
    return t.includes("Rerun the Drive export") && t;
  });
  const started = String(calls || "").trim().split("\n").map((l) => JSON.parse(l)).find((c) => JSON.stringify(c).includes("Rerun the Drive export"));
  check(!!started && String(started.args?.[0] || "").startsWith(prompt), "Personal Claude starts with the drafted prompt, as the person's", String(calls).slice(0, 600));
  check(!!started && started.cwd === fs.realpathSync(project), "in the thread's folder", started?.cwd);
  check(!fs.existsSync(path.join(FAKE, "calls.jsonl")) || !fs.readFileSync(path.join(FAKE, "calls.jsonl"), "utf8").includes("Rerun the Drive export"), "and the thread's own agent isn't sent it");
  const after = await until(async () => ((await owner.get("/api/sessions/sess-host")).guests || []).length && (await owner.get("/api/sessions/sess-host")));
  const replyAt = (detail?.messages || []).find((m: Json) => m.shape?.drafts?.length)?.at;
  check(after?.guests?.some((g: Json) => g.agent === personal.id && String(g.at || "") >= String(replyAt || "~")), "the thread lists it as its guest since after the reply, which the card shows as taken", JSON.stringify({ replyAt, guests: after?.guests }));
} finally {
  ws?.close();
  try {
    if (chrome?.pid) process.kill(-chrome.pid, "SIGTERM");
  } catch {}
  if (server) {
    const gone = new Promise((r) => server.once("exit", r));
    server.kill("SIGTERM");
    await gone;
  }
  fs.rmSync(HOME, { recursive: true, force: true });
}

if (failures) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log("\nall passed");
