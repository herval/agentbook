// What someone does in a Sheet, as edits (plugin/shared/sheet-edits.ts): words typed, a block pasted, cells filled down,
// rows and columns put in, moved and taken out. Cells are named here by where they're shown: a line of the grid and a
// column, both from 0. A line or a column past the last is made on the way.

import { COLUMNS_MAX, inPlaceOf, isFormula, isSpill, newId, valueOf } from "../../plugin/shared/sheet.ts";
import type { Area, Cell, Column, Formula, Tab, Value } from "../../plugin/shared/sheet.ts";
import { msFrom } from "../../plugin/shared/sheet-values.ts";
import { rowsIn } from "../../plugin/shared/sheet-book.ts";
import { sortedBy } from "../../plugin/shared/sheet-edits.ts";
import type { CellAt, Done, Edit } from "../../plugin/shared/sheet-edits.ts";
import { addressed, kept, shifted } from "../../plugin/shared/sheet-refs.ts";
import { Typed } from "../../plugin/shared/sheet-typed.ts";
import type { Grid } from "./grid.ts";
import type { Store } from "./store.ts";

// What goes in a cell: words as they're typed, or a cell that's made (null clears it).
export interface Put {
  line: number;
  x: number;
  text?: string;
  cell?: Cell | null;
}
// What's copied here: its cells with their formulas by address, and where they were, so pasted they move as they should.
export interface Copied {
  text: string;
  cells: (Cell | null)[][];
  tab: string;
  y: number;
  x: number;
  cut: string | null; // the rows and columns to clear once it's pasted
  clear: CellAt[];
}

