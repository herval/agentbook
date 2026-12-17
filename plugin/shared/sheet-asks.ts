// What an agent asks to change in a Sheet (ab_sheet), in the shapes of Claude's applyEdits: cells, rows and columns by
// their addresses, tabs by their names. Each is made into the edits agentbook makes (./sheet-edits.ts), which go by ids,
// in the workbook as the ones before left it. So a later one can name a tab an earlier one added.

import { COLUMNS_MAX, HUES, blankTab, columnAt, inPlaceOf, isFormula, isObj, isSpill, letters, newId, optionsFrom } from "./sheet.ts";
import type { Area, Cell, Column, Tab } from "./sheet.ts";
import { ROWS_MAX } from "./app-rows.ts";
import { areaIn, rowsIn, tabNamed } from "./sheet-book.ts";
import type { Book } from "./sheet-book.ts";
import { EditError, applyEdits, sortedBy } from "./sheet-edits.ts";
import type { CellAt, Edit } from "./sheet-edits.ts";
import { addressed, kept, shifted } from "./sheet-refs.ts";
import { Typed } from "./sheet-typed.ts";

type Asked = Record<string, unknown>;
export const ASKS_MAX = 100;
const no = (message: string): never => {
  throw new EditError(message);
};
const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;

// All of them, in order: the workbook they leave, and the edits that make it. Throws an EditError whose `at` is the one
// that can't be made.
export function asked(book: Book, asks: unknown): { book: Book; edits: Edit[] } {
  if (!Array.isArray(asks) || !asks.length) return no('edits is a list: [{ "kind": "writeCells", "sheet": "Sheet1", "topLeft": "A1", "rows": [["Item", "Cost"]] }].');
  if (asks.length > ASKS_MAX) return no(`Up to ${ASKS_MAX} edits go at once; that's ${asks.length}.`);
  const edits: Edit[] = [];
  let now = book;
  asks.forEach((a, i) => {
    try {
      const kind = isObj(a) ? String(a.kind) : "";
      const make = Object.hasOwn(KINDS, kind) ? KINDS[kind] : no(`There's no edit "${kind}": ${Object.keys(KINDS).join(", ")}.`);
      const made = make(now, a as Asked);
      if (!made.length) return;
      now = applyEdits(now, made).book;
      edits.push(...made);
    } catch (e) {
      if (e instanceof EditError) e.at = i;
      throw e;
    }
  });
  return { book: now, edits };
}

/* ---------- what they name ---------- */

