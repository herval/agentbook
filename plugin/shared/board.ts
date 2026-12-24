// Whiteboards (design/whiteboard.md): an app whose rows are a board, in the format claude.ai's whiteboards and Open
// Artifacts' share. What makes an artifact one is its board.json, which says what the row at META does:
//
//   { "v": 1, "title": "Checkout", "order": ["e1", "e2"] }        order: the elements, back to front
//
// What's on the board is rows the app keeps (./app-rows.ts): one element at elements/<id>, and its pages at PAGES, when it
// has more than the first. Any other row (comments/…, board/style, …) is the place's it came from: kept as it is, and
// never drawn.
//
//   elements/e1   { "type": "shape", "kind": "rounded", "x": 0, "y": 0, "w": 220, "h": 120, "color": "blue", "text": "**Cart**" }
//   elements/e2   { "type": "arrow", "from": "e1", "to": "e3", "label": "pays" }
//
// A write that makes one gives its rows as rows.json, { "elements/e1": { … } }, which is taken out of its files. After
// that it changes by edits (below): its page's, and an agent's writes with ab_artifact_data. An edit says only the fields
// that change, so two people on two elements, or on two fields of one, keep what each did.
//
// A picture names its bytes: src "/_blob/<id>", which is the file _blob/<id>.png among the artifact's, or a small one in a
// data: URL.
//
// An element of a type agentbook doesn't draw is kept whole, and shown as a box with a name on it (nameOf).
//
// No Node and no DOM here: agentbook-cli, the server and the page read it alike.

import { isObj } from "./sheet.ts";
import { GONE, merged, pathProblem } from "./app-rows.ts";

export const BOARD_JSON = "board.json";
export const META = "board/meta";
export const PAGES = "board/pages";
export const ELEMENTS = "elements/";

export const ELEMENTS_MAX = 3000;
export const ELEMENT_BYTES = 200 * 1024;
export const BOARD_BYTES = 3.5 * 1024 * 1024;
export const WORDS_MAX = 4000; // characters of one element's text, or of a table's cell
export const LABEL_MAX = 200;
export const FAR = 1e6; // how far from 0,0 an element goes
export const SMALLEST = 8;
export const LARGEST = 8000;
export const BENDS_MAX = 12;
export const GROUPS_MAX = 8;
export const COLUMN = { min: 48, max: 800, new: 160 };
export const POINTS_MAX = 4000; // of one pen line
export const ALT_MAX = 500;

export type Data = Record<string, unknown>;
const ID = /^(?!\.{1,40}$)[A-Za-z0-9_.~:@+-]{1,40}$/;
const PAGE_ID = /^[a-z][a-z0-9]{0,23}$/;
const HEX = /^#[0-9a-f]{6}$/i;

/* ---------- what an element says ---------- */

export const KINDS = ["rect", "rounded", "ellipse", "diamond", "pill", "hexagon", "parallelogram", "database", "queue", "document", "cloud", "person"] as const;
export type Kind = (typeof KINDS)[number];
export const FILLS = ["yellow", "peach", "pink", "green", "blue", "purple", "white"] as const;
export const INKS = ["ink", "terracotta", "blue", "green", "purple"] as const;
// Other names a color goes by: what each is kept as.
const FILL_ALSO: Record<string, string> = { gray: "white", grey: "white", orange: "peach", red: "#f49090", teal: "#77ddc7" };
const INK_ALSO: Record<string, string> = { gray: "#797979", grey: "#797979", red: "#dc3c3d", orange: "#d25f25", yellow: "#f2a600", teal: "#019c7f", pink: "#ce447d" };
export const SIZES = { small: 14, body: 16, large: 28, title: 48, huge: 96 } as const;
export type Side = "top" | "right" | "bottom" | "left";
export const SIDES: readonly Side[] = ["top", "right", "bottom", "left"];
export type Align = "left" | "center" | "right";
export const ALIGNS: readonly Align[] = ["left", "center", "right"];
export type Head = "none" | "arrow" | "circle";
export type End = string | [x: number, y: number]; // an element, or a place
export const LINE = 1.35; // a line's height, by its text's size

