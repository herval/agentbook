// Sheets (design/sheets.md): an app whose rows are a workbook. What makes an artifact one is its sheet.json, the workbook's
// shape: its tabs in order, and each one's columns.
//
//   { "locale": "en-US", "timeZone": "America/Sao_Paulo", "tabs": [{ "id": "t1", "name": "Tasks", "frozen": { "rows": 1 },
//     "columns": [{ "id": "a", "width": 240 }, { "id": "b", "type": "dropdown", "options": [{ "label": "Done", "color": "green" }] }] }] }
//
// Its cells aren't in a file. Each row of a tab is a row the app keeps (./app-rows.ts) at <tab id>/<row id>:
//
//   { "at": "a0", "cells": { "a": "Ship it", "b": "Done" }, "head": true }
//
// `at` sorts between its neighbours' (keysBetween), so a row goes between two others, or somewhere else, with nothing but
// itself rewritten; `head` marks a header. Rows and columns go by ids, and what people see (B7) is where they are now. The
// shape is a row too, at SHAPE, as it changes with the cells in one go: sheet.json is how it was in the latest version.
//
// A write that makes one gives its rows as rows.json, { "<tab id>": [{ "cells": { … }, "head"?: true }] }, which is taken
// out of its files. Everything after that goes through server/api/sheets.ts.
//
// No Node and no DOM here: agentbook-cli, the server and the page read it alike.

export const SHEET_JSON = "sheet.json";
export const SHEET_ROWS = "rows.json";
// A contact's copy has the rows as their last version kept them, in a file of this name (server/publish.ts).
export const SHEET_KEPT = "rows.json.gz";
export const SHAPE = "sheet/shape";
export const SHEET_FILE = /\.(xlsx|xlsm|csv|tsv)$/i; // what becomes one (./sheet-import.ts)
export const TABS_MAX = 200;
export const COLUMNS_MAX = 702; // to ZZ
export const OPTIONS_MAX = 100;
export const TEXT_MAX = 32_767;
export const WIDTH = 120;

export const HUES = ["gray", "red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"] as const;
export type Hue = (typeof HUES)[number];
export const TYPES = ["text", "number", "checkbox", "dropdown", "date", "time", "dateTime", "person"] as const;
export type ColumnType = (typeof TYPES)[number];
export interface Option {
  label: string;
  color?: string; // a hue, or #rrggbb
}
export interface Column {
  id: string;
  width?: number;
  // What its cells under a header hold. None: whatever is typed.
  type?: ColumnType;
  options?: Option[];
  several?: boolean;
  // How its numbers and dates are shown: "$#,##0.00" (./sheet-values.ts).
  format?: string;
}
export interface Tab {
  id: string;
  name: string;
  columns: Column[];
  frozen?: { rows?: number; columns?: number };
}
export interface Shape {
  locale: string;
  timeZone?: string;
  tabs: Tab[];
}

// What a cell holds: a number, true or false, or words as they are; a number under a format, with how it's shown; words
// with marks in them; a date, a time or both; a person, or several; an error; and a formula with what it came to.
export interface Person {
  user: string;
  name: string;
}
export type Value = number | boolean | string | { number: number; shown: string } | { markdown: string } | { date: string } | { time: string } | { dateTime: string } | Person | Person[] | { error: string };
export interface Formula {
  formula: string;
  value: Value | null;
  // How its value is shown, where that isn't how its column shows one: a share among amounts.
  format?: string;
  // Its value is the one it came with: agentbook's calculator lacks something it uses (server/sheet-calc.ts).
  kept?: true;
}
export type Cell = Value | Formula | { spill: string; value: Value }; // `spill`: the cell whose formula fills this one
export interface SheetRow {
  id: string;
  at: string;
  cells: Record<string, Cell>;
  head?: true;
}
export const isFormula = (c: unknown): c is Formula => isObj(c) && typeof c.formula === "string";
export const isSpill = (c: unknown): c is { spill: string; value: Value } => isObj(c) && typeof c.spill === "string";
// A formula where `was` one is shown as that was.
export const inPlaceOf = (c: Cell | null, was: Cell | null | undefined): Cell | null => (c && isFormula(c) && !c.format && isFormula(was) && was.format ? { ...c, format: was.format } : c);
// What a cell comes to.
export const valueOf = (c: Cell | null | undefined): Value | null => (c == null ? null : isFormula(c) || isSpill(c) ? c.value : c);

export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]{1,40}$/;
export const newId = (prefix: string): string => prefix + Array.from({ length: 8 }, () => "0123456789abcdefghijklmnopqrstuvwxyz"[Math.floor(Math.random() * 36)]).join("");

