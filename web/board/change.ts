// What a hand does to a whiteboard, as edits (plugin/shared/board.ts): no DOM here, so what's made can be looked at alone.

import { COLUMN, FAR, FILLS, GROUPS_MAX, INKS, LARGEST, POINTS_MAX, SMALLEST, nextId, pathOf, strokeBox } from "../../plugin/shared/board.ts";
import type { Board, BoardEdit, Data, Head, TableEl } from "../../plugin/shared/board.ts";
import { GONE } from "../../plugin/shared/app-rows.ts";
import { PAD, TITLE, around, holds } from "./scene.ts";
import type { Item, Scene } from "./scene.ts";
import type { Point, Rect } from "./route.ts";

const whole = (n: number): number => Math.max(-FAR, Math.min(FAR, Math.round(n)));
const joinsTo = (d: Data, ids: Set<string>): boolean => d.type === "arrow" && [d.from, d.to].some((e) => typeof e === "string" && ids.has(e));
const set = (id: string, data: Data): BoardEdit => ({ set: pathOf(id), data });

// Those picked, with all that's in the sections among them: what a drag takes along. Locked ones stay where they are.
export function along(s: Scene, ids: Iterable<string>): Set<string> {
  const all = new Set<string>();
  for (const id of ids) {
    const i = s.by.get(id);
    if (!i || i.el.locked) continue;
    all.add(id);
    if (i.el.type === "container") for (const o of s.items) if (!o.el.locked && o.id !== id && o.el.type !== "arrow" && holds(i.box, o.box)) all.add(o.id);
  }
  // An arrow's own ends go with it, or with the section they're in.
  for (const o of s.items) {
    if (o.el.type !== "arrow" || o.el.locked || all.has(o.id)) continue;
    const ends = [o.el.from, o.el.to];
    if (ends.some((e) => typeof e !== "string") && ends.every((e) => (typeof e === "string" ? all.has(e) : [...all].some((id) => s.by.get(id)?.el.type === "container" && holds(s.by.get(id)!.box, { x: e[0], y: e[1], w: 0, h: 0 }))))) all.add(o.id);
  }
  return all;
}
export function moved(s: Scene, ids: Iterable<string>, dx: number, dy: number): BoardEdit[] {
  if (!Math.round(dx) && !Math.round(dy)) return [];
  const out: BoardEdit[] = [];
  for (const id of ids) {
    const i = s.by.get(id);
    if (!i || i.el.locked) continue;
    if (i.el.type !== "arrow") {
      out.push(set(id, { x: whole((i.data.x as number) + dx), y: whole((i.data.y as number) + dy) }));
      continue;
    }
    const to: Data = {};
    for (const k of ["from", "to"] as const) {
      const e = i.el[k];
      if (typeof e !== "string") to[k] = [whole(e[0] + dx), whole(e[1] + dy)];
    }
    if (Object.keys(to).length) out.push(set(id, to));
  }
  return out;
}

