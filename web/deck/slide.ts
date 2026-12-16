// A slide as it's drawn (plugin/shared/deck.ts says how it's kept). Each is in a shadow tree of its own, with an <html>
// and a <body> in it, so deck.css's rules for those reach it and none of them reach the viewer, and slides side by side
// (the strip, a transition, the pages that print) don't share an id or a counter.
//
// What's drawn has the elements the slide's file has, in the same places, so an edit made on the page is written back
// to the same element of the file (edit.ts): what drawing adds to an element is marked (data-ab-…) and taken off again.

import { deckPath } from "../../plugin/shared/deck.ts";
import type { DeckSays } from "../../plugin/shared/deck.ts";
import { ICONS } from "./icons.ts";

export interface Deck {
  says: DeckSays;
  css: CSSStyleSheet;
  // The names its sections count by, so a page number is the slide's place.
  counts: string[];
  // It says how a fragment looks before its click.
  fragments: boolean;
  files?: Record<string, string>;
}
export interface Drawn {
  host: HTMLElement;
  section: HTMLElement;
}

/* ---------- what it's drawn with ---------- */

const BASE = `
:host{display:block;position:relative;overflow:hidden;contain:strict;user-select:none;-webkit-user-select:none}
:where(*){margin:0}
:where(html,body){display:block;width:100%;height:100%}
:where(body){color:#000;font:400 32px/1.2 sans-serif;text-align:left}
:where(section){display:block;position:relative;box-sizing:border-box;width:100%;height:100%;overflow:hidden;isolation:isolate;background:#fff}
aside,section[hidden]{display:none!important}
:where(section > *, section div){position:relative}
:where(h1){font-size:96px;font-weight:600}
:where(h2){font-size:64px;font-weight:600}
:where(h3){font-size:44px;font-weight:600}
:where(h4,h5,h6){font-size:inherit;font-weight:600}
:where(h1,h2,h3,h4,p,li,td,th,div){overflow-wrap:break-word;text-wrap:pretty}
:where(a){color:inherit}
:where(hr){border:0;border-top:2px solid}
:where(table){width:100%;border:2px solid #0003;border-collapse:collapse;font:inherit;text-align:left}
:where(td,th){padding:.35em .6em;border-top:2px solid #0003;vertical-align:top}
:where(th){font-weight:600}
:where(img,video){object-fit:cover}
:where(x-shape,x-icon,x-connector,x-embed){display:block}
:where(x-shape){width:64px;height:32px}
:where(x-shape[kind=rounded]){border-radius:24px}
:where(x-shape[kind=ellipse]){border-radius:50%}
:where(x-shape[kind=line]){height:4px;background:currentColor}
x-shape[kind=diamond]{clip-path:polygon(50% 0,100% 50%,50% 100%,0 50%)}
x-shape[kind=arrow-right]{clip-path:polygon(0 25%,60% 25%,60% 0,100% 50%,60% 100%,60% 75%,0 75%)}
x-shape[kind=arrow-left]{clip-path:polygon(100% 25%,40% 25%,40% 0,0 50%,40% 100%,40% 75%,100% 75%)}
x-shape[kind=arrow-down]{clip-path:polygon(25% 0,25% 60%,0 60%,50% 100%,100% 60%,75% 60%,75% 0)}
x-shape[kind=arrow-up]{clip-path:polygon(25% 100%,25% 40%,0 40%,50% 0,100% 40%,75% 40%,75% 100%)}
:where(x-shape[kind=arrow-down],x-shape[kind=arrow-up]){width:32px;height:24px}
:where(x-icon){flex:none;width:48px;height:48px}
:where(x-connector){flex:none;border-width:2px;border-style:solid}
x-connector{box-sizing:border-box;border-color:transparent!important;pointer-events:none}
x-connector[x1]{position:absolute;inset:0}
img[data-ab-gone]{background:repeating-conic-gradient(#8883 0 25%,#8881 0 50%) 0 0/32px 32px}
`;
// A deck with its styles in the slides: lengths include a box's padding and border.
const INLINE = ":where(*){box-sizing:border-box}";
// A step with no look of its own before its click: not there yet.
const FRAGMENT = ":where(.fragment){opacity:0;transition:opacity .35s}:where(.fragment.visible){opacity:1}";
// Drawn still (the strip, the page, what prints) and for someone with Reduce Motion: each at the look its rule has.
const STILL = "*,*::before,*::after{animation:none!important;transition:none!important}";
// Being changed on the page (edit.ts).
const EDIT = `
:host(.can-edit) :is(h1,h2,h3,h4,h5,h6,p,ul,ol,td,th,[data-ab-words]):hover{outline:3px solid #2f6feb66;outline-offset:6px;cursor:text}
[contenteditable]{user-select:text;-webkit-user-select:text;outline:4px solid #2f6feb!important;outline-offset:6px;cursor:text;caret-color:auto}
`;
const sheet = (css: string) => {
  const s = new CSSStyleSheet();
  s.replaceSync(css);
  return s;
};
const base = sheet(BASE);
const inline = sheet(INLINE);
const fragment = sheet(FRAGMENT);
const still = sheet(STILL);
const editing = sheet(EDIT);

