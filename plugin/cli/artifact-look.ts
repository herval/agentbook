// A look at an artifact as its person will see it (ab_artifact_check, design/artifacts-quality.md): headless Chrome on
// this machine (agentbook-cli's: agentbook's server runs where it can't start a program) opens its link, which the
// server gives, the way a tab does (agentbook's own frame around it, so the frame's rules hold: no
// network, no storage), wide and on a phone, light and dark, and says what went wrong in each: a script error, a file
// that didn't load or that the frame refused, a page wider than the screen, a first screen with nothing on it, a dark
// theme that stays light. And a picture of each first screen.
//
// A deck (plugin/shared/deck.ts) is the same in any of those, so it's opened once, and each of its slides looked at:
// words past its edge or cut off, words too small to read across a room, and all of them together in its pictures.
//
// A whiteboard (plugin/shared/board.ts) is opened once too: its page says what's wrong with how it's laid out
// (web/board/check.ts), and each of its pages is a picture.
//
// A design system (plugin/shared/design-system.ts) is opened wide, light and dark, as its page is agentbook's own: each of
// its components says whether it drew anything and whether it fits, and the whole page is a few pictures.
//
// And the picture on an artifact's card (cardPicture), which the server asks for (server/api/app-pictures.ts).
//
// Chrome is found where it usually is (AGENTBOOK_CHROME names another). One look at a time: each starts its own
// Chrome, with a profile of its own that's gone after, and stops it.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface View {
  name: "wide" | "phone";
  theme: "light" | "dark";
  width: number;
  height: number;
}
export const VIEWS: View[] = [
  { name: "wide", theme: "light", width: 1280, height: 800 },
  { name: "wide", theme: "dark", width: 1280, height: 800 },
  { name: "phone", theme: "light", width: 390, height: 844 },
  { name: "phone", theme: "dark", width: 390, height: 844 },
];
// What one view found.
export interface Seen {
  view: View;
  errors: string[];
  failed: string[];
  refused: string[];
  width: number;
  wide: string[];
  words: number;
  pictures: number;
  background: string | null;
  scheme: string;
  picture: string | null; // a JPEG, base64
  timedOut: boolean;
  // A deck's slides, with what's wrong in each, and pictures of them together.
  slides?: { id: string; name: string; hidden: boolean; says: string[] }[];
  sheets?: string[];
  // A whiteboard's: what its page says of it, and a picture of each of its pages. `said` null: its elements didn't come.
  board?: { said: BoardSaid | null; pictures: { name: string; jpeg: string }[] };
  // A design system's: its components, with what's wrong in each, and pictures of its page down to its end, or as far as
  // they go (`more`). `themes`: how many it has.
  design?: { parts: { name: string; says: string[] }[]; themes: number; pictures: string[]; more: boolean };
}
export interface BoardSaid {
  lines: string[];
  pages: { id: string; name: string; elements: number; w: number; h: number }[];
}