interface Any {
  id: string;
  page: string;
  locked: boolean;
  groups: string[]; // innermost first
  turn: number; // degrees, about the middle of its box
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface ShapeEl extends Any, Box {
  type: "shape";
  kind: Kind;
  color: string;
  text: string;
  size: number;
  align: Align;
  ink: string;
  stroke: string;
  hollow: boolean;
}
export interface NoteEl extends Any, Box {
  type: "note";
  color: string;
  text: string;
  size: number;
  align: Align;
  ink: string;
  tilt: number;
  author: string;
}
export interface TextEl extends Any {
  type: "text";
  x: number;
  y: number;
  text: string;
  size: number;
  color: string;
  wrap: number; // 0: each line as long as it is
  align: Align;
  hint: string;
}
// What claude.ai calls a container, and a person a section.
export interface SectionEl extends Any, Box {
  type: "container";
  color: string;
  text: string;
}
export interface ArrowEl extends Any {
  type: "arrow";
  from: End;
  to: End;
  fromSide: Side | "";
  toSide: Side | "";
  heads: [Head, Head];
  dash: boolean;
  color: string;
  label: string;
  bends: ["h" | "v", ...number[]] | null;
  bow: number | null;
  bowAt: number;
  weight: number;
}
export interface TableEl extends Any {
  type: "table";
  x: number;
  y: number;
  cols: { id: string; w: number }[];
  rows: { id: string; cells: Record<string, string> }[];
  head: boolean;
  color: string;
  size: number;
  align: Align;
  aligns: Record<string, Align>;
  fills: Record<string, Record<string, string>>;
}
// It fills its box and is cut where it doesn't fit; `crop` brings it closer, `x` and `y` what of it shows then.
export interface ImageEl extends Any, Box {
  type: "image";
  src: string;
  alt: string;
  href: string;
  crop: Crop | null;
}
export interface Crop {
  zoom: number;
  x: number; // 0 to 1: 0.5 is its middle
  y: number;
}
// A line drawn by hand. Its box goes round all of it, as wide as the pen.
export interface StrokeEl extends Any, Box {
  type: "stroke";
  points: [x: number, y: number][]; // places on the board
  color: string;
  width: number;
  brush: string; // "" for a pen
}
export interface OtherEl extends Any, Box {
  type: "other";
  name: string;
}
export type El = ShapeEl | NoteEl | TextEl | SectionEl | ArrowEl | TableEl | ImageEl | StrokeEl | OtherEl;
const BOXES = ["shape", "note", "container", "image", "stroke", "other"];
export const hasBox = (e: El): e is ShapeEl | NoteEl | SectionEl | ImageEl | StrokeEl | OtherEl => BOXES.includes(e.type);

const num = (v: unknown, or: number, min = -FAR, max = FAR): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or);
const str = (v: unknown, max = WORDS_MAX): string => (typeof v === "string" ? v.slice(0, max) : "");
const one = <T extends string>(v: unknown, of: readonly T[], or: T): T => (of.includes(v as T) ? (v as T) : or);
export const pxOf = (v: unknown, or: number = SIZES.body): number => (typeof v === "string" && Object.hasOwn(SIZES, v) ? SIZES[v as keyof typeof SIZES] : num(v, or, 8, 400));
// A color as it's drawn by name or hex: "" when it's neither.
const colorOf = (v: unknown, names: readonly string[], also: Record<string, string>): string => (typeof v !== "string" ? "" : names.includes(v) ? v : HEX.test(v) ? v.toLowerCase() : Object.hasOwn(also, v) ? also[v] : "");
export const fillOf = (v: unknown): string => colorOf(v, FILLS, FILL_ALSO);
export const inkOf = (v: unknown): string => colorOf(v, INKS, INK_ALSO);
const end = (v: unknown): End | null => (typeof v === "string" && ID.test(v) ? v : Array.isArray(v) && v.length === 2 && v.every((n) => Number.isFinite(n)) ? [num(v[0], 0), num(v[1], 0)] : null);
// A table's columns or rows in order: by their `at`, then by name.
const inOrder = (v: unknown): [string, Data][] =>
  Object.entries(isObj(v) ? v : {})
    .filter((x): x is [string, Data] => isObj(x[1]))
    .sort(([a, x], [b, y]) => num(x.at, Infinity) - num(y.at, Infinity) || byName(a, b));
// e9 before e10.
export function byName(a: string, b: string): number {
  const [x, y] = [a.match(/\d+|\D+/g) || [], b.match(/\d+|\D+/g) || []];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const both = /^\d/.test(x[i]) && /^\d/.test(y[i]);
    const d = both ? Number(x[i]) - Number(y[i]) : x[i] < y[i] ? -1 : x[i] > y[i] ? 1 : 0;
    if (d) return d;
  }
  return x.length - y.length;
}

