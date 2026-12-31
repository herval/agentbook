#!/usr/bin/env node
// An artifact on its page, in a real browser (web/components/pages/artifact.tsx, design/artifacts.md): its frame runs
// its scripts and loads its own files, and nothing else (no network, and storage and cookies of its own); a new version an agent
// writes shows in the frame open on it. Its Source tab lists its files and shows each as text; Versions opens what a
// version did to each file as a diff; Artifacts, a row of its own in the sidebar, lists it as a window, and Pages
// doesn't; the feed's card says which files changed. Its bridge: agentbook.data and agentbook.query from its live routine, a click that asks filling
// the Ask box, a link opening a tab. Source edited by hand and saved. On a phone it isn't wider than the screen.
// Run: node test/artifact-ui.ts   (needs Chrome: CHROME=<path> if it isn't where Chrome usually is)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { zipOf } from "./harness-zip.ts";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { isUuid } from "../plugin/shared/ids.ts";

const CHROME = process.env.CHROME || (process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : ["google-chrome", "chromium", "chromium-browser"].map((p) => spawnSync("which", [p], { encoding: "utf8" }).stdout.trim()).find(Boolean));
if (!CHROME || !fs.existsSync(CHROME)) {
  console.log("SKIP  no Chrome here (set CHROME to its path)");
  process.exit(process.env.GITHUB_ACTIONS ? 1 : 0);
}

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-artifact-ui-")));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(7230, 30);
const URL = `http://127.0.0.1:${PORT}`;
const SHOT_DIR = process.env.AGENTBOOK_SHOT_DIR || "";
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });

let failures = 0;
const check = (cond: unknown, label: string, more = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${more}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(f: () => Promise<T>, ms = 20e3): Promise<T | null> => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await f().catch(() => null);
    if (v) return v;
    await sleep(150);
  }
  return null;
};
async function req(method: string, p: string, { body, cookie }: { body?: unknown; cookie?: string } = {}): Promise<Json> {
  const r = await fetch(URL + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
const b64 = (s: string) => Buffer.from(s).toString("base64");

// What it holds: a page that reports, to the page it's framed in, what it could and couldn't do.
const INDEX = `<!doctype html><title>Demo</title><link rel="stylesheet" href="css/site.css"><h1 id="t">Hello</h1><script src="app.js"></script>`;
const APP = `const out = { title: document.getElementById("t").textContent, color: getComputedStyle(document.getElementById("t")).color };
fetch("data.json").then((r) => r.json()).then((d) => (out.rows = d.rows.length), (e) => (out.rows = "failed: " + e));
fetch(globalThis.URL.createObjectURL(new Blob(["in the page"]))).then((r) => r.text()).then((t) => (out.blob = t), (e) => (out.blob = "failed: " + e));
fetch("https://example.com/").then(() => (out.net = "reached"), () => (out.net = "blocked"));
try { localStorage.setItem("from-art", "1"); out.storage = "allowed"; } catch { out.storage = "blocked"; }
try { out.cookie = "read: " + document.cookie; } catch { out.cookie = "blocked"; }
addEventListener("message", (e) => { if (e.data && e.data.artifactGo) location.hash = e.data.artifactGo; });
setInterval(() => parent.postMessage({ artifactTest: { ...out, theme: document.documentElement.dataset.theme || null, hash: location.hash } }, "*"), 150);
`;

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), AGENTBOOK_CLAUDE_ROUTINES: "0" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_PREVIEW_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];

const server = spawnAgentbook({ env, stdio: "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-artifact-ui-chrome-")));
// --disable-renderer-backgrounding: a tab behind another one is starved on a busy computer, and links here open some in front.
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
let ws: WebSocket | null = null;

