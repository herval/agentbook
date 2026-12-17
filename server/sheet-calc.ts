// A Sheet's formulas, calculated: its cells in the engine (./sheet-engine.ts), and which of them come to something else once
// some have changed. One calculator is kept for a Sheet while people work in it (./api/sheets.ts).
//
// It says what changed, and writes nothing. A formula keeps the value it has, marked, when it uses a function nothing here
// knows; and a random number stays the one it was: both are in the engine as their values, so what goes by them does.

import { COLUMNS_MAX, TEXT_MAX, isFormula, isSpill, plainMarkdown, valueOf } from "../plugin/shared/sheet.ts";
import type { Cell, Formula, Value } from "../plugin/shared/sheet.ts";
import { rowsIn } from "../plugin/shared/sheet-book.ts";
import type { Book } from "../plugin/shared/sheet-book.ts";
import { addressed, functionsIn, refsIn } from "../plugin/shared/sheet-refs.ts";
import { CLOCKS, RANDOM, register } from "./sheet-functions.ts";
import type { Engine, Workbook } from "./sheet-engine.ts";

// The longest one calculation may take: the server answers nothing else meanwhile.
const LIMIT_MS = Number(process.env.AGENTBOOK_SHEET_CALC_MS) || 3000;
const OPEN = 1_048_576;
// A cell that comes to something else, by its place (from 0). One past the last row or column is of a formula that fills
// more cells than there are. Null: nothing now.
export interface Came {
  tab: string;
  y: number;
  x: number;
  cell: Cell | null;
}
export class TooSlow extends Error {}

const known = new Map<string, boolean>();
// Whether anything here has a function by this name: the engine says #NAME? for one it doesn't.
function knows(engine: Engine, name: string): boolean {
  let k = known.get(name);
  if (k == null) {
    const b = new engine({ maxEvalTimeMs: 200, enableChangelog: false });
    try {
      b.addSheet("S");
      register(b, engine.patterns, undefined);
      b.setFormula("S", 1, 1, `=${name}()`);
      b.evaluateAllWithDelta({ maxDeltaRecords: 10 });
      k = b.sheet("S").getValue(1, 1) !== "#NAME?";
    } catch {
      k = false;
    } finally {
      b.free();
    }
    if (known.size > 2000) known.clear();
    known.set(name, k);
  }
  return k;
}

/* ---------- dates ---------- */