export function chromePath(): string | null {
  const named = process.env.AGENTBOOK_CHROME || process.env.CHROME;
  if (named) return fs.existsSync(named) ? named : null;
  const mac = ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"];
  if (process.platform === "darwin") return mac.find((p) => fs.existsSync(p)) || null;
  for (const p of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const at = spawnSync("which", [p], { encoding: "utf8" }).stdout?.trim();
    if (at) return at;
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let queue: Promise<unknown> = Promise.resolve();

// Each view of `url` (the artifact's link, whole), one after another, in a Chrome of its own.
export function lookAt(url: string, views: View[] = VIEWS): Promise<Seen[]> {
  return inChrome(async (cdp) => {
    const out: Seen[] = [];
    for (const v of views) out.push(await viewOf(cdp, url, v));
    return out;
  });
}
// The picture on its card, light and dark: what it opens on, JPEGs in base64. Null when that shows nothing.
export type CardPicture = Record<View["theme"], string>;
export function cardPicture(url: string): Promise<CardPicture | null> {
  return inChrome(async (cdp) => {
    const light = await cardOf(cdp, url, "light");
    const dark = light && (await cardOf(cdp, url, "dark"));
    return light && dark ? { light, dark } : null;
  });
}

function inChrome<T>(f: (cdp: Cdp) => Promise<T>): Promise<T> {
  const run = queue.then(() => withChrome(f));
  queue = run.catch(() => {});
  return run;
}
async function withChrome<T>(f: (cdp: Cdp) => Promise<T>): Promise<T> {
  const chrome = chromePath();
  if (!chrome) throw new Error("There's no Chrome on agentbook's machine to look with (AGENTBOOK_CHROME names one).");
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-look-"));
  // Its frame in the page's process (as agentbook's frame is, mostly): what its scripts say comes to the page's session.
  // --use-mock-keychain: a prompt for the Mac's keychain, with nobody there to answer, blocks whoever else reads it.
  const args = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--disable-features=IsolateSandboxedIframes,MacAppCodeSignClone,OverlayScrollbar", "--hide-scrollbars", "--use-mock-keychain", "--no-first-run", "--no-default-browser-check", "--mute-audio", "--disable-extensions", "--disable-background-networking", "--disable-sync", "--disable-component-update", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []), "about:blank"];
  const proc = spawn(chrome, args, { stdio: "ignore", detached: process.platform !== "win32" });
  let ws: WebSocket | null = null;
  try {
    let endpoint: string | null = null;
    for (let i = 0; i < 100 && !endpoint; i++) {
      try {
        const [p, ep] = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n");
        if (p && ep) endpoint = `ws://127.0.0.1:${p}${ep}`;
      } catch {}
      if (!endpoint) await sleep(100);
    }
    if (!endpoint) throw new Error("Chrome didn't start.");
    ws = new WebSocket(endpoint);
    await new Promise((resolve, reject) => {
      ws!.addEventListener("open", resolve);
      ws!.addEventListener("error", () => reject(new Error("Couldn't reach Chrome.")));
    });
    return await f(client(ws));
  } finally {
    try {
      ws?.close();
    } catch {}
    try {
      if (proc.pid) process.kill(process.platform === "win32" ? proc.pid : -proc.pid, "SIGKILL");
    } catch {}
    setTimeout(() => fs.rm(profile, { recursive: true, force: true }, () => {}), 1500).unref();
  }
}

type Msg = { id?: number; method?: string; params?: any; result?: any; error?: { message: string }; sessionId?: string };
function client(ws: WebSocket) {
  let seq = 0;
  const waiting = new Map<number, (m: Msg) => void>();
  const hears = new Set<(m: Msg) => void>();
  ws.addEventListener("message", (e) => {
    const m: Msg = JSON.parse(String(e.data));
    if (m.id && waiting.has(m.id)) {
      waiting.get(m.id)!(m);
      waiting.delete(m.id);
    } else for (const h of hears) h(m);
  });
  const send = (method: string, params: object = {}, sessionId?: string, ms = 15e3): Promise<any> =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const t = setTimeout(() => {
        waiting.delete(id);
        reject(new Error(`Chrome didn't answer ${method}.`));
      }, ms);
      waiting.set(id, (m) => {
        clearTimeout(t);
        if (m.error) reject(new Error(m.error.message));
        else resolve(m.result);
      });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  return { send, hears };
}
type Cdp = ReturnType<typeof client>;
type Send = (method: string, params?: object, ms?: number) => Promise<any>;

// Its frame in a tab (`s`) that's on its way to its link, once it's loaded and what runs at load is done: what it shows
// is in there. `ctx`: where to ask it things, or null when there's no frame.
async function framed(s: Send): Promise<{ ctx: number | null; inFrame: (expression: string, ctx: number) => Promise<any>; timedOut: boolean }> {
  const frameCtx = async (): Promise<number | null> => {
    const tree = (await s("Page.getFrameTree")).frameTree;
    const child = tree?.childFrames?.[0]?.frame;
    if (!child) return null;
    return (await s("Page.createIsolatedWorld", { frameId: child.id, worldName: "agentbook-look" })).executionContextId;
  };
  const inFrame = async (expression: string, ctx: number) => (await s("Runtime.evaluate", { expression, contextId: ctx, returnByValue: true, awaitPromise: true })).result?.value;
  let ctx: number | null = null;
  let timedOut = false;
  const end = Date.now() + 15e3;
  for (;;) {
    ctx = await frameCtx().catch(() => null);
    if (ctx && (await inFrame("document.readyState === 'complete'", ctx).catch(() => false))) break;
    if (Date.now() > end) {
      timedOut = true;
      break;
    }
    await sleep(150);
  }
  // What runs at load (a chart drawn, data set out, a font in), done; a dashboard's queries answered (web/dash/main.ts).
  await sleep(900);
  for (const until = Date.now() + 20e3; ctx && Date.now() < until; await sleep(250)) if (!(await inFrame("document.documentElement.hasAttribute('data-dash-busy')", ctx).catch(() => false))) break;
  ctx = (await frameCtx().catch(() => null)) ?? ctx;
  return { ctx, inFrame, timedOut };
}

// One of the two, or null when its first screen shows nothing. A server asks for this with nobody at the machine, so the
// tab loads the artifact's own files and nothing else: no other address, whatever a redirect says.
const CARD = { width: 1024, height: 576, across: 960 };
// A deck's first slide, without the strip and the buttons agentbook puts around it.
const SLIDE = `(() => { const r = document.querySelector('#strip .th') && document.querySelector('#stage .sl')?.getBoundingClientRect(); return r && r.width > 200 && r.height > 100 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`;
async function cardOf(cdp: Cdp, url: string, theme: View["theme"]): Promise<string | null> {
  const base = url.slice(0, url.lastIndexOf("/") + 1);
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const s: Send = (method, params = {}, ms) => cdp.send(method, params, sid, ms);
  const hear = (m: Msg) => {
    if (m.sessionId !== sid || m.method !== "Fetch.requestPaused") return;
    const { requestId, request } = m.params;
    const own = String(request?.url || "").startsWith(base);
    s(own ? "Fetch.continueRequest" : "Fetch.failRequest", own ? { requestId } : { requestId, errorReason: "BlockedByClient" }).catch(() => {});
  };
  cdp.hears.add(hear);
  try {
    await Promise.all([s("Page.enable"), s("Runtime.enable"), s("Fetch.enable", { patterns: [{ urlPattern: "http*" }] })]);
    await s("Emulation.setDeviceMetricsOverride", { width: CARD.width, height: CARD.height, deviceScaleFactor: 1, mobile: false });
    await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
    await s("Page.navigate", { url: `${url}?theme=${theme}` });
    const { ctx, inFrame } = await framed(s);
    const m = ctx && (await inFrame(MEASURE, ctx).catch(() => null));
    if (!m || (!m.words && !m.pictures)) return null;
    const at: { x: number; y: number; width: number; height: number } = (await inFrame(SLIDE, ctx).catch(() => null)) || { x: 0, y: 0, width: CARD.width, height: CARD.height };
    const shot = await s("Page.captureScreenshot", { format: "jpeg", quality: 72, clip: { ...at, scale: CARD.across / at.width } }, 20e3);
    return shot?.data || null;
  } finally {
    cdp.hears.delete(hear);
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  }
}

const short = (s: string, n = 240) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
// An artifact's link, any scheme, as "./": what it says never carries the token.
const untokened = (s: string) => s.replace(/(?:https?:\/\/[^\s'"]+)?\/api\/artifact\/[0-9a-f]{32}\//g, "./");
// What the frame refused, by what it reached for: "https://x/y.js (a script)". The CSP's directive says what it was.
const WHAT: Record<string, string> = { "connect-src": "a fetch", "script-src": "a script", "script-src-elem": "a script", "style-src": "a stylesheet", "style-src-elem": "a stylesheet", "img-src": "a picture", "font-src": "a font", "media-src": "a sound or video", "frame-src": "a frame", "child-src": "a frame", "worker-src": "a worker", "form-action": "a form's submit", "default-src": "a load" };
function refusal(t: string): string {
  const url = /(?:Connecting to|Loading the [\w ]+?|Refused to (?:load|connect to|frame|apply inline style from|execute)(?: the [\w ]+?)?) '([^']+)'/.exec(t)?.[1] || /Fetch API cannot load (\S+?)\.? Refused/.exec(t)?.[1];
  const dir = /directive:? "([\w-]+)/.exec(t)?.[1] || (/Fetch API/.test(t) ? "connect-src" : "");
  return url ? `${untokened(url)} (${WHAT[dir] || "a load"})` : short(untokened(t), 200);
}
// A file's name from its link, without the token: "app.js", or the URL itself when it's elsewhere.
const fileName = (u: string, base: string) => (u.startsWith(base) ? decodeURIComponent(u.slice(base.length).split(/[?#]/)[0]) : short(u, 160));

async function viewOf(cdp: Cdp, url: string, v: View): Promise<Seen> {
  const base = url.slice(0, url.lastIndexOf("/") + 1);
  const seen: Seen = { view: v, errors: [], failed: [], refused: [], width: 0, wide: [], words: 0, pictures: 0, background: null, scheme: "", picture: null, timedOut: false };
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const s: Send = (method, params = {}, ms) => cdp.send(method, params, sid, ms);
  const urls = new Map<string, string>();
  const status = new Map<string, number>();
  const told = new Set<string>();
  const failed = (id: string, why: string) => {
    if (told.has(id)) return;
    told.add(id);
    const u = urls.get(id) || "";
    if (u && !u.startsWith("data:") && !u.startsWith("blob:")) seen.failed.push(`${fileName(u, base)} (${why})`);
  };
  const hear = (m: Msg) => {
    if (m.sessionId !== sid) return;
    const p = m.params || {};
    if (m.method === "Runtime.exceptionThrown") {
      const d = p.exceptionDetails || {};
      const where = d.url ? ` (${fileName(d.url, base)}:${(d.lineNumber ?? 0) + 1})` : "";
      seen.errors.push(short(untokened(`${(d.exception?.description || d.text || "An error").split("\n")[0]}${where}`)));
    } else if (m.method === "Runtime.consoleAPICalled" && (p.type === "error" || p.type === "assert")) {
      seen.errors.push(short(untokened(`console.${p.type}: ${(p.args || []).map((a: { value?: unknown; description?: string }) => String(a.value ?? a.description ?? "")).join(" ")}`)));
    } else if (m.method === "Log.entryAdded" && p.entry?.level === "error") {
      const t = String(p.entry.text || "");
      // The frame's rules at work: something it reached for outside its own files.
      if (/Content Security Policy|Refused to|sandboxed|Blocked/i.test(t)) seen.refused.push(refusal(t));
    } else if (m.method === "Network.requestWillBeSent") urls.set(p.requestId, p.request?.url || "");
    // Its status as it came (a 404 for a script is blocked before it's a response, so it's read here).
    else if (m.method === "Network.responseReceivedExtraInfo" && p.statusCode) status.set(p.requestId, p.statusCode);
    else if (m.method === "Network.responseReceived") {
      status.set(p.requestId, p.response?.status || 0);
      if (p.response?.status >= 400) failed(p.requestId, String(p.response.status));
    } else if (m.method === "Network.loadingFailed" && !p.canceled && p.blockedReason !== "csp") failed(p.requestId, (status.get(p.requestId) || 0) >= 400 ? String(status.get(p.requestId)) : p.errorText || "failed");
  };
  cdp.hears.add(hear);
  try {
    await Promise.all([s("Page.enable"), s("Runtime.enable"), s("Log.enable"), s("Network.enable")]);
    await s("Emulation.setDeviceMetricsOverride", { width: v.width, height: v.height, deviceScaleFactor: 1, mobile: v.name === "phone" });
    await s("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: v.theme }] });
    await s("Page.navigate", { url: `${url}?theme=${v.theme}` });
    const { ctx, inFrame, timedOut } = await framed(s);
    seen.timedOut = timedOut;
    if (ctx) {
      const m = await inFrame(MEASURE, ctx).catch(() => null);
      if (m) Object.assign(seen, { width: m.width, wide: m.wide, words: m.words, pictures: m.pictures, background: m.background, scheme: String(m.scheme || "") });
    }
    if (ctx && v.name === "wide" && v.theme === "light" && (await inFrame("!!document.querySelector('#board') || !!document.querySelector('#board-old')", ctx).catch(() => false))) {
      const said = (await inFrame(BOARD, ctx).catch(() => null)) as BoardSaid | null;
      seen.board = { said, pictures: [] };
      for (const p of (said?.pages || []).filter((p) => p.elements).slice(0, BOARD_PICTURES)) {
        await inFrame(`document.documentElement.dataset.boardPage = ${JSON.stringify(p.id)}; document.dispatchEvent(new Event("board-look")); new Promise((r) => setTimeout(r, 300))`, ctx).catch(() => null);
        const shot = await s("Page.captureScreenshot", { format: "jpeg", quality: 78 }, 20e3).catch(() => null);
        if (shot?.data) seen.board.pictures.push({ name: p.name, jpeg: shot.data });
      }
      return seen;
    }
    if (ctx && v.name === "wide" && v.theme === "light") {
      const slides = await inFrame(SLIDES, ctx).catch(() => null);
      if (Array.isArray(slides)) {
        seen.slides = slides;
        seen.sheets = [];
        // Nine to a picture, four pictures at most.
        for (let i = 0; i < slides.length && i < 36; i += 9) {
          await inFrame(`document.querySelector("#deck-sheet")?.remove(); document.head.insertAdjacentHTML("beforeend", ${JSON.stringify(SHEET)}); const t = [...document.querySelectorAll("#strip .th")]; t.forEach((x, i) => (x.style.display = i >= ${i} && i < ${i + 9} ? "" : "none")); document.querySelector("#strip").scrollTop = 0; new Promise((r) => setTimeout(r, 500))`, ctx).catch(() => null);
          const sheet = await s("Page.captureScreenshot", { format: "jpeg", quality: 78 }, 20e3).catch(() => null);
          if (sheet?.data) seen.sheets.push(sheet.data);
        }
        return seen;
      }
    }
    if (ctx && v.name === "wide" && (await inFrame("document.documentElement.hasAttribute('data-design')", ctx).catch(() => false))) {
      // Its previews load as they come near, and a tab nobody sees draws nothing until its picture is taken.
      const take = () => s("Page.captureScreenshot", { format: "jpeg", quality: 74 }, 20e3).catch(() => null);
      await s("Emulation.setDeviceMetricsOverride", { width: v.width, height: DESIGN_TALL, deviceScaleFactor: 1, mobile: false });
      await inFrame(`document.dispatchEvent(new Event("design-look"))`, ctx).catch(() => null);
      await take();
      const said = (await inFrame(DESIGN, ctx).catch(() => null)) as { parts: { name: string; says: string[] }[]; themes: number; height: number } | null;
      seen.design = { parts: said?.parts || [], themes: said?.themes || 1, pictures: [], more: false };
      if (said && (v.theme === "light" || said.themes > 1)) {
        const most = v.theme === "light" ? DESIGN_PICTURES : 1;
        for (let i = 0; i < most && i * DESIGN_TALL < said.height; i++) {
          await inFrame(`scrollTo({ top: ${i * DESIGN_TALL}, behavior: "instant" }); new Promise((r) => setTimeout(r, 200))`, ctx).catch(() => null);
          if (!i) await take();
          const shot = await take();
          if (shot?.data) seen.design.pictures.push(shot.data);
        }
        seen.design.more = said.height > most * DESIGN_TALL;
      }
      return seen;
    }
    const shot = await s("Page.captureScreenshot", { format: "jpeg", quality: 72 }, 20e3).catch(() => null);
    seen.picture = shot?.data || null;
  } finally {
    cdp.hears.delete(hear);
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
    seen.errors = [...new Set(seen.errors)];
    seen.failed = [...new Set(seen.failed)];
    seen.refused = [...new Set(seen.refused)];
  }
  return seen;
}

// In its frame: how wide it is against the screen (and the widest things past its edge), how many words and pictures
// its first screen has, and what colour it's on.
const MEASURE = `(() => {
  const W = innerWidth, H = innerHeight, d = document.documentElement;
  const name = (e) => e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (typeof e.className === "string" && e.className.trim() ? "." + e.className.trim().split(/\\s+/).slice(0, 2).join(".") : "");
  const wide = [];
  for (const e of document.body ? document.body.querySelectorAll("*") : []) {
    const r = e.getBoundingClientRect();
    if (r.right > W + 1 && r.width > 0 && getComputedStyle(e).position !== "fixed") {
      let p = e.parentElement, inside = false;
      while (p && p !== document.body) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll" || o === "hidden" || o === "clip") { inside = true; break; } p = p.parentElement; }
      if (!inside) wide.push([Math.round(r.right), name(e)]);
    }
  }
  wide.sort((a, b) => b[0] - a[0]);
  let words = 0, pictures = 0;
  const walk = document.createTreeWalker(document.body || d, NodeFilter.SHOW_TEXT);
  for (let n; (n = walk.nextNode()); ) {
    const t = n.textContent.trim();
    if (!t || !n.parentElement) continue;
    const r = n.parentElement.getBoundingClientRect(), cs = getComputedStyle(n.parentElement);
    if (r.top < H && r.bottom > 0 && r.width > 0 && cs.visibility !== "hidden" && cs.opacity !== "0") words += t.split(/\\s+/).length;
  }
  for (const e of document.querySelectorAll("img, svg, canvas, video, picture")) {
    const r = e.getBoundingClientRect();
    if (r.top < H && r.bottom > 0 && r.width * r.height > 4000 && !(e.closest("svg") && e.closest("svg") !== e)) pictures++;
  }
  let bg = "";
  for (const e of [document.body, d]) { const c = e && getComputedStyle(e).backgroundColor; if (c && c !== "rgba(0, 0, 0, 0)" && c !== "transparent") { bg = c; break; } }
  return { width: Math.max(d.scrollWidth, document.body ? document.body.scrollWidth : 0), wide: wide.slice(0, 3).map(([r, n]) => n + " (to " + r + " px)"), words, pictures, background: bg || null, scheme: getComputedStyle(d).colorScheme };
})()`;

// In a whiteboard's frame (web/board/main.ts), once its elements are in: what it says of them. It hears the two events, as
// what a look runs shares the page with it and not its scripts.
const BOARD_PICTURES = 6;
const BOARD = `(async () => {
  const d = document.documentElement;
  for (let i = 0; i < 100 && !d.classList.contains("is-ready"); i++) await new Promise((r) => setTimeout(r, 100));
  if (!d.classList.contains("is-ready")) return null;
  document.dispatchEvent(new Event("board-check"));
  for (let i = 0; i < 60 && !d.dataset.board; i++) await new Promise((r) => setTimeout(r, 100));
  return JSON.parse(d.dataset.board || "null");
})()`;

// In a design system's frame (web/design/main.tsx), once each preview has said its size: what's wrong in it, how many
// themes there are, and how long the page is.
const DESIGN_PICTURES = 4;
const DESIGN_TALL = 1700;
const DESIGN = `(async () => {
  const frames = () => [...document.querySelectorAll("iframe[data-part]")];
  const all = Number(document.documentElement.dataset.design) || 0;
  for (let i = 0; i < 120 && (frames().length < all || frames().some((f) => !f.dataset.said)); i++) await new Promise((r) => setTimeout(r, 100));
  await new Promise((r) => setTimeout(r, 400));
  const parts = frames().map((f) => {
    const m = JSON.parse(f.dataset.said || "null"), says = [], w = Number(f.dataset.width) || 0, h = Number(f.dataset.height) || 0;
    if (!m) says.push("didn't load");
    else if (m.empty) says.push("draws nothing");
    else {
      if (w && m.wide > w) says.push("needs " + m.wide + " px across, and its first line says width=" + w);
      if (h && m.height > h + 2) says.push("is " + m.height + " px tall, and its first line says height=" + h + ", so the rest is cut off");
    }
    return { name: f.dataset.part, says };
  });
  return { parts, themes: document.querySelectorAll(".themes button").length || 1, height: document.documentElement.scrollHeight };
})()`;

// In a deck's frame (web/deck/main.ts): each slide opened in turn, and what's wrong with its words and pictures. Null when
// it isn't a deck's.
const SLIDES = `(async () => {
  const rows = [...document.querySelectorAll("#strip .th")];
  if (!rows.length) return null;
  const out = [];
  for (const row of rows) {
    row.querySelector("button").click();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60)));
    const host = document.querySelector("#stage .sl"), section = host && host.shadowRoot.querySelector("section");
    if (!section) continue;
    const R = host.getBoundingClientRect(), z = R.width / host.offsetWidth || 1, says = [];
    const word = (e) => '"' + e.textContent.trim().replace(/\\s+/g, " ").slice(0, 40) + '"';
    const small = new Map();
    for (const e of section.querySelectorAll("*")) {
      if (e.closest("aside, svg, x-embed, x-icon")) continue;
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      const cs = getComputedStyle(e), r = e.getBoundingClientRect();
      if (e.tagName === "IMG" && e.complete && !e.naturalWidth) says.push("a picture that doesn't load (" + (e.getAttribute("data-ab-src") || e.getAttribute("src") || "") + ")");
      if (!own || cs.visibility === "hidden" || !r.width) continue;
      const range = document.createRange();
      range.selectNodeContents(e);
      const t = range.getBoundingClientRect();
      const past = [[R.left - t.left, "left"], [t.right - R.right, "right"], [R.top - t.top, "top"], [t.bottom - R.bottom, "bottom"]].filter(([d]) => d > 2 * z).map(([d, s]) => Math.round(d / z) + " px past the " + s);
      if (past.length) says.push(word(e) + " runs " + past.join(" and "));
      else {
        for (let p = e; p && p !== section; p = p.parentElement) {
          const c = getComputedStyle(p), b = p.getBoundingClientRect();
          const box = c.backgroundColor !== "rgba(0, 0, 0, 0)" || c.borderTopStyle !== "none" || c.overflow !== "visible";
          if (box && c.display !== "inline" && (t.bottom - b.bottom > 4 * z || t.right - b.right > 4 * z)) { says.push(word(e) + " runs out of its box"); break; }
        }
      }
      const px = Math.round(parseFloat(cs.fontSize));
      if (px < 24) small.set(px, word(e));
    }
    if (small.size) says.push("text at " + [...small].sort((a, b) => a[0] - b[0]).slice(0, 3).map(([px, w]) => px + " px " + w).join(", "));
    out.push({ id: row.dataset.id, name: (row.querySelector("button").getAttribute("aria-label") || "").replace(/^[^:]*: /, ""), hidden: row.classList.contains("is-off"), says: [...new Set(says)].slice(0, 6) });
  }
  return out;
})()`;
// Its strip over the whole page, three to a row.
const SHEET = `<style id="deck-sheet">#app{display:block!important}#bar,#main,#notes{display:none!important}#strip{position:fixed;inset:0;display:grid!important;grid-template-columns:repeat(3,1fr);align-content:start;gap:8px;padding:10px 16px!important;overflow:hidden!important}.th.is-on .th-b{outline:1px solid #0003!important}</style>`;

// How light a CSS colour is, 0 to 1, or null when it can't tell.
export function lightness(c: string | null): number | null {
  const m = /rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)/.exec(c || "");
  if (!m) return null;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => Number(x) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/* ---------- what it says ---------- */

const viewName = (s: Seen) => `${s.view.name === "wide" ? "wide" : "on a phone"}, ${s.view.theme}`;
// Which of the four a finding was in: "in all four", or the ones it was.
function where(views: Seen[], all: number): string {
  if (views.length === all) return all > 1 ? "in all four" : "";
  const names = views.map((s) => s.view);
  const both = (n: string) => names.filter((x) => x.name === n).length === 2;
  const parts = (["wide", "phone"] as const).flatMap((n) => (both(n) ? [n === "wide" ? "wide" : "on a phone"] : names.filter((x) => x.name === n).map((x) => `${n === "wide" ? "wide" : "on a phone"} in ${x.theme}`)));
  return parts.join(" and ");
}
function grouped(seen: Seen[], of: (s: Seen) => string[]): string[] {
  const by = new Map<string, Seen[]>();
  for (const s of seen) for (const x of of(s)) by.set(x, [...(by.get(x) || []), s]);
  return [...by].slice(0, 8).map(([x, views]) => {
    const w = where(views, seen.length);
    return `- ${x}${w ? ` (${w})` : ""}`;
  });
}
export function lookReport(title: string, v: number, seen: Seen[], shown: Seen[]): string {
  if (seen[0]?.slides) return deckReport(title, v, seen[0]);
  if (seen[0]?.board) return boardReport(title, v, seen[0]);
  const out: string[] = [`Looked at "${title}" (v${v}) as agentbook shows it, in headless Chrome: wide (1280 px) and on a phone (390 px), each light and dark.`];
  const errors = grouped(seen, (s) => s.errors);
  if (errors.length) out.push(`Script errors: each one can blank everything drawn after it.\n${errors.join("\n")}`);
  const failed = grouped(seen, (s) => s.failed);
  if (failed.length) out.push(`Didn't load: is each in its files, by that path (relative, and the case matching)?\n${failed.join("\n")}`);
  const refused = grouped(seen, (s) => s.refused);
  if (refused.length) out.push(`Its frame refused these: it has no network, and loads only its own files (put what it needs in them, and keep data in a file or its live routine).\n${refused.join("\n")}`);
  for (const s of seen.filter((s) => s.view.theme === "light" || !seen.some((x) => x.view.name === s.view.name && x.view.theme === "light" && x.width > x.view.width + 1))) {
    if (s.width > s.view.width + 1) out.push(`Wider than the screen ${s.view.name === "wide" ? "wide" : "on a phone"}: ${s.width} px in ${s.view.width}, so it scrolls sideways.${s.wide.length ? ` Past its edge: ${s.wide.join(", ")}.` : ""} Let it wrap or shrink (min-width: 0, max-width: 100%), or give that part its own overflow-x: auto.`);
  }
  for (const s of seen.filter((s) => s.view.theme === "light")) {
    if (s.words < 4 && s.pictures === 0) out.push(`Its first screen ${s.view.name === "wide" ? "wide" : "on a phone"} shows next to nothing (${s.words} word${s.words === 1 ? "" : "s"}, no picture): is what it draws there at load, or does a script fail before it?`);
  }
  for (const s of seen.filter((s) => s.view.theme === "dark")) {
    const l = lightness(s.background);
    const darkScheme = /dark/.test(s.scheme);
    if ((l != null && l > 0.6) || (l == null && !darkScheme)) out.push(`In dark ${s.view.name === "wide" ? "(wide)" : "(on a phone)"}, it stays light${s.background ? ` (its background is ${s.background})` : ""}: give it a dark palette under :root[data-theme=dark] (agentbook sets it), or with light-dark() and color-scheme.`);
  }
  for (const s of seen.filter((s) => s.timedOut)) out.push(`${viewName(s)}: it hadn't finished loading after 15 seconds.`);
  if (out.length === 1) out.push("Nothing went wrong in any of the four: no script errors, every file loaded, nothing the frame refused, nothing wider than the screen, and a dark theme of its own.");
  if (shown.length) out.push(`${shown.length === seen.length ? "Pictures of its first screen in each follow" : `Pictures of its first screen follow: ${shown.map(viewName).join(", then ")} (all: true for all four)`}. Fix what's above and anything plainly off in them, then stop: one look is enough.`);
  return out.join("\n\n");
}


function deckReport(title: string, v: number, seen: Seen): string {
  const slides = seen.slides || [];
  const out = [`Looked at each slide of "${title}" (v${v}), ${slides.length} of them, in headless Chrome.`];
  const bad = slides.map((s, i) => [s, i] as const).filter(([s]) => s.says.length);
  if (bad.length) out.push(`To fix (a slide is as big as its canvas, and nothing on it scrolls: cut words, make them smaller or give them more room; nothing under 24 px):\n${bad.slice(0, 30).map(([s, i]) => `- ${i + 1}. ${s.name} (slides/${s.id}.html): ${s.says.join("; ")}`).join("\n")}`);
  const list = (what: string[], says: string) => what.length && out.push(`${says}\n${what.slice(0, 8).map((x) => `- ${x}`).join("\n")}`);
  list(seen.errors, "Script errors:");
  list(seen.failed, "Didn't load: is each in its files, by its path from the deck's root?");
  list(seen.refused, "Its frame refused these: it has no network, and loads only its own files.");
  if (out.length === 1) out.push("Nothing went wrong: every word is inside its slide and big enough to read, and every file loaded.");
  if (seen.sheets?.length) out.push(`Its slides follow, nine to a picture${slides.length > 36 ? " (the first 36)" : ""}. Fix what's above and anything plainly off in them, then stop: one look is enough.`);
  return out.join("\n\n");
}

// `wrong`: what its files say that can't be used, which the server reads them for.
export function designReport(title: string, v: number, seen: Seen[], wrong: string[]): string {
  const [light, dark] = seen.map((s) => s.design!);
  const n = light.parts.length;
  const out = [`Looked at the design system "${title}" (v${v}) as its page shows it, in headless Chrome${n ? `, with its ${n} component preview${n === 1 ? "" : "s"}` : ""}${light.themes > 1 ? ", light and dark" : ""}.`];
  const list = (what: string[], says: string) => what.length && out.push(`${says}\n${what.slice(0, 20).map((x) => `- ${x}`).join("\n")}${what.length > 20 ? `\n- and ${what.length - 20} more` : ""}`);
  list(wrong, "In its files:");
  list(light.parts.flatMap((p) => p.says.map((x) => `${p.name} ${x}`)), "Its previews (components/<Name>/preview.html):");
  if (dark && light.themes > 1) list(dark.parts.filter((p) => p.says.length && !light.parts.find((x) => x.name === p.name)?.says.length).flatMap((p) => p.says.map((x) => `${p.name} ${x}`)), "In dark only:");
  const of = (f: (s: Seen) => string[]) => [...new Set(seen.flatMap(f))];
  list(of((s) => s.errors), "Script errors:");
  list(of((s) => s.failed), "Didn't load: is each in its files, by its path from the preview's own folder (../../tokens.css)?");
  list(of((s) => s.refused), "Its frame refused these: it has no network, and loads only its own files.");
  if (out.length === 1) out.push("Nothing went wrong: every preview drew and fits, and every file it names is there.");
  const shown = light.pictures.length + (dark?.pictures.length || 0);
  if (shown) out.push(`Pictures of its page follow${light.more ? " (its start: the page goes on)" : ""}${dark?.pictures.length ? ", then its start in dark" : ""}. Fix what's above and anything plainly off in them, then stop: one look is enough.`);
  return out.join("\n\n");
}

function boardReport(title: string, v: number, seen: Seen): string {
  const { said, pictures } = seen.board!;
  if (!said) return `Opened the whiteboard "${title}" (v${v}) in headless Chrome, and its elements didn't show.${seen.errors.length ? `\n${seen.errors.slice(0, 8).map((x) => `- ${x}`).join("\n")}` : ""}`;
  const pages = said.pages.map((p) => `${said.pages.length > 1 ? `${p.name} (${p.id}): ` : ""}${p.elements} element${p.elements === 1 ? "" : "s"}, ${p.w} × ${p.h} px`);
  const out = [`Looked at the whiteboard "${title}" as it is now, in headless Chrome. ${pages.join("; ")}.`];
  if (said.lines.length) out.push(`To fix, with ab_artifact_data (merge: true, and only the fields that change):\n${said.lines.map((x) => `- ${x}`).join("\n")}`);
  if (seen.errors.length) out.push(`Script errors:\n${seen.errors.slice(0, 8).map((x) => `- ${x}`).join("\n")}`);
  if (out.length === 1) out.push("Nothing went wrong: all words fit, nothing overlaps, and every arrow joins two elements and goes round the rest.");
  const shown = said.pages.filter((p) => p.elements).length;
  if (pictures.length) out.push(`${pictures.length === 1 ? "A picture of it follows" : `A picture of each page follows${shown > pictures.length ? ` (the first ${pictures.length})` : ""}`}. Fix what's above and anything plainly off in ${pictures.length === 1 ? "it" : "them"}, then stop: one look is enough. Leave what people placed as they placed it.`);
  return out.join("\n\n");
}
