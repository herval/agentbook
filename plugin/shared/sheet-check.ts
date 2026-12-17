// What's wrong in a Sheet, as ab_artifact_check says it: formulas that come to an error, options a dropdown hasn't,
// numbers that are text, and what its column is too narrow to show.

import { WIDTH, address, isFormula, letters, valueOf } from "./sheet.ts";
import type { Tab } from "./sheet.ts";
import { errorsIn, rowsIn } from "./sheet-book.ts";
import type { Book } from "./sheet-book.ts";
import { numberFrom, optionNamed, shownIn } from "./sheet-values.ts";

const FEW = 8;
const some = (list: string[]): string => `${list.slice(0, FEW).join(", ")}${list.length > FEW ? ` and ${list.length - FEW} more` : ""}`;
export function sheetSays(book: Book): string[] {
  const out: string[] = [];
  const errors = errorsIn(book);
  for (const e of errors.slice(0, 20)) out.push(`${e.sheet} ${e.cell}: ${e.formula} comes to ${e.error}.${e.error === "#NAME?" ? " It names a function, a sheet or a name there isn't." : ""}`);
  if (errors.length > 20) out.push(`${errors.length - 20} more formulas come to an error.`);
  for (const t of book.shape.tabs) out.push(...tabSays(book, t));
  return out;
}
function tabSays(book: Book, t: Tab): string[] {
  const out: string[] = [];
  const { locale } = book.shape;
  const rows = rowsIn(book, t.id);
  const keeps: string[] = [];
  // Its first row holds names of what's under them, and nobody has said so.
  const named = rows.length > 3 && !rows[0].head && !t.frozen?.rows && t.columns.filter((c) => typeof rows[0].cells[c.id] === "string").length > 1;
  t.columns.forEach((c, x) => {
    const off: string[] = [];
    const texts: string[] = [];
    const narrow: string[] = [];
    let numbers = 0;
    rows.forEach((r, y) => {
      const cell = r.cells[c.id];
      if (cell == null || r.head || (named && !y)) return;
      const at = address(y, x);
      if (isFormula(cell) && cell.kept) keeps.push(at);
      const v = valueOf(cell);
      if (c.type === "dropdown" && typeof v === "string" && optionNamed(c, v) == null) off.push(`${at} ${JSON.stringify(v.slice(0, 40))}`);
      const n = typeof v === "number" || (v && typeof v === "object" && "number" in v);
      if (n) {
        numbers++;
        // About what a digit takes in the grid, and the cell's own sides.
        if (shownIn(cell, c, locale).length * 7.8 + 18 > (c.width || WIDTH)) narrow.push(at);
      } else if (typeof v === "string" && c.type !== "text" && c.type !== "dropdown" && numberFrom(v.trim(), locale)) texts.push(at);
    });
    if (off.length) out.push(`${t.name}: no option of ${letters(x)}'s dropdown: ${some(off)}.`);
    if (texts.length && numbers) out.push(`${t.name}: numbers kept as text, which formulas leave out: ${some(texts)}.`);
    if (narrow.length) out.push(`${t.name}: ${letters(x)} is too narrow for ${some(narrow)}: setColumnWidths.`);
  });
  if (keeps.length) out.push(`${t.name}: these keep the value they had on claude.ai, as agentbook lacks a function they use: ${some(keeps)}.`);
  if (named) out.push(`${t.name}: its first row reads as a header but isn't one: setHeader keeps it in view, and out of a sort.`);
  return out;
}