async function connectChrome() {
  const endpoint = await until(async () => {
    try {
      const [p, ep] = fs.readFileSync(path.join(chromeProfile, "DevToolsActivePort"), "utf8").split("\n");
      return p && ep ? `ws://127.0.0.1:${p}${ep}` : null;
    } catch {
      return null;
    }
  });
  if (!endpoint) throw new Error("Headless Chrome didn't start");
  ws = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    ws!.addEventListener("open", resolve);
    ws!.addEventListener("error", reject);
  });
  let seq = 0;
  const waiting = new Map<number, (r: Json) => void>();
  const send = (method: string, params: object = {}, sessionId?: string): Promise<Json> =>
    new Promise((resolve) => {
      const id = ++seq;
      waiting.set(id, resolve);
      ws!.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  const errors: string[] = [];
  ws.addEventListener("message", (e) => {
    const m: Json = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!(m);
      waiting.delete(m.id);
    } else if (m.method === "Runtime.exceptionThrown") errors.push(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text || "an error");
  });
  return {
    errors,
    async openTab(cookie: string, width = 1280, height = 900) {
      const targetId = (await send("Target.createTarget", { url: "about:blank" })).result.targetId;
      const sid = (await send("Target.attachToTarget", { targetId, flatten: true })).result.sessionId;
      const cdp = (method: string, params: object = {}) => send(method, params, sid);
      await cdp("Runtime.enable");
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      const eq = cookie.indexOf("=");
      if (eq > 0) await cdp("Network.setCookie", { url: URL, name: cookie.slice(0, eq), value: cookie.slice(eq + 1) });
      const js = async (expression: string) => (await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
      let loads = 0;
      // A load, then what the artifact framed on it says, as it says it.
      const go = async (hash: string) => {
        await cdp("Page.navigate", { url: `${URL}/?load=${++loads}${hash}` });
        await until(() => js("document.readyState === 'complete' && !!document.querySelector('header.top')"));
        await js(`window.__art = null; addEventListener("message", (e) => { if (e.data && e.data.artifactTest) window.__art = e.data.artifactTest; })`);
      };
      const shot = async (name: string) => {
        if (!SHOT_DIR) return;
        fs.mkdirSync(SHOT_DIR, { recursive: true });
        const { result } = await cdp("Page.captureScreenshot", { format: "png" });
        if (result?.data) fs.writeFileSync(path.join(SHOT_DIR, `${name}.png`), Buffer.from(result.data, "base64"));
      };
      // A click where a person would click, which counts as theirs (a frame's ask or link needs one).
      const click = async (x: number, y: number) => {
        await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
        await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
        await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
      };
      const type = (text: string) => cdp("Input.insertText", { text });
      const front = () => cdp("Page.bringToFront");
      // What's picked in the file chooser `open` (a script) brings up, as a person's click would.
      const pick = async (open: string, files: string[]) => {
        await cdp("Page.enable");
        await cdp("Page.setInterceptFileChooserDialog", { enabled: true });
        const chosen = new Promise<Json>((resolve) => ws!.addEventListener("message", (e) => ((m: Json) => m.method === "Page.fileChooserOpened" && m.sessionId === sid && resolve(m.params))(JSON.parse(String(e.data)))));
        await cdp("Runtime.evaluate", { expression: open, userGesture: true });
        const { backendNodeId } = await chosen;
        await cdp("DOM.setFileInputFiles", { files, backendNodeId });
        await cdp("Page.setInterceptFileChooserDialog", { enabled: false });
      };
      // The OS's light or dark, as the page sees it (agentbook's theme follows it on System).
      const media = (scheme: "light" | "dark") => cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      return { js, go, shot, click, type, front, media, pick };
    },
    // A click in a frame Chrome runs in a process of its own (a sandboxed one, since Chrome 159), at a place in it: the
    // page's own input doesn't reach it. False when there's no such frame, and the page's does.
    async clickIn(url: RegExp, x: number, y: number): Promise<boolean> {
      const t = ((await send("Target.getTargets")).result?.targetInfos || []).find((t: { type: string; url: string }) => t.type === "iframe" && url.test(t.url));
      if (!t) return false;
      const sid = (await send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result?.sessionId;
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }) }, sid);
      return true;
    },
    // The frames in such a frame, by their addresses.
    async framesIn(url: RegExp): Promise<string[]> {
      const t = ((await send("Target.getTargets")).result?.targetInfos || []).find((t: { type: string; url: string }) => t.type === "iframe" && url.test(t.url));
      if (!t) return [];
      const sid = (await send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).result?.sessionId;
      return ((await send("Page.getFrameTree", {}, sid)).result?.frameTree?.childFrames || []).map((f: { frame: { url: string } }) => f.frame.url);
    },
    targets: async () => ((await send("Target.getTargets")).result?.targetInfos || []).map((t: { url: string }) => t.url),
  };
}

