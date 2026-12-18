// What's drawn over a whiteboard on the screen, at the same size however close you are: what's picked, its handles, the
// dots an arrow is pulled out of, and what a drag shows.

import { lineOf, sideOf } from "./route.ts";
import type { Rect } from "./route.ts";
import { cellBox } from "./change.ts";
import type { Guide } from "./change.ts";
import { PAD, around } from "./scene.ts";
import type { Item } from "./scene.ts";
import type { View } from "./view.ts";

export interface Shown {
  picked: Item[];
  edits: boolean; // whoever's looking may change it
  quiet: boolean; // in a drag, or while typing: no handles
  guides: Guide[];
  sweep: Rect | null; // what a drag over nothing goes round
  target: Item | null; // what an arrow would be joined to
  cell: { row: number; col: number } | null;
}
const n = (v: number): string => String(Math.round(v * 10) / 10);
const rect = (r: Rect, cls: string, by = 0): string => `<rect x="${n(r.x - by)}" y="${n(r.y - by)}" width="${n(r.w + 2 * by)}" height="${n(r.h + 2 * by)}" class="${cls}"/>`;
const CURSOR: Record<string, string> = { n: "ns", s: "ns", e: "ew", w: "ew", ne: "nesw", sw: "nesw", nw: "nwse", se: "nwse" };
// A handle: what shows, and a larger place round it to press.
const handle = (x: number, y: number, name: string, cls: string, cursor: string, r = 4.5): string => `<g data-h="${name}" style="cursor:${cursor}"><circle cx="${n(x)}" cy="${n(y)}" r="11" class="reach"/><circle cx="${n(x)}" cy="${n(y)}" r="${r}" class="${cls}"/></g>`;

export function overSvg(s: Shown, view: View): string {
  const out: string[] = [];
  const on = (r: Rect) => view.on(r);
  for (const g of s.guides) {
    const a = on({ x: g.x ?? g.from, y: g.y ?? g.from, w: g.x == null ? g.to - g.from : 0, h: g.y == null ? g.to - g.from : 0 });
    out.push(`<path d="M${n(a.x)} ${n(a.y)}l${n(a.w)} ${n(a.h)}" class="guide"/>`);
  }
  for (const i of s.picked) {
    if (i.el.type === "arrow") out.push(`<path d="${lineOf(i.path!)}" transform="translate(${n(view.x)} ${n(view.y)}) scale(${view.z})" class="line"/>`);
    else out.push(rect(on(i.box), `pick${i.el.locked ? " is-locked" : ""}`, i.el.type === "text" ? 4 : 0));
  }
  if (s.target) out.push(rect(on(s.target.box), "target", 3));
  if (s.sweep) out.push(rect(on(s.sweep), "sweep"));
  const [one] = s.picked;
  if (s.picked.length > 1) out.push(rect(on(around(s.picked.map((i) => i.box))!), "all", 6));
  else if (one && s.edits && !s.quiet && !one.el.locked) {
    const r = on(one.box);
    const at: Record<string, [number, number]> = { nw: [r.x, r.y], n: [r.x + r.w / 2, r.y], ne: [r.x + r.w, r.y], e: [r.x + r.w, r.y + r.h / 2], se: [r.x + r.w, r.y + r.h], s: [r.x + r.w / 2, r.y + r.h], sw: [r.x, r.y + r.h], w: [r.x, r.y + r.h / 2] };
    if (one.el.type === "arrow") {
      const { points } = one.path!;
      for (const [name, p] of [["from", points[0]], ["to", points.at(-1)!]] as const) {
        const q = on({ x: p[0], y: p[1], w: 0, h: 0 });
        out.push(handle(q.x, q.y, name, "end", "move", 5.5));
      }
    } else if (one.el.type === "text") out.push(...["w", "e"].map((k) => handle(at[k][0] + (k === "w" ? -4 : 4), at[k][1], k, "pull", "ew-resize")));
    else if (one.el.type === "table") {
      const { xs } = one.grid!;
      xs.slice(1).forEach((x, i) => {
        const a = on({ x, y: one.box.y, w: 0, h: one.box.h });
        out.push(`<path d="M${n(a.x)} ${n(a.y)}v${n(a.h)}" data-h="col:${i}" class="column"/>`);
      });
      if (s.cell) {
        const c = cellBox(one, s.cell.row, s.cell.col);
        out.push(rect(on({ x: c.x - PAD.x, y: c.y - PAD.y, w: c.w + 2 * PAD.x, h: c.h + 2 * PAD.y }), "cell"));
      }
    } else {
      // Too small for all eight: the corners, then one.
      const names = Math.min(r.w, r.h) < 18 ? ["se"] : Math.min(r.w, r.h) < 56 ? ["nw", "ne", "se", "sw"] : Object.keys(at);
      out.push(...names.map((k) => handle(...at[k], k, "pull", `${CURSOR[k]}-resize`)));
    }
    if (!["arrow", "container", "stroke"].includes(one.el.type))
      for (const side of ["top", "right", "bottom", "left"] as const) {
        const [x, y] = sideOf(r, side);
        const by = one.el.type === "text" ? 22 : 18;
        out.push(handle(x + (side === "left" ? -by : side === "right" ? by : 0), y + (side === "top" ? -by : side === "bottom" ? by : 0), `out:${side}`, "dot", "crosshair", 4));
      }
  }
  return out.join("");
}
