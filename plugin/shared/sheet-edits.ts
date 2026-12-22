// What's done to a Sheet: a list of edits, made in order, each on what the ones before it left, and all of them or none.
// They name tabs, rows and columns by id, so one that comes late still finds its cells. `applyEdits` makes them in a
// workbook in memory (./sheet-book.ts) and changes nothing it was given: the page shows an edit with it at once, and the
// server makes the same one, calculates, and writes the rows that aren't the same (server/api/sheets.ts).
//
// Formulas are kept by id (./sheet-refs.ts), so most of them stay as they are whatever moves. The ones that don't are
// changed here: a range whose end is gone, and what a sort moves.

import { ROWS_MAX } from "./app-rows.ts";
import { COLUMNS_MAX, TABS_MAX, cellProblem, columnFrom, isFormula, isSpill, keysBetween, nameProblem, shapeFrom, shown, valueOf } from "./sheet.ts";
import type { Cell, Column, SheetRow, Tab, Value } from "./sheet.ts";
import { msFrom, serialOf } from "./sheet-values.ts";
import { rowsIn } from "./sheet-book.ts";
import type { Book } from "./sheet-book.ts";
import { addressed, endsAt, hasIds, indexOf, kept, mended, placed, shifted } from "./sheet-refs.ts";

export type CellAt = [row: string, column: string, cell: Cell | null];
export interface NewRow {
  id: string;
  cells?: Record<string, Cell>;
  head?: boolean;
}
// `after`: the row, column or tab it goes after; null: first. `end`: the ones deleted are the last, and their places are
// blank ones again, as before anyone typed there, so nothing under them moves up.
export type Edit =
  | { kind: "writeCells"; tab: string; cells: CellAt[] } // null clears one
  | { kind: "insertRows"; tab: string; after: string | null; rows: NewRow[] }
  | { kind: "deleteRows"; tab: string; rows: string[]; end?: boolean }
  | { kind: "moveRows"; tab: string; rows: string[]; after: string | null }
  | { kind: "orderRows"; tab: string; rows: string[] } // a sort: these rows, in this order, in the places they have
  | { kind: "setHeader"; tab: string; rows: string[]; head: boolean }
  | { kind: "insertColumns"; tab: string; after: string | null; columns: Column[]; cells?: CellAt[] }
  | { kind: "deleteColumns"; tab: string; columns: string[]; end?: boolean }
  | { kind: "moveColumns"; tab: string; columns: string[]; after: string | null }
  | { kind: "setColumn"; tab: string; column: string; to: { [K in Exclude<keyof Column, "id">]?: Column[K] | null } }
  | { kind: "addTab"; tab: Tab; after: string | null; rows?: NewRow[] }
  | { kind: "renameTab"; tab: string; name: string }
  | { kind: "moveTabs"; tabs: string[]; after: string | null }
  | { kind: "deleteTab"; tab: string }
  | { kind: "setFrozen"; tab: string; rows?: number; columns?: number }
  | { kind: "setPlace"; locale?: string; timeZone?: string | null }; // whose signs numbers and dates are in, and whose clock NOW and TODAY go by

export interface Done {
  book: Book;
  // The cells that were written. `moved`: what's where isn't as it was, so the calculator starts over (server/sheet-calc.ts).
  cells: { tab: string; row: string; column: string }[];
  moved: boolean;
  // The edits that undo these.
  back: Edit[];
}
// An edit that can't be made, and which: `at`, from 0.
export class EditError extends Error {
  at: number;
  constructor(message: string, at = 0) {
    super(message);
    this.at = at;
  }
}
export const EDITS_MAX = 500;
export const CELLS_MAX = 250_000; // in one go
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const KEY_MAX = 120;
const no = (message: string): never => {
  throw new EditError(message);
};

