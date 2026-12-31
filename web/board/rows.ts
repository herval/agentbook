// A whiteboard's rows as the format has them (@open-relics/react's editor), and what's changed in them as the server takes
// it. A few things are said in another way there than here (plugin/shared/board.ts):
//
// - Elements the order doesn't name are behind all the others there, and in front of them here: it names them all there.
// - A shape and a picture that don't say how large they are, or their words, have other sizes there: each says here's to
//   the editor, and there's when it's new.
// - An arrow's own turns are places on the board there. Here each is from the middle of what it's nearer to, as claude.ai's
//   boards have them.
// - A highlighter's line goes along with what it was drawn on here, which only claude.ai's boards say.

import { layout, mergeRow } from "@open-relics/react/editor/standalone/whiteboard";
import type { Point, RowChanges } from "@open-relics/react/editor/standalone/whiteboard";
import { GONE } from "../../plugin/shared/app-rows.ts";
import { ELEMENTS, META, PAGES, boardFrom, isElement, pathOf, problemWith, stacked } from "../../plugin/shared/board.ts";
import type { BoardEdit } from "../../plugin/shared/board.ts";
import type { Row } from "../frame/rows.ts";

type All = ReadonlyMap<string, Row>;
const HERE: Record<string, Row> = { shape: { size: 15 }, image: { w: 320, h: 200 } };
const THERE: Record<string, Row> = { shape: { size: 16 }, image: { w: 200, h: 140 } };
const sized = new WeakMap<Row, Row>(); // each once, as the editor takes the same again for one that didn't change
function withSizes(d: Row): Row {
  const says = HERE[String(d.type)];
  if (!says || Object.keys(says).every((k) => Object.hasOwn(d, k))) return d;
  if (!sized.has(d)) sized.set(d, { ...says, ...d });
  return sized.get(d)!;
}
// One that's wrong here came from elsewhere, and is let back only as it was: without the size it was given above.
function whole(id: string, d: Row): Row {
  const now = { ...THERE[String(d.type)], ...d };
  return problemWith(id, now) ? Object.fromEntries(Object.entries(now).filter(([k, v]) => HERE[String(d.type)]?.[k] !== v)) : now;
}

// Its `on`: what it was drawn on, where that was then, and where the line was. One that was moved itself since stays there.
function alongWith(d: Row, rows: All): Row {
  if (d.type !== "stroke" || !Array.isArray(d.on)) return d;
  const [id, x, y, sx, sy] = d.on as [unknown, number, number, number, number];
  const host = rows.get(pathOf(String(id))) as { x: number; y: number } | undefined;
  if (!host || d.x !== sx || d.y !== sy || ![x, y, sx, sy, host.x, host.y].every(Number.isFinite) || (host.x === x && host.y === y)) return d;
  return { ...d, x: sx + host.x - x, y: sy + host.y - y };
}

type Bends = ["h" | "v", ...number[]];
const bendsOf = (d: Row | undefined): Bends | null => (d?.type === "arrow" && Array.isArray(d.bends) && (d.bends[0] === "h" || d.bends[0] === "v") && d.bends.slice(1).every((n) => Number.isFinite(n)) ? (d.bends as Bends) : null);
// Each arrow of `rows` with turns of its own, and those turned into the other way: `by` 1 for places on the board, and -1 for
// here's. `rows` are the format's but for that.
function* turned(rows: All, by: 1 | -1): Iterable<[path: string, bends: Bends]> {
  const all = [...rows].flatMap(([path, d]) => ((bends) => (bends ? [{ path, bends, ends: [d.from, d.to] }] : []))(bendsOf(d)));
  if (!all.length) return;
  const joined = new Set(all.flatMap(({ ends }) => ends.filter((e): e is string => typeof e === "string").map(pathOf)));
  const boxes = new Map(layout(Object.fromEntries([...rows].filter(([path]) => path === PAGES || joined.has(path)))).flatMap((p) => p.elements.map((x) => [x.id, x.box] as const)));
  const middle = (e: unknown): Point | null => (Array.isArray(e) ? (e as Point) : ((b) => (b ? [b.x + b.w / 2, b.y + b.h / 2] : null))(boxes.get(String(e))));
  for (const { path, bends: [first, ...at], ends } of all) {
    const [a, b] = ends.map(middle);
    if (a && b) yield [path, [first, ...at.map((n, i) => n + by * (i < Math.ceil(at.length / 2) ? a : b)[(first === "v" ? 1 : 0) ^ (i & 1)])]];
  }
}

export function forEditor(rows: All): Record<string, Row> {
  const b = boardFrom(rows);
  const out = new Map([...rows].map(([path, d]) => [path, isElement(path) ? alongWith(withSizes(d), rows) : d]));
  out.set(META, { ...b.meta, order: stacked(b) });
  for (const [path, bends] of turned(out, 1)) out.set(path, { ...out.get(path), bends });
  return Object.fromEntries(out);
}
// `rows`: as they are here. `was`: as the editor had them.
export function editsFrom(change: RowChanges, rows: All, was: Record<string, Row>): BoardEdit[] {
  const edits = new Map<string, BoardEdit>();
  const now = new Map(Object.entries(was));
  for (const [path, c] of Object.entries(change)) {
    const d = mergeRow(now.get(path), c) as Row | undefined;
    if (d) now.set(path, d);
    else now.delete(path);
    if (path === META) continue;
    if (!c) edits.set(path, { remove: path });
    else if ("put" in c) edits.set(path, { put: path, data: whole(path.slice(ELEMENTS.length), c.put as Row) });
    else {
      const { bends, ...set } = c.set;
      // Where claude.ai put a leg of an arrow that went another way.
      const jog = ("from" in set || "to" in set) && rows.get(path)?.jog !== undefined ? { jog: GONE } : {};
      const data = { ...set, ...jog, ...(bends === undefined || Array.isArray(bends) ? {} : { bends }) };
      if (Object.keys(data).length) edits.set(path, { set: path, data });
    }
  }
  // The turns of an arrow stay where they are, whatever they're from the middle of.
  for (const [path, bends] of turned(now, -1)) {
    const had = bendsOf(rows.get(path));
    const e = edits.get(path);
    if (e && "put" in e) e.data = { ...e.data, bends };
    else if (!had || had[0] !== bends[0] || had.length !== bends.length || had.some((n, i) => i && Math.abs((n as number) - (bends[i] as number)) > 0.01)) edits.set(path, { set: path, data: { ...(e && "set" in e ? e.data : {}), bends } });
  }
  const order = change[META] && now.get(META)?.order;
  return [...edits.values(), ...(Array.isArray(order) ? [{ order }] : [])];
}