// A box pulled by one of its handles ("n", "se", …). `square`: its shape stays.
export function pulled(b: Rect, by: string, dx: number, dy: number, square = false): Rect {
  let [l, t, r, d] = [b.x, b.y, b.x + b.w, b.y + b.h];
  const fit = (n: number) => Math.max(SMALLEST * 2, Math.min(LARGEST, Math.round(n)));
  if (by.includes("e")) r = l + fit(b.w + dx);
  if (by.includes("w")) l = r - fit(b.w - dx);
  if (by.includes("s")) d = t + fit(b.h + dy);
  if (by.includes("n")) t = d - fit(b.h - dy);
  if (square && by.length === 2) {
    const k = Math.max((r - l) / b.w, (d - t) / b.h);
    const [w, h] = [fit(b.w * k), fit(b.h * k)];
    if (by.includes("w")) l = r - w;
    else r = l + w;
    if (by.includes("n")) t = d - h;
    else d = t + h;
  }
  return { x: whole(l), y: whole(t), w: r - l, h: d - t };
}
export function resized(i: Item, by: string, dx: number, dy: number, square = false): BoardEdit[] {
  const { el, box } = i;
  if (el.locked || el.type === "arrow") return [];
  if (el.type === "table") return [];
  const to = pulled(box, by, dx, dy, square);
  if (el.type === "stroke") return [set(i.id, scaled(el.points, el.width, to))];
  // Words with no box have a width to wrap at, and are as tall as that makes them.
  if (el.type === "text") return [set(i.id, { x: to.x, wrap: Math.max(24, to.w) })];
  return [set(i.id, { ...to })];
}
// A pen line as large as a box, its pen the same.
function scaled(points: readonly Point[], width: number, to: Rect): Data {
  const was = strokeBox(points, width);
  const [kx, ky] = ([["w", was.w], ["h", was.h]] as const).map(([k, w]) => (w - width > 0.5 ? Math.max(0.01, (to[k] - width) / (w - width)) : 1));
  return lineFrom(points.map(([x, y]): Point => [to.x + width / 2 + (x - was.x - width / 2) * kx, to.y + width / 2 + (y - was.y - width / 2) * ky]));
}
// Points on the board as a pen line keeps them: from its first one.
function lineFrom(points: readonly Point[]): { x: number; y: number; points: number[] } {
  const [x, y] = [whole(points[0][0]), whole(points[0][1])];
  return { x, y, points: points.flatMap((p) => [tenth(p[0] - x), tenth(p[1] - y)]) };
}
const tenth = (n: number): number => Math.round(n * 10) / 10;
// One drawn by hand, as it's kept: its points no nearer one another than `near`, and the shake of a hand taken out.
export function drawnLine(points: readonly Point[], near: number): { x: number; y: number; points: number[] } {
  const last = points[points.length - 1];
  let some: Point[] = [];
  for (let by = near; ; by *= 1.5) {
    some = [points[0]];
    for (const p of points) if (Math.hypot(p[0] - some[some.length - 1][0], p[1] - some[some.length - 1][1]) >= by) some.push(p);
    if (some.length < POINTS_MAX) break;
  }
  if (some.length < 2 || some[some.length - 1] !== last) some.push(last);
  return lineFrom(some.map((p, i): Point => (i && i < some.length - 1 ? [(some[i - 1][0] + 2 * p[0] + some[i + 1][0]) / 4, (some[i - 1][1] + 2 * p[1] + some[i + 1][1]) / 4] : p)));
}
export const columnPulled = (i: Item, n: number, dx: number): BoardEdit[] => {
  const c = i.el.type === "table" ? i.el.cols[n] : null;
  return c && !i.el.locked ? [set(i.id, { cols: { [c.id]: { w: Math.max(COLUMN.min, Math.min(COLUMN.max, Math.round(c.w + dx))) } } })] : [];
};

// Taken off, with the arrows that would be left going nowhere. The locked ones stay.
export function without(b: Board, ids: Iterable<string>): BoardEdit[] {
  const gone = new Set([...ids].filter((id) => b.elements.has(id) && b.elements.get(id)!.locked !== true));
  for (const [id, d] of b.elements) if (joinsTo(d, gone)) gone.add(id);
  return [...gone].map((id) => ({ remove: pathOf(id) }));
}

// Another of each, with the arrows between them, and where they go: beside, or on another page. An arrow of which only one
// end comes along stays joined to the other, when that's on the board still.
export function copied(b: Board, ids: Iterable<string>): [id: string, data: Data][] {
  const take = new Set([...ids].filter((id) => b.elements.has(id)));
  for (const [id, d] of b.elements) if (d.type === "arrow" && [d.from, d.to].every((e) => typeof e === "string" && take.has(e))) take.add(id);
  return [...take].map((id) => [id, b.elements.get(id)!]);
}
export function pasted(b: Board, what: [id: string, data: Data][], dx: number, dy: number, page: string): { edits: BoardEdit[]; ids: string[] } {
  const has = new Set(b.elements.keys());
  const now = new Map<string, string>();
  for (const [id] of what) {
    const to = nextId(has, true);
    has.add(to);
    now.set(id, to);
  }
  const groups = new Map<string, string>();
  const end = (e: unknown) => (Array.isArray(e) ? [whole(e[0] + dx), whole(e[1] + dy)] : typeof e === "string" ? (now.get(e) ?? (b.elements.has(e) ? e : null)) : null);
  const edits: BoardEdit[] = [];
  const ids: string[] = [];
  for (const [id, d] of what) {
    const { locked: _, ...data } = d;
    if (typeof d.x === "number") data.x = whole(d.x + dx);
    if (typeof d.y === "number") data.y = whole(d.y + dy);
    if (d.type === "arrow") Object.assign(data, { from: end(d.from), to: end(d.to) });
    if (d.type === "arrow" && (!data.from || !data.to || data.from === data.to)) continue;
    if (page === "p1") delete data.page;
    else data.page = page;
    if (Array.isArray(d.groups)) data.groups = d.groups.map((g) => groups.get(String(g)) || (groups.set(String(g), nextGroup()), groups.get(String(g))!));
    edits.push({ put: pathOf(now.get(id)!), data });
    ids.push(now.get(id)!);
  }
  return { edits, ids };
}
const nextGroup = (): string => `g${Math.random().toString(36).slice(2, 10)}`;

