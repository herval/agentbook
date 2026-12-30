// What's wrong with how a whiteboard looks, for the agent that made it (ab_artifact_check): words that don't fit, things
// over one another, arrows that go nowhere or through something. One line each, by the elements' ids.

import { layout, linesOf } from "@open-relics/react/editor/standalone/whiteboard";
import type { Placed, Point, Rect } from "@open-relics/react/editor/standalone/whiteboard";
import { boardFrom, pictureId, plain } from "../../plugin/shared/board.ts";
import type { Row } from "../frame/rows.ts";
import { forEditor } from "./rows.ts";

const MOST = 40;
const SLACK = 3; // px two things may share before it's an overlap
const SOLID = new Set(["shape", "note", "table", "text", "image", "other"]);
type Size = { w: number; h: number };
type Sizes = (src: string) => Size | "lost" | null;
const round = (n: number): number => Math.ceil(n);
const holds = (a: Rect, b: Rect): boolean => b.x >= a.x - 0.5 && b.y >= a.y - 0.5 && b.x + b.w <= a.x + a.w + 0.5 && b.y + b.h <= a.y + a.h + 0.5;
const meets = (a: Rect, b: Rect, by: number): boolean => a.x + by < b.x + b.w && a.x + a.w - by > b.x && a.y + by < b.y + b.h && a.y + a.h - by > b.y;
const common = (a: Rect, b: Rect): [w: number, h: number] => [round(Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), round(Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))];
const called = (i: Placed): string => {
  const said = i.el.type === "arrow" ? i.el.label : i.el.type === "table" ? Object.values(i.el.rows[0].cells)[0] || "" : i.el.type === "other" ? i.el.name : i.el.type === "image" ? i.el.alt : i.el.type === "stroke" ? "" : plain(i.el.text);
  const s = said.replace(/\s+/g, " ").trim();
  return s ? `${i.id} ("${s.length > 24 ? `${s.slice(0, 23)}…` : s}")` : i.id;
};

const CUT = 0.15; // how much of a picture its box may cut off
function picture(i: Placed, size: Sizes, out: string[]): void {
  const { el, box } = i;
  const its = el.type === "image" ? size(el.src) : null;
  if (el.type !== "image" || !its) return;
  if (its === "lost") return void out.push(`${called(i)}: its picture isn't on this whiteboard. Set src to the path of the picture's file where you work.`);
  const k = box.w / box.h / (its.w / its.h);
  const off = 1 - Math.min(k, 1 / k);
  if (!el.crop && off > CUT) out.push(`${called(i)}: its box cuts off ${Math.round(off * 100)}% of the picture. Make h ${round((box.w * its.h) / its.w)}, or w ${round((box.h * its.w) / its.h)}.`);
}
function words(i: Placed, out: string[]): void {
  const { el } = i;
  if ((el.type === "shape" || el.type === "note") && el.text.trim()) {
    const whole = linesOf(el.text, el.size, i.room!.w);
    if (whole.broken) out.push(`${called(i)}: "${whole.broken}" is wider than its ${el.type}. Make w ${round(el.w + linesOf(whole.broken, el.size, 0, { bold: true }).w - i.room!.w + 8)} or more.`);
    else if (i.spills) out.push(`${called(i)}: its words need ${round(whole.h - i.room!.h)} px more height. Make h ${round((el.h * whole.h) / i.room!.h + 4)} or more, or say less.`);
  } else if (el.type === "container" && el.text) {
    const { w } = linesOf(plain(el.text), 14, 0, { bold: true });
    if (w > el.w - 4) out.push(`${called(i)}: its title is cut. It takes ${round(w)} px, and the section is ${el.w} wide.`);
  } else if (el.type === "table")
    i.grid!.cells.forEach((row, y) =>
      row.forEach((c, x) => {
        if (c.broken) out.push(`${called(i)}: "${c.broken}" is wider than column ${el.cols[x].id} (row ${el.rows[y].id}). Make its w ${round(linesOf(c.broken, el.size, 0, { bold: true }).w + 2 * i.grid!.pad.x + 2)} or more.`);
      }),
    );
  else if (el.type === "text" && el.wrap && i.text!.broken) out.push(`${called(i)}: "${i.text!.broken}" is wider than its wrap, ${el.wrap}.`);
}
// Whether a leg goes through a box, by more than its edge.
const through = (a: Point, b: Point, r: Rect): boolean => Math.min(a[0], b[0]) < r.x + r.w - SLACK && Math.max(a[0], b[0]) > r.x + SLACK && Math.min(a[1], b[1]) < r.y + r.h - SLACK && Math.max(a[1], b[1]) > r.y + SLACK;

