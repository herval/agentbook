// A whiteboard's page as SVG: a group for each element (scene.ts says where it all goes), back to front. One that's the
// same stays as it is in the page, so a drag redraws what moves and what it's joined to.

import { nameOf, plain } from "../../plugin/shared/board.ts";
import type { ImageEl, StrokeEl } from "../../plugin/shared/board.ts";
import { edge, fill, ink, marker, on, wash } from "./colors.ts";
import { inInk, pictureSize, pictureUrl } from "./picture.ts";
import type { Size } from "./picture.ts";
import { lineOf, middle, pointing } from "./route.ts";
import type { Point } from "./route.ts";
import { PAD } from "./scene.ts";
import type { Item, Scene } from "./scene.ts";
import { outline, roundRect } from "./shape.ts";
import { setText, weightOf } from "./text.ts";
import type { Set as Lines } from "./text.ts";

const n = (v: number): string => String(Math.round(v * 100) / 100);
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);

// Words already set out, from a place.
export function wordsSvg(t: Lines, x: number, y: number, color: string, cls = ""): string {
  let out = "";
  for (const l of t.lines) {
    for (const b of l.bits) {
      if (!b.text.trim()) continue;
      const size = b.code ? t.size * 0.92 : t.size;
      const look = `${b.code ? ' class="mono"' : b.italic ? ' font-style="italic"' : ""}`;
      const text = `<text x="${n(x + b.x)}" y="${n(y + l.y)}" font-size="${n(size)}" font-weight="${weightOf(t.size, b.bold)}"${look}${b.link ? ' text-decoration="underline"' : ""}>${esc(b.text)}</text>`;
      if (b.code) out += `<rect x="${n(x + b.x - 2)}" y="${n(y + l.y - t.size * 0.95)}" width="${n(b.w + 4)}" height="${n(t.size * 1.28)}" rx="3" class="code"/>`;
      out += b.link ? `<a data-link="${esc(b.link)}" tabindex="-1">${text}</a>` : text;
    }
  }
  return out && `<g fill="${color}"${cls ? ` class="${cls}"` : ""}>${out}</g>`;
}
// One line, cut where it would pass a width.
function cut(text: string, size: number, width: number): Lines {
  let t = setText(text, size, 0, "left", true);
  for (let k = text.length; t.w > width && k > 1; ) {
    k = Math.max(1, Math.min(k - 1, Math.floor((k * width) / t.w)));
    t = setText(`${text.slice(0, k).trimEnd()}…`, size, 0, "left", true);
  }
  return t;
}
function headSvg(p: Point, [dx, dy]: Point, kind: string, size: number): string {
  if (kind === "circle") return `<circle cx="${n(p[0] - (dx * size) / 2)}" cy="${n(p[1] - (dy * size) / 2)}" r="${n(size / 2)}" stroke="none"/>`;
  const [bx, by] = [p[0] - dx * size, p[1] - dy * size];
  const half = size * 0.48;
  return `<path d="M${n(p[0])} ${n(p[1])}L${n(bx - dy * half)} ${n(by + dx * half)}L${n(bx + dy * half)} ${n(by - dx * half)}Z" stroke-linejoin="round" stroke-width="1"/>`;
}
export const headSize = (weight: number): number => 8 + weight * 2;

// A pen line, smooth from the middle of one leg to the middle of the next. A point that's there twice is a corner.
export function strokeLine(points: StrokeEl["points"]): string {
  const at = ([x, y]: Point) => `${n(x)} ${n(y)}`;
  const last = points.length - 1;
  let d = `M${at(points[0])}`;
  for (let i = 1; i < last; i++) d += `Q${at(points[i])} ${at([(points[i][0] + points[i + 1][0]) / 2, (points[i][1] + points[i + 1][1]) / 2])}`;
  return `${d}L${at(points[last])}`;
}
// Where all of a picture is when it fills a box, from the box's corner: as `crop` says, or the middle of it.
export function filling(box: Size, its: Size, crop: ImageEl["crop"]): Size & { x: number; y: number } {
  const k = Math.max(box.w / its.w, box.h / its.h) * (crop?.zoom ?? 1);
  const [w, h] = [its.w * k, its.h * k];
  return { x: (box.w - w) * (crop?.x ?? 0.5), y: (box.h - h) * (crop?.y ?? 0.5), w, h };
}
// `its`: how large the picture is of itself, once that's known. Cut where it leaves its box.
function pictureSvg(el: ImageEl, box: Size, its: Size | null): string {
  const r = its && el.crop ? filling(box, its, el.crop) : { x: 0, y: 0, w: box.w, h: box.h };
  const one = (url: string, cls = "") => `<image href="${esc(url)}" x="${n(r.x)}" y="${n(r.y)}" width="${n(r.w)}" height="${n(r.h)}" preserveAspectRatio="${its && el.crop ? "none" : "xMidYMid slice"}"${cls}/>`;
  const both = inInk(el.src);
  const shown = both ? one(both[0], ' class="by-day"') + one(both[1], ' class="by-night"') : one(pictureUrl(el.src));
  const all = `<svg width="${n(box.w)}" height="${n(box.h)}">${shown}</svg>${/^data:image\/svg/i.test(el.src) ? "" : `<rect width="${n(box.w)}" height="${n(box.h)}" class="rim"/>`}`;
  const named = el.alt ? `<title>${esc(el.alt)}</title>` : "";
  return el.href ? `<a data-link="${esc(el.href)}" tabindex="-1">${named}${all}</a>` : named + all;
}
const PAINT: Record<string, string> = { pencil: "0.85", watercolor: "0.5" };

