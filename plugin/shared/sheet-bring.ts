// What a workbook from elsewhere (a Claude Sheet, an Excel file, a CSV) needs to become a Sheet's files: names its tabs may
// have, widths its columns need, and numbers that show as they did.

import { SHEET_JSON, SHEET_ROWS, TEXT_MAX, isFormula, shapeFrom, shapeText } from "./sheet.ts";
import type { Cell, Column, Shape, Tab, Value } from "./sheet.ts";
import { ROWS_MAX } from "./app-rows.ts";
import { formatFrom, formatNumber } from "./sheet-values.ts";

// Where it's brought in: whose signs its numbers are in, and whose clock.
export interface Place {
  locale: string;
  timeZone?: string;
}
export interface Brought {
  files: Record<string, string>;
  notes: string[];
  rows: number;
  tabs: number;
}
export type Rows = Record<string, { cells: Record<string, Cell>; head?: true }[]>;

export const tooLong = (n: number): string => `${n.toLocaleString("en-US")} rows, over the ${ROWS_MAX.toLocaleString("en-US")} a Sheet holds.`;
// The files of a Sheet of these tabs, or why it can't be one.
export function sheetFiles(place: Place, tabs: Tab[], rows: Rows, notes: string[]): Brought | { error: string } {
  const n = Object.values(rows).reduce((sum, r) => sum + r.length, 0);
  if (n > ROWS_MAX) return { error: tooLong(n) };
  const shape = shapeFrom({ ...place, tabs });
  return "error" in shape ? shape : { files: { [SHEET_JSON]: shapeText(shape as Shape), [SHEET_ROWS]: JSON.stringify(rows) }, notes, tabs: tabs.length, rows: n };
}
// A grid's lines as a tab's rows.
export const rowsFrom = (tab: Tab, grid: (Cell | null)[][], heads: Set<number>): Rows[string] => grid.map((line, y) => ({ cells: Object.fromEntries(line.flatMap((c, x) => (c == null || !tab.columns[x] ? [] : [[tab.columns[x].id, c]]))), ...(heads.has(y) ? { head: true as const } : {}) }));

// A tab's name here: without the characters one can't have, and not another's.
export function nameOf(name: string, had: Tab[]): string {
  const plain = name.replace(/[[\]*?:\\/\p{Cc}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 90) || "Sheet";
  for (let i = 1; ; i++) {
    const n = i === 1 ? plain : `${plain} ${i}`;
    if (!had.some((t) => t.name.toLowerCase() === n.toLowerCase())) return n;
  }
}
// A width its words need, most of them: a few long ones are cut.
export function fits(words: string[]): number {
  const n = words.map((w) => Math.max(0, ...w.split("\n").map((l) => l.length))).filter(Boolean).sort((a, b) => a - b);
  const most = n[Math.floor(n.length * 0.9)] || 0;
  return Math.max(80, Math.min(320, Math.round(Math.max(most, Math.min(24, words[0]?.length || 0)) * 7.4 + 26)));
}
// A number its column shows as it was shown is that number; one it would show another way keeps how it was.
export function plainly(c: Cell | null, col: Pick<Column, "format">, locale: string): Cell | null {
  if (c == null) return null;
  if (isFormula(c)) {
    // What a formula comes to is worked out again, so how it's shown is kept with the formula.
    const value = plainly(c.value, col, locale) as Value | null;
    if (!value || typeof value !== "object" || !("shown" in value)) return { ...c, value };
    const format = c.format || formatFrom(value.number, value.shown, locale);
    return { ...c, value: format ? value.number : value, ...(format ? { format } : {}) };
  }
  if (typeof c === "number" && col.format && formatNumber(c, col.format, locale) !== formatNumber(c, undefined, locale)) return { number: c, shown: formatNumber(c, undefined, locale) };
  return typeof c === "object" && "shown" in c && formatNumber(c.number, col.format, locale) === c.shown ? c.number : c;
}
export const cut = (s: string): string => s.slice(0, TEXT_MAX);
