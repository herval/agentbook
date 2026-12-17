// What's put in the cells of a tab, by a person who types or pastes it, by an agent, or from a file: words as they read
// (./sheet-values.ts), formulas with the cells they name by id, and each column's format, as its first number asks for it.

import { cellProblem, isFormula, isObj, valueOf } from "./sheet.ts";
import type { Cell, Column, Person } from "./sheet.ts";
import { formatFrom, formatNumber, shownIn, typed } from "./sheet-values.ts";
import { rowsIn } from "./sheet-book.ts";
import type { Book } from "./sheet-book.ts";
import type { Edit } from "./sheet-edits.ts";
import { kept } from "./sheet-refs.ts";

// A formula as it's meant: its brackets closed.
export function closed(formula: string): string {
  const text = formula.replace(/"(?:[^"]|"")*"?/g, "");
  const open = (text.match(/\(/g) || []).length - (text.match(/\)/g) || []).length;
  return open > 0 ? formula + ")".repeat(open) : formula;
}
// What a format is about: a percentage, a currency by its sign, or neither.
const kindOf = (format: string | undefined): string => (/%/.test(format || "") ? "%" : (/[$€£¥₹₩₪₫₱฿]|R\$/.exec(format || "")?.[0] ?? ""));

export class Typed {
  #book: Book;
  #tab: string;
  #reads: string;
  #looks = new Map<string, string>(); // a column's format, as its first number asks for
  #numbers = new Map<string, boolean>(); // whether a column has numbers already
  #over: Set<string>;
  // `reads`: the locale whose numbers and dates the words are in. `over`: the rows written over, which don't say what
  // format a column has.
  constructor(book: Book, tab: string, reads = book.shape.locale, over: Iterable<string> = []) {
    this.#book = book;
    this.#tab = tab;
    this.#reads = reads;
    this.#over = new Set(over);
  }
  // Words, as they read in a column. In a header they're words.
  words(text: string, col: Column, head = false): Cell | null {
    if (head && !text.startsWith("=")) return text.replace(/^'/, "") || null;
    const { cell, format } = typed(text, col, this.#reads);
    if (cell && isFormula(cell)) return this.formula(cell.formula);
    return format && typeof cell === "number" ? this.#number(cell, format, col) : cell;
  }
  formula(said: string): Cell {
    return { formula: kept(closed(said), this.#tab, this.#book), value: null };
  }
  // How a number is said, $5 or 5%, is how its column shows numbers when it's the first one there, and how its own cell
  // does when the column shows them otherwise.
  #number(n: number, format: string, col: Column): Cell {
    const now = this.#looks.get(col.id) ?? col.format;
    if (now == null) {
      if (!this.#numbers.has(col.id)) this.#numbers.set(col.id, rowsIn(this.#book, this.#tab).some((r) => !this.#over.has(r.id) && !r.head && typeof valueOf(r.cells[col.id]) === "number"));
      if (!this.#numbers.get(col.id)) {
        this.#looks.set(col.id, format);
        return n;
      }
    } else if (kindOf(now) === kindOf(format) || !kindOf(format)) return n;
    return { number: n, shown: formatNumber(n, format, this.#book.shape.locale) };
  }
  // A value as JSON says it: what a read of cells gives, or words. Or what's wrong with it.
  value(v: unknown, col: Column, head = false): { cell: Cell | null } | { error: string } {
    if (v == null || v === "") return { cell: null };
    if (typeof v === "string") return { cell: this.words(v, col, head) };
    if (isObj(v)) {
      if ("spilledFrom" in v) return { error: `the formula in ${String(v.spilledFrom)} fills this cell: send null` };
      if (typeof v.formula === "string") return v.formula.startsWith("=") && v.formula.length <= 8192 ? { cell: this.formula(v.formula) } : { error: "a formula starts with = and has 8,192 characters at most" };
      if (typeof v.number === "number" && typeof v.shown === "string") {
        if (shownIn(v.number, { ...col, format: this.#looks.get(col.id) ?? col.format }, this.#book.shape.locale) === v.shown) return { cell: v.number };
        const format = formatFrom(v.number, v.shown, this.#book.shape.locale);
        return { cell: format ? this.#number(v.number, format, col) : { number: v.number, shown: v.shown } };
      }
      if ("error" in v) return { error: "an error is what a formula comes to: send the formula, or null" };
      if (typeof v.user === "string") return { cell: { user: v.user, name: String(v.name || "Someone") } };
    }
    const cell = (Array.isArray(v) ? v.map((p: Partial<Person>) => ({ user: p?.user, name: p?.name })) : v) as Cell;
    const wrong = cellProblem(cell);
    return wrong ? { error: wrong } : { cell };
  }
  // The columns whose format is the one their first number asked for.
  formats(): Edit[] {
    return [...this.#looks].map(([column, format]) => ({ kind: "setColumn", tab: this.#tab, column, to: { format } }));
  }
}
