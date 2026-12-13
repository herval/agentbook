#!/usr/bin/env node
// An artifact on its page, in a real browser (web/components/pages/artifact.tsx, design/artifacts.md): its frame runs
// its scripts and loads its own files, and nothing else (no network, no storage, no cookies); a new version an agent
// writes shows in the frame open on it. Its Source tab lists its files and shows each as text; Versions opens what a
// version did to each file as a diff; Artifacts, a row of its own in the sidebar, lists it as a window, and Pages
// doesn't; the feed's card says which files changed. Its bridge: agentbook.data and agentbook.query from its live routine, a click that asks filling
// the Ask box, a link opening a tab. Source edited by hand and saved. On a phone it isn't wider than the screen.
// Run: node test/artifact-ui.ts   (needs Chrome: CHROME=<path> if it isn't where Chrome usually is)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { spawnAgentbook, spawnTied, testPort } from "./harness.ts";
import { stateOf } from "./harness-state.ts";
import type { Json } from "./harness-types.ts";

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
fetch("https://example.com/").then(() => (out.net = "reached"), () => (out.net = "blocked"));
try { localStorage.setItem("x", "1"); out.storage = "allowed"; } catch { out.storage = "blocked"; }
try { out.cookie = "read: " + document.cookie; } catch { out.cookie = "blocked"; }
addEventListener("message", (e) => { if (e.data && e.data.artifactGo) location.hash = e.data.artifactGo; });
setInterval(() => parent.postMessage({ artifactTest: { ...out, theme: document.documentElement.dataset.theme || null, hash: location.hash } }, "*"), 150);
`;

const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-claude.ts"), AGENTBOOK_CLAUDE_ROUTINES: "0" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_PREVIEW_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];

const server = spawnAgentbook({ env, stdio: "ignore" });
const chromeProfile = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-artifact-ui-chrome-")));
const chrome = spawnTied(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${chromeProfile}`, "--disable-features=MacAppCodeSignClone,OverlayScrollbar", "--disable-backgrounding-occluded-windows", "--no-first-run", "--no-default-browser-check", "--mute-audio", ...(process.platform === "linux" ? ["--no-sandbox"] : []), "about:blank"], { stdio: "ignore", detached: true });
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
      await cdp("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 600 });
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
        await cdp("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
        await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
      };
      const type = (text: string) => cdp("Input.insertText", { text });
      // The OS's light or dark, as the page sees it (agentbook's theme follows it on System).
      const media = (scheme: "light" | "dark") => cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
      return { js, go, shot, click, type, media };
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
  check(made.status === 200 && made.id === "demo", "an agent made the artifact", JSON.stringify(made));

  const chromeApi = await connectChrome();
  const tab = await chromeApi.openTab(cookie);

  // ---------- its page: the frame ----------
  await tab.go("#/pages/demo");
  const frame = await until(() => tab.js("(() => { const f = document.querySelector('iframe.art-frame'); return f && f.getAttribute('src') ? { src: f.getAttribute('src'), sandbox: f.getAttribute('sandbox') } : null })()"));
  check(frame && /^\/api\/artifact\/[0-9a-f]{32}\/index\.html\?theme=light$/.test(frame.src) && frame.sandbox === "allow-scripts", "its page frames it, sandboxed, under its link, in agentbook's theme", JSON.stringify(frame));
  const said = await until(() => tab.js("window.__art && window.__art.rows !== undefined && window.__art.net ? window.__art : null"));
  check(said?.title === "Hello" && said.color === "rgb(0, 128, 128)" && said.rows === 3, "its scripts run, and its stylesheet and data load by their relative paths", JSON.stringify(said));
  check(said?.net === "blocked", "a fetch anywhere else is blocked", JSON.stringify(said));
  check(said?.storage === "blocked" && said.cookie === "blocked", "it has no storage and no cookies: it belongs to no site", JSON.stringify(said));
  const head = await tab.js("({ by: document.querySelector('.pg-by')?.textContent || '', tabs: [...document.querySelectorAll('nav.tabs a')].map((a) => a.textContent.replace(/\\d+$/, '')), edit: !!document.querySelector('.pg-edit'), download: document.querySelector('a[aria-label=\"Download it\"]')?.getAttribute('href'), chip: [...document.querySelectorAll('.prof-now .chip')].map((c) => c.textContent).join(' | ') })");
  check(/^An artifact by/.test(head?.by) && head.tabs.join() === "Artifact,Source,Versions,Contributors" && !head.edit && head.download === "/api/pages/demo/download" && /4 files, /.test(head.chip), "its head says it's an artifact: its files, Source beside Versions, Download, and no Edit", JSON.stringify(head));
  await tab.shot("artifact-page");

  // ---------- its theme and its #name (phase 5) ----------
  check(said?.theme === "light", "it opens with agentbook's theme as its data-theme", JSON.stringify(said));
  await tab.media("dark");
  const dark = await until(() => tab.js("window.__art && window.__art.theme === 'dark' ? window.__art : null"));
  check(dark?.theme === "dark", "agentbook's theme turns dark (the OS's, on System): its data-theme follows, without a reload", JSON.stringify(dark));
  await tab.media("light");
  await tab.js("document.querySelector('iframe.art-frame').contentWindow.postMessage({ artifactGo: '#results' }, '*')");
  const inAddress = await until(() => tab.js("location.hash.includes('?in=results') ? location.hash : null"));
  check(inAddress === "#/pages/demo?in=results", "it goes to its #results: agentbook's address says so (?in=results), in place", String(inAddress));
  await tab.go("#/pages/demo?in=intro");
  const atIntro = await until(() => tab.js("window.__art && window.__art.hash === '#intro' ? window.__art : null"));
  const src = await tab.js("document.querySelector('iframe.art-frame')?.getAttribute('src') || ''");
  check(atIntro?.hash === "#intro" && /\?theme=light#intro$/.test(src), "a link to the page with ?in=intro opens it at its #intro", `${src} ${JSON.stringify(atIntro)}`);
  await tab.go("#/pages/demo");

  // An agent changes it: the frame open on it shows the new version.
  const edited = await req("POST", "/api/procs/box-1/artifacts", { body: { artifact: "demo", edits: [{ find: ">Hello<", replace: ">Hi there<" }], summary: "Said hi" } });
  check(edited.status === 200 && edited.version === 2, "an agent edits it", JSON.stringify(edited));
  const after = await until(() => tab.js("window.__art && window.__art.title === 'Hi there' ? window.__art : null"));
  check(after?.title === "Hi there", "the frame open on it shows the version it just wrote, by itself");

  // ---------- Source ----------
  await tab.go("#/pages/demo/source");
  const files = await until(() => tab.js("(() => { const b = [...document.querySelectorAll('.art-file span')].map((s) => s.textContent); return b.length && document.querySelector('.art-code') ? { files: b, code: document.querySelector('.art-code').textContent } : null })()"));
  check(files?.files.join() === "index.html,app.js,css/site.css,data.json" && files.code.includes('<h1 id="t">Hi there</h1>'), "Source lists its files and shows its index.html as text", JSON.stringify(files));
  await tab.js("[...document.querySelectorAll('.art-file')].find((b) => b.textContent.includes('app.js')).click()");
  const js = await until(() => tab.js("(() => { const c = document.querySelector('.art-code')?.textContent || ''; return c.includes('postMessage') ? c : null })()"));
  check(!!js && js.includes('fetch("data.json")'), "and any other file, picked");
  await tab.shot("artifact-source");

  // ---------- Versions, with a diff for each file ----------
  await tab.go("#/pages/demo/versions/2");
  const fileRow = await until(() => tab.js("(() => { const li = document.querySelector('.vd-file'); return li ? li.textContent : null })()"));
  check(fileRow?.includes("index.html") && fileRow.includes("Show the diff"), "Versions says which file a version changed", fileRow || "");
  await tab.js("document.querySelector('.vd-diff').click()");
  const diff = await until(() => tab.js("(() => { const add = [...document.querySelectorAll('.vd-dv tr.dv-add')].map((r) => r.textContent); const del = [...document.querySelectorAll('.vd-dv tr.dv-del')].map((r) => r.textContent); return add.length && del.length ? { add, del } : null })()"));
  check(diff?.add.some((l) => l.includes("Hi there")) && diff.del.some((l) => l.includes(">Hello<")), "and opens its diff: the line it took out, and the one it put in", JSON.stringify(diff));
  await tab.shot("artifact-versions");

  // ---------- Artifacts, Pages, and the feed ----------
  const lit = "(() => { const on = (k) => !!document.querySelector(`[data-nav=${k}] > a.is-on`); return document.querySelector('[data-nav=artifacts] > a') ? { artifacts: on('artifacts'), pages: on('pages'), dashboards: on('dashboards') } : null })()";
  await tab.go("#/pages/demo");
  const onIt = await until(() => tab.js(lit));
  check(onIt?.artifacts && !onIt.pages && !onIt.dashboards, "Artifacts is a row in the sidebar of its own, lit on an artifact, and Pages isn't", JSON.stringify(onIt));
  await tab.go("#/artifacts");
  const list = await until(() => tab.js("(() => { const tiles = [...document.querySelectorAll('.pg-tile')]; const art = tiles.find((t) => t.querySelector('.vz-pt-art')); return art ? { tiles: tiles.length, tile: art.textContent, head: document.querySelector('.page-h')?.textContent, upload: !!document.querySelector('.row-acts button[title^=\"Upload an HTML file\"]') } : null })()"));
  check(list?.head === "Artifacts" && list.tiles === 1 && /4 files/.test(list.tile) && (await tab.js(lit))?.artifacts, "its list has the artifact, drawn as a window with its files, and only it", JSON.stringify(list));
  check(list?.upload, "and an Upload button for one of your own");
  await tab.shot("artifact-list");
  await tab.js("[...document.querySelectorAll('.row-acts button')].find((b) => b.textContent.includes('New artifact')).click()");
  const box = await until(() => tab.js("(() => { const b = document.querySelector('.ls-page .compose ab-box'); return b ? { ph: b.getAttribute('data-ph'), focused: document.activeElement === b } : null })()"));
  if (box) box.focused = !!(await until(() => tab.js("document.activeElement?.matches('.ls-page .compose ab-box') || null")));
  check(/What should an artifact be/.test(box?.ph || "") && box.focused, "New artifact opens a box that asks an agent for one, with the cursor in it", JSON.stringify(box));
  await tab.go("#/pages");
  const pages = await until(() => tab.js("(() => document.querySelector('.ls-list') ? { arts: document.querySelectorAll('.pg-tile .vz-pt-art').length, empty: document.querySelector('.ls-empty b')?.textContent || '', pill: [...document.querySelectorAll('.ls-pills button')].some((b) => b.textContent.startsWith('Artifacts')), upload: !!document.querySelector('button[title^=\"Upload an HTML file\"]') } : null)()"));
  check(pages && !pages.arts && pages.empty === "No pages yet" && !pages.pill && !pages.upload && (await tab.js(lit))?.pages, "Pages lists the rest: not artifacts, and no filter or Upload for them", JSON.stringify(pages));
  await tab.go("#/");
  const card = await until(() => tab.js("(() => { const c = [...document.querySelectorAll('.pg-post')].find((x) => x.textContent.includes('Demo')); return c && c.querySelector('.art-peek') ? { text: c.textContent, undo: !!c.querySelector('.art-peek button') } : null })()"));
  check(/updated an artifact/.test(card?.text || "") && /index\.html/.test(card?.text || "") && card?.undo, "its feed card says which file changed, with Undo", JSON.stringify(card));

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
  const lr = await req("POST", "/api/procs/box-1/pages/live-one/routines", { body: { name: "Its data", schedule: "live 10s", code: "export default async (ctx) => ({ data: { n: 7, q: ctx.params.q || null } })" } });
  const okq = (await stateOf((p: string) => req("GET", p, { cookie }))).questions.find((x) => x.routine?.rid === lr.id && !x.answered);
  await req("POST", `/api/questions/${okq?.id}/answer`, { cookie, body: { value: "Turn it on" } });
  check(live.status === 200 && lr.status === 200 && !!okq, "an artifact with a live routine, OK'd", JSON.stringify([live, lr]));
  await tab.go("#/pages/live-one");
  const bridged = await until(() => tab.js("window.__art && window.__art.data && window.__art.answer ? window.__art : null"));
  check(bridged?.data?.n === 7 && bridged.answer?.q === "hi" && !bridged.error, "in its frame, agentbook.data is what its live routine returned, and agentbook.query asks it with params", JSON.stringify(bridged));
  const rect = await tab.js("(() => { const r = document.querySelector('iframe.art-frame').getBoundingClientRect(); return { x: r.left, y: r.top }; })()");
  await tab.click(rect.x + 60, rect.y + 30);
  const asked = await until(() => tab.js(`(() => { const b = document.querySelector('[data-draft="page:live-one"]'); const t = b ? (b.value ?? b.textContent) : ""; return t.includes("Make it blue") ? t : null })()`));
  check(!!asked, "a click in it that asks fills its page's Ask for a change box, for the person to send", String(asked));
  const before = await chromeApi.targets();
  await tab.click(rect.x + 60, rect.y + 120);
  const opened = await until(async () => (await chromeApi.targets()).find((u: string) => u.startsWith("https://example.com/from-artifact") && !before.includes(u)) || null, 8000);
  check(!!opened, "a link in it to the web opens in a tab of its own", JSON.stringify(await chromeApi.targets()));

  // ---------- Source, by hand ----------
  await tab.go("#/pages/live-one/source");
  await until(() => tab.js("document.querySelector('.art-edit-btn') ? true : null"));
  await tab.js("document.querySelector('.art-edit-btn').click()");
  await until(() => tab.js("document.querySelector('textarea.art-edit') ? true : null"));
  await tab.js("(() => { const t = document.querySelector('textarea.art-edit'); t.focus(); t.select(); })()");
  await tab.type("<!doctype html><h1>Changed by hand</h1>");
  await tab.shot("artifact-edit");
  await tab.js("[...document.querySelectorAll('.art-edit-acts button')].find((b) => b.textContent === 'Save').click()");
  const savedText = await until(() => tab.js("(() => { const c = document.querySelector('.art-code')?.textContent || ''; return c.includes('Changed by hand') && !document.querySelector('textarea.art-edit') ? c : null })()"));
  const hist = (await req("GET", "/api/pages/live-one", { cookie })).history || [];
  check(!!savedText && hist[0]?.summary === "Changed index.html by hand" && hist[0]?.hand === true, "Source edits a file for its keepers, and Save makes it a version", JSON.stringify(hist[0]));

  // ---------- a phone ----------
  const phone = await chromeApi.openTab(cookie, 390, 844);
  await phone.go("#/pages/demo");
  await until(() => phone.js("window.__art ? true : null"));
  const wide = await phone.js("({ page: document.documentElement.scrollWidth, screen: innerWidth, frame: document.querySelector('iframe.art-frame')?.getBoundingClientRect().width || 0 })");
  check(wide && wide.page <= wide.screen && wide.frame > 300, "on a phone, its frame fits the screen", JSON.stringify(wide));
  await phone.shot("artifact-phone");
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