export class Change {
  #store: Store;
  #grid: Grid;
  tab: () => Tab;
  constructor(store: Store, grid: Grid, tab: () => Tab) {
    this.#store = store;
    this.#grid = grid;
    this.tab = tab;
  }
  get #rows() {
    return rowsIn(this.#store.book, this.tab().id);
  }
  // The rows of some lines and the columns there are, and the edits that make those that aren't there yet.
  #room(line: number, x: number): { edits: Edit[]; row: (line: number) => string; columns: Column[] } {
    const t = this.tab();
    const rows = this.#rows;
    const { lines } = this.#grid.view;
    const y = lines[line]?.y ?? rows.length + (line - lines.length);
    const fresh = Array.from({ length: Math.max(0, y + 1 - rows.length) }, () => newId("r"));
    const more: Column[] = Array.from({ length: Math.max(0, Math.min(x + 1, COLUMNS_MAX) - t.columns.length) }, () => ({ id: newId("c") }));
    const edits: Edit[] = [];
    if (fresh.length) edits.push({ kind: "insertRows", tab: t.id, after: rows.at(-1)?.id ?? null, rows: fresh.map((id) => ({ id })) });
    if (more.length) edits.push({ kind: "insertColumns", tab: t.id, after: t.columns.at(-1)!.id, columns: more });
    return { edits, row: (l) => lines[l]?.row?.id ?? fresh[(lines[l]?.y ?? rows.length + (l - lines.length)) - rows.length], columns: [...t.columns, ...more] };
  }

  // Words, or cells, where they go: all as one edit.
  put(puts: Put[]): Done | null {
    if (!puts.length) return null;
    const t = this.tab();
    const { edits, row, columns } = this.#room(Math.max(...puts.map((p) => p.line)), Math.max(...puts.map((p) => p.x)));
    const words = new Typed(this.#store.book, t.id, undefined, puts.map((p) => this.#grid.view.lines[p.line]?.row?.id || ""));
    const cells: CellAt[] = [];
    for (const p of puts) {
      const col = columns[p.x];
      if (!col) continue;
      const id = row(p.line);
      const was = this.#grid.view.lines[p.line]?.row;
      cells.push([id, col.id, p.text == null ? (p.cell ?? null) : inPlaceOf(words.words(p.text, col, !!was?.head), was?.cells[col.id])]);
    }
    edits.push(...words.formats());
    edits.push({ kind: "writeCells", tab: t.id, cells });
    return this.#store.edit(edits);
  }
  clear(a: Area): void {
    const { lines, columns } = this.#grid.view;
    const puts: Put[] = [];
    for (let line = a.top; line <= a.bottom; line++) for (let x = a.left; x <= a.right; x++) if (lines[line]?.row?.cells[columns[x]?.id] != null) puts.push({ line, x, cell: null });
    this.put(puts);
  }
  // The ticks of some cells: all on, or all off when they are on.
  tick(a: Area): void {
    const { lines, columns } = this.#grid.view;
    const puts: Put[] = [];
    for (let line = a.top; line <= a.bottom; line++) for (let x = a.left; x <= a.right; x++) if (columns[x]?.type === "checkbox" && !lines[line]?.row?.head && (lines[line]?.row || a.top === a.bottom)) puts.push({ line, x });
    const on = puts.every((p) => valueOf(lines[p.line]?.row?.cells[columns[p.x].id]) === true);
    this.put(puts.map((p) => ({ ...p, cell: !on })));
  }

  /* ---------- copying and filling ---------- */

  // Cells as they're copied: formulas by address, without what others fill.
  copy(a: Area, text: string, cut: boolean): Copied {
    const t = this.tab();
    const { lines, columns } = this.#grid.view;
    const cells: (Cell | null)[][] = [];
    const clear: CellAt[] = [];
    for (let line = a.top; line <= a.bottom; line++) {
      const r = lines[line]?.row;
      cells.push(
        columns.slice(a.left, a.right + 1).map((c) => {
          const v = r?.cells[c.id];
          if (v == null) return null;
          if (cut && !isSpill(v)) clear.push([r!.id, c.id, null]);
          return isSpill(v) ? v.value : isFormula(v) ? { ...v, formula: addressed(v.formula, t.id, this.#store.book) } : v;
        }),
      );
    }
    return { text, cells, tab: t.id, y: lines[a.top]?.y ?? 0, x: a.left, cut: cut ? t.id : null, clear };
  }
  // A block at a corner; one cell goes in all that's selected.
  paste(a: Area, what: { copied: Copied } | { rows: string[][] }): Area | null {
    const { lines } = this.#grid.view;
    const block = "copied" in what ? what.copied.cells : what.rows;
    const [h, w] = [block.length, Math.max(...block.map((r) => r.length))];
    if (!h || !w) return null;
    const times = (size: number, n: number) => (size % n === 0 ? size / n : 1);
    const [down, across] = [times(a.bottom - a.top + 1, h), times(a.right - a.left + 1, w)];
    const puts: Put[] = [];
    for (let i = 0; i < h * down; i++)
      for (let j = 0; j < w * across; j++) {
        const [line, x] = [a.top + i, a.left + j];
        if (x >= COLUMNS_MAX) continue;
        const v = block[i % h][j % w] ?? null;
        if ("copied" in what) {
          const y = lines[line]?.y ?? line;
          const { copied } = what;
          puts.push({ line, x, cell: v != null && isFormula(v as Cell) ? this.#moved(v as Formula, copied.cut ? 0 : y - (copied.y + (i % h)), copied.cut ? 0 : x - (copied.x + (j % w))) : (v as Cell | null) });
        } else puts.push({ line, x, text: (v as string | null) ?? "" });
      }
    if ("copied" in what && what.copied.cut) {
      // What's cut goes first, so a block that covers part of where it was stays whole.
      const { cut, clear } = what.copied;
      const room = this.#room(a.top + h - 1, a.left + w - 1);
      const gone = clear.filter(([r, c]) => rowsIn(this.#store.book, cut).some((x) => x.id === r && x.cells[c] != null));
      const edits: Edit[] = [...room.edits, ...(gone.length ? [{ kind: "writeCells" as const, tab: cut, cells: gone }] : []), { kind: "writeCells", tab: this.tab().id, cells: puts.map((p) => [room.row(p.line), room.columns[p.x].id, p.cell ?? null]) }];
      if (!this.#store.edit(edits)) return null;
    } else if (!this.put(puts)) return null;
    return { top: a.top, left: a.left, bottom: a.top + h * down - 1, right: a.left + w * across - 1 };
  }
  #moved(f: Formula, down: number, right: number): Cell {
    return { ...(f.format ? { format: f.format } : {}), formula: kept(shifted(f.formula, down, right), this.tab().id, this.#store.book), value: null };
  }
  // What's in `from` goes on through `to`, which holds it: numbers and dates that go up evenly go on so, formulas move,
  // and the rest is said again.
  fill(from: Area, to: Area, same = false): void {
    const t = this.tab();
    const { lines, columns } = this.#grid.view;
    const down = to.bottom > from.bottom || to.top < from.top;
    const n = down ? from.bottom - from.top + 1 : from.right - from.left + 1;
    const puts: Put[] = [];
    const each = down ? columns.slice(from.left, from.right + 1).map((_, i) => from.left + i) : Array.from({ length: from.bottom - from.top + 1 }, (_, i) => from.top + i);
    for (const k of each) {
      const at = (i: number): Cell | undefined => (down ? lines[i]?.row?.cells[columns[k].id] : lines[k]?.row?.cells[columns[i]?.id]);
      const first = down ? from.top : from.left;
      const line = Array.from({ length: n }, (_, i) => at(first + i));
      const step = same ? null : stepOf(line.map((c) => (c == null || isFormula(c) ? null : valueOf(c))));
      const [start, end] = down ? [to.top, to.bottom] : [to.left, to.right];
      for (let i = start; i <= end; i++) {
        if (i >= first && i < first + n) continue;
        const j = (((i - first) % n) + n) % n;
        const c = line[j];
        const place = down ? { line: i, x: k } : { line: k, x: i };
        if (c != null && isFormula(c)) puts.push({ ...place, cell: this.#moved({ ...c, formula: addressed(c.formula, t.id, this.#store.book) }, down ? (lines[i]?.y ?? i) - (lines[first + j]?.y ?? 0) : 0, down ? 0 : i - (first + j)) });
        else puts.push({ ...place, cell: step ? step(i - first) : c == null ? null : isSpill(c) ? c.value : c });
      }
    }
    this.put(puts);
  }

  /* ---------- rows and columns ---------- */

  #ids(a: Area): string[] {
    return this.#grid.view.lines.slice(a.top, a.bottom + 1).flatMap((l) => (l.row ? [l.row.id] : []));
  }
  insertRows(a: Area, above: boolean): void {
    const t = this.tab();
    const rows = this.#rows;
    const y = this.#grid.view.lines[above ? a.top : a.bottom]?.y ?? 0;
    const i = above ? y : y + 1;
    // Among the blank ones, there's nothing to put a row between.
    if (i > rows.length) return;
    const n = a.bottom - a.top + 1;
    const fresh = Array.from({ length: n }, () => ({ id: newId("r") }));
    if (this.#store.edit([{ kind: "insertRows", tab: t.id, after: rows[i - 1]?.id ?? null, rows: fresh }, ...this.#held(t, "rows", i, n)])) this.#grid.go(above ? a.top : a.bottom + 1, this.#grid.at.x);
  }
  // Rows put among the frozen ones are frozen too.
  #held(t: Tab, what: "rows", at: number, n: number): Edit[] {
    return t.frozen?.[what] && at < t.frozen[what] ? [{ kind: "setFrozen", tab: t.id, rows: t.frozen[what] + n }] : [];
  }
  deleteRows(a: Area): void {
    const t = this.tab();
    const rows = this.#ids(a);
    if (!rows.length) return;
    const held = this.#grid.view.lines.slice(a.top, a.bottom + 1).filter((l) => l.row && l.y < (t.frozen?.rows || 0)).length;
    this.#store.edit([{ kind: "deleteRows", tab: t.id, rows }, ...(held ? [{ kind: "setFrozen" as const, tab: t.id, rows: t.frozen!.rows! - held }] : [])]);
  }
  // Rows or columns dragged before another.
  drop(what: "row" | "letter", a: Area, to: number): void {
    const t = this.tab();
    if (what === "letter") {
      const columns = t.columns.slice(a.left, a.right + 1).map((c) => c.id);
      if (this.#store.edit([{ kind: "moveColumns", tab: t.id, columns, after: t.columns[to - 1]?.id ?? null }])) this.#grid.select({ line: 0, x: to > a.right ? to - columns.length : to, what: "letter" });
      return;
    }
    const rows = this.#ids(a);
    const after = this.#grid.view.lines.slice(0, to).findLast((l) => l.row)?.row?.id ?? null;
    if (rows.length && this.#store.edit([{ kind: "moveRows", tab: t.id, rows, after }])) this.#grid.select({ line: to > a.bottom ? to - rows.length : to, x: 0, what: "row" });
  }
  insertColumns(at: number, n = 1): void {
    const t = this.tab();
    this.#store.edit([{ kind: "insertColumns", tab: t.id, after: t.columns[at - 1]?.id ?? null, columns: Array.from({ length: n }, () => ({ id: newId("c") })) }]);
  }
  deleteColumns(a: Area): void {
    const t = this.tab();
    this.#store.edit([{ kind: "deleteColumns", tab: t.id, columns: t.columns.slice(a.left, a.right + 1).map((c) => c.id) }]);
  }
  setColumn(x: number, to: Extract<Edit, { kind: "setColumn" }>["to"], more: Edit[] = []): void {
    const t = this.tab();
    this.#store.edit([{ kind: "setColumn", tab: t.id, column: t.columns[x].id, to }, ...more]);
  }
  sort(x: number, down: boolean): void {
    const t = this.tab();
    const rows = this.#rows.filter((r, y) => !r.head && y >= (t.frozen?.rows || 0));
    const order = sortedBy(rows, t.columns[x].id, down, this.#store.book.shape.locale);
    if (order.some((id, i) => rows[i].id !== id)) this.#store.edit([{ kind: "orderRows", tab: t.id, rows: order }]);
  }
  // A header, down to a row: those rows stay in view, and sorting and filters leave them out. Or none.
  header(line: number): void {
    const t = this.tab();
    const row = this.#grid.view.lines[line]?.row;
    if (!row) return;
    const rows = this.#rows;
    if (row.head) {
      const heads = rows.filter((r) => r.head).map((r) => r.id);
      return void this.#store.edit([{ kind: "setHeader", tab: t.id, rows: heads, head: false }, { kind: "setFrozen", tab: t.id, rows: 0 }]);
    }
    const y = rows.indexOf(row);
    this.#store.edit([{ kind: "setHeader", tab: t.id, rows: rows.slice(0, y + 1).map((r) => r.id), head: true }, { kind: "setFrozen", tab: t.id, rows: y + 1 }]);
  }
}

/* ---------- a series ---------- */

const DAY = 86_400_000;
// How numbers or dates go on, when they do: the nth of them, counted from the first.
function stepOf(values: (Value | null)[]): ((n: number) => Cell) | null {
  const dates = values.every((v) => v != null && typeof v === "object" && !Array.isArray(v) && "date" in v);
  if (dates) {
    const days = values.map((v) => msFrom(v)! / DAY);
    const by = values.length > 1 ? days[1] - days[0] : 1;
    if (days.some((d, i) => i && d - days[i - 1] !== by)) return null;
    return (n) => ({ date: new Date((days[0] + by * n) * DAY).toISOString().slice(0, 10) });
  }
  if (values.length < 2 || !values.every((v) => typeof v === "number")) return null;
  const nums = values as number[];
  const by = nums[1] - nums[0];
  if (nums.some((v, i) => i && Math.abs(v - nums[i - 1] - by) > 1e-9 * Math.max(1, Math.abs(v)))) return null;
  return (n) => Number((nums[0] + by * n).toPrecision(15));
}

/* ---------- words between tabs ---------- */

// A block as other sheets copy one: cells between tabs, rows on lines, and one with either in quotation marks.
export function blockFrom(text: string): string[][] {
  const rows: string[][] = [[]];
  let i = 0;
  const s = text.replace(/\r\n?/g, "\n").replace(/\n$/, "");
  while (i <= s.length) {
    let cell = "";
    const quoted = s[i] === '"' ? /^"((?:[^"]|"")*)"(?=[\t\n]|$)/.exec(s.slice(i)) : null;
    if (quoted) {
      cell = quoted[1].replace(/""/g, '"');
      i += quoted[0].length;
    } else {
      const end = s.slice(i).search(/[\t\n]/);
      cell = end < 0 ? s.slice(i) : s.slice(i, i + end);
      i += cell.length;
    }
    rows.at(-1)!.push(cell);
    if (s[i] === "\n") rows.push([]);
    i++;
  }
  return rows;
}