export function applyEdits(book: Book, edits: Edit[]): Done {
  if (!Array.isArray(edits) || !edits.length) no("No edits.");
  if (edits.length > EDITS_MAX) no(`Up to ${EDITS_MAX} edits go at once.`);
  const w = new Work(book);
  edits.forEach((e, i) => {
    try {
      w.make(e);
    } catch (x) {
      if (x instanceof EditError) x.at = i;
      throw x;
    }
  });
  let rows = 0;
  for (const list of w.now.rows.values()) rows += list.length;
  if (rows > ROWS_MAX) throw new EditError(`A Sheet holds up to ${ROWS_MAX.toLocaleString("en-US")} rows, and this makes ${rows.toLocaleString("en-US")}.`, edits.length - 1);
  return { book: w.now, cells: w.cells, moved: w.moved, back: w.back };
}

// What of one isn't as it was in another: rows by their paths, as they're kept, those that are gone, and the shape.
export function changesIn(was: Book, now: Book): { rows: [path: string, row: Omit<SheetRow, "id">][]; gone: string[]; shape: boolean } {
  const rows: [string, Omit<SheetRow, "id">][] = [];
  const gone: string[] = [];
  for (const [tab, list] of now.rows) {
    const had = was.rows.get(tab) || [];
    if (had === list) continue;
    const at = indexOf(had);
    for (const r of list) {
      if (had[at.get(r.id) ?? -1] === r) continue;
      const { id, ...body } = r;
      rows.push([`${tab}/${id}`, body]);
    }
    const has = indexOf(list);
    for (const r of had) if (!has.has(r.id)) gone.push(`${tab}/${r.id}`);
  }
  for (const [tab, list] of was.rows) if (!now.rows.has(tab)) for (const r of list) gone.push(`${tab}/${r.id}`);
  return { rows, gone, shape: was.shape !== now.shape };
}

class Work {
  now: Book;
  cells: Done["cells"] = [];
  moved = false;
  back: Edit[] = [];
  #written = 0;
  constructor(book: Book) {
    this.now = book;
  }

