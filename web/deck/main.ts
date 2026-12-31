// A deck's page, in its frame (plugin/shared/deck.ts says how it's kept, server/deck-frame.ts how it's served): the slides
// editor of @open-relics/react, with the deck's own files, each slide drawn as agentbook does (./look.ts). It pages
// through them, presents, and prints, which is how a browser makes a PDF. On a phone the slides are the page, and a tap
// presents from that one.
//
// What whoever can change the deck changes here is saved to the deck's own files a moment after the last of it, as a
// version by them, through what any app on agentbook saves itself with (claude.use("artifact")).
//
// Its #name is the slide's id (or slide-7, its place), so a link, and a comment, opens the deck there.

import "../themes/editor.ts";
import { openEditor } from "@open-relics/react/editor/standalone/slides";
import { DECK_CSS, DECK_JSON, deckPath, deckSays, slideFile } from "../../plugin/shared/deck.ts";
import type { DeckSays } from "../../plugin/shared/deck.ts";
import { lookOf } from "./look.ts";

declare global {
  interface Window {
    claude?: { use(name: string): Promise<any> };
    agentbook?: { open(url: string): void };
  }
}
interface Data {
  deck: string;
  css: string;
  slides: { id: string; html: string }[];
  shas: Record<string, string>;
  system?: string;
  files?: Record<string, string>;
}
const data: Data = { deck: "{}", slides: [], css: "", ...JSON.parse(document.getElementById("agentbook-deck")?.textContent || "{}") };
const said = deckSays(data.deck, data.slides.map((s) => slideFile(s.id)));
const says: DeckSays = "error" in said ? { title: "", size: [1920, 1080], slides: [], faces: [], inline: false } : { ...said, inline: said.inline && !data.css };
const css = [data.system, data.css].filter(Boolean).join("\n");

const root = document.documentElement;
const narrow = matchMedia("(max-width: 720px)");
const tell = (m: object) => parent !== window && parent.postMessage({ agentbook: 1, ...m }, "*");
const theme = () => (root.dataset.theme === "dark" ? "dark" : "light");
const at = () => {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    return "";
  }
};
const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");
document.getElementById("deck-old")?.remove();

/* ---------- its files, as the editor takes them ---------- */