/* ---------- its files and its css ---------- */

const enc = (p: string) => p.split("/").map(encodeURIComponent).join("/");
// Where a file a slide names is, from this page: one of the deck's, the data it came with, or the address as it is.
export function srcOf(d: Deck, ref: string): string {
  const p = deckPath(ref);
  return p ? (d.files ? d.files[p] || "" : enc(p)) : ref;
}
// CSS for a slide: its files' addresses, and a length of the window's as one of the slide's.
export function cssFor(d: Deck, css: string): string {
  const [w, h] = d.says.size;
  return css
    .replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^"')\s]+))\s*\)/gi, (all, a, b, c) => ((ref: string) => (deckPath(ref) ? `url("${srcOf(d, ref)}")` : all))(a ?? b ?? c ?? ""))
    .replace(/(^|[\s:(,+*/-])(-?[\d.]+)(vw|vh)\b/gi, (_, at, n, u) => `${at}${(Number(n) * (u.toLowerCase() === "vw" ? w : h)) / 100}px`);
}
const RULE = (name: string) => new RegExp(`@${name}\\b[^{;]*\\{[^}]*\\}`, "gi");
// deck.css as each slide gets it, with what only a document takes (its fonts, its @property) in this one.
export function deckOf(says: DeckSays, css: string, files?: Record<string, string>): Deck {
  const d: Deck = { says, css: new CSSStyleSheet(), counts: [], fragments: /\.fragment\b/.test(css), files };
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, " ");
  const here: string[] = [];
  for (const f of says.faces) for (const x of f.files || []) here.push(`@font-face{font-family:${JSON.stringify(f.family)};src:url("${srcOf(d, x.src)}");font-display:swap;${x.weight ? `font-weight:${x.weight};` : ""}${x.style ? `font-style:${x.style};` : ""}${x.stretch ? `font-stretch:${x.stretch}%;` : ""}}`);
  let rules = plain;
  for (const name of ["font-face", "property"]) rules = rules.replace(RULE(name), (r) => (here.push(cssFor(d, r)), ""));
  rules = rules.replace(/@import\b[^;]*;/gi, "").replace(/:root\b/g, ".ab-root");
  for (const m of plain.matchAll(/([^{}]*)\{[^{}]*counter-increment\s*:\s*([\w-]+)/gi)) if (/(^|[\s,])section(?![\w-])[^\s>+~]*\s*(,|$)/.test(m[1]) && !d.counts.includes(m[2])) d.counts.push(m[2]);
  d.css.replaceSync(cssFor(d, rules));
  const style = document.createElement("style");
  style.textContent = here.join("\n");
  document.head.append(style);
  return d;
}

/* ---------- a slide's file, and back ---------- */

// Its <section>, in a document where nothing loads and no script runs.
export function sectionOf(html: string): HTMLElement {
  const t = document.createElement("template");
  t.innerHTML = html;
  return t.content.querySelector("section") || t.content.ownerDocument.createElement("section");
}
// The file again, with what it had before its section (a comment).
export const fileOf = (section: HTMLElement, was: string): string => `${/^(?:\s|<!--(?:(?!<section)[\s\S])*?-->)*(?=<section\b)/i.exec(was)?.[0] || ""}${section.outerHTML}\n`;
export const notesOf = (section: HTMLElement): string => {
  const a = section.querySelector(":scope > aside");
  return a ? (a.querySelector("p, li, br, div") ? a.innerHTML.replace(/\s+/g, " ").replace(/<br\b[^>]*>|<\/(p|li|div)>/gi, "\n").replace(/<[^>]*>/g, "") : a.textContent || "").replace(/&(amp|lt|gt|nbsp);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", nbsp: " " })[e as "amp"]).replace(/[ \t]*\n[ \t]*/g, "\n").trim() : "";
};

// What drawing put on an element: what it was, so writing it back leaves the file as it was.
const marked = (el: Element, name: string, was: string | null) => {
  if (!el.hasAttribute(`data-ab-${name}`)) el.setAttribute(`data-ab-${name}`, was ?? "");
};
export function unmark(el: Element): void {
  for (const e of [el, ...el.querySelectorAll("*")]) {
    for (const a of [...e.attributes]) {
      const name = /^data-ab-(src|poster|style|data-video|href)$/.exec(a.name)?.[1];
      if (name) e.setAttribute(name, a.value);
      if (a.name === "data-ab-step") e.classList.remove("visible", "current-fragment");
      if (a.name.startsWith("data-ab-")) e.removeAttribute(a.name);
    }
    e.removeAttribute("contenteditable");
    e.removeAttribute("spellcheck");
    if (e.getAttribute("class") === "") e.removeAttribute("class");
  }
}
const put = (el: Element, name: string, value: string) => {
  const was = el.getAttribute(name);
  if (was === value) return;
  marked(el, name, was);
  el.setAttribute(name, value);
};

// `n`: its place among the slides shown, from 1. `live`: it plays (Present): its motion runs, and its steps wait.
// `small`: in the strip, where a page inside it isn't run.
export function drawSlide(d: Deck, from: HTMLElement, n: number, { live = false, small = false, edit = false }: { live?: boolean; small?: boolean; edit?: boolean } = {}): Drawn {
  const host = document.createElement("div");
  host.className = "sl";
  host.style.width = `${d.says.size[0]}px`;
  host.style.height = `${d.says.size[1]}px`;
  const root = host.attachShadow({ mode: "open" });
  root.adoptedStyleSheets = [base, ...(d.says.inline ? [inline] : []), ...(d.fragments ? [] : [fragment]), d.css, ...(live ? [] : [still]), ...(edit ? [editing] : [])];
  const html = document.createElement("html");
  const body = document.createElement("body");
  html.className = "ab-root";
  if (d.counts.length) html.style.counterReset = d.counts.map((c) => `${c} ${n - 1}`).join(" ");
  const section = document.importNode(from, true);
  // One that's hidden still shows on the page, where it can be brought back.
  if (section.hidden) (section.hidden = false), marked(section, "hidden", "");
  for (const el of [section, ...section.querySelectorAll<HTMLElement>("*")]) {
    for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
    const style = el.getAttribute("style");
    if (style && /url\(|\dv[wh]\b/i.test(style)) put(el, "style", cssFor(d, style));
    if (/^(IMG|VIDEO|SOURCE)$/.test(el.tagName)) for (const name of ["src", "poster", "data-video"]) if (el.getAttribute(name)) put(el, name, srcOf(d, el.getAttribute(name)!));
    if (el.tagName === "IMG") crop(el);
    if (el.tagName === "A" && !/^(https?:|mailto:|#)/i.test((el.getAttribute("href") || "").trim())) put(el, "href", "");
    if (!live && el.classList.contains("fragment")) marked(el, "step", ""), el.classList.add("visible");
  }
  // A drawing with rules of its own is a picture, so they reach nothing else.
  for (const svg of section.querySelectorAll("svg")) if (svg.querySelector("style")) svg.replaceWith(asPicture(svg));
  for (const x of section.querySelectorAll<HTMLElement & { page?: string }>("x-embed")) {
    if (!small) x.page = x.innerHTML;
    x.replaceChildren();
  }
  body.append(section);
  html.append(body);
  root.append(html);
  root.addEventListener("error", (e) => (e.target as Element)?.tagName === "IMG" && (e.target as Element).setAttribute("data-ab-gone", ""), true);
  return { host, section };
}
// data-crop="ZOOM X% Y%": a part of the picture, as someone cropped it.
function crop(el: HTMLElement) {
  const m = /^\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%/.exec(el.getAttribute("data-crop") || "");
  if (!m) return;
  const cut = Math.max(0, 1 - 1 / Math.max(1, Number(m[1]))) * 100;
  const [x, y] = [Number(m[2]) / 100, Number(m[3]) / 100];
  put(el, "style", `${el.getAttribute("style") || ""};object-view-box:inset(${cut * y}% ${cut * (1 - x)}% ${cut * (1 - y)}% ${cut * x}%)`);
}
function asPicture(svg: SVGElement): HTMLElement {
  const img = document.createElement("img");
  const copy = svg.cloneNode(true) as SVGElement;
  for (const name of ["style", "class", "id"]) {
    if (svg.getAttribute(name)) img.setAttribute(name, svg.getAttribute(name)!);
    copy.removeAttribute(name);
  }
  if (!copy.getAttribute("xmlns")) copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  for (const name of ["width", "height"]) if (svg.getAttribute(name)) img.setAttribute(name, svg.getAttribute(name)!);
  img.alt = svg.getAttribute("aria-label") || "";
  img.style.objectFit ||= "contain";
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  return img;
}

/* ---------- the elements a slide has that HTML doesn't ---------- */

const SVG = 'xmlns="http://www.w3.org/2000/svg"';
class Glyph extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const g = ICONS[this.getAttribute("name") || ""] || "";
    this.attachShadow({ mode: "open" }).innerHTML = `<svg ${SVG} viewBox="-3 -3 30 30" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:block" aria-hidden="true">${g}</svg>`;
  }
}
class Embed extends HTMLElement {
  page?: string;
  connectedCallback() {
    if (this.shadowRoot || this.page == null) return;
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts");
    f.style.cssText = "display:block;width:100%;height:100%;border:0;pointer-events:none";
    f.srcdoc = this.page;
    f.tabIndex = -1;
    this.attachShadow({ mode: "open" }).append(f);
  }
}
// A line from one point to another, with its heads: straight, bent in two or three, or curved by hand (`bend`).
class Connector extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const cs = getComputedStyle(this);
    const w = Math.min(32, Number.parseFloat(cs.borderTopWidth) || 2);
    const a = (name: string) => this.getAttribute(name);
    const at = (v: string | null, whole: number) => (v && /%\s*$/.test(v) ? (Number.parseFloat(v) / 100) * whole : Number.parseFloat(v || "0") || 0);
    // Its box, less the border that says how thick it is.
    const [bw, bh] = [this.offsetWidth, this.offsetHeight];
    let p1: Pt;
    let p2: Pt;
    if (a("x1") != null) {
      p1 = [at(a("x1"), bw), at(a("y1"), bh)];
      p2 = [at(a("x2"), bw), at(a("y2"), bh)];
    } else {
      const from = a("from") || "tl";
      // A flat one is a level line, whatever its border makes it.
      const [x, y] = [bw <= 2 * w ? 0 : bw, bh <= 2 * w ? 0 : bh];
      p1 = [from.endsWith("r") ? x : 0, from.startsWith("b") ? y : 0];
      p2 = [x - p1[0], y - p1[1]];
    }
    const pts = route(p1, p2, a("route") || "straight");
    const bend = (a("bend") || "").trim().split(/\s+/).map(Number);
    let d = `M${pts.map((p) => p.join(" ")).join("L")}`;
    let [out, into]: [Pt, Pt] = [pts[1], pts[pts.length - 2]];
    if (bend.length === 2 && bend.every(Number.isFinite) && bend[1] && pts.length === 2) {
      const [dx, dy] = [p2[0] - p1[0], p2[1] - p1[1]];
      const mid: Pt = [p1[0] + bend[0] * dx - bend[1] * dy, p1[1] + bend[0] * dy + bend[1] * dx];
      const c: Pt = [2 * mid[0] - (p1[0] + p2[0]) / 2, 2 * mid[1] - (p1[1] + p2[1]) / 2];
      d = `M${p1.join(" ")}Q${c.join(" ")} ${p2.join(" ")}`;
      out = into = c;
    }
    const both = a("head") || "end";
    const heads = [a("head-start") || (both === "both" ? "filled" : "none"), a("head-end") || (both === "none" ? "none" : "filled")];
    const dash = { dashed: `${w * 4} ${w * 3}`, dotted: `0 ${w * 2.5}` }[cs.borderTopStyle];
    this.attachShadow({ mode: "open" }).innerHTML = `<svg ${SVG} width="1" height="1" style="position:absolute;left:${-w}px;top:${-w}px;overflow:visible" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>${head(p1, out, w, heads[0])}${head(p2, into, w, heads[1])}</svg>`;
    if (cs.position === "static") this.style.position = "relative";
  }
}
type Pt = [number, number];
function route(a: Pt, b: Pt, how: string): Pt[] {
  if (a[0] === b[0] || a[1] === b[1] || how === "straight") return [a, b];
  if (how === "hv") return [a, [b[0], a[1]], b];
  if (how === "vh") return [a, [a[0], b[1]], b];
  const wide = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
  const mid = wide ? (a[0] + b[0]) / 2 : (a[1] + b[1]) / 2;
  return wide ? [a, [mid, a[1]], [mid, b[1]], b] : [a, [a[0], mid], [b[0], mid], b];
}
function head(tip: Pt, from: Pt, w: number, kind: string): string {
  if (kind === "none") return "";
  const len = Math.hypot(tip[0] - from[0], tip[1] - from[1]) || 1;
  const [ux, uy] = [(tip[0] - from[0]) / len, (tip[1] - from[1]) / len];
  const [l, s] = [w * 4, w * 2];
  const side = (k: number) => `${tip[0] - ux * l - uy * s * k} ${tip[1] - uy * l + ux * s * k}`;
  return kind === "open" ? `<path d="M${side(1)}L${tip.join(" ")}L${side(-1)}"/>` : `<path d="M${tip.join(" ")}L${side(1)}L${side(-1)}Z" fill="currentColor"/>`;
}
customElements.define("x-icon", Glyph);
customElements.define("x-embed", Embed);
customElements.define("x-connector", Connector);