// An element as it's drawn: what it lacks filled in, what's out of bounds brought in. Null: nothing to draw (no place, or an
// arrow with no ends).
export function elementFrom(id: string, d: unknown): El | null {
  if (!isObj(d) || typeof d.type !== "string") return null;
  const any: Any = { id, page: typeof d.page === "string" && PAGE_ID.test(d.page) ? d.page : FIRST, locked: d.locked === true, groups: Array.isArray(d.groups) ? d.groups.filter((g): g is string => typeof g === "string").slice(0, GROUPS_MAX) : [], turn: TURNS.includes(d.type) ? num(d.turn, 0, -180, 180) : 0 };
  if (d.type === "arrow") {
    const [from, to] = [end(d.from), end(d.to)];
    if (!from || !to) return null;
    const heads = Array.isArray(d.heads) && d.heads.length === 2 ? (d.heads.map((h) => one<Head>(h, ["none", "arrow", "circle"], "none")) as [Head, Head]) : d.head === "both" ? (["arrow", "arrow"] as [Head, Head]) : d.head === "none" ? (["none", "none"] as [Head, Head]) : (["none", "arrow"] as [Head, Head]);
    const bends = Array.isArray(d.bends) && (d.bends[0] === "h" || d.bends[0] === "v") && d.bends.length <= BENDS_MAX + 1 && d.bends.slice(1).every((n) => Number.isFinite(n)) ? (d.bends as ["h" | "v", ...number[]]) : null;
    return { ...any, type: "arrow", from, to, fromSide: one<Side | "">(d.fromSide, SIDES, ""), toSide: one<Side | "">(d.toSide, SIDES, ""), heads, dash: d.dash === true, color: inkOf(d.color) || "ink", label: str(d.label, LABEL_MAX).replace(/\s*\n\s*/g, " "), bends, bow: typeof d.bow === "number" ? num(d.bow, 0, -4, 4) : null, bowAt: num(d.bowAt, 0.5, -0.25, 1.25), weight: num(d.weight, 2, 1, 6) };
  }
  if (!Number.isFinite(d.x) || !Number.isFinite(d.y)) return null;
  const at = { x: num(d.x, 0), y: num(d.y, 0) };
  const box = (w: number, h: number): Box => ({ ...at, w: num(d.w, w, SMALLEST, LARGEST), h: num(d.h, h, SMALLEST, LARGEST) });
  if (d.type === "shape") return { ...any, type: "shape", ...box(180, 120), kind: one(d.kind, KINDS, "rounded"), color: fillOf(d.color) || "green", text: str(d.text), size: pxOf(d.size, 15), align: one(d.textAlign, ALIGNS, "center"), ink: inkOf(d.ink), stroke: inkOf(d.stroke), hollow: d.hollow === true };
  if (d.type === "note") return { ...any, type: "note", ...box(180, 180), color: fillOf(d.color) || "yellow", text: str(d.text), size: pxOf(d.size), align: one(d.textAlign, ALIGNS, "left"), ink: inkOf(d.ink), tilt: num(d.tilt, 0, -2, 2), author: str(d.author, 80) };
  if (d.type === "container") return { ...any, type: "container", ...box(400, 300), color: fillOf(d.color) || "white", text: str(d.text).replace(/\s*\n\s*/g, " ") };
  if (d.type === "text") return { ...any, type: "text", ...at, text: str(d.text), size: pxOf(d.size), color: inkOf(d.color) || "ink", wrap: typeof d.wrap === "number" ? num(d.wrap, 0, 16, LARGEST) : 0, align: one(d.textAlign, ALIGNS, "left"), hint: str(d.placeholder, 200) };
  if (d.type === "table") {
    const cols = inOrder(d.cols).map(([k, c]) => ({ id: k, w: num(c.w, COLUMN.new, COLUMN.min, COLUMN.max) }));
    const rows = inOrder(d.rows).map(([k, r]) => ({ id: k, cells: Object.fromEntries(cols.map((c) => [c.id, typeof r[c.id] === "number" ? String(r[c.id]) : str(r[c.id])])) }));
    if (!cols.length || !rows.length) return null;
    const aligns = Object.fromEntries(Object.entries(isObj(d.aligns) ? d.aligns : {}).filter((x): x is [string, Align] => ALIGNS.includes(x[1] as Align)));
    const fills = Object.fromEntries(Object.entries(isObj(d.fills) ? d.fills : {}).filter((x): x is [string, Data] => isObj(x[1])).map(([r, of]) => [r, Object.fromEntries(Object.entries(of).flatMap(([c, v]) => (fillOf(v) ? [[c, fillOf(v)]] : [])))]));
    return { ...any, type: "table", ...at, cols, rows, head: d.head !== false, color: fillOf(d.color) || "white", size: pxOf(d.size), align: one(d.textAlign, ALIGNS, "left"), aligns, fills };
  }
  const [w, h] = OTHER_SIZE[d.type] || [200, 120];
  if (d.type === "image" && isPicture(d.src)) return { ...any, type: "image", ...box(w, h), src: d.src as string, alt: altOf(d.alt), href: LINK.test(str(d.href)) ? str(d.href) : "", crop: cropOf(d.crop) };
  const line = d.type === "stroke" ? pointsOf(d.points) : null;
  if (line) {
    const brush = one(d.brush, BRUSHES, "");
    const width = num(d.width, 4, 1, brush === "highlighter" ? 400 : 40);
    return { ...any, type: "stroke", ...strokeBox(line, width, at), points: line.map(([x, y]) => [at.x + x, at.y + y]), color: inkOf(d.color) || "ink", width, brush };
  }
  return { ...any, type: "other", name: nameOf(d), ...box(w, h) };
}
const TURNS = ["shape", "note", "text", "image", "stroke"];
export const BRUSHES = ["", "pencil", "marker", "watercolor", "highlighter"] as const;
const LINK = /^(https?:\/\/|#)\S{1,1990}$/;
const altOf = (v: unknown): string => str(v, ALT_MAX).replace(/\s+/g, " ").trim();
const cropOf = (v: unknown): Crop | null => (isObj(v) ? ((c) => (c.zoom === 1 && c.x === 0.5 && c.y === 0.5 ? null : c))({ zoom: num(v.zoom, 1, 1, 50), x: num(v.x, 0.5, 0, 1), y: num(v.y, 0.5, 0, 1) }) : null);
// A pen line's points two by two, from its own corner; null when they aren't all numbers.
export function pointsOf(v: unknown): [number, number][] | null {
  if (!Array.isArray(v) || v.length < 2 || !v.every((n) => Number.isFinite(n))) return null;
  return Array.from({ length: Math.min(POINTS_MAX, v.length >> 1) }, (_, i) => [num(v[2 * i], 0), num(v[2 * i + 1], 0)]);
}
export function strokeBox(points: readonly (readonly [number, number])[], width: number, at = { x: 0, y: 0 }): Box {
  let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points) [l, t, r, b] = [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)];
  return { x: at.x + l - width / 2, y: at.y + t - width / 2, w: r - l + width, h: b - t + width };
}
const OTHER: Record<string, string> = { image: "Picture", stroke: "Pen line", sticker: "Sticker", html: "Embed", timer: "Timer", link: "Link" };
const OTHER_SIZE: Record<string, [number, number]> = { image: [320, 200], sticker: [56, 56], html: [400, 300], timer: [200, 80], link: [320, 56] };
// What one that isn't drawn is called on its box: "Picture: the new logo".
export function nameOf(d: Data): string {
  const what = OTHER[String(d.type)] || `${String(d.type)[0]?.toUpperCase() || "?"}${String(d.type).slice(1, 40)}`;
  const said = [d.alt, d.title, d.label, d.url, d.href].find((v) => typeof v === "string" && v.trim()) as string | undefined;
  return said ? `${what}: ${said.trim().replace(/\s+/g, " ").slice(0, 120)}` : what;
}

