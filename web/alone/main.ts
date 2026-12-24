// What runs first in an artifact that's one HTML file (plugin/shared/alone.ts says how it's made, server/alone.ts makes it).
// The page in it was written for agentbook's frame, with files beside it and agentbook around it. Here it has neither, so
// both are answered from the document:
//
// - Its files: a fetch, a picture's src, a frame's, a stylesheet a script adds. One that's a page of its own (a canvas's
//   screen, a component) is made into a document as it opens, and asks the one it's in for what it needs.
// - A link to another of its pages opens that in its place.
// - What it asks agentbook (server/app-bridge.ts): its rows, which start as they were when the file was made and which
//   this browser keeps the changes to; the people they name; what a dashboard's datasets answered; a file to save.
//
// It's put in as text, by itself: everything is in this one closure.

import { ALONE_JS, ALONE_SAYS, BRIDGE_JS, aloneDocument, dataUrl, isHtml, known, pathFrom } from "../../plugin/shared/alone.ts";
import type { Kept, Says } from "../../plugin/shared/alone.ts";
import { RowsError, idOf, merged, parentOf, queryFrom, runQuery } from "../../plugin/shared/app-rows.ts";
import { isRelicMessage, opOf } from "../../plugin/shared/relic.ts";

declare global {
  interface Window {
    // `top`: who the page's calls go to (this window, or the document it's inside).
    relicAlone: { top: Window; at: string; says: Says };
  }
}
type Row = { id: string; rev: number; data: Record<string, unknown> };
type Message = Record<string, unknown> & { type?: string };

const text = (id: string) => document.getElementById(id)!.textContent || "";
const says = JSON.parse(text(ALONE_SAYS)) as Says;
const { inside } = says;
const top = inside ? parent : window;
window.relicAlone = Object.freeze({ top, at: says.at, says });
const send = (to: Window, m: object) => to.postMessage({ relic: 1, agentbook: 1, ...m }, "*");
const openTab = window.open.bind(window);

// Chrome gives a file a localStorage that's empty and keeps nothing when the page asks before the browser has taken the
// page in, and every opening of a file can lose that race (IsRequestValid in dom_storage_context_wrapper.cc). Cookies are
// answered only after that, so asking for them first, here before the page's own scripts, waits for as long as it takes.
if (!inside) {
  try {
    void document.cookie;
  } catch {}
}

/* ---------- its files ---------- */

