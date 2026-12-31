// The cells a formula names. People and agents write addresses, =SUM(B2:B9); a Sheet keeps the ids of the columns and
// rows those were, =SUM(«b.r2:b.r9»), so inserting a row, or moving one, rewrites no formula: the addresses are worked
// out again from where everything is. (./sheet.ts has the rest of the format.)
//
//   «b.r2»   one cell          «$b.$r2»   with its $s          «t2!b.r2»   on another tab
//   «b.r2:b.r9»   a range      «b:b»   whole columns           «.r2:.r9»   whole rows     «b.r2:b»   from r2 down
//   «b.#40»   row 40, a blank one past the last (columns the same): there's no id to keep yet
//   ««   the sign itself, in a text
//
// No Node and no DOM here: a browser reads the formulas of an Excel file too (./xlsx-in.ts).

import { COLUMNS_MAX, columnAt, letters } from "./sheet.ts";
import type { Area, Shape, SheetRow } from "./sheet.ts";

// One corner of what's named: its column and row from 0, null for a whole row or column, and whether each has its $.
export interface End {
  col: number | null;
  row: number | null;
  colHeld: boolean;
  rowHeld: boolean;
}
// What a formula names: a tab by its name (null: its own), a cell, or a range to `b`.
export interface Ref {
  tab: string | null;
  a: End;
  b: End | null;
}
export type Piece = string | Ref;
// A workbook, as far as places go (./sheet-book.ts).
export interface Places {
  shape: Shape;
  rows: Map<string, SheetRow[]>;
}

/* ---------- addresses ---------- */

const TAB = String.raw`('(?:[^']|'')+'!|[\p{L}_][\p{L}\p{N}_.]*!)?`;
const CELL = String.raw`(\$?)([A-Za-z]{1,3})(\$?)([1-9]\d{0,6})`;
const REF = new RegExp(String.raw`${TAB}(?:${CELL}(?::(\$?)([A-Za-z]{1,3})(?:(\$?)([1-9]\d{0,6}))?)?|(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})|(\$?)([1-9]\d{0,6}):(\$?)([1-9]\d{0,6}))(?![\p{L}\p{N}_(.!$])`, "uy");
const WORD = /[\p{L}\p{N}_.$]+/uy;
const end = (colHeld: string, col: string | undefined, rowHeld: string, row: string | undefined): End => ({ col: col ? columnAt(col) : null, row: row ? Number(row) - 1 : null, colHeld: colHeld === "$", rowHeld: rowHeld === "$" });

// A formula in its pieces: its text, and what it names. Words in quotation marks stay text. `at`: where each starts.
export function piecesOf(formula: string): { piece: Piece; at: number; to: number }[] {
  const out: { piece: Piece; at: number; to: number }[] = [];
  let from = 0;
  let i = 0;
  const text = (to: number) => void (to > from && out.push({ piece: formula.slice(from, to), at: from, to }));
  const past = (close: string) => {
    for (i++; i < formula.length; i++)
      if (formula[i] === close) {
        if (formula[i + 1] !== close || close === "]") break;
        i++;
      }
    i++;
  };
  while (i < formula.length) {
    const c = formula[i];
    if (c === '"') {
      past('"');
      continue;
    }
    if (c === "[") {
      past("]");
      continue;
    }
    REF.lastIndex = i;
    const m = REF.exec(formula);
    if (m) {
      const tab = m[1] ? (m[1].startsWith("'") ? m[1].slice(1, -2).replace(/''/g, "'") : m[1].slice(0, -1)) : null;
      const ref: Ref = m[3] ? { tab, a: end(m[2], m[3], m[4], m[5]), b: m[7] ? end(m[6], m[7], m[8] || "", m[9]) : null } : m[11] ? { tab, a: end(m[10], m[11], "", undefined), b: end(m[12], m[13], "", undefined) } : { tab, a: end("", undefined, m[14], m[15]), b: end("", undefined, m[16], m[17]) };
      const cols = [ref.a.col, ref.b?.col].filter((x) => x != null);
      if (cols.every((x) => x! < COLUMNS_MAX)) {
        text(i);
        from = i = i + m[0].length;
        out.push({ piece: ref, at: m.index, to: i });
        continue;
      }
    }
    if (c === "'") {
      past("'");
      continue;
    }
    WORD.lastIndex = i;
    i += WORD.exec(formula)?.[0].length || 1;
  }
  text(formula.length);
  return out;
}
const quoted = (name: string): string => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) && !/^(true|false|r|c|r\d*c\d*)$/i.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
const endSaid = (e: End): string => `${e.col == null ? "" : `${e.colHeld ? "$" : ""}${letters(e.col)}`}${e.row == null ? "" : `${e.rowHeld ? "$" : ""}${e.row + 1}`}`;
export const refSaid = (r: Ref): string => `${r.tab == null ? "" : `${quoted(r.tab)}!`}${endSaid(r.a)}${r.b ? `:${endSaid(r.b)}` : ""}`;
const LOST = "#REF!";

