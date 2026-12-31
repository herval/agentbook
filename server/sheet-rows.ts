// What someone changed in a Sheet in its page (web/sheet/main.ts), put in the workbook there is by then. The page's editor is
// @open-relics/react's, which hands over the rows that aren't the same, by their paths, and what's changed in each:
//
//   { rows: { "t1/r2": { set: { cells: { a: 5, b: null } } }, "t1/r3": null, "t1/r4": { new: true, set: { at, cells } } },
//     shape: { was, now }, from: 12 }
//
// A cell is whole, or null where there's nothing any more. `from` is the rev of the rows it was made in, and others may have
// changed the Sheet since. So each field and each cell goes in by itself; a row that's gone stays gone; and a formula that
// came after `from`, which the page hadn't heard of, is mended here where the change moved what it names. What formulas come
// to isn't the page's to say: that's calculated after this (./api/sheets.ts).

import { ROWS_MAX, isObj, merged } from "../plugin/shared/app-rows.ts";
import { SHAPE, cellProblem, inOrder, isFormula, isSpill, rowFrom, shapeFrom } from "../plugin/shared/sheet.ts";
import type { Cell, Formula, Shape, SheetRow, Tab } from "../plugin/shared/sheet.ts";
import { rowsIn } from "../plugin/shared/sheet-book.ts";
import type { Book } from "../plugin/shared/sheet-book.ts";
import { CELLS_MAX, EditError } from "../plugin/shared/sheet-edits.ts";
import type { Done } from "../plugin/shared/sheet-edits.ts";
import { addressed, indexOf, kept, mended, placed } from "../plugin/shared/sheet-refs.ts";

type Data = Record<string, unknown>;
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const no = (message: string): never => {
  throw new EditError(message);
};
const own = (o: Data, key: string): unknown => (Object.hasOwn(o, key) ? o[key] : undefined);
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same((a as Data)[k], (b as Data)[k]));
};

/* ---------- its shape ---------- */