/* ---------- its pictures ---------- */

// Where a picture's bytes are: a file of the artifact's, named by an id, as claude.ai and Open Artifacts name an upload...
export const PICTURES = "_blob/";
const UPLOAD = /^\/?_blob\/([\w-]{1,64})(?:\.[a-z0-9]{2,5})?$/i;
export const pictureId = (src: unknown): string | null => (typeof src === "string" ? UPLOAD.exec(src)?.[1] || null : null);
// ...or the row itself, for a small one.
export const isPicture = (src: unknown): boolean => !!pictureId(src) || (typeof src === "string" && /^data:image\/(png|jpeg|webp|gif|svg\+xml)[;,]/i.test(src));
export const PICTURE_TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml" };
export const PICTURE_BYTES = 10 * 1024 * 1024;
export const PICTURES_MAX = 400;
export const pictureFile = (path: string): string | null => /^_blob\/([\w-]{1,64})\.(?:png|jpe?g|gif|webp|svg)$/.exec(path)?.[1] || null;
export const isPictureFile = (path: string): boolean => /\.(png|jpe?g|gif|webp|svg)$/i.test(path);
// The ids of the ones its elements name.
export function picturesOn(elements: Iterable<unknown>): Set<string> {
  const out = new Set<string>();
  for (const d of elements) {
    if (!isObj(d)) continue;
    const id = d.type === "image" && pictureId(d.src);
    if (id) out.add(id);
    // One of a type that isn't drawn here names its own wherever it does.
    else if (!DRAWN.includes(String(d.type))) for (const m of JSON.stringify(d).matchAll(/"\/?_blob\/([\w-]{1,64})(?:\.[a-z0-9]{2,5})?"/gi)) out.add(m[1]);
  }
  return out;
}

/* ---------- a board ---------- */

export const FIRST = "p1";
export interface BoardPage {
  id: string;
  name: string;
  under: string; // the page it's a page of
}
// Its rows as they are: an element that didn't change is the same object still.
export interface Board {
  meta: Data;
  pages: Data;
  elements: ReadonlyMap<string, Data>;
}
export const blankBoard = (title = ""): Board => ({ meta: { v: 1, title, order: [] }, pages: {}, elements: new Map() });
export const isElement = (path: string): boolean => path.startsWith(ELEMENTS) && !path.slice(ELEMENTS.length).includes("/");
export const pathOf = (id: string): string => ELEMENTS + id;
export function boardFrom(rows: Iterable<readonly [path: string, data: unknown]>): Board {
  const b = blankBoard();
  const elements = new Map<string, Data>();
  for (const [path, data] of rows) {
    if (!isObj(data)) continue;
    if (path === META) b.meta = data;
    else if (path === PAGES) b.pages = data;
    else if (isElement(path)) elements.set(path.slice(ELEMENTS.length), data);
  }
  return { ...b, elements };
}
export const orderOf = (b: Board): string[] => (Array.isArray(b.meta.order) ? b.meta.order.filter((x): x is string => typeof x === "string") : []);