/* ---------- ids ---------- */

const indexes = new WeakMap<readonly SheetRow[], Map<string, number>>();
// Where each row of a tab is, by its id.
export function indexOf(rows: readonly SheetRow[]): Map<string, number> {
  let m = indexes.get(rows);
  if (!m) indexes.set(rows, (m = new Map(rows.map((r, i) => [r.id, i]))));
  return m;
}
const tabId = (book: Places, name: string | null, own: string): string | null => (name == null ? own : (book.shape.tabs.find((t) => t.name.toLowerCase() === name.toLowerCase())?.id ?? null));

// A formula as it's typed on a tab (`own`, by its id), as it's kept.
export function kept(formula: string, own: string, book: Places): string {
  if (!formula.startsWith("=")) return formula;
  return piecesOf(formula)
    .map(({ piece: p, at, to }) => {
      if (typeof p === "string") return p.replace(/«/g, "««");
      const id = tabId(book, p.tab, own);
      // A tab there isn't: as it's written, which comes to #REF!.
      if (id == null) return formula.slice(at, to).replace(/«/g, "««");
      const tab = book.shape.tabs.find((t) => t.id === id)!;
      const rows = book.rows.get(id) || [];
      const e = (x: End) => `${x.col == null ? "" : `${x.colHeld ? "$" : ""}${tab.columns[x.col]?.id ?? `#${x.col + 1}`}`}${x.row == null ? "" : `.${x.rowHeld ? "$" : ""}${rows[x.row]?.id ?? `#${x.row + 1}`}`}`;
      // Its corners the right way round, so what's between them is.
      let { a, b } = p;
      if (b && a.row != null && b.row != null && a.row > b.row) [a, b] = [{ ...a, row: b.row, rowHeld: b.rowHeld }, { ...b, row: a.row, rowHeld: a.rowHeld }];
      if (b && a.col != null && b.col != null && a.col > b.col) [a, b] = [{ ...a, col: b.col, colHeld: b.colHeld }, { ...b, col: a.col, colHeld: a.colHeld }];
      return `«${p.tab == null ? "" : `${id}!`}${e(a)}${b ? `:${e(b)}` : ""}»`;
    })
    .join("");
}