// The engine says a number is a date only where DATE or a cell that holds one goes into a sum, an IF and the like. So a
// call that gives a date (one of these) goes to it as a date and that many days, DATE(1900,1,0) being day 0.
const DATED = /(?<![\p{L}\p{N}_.])(?:EDATE|EOMONTH|WORKDAY(?:\.INTL)?|TODAY|NOW|TO_DATE|EPOCHTODATE)\s*\(/iuy;
export function withDates(formula: string): string {
  let out = "";
  const ends: number[] = []; // how deep each wrapped call is
  let deep = 0;
  for (let i = 0; i < formula.length; i++) {
    const c = formula[i];
    if (c === '"' || c === "'") {
      const to = formula.indexOf(c, i + 1);
      out += formula.slice(i, to < 0 ? undefined : to + 1);
      if (to < 0) break;
      i = to;
      continue;
    }
    DATED.lastIndex = i;
    const m = DATED.exec(formula);
    if (m) {
      out += `(DATE(1900,1,0)+${m[0]}`;
      ends.push(deep++);
      i += m[0].length - 1;
      continue;
    }
    out += c;
    if (c === "(") deep++;
    if (c === ")" && --deep === ends.at(-1)) {
      ends.pop();
      out += ")";
    }
  }
  return out;
}
// And one that gives back a cell of those it's given, as a lookup does, gives its days alone: a date, where one of the
// columns it names holds that date.
const GIVES_A_CELL = /^=\s*(?:(?:INDEX|VLOOKUP|HLOOKUP|XLOOKUP|LOOKUP|MIN|MAX|MINIFS|MAXIFS|LARGE|SMALL|MODE|MEDIAN|FILTER|SORT|SORTBY|SORTN|UNIQUE|TAKE|DROP|CHOOSE|CHOOSEROWS|CHOOSECOLS|TRANSPOSE|VSTACK|HSTACK|TOCOL|TOROW|FLATTEN|ARRAYFORMULA|ARRAY_CONSTRAIN|IF|IFS|IFERROR|IFNA|SWITCH|LET)\s*\(|[^"(]*$)/i;

const DAY = 86_400_000;
const utc = (s: string) => new Date(`${s}${s.includes("T") ? "" : "T00:00:00"}Z`);
// What a cell is to the engine.
function given(c: Cell | null | undefined): unknown {
  const v = valueOf(c);
  if (v == null || typeof v === "number" || typeof v === "boolean") return v ?? null;
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((p) => p.name).join(", ");
  if ("number" in v) return v.number;
  if ("markdown" in v) return plainMarkdown(v.markdown);
  if ("date" in v) return utc(v.date);
  if ("dateTime" in v) return utc(v.dateTime.length === 16 ? `${v.dateTime}:00` : v.dateTime);
  if ("time" in v) return (utc(`1970-01-01T${v.time.length === 5 ? `${v.time}:00` : v.time}`).getTime() / DAY) % 1;
  if ("error" in v) return { type: "Error", value: /^#(N\/A|VALUE!|REF!|DIV\/0!|NUM!|NAME\?|NULL!)$/.test(v.error) ? v.error : "#VALUE!" };
  return v.name;
}

export class Calc {
  #b: Workbook;
  #engine: Engine;
  // The dates in a column, by "tab column", as the engine has them after its last run.
  #dates = new Map<string, Set<number>>();
  // The sheets of the workbook it holds, by their tabs' ids.
  #names = new Map<string, string>();
  // For each formula that fills other cells, "tab y x", those cells.
  #fills = new Map<string, [y: number, x: number][]>();
  // Whether a formula goes by the clock, and when it was last calculated.
  clock = false;
  at = 0;

  constructor(engine: Engine, book: Book) {
    this.#engine = engine;
    this.#b = new engine({ maxEvalTimeMs: LIMIT_MS, cycleDetection: "runtime", enableChangelog: false });
    register(this.#b, engine.patterns, book.shape.timeZone);
    for (const t of book.shape.tabs) {
      // A workbook of the engine's starts with a "Sheet1", which can't be taken out: a tab of that name, in any letters, is it.
      const name = /^sheet1$/i.test(t.name) ? "Sheet1" : t.name;
      this.#names.set(t.id, name);
      this.#b.addSheet(name);
    }
  }
  free(): void {
    for (const h of this.#handles.values()) h.free();
    this.#b.free();
  }
  #handles = new Map<string, ReturnType<Workbook["sheet"]>>();
  #sheet(name: string) {
    let h = this.#handles.get(name);
    if (!h) this.#handles.set(name, (h = this.#b.sheet(name)));
    return h;
  }

  // Every cell, for the first time. A formula that was only just written has no value yet.
  load(book: Book): Came[] {
    const formulas: [tab: string, y: number, x: number][] = [];
    const stay = new Set<string>(); // formulas that are in as their values
    for (const t of book.shape.tabs) {
      const rows = rowsIn(book, t.id);
      const name = this.#names.get(t.id)!;
      const held: [y: number, x: number, f: Formula][] = [];
      const values = rows.map((r, y) =>
        t.columns.map((c, x) => {
          const cell = r.cells[c.id];
          if (cell == null || typeof cell !== "object") return cell ?? null;
          if (isSpill(cell)) return null;
          if (!isFormula(cell)) return given(cell);
          if (this.#stays(cell)) {
            stay.add(`${t.id} ${y} ${x}`);
            return given(cell);
          }
          held.push([y, x, cell]);
          return null;
        }),
      );
      for (let y = 0; y < values.length; y += 5000) this.#b.setValues(name, y + 1, 1, values.slice(y, y + 5000));
      for (const [y, x, f] of held) {
        this.#formula(name, y, x, addressed(f.formula, t.id, book, OPEN));
        formulas.push([t.id, y, x]);
      }
    }
    // What fills from a formula that stays, stays.
    for (const t of book.shape.tabs)
      rowsIn(book, t.id).forEach((r, y) =>
        t.columns.forEach((c, x) => {
          const cell = r.cells[c.id];
          if (!isSpill(cell)) return;
          const from = this.#from(book, t.id, cell.spill);
          if (from && stay.has(`${t.id} ${from[0]} ${from[1]}`)) this.#b.setValue(this.#names.get(t.id)!, y + 1, x + 1, given(cell));
          else formulas.push([t.id, y, x]);
        }),
      );
    this.#run();
    const out = new Map<string, Came>();
    for (const [tab, y, x] of formulas) this.#look(book, tab, y, x, out);
    for (const k of stay) {
      const [tab, y, x] = k.split(" ");
      const t = book.shape.tabs.find((z) => z.id === tab)!;
      const cell = rowsIn(book, tab)[+y].cells[t.columns[+x].id] as Formula;
      const lacks = this.#lacks(cell);
      if (!!cell.kept !== lacks) out.set(k, { tab, y: +y, x: +x, cell: lacks ? { ...cell, kept: true } : came(cell, cell.value) });
    }
    return [...out.values()];
  }
  // Some cells, as they are in `book` now, with its rows and columns where they were.
  set(book: Book, cells: { tab: string; y: number; x: number }[]): Came[] {
    const out = new Map<string, Came>();
    const look: [string, number, number][] = [];
    for (const { tab, y, x } of cells) {
      const t = book.shape.tabs.find((z) => z.id === tab);
      const name = this.#names.get(tab);
      if (!t || name == null) continue;
      const cell = rowsIn(book, tab)[y]?.cells[t.columns[x]?.id];
      // What it filled is looked at again: that isn't among what the engine says changed.
      for (const [fy, fx] of this.#fills.get(`${tab} ${y} ${x}`) || []) look.push([tab, fy, fx]);
      this.#fills.delete(`${tab} ${y} ${x}`);
      if (isFormula(cell) && !this.#stays(cell)) {
        this.#formula(name, y, x, addressed(cell.formula, tab, book, OPEN));
        look.push([tab, y, x]);
      } else this.#b.setValue(name, y + 1, x + 1, isSpill(cell) ? null : given(cell));
    }
    const ids = new Map([...this.#names].map(([id, n]) => [n, id]));
    for (const r of this.#run()) {
      const tab = ids.get(r.sheet)!;
      for (let y = r.startRow - 1; y < r.endRow; y++) for (let x = r.startColumn - 1; x < r.endColumn; x++) look.push([tab, y, x]);
    }
    for (const [tab, y, x] of look) this.#look(book, tab, y, x, out);
    return [...out.values()];
  }
  // Again, for what goes by the clock.
  again(book: Book): Came[] {
    return this.set(book, []);
  }

  #formula(sheet: string, y: number, x: number, formula: string): void {
    if (functionsIn(formula).some((f) => CLOCKS.includes(f))) this.clock = true;
    try {
      this.#b.setFormula(sheet, y + 1, x + 1, withDates(formula));
    } catch {
      this.#b.setValue(sheet, y + 1, x + 1, { type: "Error", value: "#VALUE!" });
    }
  }
  #lacks(f: Formula): boolean {
    return functionsIn(f.formula).some((n) => !knows(this.#engine, n));
  }
  // Whether a formula is in as the value it has.
  #stays(f: Formula): boolean {
    if (f.value == null || (typeof f.value === "object" && "error" in f.value && f.value.error === "#NAME?")) return false;
    const names = functionsIn(f.formula);
    return names.some((n) => RANDOM.includes(n)) || names.some((n) => !knows(this.#engine, n));
  }
  #run() {
    this.#dates.clear();
    this.at = Date.now();
    try {
      const d = this.#b.evaluateAllWithDelta({ maxDeltaRecords: 200_000 });
      return d.changed;
    } catch (e) {
      throw new TooSlow((e as Error).message);
    }
  }
  #from(book: Book, tab: string, spill: string): [number, number] | null {
    const m = /^([A-Z]+)(\d+)$/.exec(addressed(spill, tab, book));
    return m ? [Number(m[2]) - 1, [...m[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1] : null;
  }
  // What a cell comes to now, into `out` if that isn't what it has.
  #look(book: Book, tab: string, y: number, x: number, out: Map<string, Came>): void {
    const k = `${tab} ${y} ${x}`;
    if (out.has(k)) return;
    const name = this.#names.get(tab)!;
    const t = book.shape.tabs.find((z) => z.id === tab)!;
    const had = rowsIn(book, tab)[y]?.cells[t.columns[x]?.id];
    if (had != null && !isFormula(had) && !isSpill(had)) return;
    const { cell } = this.#b.inspectCell({ sheet: name, row: y + 1, column: x + 1 });
    if (isFormula(had)) {
      if (cell.formula == null) return; // in as its value
      const value = this.#value(book, tab, y, x, cell.value, had.formula);
      const was = this.#fills.get(k) || [];
      if (cell.spill?.role === "anchor") {
        const e = cell.spill.extent;
        const now: [number, number][] = [];
        for (let fy = e.startRow - 1; fy < e.endRow; fy++) for (let fx = e.startColumn - 1; fx < e.endColumn; fx++) if (fy !== y || fx !== x) now.push([fy, fx]);
        this.#fills.set(k, now);
        for (const [fy, fx] of now) this.#look(book, tab, fy, fx, out);
      } else this.#fills.delete(k);
      for (const [fy, fx] of was) this.#look(book, tab, fy, fx, out);
      if (had.kept || JSON.stringify(value) !== JSON.stringify(had.value ?? null)) out.set(k, { tab, y, x, cell: came(had, value) });
      return;
    }
    if (cell.spill?.role === "member") {
      const a = cell.spill.anchor;
      const spill = `«${t.columns[a.column - 1]?.id ?? `#${a.column}`}.${rowsIn(book, tab)[a.row - 1]?.id ?? `#${a.row}`}»`;
      // A cell that's blank there shows as one here.
      const from = rowsIn(book, tab)[a.row - 1]?.cells[t.columns[a.column - 1]?.id];
      const value = this.#value(book, tab, y, x, cell.value, isFormula(from) ? from.formula : "");
      const now: Cell | null = value == null ? null : { spill, value };
      if (JSON.stringify(now) !== JSON.stringify(had ?? null)) out.set(k, { tab, y, x, cell: now });
    } else if (had != null) out.set(k, { tab, y, x, cell: null });
  }
  // Whether what a formula gives is one of the dates in the columns it names.
  #isDate(book: Book, tab: string, formula: string, n: number): boolean {
    if (n < 1 || n > 2_958_465 || !GIVES_A_CELL.test(formula)) return false;
    for (const { tab: named, area } of refsIn(addressed(formula, tab, book))) {
      const t = named == null ? book.shape.tabs.find((z) => z.id === tab)! : book.shape.tabs.find((z) => z.name.toLowerCase() === named.toLowerCase());
      if (!t) continue;
      for (let x = area.left; x <= Math.min(area.right, t.columns.length - 1, COLUMNS_MAX); x++) {
        const k = `${t.id} ${x}`;
        let dates = this.#dates.get(k);
        if (!dates) {
          dates = new Set();
          const last = rowsIn(book, t.id).length;
          if (last) for (const [v] of this.#sheet(this.#names.get(t.id)!).readRange(1, x + 1, last, x + 1)) if (v instanceof Date) dates.add(Math.round(v.getTime() / 1000) / 86_400 + 25_569);
          this.#dates.set(k, dates);
        }
        if (dates.has(n)) return true;
      }
    }
    return false;
  }
  // `formula`: the one that gives it, as it's kept.
  #value(book: Book, tab: string, y: number, x: number, inspected: unknown, formula: string): Value | null {
    if (inspected && typeof inspected === "object" && "code" in inspected) return { error: String(inspected.code) };
    let v = this.#sheet(this.#names.get(tab)!).getValue(y + 1, x + 1);
    if (v == null) return null;
    if (typeof v === "number" && this.#isDate(book, tab, formula, v)) v = new Date((v - 25_569) * DAY);
    if (typeof v === "number") return Number.isFinite(v) ? v : { error: "#NUM!" };
    if (typeof v === "boolean") return v;
    if (v instanceof Date) {
      if (Number.isNaN(v.getTime())) return { error: "#NUM!" };
      const s = new Date(Math.round(v.getTime() / 1000) * 1000).toISOString().slice(0, 19);
      if (!/^\d{4}-/.test(s)) return { error: "#NUM!" };
      return s.endsWith("T00:00:00") ? { date: s.slice(0, 10) } : { dateTime: s };
    }
    const s = String(v);
    // A time alone comes as words, where what the engine holds is none.
    if (/^\d\d:\d\d:\d\d/.test(s) && typeof inspected !== "string") return { time: s.slice(0, 8) };
    return s ? s.slice(0, TEXT_MAX) : null;
  }
}
// A formula with what it comes to.
const came = (f: Formula, value: Value | null): Formula => ({ formula: f.formula, value, ...(f.format ? { format: f.format } : {}) });
// Whether any of a workbook's cells is a formula.
export const hasFormulas = (book: Book): boolean => book.shape.tabs.some((t) => rowsIn(book, t.id).some((r) => Object.values(r.cells).some((c) => isFormula(c))));