// Its elements back to front: as its order has them, then those it doesn't name: a new section behind all but other
// sections, and the rest on top, by their names.
export function stacked(b: Board): string[] {
  const listed = [...new Set(orderOf(b))].filter((id) => b.elements.has(id));
  const has = new Set(listed);
  const more = [...b.elements.keys()].filter((id) => !has.has(id)).sort(byName);
  const section = (id: string) => b.elements.get(id)?.type === "container";
  let under = 0;
  while (under < listed.length && section(listed[under])) under++;
  return [...listed.slice(0, under), ...more.filter(section), ...listed.slice(under), ...more.filter((id) => !section(id))];
}
// Its pages in order, each with those under it after it. The first is always there.
export function pagesOf(b: Board): BoardPage[] {
  const said = Object.entries(isObj(b.pages.pages) ? b.pages.pages : {}).filter((x): x is [string, Data] => PAGE_ID.test(x[0]) && isObj(x[1]));
  const here = said.filter(([, p]) => p.gone !== true);
  if (!said.some(([id]) => id === FIRST)) here.unshift([FIRST, { at: -Infinity }]);
  const ids = new Set(here.map(([id]) => id));
  const at = (p: Data) => (typeof p.at === "number" ? p.at : Infinity);
  here.sort(([a, x], [b, y]) => (at(x) === at(y) ? byName(a, b) : at(x) - at(y)));
  const out: BoardPage[] = [];
  const add = (under: string, deep: number) => {
    for (const [id, p] of here) {
      const parent = typeof p.parent === "string" && ids.has(p.parent) && p.parent !== id ? p.parent : "";
      if (parent !== under || deep > 8 || out.some((x) => x.id === id)) continue;
      out.push({ id, name: str(p.name, 120).replace(/\s+/g, " ").trim() || `Page ${id === FIRST ? 1 : id.replace(/^\D+/, "") || id}`, under });
      add(id, deep + 1);
    }
  };
  add("", 0);
  return out.length ? out : [{ id: FIRST, name: "Page 1", under: "" }];
}
// The page an element is on: an arrow's is the one of what it joins. Null: on a page that was deleted.
export function pageOf(b: Board, id: string, d: Data = b.elements.get(id) || {}): string | null {
  const joins = d.type === "arrow" ? [d.from, d.to].find((e) => typeof e === "string" && e !== id && b.elements.has(e)) : undefined;
  const on = joins ? b.elements.get(joins as string)! : d;
  const page = typeof on.page === "string" && PAGE_ID.test(on.page) ? on.page : FIRST;
  const said = isObj(b.pages.pages) ? b.pages.pages[page] : undefined;
  if (isObj(said)) return said.gone === true ? null : page;
  return FIRST;
}
// The id a new element gets: above every other's number. Two people may each make one at once, so one made by hand ends in
// letters of its own (e12.k3f), and no two are the same.
export function nextId(ids: Iterable<string>, own = false): string {
  let top = 0;
  for (const id of ids) top = Math.max(top, Number(/^e(\d{1,9})(?:\.|$)/.exec(id)?.[1] || 0));
  return `e${top + 1}${own ? `.${Array.from({ length: 4 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("")}` : ""}`;
}

/* ---------- edits ---------- */

export type BoardEdit =
  // An element or its pages, whole: a new one, or one that was taken off.
  | { put: string; data: Data }
  // Some of its fields: objects go into objects, GONE takes a field out, and the rest stay.
  | { set: string; data: Data }
  | { remove: string }
  // Elements brought over everything, or sent behind.
  | { stack: "front" | "back"; ids: string[] }
  // The order as it was: what it named, and what it didn't (`more`), which goes where stacked puts it again.
  | { order: string[]; more?: string[] };
export class BoardError extends Error {}
export interface BoardDone {
  board: Board;
  paths: string[];
  back: BoardEdit[];
}
const refuse = (why: string): never => {
  throw new BoardError(why);
};
const mayChange = (path: unknown): path is string => typeof path === "string" && (path === PAGES || (isElement(path) && ID.test(path.slice(ELEMENTS.length))));
// The elements a change of the order names. One that's on the board counts whatever its id is: it came from elsewhere.
const idsIn = (given: unknown, elements: ReadonlyMap<string, Data>): Set<string> => new Set((Array.isArray(given) ? given : []).filter((x): x is string => typeof x === "string" && (ID.test(x) || elements.has(x))).slice(0, ELEMENTS_MAX * 2));
const same = (a: unknown, b: unknown): boolean => a === b || (!!a && !!b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b) && Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => Object.hasOwn(b, k) && same(v, (b as Data)[k])));
// What makes `now` of `was` again: only the fields that differ.
export function difference(was: Data, now: Data): Data {
  const out: Data = {};
  for (const k of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (!Object.hasOwn(now, k)) out[k] = GONE;
    else if (!same(was[k], now[k])) out[k] = isObj(was[k]) && isObj(now[k]) ? difference(was[k], now[k]) : now[k];
  }
  return out;
}

// An element that came from elsewhere may be wrong (problemWith), and is kept as it came. An undo puts it back and a copy of
// it is pasted, where a new one is refused: so whoever has a board keeps the wrong ones it has had beside it, each by all
// it says but its place. A Set does.
export interface Known {
  has(like: string): boolean;
  add(like: string): unknown;
}
export function remember(known: Known, id: string, d: Data): void {
  if (problemWith(id, d)) known.add(likeness(d));
}
// What a copy gets of its own (web/board/change.ts, pasted), and what's right there: anything else counts as what it says.
const isAt = (v: unknown): boolean => typeof v === "number" && Math.abs(v) <= FAR;
const joins = (v: unknown, d: Data): boolean => d.type === "arrow" && !!end(v);
const PLACE: Record<string, (v: unknown, d: Data) => boolean> = {
  x: isAt,
  y: isAt,
  from: joins,
  to: joins,
  page: (v) => typeof v === "string" && PAGE_ID.test(v),
  groups: (v) => Array.isArray(v) && v.length <= GROUPS_MAX && v.every((g) => typeof g === "string" && g.length <= 40),
  locked: (v) => typeof v === "boolean",
};
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const likeness = (d: Data): string => JSON.stringify(sorted(Object.fromEntries(Object.entries(d).filter(([k, v]) => !(Object.hasOwn(PLACE, k) && PLACE[k](v, d))))));