/* ---------- addresses ---------- */

// 0 is A, 26 is AA.
export function letters(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export const columnAt = (s: string): number => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
export interface Area {
  top: number;
  left: number;
  bottom: number;
  right: number;
}
// "B2:D9" or "B2", counted from 0, its corners in any order. Null for anything else.
export function areaOf(range: unknown): Area | null {
  const m = /^\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})(?::\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6}))?$/.exec(String(range ?? "").trim());
  if (!m) return null;
  const [x1, y1] = [columnAt(m[1]), Number(m[2]) - 1];
  const [x2, y2] = m[3] ? [columnAt(m[3]), Number(m[4]) - 1] : [x1, y1];
  return { top: Math.min(y1, y2), bottom: Math.max(y1, y2), left: Math.min(x1, x2), right: Math.max(x1, x2) };
}
export const address = (row: number, column: number): string => `${letters(column)}${row + 1}`;
export const rangeOf = (a: Area): string => (a.top === a.bottom && a.left === a.right ? address(a.top, a.left) : `${address(a.top, a.left)}:${address(a.bottom, a.right)}`);

/* ---------- order ---------- */

// Keys that sort as text, any number of them between two others. One is a whole number, whose first letter says how long
// it is (a0, a1 … az, b00), then a fraction: so adding at either end makes the next number, not a longer key.
const D = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const wholeLength = (c: string): number => (c >= "a" ? c.charCodeAt(0) - 95 : 92 - c.charCodeAt(0));
const wholeOf = (k: string): string => k.slice(0, wholeLength(k[0]));
function step(whole: string, by: 1 | -1): string {
  const digits = [...whole.slice(1)];
  let i = digits.length - 1;
  for (; i >= 0; i--) {
    const d = D.indexOf(digits[i]) + by;
    if (d >= 0 && d < 62) {
      digits[i] = D[d];
      return whole[0] + digits.join("");
    }
    digits[i] = by > 0 ? "0" : "z";
  }
  // Past the last number of its length: one longer, or on the other side of a0 (Zz), one shorter.
  const c = whole[0];
  if (by > 0) return c === "Z" ? "a0" : c < "Z" ? String.fromCharCode(c.charCodeAt(0) + 1) + digits.slice(1).join("") : `${String.fromCharCode(c.charCodeAt(0) + 1)}${digits.join("")}0`;
  return c === "a" ? "Zz" : c > "a" ? String.fromCharCode(c.charCodeAt(0) - 1) + digits.slice(1).join("") : `${String.fromCharCode(c.charCodeAt(0) - 1)}${digits.join("")}z`;
}
// A fraction between two (b "": up to the next whole number). Neither ends in 0.
function middle(a: string, b: string): string {
  if (b) {
    let n = 0;
    while ((a[n] || "0") === b[n]) n++;
    if (n) return b.slice(0, n) + middle(a.slice(n), b.slice(n));
  }
  const x = a ? D.indexOf(a[0]) : 0;
  const y = b ? D.indexOf(b[0]) : 62;
  if (y - x > 1) return D[Math.round((x + y) / 2)];
  return b.length > 1 ? b[0] : D[x] + middle(a.slice(1), "");
}
export function keyBetween(a: string | null, b: string | null): string {
  if (a == null && b == null) return "a0";
  if (a == null) {
    const w = wholeOf(b!);
    return w < b! ? w : step(w, -1);
  }
  const w = wholeOf(a);
  const f = a.slice(w.length);
  if (b == null) return step(w, 1);
  const v = wholeOf(b);
  if (w === v) return w + middle(f, b.slice(v.length));
  const next = step(w, 1);
  return next < b ? next : w + middle(f, "");
}
export function keysBetween(a: string | null, b: string | null, n: number): string[] {
  if (n <= 0) return [];
  if (a == null || b == null) {
    const out: string[] = [];
    let k = b == null ? a : b;
    for (let i = 0; i < n; i++) out.push((k = b == null ? keyBetween(k, null) : keyBetween(null, k)));
    return b == null ? out : out.reverse();
  }
  const k = keyBetween(a, b);
  const left = Math.floor((n - 1) / 2);
  return [...keysBetween(a, k, left), k, ...keysBetween(k, b, n - 1 - left)];
}
const KEY = /^([a-z]|[A-Z])[0-9A-Za-z]{1,200}$/;
// In order, two at one place by their ids, so every copy has them alike.
export const inOrder = (a: SheetRow, b: SheetRow): number => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1);

/* ---------- its shape ---------- */