type Thing = Data & { id: string };
const areThings = (v: unknown): v is Thing[] => Array.isArray(v) && v.every((x) => isObj(x) && typeof x.id === "string");
// What's `now` made of `was`, in what others have made of that since (`is`): fields each by itself, and things that have an
// id (tabs, columns) by that, in the order whoever moved some left them in.
function both(is: unknown, was: unknown, now: unknown): unknown {
  if (same(was, now)) return is;
  if (same(is, was)) return now;
  if (isObj(is) && isObj(was) && isObj(now)) {
    const out: Data = {};
    for (const k of new Set([...Object.keys(is), ...Object.keys(now)])) {
      const v = both(own(is, k), own(was, k), own(now, k));
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  return areThings(is) && areThings(was) && areThings(now) ? things(is, was, now) : now;
}
function things(is: Thing[], was: Thing[], now: Thing[]): Thing[] {
  const [i, w, n] = [is, was, now].map((list) => new Map(list.map((x) => [x.id, x])));
  const stay = (id: string) => (i.has(id) && n.has(id)) || !w.has(id);
  const still = (list: Thing[]) => list.flatMap(({ id }) => (w.has(id) && n.has(id) ? [id] : []));
  const [first, then] = (still(was).every((id, at) => still(now)[at] === id) ? [is, now] : [now, is]).map((list) => list.map((x) => x.id));
  const out = first.filter(stay);
  // Those only the other has, each after the one it's after there.
  then.forEach((id, at) => {
    if (!stay(id) || out.includes(id)) return;
    const before = then.slice(0, at).findLast((x) => out.includes(x));
    out.splice(before === undefined ? 0 : out.indexOf(before) + 1, 0, id);
  });
  return out.map((id) => (i.has(id) && n.has(id) ? both(i.get(id), w.get(id), n.get(id)) : (n.get(id) ?? i.get(id))) as Thing);
}
function shapeWith(is: Shape, given: unknown): Shape {
  if (!isObj(given)) return is;
  const next = both(is, given.was, given.now);
  if (same(is, next)) return is;
  const shape = shapeFrom(isObj(next) && areThings(next.tabs) ? { ...next, tabs: fitting(is.tabs, next.tabs) } : next);
  return "error" in shape ? no(shape.error.replace(/^.*?, tab \d+(, column [A-Z]+)?: /, "")) : shape;
}
// A Sheet has a tab, a tab has a column, and no two tabs have one name. Two people at once can undo that where neither did
// alone, and all that was typed along with it would be refused too. So the last tabs or columns stay, and the second of two
// tabs with one name gets a number.
function fitting(is: readonly Tab[], tabs: Thing[]): readonly unknown[] {
  if (!tabs.length) return is;
  const had = new Map(is.map((t) => [t.id, t]));
  const isOld = (t: Thing) => had.get(t.id)?.name === t.name;
  const names = new Set(tabs.filter(isOld).map((t) => String(t.name).toLowerCase()));
  return tabs.map((t) => {
    const columns = areThings(t.columns) && !t.columns.length ? had.get(t.id)?.columns : undefined;
    let { name } = t;
    if (typeof name === "string" && !isOld(t)) {
      for (let n = 2; names.has(String(name).toLowerCase()); n++) name = `${t.name} ${n}`;
      names.add(String(name).toLowerCase());
    }
    return { ...t, name, ...(columns ? { columns } : {}) };
  });
}

/* ---------- its rows ---------- */

interface Change {
  set: Data;
  isNew: boolean;
  // The cells nobody typed in, each with the formula it had, or "" where another formula filled it: what they name has
  // moved. So each goes in only where that's still the one.
  when: Data;
}
function changesFrom(given: unknown): Map<string, Map<string, Change | null>> {
  const by = new Map<string, Map<string, Change | null>>();
  let cells = 0;
  for (const [path, c] of Object.entries(isObj(given) ? given : {})) {
    const [tab, id = "", more] = path.split("/");
    if (!ID.test(tab) || !ID.test(id) || more !== undefined || path === SHAPE || !(c === null || (isObj(c) && isObj(c.set)))) no(`"${path.slice(0, 80)}" isn't a row of a Sheet's.`);
    const set = c && ((c as Data).set as Data);
    if (set && isObj(set.cells)) cells += Object.keys(set.cells).length;
    (by.get(tab) || by.set(tab, new Map()).get(tab)!).set(id, set && { set, isNew: (c as Data).new === true, when: isObj((c as Data).when) ? ((c as Data).when as Data) : {} });
  }
  if (cells > CELLS_MAX) no(`Up to ${CELLS_MAX.toLocaleString("en-US")} cells are written at once.`);
  return by;
}
const formulaAt = (c: Cell | undefined): string | null => (isFormula(c) ? c.formula : c == null || isSpill(c) ? "" : null);
// What a cell that `had` something holds with a change of the page's: null, nothing; undefined, what it had.
function goes(tab: Tab, had: Cell | undefined, to: unknown): Cell | null | undefined {
  // One that a formula elsewhere fills is that formula's, so clearing it changes nothing. And back to being filled, as what
  // was typed over it is taken back, is to hold nothing.
  if (to == null || to === "" || isSpill(to)) return had == null || isSpill(had) ? undefined : null;
  const wrong = cellProblem(to);
  if (wrong) return no(`"${tab.name}" can't hold that: ${wrong}.`);
  if (!isFormula(to) || !isFormula(had) || to.formula !== had.formula) return same(had, to) ? undefined : (to as Cell);
  if (to.format === had.format) return undefined;
  const { format: _, ...rest } = had;
  return to.format ? { ...rest, format: to.format } : (rest as Formula);
}
// A row with a change in it: the same one where there's nothing new in it.
function changed(tab: Tab, r: SheetRow, { set, when }: Change): SheetRow {
  const { id: _, cells: given, ...fields } = set;
  let { cells } = r;
  for (const c of tab.columns) {
    const to = isObj(given) ? own(given, c.id) : undefined;
    if (to === undefined || (Object.hasOwn(when, c.id) && formulaAt(cells[c.id]) !== when[c.id])) continue;
    const cell = goes(tab, cells[c.id], to);
    if (cell === undefined) continue;
    if (cells === r.cells) cells = { ...cells };
    if (cell === null) delete cells[c.id];
    else cells[c.id] = cell;
  }
  if (!Object.keys(fields).length) return cells === r.cells ? r : { ...r, cells };
  const { id, cells: __, ...body } = r;
  const next = merged(body, fields);
  return cells === r.cells && same(body, next) ? r : { ...rowFrom(id, next), cells };
}

// `news`: the paths of the rows that others changed since the page had them.
export function withRows(was: Book, given: { rows?: unknown; shape?: unknown }, news: ReadonlySet<string>): Pick<Done, "book" | "cells" | "moved"> {
  const shape = shapeWith(was.shape, given.shape);
  const by = changesFrom(given.rows);
  const book: Book = { shape, rows: new Map() };
  for (const t of shape.tabs) {
    const had = rowsIn(was, t.id);
    const mine = by.get(t.id) || new Map<string, Change | null>();
    const columns = was.shape.tabs.find((x) => x.id === t.id)?.columns || [];
    const gone = new Set(columns.map((c) => c.id));
    for (const c of t.columns) gone.delete(c.id);
    if (!mine.size && !gone.size) {
      book.rows.set(t.id, had);
      continue;
    }
    const list = had.flatMap((r) => {
      const change = mine.get(r.id);
      if (change === null) return [];
      const left = gone.size && Object.keys(r.cells).some((c) => gone.has(c)) ? { ...r, cells: Object.fromEntries(Object.entries(r.cells).filter(([c]) => !gone.has(c))) } : r;
      return [change ? changed(t, left, change) : left];
    });
    for (const [id, change] of mine) if (change?.isNew && !indexOf(had).has(id)) list.push(changed(t, rowFrom(id, change.set.at === undefined ? {} : { at: change.set.at }), change));
    book.rows.set(t.id, list.length === had.length && list.every((r, y) => r === had[y]) ? had : list.sort(inOrder));
  }
  const rows = [...book.rows.values()].reduce((n, list) => n + list.length, 0);
  if (rows > ROWS_MAX) no(`A Sheet holds up to ${ROWS_MAX.toLocaleString("en-US")} rows, and this makes ${rows.toLocaleString("en-US")}.`);
  sayAgain(was, book, by, news);
  return { book, cells: cellsIn(was, book), moved: hasMoved(was, book) };
}

/* ---------- its formulas ---------- */

// Those that came after what the page had, with what they name where that is now; and the page's own that name a blank cell
// past the last row or column, where there's one by now.
function sayAgain(was: Book, book: Book, by: ReturnType<typeof changesFrom>, news: ReadonlySet<string>): void {
  const moves = news.size ? book.shape.tabs.map((t) => movesOn(was, book, t)) : [];
  const isStill = !news.size || (shapeStill(was, book) && moves.every((m) => !m.rows.size && !m.down && !m.gone));
  for (const t of book.shape.tabs) {
    const mine = by.get(t.id);
    if (isStill && !mine) continue;
    const had = new Map(rowsIn(was, t.id).map((r) => [r.id, r]));
    const list = book.rows.get(t.id)!;
    let next: SheetRow[] | null = null;
    list.forEach((r, y) => {
      const before = had.get(r.id);
      const isNews = !isStill && news.has(`${t.id}/${r.id}`);
      if (!isNews && !mine?.has(r.id)) return;
      let cells: SheetRow["cells"] | null = null;
      for (const [c, cell] of Object.entries(r.cells)) {
        if (!isFormula(cell)) continue;
        const then = before?.cells[c];
        let to = cell.formula;
        if (isFormula(then) && then.formula === to) {
          if (!isNews) continue;
          for (const m of moves) to = placed(mended(to, t.id, was, book, m, { row: r.id, column: c }) ?? to, t.id, book, m.tab, m.down, m.right);
          // As the page's editor does, which leaves one that names a cell that's gone (#REF!) as it is: with two rules, the page
          // and the server would go on putting right what the other says.
        } else if (to.includes("#") && !to.includes("#REF!")) to = kept(addressed(to, t.id, book), t.id, book);
        if (to !== cell.formula) (cells ||= { ...r.cells })[c] = isFormula(then) && then.formula === to && then.format === cell.format ? then : { ...cell, formula: to };
      }
      if (!cells) return;
      const row = { ...r, cells };
      (next ||= [...list])[y] = before && same(before, row) ? before : row;
    });
    if (next) book.rows.set(t.id, next);
  }
}
// What a tab's change moved: the rows that have another place, and how many more rows and columns there are before its blank
// ones (fewer: below 0), but for those put after the last.
interface Moves {
  tab: string;
  rows: Set<string>;
  gone: boolean;
  down: number;
  right: number;
}
function movesOn(was: Book, now: Book, t: Tab): Moves {
  const [had, has] = [rowsIn(was, t.id), rowsIn(now, t.id)];
  if (had === has) return { tab: t.id, rows: new Set(), gone: false, down: 0, right: between(was.shape.tabs.find((x) => x.id === t.id)?.columns || [], t.columns) };
  const at = new Map(had.map((r) => [r.id, r.at]));
  const still = new Set(has.map((r) => r.id));
  return { tab: t.id, rows: new Set(has.filter((r) => at.has(r.id) && at.get(r.id) !== r.at).map((r) => r.id)), gone: had.some((r) => !still.has(r.id)), down: between(had, has), right: between(was.shape.tabs.find((x) => x.id === t.id)?.columns || [], t.columns) };
}
function between(had: readonly { id: string }[], has: readonly { id: string }[]): number {
  const [before, after] = [had, has].map((list) => new Set(list.map((x) => x.id)));
  const last = has.findLastIndex((x) => before.has(x.id));
  return has.slice(0, last + 1).filter((x) => !before.has(x.id)).length - had.filter((x) => !after.has(x.id)).length;
}

/* ---------- for the calculator ---------- */

// Whether everything there was is still where it was, whatever came after it.
const isStart = (had: readonly { id: string }[], has: readonly { id: string }[]): boolean => had === has || (had.length <= has.length && had.every((x, i) => x.id === has[i].id));
const shapeStill = (was: Book, now: Book): boolean =>
  was.shape === now.shape ||
  (was.shape.tabs.length === now.shape.tabs.length &&
    was.shape.locale === now.shape.locale &&
    was.shape.timeZone === now.shape.timeZone &&
    now.shape.tabs.every((t) => ((had) => !!had && had.name === t.name && isStart(had.columns, t.columns))(was.shape.tabs.find((x) => x.id === t.id))));
const hasMoved = (was: Book, now: Book): boolean => !shapeStill(was, now) || now.shape.tabs.some((t) => !isStart(rowsIn(was, t.id), rowsIn(now, t.id)));
// The cells that hold something else.
function cellsIn(was: Book, now: Book): Done["cells"] {
  const out: Done["cells"] = [];
  for (const t of now.shape.tabs) {
    const [had, has] = [rowsIn(was, t.id), rowsIn(now, t.id)];
    if (had === has) continue;
    const before = new Map(had.map((r) => [r.id, r]));
    for (const r of has) {
      const then = before.get(r.id);
      if (then === r || then?.cells === r.cells) continue;
      for (const c of new Set([...Object.keys(then?.cells || {}), ...Object.keys(r.cells)])) if (then?.cells[c] !== r.cells[c]) out.push({ tab: t.id, row: r.id, column: c });
    }
  }
  return out;
}