// A board with edits made in it, all of them or a BoardError that says why none. An element is checked as it's put or changed
// (problemWith). What was wrong with it before is no reason to refuse a change, and with `known`, one that's wrong may be put
// where there is one like it, or was: `known` gets those that these edits take off or change.
export function applyBoard(was: Board, edits: unknown, known?: Known): BoardDone {
  if (!Array.isArray(edits) || !edits.length) refuse("there's nothing to change.");
  if ((edits as unknown[]).length > 10_000) refuse("that's over 10,000 changes at once.");
  let meta = was.meta;
  let pages = was.pages;
  const elements = new Map(was.elements);
  const paths = new Set<string>();
  const back: BoardEdit[] = [];
  const get = (path: string): Data | undefined => (path === PAGES ? (Object.keys(pages).length ? pages : undefined) : elements.get(path.slice(ELEMENTS.length)));
  const put = (path: string, data: Data | null) => {
    paths.add(path);
    if (path === PAGES) return void (pages = data || {});
    const id = path.slice(ELEMENTS.length);
    const had = elements.get(id);
    if (known && had) remember(known, id, had);
    if (data) elements.set(id, data);
    else elements.delete(id);
  };
  let looked = false;
  const isKnown = (data: Data): boolean => {
    if (!known) return false;
    if (!looked) for (const [id, d] of was.elements) remember(known, id, d);
    looked = true;
    return known.has(likeness(data));
  };
  const check = (path: string, data: Data, had?: Data) => {
    if (path === PAGES) return;
    const id = path.slice(ELEMENTS.length);
    const wrong = problemWith(id, data);
    if (wrong && !(had && problemWith(id, had)) && !isKnown(data)) refuse(wrong);
  };
  for (const e of edits as Partial<Record<"put" | "set" | "remove" | "data" | "stack" | "ids" | "order" | "more", unknown>>[]) {
    if (!isObj(e)) refuse("a change isn't one.");
    if (e.order || e.stack) {
      const order = orderOf({ meta, pages, elements });
      const whole = stacked({ meta, pages, elements });
      const ids = idsIn(e.order || e.ids, elements);
      const more = idsIn(e.more, elements);
      const now = e.order ? [...ids, ...order.filter((x) => !ids.has(x) && !more.has(x) && elements.has(x))] : e.stack === "back" ? [...whole.filter((x) => ids.has(x)), ...whole.filter((x) => !ids.has(x))] : [...whole.filter((x) => !ids.has(x)), ...whole.filter((x) => ids.has(x))];
      if (same(now, e.order ? order : whole)) continue;
      meta = { ...meta, order: now };
      paths.add(META);
      // The order names them all from now on, so an undo is told which it didn't.
      const named = new Set(order);
      back.unshift({ order, more: whole.filter((x) => !named.has(x)) });
      continue;
    }
    const path = e.put ?? e.set ?? e.remove;
    if (!mayChange(path)) return refuse(`"${String(path)}" isn't on the board.`);
    const had = get(path);
    if (e.remove != null) {
      if (!had) continue;
      put(path, null);
      back.unshift({ put: path, data: had });
      continue;
    }
    if (!isObj(e.data)) return refuse("a change has no fields.");
    // Someone took it off while you changed it: it stays off.
    if (e.set != null && !had) continue;
    const now = e.set != null ? merged(had!, e.data) : e.data;
    if (had && same(had, now)) continue;
    check(path, now, had);
    put(path, now);
    back.unshift(had ? { set: path, data: difference(now, had) } : { remove: path });
  }
  if (elements.size > ELEMENTS_MAX && elements.size > was.elements.size) refuse(`a whiteboard holds up to ${ELEMENTS_MAX.toLocaleString("en-US")} elements.`);
  return { board: { meta, pages, elements }, paths: [...paths], back };
}

/* ---------- what's wrong with one ---------- */