const paths = inside ? inside.paths : Object.keys(says.files);
// The folder this document is in, which an address made from its own (location.href) starts with.
const folder = document.baseURI.replace(/[?#].*$/, "").replace(/[^/]*$/, "");
function own(ref: unknown): { path: string; more: string; here: boolean } | null {
  const s = String(ref instanceof Request ? ref.url : (ref ?? ""));
  const to = pathFrom(says.at, /^(file|https?):/.test(s) && folder && s.startsWith(folder) ? s.slice(folder.length) : s);
  if (!to) return null;
  const path = known(paths, to.path);
  return { path: path ?? to.path, more: to.more, here: path != null };
}
const asked = new Map<string, (v: unknown) => void>();
let n = 0;
const ask = <T>(what: string, more: object): Promise<T> =>
  new Promise((resolve) => {
    const id = `own${++n}`;
    asked.set(id, resolve as (v: unknown) => void);
    send(parent, { type: "own", what, id, ...more });
  });
const file = (path: string): Kept | Promise<Kept | null> => says.files[path] || (inside ? ask<Kept | null>("file", { path }) : Promise.resolve(null));
// One of its pages as a document. In a frame it's inside this one; else it takes this one's place.
function page(path: string, how: { theme?: string; hash?: string } | null): Promise<string> {
  if (inside) return ask<string>("page", { path, how });
  const { files, ...rest } = says;
  const more = how ? { inside: { paths, ...how }, rows: undefined, people: undefined, answers: undefined, data: undefined } : {};
  return Promise.resolve(aloneDocument(files, { ...rest, ...more, at: path }, { js: text(ALONE_JS), bridge: text(BRIDGE_JS) }));
}

const NAMES: Record<string, string[]> = { img: ["src"], source: ["src"], video: ["src", "poster"], audio: ["src"], track: ["src"], embed: ["src"], input: ["src"], script: ["src"], iframe: ["src"], link: ["href"], object: ["data"], image: ["href", "xlink:href"] };
const setAttribute = Element.prototype.setAttribute;
const last = new WeakMap<Element, Record<string, string>>();
// `name` of an element set to one of the files: its bytes in its place, and a page's frame its document. false when `ref`
// isn't one.
function put(el: Element, name: string, ref: unknown): boolean {
  if (!NAMES[el.localName]?.includes(name) || !ref) return false;
  const to = own(ref);
  if (!to?.here) return false;
  const was = last.get(el) || {};
  last.set(el, { ...was, [name]: String(ref) });
  const still = () => last.get(el)?.[name] === String(ref);
  const set = (k: Kept | null) => {
    if (k && still()) setAttribute.call(el, name, dataUrl(k));
  };
  if (el.localName === "iframe" && /\.html?$/i.test(to.path)) {
    const theme = new URLSearchParams(to.more.replace(/#.*$/, "")).get("theme") || document.documentElement.dataset.theme;
    void page(to.path, { theme, hash: /#(.*)$/.exec(to.more)?.[1] }).then((html) => {
      if (!still()) return;
      // Its src after, which it loads nothing by now: it says which page this is, as it does in agentbook.
      setAttribute.call(el, "srcdoc", html);
      setAttribute.call(el, "src", String(ref));
    });
    return true;
  }
  const k = file(to.path);
  if (k instanceof Promise) void k.then(set);
  else set(k);
  return true;
}
Element.prototype.setAttribute = function (name: string, value: string) {
  if (!put(this, String(name).toLowerCase(), value)) setAttribute.call(this, name, value);
};
for (const [of, name] of [[HTMLImageElement, "src"], [HTMLMediaElement, "src"], [HTMLSourceElement, "src"], [HTMLTrackElement, "src"], [HTMLEmbedElement, "src"], [HTMLScriptElement, "src"], [HTMLIFrameElement, "src"], [HTMLVideoElement, "poster"], [HTMLLinkElement, "href"], [HTMLObjectElement, "data"]] as const) {
  const was = Object.getOwnPropertyDescriptor(of.prototype, name);
  if (was?.set) Object.defineProperty(of.prototype, name, { ...was, set(this: Element, v: unknown) { if (!put(this, name, v)) was.set!.call(this, v); } });
}
window.Audio = function (src?: string) {
  const a = document.createElement("audio");
  a.preload = "auto";
  if (src !== undefined) a.src = src;
  return a;
} as unknown as typeof Audio;

// What HTML a script writes names, once it's in the page: tags, and url()s in a style.
const CSS_URL = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/gi;
async function styled(css: string): Promise<string> {
  const got = new Map<string, string>();
  for (const m of css.matchAll(CSS_URL)) {
    const to = own(m[1] ?? m[2] ?? m[3]);
    const k = to?.here ? await file(to.path) : null;
    if (k) got.set(m[0], `url("${dataUrl(k)}")`);
  }
  return got.size ? css.replace(CSS_URL, (all) => got.get(all) || all) : css;
}
function mend(el: Element): void {
  for (const name of NAMES[el.localName] || []) {
    const v = el.getAttribute(name);
    if (v && !v.startsWith("data:") && last.get(el)?.[name] !== v) put(el, name, v);
  }
  const style = el.getAttribute("style");
  if (style?.includes("url(") && !style.includes("url(\"data:")) void styled(style).then((to) => to !== style && setAttribute.call(el, "style", to));
  if (el.localName === "style" && el.textContent?.includes("url(")) {
    const was = el.textContent;
    void styled(was).then((to) => to !== was && el.textContent === was && (el.textContent = to));
  }
}
new MutationObserver((list) => {
  for (const m of list) {
    if (m.type === "attributes") mend(m.target as Element);
    for (const x of m.addedNodes) {
      if (!(x instanceof Element)) continue;
      mend(x);
      for (const el of x.querySelectorAll(`${Object.keys(NAMES).join()},style,[style]`)) mend(el);
    }
  }
}).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["src", "href", "poster", "data", "style"] });

const bytesOf = (k: Kept): string | Uint8Array<ArrayBuffer> => (k.b64 == null ? k.text || "" : Uint8Array.from(atob(k.b64), (c) => c.charCodeAt(0)));
const fetched = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const to = own(input);
  if (!to) return fetched(input, init);
  const k = to.here ? await file(to.path) : null;
  return k ? new Response(bytesOf(k), { headers: { "content-type": k.type } }) : new Response("", { status: 404 });
};
const XHR = XMLHttpRequest.prototype;
const { open: xhrOpen, send: xhrSend } = XHR;
const waits = new WeakMap<XMLHttpRequest, Promise<Kept | null>>();
XHR.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...more: unknown[]) {
  const to = own(url);
  if (to?.here) waits.set(this, Promise.resolve(file(to.path)));
  return (xhrOpen as (...a: unknown[]) => void).call(this, method, to ? "data:," : url, ...more);
} as typeof XHR.open;
XHR.send = function (this: XMLHttpRequest, body) {
  const k = waits.get(this);
  if (!k) return xhrSend.call(this, body);
  void k.then((got) => {
    xhrOpen.call(this, "GET", got ? dataUrl(got) : "data:,", true);
    xhrSend.call(this);
  });
};
const OneWorker = window.Worker;
if (OneWorker)
  window.Worker = class extends OneWorker {
    constructor(url: string | URL, o?: WorkerOptions) {
      const to = own(url);
      const k = to?.here ? says.files[to.path] : null;
      super(k ? URL.createObjectURL(new Blob([bytesOf(k)], { type: "text/javascript" })) : url, o);
    }
  };