// Grouped: what's picked goes as one from then on. The last group an element names is the one round all the others.
export function grouped(b: Board, ids: Iterable<string>): BoardEdit[] {
  const g = nextGroup();
  return [...ids].flatMap((id) => {
    const had = b.elements.get(id)?.groups;
    const groups = Array.isArray(had) ? had : [];
    return groups.length < GROUPS_MAX ? [set(id, { groups: [...groups, g] })] : [];
  });
}
export const ungrouped = (b: Board, ids: Iterable<string>): BoardEdit[] =>
  [...ids].flatMap((id) => {
    const had = b.elements.get(id)?.groups;
    return Array.isArray(had) && had.length ? [set(id, { groups: had.length > 1 ? had.slice(0, -1) : GONE })] : [];
  });
// The ones that go with those picked, as they're in a group with one of them.
export function together(s: Scene, ids: Iterable<string>): Set<string> {
  const out = new Set<string>();
  const of = new Set<string>();
  for (const id of ids) {
    const g = s.by.get(id)?.el.groups.at(-1);
    if (g) of.add(g);
    else if (s.by.has(id)) out.add(id);
  }
  if (of.size) for (const i of s.items) if (of.has(i.el.groups.at(-1) || "")) out.add(i.id);
  return out;
}

const FILLED = new Set(["shape", "note", "container", "table"]);
const INKED = new Set(["arrow", "text", "stroke"]);
// What colors there are to pick for these: fills when any has one, inks when they're all lines and words.
export const colorsFor = (items: Item[]): { names: readonly string[]; fill: boolean } | null => (items.some((i) => FILLED.has(i.el.type)) ? { names: FILLS, fill: true } : items.some((i) => INKED.has(i.el.type)) ? { names: INKS, fill: false } : null);
export const colored = (items: Item[], color: string): BoardEdit[] => {
  const of = colorsFor(items)?.fill ? FILLED : INKED;
  return items.filter((i) => of.has(i.el.type) && !i.el.locked).map((i) => set(i.id, { color }));
};
export const withField = (items: Item[], types: string[], data: Data): BoardEdit[] => items.filter((i) => types.includes(i.el.type) && !i.el.locked).map((i) => set(i.id, data));
export const headed = (i: Item, heads: [Head, Head]): BoardEdit[] => [set(i.id, i.data.heads ? { heads: GONE, head: headName(heads) } : { head: headName(heads) })];
const headName = ([a, b]: [Head, Head]): string => (a !== "none" && b !== "none" ? "both" : a === "none" && b === "none" ? "none" : "end");

/* ---------- a table ---------- */