export function itemSvg(i: Item, size: (src: string) => Size | "lost" | null = () => null): string {
  const svg = uprightSvg(i, size);
  const [x, y] = middle(i.box);
  return i.el.turn ? `<g transform="rotate(${n(i.el.turn)} ${n(x)} ${n(y)})">${svg}</g>` : svg;
}
function uprightSvg(i: Item, size: (src: string) => Size | "lost" | null): string {
  const { el, box } = i;
  const move = (inner: string, more = "") => `<g transform="translate(${n(box.x)} ${n(box.y)})${more}">${inner}</g>`;
  if (el.type === "shape") {
    const o = outline(el.kind, box.w, box.h);
    const line = el.stroke ? ink(el.stroke) : el.hollow ? "var(--ink)" : edge(el.color);
    const paint = `fill="${el.hollow ? "none" : fill(el.color)}" stroke="${line}" stroke-width="${el.stroke || el.hollow ? 2 : 1}"`;
    return move(`<path d="${o.path}" ${paint} stroke-linejoin="round"${el.hollow ? ' pointer-events="all"' : ""}/>${o.over ? `<path d="${o.over}" fill="none" stroke="${line}" stroke-width="${el.stroke || el.hollow ? 2 : 1}"/>` : ""}`) + wordsSvg(i.text!, i.at!.x, i.at!.y, el.ink ? ink(el.ink) : el.hollow ? "var(--ink)" : on(el.color));
  }
  if (el.type === "note") {
    const by = el.author ? wordsSvg(cut(el.author, 12, box.w - 32), box.x + 16, box.y + box.h - 28, on(el.color), "soft") : "";
    return `<g${el.tilt ? ` transform="rotate(${n(el.tilt)} ${n(box.x + box.w / 2)} ${n(box.y + box.h / 2)})"` : ""}>${move(`<path d="${roundRect(box.w, box.h, 3)}" fill="${fill(el.color)}" class="note"/>`)}${wordsSvg(i.text!, i.at!.x, i.at!.y, el.ink ? ink(el.ink) : on(el.color))}${by}</g>`;
  }
  if (el.type === "text") return wordsSvg(i.text!, i.at!.x, i.at!.y, ink(el.color), el.text ? "" : "hint");
  if (el.type === "container") return move(`<path d="${roundRect(box.w, box.h, 12)}" fill="${wash(el.color, 22)}" stroke="${el.color === "white" ? "var(--hard)" : edge(el.color)}" stroke-width="1.25"/>`) + (el.text ? wordsSvg(cut(plain(el.text), 14, box.w - 4), box.x + 2, box.y - 25, "var(--soft)") : "");
  if (el.type === "table") {
    const { xs, ys, cells } = i.grid!;
    const at = (v: number, from: number) => n(v - from);
    const clip = `t-${esc(i.id)}`;
    const tint = (c: string, y: number, x = 0, w = box.w) => `<rect x="${n(x)}" y="${at(ys[y], box.y)}" width="${n(w)}" height="${n(ys[y + 1] - ys[y])}" fill="${c}"/>`;
    const fills = el.rows.flatMap((r, y) => el.cols.flatMap((c, x) => (el.fills[r.id]?.[c.id] ? [tint(wash(el.fills[r.id][c.id], 55), y, xs[x] - box.x, xs[x + 1] - xs[x])] : []))).join("");
    const lines = `${xs.slice(1, -1).map((x) => `M${at(x, box.x)} 0V${n(box.h)}`).join("")}${ys.slice(1, -1).map((y) => `M0 ${at(y, box.y)}H${n(box.w)}`).join("")}`;
    const words = cells.flatMap((row, y) => row.map((t, x) => wordsSvg(t, xs[x] + PAD.x, ys[y] + PAD.y, "var(--ink)"))).join("");
    return `${move(`<clipPath id="${clip}"><path d="${roundRect(box.w, box.h, 8)}"/></clipPath><g clip-path="url(#${clip})"><rect width="${n(box.w)}" height="${n(box.h)}" fill="var(--card)"/>${el.head ? tint(el.color === "white" ? "var(--head)" : wash(el.color, 55), 0) : ""}${fills}<path d="${lines}" fill="none" stroke="var(--line)"/></g><path d="${roundRect(box.w, box.h, 8)}" fill="none" stroke="var(--hard)"/>`)}${words}`;
  }
  if (el.type === "arrow") {
    const p = i.path!;
    const c = ink(el.color);
    const size = headSize(el.weight);
    const ways = pointing(p);
    const d = lineOf(p, el.heads.map((h) => (h === "none" ? 0 : size * 0.8)) as [number, number]);
    const heads = el.heads.map((h, k) => (h === "none" ? "" : headSvg(p.points[k ? p.points.length - 1 : 0], ways[k], h, size))).join("");
    let label = "";
    if (el.label) {
      const t = setText(el.label, 14, 0, "left");
      const [x, y] = [p.label[0] - t.w / 2, p.label[1] - t.h / 2];
      label = `<rect x="${n(x - 6)}" y="${n(y - 2)}" width="${n(t.w + 12)}" height="${n(t.h + 4)}" rx="6" fill="var(--bg)"/>${wordsSvg(t, x, y, "var(--ink)")}`;
    }
    return `<path d="${d}" class="near"/><path d="${d}" fill="none" stroke="${c}" stroke-width="${n(el.weight)}" stroke-linecap="round" stroke-linejoin="round"${el.dash ? ` stroke-dasharray="${n(el.weight * 3)} ${n(el.weight * 3)}"` : ""}/><g fill="${c}" stroke="${c}">${heads}</g>${label}`;
  }
  if (el.type === "stroke") {
    const marks = el.brush === "highlighter";
    const d = strokeLine(el.points);
    return `<path d="${d}" class="near"/><path d="${d}" fill="none" stroke="${marks ? marker(el.color) : ink(el.color)}" stroke-width="${n(el.width)}" stroke-linecap="round" stroke-linejoin="round"${marks ? ' class="mark"' : PAINT[el.brush] ? ` opacity="${PAINT[el.brush]}"` : ""}/>`;
  }
  const its = el.type === "image" ? size(el.src) : null;
  if (el.type === "image" && its !== "lost") return move(pictureSvg(el, box, its));
  // One that isn't drawn here, or whose picture isn't there: its box, and what it is.
  const name = el.type === "other" ? el.name : nameOf(i.data);
  const t = setText(name, 13, Math.max(40, box.w - 16), "center");
  const fits = t.h < box.h - 4 && !t.broken;
  return move(`<path d="${roundRect(box.w, box.h, 8)}" class="other"/><title>${esc(name)}</title>`) + (fits ? wordsSvg(t, box.x + 8, box.y + (box.h - t.h) / 2, "var(--soft)") : "");
}