/* ---------- its links ---------- */

function go(path: string, hash: string): void {
  if (inside) return send(parent, { type: "own", what: "go", path, hash });
  void page(path, null).then((html) => (location.href = URL.createObjectURL(new Blob([html], { type: "text/html" })) + (hash ? `#${hash}` : "")));
}
function save(name: string, blob: Blob): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
}
document.addEventListener("click", (e) => {
  const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
  if (!a || e.defaultPrevented) return;
  const to = own(a.getAttribute("href"));
  if (!to?.here) return;
  e.preventDefault();
  if (/\.html?$/i.test(to.path) && !a.hasAttribute("download")) return go(to.path, /#(.*)$/.exec(to.more)?.[1] || "");
  void Promise.resolve(file(to.path)).then((k) => k && save(a.getAttribute("download") || to.path.split("/").at(-1)!, new Blob([bytesOf(k)], { type: k.type })));
});

/* ---------- its rows ---------- */

// As they were when the file was made, with what's been changed since in this browser.
const rows = new Map<string, Row>();
let rev = 1;
const kept: Record<string, Record<string, unknown> | null> = {};
const KEY = `relic:${says.key}`;
function setRow(path: string, data: Record<string, unknown> | null): void {
  if (data) rows.set(path, { id: idOf(path), rev, data });
  else rows.delete(path);
}
if (!inside) {
  for (const [path, data] of Object.entries(says.rows || {})) setRow(path, data);
  try {
    Object.assign(kept, JSON.parse(localStorage.getItem(KEY) || "{}"));
  } catch {
    // A browser that keeps nothing for a file: changes last as long as it's open.
  }
  for (const [path, data] of Object.entries(kept)) setRow(path, data);
}
function write(path: string, data: Record<string, unknown> | null): void {
  rev++;
  setRow(path, data);
  kept[path] = data;
  try {
    localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {}
  send(window, { type: "changed", at: [parentOf(path)] });
}
const YOU = { id: "u_you", name: "You", avatarUrl: "", color: "#2a78d6", email: null, isMe: true, guest: false, roles: null };
const NOBODY = { ...YOU, id: "", name: "", color: "#8a93a0", isMe: false };
const refused = (op: string) => new RowsError("not_granted", `This file has no agentbook to ask for ${op}.`);
function answer(op: string, a: Record<string, any>): unknown {
  const path = String(a.path ?? "");
  if (op === "use") {
    if (a.name === "db" || a.name === "downloads") return {};
    return a.name === "user" ? { me: { ...YOU, isOwner: false, canEdit: false }, can: { "data.write": true, "files.write": false, "assets.write": false, "people.add": false }, nobody: NOBODY } : null;
  }
  if (op === "db.watch") return true;
  if (op === "db.get") {
    const r = rows.get(path);
    return r && a.since && r.rev === a.since ? { same: true } : (r ?? null);
  }
  if (op === "db.query") {
    const all = runQuery([...rows].filter(([p]) => parentOf(p) === path).map(([, r]) => r), queryFrom(a));
    return a.since == null ? { rows: all } : { rows: all, rev, ids: all.map((r) => r.id) };
  }
  if (op === "db.set") return write(path, a.data);
  if (op === "db.delete") return write(path, null);
  if (op === "db.update" || op === "db.acquire") {
    const was = rows.get(path)?.data;
    if (op === "db.update" && !was) throw new RowsError("invalid_argument", `There's no "${path}" to update.`);
    if (a.data) write(path, merged(was || {}, a.data));
    if (op === "db.acquire") return { acquired: true, holder: a.holder, version: rows.get(path)?.rev ?? 0, expiresAt: new Date(Date.now() + (Number(a.ttlMs) || 30e3)).toISOString() };
    return null;
  }
  if (op === "user.profiles") return Object.fromEntries(((a.ids || []) as string[]).map((id) => [id, id === YOU.id ? YOU : says.people?.[id] || { ...NOBODY, id }]));
  if (op === "user.search") return [];
  if (op === "artifact.metadata") return Object.fromEntries(((a.refs || []) as string[]).map((r) => [r, { id: "", title: "", type: null }]));
  if (op === "downloads.save") return save(String(a.filename), a.blob), { status: "saved" };
  if (op === "dash.query") {
    const got = says.answers?.[a.id] as { params: string; value: unknown } | undefined;
    if (!got) return { error: `"${a.id}" had no answer when this file was made.` };
    return got.params === JSON.stringify(a.params ?? {}) ? got.value : { error: "No data for these filters in this file." };
  }
  throw refused(op);
}

/* ---------- what's said to it ---------- */

let opened = { url: "", at: 0 };
addEventListener("message", (e) => {
  const m = e.data as Message;
  if (!isRelicMessage(m) || !e.source) return;
  const from = e.source as Window;
  if (m.type === "owned" && from === parent) {
    asked.get(String(m.id))?.(m.value);
    return void asked.delete(String(m.id));
  }
  if (m.type === "own" && from !== window) {
    const back = (value: unknown) => send(from, { type: "owned", id: m.id, value });
    const path = String(m.path);
    if (m.what === "file") return void Promise.resolve(file(path)).then(back);
    if (m.what === "page") return void page(path, (m.how as object) || {}).then(back);
    const f = [...document.querySelectorAll("iframe")].find((x) => x.contentWindow === from);
    if (m.what === "go" && f) void page(path, { theme: document.documentElement.dataset.theme, hash: String(m.hash || "") }).then((html) => setAttribute.call(f, "srcdoc", html));
    return;
  }
  if (inside) return;
  if (m.type === "open") {
    // A viewer passes on what a page in it asks, which came here too.
    const url = String(m.url ?? "");
    if (!/^(https?|mailto):/i.test(url) || (opened.url === url && Date.now() - opened.at < 1000)) return;
    opened = { url, at: Date.now() };
    return void openTab(url, "_blank", "noopener,noreferrer");
  }
  if (from !== window) return;
  if (m.type === "ready" && says.data !== undefined) send(window, { type: "data", data: says.data });
  if (m.type === "query") send(window, { type: "answer", id: m.id, error: "This file has no agentbook to ask." });
  if (m.type !== "use") return;
  try {
    send(window, { type: "used", id: m.id, value: answer(opOf(String(m.op)), (m.args || {}) as Record<string, unknown>) ?? null });
  } catch (x) {
    if (!(x instanceof RowsError)) throw x;
    send(window, { type: "used", id: m.id, error: { code: x.code, message: x.message } });
  }
});

/* ---------- its theme ---------- */

const root = document.documentElement;
if (inside) {
  if (inside.theme) root.dataset.theme = inside.theme;
  if (inside.hash) addEventListener("DOMContentLoaded", () => (location.hash = inside.hash!));
} else {
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const theme = () => (dark.matches ? "dark" : "light");
  root.dataset.theme ||= theme();
  dark.addEventListener("change", () => send(window, { type: "theme", theme: theme() }));
}