const key = (of: object, letter: string): string => {
  let n = 1;
  while (Object.hasOwn(of, `${letter}${n}`)) n++;
  return `${letter}${n}`;
};
// Its columns or rows as they'd be numbered with room for one at `n`.
function between(d: Data, k: "cols" | "rows", ids: string[], n: number): { at: number; others: Data } {
  const of = d[k] as Record<string, Data>;
  const at = ids.map((id) => (typeof of[id].at === "number" ? (of[id].at as number) : NaN));
  const [p, q] = [at[n - 1] ?? (at[0] ?? 1) - 2, at[n] ?? (at.at(-1) ?? 0) + 2];
  if (at.every((x, i) => Number.isFinite(x) && (!i || x > at[i - 1])) && (p + q) / 2 > p && (p + q) / 2 < q) return { at: (p + q) / 2, others: {} };
  return { at: n + 1, others: Object.fromEntries(ids.map((id, i) => [id, { at: i < n ? i + 1 : i + 2 }])) };
}
export function rowAdded(i: Item, t: TableEl, n: number): BoardEdit[] {
  const { at, others } = between(i.data, "rows", t.rows.map((r) => r.id), n);
  return [set(i.id, { rows: { ...others, [key(i.data.rows as object, "r")]: { at } } })];
}
export function columnAdded(i: Item, t: TableEl, n: number): BoardEdit[] {
  const { at, others } = between(i.data, "cols", t.cols.map((c) => c.id), n);
  return [set(i.id, { cols: { ...others, [key(i.data.cols as object, "c")]: { at, w: t.cols[n - 1]?.w || t.cols[0]?.w || COLUMN.new } } })];
}
// The last row or column there is stays.
export const rowRemoved = (i: Item, t: TableEl, id: string): BoardEdit[] => (t.rows.length < 2 ? [] : [set(i.id, { rows: { [id]: GONE }, ...((i.data.fills as Data)?.[id] ? { fills: { [id]: GONE } } : {}) })]);
export const columnRemoved = (i: Item, t: TableEl, id: string): BoardEdit[] =>
  t.cols.length < 2 ? [] : [set(i.id, { cols: { [id]: GONE }, rows: Object.fromEntries(Object.entries(i.data.rows as Record<string, Data>).filter(([, r]) => r && typeof r === "object" && Object.hasOwn(r, id)).map(([r]) => [r, { [id]: GONE }])), ...((i.data.aligns as Data)?.[id] ? { aligns: { [id]: GONE } } : {}) })];
export const blankTable = (cols = 3, rows = 3): Data => ({
  type: "table",
  cols: Object.fromEntries(Array.from({ length: cols }, (_, i) => [`c${i + 1}`, { at: i + 1, w: COLUMN.new }])),
  rows: Object.fromEntries(Array.from({ length: rows }, (_, i) => [`r${i + 1}`, { at: i + 1 }])),
});
export function cellAt(i: Item, [x, y]: Point): { row: number; col: number } | null {
  if (!i.grid) return null;
  const at = (v: number[], p: number) => Math.max(0, Math.min(v.length - 2, v.findLastIndex((n) => n <= p)));
  return { row: at(i.grid.ys, y), col: at(i.grid.xs, x) };
}
export const cellBox = (i: Item, row: number, col: number): Rect => {
  const { xs, ys } = i.grid!;
  return { x: xs[col] + PAD.x, y: ys[row] + PAD.y, w: xs[col + 1] - xs[col] - 2 * PAD.x, h: ys[row + 1] - ys[row] - 2 * PAD.y };
};
// The box a section's title is typed in.
export const titleBox = (b: Rect): Rect => ({ x: b.x + 2, y: b.y - TITLE + 3, w: Math.max(80, b.w - 4), h: 20 });

/* ---------- lining up ---------- */

export interface Guide {
  x?: number;
  y?: number;
  from: number;
  to: number;
}
// How much more a box goes to line up with another's edge or middle, and the lines that shows.
export function lined(b: Rect, others: Rect[], near: number): { dx: number; dy: number; guides: Guide[] } {
  const marks = (p: number, size: number) => [p, p + size / 2, p + size];
  const guides: Guide[] = [];
  const best = (of: (r: Rect) => number[]): number => {
    let d = Infinity;
    for (const o of others) for (const p of of(o)) for (const q of of(b)) if (Math.abs(p - q) < Math.abs(d)) d = p - q;
    return Math.abs(d) <= near ? d : 0;
  };
  const across = (r: Rect) => marks(r.x, r.w);
  const down = (r: Rect) => marks(r.y, r.h);
  const [dx, dy] = [best(across), best(down)];
  const now = { ...b, x: b.x + dx, y: b.y + dy };
  for (const [of, k] of [[across, "x"], [down, "y"]] as const)
    for (const q of of(now)) {
      const on = others.filter((o) => of(o).some((p) => Math.abs(p - q) < 0.6));
      if (!on.length) continue;
      const all = around([now, ...on])!;
      guides.push(k === "x" ? { x: q, from: all.y, to: all.y + all.h } : { y: q, from: all.x, to: all.x + all.w });
    }
  return { dx, dy, guides };
}
