// A Sheet's workbook in memory (plugin/shared/sheet.ts has the format): its shape, and each tab's rows in order, made
// from the rows the app keeps. The server reads and changes it (server/api/sheets.ts). What an agent reads of it is in the
// shapes of Claude's Sheets: `readSheets` and `readCells`.

import { SHAPE, address, areaOf, columnAt, inOrder, isFormula, isSpill, letters, rangeOf, rowFrom, shapeFrom } from "./sheet.ts";
import type { Area, Cell, Column, Shape, SheetRow, Tab } from "./sheet.ts";
import { shownIn } from "./sheet-values.ts";
import { addressed } from "./sheet-refs.ts";
import { chartsIn, mergedIn } from "./sheet-looks.ts";

export interface Book {
  shape: Shape;
  rows: Map<string, SheetRow[]>;
}
export type Rows = Iterable<readonly [path: string, data: unknown]>;

const BLANK: Shape = { locale: "en-US", tabs: [{ id: "t1", name: "Sheet1", columns: [{ id: "a" }] }] };
// From its rows, each a path and what's there. A row of no tab it has isn't shown.
export function bookFrom(rows: Rows): Book {
  let shape = BLANK;
  const by = new Map<string, SheetRow[]>();
  for (const [path, data] of rows) {
    if (path === SHAPE) {
      const s = shapeFrom(data);
      if (!("error" in s)) shape = s;
      continue;
    }
    const cut = path.indexOf("/");
    const tab = path.slice(0, cut);
    const list = by.get(tab) || by.set(tab, []).get(tab)!;
    list.push(rowFrom(path.slice(cut + 1), data));
  }
  const book: Book = { shape, rows: new Map() };
  for (const t of shape.tabs) book.rows.set(t.id, (by.get(t.id) || []).sort(inOrder));
  return book;
}
export const rowsIn = (book: Book, tab: string): SheetRow[] => book.rows.get(tab) || [];
// A tab by its name, capitals aside, or its id.
export const tabNamed = (book: Book, name: unknown): Tab | null => {
  const n = String(name ?? "").trim().toLowerCase();
  return book.shape.tabs.find((t) => t.name.toLowerCase() === n) || book.shape.tabs.find((t) => t.id === String(name ?? "")) || null;
};

/* ---------- what an agent reads ---------- */

export const READ_CELLS = 10_000;
export const READ_CHARS = 60_000;
const READ_MERGED = 100;