const SVG = "http://www.w3.org/2000/svg";
// The page's groups in `stage`, as a scene has them: made, changed, moved and taken out as they need be.
export class Drawing {
  #stage: SVGGElement;
  #has = new Map<string, { g: SVGGElement; item: Item }>();
  constructor(stage: SVGGElement) {
    this.#stage = stage;
  }
  show(s: Scene): void {
    for (const [id, h] of this.#has)
      if (!s.by.has(id) || !s.items.includes(s.by.get(id)!)) {
        h.g.remove();
        this.#has.delete(id);
      }
    let after: ChildNode | null = null;
    for (const item of s.items) {
      let h = this.#has.get(item.id);
      if (!h) {
        const g = document.createElementNS(SVG, "g");
        g.dataset.id = item.id;
        this.#has.set(item.id, (h = { g, item: null as unknown as Item }));
      }
      if (h.item !== item) {
        h.item = item;
        h.g.innerHTML = itemSvg(item, this.#size);
      }
      const next = after ? after.nextSibling : this.#stage.firstChild;
      if (next !== h.g) this.#stage.insertBefore(h.g, next);
      after = h.g;
    }
  }
  // How large a picture is, with the elements that show it drawn again once that's known.
  #size = (src: string): Size | "lost" | null =>
    pictureSize(src, (came) => {
      for (const h of this.#has.values()) if (h.item.el.type === "image" && h.item.el.src === came) h.g.innerHTML = itemSvg(h.item, this.#size);
    });
  of(id: string): SVGGElement | undefined {
    return this.#has.get(id)?.g;
  }
}
