// A file that becomes a Sheet: an Excel workbook (./xlsx-in.ts), or a CSV or TSV as one with a tab. The page reads one you
// pick or drop, and agentbook-cli one an agent names; each gives how to inflate (./unzip.ts).

import { ROWS_MAX } from "./app-rows.ts";
import { blankShape, isFormula, valueOf } from "./sheet.ts";
import type { Cell, Column, Tab } from "./sheet.ts";
import { cellsIn, separatorOf } from "./csv.ts";
import { cut, fits, rowsFrom, sheetFiles, tooLong } from "./sheet-bring.ts";
import type { Brought, Place } from "./sheet-bring.ts";
import { marksOf, shownIn } from "./sheet-values.ts";
import { Typed } from "./sheet-typed.ts";
import { unzip } from "./unzip.ts";
import type { Inflate } from "./unzip.ts";
import { workbookIn } from "./xlsx-in.ts";

const LIMITS = { max: 300 * 1048576, files: 5000 };

export async function sheetFromFile(name: string, bytes: Uint8Array, inflate: Inflate, place: Place): Promise<Brought | { error: string }> {
  if (/\.(csv|tsv)$/i.test(name)) return fromCsv(textOf(bytes), place, /\.tsv$/i.test(name) ? "\t" : "");
  // What Excel wrote before .xlsx, and how it keeps one with a password.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) return { error: "That workbook has a password, or is an old .xls: save a copy as .xlsx without one." };
  const r = await unzip(bytes, inflate, LIMITS);
  return "error" in r ? { error: "That isn't an Excel file agentbook can read." } : workbookIn(r.files, place);
}
function textOf(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    return new TextDecoder("windows-1252").decode(b); // Excel's own, where no accent is UTF-8
  }
}

// Each cell as if it were typed, but a code stays a code: 02134 and a card's sixteen digits keep all of them.
const CODE = /^(0\d+|\d{16,})$/;
export function fromCsv(text: string, place: Place, by = ""): Brought | { error: string } {
  const sep = by || separatorOf(text.replace(/^\ufeff/, ""));
  const lines = cellsIn(text, sep);
  if (!lines.length) return { error: "That file is empty." };
  if (lines.length > ROWS_MAX) return { error: tooLong(lines.length) };
  const wide = Math.max(...lines.map((l) => l.length));
  const shape = blankShape(place.locale, place.timeZone);
  const tab: Tab = { ...shape.tabs[0], columns: Array.from({ length: wide }, (_, i): Column => ({ id: `c${i + 1}` })) };
  const book = { shape: { ...shape, tabs: [tab] }, rows: new Map([[tab.id, []]]) };
  // A ; between cells is where a comma is in the numbers.
  const comma = (l: string) => marksOf(l).point === ",";
  const reads = sep === ";" ? (comma(place.locale) ? place.locale : "pt-BR") : comma(place.locale) ? "en-US" : place.locale;
  const typed = new Typed(book, tab.id, reads);
  const read = (s: string, col: Column, words = typed): Cell | null => {
    if (CODE.test(s.trim())) return s.trim();
    const c = words.words(cut(s), col);
    return isFormula(c) ? { formula: s.trim(), value: null } : c;
  };
  // Its first line names its columns when every cell in it is a word of its own.
  const first = lines[0].map((s) => s.trim().toLowerCase());
  const alone = new Typed(book, tab.id, reads);
  const head = lines.length > 1 && new Set(first).size === wide && lines[0].every((s, x) => first[x] && !CODE.test(first[x]) && typeof read(s, tab.columns[x], alone) === "string");
  const grid = lines.map((l, y) => l.map((s, x) => (head && !y ? cut(s) : read(s, tab.columns[x]))));
  for (const e of typed.formats()) if (e.kind === "setColumn" && e.to.format) tab.columns.find((c) => c.id === e.column)!.format = e.to.format;
  tab.columns.forEach((col, x) => {
    const has = grid.slice(head ? 1 : 0).flatMap((l) => (l[x] == null ? [] : [valueOf(l[x])]));
    if (has.length && has.every((v) => typeof v === "boolean")) col.type = "checkbox";
    else if (has.length && has.every((v) => v && typeof v === "object" && "date" in v)) col.type = "date";
    col.width = fits(grid.map((l) => shownIn(l[x], col, place.locale)));
  });
  if (head) tab.frozen = { rows: 1 };
  return sheetFiles(place, [tab], { [tab.id]: rowsFrom(tab, grid, new Set(head ? [0] : [])) }, []);
}