const tabOf = (book: Book, name: unknown): Tab => tabNamed(book, name) || no(`There's no sheet "${String(name ?? "")}": ${book.shape.tabs.map((t) => `"${t.name}"`).join(", ")}.`);
// "3:4", "3" or 3, as rows from 0; those that are there.
function rowsOf(book: Book, t: Tab, said: unknown): { from: number; to: number; ids: string[] } {
  const m = /^\s*([1-9]\d{0,6})(?:\s*:\s*([1-9]\d{0,6}))?\s*$/.exec(String(said ?? "")) || no(`rows is "3:4" or "3", not ${JSON.stringify(said)}.`);
  const [from, to] = [Math.min(+m[1], +(m[2] || m[1])) - 1, Math.max(+m[1], +(m[2] || m[1])) - 1];
  const rows = rowsIn(book, t.id);
  if (from >= rows.length) no(`"${t.name}" has ${many(rows.length, "row")}.`);
  return { from, to, ids: rows.slice(from, to + 1).map((r) => r.id) };
}
function columnsOf(t: Tab, said: unknown): { from: number; to: number; list: Column[] } {
  const m = /^\s*([A-Za-z]{1,3})(?:\s*:\s*([A-Za-z]{1,3}))?\s*$/.exec(String(said ?? "")) || no(`columns is "B:C" or "B", not ${JSON.stringify(said)}.`);
  const [a, b] = [columnAt(m[1]), columnAt(m[2] || m[1])];
  const [from, to] = [Math.min(a, b), Math.max(a, b)];
  if (to >= t.columns.length) no(`"${t.name}" has ${many(t.columns.length, "column")}, to ${letters(t.columns.length - 1)}.`);
  return { from, to, list: t.columns.slice(from, to + 1) };
}
const areaOf = (book: Book, t: Tab, range: unknown): Area => areaIn(book, t, range) || no(`"${String(range)}" isn't a range: B2:D9, B:D or B2.`);
const cornerOf = (said: unknown): { y: number; x: number } => {
  const m = /^\s*([A-Za-z]{1,3})([1-9]\d{0,6})\s*$/.exec(String(said ?? "")) || no(`"${String(said ?? "")}" isn't a cell: B2.`);
  return { y: +m[2] - 1, x: columnAt(m[1]) };
};
const count = (v: unknown): number => {
  const n = v == null ? 1 : Number(v);
  return Number.isInteger(n) && n > 0 && n <= ROWS_MAX ? n : no("count is how many, from 1.");
};
// The rows and columns a block needs that aren't there yet.
function room(book: Book, t: Tab, bottom: number, right: number): { edits: Edit[]; rows: string[]; columns: Column[] } {
  if (right >= COLUMNS_MAX) no(`A sheet has ${COLUMNS_MAX} columns at most, to ${letters(COLUMNS_MAX - 1)}.`);
  if (bottom >= ROWS_MAX) no(`A Sheet holds up to ${ROWS_MAX.toLocaleString("en-US")} rows over its tabs.`);
  const had = rowsIn(book, t.id);
  const rows = Array.from({ length: Math.max(0, bottom + 1 - had.length) }, () => newId("r"));
  const columns: Column[] = Array.from({ length: Math.max(0, right + 1 - t.columns.length) }, () => ({ id: newId("c") }));
  const edits: Edit[] = [];
  if (rows.length) edits.push({ kind: "insertRows", tab: t.id, after: had.at(-1)?.id ?? null, rows: rows.map((id) => ({ id })) });
  if (columns.length) edits.push({ kind: "insertColumns", tab: t.id, after: t.columns.at(-1)!.id, columns });
  return { edits, rows: [...had.map((r) => r.id), ...rows], columns: [...t.columns, ...columns] };
}
// An option's colour by its name, or as Claude says one: { "kind": "standard", "hue": "green" }, { "kind": "rgb", "hex" }.
const colour = (c: unknown): unknown => ((hue) => (hue === "magenta" ? "pink" : hue))(!isObj(c) ? c : c.kind === "rgb" ? c.hex : c.hue);
const options = (v: unknown) => {
  const o = optionsFrom(Array.isArray(v) ? v.map((x, i) => (isObj(x) ? { label: x.label, color: colour(x.color) ?? HUES[i % HUES.length] } : { label: x, color: HUES[i % HUES.length] })) : v, "options");
  return "error" in o ? no(o.error) : o;
};

/* ---------- the edits ---------- */