const ANY = ["type", "page", "locked", "groups", "by", "turn", "words"];
const STYLE = ["size", "ink", "textAlign"];
const FIELDS: Record<string, string[]> = {
  shape: ["kind", "x", "y", "w", "h", "color", "text", "stroke", "hollow", "solid", "look", ...STYLE],
  note: ["x", "y", "w", "h", "color", "text", "tilt", "author", "authorId", ...STYLE],
  text: ["x", "y", "text", "size", "color", "wrap", "textAlign", "placeholder"],
  container: ["x", "y", "w", "h", "text", "color", "lay"],
  arrow: ["from", "to", "fromSide", "toSide", "head", "heads", "dash", "flow", "color", "label", "bends", "jog", "bow", "bowAt", "weight"],
  table: ["x", "y", "cols", "rows", "head", "color", "fills", "heat", "aligns", ...STYLE],
  image: ["x", "y", "w", "h", "src", "alt", "href", "crop", "style", "video", "recolored", "brushed", "brushedOff"],
  stroke: ["x", "y", "points", "color", "width", "widths", "brush", "on", "wet"],
};
export const DRAWN = Object.keys(FIELDS);
// Why an element can't be on a board as it is, or null: what a write of one is refused with. One that came from elsewhere
// is taken as it is (elementFrom draws what it can of it).
export function problemWith(id: string, d: unknown): string | null {
  if (!ID.test(id)) return `"${id.slice(0, 60)}" can't be an element's id: use e1, e2, …`;
  const no = (why: string) => `${id}: ${why}`;
  if (!isObj(d)) return no("an element is a JSON object.");
  const type = String(d.type ?? "");
  if (JSON.stringify(d).length > ELEMENT_BYTES) return no(`an element holds up to ${ELEMENT_BYTES / 1024} KB.`);
  if (Object.hasOwn(OTHER, type) && !Object.hasOwn(FIELDS, type)) return null;
  const fields = FIELDS[type];
  if (!fields) return no(`type is one of ${DRAWN.join(", ")}${type ? `, not "${type.slice(0, 40)}"` : ""}.`);
  const odd = Object.keys(d).find((k) => !fields.includes(k) && !ANY.includes(k));
  if (odd) return no(`"${odd}" isn't a field of ${type === "arrow" || type === "image" ? "an" : "a"} ${type} (${fields.join(", ")}).`);
  const number = (k: string, min: number, max: number, must = false): string | null => (d[k] === undefined && !must ? null : typeof d[k] !== "number" || !Number.isFinite(d[k]) ? no(`${k} is a number.`) : d[k] < min || d[k] > max ? no(`${k} is ${min} to ${max}; that's ${d[k]}.`) : null);
  const among = (k: string, of: readonly string[]): string | null => (d[k] === undefined || of.includes(d[k] as string) ? null : no(`${k} is ${of.join(", ")}; that's ${JSON.stringify(d[k]).slice(0, 60)}.`));
  const color = (k: string, fill: boolean): string | null => (d[k] === undefined || (fill ? fillOf : inkOf)(d[k]) ? null : no(`${k} is ${(fill ? ["yellow", "orange", "pink", "green", "blue", "purple", "gray"] : INKS).join(", ")} or #rrggbb; that's ${JSON.stringify(d[k]).slice(0, 60)}.`));
  const words = (k: string, max = WORDS_MAX): string | null => (d[k] === undefined || typeof d[k] === "string" ? (String(d[k] ?? "").length > max ? no(`${k} holds up to ${max} characters; that's ${String(d[k]).length}.`) : null) : no(`${k} is text.`));
  const size = (): string | null => (d.size === undefined || (typeof d.size === "string" && Object.hasOwn(SIZES, d.size)) || (typeof d.size === "number" && d.size >= 8 && d.size <= 400) ? null : no(`size is ${Object.keys(SIZES).join(", ")}, or 8 to 400.`));
  if (type === "arrow") {
    for (const k of ["from", "to"]) if (!end(d[k])) return no(`${k} is an element's id, or a place: [x, y].`);
    if (typeof d.from === "string" && d.from === d.to) return no("an arrow goes from one element to another.");
    if (d.bends !== undefined && !(Array.isArray(d.bends) && (d.bends[0] === "h" || d.bends[0] === "v") && d.bends.length <= BENDS_MAX + 1 && d.bends.slice(1).every((n) => Number.isFinite(n)))) return no(`bends is ["h" or "v", …up to ${BENDS_MAX} numbers].`);
    return among("fromSide", SIDES) || among("toSide", SIDES) || among("head", ["end", "both", "none"]) || color("color", false) || words("label", LABEL_MAX) || number("weight", 1, 6);
  }
  const at = number("x", -FAR, FAR, true) || number("y", -FAR, FAR, true);
  if (at) return at;
  if (type === "text") return words("text") || size() || color("color", false) || among("textAlign", ALIGNS) || number("wrap", 16, LARGEST) || words("placeholder", 200);
  if (type === "table") {
    for (const k of ["cols", "rows"]) if (!isObj(d[k]) || !Object.values(d[k]).some(isObj)) return no(`${k} is { "${k === "cols" ? 'c1": { "at": 1, "w": 160 }' : 'r1": { "at": 1, "c1": "…" }'} }.`);
    for (const [k, c] of Object.entries(d.cols as Data)) if (isObj(c) && c.w !== undefined && !(typeof c.w === "number" && c.w >= COLUMN.min && c.w <= COLUMN.max)) return no(`column ${k}: w is ${COLUMN.min} to ${COLUMN.max}.`);
    for (const [k, r] of Object.entries(d.rows as Data)) if (isObj(r)) for (const [c, v] of Object.entries(r)) if (c !== "at" && (!Object.hasOwn(d.cols as Data, c) || (typeof v !== "string" && typeof v !== "number"))) return no(Object.hasOwn(d.cols as Data, c) ? `row ${k}, ${c}: a cell is text.` : `row ${k} has a cell in "${c}", which isn't one of its columns.`);
    return size() || color("color", true) || among("textAlign", ALIGNS);
  }
  if (type === "stroke") {
    if (!pointsOf(d.points) || (d.points as number[]).length % 2) return no("points is [x0, y0, x1, y1, …], each from the line's own x and y.");
    if ((d.points as number[]).length > 2 * POINTS_MAX) return no(`a pen line has up to ${POINTS_MAX.toLocaleString("en-US")} points.`);
    return number("width", 1, d.brush === "highlighter" ? 400 : 40) || color("color", false) || among("brush", BRUSHES.slice(1));
  }
  const sized = number("w", SMALLEST, LARGEST, true) || number("h", SMALLEST, LARGEST, true);
  if (type === "image") {
    const crop = isObj(d.crop) ? d.crop : {};
    const within = (k: string, min: number, max: number) => crop[k] === undefined || (typeof crop[k] === "number" && crop[k] >= min && crop[k] <= max);
    return sized || (isPicture(d.src) ? null : no('src is the path of a picture\'s file where you work, or the "/_blob/<id>" of one this whiteboard has.')) || words("alt", ALT_MAX) || (d.href === undefined || LINK.test(String(d.href)) ? null : no("href is a web page's address, or #element=<an element's id>.")) || ((d.crop === undefined || isObj(d.crop)) && within("zoom", 1, 50) && within("x", 0, 1) && within("y", 0, 1) ? null : no("crop is { zoom: 1 to 50, x: 0 to 1, y: 0 to 1 }."));
  }
  return sized || color("color", true) || words("text") || (type === "container" ? null : size() || color("ink", false) || among("textAlign", ALIGNS) || (type === "shape" ? among("kind", KINDS) || color("stroke", false) : null));
}

/* ---------- its files ---------- */