function onPage(all: Placed[], size: Sizes, out: string[]): void {
  const boxes = all.filter((i) => SOLID.has(i.el.type));
  const sections = all.filter((i) => i.el.type === "container");
  const ends = ({ el }: Placed): Rect[] => (el.type === "arrow" ? all.filter((x) => x.id === el.from || x.id === el.to).map((x) => x.box) : []);
  for (const i of all) {
    words(i, out);
    picture(i, size, out);
  }
  boxes.forEach((a, n) => {
    for (const b of boxes.slice(n + 1)) {
      if (!meets(a.box, b.box, SLACK)) continue;
      // Put on something larger, over it: meant. Under it: not seen.
      if (holds(a.box, b.box)) continue;
      if (holds(b.box, a.box) && b.el.type !== "text" && !(b.el.type === "shape" && b.el.hollow)) out.push(`${called(a)} is hidden under ${called(b)}.`);
      else {
        const [w, h] = common(a.box, b.box);
        out.push(`${called(a)} and ${called(b)} overlap, by ${w} × ${h} px.`);
      }
    }
  });
  for (const [n, a] of sections.entries()) {
    for (const i of boxes) {
      const [w, h] = common(a.box, i.box);
      if (meets(a.box, i.box, SLACK) && !holds(a.box, i.box) && !holds(i.box, a.box)) out.push(`${called(i)} is only partly in the section ${called(a)}: ${w} × ${h} px of it.`);
    }
    for (const b of sections.slice(n + 1)) if (meets(a.box, b.box, SLACK) && !holds(a.box, b.box) && !holds(b.box, a.box)) out.push(`The sections ${called(a)} and ${called(b)} overlap.`);
  }
  for (const i of all) {
    if (i.el.type !== "arrow" || !i.path) continue;
    const { el, path } = i;
    const free = ([el.from, el.to] as const).map((e, k) => (typeof e === "string" ? null : [k ? "ends" : "starts", e] as const)).filter((x) => x && !boxes.some((b) => meets({ x: x[1][0] - 12, y: x[1][1] - 12, w: 24, h: 24 }, b.box, 0)));
    for (const [what, p] of free as [string, Point][]) out.push(`${called(i)} ${what} at [${p.join(", ")}], where there's nothing. Give it an element's id.`);
    const over = boxes.filter((b) => b.id !== el.from && b.id !== el.to && !path.curve && !ends(i).some((r) => holds(b.box, r) || holds(r, b.box)) && path.points.slice(1).some((p, k) => through(path.points[k], p, b.box)));
    if (over.length) out.push(`${called(i)} goes through ${over.slice(0, 4).map(called).join(", ")}. Leave it a way round, or set fromSide and toSide.`);
    if (!el.label) continue;
    const t = linesOf(el.label, 14);
    const label = { x: path.label[0] - t.w / 2, y: path.label[1] - t.h / 2, w: t.w, h: t.h };
    const on = boxes.filter((b) => meets(label, b.box, SLACK) && !over.includes(b));
    if (on.length) out.push(`${called(i)}: its label is over ${on.slice(0, 3).map(called).join(", ")}. It takes ${round(t.w + 24)} px: leave more room there.`);
  }
}

// How large each picture is of itself, "lost" for one that isn't there, or null until that's known.
const sizes = new Map<string, Size | "lost" | null>();
function sizeOf(src: string): Size | "lost" | null {
  if (!sizes.has(src)) {
    sizes.set(src, null);
    const img = new Image();
    img.onload = () => sizes.set(src, { w: img.naturalWidth || 300, h: img.naturalHeight || 200 });
    img.onerror = () => sizes.set(src, "lost");
    const id = pictureId(src);
    img.src = id ? `_blob/${id}` : src;
  }
  return sizes.get(src)!;
}
// Once every picture asked for is here or lost, or after a while.
export async function picturesIn(ms = 5000): Promise<void> {
  const end = performance.now() + ms;
  while ([...sizes.values()].includes(null) && performance.now() < end) await new Promise((r) => setTimeout(r, 40));
}

export interface Checked {
  lines: string[];
  // Each page: its name, how large what's on it is, and how many elements.
  pages: { id: string; name: string; elements: number; w: number; h: number }[];
}
// `rows`: a whiteboard's, as they are here.
export function checked(rows: ReadonlyMap<string, Row>, size: Sizes = sizeOf): Checked {
  const lines: string[] = [];
  const pages: Checked["pages"] = [];
  const b = boardFrom(rows);
  const all = layout(forEditor(rows));
  for (const [id, d] of b.elements) {
    if (d.type !== "arrow") continue;
    for (const k of ["from", "to"]) if (typeof d[k] === "string" && !b.elements.has(d[k] as string)) lines.push(`${id} goes ${k} ${d[k]}, which isn't on the board: ${id} isn't drawn.`);
  }
  for (const p of all) {
    const boxes = p.elements.map((i) => i.box);
    const [l, r] = [Math.min(...boxes.map((x) => x.x)), Math.max(...boxes.map((x) => x.x + x.w))];
    const [top, bottom] = [Math.min(...boxes.map((x) => x.y)), Math.max(...boxes.map((x) => x.y + x.h))];
    const found: string[] = [];
    onPage(p.elements, size, found);
    lines.push(...found.map((l) => (all.length > 1 ? `${p.name}: ${l}` : l)));
    pages.push({ id: p.id, name: p.name, elements: boxes.length, w: boxes.length && round(r - l), h: boxes.length && round(bottom - top) });
  }
  return { lines: lines.length > MOST ? [...lines.slice(0, MOST), `…and ${lines.length - MOST} more.`] : lines, pages };
}