  #tab(id: unknown): Tab {
    return this.now.shape.tabs.find((t) => t.id === id) || no("That tab is gone.");
  }
  #set(tab: string, rows: SheetRow[]): void {
    this.now = { shape: this.now.shape, rows: new Map(this.now.rows).set(tab, rows) };
  }
  #shape(tabs: Tab[]): void {
    this.now = { shape: { ...this.now.shape, tabs }, rows: this.now.rows };
  }
  #change(tab: Tab): void {
    this.#shape(this.now.shape.tabs.map((t) => (t.id === tab.id ? tab : t)));
  }
  // Where ids are among some, each of which has to be there.
  #places(at: Map<string, number>, ids: unknown, what: string): number[] {
    if (!Array.isArray(ids) || !ids.length) no(`Name the ${what}s.`);
    const set = new Set(ids as string[]);
    return [...set].map((id) => at.get(id) ?? no(`That ${what} is gone.`));
  }
  #after(at: Map<string, number>, after: unknown, what: string): number {
    return after == null ? 0 : (at.get(after as string) ?? no(`That ${what} is gone.`)) + 1;
  }
  // Keys for `n` rows between two of a tab's, whose own are spread out again where there's no room between them.
  #keys(rows: SheetRow[], i: number, n: number): { rows: SheetRow[]; keys: string[] } {
    const room = (list: SheetRow[]) => {
      const [a, b] = [list[i - 1]?.at ?? null, list[i]?.at ?? null];
      const keys = a != null && b != null && a >= b ? [] : keysBetween(a, b, n);
      return keys.length === n && keys.every((k) => k.length <= KEY_MAX) ? keys : null;
    };
    const keys = room(rows);
    if (keys) return { rows, keys };
    const even = keysBetween(null, null, rows.length);
    const spread = rows.map((r, y) => (r.at === even[y] ? r : { ...r, at: even[y] }));
    return { rows: spread, keys: room(spread)! };
  }

  // Every formula there is, as `say` has it now (null: as it was). What they were goes after what undoes the edit, as does
  // one that only undoing it would change (`undone`).
  #formulas(say: (formula: string, tab: string, row: SheetRow) => string | null, undone?: (formula: string, tab: string) => boolean): Edit[] {
    const back: Edit[] = [];
    for (const [tab, rows] of this.now.rows) {
      let next: SheetRow[] | null = null;
      const had: CellAt[] = [];
      for (let y = 0; y < rows.length; y++) {
        let cells: Record<string, Cell> | null = null;
        for (const [c, cell] of Object.entries(rows[y].cells)) {
          if (!isFormula(cell)) continue;
          const formula = say(cell.formula, tab, rows[y]);
          if (formula == null || formula === cell.formula) {
            if (undone?.(cell.formula, tab)) had.push([rows[y].id, c, cell]);
            continue;
          }
          (cells ||= { ...rows[y].cells })[c] = { ...cell, formula };
          had.push([rows[y].id, c, cell]);
        }
        if (cells) (next ||= [...rows])[y] = { ...rows[y], cells };
      }
      if (next) this.#set(tab, next);
      if (had.length) back.push({ kind: "writeCells", tab, cells: had });
    }
    return back;
  }

  make(e: Edit): void {
    const was = this.now;
    const back = this.#make(e, was);
    this.back.unshift(...back);
  }
  #make(e: Edit, was: Book): Edit[] {
    if (e?.kind === "writeCells") return this.#write(this.#tab(e.tab), e.cells);
    if (e?.kind === "insertRows") {
      const t = this.#tab(e.tab);
      const rows = rowsIn(was, t.id);
      const at = indexOf(rows);
      const i = this.#after(at, e.after, "row");
      const fresh = this.#fresh(t, e.rows, at);
      const room = this.#keys(rows, i, fresh.length);
      this.#set(t.id, [...room.rows.slice(0, i), ...fresh.map((r, n) => ({ ...r, at: room.keys[n] })), ...room.rows.slice(i)]);
      const last = i === rows.length;
      if (!last) this.moved = true;
      return [{ kind: "deleteRows", tab: t.id, rows: fresh.map((r) => r.id), ...(last ? { end: true } : {}) }, ...this.#formulas((f, own) => placed(f, own, this.now, t.id, last ? 0 : fresh.length, 0))];
    }
    if (e?.kind === "deleteRows") {
      const t = this.#tab(e.tab);
      const rows = rowsIn(was, t.id);
      const gone = new Set(this.#places(indexOf(rows), e.rows, "row"));
      const end = !!e.end && Math.min(...gone) === rows.length - gone.size;
      this.#set(t.id, rows.filter((_, y) => !gone.has(y)));
      this.moved = true;
      const back: Edit[] = runsOf(gone).map(([a, b]) => ({ kind: "insertRows", tab: t.id, after: rows[a - 1]?.id ?? null, rows: rows.slice(a, b + 1).map(asNew) }));
      return [...back, ...blanks(t.id, [...gone].map((y) => rows[y])), ...this.#formulas((f, own) => (end ? again(f, own, was, this.now) : placed(mended(f, own, was, this.now) ?? f, own, this.now, t.id, -gone.size, 0)))];
    }
    if (e?.kind === "moveRows") {
      const t = this.#tab(e.tab);
      const rows = rowsIn(was, t.id);
      const at = indexOf(rows);
      const from = this.#places(at, e.rows, "row").sort((a, b) => a - b);
      const set = new Set(from);
      const rest = rows.filter((_, y) => !set.has(y));
      let to = this.#after(at, e.after, "row");
      to -= from.filter((y) => y < to).length;
      const room = this.#keys(rest, to, from.length);
      this.#set(t.id, [...room.rows.slice(0, to), ...from.map((y, n) => ({ ...rows[y], at: room.keys[n] })), ...room.rows.slice(to)]);
      this.moved = true;
      const ids = new Set(from.map((y) => rows[y].id));
      const back: Edit[] = runsOf(set).map(([a, b]) => ({ kind: "moveRows", tab: t.id, rows: rows.slice(a, b + 1).map((r) => r.id), after: rows[a - 1]?.id ?? null }));
      return [...back, ...this.#formulas((f, own) => mended(f, own, was, this.now, { tab: t.id, rows: ids }), (f, own) => endsAt(f, own, t.id, ids))];
    }
    if (e?.kind === "orderRows") {
      const t = this.#tab(e.tab);
      const rows = rowsIn(was, t.id);
      const at = indexOf(rows);
      const order = this.#places(at, e.rows, "row");
      const slots = [...order].sort((a, b) => a - b);
      const next = [...rows];
      const down = new Map<string, number>(); // how far each row went
      slots.forEach((y, n) => {
        const r = rows[order[n]];
        if (order[n] === y) return;
        next[y] = { ...r, at: rows[y].at };
        down.set(r.id, y - order[n]);
      });
      if (!down.size) return [];
      this.#set(t.id, next);
      this.moved = true;
      const back: Edit = { kind: "orderRows", tab: t.id, rows: slots.map((y) => rows[y].id) };
      // As spreadsheets have it: a formula that moved names the cells beside where it is now, and any other, the places it
      // named, whatever's there now.
      return [
        back,
        ...this.#formulas((f, own, r) => {
          if (!hasIds(f) || (own !== t.id && !f.includes(`«${t.id}!`))) return null;
          return kept(shifted(addressed(f, own, was), own === t.id ? down.get(r.id) || 0 : 0, 0), own, this.now);
        }),
      ];
    }
    if (e?.kind === "setHeader") {
      const t = this.#tab(e.tab);
      const rows = [...rowsIn(was, t.id)];
      const changed = this.#places(indexOf(rowsIn(was, t.id)), e.rows, "row").filter((y) => !!rows[y].head !== !!e.head);
      for (const y of changed) {
        const { head: _, ...r } = rows[y];
        rows[y] = e.head ? { ...r, head: true } : r;
      }
      if (!changed.length) return [];
      this.#set(t.id, rows);
      return [{ kind: "setHeader", tab: t.id, rows: changed.map((y) => rows[y].id), head: !e.head }];
    }
    if (e?.kind === "insertColumns") {
      const t = this.#tab(e.tab);
      const at = new Map(t.columns.map((c, i) => [c.id, i]));
      const i = this.#after(at, e.after, "column");
      if (!Array.isArray(e.columns) || !e.columns.length) no("Name the columns.");
      const had = new Set(at.keys());
      const fresh = e.columns.map((c) => {
        const col = columnFrom(c, `"${t.name}", a new column`);
        if ("error" in col) return no(col.error);
        if (had.has(col.id)) no(`"${t.name}" has a column "${col.id}" already.`);
        had.add(col.id);
        return col;
      });
      if (t.columns.length + fresh.length > COLUMNS_MAX) no(`A tab has up to ${COLUMNS_MAX} columns.`);
      const last = i === t.columns.length;
      const frozen = t.frozen?.columns && i < t.frozen.columns ? { frozen: { ...t.frozen, columns: Math.min(20, t.frozen.columns + fresh.length) } } : {};
      this.#change({ ...t, columns: [...t.columns.slice(0, i), ...fresh, ...t.columns.slice(i)], ...frozen });
      if (!last) this.moved = true;
      const formulas = this.#formulas((f, own) => placed(f, own, this.now, t.id, 0, last ? 0 : fresh.length));
      if (e.cells?.length) this.#write(this.#tab(t.id), e.cells);
      return [{ kind: "deleteColumns", tab: t.id, columns: fresh.map((c) => c.id), ...(last ? { end: true } : {}) }, ...(frozen.frozen ? [froze(t)] : []), ...formulas];
    }
    if (e?.kind === "deleteColumns") {
      const t = this.#tab(e.tab);
      const gone = new Set(this.#places(new Map(t.columns.map((c, i) => [c.id, i])), e.columns, "column"));
      if (gone.size === t.columns.length) no("A tab keeps one column at least.");
      const end = !!e.end && Math.min(...gone) === t.columns.length - gone.size;
      const ids = new Set([...gone].map((x) => t.columns[x].id));
      const held = t.frozen?.columns ? t.frozen.columns - [...gone].filter((x) => x < t.frozen!.columns!).length : 0;
      const { frozen: f, ...bare } = t;
      const frozen = { ...(f?.rows ? { rows: f.rows } : {}), ...(held ? { columns: held } : {}) };
      this.#change({ ...bare, columns: t.columns.filter((_, x) => !gone.has(x)), ...(Object.keys(frozen).length ? { frozen } : {}) });
      const cells = new Map<string, CellAt[]>();
      const rows = rowsIn(was, t.id).map((r) => {
        const out = Object.keys(r.cells).filter((c) => ids.has(c));
        if (!out.length) return r;
        for (const c of out) if (!isSpill(r.cells[c])) (cells.get(c) || cells.set(c, []).get(c)!).push([r.id, c, r.cells[c]]);
        return { ...r, cells: Object.fromEntries(Object.entries(r.cells).filter(([c]) => !ids.has(c))) };
      });
      this.#set(t.id, rows);
      this.moved = true;
      const back: Edit[] = runsOf(gone).map(([a, b]) => ({ kind: "insertColumns", tab: t.id, after: t.columns[a - 1]?.id ?? null, columns: t.columns.slice(a, b + 1), cells: t.columns.slice(a, b + 1).flatMap((c) => cells.get(c.id) || []) }));
      return [...back, ...(f?.columns ? [froze(t)] : []), ...blanks(t.id, rowsIn(was, t.id), ids), ...this.#formulas((x, own) => (end ? again(x, own, was, this.now) : placed(mended(x, own, was, this.now) ?? x, own, this.now, t.id, 0, -gone.size)))];
    }
    if (e?.kind === "moveColumns") {
      const t = this.#tab(e.tab);
      const at = new Map(t.columns.map((c, i) => [c.id, i]));
      const from = this.#places(at, e.columns, "column").sort((a, b) => a - b);
      const set = new Set(from);
      let to = this.#after(at, e.after, "column");
      to -= from.filter((x) => x < to).length;
      const rest = t.columns.filter((_, x) => !set.has(x));
      this.#change({ ...t, columns: [...rest.slice(0, to), ...from.map((x) => t.columns[x]), ...rest.slice(to)] });
      this.moved = true;
      const ids = new Set(from.map((x) => t.columns[x].id));
      const back: Edit[] = runsOf(set).map(([a, b]) => ({ kind: "moveColumns", tab: t.id, columns: t.columns.slice(a, b + 1).map((c) => c.id), after: t.columns[a - 1]?.id ?? null }));
      return [...back, ...this.#formulas((f, own) => mended(f, own, was, this.now, { tab: t.id, columns: ids }), (f, own) => endsAt(f, own, t.id, ids))];
    }
    if (e?.kind === "setColumn") {
      const t = this.#tab(e.tab);
      const c = t.columns.find((x) => x.id === e.column) || no("That column is gone.");
      const next = columnFrom(Object.fromEntries(Object.entries({ ...c, ...(e.to || {}), id: c.id }).filter(([, v]) => v != null)), `"${t.name}"`);
      if ("error" in next) return no(next.error);
      this.#change({ ...t, columns: t.columns.map((x) => (x === c ? next : x)) });
      const keys = [...new Set([...Object.keys(c), ...Object.keys(next)])].filter((k) => k !== "id") as Exclude<keyof Column, "id">[];
      return [{ kind: "setColumn", tab: t.id, column: c.id, to: Object.fromEntries(keys.map((k) => [k, c[k] ?? null])) }];
    }
    if (e?.kind === "addTab") {
      const s = shapeFrom({ tabs: [e.tab] });
      if ("error" in s) return no(s.error);
      const [t] = s.tabs;
      const { tabs } = was.shape;
      if (tabs.length >= TABS_MAX) no(`A Sheet has up to ${TABS_MAX} tabs.`);
      if (tabs.some((x) => x.id === t.id)) no(`There's a tab with the id "${t.id}" already.`);
      const wrong = nameProblem(t.name, tabs.map((x) => x.name));
      if (wrong) no(wrong);
      const i = this.#after(new Map(tabs.map((x, n) => [x.id, n])), e.after, "tab");
      this.#shape([...tabs.slice(0, i), t, ...tabs.slice(i)]);
      const fresh = e.rows?.length ? this.#fresh(t, e.rows, new Map()) : [];
      const keys = keysBetween(null, null, fresh.length);
      this.#set(t.id, fresh.map((r, n) => ({ ...r, at: keys[n] })));
      this.moved = true;
      return [{ kind: "deleteTab", tab: t.id }, ...this.#named(t.name)];
    }
    if (e?.kind === "renameTab") {
      const t = this.#tab(e.tab);
      const name = String(e.name ?? "").trim();
      const wrong = nameProblem(name, was.shape.tabs.filter((x) => x !== t).map((x) => x.name));
      if (wrong) no(wrong);
      this.#change({ ...t, name });
      this.moved = true;
      return [{ kind: "renameTab", tab: t.id, name: t.name }, ...this.#named(name)];
    }
    if (e?.kind === "moveTabs") {
      const { tabs } = was.shape;
      const at = new Map(tabs.map((t, i) => [t.id, i]));
      const from = this.#places(at, e.tabs, "tab").sort((a, b) => a - b);
      const set = new Set(from);
      let to = this.#after(at, e.after, "tab");
      to -= from.filter((x) => x < to).length;
      const rest = tabs.filter((_, i) => !set.has(i));
      this.#shape([...rest.slice(0, to), ...from.map((i) => tabs[i]), ...rest.slice(to)]);
      return runsOf(set).map(([a, b]) => ({ kind: "moveTabs", tabs: tabs.slice(a, b + 1).map((t) => t.id), after: tabs[a - 1]?.id ?? null }));
    }
    if (e?.kind === "deleteTab") {
      const t = this.#tab(e.tab);
      const { tabs } = was.shape;
      if (tabs.length === 1) no("A Sheet keeps one tab at least.");
      const rows = new Map(was.rows);
      rows.delete(t.id);
      this.now = { shape: { ...was.shape, tabs: tabs.filter((x) => x !== t) }, rows };
      this.moved = true;
      return [{ kind: "addTab", tab: t, after: tabs[tabs.indexOf(t) - 1]?.id ?? null, rows: rowsIn(was, t.id).map(asNew) }, ...this.#formulas((f, own) => mended(f, own, was, this.now))];
    }
    if (e?.kind === "setFrozen") {
      const t = this.#tab(e.tab);
      const at = (n: unknown, max: number) => Math.max(0, Math.min(max, Math.floor(Number(n) || 0)));
      const frozen = { rows: e.rows == null ? t.frozen?.rows || 0 : at(e.rows, 50), columns: e.columns == null ? t.frozen?.columns || 0 : at(e.columns, 20) };
      const { frozen: _, ...bare } = t;
      this.#change({ ...bare, ...(frozen.rows || frozen.columns ? { frozen: { ...(frozen.rows ? { rows: frozen.rows } : {}), ...(frozen.columns ? { columns: frozen.columns } : {}) } } : {}) });
      return [froze(t)];
    }
    if (e?.kind === "setPlace") {
      const { timeZone: zone, locale } = was.shape;
      const to = { locale: e.locale ?? locale, timeZone: e.timeZone === null ? undefined : (e.timeZone ?? zone) };
      const s = shapeFrom({ ...was.shape, ...to });
      if ("error" in s || s.locale !== to.locale) return no(`"${e.locale}" isn't a locale: pt-BR.`);
      if (s.timeZone !== to.timeZone || (to.timeZone && !isZone(to.timeZone))) no(`"${e.timeZone}" isn't a time zone: America/Sao_Paulo.`);
      const { timeZone: _, ...rest } = was.shape;
      this.now = { shape: { ...rest, locale: to.locale, ...(to.timeZone ? { timeZone: to.timeZone } : {}) }, rows: was.rows };
      this.moved = true;
      return [{ kind: "setPlace", locale, timeZone: zone ?? null }];
    }
    return no(`No edit is called "${String((e as { kind?: unknown } | null)?.kind).slice(0, 40)}".`);
  }

  // Cells, each checked. One that a formula elsewhere fills is that formula's: clearing it changes nothing.
  #write(t: Tab, cells: CellAt[]): Edit[] {
    if (!Array.isArray(cells) || !cells.length) no("Name the cells.");
    if ((this.#written += cells.length) > CELLS_MAX) no(`Up to ${CELLS_MAX.toLocaleString("en-US")} cells are written at once.`);
    const rows = rowsIn(this.now, t.id);
    const at = indexOf(rows);
    const columns = new Set(t.columns.map((c) => c.id));
    const next = new Map<number, Record<string, Cell>>();
    const had: CellAt[] = [];
    for (const [row, column, given] of cells) {
      const y = at.get(row) ?? no("That row is gone.");
      if (!columns.has(column)) no("That column is gone.");
      const line = next.get(y) || rows[y].cells;
      const was = line[column];
      // One that names a blank cell may name a row that's there since.
      const cell = given === "" ? null : isFormula(given) && given.formula.includes("#") ? { ...given, formula: again(given.formula, t.id, this.now, this.now) } : given;
      if (cell == null ? was == null || isSpill(was) : isSpill(cell) || same(was, cell)) continue;
      if (cell != null) {
        const wrong = cellProblem(cell);
        if (wrong) no(`"${t.name}" can't hold that: ${wrong}.`);
      }
      const copy = line === rows[y].cells ? { ...line } : line;
      if (cell == null) delete copy[column];
      else copy[column] = cell;
      next.set(y, copy);
      had.push([row, column, was == null || isSpill(was) ? null : was]);
      this.cells.push({ tab: t.id, row, column });
    }
    if (!next.size) return [];
    const out = [...rows];
    for (const [y, c] of next) out[y] = { ...rows[y], cells: c };
    this.#set(t.id, out);
    return [{ kind: "writeCells", tab: t.id, cells: had.reverse() }];
  }
  // New rows, checked: their keys come after.
  #fresh(t: Tab, rows: NewRow[], at: Map<string, number>): SheetRow[] {
    if (!Array.isArray(rows) || !rows.length) no("Name the rows.");
    const columns = new Set(t.columns.map((c) => c.id));
    const had = new Set<string>();
    return rows.map((r) => {
      if (typeof r?.id !== "string" || !ID.test(r.id) || at.has(r.id) || had.has(r.id)) no(`A new row's id is letters, digits, _ and -, and no other row's: ${JSON.stringify(r?.id ?? null).slice(0, 60)}.`);
      had.add(r.id);
      const cells: Record<string, Cell> = {};
      for (const [c, v] of Object.entries(r.cells || {})) {
        if (v == null || !columns.has(c) || isSpill(v)) continue;
        const wrong = cellProblem(v);
        if (wrong) no(`"${t.name}" can't hold that: ${wrong}.`);
        cells[c] = v;
        this.cells.push({ tab: t.id, row: r.id, column: c });
      }
      const { at: _, head, ...more } = r as SheetRow;
      return { ...more, id: r.id, at: "", cells, ...(head ? { head: true as const } : {}) };
    });
  }
  // Formulas that name a tab there wasn't, now that there is.
  #named(name: string): Edit[] {
    const says = name.toLowerCase().replace(/'/g, "''");
    return this.#formulas((f, own) => (f.includes("!") && f.toLowerCase().includes(says) ? kept(addressed(f, own, this.now), own, this.now) : null));
  }
}
// A formula that names the same places in another workbook, by its ids.
const again = (f: string, own: string, was: Book, now: Book): string => (hasIds(f) ? kept(addressed(f, own, was), own, now) : f);
const isZone = (zone: string): boolean => {
  try {
    return !!new Intl.DateTimeFormat("en-US", { timeZone: zone });
  } catch {
    return false;
  }
};
const froze = (t: Tab): Edit => ({ kind: "setFrozen", tab: t.id, rows: t.frozen?.rows || 0, columns: t.frozen?.columns || 0 });
// Formulas that name blank cells past the end, as writes: rows and columns put back one run after another have moved what
// those name by the time the last is in.
const blanks = (tab: string, rows: SheetRow[], columns?: Set<string>): Edit[] => {
  const cells = rows.flatMap((r) => Object.entries(r.cells).flatMap(([c, v]): CellAt[] => (isFormula(v) && v.formula.includes("#") && (!columns || columns.has(c)) ? [[r.id, c, v]] : [])));
  return cells.length ? [{ kind: "writeCells", tab, cells }] : [];
};
// A row as an edit puts one in: this one again, whatever else it says (sheet.ts, others).
const asNew = ({ at: _, ...r }: SheetRow): NewRow => ({ ...r, cells: ownOf(r.cells) });
const ownOf = (cells: Record<string, Cell>): Record<string, Cell> => Object.fromEntries(Object.entries(cells).filter(([, c]) => !isSpill(c)));
const same = (a: Cell | undefined, b: Cell): boolean => a === b || (a != null && (isFormula(a) && isFormula(b) ? a.formula === b.formula : typeof a === "object" && JSON.stringify(a) === JSON.stringify(b)));
// Places next to each other, as runs: [first, last].
export function runsOf(places: Iterable<number>): [number, number][] {
  const out: [number, number][] = [];
  for (const y of [...places].sort((a, b) => a - b)) {
    const last = out.at(-1);
    if (last && last[1] === y - 1) last[1] = y;
    else out.push([y, y]);
  }
  return out;
}

/* ---------- sorting ---------- */

const rank = (v: Value | null): number => {
  if (v == null) return 9;
  if (typeof v === "number" || (typeof v === "object" && !Array.isArray(v) && ("number" in v || "date" in v || "time" in v || "dateTime" in v))) return 0;
  return typeof v === "boolean" ? 2 : typeof v === "object" && "error" in v ? 3 : 1;
};
// Rows in order of what they hold in a column: numbers and dates, then words, then true and false, and blank ones last
// whichever way it goes. Alike, they stay as they were.
export function sortedBy(rows: SheetRow[], column: string, down: boolean, locale: string): string[] {
  const words = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
  const of = rows.map((r) => {
    const v = valueOf(r.cells[column]);
    const k = rank(v);
    const key = k === 0 ? (typeof v === "number" ? v : "number" in (v as object) ? (v as { number: number }).number : serialOf(msFrom(v) ?? 0)) : k === 2 ? Number(v) : shown(v);
    return { id: r.id, k, key };
  });
  return of
    .map((x, i) => ({ ...x, i }))
    .sort((a, b) => {
      if (a.k === 9 || b.k === 9) return a.k === b.k ? a.i - b.i : a.k - b.k;
      const d = a.k - b.k || (typeof a.key === "number" ? a.key - (b.key as number) : words.compare(a.key, b.key as string));
      return (down ? -d : d) || a.i - b.i;
    })
    .map((x) => x.id);
}