// The part of a tab that holds anything, or null when nothing does.
export function filledOf(book: Book, tab: Tab): Area | null {
  const at = new Map(tab.columns.map((c, i) => [c.id, i]));
  let a: Area | null = null;
  rowsIn(book, tab.id).forEach((r, y) => {
    for (const c of Object.keys(r.cells)) {
      const x = at.get(c);
      if (x == null) continue;
      if (!a) a = { top: y, bottom: y, left: x, right: x };
      else a = { top: a.top, bottom: y, left: Math.min(a.left, x), right: Math.max(a.right, x) };
    }
  });
  return a;
}
// Rows next to each other, as "2:4".
function runs(rows: number[]): string[] {
  const out: [number, number][] = [];
  for (const y of rows) {
    const last = out.at(-1);
    if (last && last[1] === y - 1) last[1] = y;
    else out.push([y, y]);
  }
  return out.map(([a, b]) => (a === b ? String(a + 1) : `${a + 1}:${b + 1}`));
}
export function readSheets(book: Book): { sheets: object[]; locale: string; timeZone?: string } {
  const { shape } = book;
  return {
    sheets: shape.tabs.map((t) => {
      const filled = filledOf(book, t);
      const heads = rowsIn(book, t.id).flatMap((r, y) => (r.head ? [y] : []));
      const merged = mergedIn(book, t.id).map((m) => rangeOf(m.area));
      const charts = chartsIn(t);
      return {
        name: t.name,
        rowCount: rowsIn(book, t.id).length,
        columnCount: t.columns.length,
        ...(filled ? { filledRange: rangeOf(filled) } : {}),
        ...(t.frozen?.rows ? { lastFrozenRow: t.frozen.rows } : {}),
        ...(t.frozen?.columns ? { lastFrozenColumn: letters(t.frozen.columns - 1) } : {}),
        ...(heads.length ? { headerRows: runs(heads) } : {}),
        ...(merged.length ? { mergedCells: merged.slice(0, READ_MERGED), ...(merged.length > READ_MERGED ? { mergedCellsInAll: merged.length } : {}) } : {}),
        ...(charts.length ? { charts } : {}),
      };
    }),
    locale: shape.locale,
    ...(shape.timeZone ? { timeZone: shape.timeZone } : {}),
  };
}
// A cell as it's read: a number in a format comes with how it's shown. `say`: a formula, or a cell's id, by addresses.
export function cellRead(c: Cell | undefined, col: Column, locale: string, say: (kept: string) => string): unknown {
  if (c == null) return null;
  const format = (isFormula(c) && c.format) || col.format;
  const value = (v: unknown) => (typeof v === "number" && format ? { number: v, shown: shownIn(v, { format }, locale) } : typeof v === "string" && /^['=]/.test(v) ? `'${v}` : (v ?? null));
  if (isFormula(c)) return { formula: say(c.formula), value: value(c.value), ...(c.kept ? { kept: true } : {}) };
  if (isSpill(c)) return { spilledFrom: say(c.spill), value: value(c.value) };
  return value(c);
}
// A range as rows and columns of a tab: "B2:D9", "B:D", "2:9", "B2:D", or all of it for none. Null when it isn't one.
export function areaIn(book: Book, tab: Tab, range: unknown): Area | null {
  const s = String(range ?? "").trim().replace(/\$/g, "");
  const bottom = Math.max(0, rowsIn(book, tab.id).length - 1);
  const right = tab.columns.length - 1;
  if (!s) return { top: 0, left: 0, bottom, right };
  const cols = /^([A-Za-z]{1,3}):([A-Za-z]{1,3})$/.exec(s);
  if (cols) return { top: 0, bottom, left: Math.min(columnAt(cols[1]), columnAt(cols[2])), right: Math.max(columnAt(cols[1]), columnAt(cols[2])) };
  const rows = /^([1-9]\d{0,6}):([1-9]\d{0,6})$/.exec(s);
  if (rows) return { top: Math.min(+rows[1], +rows[2]) - 1, bottom: Math.max(+rows[1], +rows[2]) - 1, left: 0, right };
  const open = /^([A-Za-z]{1,3})([1-9]\d{0,6}):([A-Za-z]{1,3})$/.exec(s);
  if (open) return { top: +open[2] - 1, bottom: Math.max(+open[2] - 1, bottom), left: Math.min(columnAt(open[1]), columnAt(open[3])), right: Math.max(columnAt(open[1]), columnAt(open[3])) };
  return areaOf(s);
}
// A range's cells: each row by its number, its trailing blanks cut, and no row that's blank. As many rows as fit in one
// answer: `range` says what they cover, and `next` what's left.
export function readCells(book: Book, tab: Tab, range: unknown): { error: string } | Record<string, unknown> {
  const a = areaIn(book, tab, range);
  if (!a) return { error: `"${String(range)}" isn't a range: B2:D9, B:D, 2:9 or B2.` };
  if (a.left >= tab.columns.length) return { error: `"${tab.name}" has ${tab.columns.length} columns, to ${letters(tab.columns.length - 1)}.` };
  a.right = Math.min(a.right, tab.columns.length - 1);
  const rows = rowsIn(book, tab.id);
  const last = Math.min(a.bottom, rows.length - 1);
  const wide = a.right - a.left + 1;
  const { locale } = book.shape;
  const out: Record<string, unknown[]> = {};
  let cells = 0;
  let chars = 0;
  let y = a.top;
  for (; y <= last; y++) {
    const line = tab.columns.slice(a.left, a.right + 1).map((c) => cellRead(rows[y].cells[c.id], c, locale, (f) => addressed(f, tab.id, book)));
    while (line.length && line.at(-1) == null) line.pop();
    const size = line.length ? JSON.stringify(line).length : 0;
    if (y > a.top && (cells + wide > READ_CELLS || chars + size > READ_CHARS)) break;
    cells += wide;
    chars += size;
    if (line.length) out[String(y + 1)] = line;
  }
  const done = y > last;
  const said = (top: number, bottom: number) => rangeOf({ ...a, top, bottom });
  const offered = tab.columns.slice(a.left, a.right + 1).map((c, i) => ({ c, at: letters(a.left + i) }));
  const dropdowns = offered.filter((x) => x.c.type === "dropdown").map(({ c, at }) => ({ column: at, options: c.options || [], ...(c.several ? { several: true } : {}) }));
  const checkboxes = offered.filter((x) => x.c.type === "checkbox").map((x) => x.at);
  return { sheet: tab.name, range: said(a.top, done ? Math.max(a.top, a.bottom) : y - 1), rows: out, ...(done ? {} : { next: said(y, a.bottom) }), ...(dropdowns.length ? { dropdowns } : {}), ...(checkboxes.length ? { checkboxes } : {}) };
}

// The formulas that come to an error, by their addresses: all of them, or those that didn't in `was`.
export function errorsIn(book: Book, was?: Book): { sheet: string; cell: string; formula: string; error: string }[] {
  const out: ReturnType<typeof errorsIn> = [];
  for (const t of book.shape.tabs) {
    const before = was && was.rows.get(t.id);
    const had = before && new Map(before.map((r) => [r.id, r]));
    rowsIn(book, t.id).forEach((r, y) =>
      t.columns.forEach((c, x) => {
        const v = r.cells[c.id];
        if (!isFormula(v) || !v.value || typeof v.value !== "object" || !("error" in v.value)) return;
        const then = had?.get(r.id)?.cells[c.id];
        if (isFormula(then) && then.formula === v.formula && then.value && typeof then.value === "object" && "error" in then.value) return;
        out.push({ sheet: t.name, cell: address(y, x), formula: addressed(v.formula, t.id, book), error: v.value.error });
      }),
    );
  }
  return out;
}

// The words of a Sheet, for search: each tab's name, then its cells as they're shown, `max` characters at most.
export function wordsOf(book: Book, max: number): string {
  const out: string[] = [];
  let n = 0;
  for (const t of book.shape.tabs) {
    out.push(t.name);
    for (const r of rowsIn(book, t.id)) {
      const line = t.columns.map((c) => (typeof r.cells[c.id] === "boolean" ? "" : shownIn(r.cells[c.id], c, book.shape.locale))).filter(Boolean).join(" ");
      if (!line) continue;
      out.push(line);
      n += line.length;
      if (n > max) return out.join("\n").slice(0, max);
    }
  }
  return out.join("\n");
}