// agentbook lets by what the format doesn't: a size with a space in it, an id twice in the order, a section with another id
// than its file's, or something round it. That's put right here, and in the file once somebody changes that one.
function deckFile(): string {
  if ("error" in said) return "{}";
  const deck = JSON.parse(data.deck);
  const order = deck.order === undefined || (Array.isArray(deck.order) && deck.order.every((id: unknown) => typeof id === "string" && /^[\w-]{1,64}$/.test(id)) && new Set(deck.order).size === deck.order.length);
  if (order && (deck.size === undefined || /^(16:9|4:3)$/.test(deck.size))) return data.deck;
  return `${JSON.stringify({ ...deck, order: says.slides, size: says.size[0] === 1440 ? "4:3" : "16:9" }, null, 2)}\n`;
}
const OPENS = /^((?:\s|<!--[\s\S]*?-->)*<section\b)((?:"[^"]*"|'[^']*'|[^'">])*)/i;
const ATTR = /(\s+)([^\s=>"'/]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?/g;
function slideFileOf({ id, html }: { id: string; html: string }): string {
  const read = (text: string) => {
    const t = document.createElement("template");
    t.innerHTML = text;
    const section = t.content.querySelector("section");
    return { section, fine: section?.id === id && [...t.content.childNodes].every((n) => n === section || n.nodeType === 8 || !n.textContent!.trim()) };
  };
  const { section, fine } = read(html);
  if (!section || fine) return html;
  // Its id alone, so the rest stays as somebody wrote it.
  const named = html.replace(OPENS, (_, opens, attrs) => {
    let has = false;
    const now = attrs.replace(ATTR, (all: string, space: string, name: string) => (has || name.toLowerCase() !== "id" ? all : ((has = true), `${space}id="${id}"`)));
    return `${opens}${has ? "" : ` id="${id}"`}${now}`;
  });
  if (read(named).fine) return named;
  section.id = id;
  return `${section.outerHTML}\n`;
}
const given: Record<string, string> = { [DECK_JSON]: deckFile(), ...Object.fromEntries(data.slides.map((s) => [slideFile(s.id), slideFileOf(s)])) };

/* ---------- saved ---------- */

// What agentbook has of each file, and the version of it that a save says it replaces.
const had = new Map(Object.entries(given).map(([p, text]): [string, { text: string; sha: string | null }] => [p, { text, sha: data.shas?.[p] || null }]));
let now = given;
let typing = false;
let timer = 0;
let saving = false;
const line = Object.assign(document.createElement("div"), { id: "said" });
line.setAttribute("role", "status");
const tells = (text: string, bad = false) => {
  line.textContent = text;
  line.classList.toggle("is-bad", bad);
};
// A picture that was put on a slide is one of the files as the editor has them, as data: its bytes, for agentbook.
function sent(text: string): string | Blob {
  const [, type, bytes] = /^data:([^;,]+);base64,(.*)$/s.exec(text) || [];
  return bytes === undefined ? text : new Blob([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], { type });
}
// The files that aren't as agentbook has them: null for one that's gone.
function unsaved(): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const [p, text] of Object.entries(now)) if (p !== DECK_CSS && had.get(p)?.text !== text) out.set(p, text);
  for (const p of had.keys()) if (!(p in now)) out.set(p, null);
  return out;
}
// Its cover is a slide of the deck's still.
function covered(text: string): string {
  const deck = JSON.parse(text);
  return !deck.cover || now[slideFile(deck.cover)] !== undefined ? text : `${JSON.stringify({ ...deck, cover: deck.order?.[0] }, null, 2)}\n`;
}
function changed(files: Record<string, string>) {
  now = files;
  tell({ type: "hold", on: true });
  tells("Saving…");
  clearTimeout(timer);
  timer = window.setTimeout(save, 2000);
}
async function save() {
  clearTimeout(timer);
  timer = 0;
  if (saving) return void (timer = window.setTimeout(save, 600));
  const what = unsaved();
  if (!what.size) return settled();
  const order = placesIn(now);
  saving = true;
  try {
    const app = await window.claude?.use("artifact");
    if (!app) throw { code: "not_granted" };
    const files: Record<string, object> = {};
    for (const [p, text] of what) files[p] = text === null ? { delete: true, ifMatch: had.get(p)!.sha } : { content: p === DECK_JSON ? covered(text) : sent(text), ifMatch: had.get(p)?.sha ?? null };
    const r = (await app.publish(files)) as { shas?: Record<string, string> };
    for (const [p, text] of what) text === null ? had.delete(p) : had.set(p, { text, sha: r.shas?.[p] || null });
    saving = false;
    if (!timer) settled();
  } catch (e) {
    saving = false;
    const { code, message, paths } = e as { code?: string; message?: string; paths?: { path: string }[] };
    if (code === "rate_limited") return again("Saving…", 15000);
    if (code === "unavailable" || code === "timeout") return again("Not saved: agentbook can't be reached.", 5000, true);
    if (code === "conflict") {
      const which = (paths || []).map((x) => (x.path === DECK_JSON ? "the order" : order.includes(x.path) ? `slide ${order.indexOf(x.path) + 1}` : "a slide you deleted"));
      tells(`Not saved: ${which.join(", ") || "the deck"} changed on agentbook since you opened the deck.`, true);
      const load = Object.assign(document.createElement("button"), { type: "button", textContent: "Load the new version", onclick: () => settled("") });
      line.append(load);
    } else tells(`Not saved: ${message || "you can only view these slides."}`, true);
  }
}
// Its slides' files, in order.
const placesIn = (files: Record<string, string>) => {
  const of = deckSays(files[DECK_JSON], Object.keys(files));
  return "error" in of ? [] : of.slides.map(slideFile);
};
const again = (text: string, ms: number, bad = false) => (tells(text, bad), void (timer = window.setTimeout(save, ms)));
function settled(text = "Saved") {
  tells(text);
  if (!typing) tell({ type: "hold", on: false });
}
document.addEventListener("visibilitychange", () => document.hidden && timer && save());
// While somebody types on a slide, no new version takes its place.
for (const how of ["focusin", "focusout"] as const)
  document.addEventListener(how, (e) => {
    const to = how === "focusin" ? e.composedPath()[0] : e.relatedTarget;
    const on = to instanceof HTMLElement && to.isContentEditable;
    if (on === typing) return;
    typing = on;
    if (on || (!timer && !saving && !line.classList.contains("is-bad"))) tell({ type: "hold", on });
  });

/* ---------- opened ---------- */

async function open(): Promise<void> {
  const editor = await openEditor({
    files: { ...given, ...(css ? { [DECK_CSS]: css } : {}) },
    host: { openLink: (url) => /^https?:/i.test(url) && (window.agentbook ? window.agentbook.open(url) : window.open(url, "_blank", "noopener")) },
    theme: theme(),
    at: at(),
    readOnly: true,
    // A name for one of the deck's files, whatever it's named from: in a copy of the deck in one file, its data.
    url(ref) {
      const p = deckPath(ref);
      return p ? (data.files ? data.files[p] || "" : enc(p)) : ref;
    },
    slides: { css: lookOf(says, css, data.slides.map((s) => s.html)), plays: true, leaves: true, apart: true },
    async onChange(files) {
      changed({ ...files });
      return files;
    },
    onPlace: (id) => location.replace(`#${encodeURIComponent(id)}`),
    onFull: (on) => tell({ type: "full", on }),
  });
  document.getElementById("at")!.after(line);
  addEventListener("hashchange", () => editor.update({ at: at() }));
  addEventListener("message", (e) => {
    if (e.source !== parent || e.data?.agentbook !== 1) return;
    if (e.data.type === "theme") editor.update({ theme: theme() });
    // To the slide a comment is on.
    if (e.data.type === "go") editor.update({ at: String(e.data.at) });
  });
  const may = await window.claude?.use("user").then((u) => u?.canEdit()).then((yes) => yes && window.claude!.use("artifact"));
  if (!may) return;
  const change = () => editor.update({ readOnly: narrow.matches });
  narrow.addEventListener("change", change);
  change();
}
void open();