// What board.json says, or what's wrong with it. `asIs`: its rows came from another place, and are kept as they came.
export function boardSays(text: string): { meta: Data; asIs: boolean } | { error: string } {
  let v: unknown;
  try {
    v = JSON.parse(text || "");
  } catch (e) {
    return { error: `${BOARD_JSON} isn't JSON (${(e as Error).message}).` };
  }
  if (!isObj(v)) return { error: `${BOARD_JSON} says { "title": "…" }.` };
  if (v.order !== undefined && !(Array.isArray(v.order) && v.order.every((x) => typeof x === "string"))) return { error: `${BOARD_JSON}: order is a list of elements' ids, back to front.` };
  const { asIs, ...said } = v;
  return { meta: { v: 1, title: "", ...said, order: said.order || [] }, asIs: asIs === true };
}
export const boardText = (meta: Data): string => `${JSON.stringify(meta, null, 1)}\n`;
// The rows a write's rows.json gives, or what's wrong with them.
export function boardRows(text: string, asIs: boolean): { rows: [string, Data][] } | { error: string } {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch (e) {
    return { error: `rows.json isn't JSON (${(e as Error).message}).` };
  }
  if (!isObj(v)) return { error: 'rows.json says { "elements/e1": { … } }.' };
  const rows: [string, Data][] = [];
  const wrong: string[] = [];
  for (const [path, data] of Object.entries(v)) {
    const p = pathProblem(path, true) || (isObj(data) ? null : `${path}: a row is a JSON object.`) || (!asIs && isElement(path) ? problemWith(path.slice(ELEMENTS.length), data) : null) || (!asIs && path !== PAGES && path !== META && !isElement(path) ? `"${path}" isn't on a board: an element is elements/<id>, its pages ${PAGES}.` : null);
    if (p) wrong.push(p);
    else if (path !== META) rows.push([path, data as Data]);
  }
  if (wrong.length) return { error: `${wrong.slice(0, 12).join("\n")}${wrong.length > 12 ? `\nand ${wrong.length - 12} more.` : ""}` };
  return { rows };
}
export function boardTooMuch(rows: readonly (readonly [string, string])[]): string | null {
  const n = rows.filter(([p]) => isElement(p)).length;
  if (n > ELEMENTS_MAX) return `A whiteboard holds up to ${ELEMENTS_MAX.toLocaleString("en-US")} elements; that's ${n.toLocaleString("en-US")}.`;
  const bytes = rows.reduce((sum, [, body]) => sum + body.length, 0);
  return bytes > BOARD_BYTES ? `A whiteboard holds up to 3.5 MB; that's ${(bytes / 1024 / 1024).toFixed(1)} MB.` : null;
}

// What's wrong with a whiteboard's board.json, or null: a write is refused with it. What else is among its files is kept
// as it is.
export function boardProblem(text: string): string | null {
  const s = boardSays(text);
  return "error" in s ? s.error : null;
}
export const BOARD_MARK = "<!-- agentbook's whiteboard -->";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
// The page kept as its index.html, which the board and its rows are put in as it's served (server/board-frame.ts).
export const boardShell = (title = "Whiteboard"): string => `${BOARD_MARK}
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
</head><body><p id="board-old">Update agentbook to open this whiteboard.</p></body></html>
`;

/* ---------- its words ---------- */

// Marks in an element's text: **bold**, *italic*, ***both***, `code` and [label](link), never one in another. A line that
// starts "- " or "1. " is an item.
export interface Run {
  text: string;
  bold?: true;
  italic?: true;
  code?: true;
  link?: string;
}
export interface Line {
  item: string; // "•" or "1."; "" for any other line
  runs: Run[];
}
const MARKS = /\*\*\*([^*\n]+)\*\*\*|\*\*([^*\n]+)\*\*|\*([^*\s][^*\n]*?)\*|`([^`\n]+)`|\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:|#)[^\s)]+)\)/g;
export function runsIn(text: string): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const m of text.matchAll(MARKS)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    at = m.index + m[0].length;
    if (m[1]) out.push({ text: m[1], bold: true, italic: true });
    else if (m[2]) out.push({ text: m[2], bold: true });
    else if (m[3]) out.push({ text: m[3], italic: true });
    else if (m[4]) out.push({ text: m[4], code: true });
    else out.push({ text: m[5], link: m[6] });
  }
  if (at < text.length || !out.length) out.push({ text: text.slice(at) });
  return out;
}
export const linesIn = (text: string): Line[] =>
  text.split("\n").map((l) => {
    const m = /^\s*(?:([-*•])|(\d{1,3})[.)])\s+(.*)$/.exec(l);
    return m ? { item: m[1] ? "•" : `${m[2]}.`, runs: runsIn(m[3]) } : { item: "", runs: runsIn(l) };
  });
export const plain = (text: string): string => linesIn(text).map((l) => (l.item ? `${l.item} ` : "") + l.runs.map((r) => r.text).join("")).join("\n");

// All it says, page by page, from the top down: what search reads.
export function boardWords(b: Board, max = 200_000): string {
  const out: string[] = [];
  let n = 0;
  const all = [...b.elements].map(([id, d]) => [elementFrom(id, d), pageOf(b, id, d)] as const);
  for (const p of pagesOf(b)) {
    const here = all.filter(([e, page]) => e && page === p.id).map(([e]) => e!);
    const at = (e: El) => ("y" in e ? Math.round(e.y / 40) * 1e7 + e.x : Infinity);
    for (const e of here.sort((x, y) => at(x) - at(y))) {
      const said = e.type === "arrow" ? e.label : e.type === "table" ? e.rows.map((r) => Object.values(r.cells).map(plain).join(" ")).join("\n") : e.type === "other" ? e.name : e.type === "image" ? e.alt : e.type === "stroke" ? "" : plain(e.text);
      if (!said.trim()) continue;
      out.push(said.trim());
      if ((n += said.length) > max) return out.join("\n").slice(0, max);
    }
  }
  return out.join("\n");
}
