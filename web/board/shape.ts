// A shape's outline by its kind (plugin/shared/board.ts, KINDS), and the room in it for words.

import type { Kind } from "../../plugin/shared/board.ts";

const n = (v: number): string => String(Math.round(v * 100) / 100);
const poly = (p: [number, number][]): string => `M${p.map(([x, y]) => `${n(x)} ${n(y)}`).join("L")}Z`;
export function roundRect(w: number, h: number, r: number): string {
  const c = Math.min(r, w / 2, h / 2);
  return `M${n(c)} 0H${n(w - c)}A${n(c)} ${n(c)} 0 0 1 ${n(w)} ${n(c)}V${n(h - c)}A${n(c)} ${n(c)} 0 0 1 ${n(w - c)} ${n(h)}H${n(c)}A${n(c)} ${n(c)} 0 0 1 0 ${n(h - c)}V${n(c)}A${n(c)} ${n(c)} 0 0 1 ${n(c)} 0Z`;
}
// How deep a cylinder's end is.
const cap = (across: number, along: number): number => Math.min(across * 0.16, along * 0.22, 22);
const slant = (w: number, h: number): number => Math.min(w * 0.18, h * 0.5);
const head = (w: number, h: number): number => Math.min(w * 0.5, h * 0.42); // a person's, across

// Its outline from 0,0, and a line drawn over it, for those that have one.
export function outline(kind: Kind, w: number, h: number): { path: string; over?: string } {
  if (kind === "rect") return { path: roundRect(w, h, 3) };
  if (kind === "rounded") return { path: roundRect(w, h, 12) };
  if (kind === "pill") return { path: roundRect(w, h, h / 2) };
  if (kind === "ellipse") return { path: `M0 ${n(h / 2)}A${n(w / 2)} ${n(h / 2)} 0 0 1 ${n(w)} ${n(h / 2)}A${n(w / 2)} ${n(h / 2)} 0 0 1 0 ${n(h / 2)}Z` };
  if (kind === "diamond") return { path: poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]) };
  const s = slant(w, h);
  if (kind === "hexagon") return { path: poly([[s, 0], [w - s, 0], [w, h / 2], [w - s, h], [s, h], [0, h / 2]]) };
  if (kind === "parallelogram") return { path: poly([[s, 0], [w, 0], [w - s, h], [0, h]]) };
  if (kind === "database") {
    const d = cap(w, h);
    const arc = (sweep: number, x: number) => `A${n(w / 2)} ${n(d)} 0 0 ${sweep} ${n(x)} `;
    return { path: `M0 ${n(d)}${arc(1, w)}${n(d)}V${n(h - d)}${arc(1, 0)}${n(h - d)}Z`, over: `M0 ${n(d)}${arc(0, w)}${n(d)}` };
  }
  if (kind === "queue") {
    const d = cap(h, w);
    const arc = (sweep: number, x: number, y: number) => `A${n(d)} ${n(h / 2)} 0 0 ${sweep} ${n(x)} ${n(y)}`;
    return { path: `M${n(d)} 0H${n(w - d)}${arc(1, w - d, h)}H${n(d)}${arc(1, d, 0)}Z`, over: `M${n(w - d)} 0${arc(0, w - d, h)}` };
  }
  if (kind === "document") {
    const d = Math.min(h * 0.14, 20);
    return { path: `M0 0H${n(w)}V${n(h - d)}C${n(w * 0.75)} ${n(h - 3 * d)} ${n(w * 0.7)} ${n(h - d)} ${n(w / 2)} ${n(h - d)}S${n(w * 0.2)} ${n(h + d)} 0 ${n(h - d / 2)}Z` };
  }
  if (kind === "cloud") {
    const p = (x: number, y: number) => `${n(x * w)} ${n(y * h)}`;
    return { path: `M${p(0.22, 0.94)}C${p(0.02, 0.94)} ${p(-0.06, 0.56)} ${p(0.14, 0.48)}C${p(0.1, 0.22)} ${p(0.32, 0.1)} ${p(0.42, 0.24)}C${p(0.5, -0.08)} ${p(0.8, -0.02)} ${p(0.8, 0.34)}C${p(1.02, 0.34)} ${p(1.08, 0.94)} ${p(0.82, 0.94)}Z` };
  }
  // A person: a round head on shoulders.
  const d = head(w, h);
  const top = d * 0.86;
  const r = Math.min((h - top) * 0.6, w / 2);
  return { path: `M${n(w / 2 - d / 2)} ${n(d / 2)}a${n(d / 2)} ${n(d / 2)} 0 1 1 ${n(d)} 0a${n(d / 2)} ${n(d / 2)} 0 1 1 ${n(-d)} 0ZM0 ${n(h)}V${n(top + r)}A${n(r)} ${n(r)} 0 0 1 ${n(r)} ${n(top)}H${n(w - r)}A${n(r)} ${n(r)} 0 0 1 ${n(w)} ${n(top + r)}V${n(h)}Z` };
}
// The room for its words, from its edges.
export interface Room {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
export function room(kind: Kind, w: number, h: number): Room {
  const all = (x: number, y = x): Room => ({ left: x, right: x, top: y, bottom: y });
  // As far from the edge as claude.ai's, but never more than a card's margin.
  const edge = all(Math.min(16, w * 0.06 + 2), Math.min(14, h * 0.06 + 1));
  if (kind === "diamond") return all(w * 0.22, h * 0.22);
  if (kind === "ellipse") return all(w * 0.14, h * 0.14);
  if (kind === "pill") return { ...edge, left: Math.max(edge.left, h * 0.25), right: Math.max(edge.right, h * 0.25) };
  if (kind === "hexagon" || kind === "parallelogram") return { ...edge, left: slant(w, h) * 0.9 + 4, right: slant(w, h) * 0.9 + 4 };
  if (kind === "database") return { ...edge, top: cap(w, h) * 2 + 4, bottom: cap(w, h) * 0.6 };
  if (kind === "queue") return { ...edge, right: cap(h, w) * 2 + 4, left: cap(h, w) * 0.6 + 4 };
  if (kind === "document") return { ...edge, bottom: Math.min(h * 0.18, 26) };
  if (kind === "cloud") return { left: w * 0.16, right: w * 0.13, top: h * 0.3, bottom: h * 0.08 };
  if (kind === "person") return { left: w * 0.1, right: w * 0.1, top: head(w, h) * 0.86 + 8, bottom: 6 };
  return edge;
}