const KINDS: Record<string, (book: Book, a: Asked) => Edit[]> = {
  writeCells(book, a) {
    const t = tabOf(book, a.sheet);
    const { y, x } = cornerOf(a.topLeft ?? "A1");
    const block = Array.isArray(a.rows) && a.rows.length && a.rows.every(Array.isArray) ? (a.rows as unknown[][]) : no("rows is a list of rows, each a list of cells: [[1, 2], [3, 4]].");
    const wide = Math.max(...block.map((r) => r.length));
    if (!wide) no("rows has no cells.");
    const r = room(book, t, y + block.length - 1, x + wide - 1);
    const had = rowsIn(book, t.id);
    const words = new Typed(book, t.id, "en-US", r.rows.slice(y, y + block.length));
    const cells: CellAt[] = [];
    block.forEach((line, i) =>
      line.forEach((v, j) => {
        const col = r.columns[x + j];
        const c = words.value(v, col, !!had[y + i]?.head);
        if ("error" in c) return no(`${letters(x + j)}${y + i + 1}: ${c.error}.`);
        if (c.cell != null || had[y + i]?.cells[col.id] != null) cells.push([r.rows[y + i], col.id, inPlaceOf(c.cell, had[y + i]?.cells[col.id])]);
      }),
    );
    return [...r.edits, ...words.formats(), ...(cells.length ? [{ kind: "writeCells" as const, tab: t.id, cells }] : [])];
  },
  copyCells(book, a) {
    const from = tabOf(book, a.sheet);
    const to = a.toSheet == null ? from : tabOf(book, a.toSheet);
    const area = areaOf(book, from, a.range);
    const { y, x } = cornerOf(a.toTopLeft);
    const [down, right] = [y - area.top, x - area.left];
    const rows = rowsIn(book, from.id);
    const bottom = Math.min(area.bottom, rows.length - 1);
    if (bottom < area.top) no(`"${from.name}" has nothing in ${String(a.range)}.`);
    const r = room(book, to, bottom + down, Math.min(area.right, from.columns.length - 1) + right);
    const cells: CellAt[] = [];
    for (let i = area.top; i <= bottom; i++)
      for (let j = area.left; j <= Math.min(area.right, from.columns.length - 1); j++) {
        const v = rows[i].cells[from.columns[j].id];
        const cell: Cell | null = v == null ? null : isSpill(v) ? v.value : isFormula(v) ? { formula: kept(shifted(addressed(v.formula, from.id, book), down, right), to.id, book), value: null, ...(v.format ? { format: v.format } : {}) } : v;
        cells.push([r.rows[i + down], r.columns[j + right].id, cell]);
      }
    return [...r.edits, { kind: "writeCells", tab: to.id, cells }];
  },
  insertRows(book, a) {
    const t = tabOf(book, a.sheet);
    const rows = rowsIn(book, t.id);
    const beside = Number(a.besideRow);
    if (!Number.isInteger(beside) || beside < 1) no("besideRow is a row's number.");
    const i = beside - 1 + (a.side === "below" ? 1 : a.side === "above" ? 0 : no('side is "above" or "below".'));
    if (i > rows.length) no(`"${t.name}" has ${many(rows.length, "row")}: writeCells makes more under them.`);
    const n = count(a.count);
    return [{ kind: "insertRows", tab: t.id, after: rows[i - 1]?.id ?? null, rows: Array.from({ length: n }, () => ({ id: newId("r") })) }, ...(t.frozen?.rows && i < t.frozen.rows ? [{ kind: "setFrozen" as const, tab: t.id, rows: t.frozen.rows + n }] : [])];
  },
  insertColumns(book, a) {
    const t = tabOf(book, a.sheet);
    const { from } = columnsOf(t, a.besideColumn);
    const i = from + (a.side === "right" ? 1 : a.side === "left" ? 0 : no('side is "left" or "right".'));
    const n = count(a.count);
    if (t.columns.length + n > COLUMNS_MAX) no(`A sheet has ${COLUMNS_MAX} columns at most.`);
    return [{ kind: "insertColumns", tab: t.id, after: t.columns[i - 1]?.id ?? null, columns: Array.from({ length: n }, () => ({ id: newId("c") })) }];
  },
  moveRows(book, a) {
    const t = tabOf(book, a.sheet);
    const r = rowsOf(book, t, a.rows);
    const after = a.afterRow == null ? null : rowsOf(book, t, a.afterRow);
    if (after && after.from >= r.from && after.from <= r.to) no("afterRow is one of the rows to move.");
    return [{ kind: "moveRows", tab: t.id, rows: r.ids, after: after?.ids[0] ?? null }];
  },
  moveColumns(book, a) {
    const t = tabOf(book, a.sheet);
    const c = columnsOf(t, a.columns);
    const after = a.afterColumn == null ? null : columnsOf(t, a.afterColumn);
    if (after && after.from >= c.from && after.from <= c.to) no("afterColumn is one of the columns to move.");
    return [{ kind: "moveColumns", tab: t.id, columns: c.list.map((x) => x.id), after: after?.list[0].id ?? null }];
  },
  // `rows`: which; all under the header, when it's not said.
  sortRows(book, a) {
    const t = tabOf(book, a.sheet);
    const rows = rowsIn(book, t.id);
    const { from, to } = a.rows == null ? { from: 0, to: rows.length - 1 } : rowsOf(book, t, a.rows);
    const list = rows.slice(from, to + 1).filter((r, i) => a.rows != null || (!r.head && i + from >= (t.frozen?.rows || 0)));
    const by = columnsOf(t, a.byColumn).list[0].id;
    if (a.direction != null && a.direction !== "ascending" && a.direction !== "descending") no('direction is "ascending" or "descending".');
    const order = sortedBy(list, by, a.direction === "descending", book.shape.locale);
    return order.some((id, i) => list[i].id !== id) ? [{ kind: "orderRows", tab: t.id, rows: order }] : [];
  },
  deleteRows(book, a) {
    const t = tabOf(book, a.sheet);
    const r = rowsOf(book, t, a.rows);
    const held = Math.max(0, Math.min(r.to + 1, t.frozen?.rows || 0) - r.from);
    return [{ kind: "deleteRows", tab: t.id, rows: r.ids }, ...(held ? [{ kind: "setFrozen" as const, tab: t.id, rows: t.frozen!.rows! - held }] : [])];
  },
  deleteColumns(book, a) {
    const t = tabOf(book, a.sheet);
    return [{ kind: "deleteColumns", tab: t.id, columns: columnsOf(t, a.columns).list.map((c) => c.id) }];
  },
  // What a whole column holds and how it's shown. null takes one of them off.
  setColumns(book, a) {
    const t = tabOf(book, a.sheet);
    const to: Extract<Edit, { kind: "setColumn" }>["to"] = {};
    if ("type" in a) Object.assign(to, { type: a.type, ...(a.type === "dropdown" ? {} : { options: null, several: null }) });
    if ("format" in a) to.format = a.format as string | null;
    if ("widthInPixels" in a) to.width = a.widthInPixels as number | null;
    if (a.options != null) Object.assign(to, { type: "dropdown", options: options(a.options) });
    if ("allowsSeveral" in a) to.several = a.allowsSeveral === true ? true : null;
    if (!Object.keys(to).length) no("setColumns takes type, format, widthInPixels, options or allowsSeveral.");
    return columnsOf(t, a.columns).list.map((c) => ({ kind: "setColumn", tab: t.id, column: c.id, to }));
  },
  setColumnWidths: (book, a) => KINDS.setColumns(book, { sheet: a.sheet, columns: a.columns, widthInPixels: a.widthInPixels }),
  // A dropdown is a whole column's here: the range says which columns.
  makeDropdown(book, a) {
    const t = tabOf(book, a.sheet);
    const area = areaOf(book, t, a.range);
    const r = room(book, t, 0, area.right);
    const to = { type: "dropdown" as const, options: options(a.options), several: a.allowsSeveral === true ? true : null, format: null };
    return [...r.edits.filter((e) => e.kind === "insertColumns"), ...r.columns.slice(area.left, area.right + 1).map((c): Edit => ({ kind: "setColumn", tab: t.id, column: c.id, to }))];
  },
  // The first rows, as the names of what's under them: bold, in view as the rest scrolls, and left out of sorting. 0: none.
  setHeader(book, a) {
    const t = tabOf(book, a.sheet);
    const n = Number(a.rowCount ?? 1);
    if (!Number.isInteger(n) || n < 0 || n > 20) no("rowCount is how many rows from the top, 0 to 20.");
    const r = room(book, t, n - 1, 0);
    const heads = rowsIn(book, t.id).filter((x, i) => x.head && i >= n).map((x) => x.id);
    return [
      ...r.edits,
      ...(heads.length ? [{ kind: "setHeader" as const, tab: t.id, rows: heads, head: false }] : []),
      ...(n ? [{ kind: "setHeader" as const, tab: t.id, rows: r.rows.slice(0, n), head: true }] : []),
      { kind: "setFrozen", tab: t.id, rows: n },
    ];
  },
  setSheetSettings(book, a) {
    const t = tabOf(book, a.sheet);
    const s = isObj(a.settings) ? a.settings : no("settings is { lastFrozenRow, lastFrozenColumn }.");
    const other = Object.keys(s).filter((k) => k !== "lastFrozenRow" && k !== "lastFrozenColumn");
    if (other.length) no(`A sheet here has no ${other.join(" or ")}: lastFrozenRow and lastFrozenColumn.`);
    const to: { rows?: number; columns?: number } = {};
    if ("lastFrozenRow" in s) to.rows = s.lastFrozenRow == null ? 0 : Number(s.lastFrozenRow);
    if ("lastFrozenColumn" in s) to.columns = s.lastFrozenColumn == null ? 0 : columnsOf(t, s.lastFrozenColumn).from + 1;
    const r = room(book, t, (to.rows || 0) - 1, 0);
    return Object.keys(to).length ? [...r.edits, { kind: "setFrozen", tab: t.id, ...to }] : [];
  },
  addSheet(book, a) {
    const name = String(a.name ?? "").trim();
    return [{ kind: "addTab", tab: blankTab(newId("t"), name), after: book.shape.tabs.at(-1)!.id }];
  },
  renameSheet: (book, a) => [{ kind: "renameTab", tab: tabOf(book, a.sheet).id, name: String(a.name ?? "").trim() }],
  deleteSheet: (book, a) => [{ kind: "deleteTab", tab: tabOf(book, a.sheet).id }],
  moveSheets(book, a) {
    const tabs = (Array.isArray(a.sheets) ? a.sheets : [a.sheets]).map((n) => tabOf(book, n).id);
    return [{ kind: "moveTabs", tabs, after: a.afterSheet == null ? null : tabOf(book, a.afterSheet).id }];
  },
  setTimeZone: (_book, a) => [{ kind: "setPlace", timeZone: a.timeZone == null ? null : String(a.timeZone) }],
  setLocale: (_book, a) => [{ kind: "setPlace", locale: String(a.locale ?? "") }],
};
export const ASKS = Object.keys(KINDS);