// What a sheet.json, a tab, what's frozen on one, a column, an option or a row says that isn't known here: kept as it came
// (relic.ts).
const others = (v: Record<string, unknown>, known: string[]): object => Object.fromEntries(Object.entries(v).filter(([k]) => !known.includes(k)));

// How many rows and columns a tab holds in place, with what its `frozen` said besides; none, when there's nothing to say.
export function held(rows: number, columns: number, was: object = {}): Pick<Tab, "frozen"> {
  const at = (n: number, max: number) => Math.max(0, Math.min(max, Math.floor(Number(n) || 0)));
  const [r, c] = [at(rows, 50), at(columns, 20)];
  const frozen = { ...(r ? { rows: r } : {}), ...(c ? { columns: c } : {}), ...others({ ...was }, ["rows", "columns"]) };
  return Object.keys(frozen).length ? { frozen } : {};
}

const color = (v: unknown): string | null => (typeof v === "string" && ((HUES as readonly string[]).includes(v) || /^#[0-9a-f]{6}$/i.test(v)) ? v.toLowerCase() : null);
export function optionsFrom(v: unknown, where: string): Option[] | { error: string } {
  if (!Array.isArray(v) || !v.length || v.length > OPTIONS_MAX) return { error: `${where}: a dropdown has options, 1 to ${OPTIONS_MAX} of them: [{ "label": "Done", "color": "green" }].` };
  const out: Option[] = [];
  const had = new Set<string>();
  for (const o of v) {
    const label = String((isObj(o) ? o.label : o) ?? "").trim();
    if (!label || label.length > 100) return { error: `${where}: an option's label has 1 to 100 characters.` };
    if (had.has(label.toLowerCase())) return { error: `${where}: two options are called "${label}".` };
    had.add(label.toLowerCase());
    const c = isObj(o) && o.color != null ? color(o.color) : null;
    if (isObj(o) && o.color != null && !c) return { error: `${where}: "${label}" has the colour ${JSON.stringify(o.color)}: one of ${HUES.join(", ")}, or #rrggbb.` };
    out.push({ label, ...(c ? { color: c } : {}), ...(isObj(o) ? others(o, ["label", "color"]) : {}) });
  }
  return out;
}
export function columnFrom(v: unknown, where: string): Column | { error: string } {
  if (!isObj(v)) return { error: `${where} is an object: { "id": "a" }.` };
  if (typeof v.id !== "string" || !ID.test(v.id)) return { error: `${where}: a column's id is letters, digits, _ and - (40 at most).` };
  const out: Column = { id: v.id };
  if (v.width != null) {
    const w = Math.round(Number(v.width));
    if (!(w >= 8 && w <= 2000)) return { error: `${where}: a width is 8 to 2000 pixels.` };
    out.width = w;
  }
  if (v.type != null) {
    if (!(TYPES as readonly unknown[]).includes(v.type)) return { error: `${where}: no type ${JSON.stringify(v.type)}: ${TYPES.join(", ")}.` };
    out.type = v.type as ColumnType;
  }
  if (out.type === "dropdown") {
    const options = optionsFrom(v.options, where);
    if ("error" in options) return options;
    out.options = options;
    if (v.several === true) out.several = true;
  }
  if (v.format != null && v.format !== "") {
    if (typeof v.format !== "string" || v.format.length > 100) return { error: `${where}: a format is a pattern such as "#,##0.00", 100 characters at most.` };
    out.format = v.format;
  }
  return Object.assign(out, others(v, ["id", "width", "type", "options", "several", "format"]));
}
export const nameProblem = (name: string, others: string[]): string | null =>
  !name || name.length > 100 ? "A tab's name has 1 to 100 characters." : /[[\]*?:\\/]/.test(name) ? "A tab's name can't have [ ] * ? : \\ or /." : others.some((x) => x.toLowerCase() === name.toLowerCase()) ? `There's a tab called "${name}" already.` : null;
// What a sheet.json says, checked; or what's wrong with it.
export function shapeFrom(v: unknown): Shape | { error: string } {
  if (!isObj(v) || !Array.isArray(v.tabs)) return { error: `${SHEET_JSON} is an object: { "tabs": [{ "id": "t1", "name": "Tasks", "columns": [{ "id": "a" }] }] }.` };
  if (!v.tabs.length || v.tabs.length > TABS_MAX) return { error: `A Sheet has 1 to ${TABS_MAX} tabs.` };
  const out: Shape = { locale: typeof v.locale === "string" && /^[A-Za-z]{2,3}([_-][A-Za-z0-9]{2,8}){0,3}$/.test(v.locale) ? v.locale.replace(/_/g, "-") : "en-US", tabs: [] };
  if (typeof v.timeZone === "string" && /^[A-Za-z0-9_+/-]{1,60}$/.test(v.timeZone)) out.timeZone = v.timeZone;
  Object.assign(out, others(v, ["locale", "timeZone", "tabs"]));
  for (const [i, t] of v.tabs.entries()) {
    const where = `${SHEET_JSON}, tab ${i + 1}`;
    if (!isObj(t) || typeof t.id !== "string" || !ID.test(t.id) || t.id === "sheet") return { error: `${where}: a tab's id is letters, digits, _ and - (40 at most), and not "sheet".` };
    if (out.tabs.some((x) => x.id === t.id)) return { error: `${where}: two tabs have the id "${t.id}".` };
    const name = String(t.name ?? "").trim();
    const wrong = nameProblem(name, out.tabs.map((x) => x.name));
    if (wrong) return { error: `${where}: ${wrong}` };
    if (!Array.isArray(t.columns) || !t.columns.length || t.columns.length > COLUMNS_MAX) return { error: `${where}: it has columns, 1 to ${COLUMNS_MAX} of them: [{ "id": "a" }].` };
    const tab: Tab = { id: t.id, name, columns: [], ...others(t, ["id", "name", "columns", "frozen"]) };
    const ids = new Set<string>();
    for (const [j, c] of t.columns.entries()) {
      const col = columnFrom(c, `${where}, column ${letters(j)}`);
      if ("error" in col) return col;
      if (ids.has(col.id)) return { error: `${where}: two columns have the id "${col.id}".` };
      ids.add(col.id);
      tab.columns.push(col);
    }
    const f = isObj(t.frozen) ? t.frozen : {};
    Object.assign(tab, held(Number(f.rows), Number(f.columns), f));
    out.tabs.push(tab);
  }
  return out;
}
export function shapeSays(text: string): Shape | { error: string } {
  try {
    return shapeFrom(JSON.parse(text));
  } catch (e) {
    return { error: `${SHEET_JSON} isn't JSON: ${(e as Error).message}` };
  }
}
// What's wrong with a Sheet's sheet.json, or null. What else is among its files is kept as it is.
export function sheetProblem(text: string): string | null {
  const s = shapeSays(text);
  return "error" in s ? s.error : null;
}
// A Sheet with nothing in it yet: a tab, with columns to type in.
export const blankTab = (id: string, name: string): Tab => ({ id, name, columns: Array.from({ length: 26 }, (_, i) => ({ id: letters(i).toLowerCase() })) });
export const blankShape = (locale: string, timeZone?: string): Shape => ({ locale, ...(timeZone ? { timeZone } : {}), tabs: [blankTab("t1", "Sheet1")] });
export const shapeText = (s: Shape): string => `${JSON.stringify(s, null, 2)}\n`;

/* ---------- its cells ---------- */

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const isPerson = (v: unknown): v is Person => isObj(v) && typeof v.user === "string" && typeof v.name === "string";
// What's wrong with a cell as it's kept, or null.
export function cellProblem(c: unknown): string | null {
  if (typeof c === "number") return Number.isFinite(c) ? null : "a number that isn't one";
  if (typeof c === "boolean") return null;
  if (typeof c === "string") return !c ? "an empty text: leave the cell out" : c.length > TEXT_MAX ? `a text of over ${TEXT_MAX} characters` : null;
  if (Array.isArray(c)) return c.length && c.length <= 40 && c.every(isPerson) ? null : "a list that isn't of people ({ user, name })";
  if (!isObj(c)) return "nothing a cell can hold";
  if (isFormula(c)) {
    if (c.formula.length > 8192 || !c.formula.startsWith("=")) return "a formula that doesn't start with =, or is over 8,192 characters";
    if (c.format != null && (typeof c.format !== "string" || !c.format || c.format.length > 100)) return "a formula whose format isn't a pattern of 100 characters at most";
    return c.value == null ? null : cellProblem(c.value);
  }
  if (isSpill(c)) return cellProblem(c.value);
  if ("number" in c) return typeof c.number === "number" && Number.isFinite(c.number) && typeof c.shown === "string" ? null : 'a number that isn\'t { "number": 0.5, "shown": "50%" }';
  if ("markdown" in c) return typeof c.markdown === "string" && c.markdown && c.markdown.length <= TEXT_MAX ? null : "a markdown that isn't text";
  if ("date" in c) return DATE.test(String(c.date)) ? null : 'a date that isn\'t { "date": "2026-03-15" }';
  if ("time" in c) return TIME.test(String(c.time)) ? null : 'a time that isn\'t { "time": "14:30:00" }';
  if ("dateTime" in c) return ((s) => DATE.test(s[0]) && TIME.test(s[1] || ""))(String(c.dateTime).split("T")) ? null : 'a date and time that isn\'t { "dateTime": "2026-03-15T14:30:00" }';
  if ("error" in c) return typeof c.error === "string" ? null : "an error that isn't text";
  return isPerson(c) ? null : `something a cell can't hold: ${JSON.stringify(c).slice(0, 80)}`;
}
// Its rows as a rows.json gives them, as the app keeps them: [path, row], in order. Or what's wrong.
export function rowsGiven(text: string, shape: Shape): [path: string, row: Omit<SheetRow, "id">][] | { error: string } {
  let given: unknown;
  try {
    given = JSON.parse(text);
  } catch (e) {
    return { error: `${SHEET_ROWS} isn't JSON: ${(e as Error).message}` };
  }
  if (!isObj(given)) return { error: `${SHEET_ROWS} is each tab's rows by its id: { "t1": [{ "cells": { "a": "Ship it" } }] }.` };
  const out: [string, Omit<SheetRow, "id">][] = [];
  for (const [id, rows] of Object.entries(given)) {
    const tab = shape.tabs.find((t) => t.id === id);
    if (!tab) return { error: `${SHEET_ROWS} has rows for "${id}", which is no tab of ${SHEET_JSON}.` };
    if (!Array.isArray(rows)) return { error: `${SHEET_ROWS}: the rows of "${id}" are a list.` };
    const have = new Set(tab.columns.map((c) => c.id));
    const keys = keysBetween(null, null, rows.length);
    const taken = new Set<string>();
    for (const [i, r] of rows.entries()) {
      const cells: Record<string, Cell> = {};
      for (const [c, v] of Object.entries(isObj(r) && isObj(r.cells) ? r.cells : {})) {
        if (v == null || v === "") continue;
        const n = tab.columns.findIndex((x) => x.id === c);
        if (!have.has(c)) return { error: `${SHEET_ROWS}, "${tab.name}", row ${i + 1}: no column "${c}".` };
        const wrong = cellProblem(v);
        if (wrong) return { error: `${SHEET_ROWS}, "${tab.name}", ${address(i, n)} holds ${wrong}.` };
        cells[c] = v as Cell;
      }
      const given = isObj(r) && typeof r.id === "string" && ID.test(r.id) && !taken.has(r.id) ? r.id : `r${i + 1}`;
      const rid = taken.has(given) ? newId("r") : given;
      taken.add(rid);
      out.push([`${id}/${rid}`, { at: keys[i], cells, ...(isObj(r) && r.head === true ? { head: true as const } : {}), ...(isObj(r) ? others(r, ["id", "at", "cells", "head"]) : {}) }]);
    }
  }
  return out;
}
export const rowFrom = (id: string, body: unknown): SheetRow => {
  const b = isObj(body) ? body : {};
  return { id, at: typeof b.at === "string" && KEY.test(b.at) ? b.at : "a0", cells: isObj(b.cells) ? (b.cells as SheetRow["cells"]) : {}, ...(b.head === true ? { head: true as const } : {}), ...others(b, ["id", "at", "cells", "head"]) };
};

// A cell's words, as someone reads them.
export function shown(c: Cell | null | undefined): string {
  const v = valueOf(c);
  if (v == null) return "";
  if (typeof v === "number") return Number.isInteger(v) && Math.abs(v) < 1e15 ? String(v) : String(Number(v.toPrecision(12)));
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.map((p) => p.name).join(", ");
  if ("shown" in v) return v.shown;
  if ("markdown" in v) return plainMarkdown(v.markdown);
  if ("date" in v) return v.date;
  if ("time" in v) return v.time;
  if ("dateTime" in v) return v.dateTime.replace("T", " ");
  if ("error" in v) return v.error;
  return v.name;
}
export const plainMarkdown = (s: string): string =>
  s
    .replace(/\[((?:\\.|[^\]\\])*)\]\([^)\s]*\)/g, "$1")
    .replace(/<\/?u>/g, "")
    .replace(/(?<!\\)(\*\*|~~)/g, "")
    .replace(/(?<!\\)\*/g, "")
    .replace(/^- \[[ x]\] /gm, "")
    .replace(/\\([\\*[\]()~<>_#.!-])/g, "$1");

/* ---------- its index.html ---------- */

export const SHEET_MARK = "<!-- agentbook's sheet -->";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
// The page kept as its index.html, which the grid and the rows are put in as it's served (server/sheet-frame.ts).
export const sheetShell = (title = "Sheet"): string => `${SHEET_MARK}
<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
</head><body><p id="sheet-old">Update agentbook to open this sheet.</p></body></html>
`;