interface Kept {
  tab: string | null;
  a: { col: string; colHeld: boolean; row: string; rowHeld: boolean };
  b: Kept["a"] | null;
}
const IDS = /««|«(?:([\w-]+)!)?(\$?)([\w#-]*)(?:\.(\$?)([\w#-]+))?(?::(\$?)([\w#-]*)(?:\.(\$?)([\w#-]+))?)?»/g;
const idsIn = (m: RegExpExecArray | RegExpMatchArray): Kept => ({
  tab: m[1] ?? null,
  a: { col: m[3], colHeld: !!m[2], row: m[5] || "", rowHeld: !!m[4] },
  b: m[0].includes(":") ? { col: m[7] || "", colHeld: !!m[6], row: m[9] || "", rowHeld: !!m[8] } : null,
});
const idsSaid = (k: Kept): string => {
  const e = (x: Kept["a"]) => `${x.colHeld ? "$" : ""}${x.col}${x.row ? `.${x.rowHeld ? "$" : ""}${x.row}` : ""}`;
  return `«${k.tab ? `${k.tab}!` : ""}${e(k.a)}${k.b ? `:${e(k.b)}` : ""}»`;
};
export const hasIds = (formula: string): boolean => formula.includes("«");

// A kept formula with addresses, as things are in `book`: what's shown, and typed over. `open`: what a range with no end
// (B2:B) is given for one, for an engine that has none.
export function addressed(formula: string, own: string, book: Places, open?: number): string {
  if (!hasIds(formula)) return formula;
  return formula.replace(IDS, (...m) => {
    if (m[0] === "««") return "«";
    const k = idsIn(m as unknown as RegExpMatchArray);
    const tab = book.shape.tabs.find((t) => t.id === (k.tab ?? own));
    if (!tab) return LOST;
    const at = indexOf(book.rows.get(tab.id) || []);
    let lost = false;
    const e = (x: Kept["a"]): End => {
      const col = !x.col ? null : x.col.startsWith("#") ? Number(x.col.slice(1)) - 1 : tab.columns.findIndex((c) => c.id === x.col);
      const row = !x.row ? null : x.row.startsWith("#") ? Number(x.row.slice(1)) - 1 : (at.get(x.row) ?? -1);
      if (col === -1 || row === -1) lost = true;
      return { col, row, colHeld: x.colHeld, rowHeld: x.rowHeld };
    };
    const a = e(k.a);
    const b = k.b && e(k.b);
    if (lost) return LOST;
    if (open && b) {
      if (a.col != null && a.row == null) a.row = 0;
      if (b.col != null && b.row == null) b.row = open - 1;
    }
    return refSaid({ tab: k.tab == null ? null : tab.name, a, b });
  });
}

// Rows and columns of a tab that were moved, by their ids.
export interface Moved {
  tab: string;
  rows?: Set<string>;
  columns?: Set<string>;
}
type Ends = (first: number, last: number) => [string, string] | null;
const besides = new WeakMap<Set<string>, { was: readonly { id: string }[]; now: readonly { id: string }[]; of: Ends }>();
// The ends of a range that some of `ids` were moved in, or right beside what's left of it, as somebody puts a table's rows in
// another order: all of its cells are side by side still, but for new ones. Null: they aren't, or either none or all of them
// were moved. (The page's editor has the same rule: @open-relics/react's refs.ts.)
function besideIn(was: readonly { id: string }[], now: readonly { id: string }[], ids: Set<string>): Ends {
  const known = besides.get(ids);
  if (known?.was === was && known.now === now) return known.of;
  const before = new Map(was.map((x, i) => [x.id, i]));
  const both = now.filter((x) => before.has(x.id));
  const at = new Map(both.map((x, i) => [x.id, i]));
  const moved = [...ids].filter((id) => at.has(id)).map((id) => before.get(id)!);
  const count = [0]; // of those that are there still, before each
  for (const { id } of was) count.push(count.at(-1)! + (at.has(id) ? 1 : 0));
  const of: Ends = (a, b) => {
    const its = moved.filter((i) => i >= a && i <= b);
    if (!its.length) return null;
    // The others are in the order that they were in.
    const stays = (i: number) => at.has(was[i].id) && !ids.has(was[i].id);
    let [first, last] = [a, b];
    while (first <= b && !stays(first)) first++;
    if (first > b) return null;
    while (!stays(last)) last--;
    let [top, bottom] = [Infinity, -1];
    for (const i of [...its, first, last]) {
      const place = at.get(was[i].id)!;
      [top, bottom] = [Math.min(top, place), Math.max(bottom, place)];
    }
    return bottom - top === count[b + 1] - count[a] - 1 ? [both[top].id, both[bottom].id] : null;
  };
  besides.set(ids, { was, now, of });
  return of;
}

// A formula whose rows, columns or tabs aren't all where they were: a range whose end was deleted, or was moved away
// (`moved`), ends at what's left of it, and one with nothing left is #REF!. Null when nothing changes. `cell`: the one the
// formula is in.
export function mended(formula: string, own: string, was: Places, now: Places, moved?: Moved, cell?: { row: string; column: string }): string | null {
  if (!hasIds(formula)) return null;
  const out = formula.replace(IDS, (...m) => {
    if (m[0] === "««") return m[0];
    const k = idsIn(m as unknown as RegExpMatchArray);
    const id = k.tab ?? own;
    const tab = now.shape.tabs.find((t) => t.id === id);
    const before = was.shape.tabs.find((t) => t.id === id);
    if (!tab || !before) return LOST;
    const rows = was.rows.get(id) || [];
    const cols = before.columns;
    const at = indexOf(rows);
    const still = indexOf(now.rows.get(id) || []);
    const hasRow = (r: string) => !r || r.startsWith("#") || still.has(r);
    const hasCol = (c: string) => !c || c.startsWith("#") || tab.columns.some((x) => x.id === c);
    const away = (r: string) => moved?.tab === id && !!moved.rows?.has(r);
    const gone = (c: string) => !hasCol(c) || (moved?.tab === id && !!moved.columns?.has(c));
    if (!k.b) return hasRow(k.a.row) && hasCol(k.a.col) ? m[0] : LOST;
    const { a, b } = { a: { ...k.a }, b: { ...k.b } };
    // Its first and its last, along one of the two.
    const isBlank = (x: string) => !x || x.startsWith("#");
    const place = (x: string, x1: string): [number, number] => [isBlank(x) ? 0 : (at.get(x) ?? -1), isBlank(x1) ? rows.length - 1 : (at.get(x1) ?? -1)];
    const across = (x: string, x1: string): [number, number] => [isBlank(x) ? 0 : cols.findIndex((c) => c.id === x), isBlank(x1) ? cols.length - 1 : cols.findIndex((c) => c.id === x1)];
    const isIn = (i: number, [from, to]: [number, number]) => i >= from && i <= to;
    // A formula that came among the cells it names is out of them again once it's moved right beside them.
    const isOwn = () => !!cell && id === own && isIn(at.get(cell.row) ?? -1, place(a.row, b.row)) && isIn(cols.findIndex((c) => c.id === cell.column), across(a.col, b.col));
    const beside = (ids: Set<string> | undefined, had: readonly { id: string }[], has: readonly { id: string }[], [from, to]: [number, number]) => (ids && moved?.tab === id && from >= 0 && to >= from && !isOwn() ? besideIn(had, has, ids)(from, to) : null);
    const sideways = a.col ? beside(moved?.columns, cols, tab.columns, across(a.col, b.col)) : null;
    const down = a.row ? beside(moved?.rows, rows, now.rows.get(id) || [], place(a.row, b.row)) : null;
    if (sideways) {
      if (!isBlank(a.col)) a.col = sideways[0];
      if (!isBlank(b.col)) b.col = sideways[1];
    } else if (a.col && (gone(a.col) || gone(b.col)) && a.col !== b.col) {
      const [from, to] = across(a.col, b.col);
      const left = cols.slice(from, to + 1).filter((c) => !gone(c.id)).map((c) => c.id);
      // Moved whole: still the same ones, and none past the last.
      if (!left.length && hasCol(a.col) && hasCol(b.col)) b.col = cols[to]?.id ?? b.col;
      else {
        if (!left.length && b.col.startsWith("#")) left.push(`#${cols.length + 1}`);
        if (!left.length) return LOST;
        if (gone(a.col)) a.col = left[0];
        if (gone(b.col)) b.col = left.at(-1)!;
      }
    } else if (!hasCol(a.col) || !hasCol(b.col)) return LOST;
    if (down) {
      if (!isBlank(a.row)) a.row = down[0];
      if (!isBlank(b.row)) b.row = down[1];
    } else if (a.row !== b.row && (!hasRow(a.row) || !hasRow(b.row) || away(a.row) || away(b.row))) {
      const [from, to] = place(a.row, b.row);
      let first = "";
      let last = "";
      for (let y = Math.max(0, from); y <= to; y++) {
        const r = rows[y].id;
        if (!still.has(r) || away(r)) continue;
        first ||= r;
        last = r;
      }
      if (!first && hasRow(a.row) && hasRow(b.row)) [a.row, b.row] = [isBlank(a.row) ? rows[from].id : a.row, isBlank(b.row) ? rows[to].id : b.row];
      else {
        // Only blank ones past the last are left, or those to come.
        if (!first && isBlank(b.row)) first = `#${rows.length + 1}`;
        if (!first) return LOST;
        if (!hasRow(a.row) || away(a.row)) a.row = first;
        if (!hasRow(b.row) || away(b.row)) b.row = last || first;
      }
    } else if (!hasRow(a.row) || !hasRow(b.row)) return LOST;
    return idsSaid({ tab: k.tab, a, b });
  });
  return out === formula ? null : out;
}

// A formula that names blank rows or columns past the last one, once `rows` and `columns` more are before them on `tab`
// (fewer: below 0): they're where they were among the blank ones, and have an id where there's a row now.
export function placed(formula: string, own: string, now: Places, tab: string, rows: number, columns: number): string {
  if (!formula.includes("#")) return formula;
  const t = now.shape.tabs.find((x) => x.id === tab);
  const list = now.rows.get(tab) || [];
  return formula.replace(IDS, (...m) => {
    if (m[0] === "««") return m[0];
    const k = idsIn(m as unknown as RegExpMatchArray);
    if ((k.tab ?? own) !== tab || !t) return m[0];
    const e = (x: Kept["a"]): Kept["a"] => {
      const row = x.row.startsWith("#") ? Number(x.row.slice(1)) + rows : 0;
      const col = x.col.startsWith("#") ? Number(x.col.slice(1)) + columns : 0;
      return { ...x, ...(row ? { row: list[row - 1]?.id ?? `#${row}` } : {}), ...(col ? { col: t.columns[col - 1]?.id ?? `#${col}` } : {}) };
    };
    return idsSaid({ tab: k.tab, a: e(k.a), b: k.b && e(k.b) });
  });
}

/* ---------- a formula somewhere else ---------- */

// A formula copied `down` rows and `right` columns from where it was typed: what has no $ moves with it.
export function shifted(formula: string, down: number, right: number): string {
  if (!formula.startsWith("=") || (!down && !right)) return formula;
  return piecesOf(formula)
    .map(({ piece: p }) => {
      if (typeof p === "string") return p;
      let lost = false;
      const e = (x: End): End => {
        const col = x.col == null || x.colHeld ? x.col : x.col + right;
        const row = x.row == null || x.rowHeld ? x.row : x.row + down;
        if ((col ?? 0) < 0 || (row ?? 0) < 0 || (col ?? 0) >= COLUMNS_MAX) lost = true;
        return { ...x, col, row };
      };
      const r: Ref = { tab: p.tab, a: e(p.a), b: p.b && e(p.b) };
      return lost ? LOST : refSaid(r);
    })
    .join("");
}
// The ranges a formula goes through cell by cell, A2:A9 in =A2:A9*2 or in =LEN(A2:A9), by where they start in it, so that it
// comes to several values. In a formula of its own (not an array's) Excel reads one cell of such a range: the one in the
// formula's row, or its column.
const EACH = new Set("ABS ACOS ACOSH ASIN ASINH ATAN ATAN2 ATANH CEILING CHAR CLEAN CODE COMBIN COS COSH DATE DATEVALUE DAY DEGREES EVEN EXACT EXP FACT FIND FIXED FLOOR HOUR IF IFERROR IFNA INT ISBLANK ISERR ISERROR ISLOGICAL ISNA ISNONTEXT ISNUMBER ISTEXT LEFT LEN LN LOG LOG10 LOWER MID MINUTE MOD MONTH NOT ODD POWER PROPER QUOTIENT RADIANS REPLACE REPT RIGHT ROUND ROUNDDOWN ROUNDUP SEARCH SECOND SIGN SIN SINGLE SINH SQRT SUBSTITUTE TAN TANH TEXT TIME TRIM TRUNC UPPER VALUE WEEKDAY YEAR".split(" "));
const EACH_AT: Record<string, number> = { VLOOKUP: 0, HLOOKUP: 0, MATCH: 0, XLOOKUP: 0, SUMIF: 1, COUNTIF: 1, AVERAGEIF: 1 };
// These take whole ranges, whatever's done to them.
const WHOLE = new Set("AGGREGATE ARRAYFORMULA FILTER FREQUENCY INDEX LOOKUP MDETERM MINVERSE MMULT SORT SORTBY SUMPRODUCT UNIQUE".split(" "));
export function eachIn(formula: string): Set<number> {
  const out = new Set<number>();
  const pieces = piecesOf(formula);
  const within: { name: string; at: number }[] = [];
  const op = (i: number, where: RegExp) => ((p) => typeof p === "string" && where.test(p))(pieces[i]?.piece);
  pieces.forEach(({ piece: p, at }, i) => {
    if (typeof p === "string") {
      for (const [c, name] of p.replace(/"(?:[^"]|"")*"/g, '""').matchAll(/([\p{L}_][\p{L}\p{N}_.]*)?\(|[),]/gu))
        if (c === ")") within.pop();
        else if (c !== ",") within.push({ name: (name || "").toUpperCase(), at: 0 });
        else if (within.length) within.at(-1)!.at++;
      return;
    }
    if (!p.b || within.some((w) => WHOLE.has(w.name))) return;
    const last = within.at(-1);
    if (op(i + 1, /^\s*[-+*/^&=<>]/) || op(i - 1, /[-+*/^&=<>]\s*$/) || (last && (EACH.has(last.name) || EACH_AT[last.name] === last.at))) out.add(at);
  });
  return out;
}
// What a formula names.
export function refsIn(formula: string): { tab: string | null; area: Area }[] {
  if (!formula.startsWith("=")) return [];
  return piecesOf(formula).flatMap(({ piece: p }) => {
    if (typeof p === "string") return [];
    const b = p.b || p.a;
    const rows = [p.a.row ?? 0, b.row ?? Number.MAX_SAFE_INTEGER];
    const cols = [p.a.col ?? 0, b.col ?? Number.MAX_SAFE_INTEGER];
    return [{ tab: p.tab, area: { top: Math.min(...rows), bottom: Math.max(...rows), left: Math.min(...cols), right: Math.max(...cols) } }];
  });
}
// The functions it calls, in capitals.
export function functionsIn(formula: string): string[] {
  const text = piecesOf(formula).map(({ piece }) => (typeof piece === "string" ? piece.replace(/"(?:[^"]|"")*"/g, '""') : " ")).join("");
  return [...new Set([...text.matchAll(/([\p{L}_][\p{L}\p{N}_.]*)\s*\(/gu)].map((m) => m[1].toUpperCase()))];
}