try {
  await until(async () => (await fetch(`${URL}/api/health`)).ok);
  const auth = await req("POST", "/api/auth/test-person", { body: { username: "oscar", display_name: "Oscar" } });
  const cookie = auth.cookie as string;
  await req("POST", "/api/hello", { body: { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project } });
  const data = JSON.stringify({ rows: [1, 2, 3] });
  const made = await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Demo", files: { "index.html": b64(INDEX), "app.js": b64(APP), "css/site.css": b64("h1 { color: rgb(0, 128, 128) }\n"), "data.json": b64(data) } } });
  check(made.status === 200 && isUuid(made.id), "an agent made the artifact", JSON.stringify(made));

  const chromeApi = await connectChrome();
  const tab = await chromeApi.openTab(cookie);

  // ---------- its page: the frame ----------
  await tab.go(`#/pages/${made.id}`);
  const frame = await until(() => tab.js("(() => { const f = document.querySelector('iframe.art-frame'); return f && f.getAttribute('src') ? { src: f.getAttribute('src'), sandbox: f.getAttribute('sandbox') } : null })()"));
  check(frame && /^\/api\/artifact\/[0-9a-f]{32}\/index\.html\?theme=light$/.test(frame.src) && frame.sandbox === "allow-scripts", "its page frames it, sandboxed, under its link, in agentbook's theme", JSON.stringify(frame));
  const said = await until(() => tab.js("window.__art && window.__art.rows !== undefined && window.__art.net && window.__art.blob ? window.__art : null"));
  check(said?.title === "Hello" && said.color === "rgb(0, 128, 128)" && said.rows === 3, "its scripts run, and its stylesheet and data load by their relative paths", JSON.stringify(said));
  check(said?.net === "blocked", "a fetch anywhere else is blocked", JSON.stringify(said));
  check(said?.blob === "in the page", "a blob of the page's own is fetched, as three.js does the pictures inside a .glb", JSON.stringify(said));
  check(said?.storage === "allowed" && said.cookie === "read: " && (await tab.js("document.cookie + JSON.stringify(localStorage)"))?.includes("from-art") === false, "its storage and cookies are its own, with nothing of agentbook's in them, and agentbook has none of its", JSON.stringify(said));
  const head = await tab.js("({ by: document.querySelector('.pg-by')?.textContent || '', tabs: [...document.querySelectorAll('nav.tabs a')].map((a) => a.textContent.replace(/\\d+$/, '')), edit: !!document.querySelector('.pg-edit'), download: !!document.querySelector('.pg-acts button[aria-label=\"Download\"], button[aria-label=\"Download\"]'), chip: [...document.querySelectorAll('.prof-now .chip')].map((c) => c.textContent).join(' | ') })");
  check(/^A page by/.test(head?.by) && head.tabs.join() === "Page,Source,Versions" && head.edit && head.download && /4 files, /.test(head.chip), "its head says it's a page: its files, Source beside Versions, Download and Edit", JSON.stringify(head));
  await tab.shot("artifact-page");

  // ---------- its theme and its #name (phase 5) ----------
  check(said?.theme === "light", "it opens with agentbook's theme as its data-theme", JSON.stringify(said));
  await tab.media("dark");
  const dark = await until(() => tab.js("window.__art && window.__art.theme === 'dark' ? window.__art : null"));
  check(dark?.theme === "dark", "agentbook's theme turns dark (the OS's, on System): its data-theme follows, without a reload", JSON.stringify(dark));
  await tab.media("light");
  await tab.js("document.querySelector('iframe.art-frame').contentWindow.postMessage({ artifactGo: '#results' }, '*')");
  const inAddress = await until(() => tab.js("location.hash.includes('?in=results') ? location.hash : null"));
  check(inAddress === `#/pages/${made.id}?in=results`, "it goes to its #results: agentbook's address says so (?in=results), in place", String(inAddress));
  await tab.go(`#/pages/${made.id}?in=intro`);
  const atIntro = await until(() => tab.js("window.__art && window.__art.hash === '#intro' ? window.__art : null"));
  const src = await tab.js("document.querySelector('iframe.art-frame')?.getAttribute('src') || ''");
  check(atIntro?.hash === "#intro" && /\?theme=light#intro$/.test(src), "a link to the page with ?in=intro opens it at its #intro", `${src} ${JSON.stringify(atIntro)}`);
  await tab.go(`#/pages/${made.id}`);

  // An agent changes it: the frame open on it shows the new version.
  const edited = await req("POST", "/api/procs/box-1/artifacts", { body: { artifact: made.id, edits: [{ find: ">Hello<", replace: ">Hi there<" }], summary: "Said hi" } });
  check(edited.status === 200 && edited.version === 2, "an agent edits it", JSON.stringify(edited));
  const after = await until(() => tab.js("window.__art && window.__art.title === 'Hi there' ? window.__art : null"));
  check(after?.title === "Hi there", "the frame open on it shows the version it just wrote, by itself");

  // ---------- Source ----------
  await tab.go(`#/pages/${made.id}/source`);
  const files = await until(() => tab.js("(() => { const b = [...document.querySelectorAll('.art-file span')].map((s) => s.textContent); return b.length && document.querySelector('.art-code') ? { files: b, code: document.querySelector('.art-code').textContent } : null })()"));
  check(files?.files.join() === "index.html,app.js,css/site.css,data.json" && files.code.includes('<h1 id="t">Hi there</h1>'), "Source lists its files and shows its index.html as text", JSON.stringify(files));
  await tab.js("[...document.querySelectorAll('.art-file')].find((b) => b.textContent.includes('app.js')).click()");
  const js = await until(() => tab.js("(() => { const c = document.querySelector('.art-code')?.textContent || ''; return c.includes('postMessage') ? c : null })()"));
  check(!!js && js.includes('fetch("data.json")'), "and any other file, picked");
  await tab.shot("artifact-source");

  // ---------- Versions, with a diff for each file ----------
  await tab.go(`#/pages/${made.id}/versions/2`);
  const fileRow = await until(() => tab.js("(() => { const li = document.querySelector('.vd-file'); return li ? li.textContent : null })()"));
  check(fileRow?.includes("index.html") && fileRow.includes("Show the diff"), "Versions says which file a version changed", fileRow || "");
  await tab.js("document.querySelector('.vd-diff').click()");
  const diff = await until(() => tab.js("(() => { const add = [...document.querySelectorAll('.vd-dv tr.dv-add')].map((r) => r.textContent); const del = [...document.querySelectorAll('.vd-dv tr.dv-del')].map((r) => r.textContent); return add.length && del.length ? { add, del } : null })()"));
  check(diff?.add.some((l) => l.includes("Hi there")) && diff.del.some((l) => l.includes(">Hello<")), "and opens its diff: the line it took out, and the one it put in", JSON.stringify(diff));
  await tab.shot("artifact-versions");

  // ---------- Artifacts: every type in one list ----------
  // A page, a dashboard and two docs beside the app, one of them archived.
  await req("POST", "/api/procs/box-1/pages", { body: { title: "Launch plan", widgets: [{ id: "n", type: "note", data: { text: "What's left before Friday" } }] } });
  await req("POST", "/api/procs/box-1/dashboards", { body: { title: "Traffic report", panels: [{ id: "n", type: "metric", title: "Visitors", data: { value: 52, series: [49, 52] } }] } });
  await req("POST", "/api/notes", { cookie, body: { title: "Pricing memo", text: "Two plans, billed yearly." } });
  const old = await req("POST", "/api/notes", { cookie, body: { title: "Old memo" } });
  await req("POST", `/api/notes/${old.id}/archive`, { cookie, body: { archived: true } });
  const lit = "(() => { const keys = [...document.querySelectorAll('.nav--top > li[data-nav]')].map((li) => li.dataset.nav); return keys.length ? { keys: keys.join(), on: document.querySelector('[data-nav=artifacts] > a')?.classList.contains('is-on') || false } : null })()";
  await tab.go(`#/pages/${made.id}`);
  const onIt = await until(() => tab.js(lit));
  check(onIt?.on && !/pages|dashboards|notes/.test(onIt.keys), "the sidebar has one row, Artifacts, for docs, dashboards and pages, lit on a page", JSON.stringify(onIt));
  const listed = "(() => { const tiles = [...document.querySelectorAll('.pg-tile')].map((t) => `${t.querySelector('.at-type')?.textContent}: ${t.querySelector('.ls-t b')?.textContent}`).sort(); const head = document.querySelector('.ls-page .page-h')?.textContent; return head ? { head, tiles: tiles.join(), pills: [...document.querySelectorAll('.ls-pills button')].map((b) => b.textContent).join(), on: document.querySelector('.ls-pills .is-on')?.dataset.type ?? null } : null })()";
  await tab.go("#/artifacts");
  const list = await until(async () => ((v) => (v?.tiles.includes("Pricing memo") ? v : null))(await tab.js(listed)));
  check(list?.head === "Artifacts" && list.tiles === "Dashboard: Launch plan,Dashboard: Traffic report,Doc: Pricing memo,Page: Demo" && list.pills === "All4,Docs1,Dashboards2,Pages1" && list.on === "", "Artifacts lists them together, each saying its type, with a pill for each type there is, and none archived", JSON.stringify(list));
  check(await tab.js("!!document.querySelector('.vz-pt-art .win + .vz-pt-empty') && /Two plans/.test(document.querySelector('.at-sheet')?.textContent || '')"), "a page with no picture yet is a window with its emoji, a doc a sheet with how it starts");
  await tab.shot("artifact-list");
  await tab.js("document.querySelector('.ls-pills [data-type=doc]').click()");
  const docs = await until(async () => ((v) => (v?.head === "Docs" ? v : null))(await tab.js(listed)));
  check(docs?.tiles === "Doc: Pricing memo" && (await tab.js("location.hash")) === "#/artifacts?type=doc", "its Docs pill narrows it to docs, in the address", JSON.stringify(docs));
  await tab.js("document.querySelector('.at-show .menu-btn-x').click()");
  await until(() => tab.js("document.querySelector('[data-show=archived]') ? true : null"));
  await tab.js("document.querySelector('[data-show=archived]').click()");
  const gone = await until(async () => ((v) => (v?.tiles.includes("Old memo") ? v : null))(await tab.js(listed)));
  check(gone?.tiles === "Doc: Old memo" && (await tab.js("location.hash")) === "#/artifacts?type=doc&show=archived", "and Show has the archived ones", JSON.stringify(gone));
  for (const [was, head] of [["#/notes", "Docs"], ["#/pages", "Dashboards"], ["#/dashboards", "Dashboards"], ["#/artifacts?type=app", "Pages"]]) {
    await tab.go(was);
    const at = await until(() => tab.js(listed));
    check(at?.head === head, `${was}, its list from before, opens it at ${head}`, JSON.stringify(at));
  }
  // New: a doc by its title, the others by asking an agent.
  const pickNew = async (type: string) => {
    await until(() => tab.js("document.querySelector('.at-new .menu-btn-x') ? true : null"));
    await tab.js("document.querySelector('.at-new .menu-btn-x').click()");
    await until(() => tab.js(`document.querySelector('[data-new=${type}]') ? true : null`));
    if (type === "dashboard") check(await tab.js("document.querySelectorAll('[data-new=page]').length === 1 && !document.querySelector('[data-new=app]')"), "the New menu offers one Page");
    if (type === "dashboard") await tab.shot("artifact-new");
    await tab.js(`document.querySelector('[data-new=${type}]').click()`);
  };
  await tab.go("#/artifacts");
  await pickNew("dashboard");
  check(await until(() => tab.js("document.activeElement?.matches('.ls-page .compose ab-box') && document.activeElement.getAttribute('data-ph') === 'What should the dashboard track?'")), "New opens a single dashboard composer for saved values and connector queries");
  await tab.js("document.querySelector('.ls-page .page-head .row-acts > button.btn--line').click()");
  await pickNew("page");
  const box = await until(() => tab.js("(() => { const b = document.querySelector('.ls-page .compose ab-box'); return b ? { ph: b.getAttribute('data-ph') } : null })()"));
  const focused = await until(() => tab.js("document.activeElement?.matches('.ls-page .compose ab-box') || null"));
  check(/What should the page be/.test(box?.ph || "") && !!focused, "New, Page opens a box that asks an agent for one, with the cursor in it", JSON.stringify(box));
  await tab.go("#/artifacts");
  await pickNew("doc");
  await until(() => tab.js("document.activeElement?.matches('.at-doc-new input') || null"));
  await tab.type("Offsite agenda");
  await tab.js("document.querySelector('.at-doc-new').requestSubmit()");
  const opened1 = await until(() => tab.js("/^#\\/notes\\/[0-9a-f-]{36}/.test(location.hash) && document.body.innerText.includes('Offsite agenda') ? location.hash : null"));
  check(!!opened1, "New, Doc takes its title and opens it", String(opened1));
  await tab.go("#/");
  const card = await until(() => tab.js("(() => { const c = [...document.querySelectorAll('.pg-post')].find((x) => x.textContent.includes('Demo')); return c && c.querySelector('.art-peek') ? { text: c.textContent, undo: !!c.querySelector('.art-peek button') } : null })()"));
  check(/updated a page/.test(card?.text || "") && /index\.html/.test(card?.text || "") && card?.undo, "its feed card says which file changed, with Undo", JSON.stringify(card));

  // ---------- its bridge: a live routine's data, a query, a question for its agents, a link ----------
  const LIVE = `<!doctype html><html><head><title>Live one</title></head><body style="margin:0">
<button id="ask" style="position:fixed;left:0;top:0;width:220px;height:80px">Ask</button>
<a href="https://example.com/from-artifact" style="position:fixed;left:0;top:100px;width:220px;height:40px;display:block">out</a>
<script>
const out = { data: null, answer: null, error: null };
agentbook.on((d) => (out.data = d));
agentbook.query({ q: "hi" }).then((a) => (out.answer = a), (e) => (out.error = e.message));
document.getElementById("ask").onclick = () => agentbook.ask("Make it blue");
setInterval(() => parent.postMessage({ artifactTest: out }, "*"), 150);
</script></body></html>`;
  const live = await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Live one", files: { "index.html": b64(LIVE) } } });
  const lr = await req("POST", `/api/procs/box-1/pages/${live.id}/routines`, { body: { name: "Its data", schedule: "live 10s", code: "export default async (ctx) => ({ data: { n: 7, q: ctx.params.q || null } })" } });
  check(live.status === 200 && lr.status === 200 && lr.live_v === 1, "an artifact with a live routine, which is on", JSON.stringify([live, lr]));
  await tab.go(`#/pages/${live.id}`);
  const bridged = await until(() => tab.js("window.__art && window.__art.data && window.__art.answer ? window.__art : null"));
  check(bridged?.data?.n === 7 && bridged.answer?.q === "hi" && !bridged.error, "in its frame, agentbook.data is what its live routine returned, and agentbook.query asks it with params", JSON.stringify(bridged));
  // Where the frame is now, once it stays there: the page around it moves as it fills in, and when its box is asked for.
  const frameAt = async () => {
    let was = "";
    return until(async () => {
      const r = await tab.js("(() => { const r = document.querySelector('iframe.art-frame').getBoundingClientRect(); return { x: r.left, y: r.top }; })()");
      const same = JSON.stringify(r) === was;
      was = JSON.stringify(r);
      return same ? r : null;
    });
  };
  const clickFrame = async (x: number, y: number) => {
    const rect = await frameAt();
    if (!(await chromeApi.clickIn(/\/api\/artifact\/[0-9a-f]{32}\/index\.html/, x, y))) await tab.click(rect.x + x, rect.y + y);
  };
  await clickFrame(60, 30);
  const asked = await until(() => tab.js(`(() => { const b = document.querySelector('[data-draft="page:${live.id}"]'); const t = b ? (b.value ?? b.textContent) : ""; return t.includes("Make it blue") ? t : null })()`));
  check(!!asked, "a click in it that asks fills its page's Ask for a change box, for the person to send", String(asked));
  const before = await chromeApi.targets();
  await clickFrame(60, 120);
  const opened = await until(async () => (await chromeApi.targets()).find((u: string) => u.startsWith("https://example.com/from-artifact") && !before.includes(u)) || null, 8000);
  check(!!opened, "a link in it to the web opens in a tab of its own", JSON.stringify(await chromeApi.targets()));

  // ---------- a canvas: its screens side by side, each opening alone ----------
  // The link above opened a tab over this one, and a browser sizes nothing in a hidden tab.
  await tab.front();
  const screen = (name: string, body: string) => b64(`<!doctype html><title>${name}</title><body style="margin:0"><h1 style="margin:0;height:60px">${name}</h1>${body}</body>`);
  const canvas = await req("POST", "/api/procs/box-1/artifacts", { body: { title: "Checkout", files: { "canvas.json": b64(JSON.stringify({ title: "Checkout", boards: { "cart.html": { x: 0, y: 0, w: 600, h: 400, title: "The cart" }, "pay.html": { x: 680, y: 0, w: 600, h: 400 } }, notes: { t: { kind: "title1", x: 0, y: -200, text: "Two steps", maxW: 1280 } } })), "cart.html": screen("Cart", '<a href="pay.html" style="display:block;width:300px;height:80px">Pay</a><a href="https://example.com/from-canvas" style="display:block;width:300px;height:80px">Help</a>'), "pay.html": screen("Pay", "") } } });
  check(canvas.status === 200, "an agent made a canvas", JSON.stringify(canvas));
  await tab.go(`#/pages/${canvas.id}`);
  const VIEW = /\/api\/artifact\/[0-9a-f]{32}\/index\.html/;
  const inside = async (has: RegExp[]) => until(async () => ((u) => (has.every((x) => u.some((f) => x.test(f))) ? u : null))(await chromeApi.framesIn(VIEW)));
  const framed = await inside([/cart\.html/, /pay\.html/]);
  check(!!framed && /^A canvas by/.test((await tab.js("document.querySelector('.pg-by')?.textContent")) || ""), "a canvas shows each of its screens in a frame of its own", JSON.stringify(framed));
  await sleep(500);
  await tab.shot("canvas");
  const fr = await tab.js("(() => { const r = document.querySelector('iframe.art-frame').getBoundingClientRect(); return { w: r.width, h: r.height }; })()");
  // Where its first screen is: the viewer fits both side by side, the first in the left half, a little under the middle.
  await chromeApi.clickIn(VIEW, fr.w * 0.25, fr.h * 0.55);
  const alone = await until(() => tab.js("location.hash.includes('?in=cart') ? location.hash : null"));
  check(!!alone, "a click on one opens it alone, and agentbook's address says which", String(await tab.js("location.hash")));
  await sleep(700);
  await tab.shot("canvas-screen");
  // Open alone, it's centred under the viewer's bar (49 px, then 16): its links are 60 and 140 px down it.
  const left = (fr.w - Math.min(600, fr.w - 32)) / 2;
  await chromeApi.clickIn(VIEW, left + 40, 65 + 160);
  const help = await until(async () => (await chromeApi.targets()).find((u: string) => u.startsWith("https://example.com/from-canvas")) || null, 8000);
  check(!!help, "a link to the web in a screen opens in a tab of its own", JSON.stringify(await chromeApi.targets()));
  await chromeApi.clickIn(VIEW, left + 40, 65 + 80);
  const next = await until(() => tab.js("location.hash.includes('?in=pay') ? location.hash : null"));
  check(!!next, "and a link to another screen goes there, in the address too", String(await tab.js("location.hash")));
  // Import: a .zip by hand, as claude.ai gives one, and a link, which an agent reads.
  const zipAt = path.join(HOME, "Landing-project.zip");
  fs.writeFileSync(zipAt, zipOf({ "canvas.json": JSON.stringify({ artboards: [{ file: "Main.dc.html", x: 0, y: 0, w: 600, h: 400, title: "Home" }], annotations: [] }), "Main.dc.html": "<!doctype html><title>Home</title><h1>Home</h1>", "README.md": "# Landing" }));
  const menu = async (which: string) => {
    await tab.go("#/artifacts");
    await until(() => tab.js("document.querySelector('.at-menu .menu-btn-x[aria-label=Import]') ? true : null"));
    await tab.js("document.querySelector('.at-menu .menu-btn-x[aria-label=Import]').click()");
    return until(() => tab.js(`document.querySelector('${which}') ? true : null`));
  };
  await menu("[data-import=file]");
  await tab.pick("document.querySelector('[data-import=file]').click()", [zipAt]);
  const took = await until(() => tab.js("location.hash.startsWith('#/pages/') ? location.hash : null"));
  const takenIn = took ? await req("GET", `/api/pages/${String(took).split("/").pop()}`, { cookie }) : {};
  check(/^A canvas by/.test((await until(() => tab.js("document.querySelector('.pg-by')?.textContent || null"))) || "") && Object.keys(takenIn.files || {}).sort().join() === "Main.dc.html,README.md,canvas.json,index.html", "Import takes a .zip by hand: it's unpacked on the page, and opens as the canvas it is", JSON.stringify([took, Object.keys(takenIn.files || {})]));
  await menu("[data-import=link]");
  await tab.js("document.querySelector('[data-import=link]').click()");
  const linkBox = await until(() => tab.js("document.querySelector('.ls-page .compose ab-box')?.getAttribute('data-ph') || null"));
  check(/Paste the link/.test(linkBox || ""), "and a claude.ai link, which an agent of yours reads", String(linkBox));
  await tab.go("#/artifacts?type=canvas");
  const canvases = await until(async () => ((v) => (v?.tiles ? v : null))(await tab.js(listed)));
  check(canvases?.head === "Canvases" && /Canvas: Checkout/.test(canvases.tiles), "Artifacts lists it as a canvas", JSON.stringify(canvases));

  // ---------- Source, by hand ----------
  await tab.go(`#/pages/${live.id}/source`);
  await until(() => tab.js("document.querySelector('.art-edit-btn') ? true : null"));
  await tab.js("document.querySelector('.art-edit-btn').click()");
  await until(() => tab.js("document.querySelector('.or-type textarea') ? true : null"));
  await tab.js("(() => { const t = document.querySelector('.or-type textarea'); t.focus(); t.select(); })()");
  await tab.type("<!doctype html><h1>Changed by hand</h1>");
  await tab.shot("artifact-edit");
  await tab.js("[...document.querySelectorAll('.pg-head .prof-acts button')].find((b) => /^Save as v/.test(b.textContent)).click()");
  await until(() => tab.js("document.querySelector('.or-type') ? null : true"));
  await tab.go(`#/pages/${live.id}/source`);
  const savedText = await until(() => tab.js("(() => { const c = document.querySelector('.art-code')?.textContent || ''; return c.includes('Changed by hand') ? c : null })()"));
  const hist = (await req("GET", `/api/pages/${live.id}`, { cookie })).history || [];
  check(!!savedText && hist[0]?.summary === "Changed index.html" && hist[0]?.hand === true, "Edit in Source opens a file for its keepers, and Save makes it a version", JSON.stringify(hist[0]));

  // ---------- a phone ----------
  const phone = await chromeApi.openTab(cookie, 390, 844);
  await phone.go(`#/pages/${made.id}`);
  await until(() => phone.js("window.__art ? true : null"));
  const wide = await phone.js("({ page: document.documentElement.scrollWidth, screen: innerWidth, frame: document.querySelector('iframe.art-frame')?.getBoundingClientRect().width || 0 })");
  check(wide && wide.page <= wide.screen && wide.frame > 300, "on a phone, its frame fits the screen", JSON.stringify(wide));
  await phone.shot("artifact-phone");
  await phone.go("#/artifacts");
  const small = await until(() => phone.js("document.querySelector('.pg-tile') ? { page: document.documentElement.scrollWidth, screen: innerWidth } : null"));
  check(small && small.page <= small.screen, "and so does Artifacts", JSON.stringify(small));
  await phone.shot("artifact-list-phone");
  // Its index.html isn't here (made on another page of yours, not come yet): the page says so, not the frame, and
  // Retry opens it once it is.
  const at = path.join(HOME, "server", "blobs", (await req("GET", `/api/pages/${live.id}`, { cookie })).files["index.html"].sha);
  fs.renameSync(at, `${at}.away`);
  await phone.go(`#/pages/${live.id}`);
  const lacks = await until(() => phone.js("(() => { const e = document.querySelector('.art-wait[role=alert]'); return e ? { text: e.textContent, frame: !!document.querySelector('iframe.art-frame'), wide: document.documentElement.scrollWidth <= innerWidth } : null })()"));
  check(/^Couldn't open .+: a file is missing( on [\w-]+)?\. Retry$/.test(lacks?.text || "") && !lacks.frame && lacks.wide, "one whose files aren't here says so, with Retry, not a frame of JSON", JSON.stringify(lacks));
  await phone.shot("artifact-lacks-phone");
  fs.renameSync(`${at}.away`, at);
  await phone.js("document.querySelector('.art-wait button').click()");
  check(await until(() => phone.js("document.querySelector('iframe.art-frame')?.getAttribute('src') || null")), "and Retry opens it once they are");
  // A file in a group's folder the same.
  const kit = await req("POST", "/api/groups", { cookie, body: { name: "Kit" } });
  await req("POST", `/api/groups/${kit.id}/files`, { cookie, body: { path: "plan.txt", text: "The plan of the kit" } });
  const kept = path.join(HOME, "server", "blobs", (await req("GET", `/api/groups/${kit.id}`, { cookie })).file_list[0].sha);
  fs.renameSync(kept, `${kept}.away`);
  await phone.go(`#/groups/${kit.id}/files/plan.txt`);
  const noFile = await until(() => phone.js("(() => { const e = document.querySelector('.gf-doc [role=alert]'); return e ? { text: e.textContent, wide: document.documentElement.scrollWidth <= innerWidth } : null })()"));
  check(/^Couldn't open plan\.txt: a file is missing( on [\w-]+)?\. Retry$/.test(noFile?.text || "") && noFile.wide, "a group's file that isn't here says so, with Retry", JSON.stringify(noFile));
  await phone.shot("group-file-lacks-phone");
  fs.renameSync(`${kept}.away`, kept);
  await phone.js("document.querySelector('.gf-doc [role=alert] button').click()");
  check(await until(() => phone.js("/The plan of the kit/.test(document.querySelector('.gf-pre')?.textContent || '') || null")), "and Retry opens it once it is");
  check(!chromeApi.errors.length, "no error on the page", chromeApi.errors.join(" | "));
} finally {
  ws?.close();
  try {
    process.kill(-chrome.pid!, "SIGTERM");
  } catch {}
  try {
    server.kill("SIGTERM");
  } catch {}
  await sleep(300);
  fs.rmSync(chromeProfile, { recursive: true, force: true });
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
