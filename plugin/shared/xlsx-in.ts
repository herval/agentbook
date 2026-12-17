// An Excel workbook, as a Sheet: its tabs, cells, formulas and what they came to, how its numbers and dates are shown, its
// columns' widths, its header rows and what stays in view, and its dropdowns. What a Sheet has no place for (charts,
// merged cells, colours) is said. `parts`: the files in the .xlsx, unpacked.
//
// The server calculates its formulas again (server/sheet-calc.ts). A formula here is as it'd be typed, so what Excel
// writes only in its files is taken out of it: the mark on functions newer than 2007 (_xlfn.), names of cells and
// columns of tables (both become the cells they are), and Google's wrapping of functions Excel lacks.

import { COLUMNS_MAX, TABS_MAX, areaOf, columnAt, isFormula, letters, valueOf } from "./sheet.ts";
import type { Area, Cell, Column, Option, Tab, Value } from "./sheet.ts";
import { cut, fits, nameOf, plainly, rowsFrom, sheetFiles } from "./sheet-bring.ts";
import type { Brought, Place, Rows } from "./sheet-bring.ts";
import { ROWS_MAX } from "./app-rows.ts";
import { formatNumber, isDateFormat, msOf, saysDay, shownIn } from "./sheet-values.ts";
import { eachIn, piecesOf, refSaid, shifted } from "./sheet-refs.ts";
import { all, down, readXml } from "./xml.ts";
import type { Xml } from "./xml.ts";

// The formats Excel doesn't write out, by their numbers.
const BUILT: Record<number, string> = {
  1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 5: "$#,##0;($#,##0)", 6: "$#,##0;($#,##0)", 7: "$#,##0.00;($#,##0.00)", 8: "$#,##0.00;($#,##0.00)", 9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??",
  14: "m/d/yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "m/d/yyyy h:mm",
  37: "#,##0;(#,##0)", 38: "#,##0;(#,##0)", 39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;(#,##0.00)", 41: "#,##0;(#,##0);-", 42: "$#,##0;($#,##0);-", 43: "#,##0.00;(#,##0.00);-", 44: "$#,##0.00;($#,##0.00);-", 45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss", 48: "0.0E+0",
};
const many = (n: number, one: string) => `${n.toLocaleString("en-US")} ${one}${n === 1 ? "" : "s"}`;
// Text as Excel writes it: what XML can't hold is _x000D_.
const words = (s: string): string => s.replace(/_x([0-9A-F]{4})_/gi, (_, h: string) => String.fromCharCode(Number.parseInt(h, 16))).replace(/\r\n?/g, "\n");
// Its text, or that of each run of it.
const textIn = (x: Xml | undefined): string => words(`${all(x, "t").map((t) => t.t).join("")}${all(x, "r").flatMap((r) => all(r, "t")).map((t) => t.t).join("")}`);

interface Table {
  tab: string;
  area: Area;
  heads: number;
  totals: number;
  columns: string[];
}
interface Names {
  sheets: string[]; // each one's name, in small letters: what's named on one tab alone goes by its place
  names: Map<string, string>; // what's named, in small letters: on one tab as "3 rate"
  tables: Map<string, Table>;
}

export function workbookIn(given: Record<string, Uint8Array>, place: Place): Brought | { error: string } {
  // Some programs write its paths with a \\, or in small letters.
  const parts = Object.fromEntries(Object.entries(given).map(([p, b]) => [p.replace(/\\/g, "/").toLowerCase(), b]));
  const utf8 = new TextDecoder();
  const xml = (path: string): Xml | null => ((b) => (b ? readXml(utf8.decode(b)) : null))(parts[path.toLowerCase()]);
  // What a part points at, by its ids: each one's path, and what kind it is.
  const links = (path: string): Map<string, { path: string; kind: string }> => {
    const dir = path.split("/").slice(0, -1);
    const out = new Map<string, { path: string; kind: string }>();
    for (const r of all(xml(`${[...dir, "_rels", path.split("/").at(-1)].join("/")}.rels`), "Relationship")) {
      const to = r.a.Target || "";
      const at = to.startsWith("/") ? [] : [...dir];
      for (const s of to.split(/[\\/]/)) if (s === "..") at.pop();
        else if (s && s !== ".") at.push(s);
      out.set(r.a.Id, { path: at.join("/"), kind: (r.a.Type || "").split("/").at(-1)! });
    }
    return out;
  };
  const start = all(xml("[Content_Types].xml"), "Override").find((o) => /\.(sheet|macroEnabled)\.main\+xml$/.test(o.a.ContentType || ""))?.a.PartName?.replace(/^\//, "") || "xl/workbook.xml";
  const book = xml(start);
  if (!book || book.n !== "workbook") return { error: "That isn't an Excel file agentbook can read." };
  const rels = links(start);
  const part = (kind: string) => [...rels.values()].find((r) => r.kind === kind)?.path || "";
  const strings = all(xml(part("sharedStrings")), "si").map(textIn);
  const { formats, bold } = stylesOf(xml(part("styles")));
  const since1904 = /^(1|true)$/.test(down(book, "workbookPr")?.a.date1904 || "") ? 1462 : 0;

  const listed = all(down(book, "sheets"), "sheet").map((s) => ({ name: s.a.name || "Sheet", hidden: !!s.a.state && s.a.state !== "visible", link: rels.get(s.a["r:id"]) }));
  const notes: string[] = [];
  const charts = listed.filter((s) => s.link?.kind === "chartsheet").length;
  const sheets = listed.filter((s) => s.link?.kind === "worksheet" && parts[s.link.path.toLowerCase()]);
  if (!sheets.length) return { error: "That workbook has no sheets." };
  if (sheets.length > TABS_MAX) return { error: `${sheets.length} sheets, over the ${TABS_MAX} a Sheet has tabs for.` };

  // What's named anywhere in it, before any formula is read.
  const named: Names = { sheets: listed.map((s) => s.name.toLowerCase()), names: new Map(), tables: new Map() };
  for (const d of all(down(book, "definedNames"), "definedName")) if (d.a.name && !d.a.name.startsWith("_xlnm.")) named.names.set(`${d.a.localSheetId ?? ""} ${d.a.name.toLowerCase()}`, d.t.trim());
  const its = sheets.map((s) => links(s.link!.path));
  for (const [i, l] of its.entries())
    for (const { path, kind } of l.values()) {
      const t = kind === "table" ? xml(path) : null;
      const area = areaOf(t?.a.ref);
      if (t && area) named.tables.set((t.a.displayName || t.a.name || "").toLowerCase(), { tab: sheets[i].name, area, heads: Number(t.a.headerRowCount ?? 1), totals: Number(t.a.totalsRowCount ?? 0), columns: all(down(t, "tableColumns"), "tableColumn").map((c) => words(c.a.name || "").toLowerCase()) });
    }

  const tabs: Tab[] = [];
  const rows: Rows = {};
  let total = 0;
  for (const [i, s] of sheets.entries()) {
    const x = xml(s.link!.path);
    const name = nameOf(s.name, tabs);
    const lost: string[] = [];
    const { grid, looks, bolds, flat } = cellsOf(x, { strings, formats, bold, since1904, named, sheet: listed.indexOf(s), own: s.name, locale: place.locale });
    const tall = grid.length;
    total += tall;
    if (total > ROWS_MAX) return { error: `Over ${ROWS_MAX.toLocaleString("en-US")} rows, which is what a Sheet holds.` };
    const wide = Math.max(1, ...grid.map((l) => l.length));
    if (wide > COLUMNS_MAX) return { error: `"${s.name}" has ${wide.toLocaleString("en-US")} columns, over the ${COLUMNS_MAX} a Sheet holds.` };
    const tab: Tab = { id: `t${i + 1}`, name, columns: Array.from({ length: wide }, (_, n): Column => ({ id: `c${n + 1}` })) };

    const pane = down(x, "sheetViews", "sheetView", "pane");
    const held = pane && /^frozen/.test(pane.a.state || "") ? { rows: Math.min(50, Number(pane.a.ySplit) || 0), columns: Math.min(20, Number(pane.a.xSplit) || 0) } : { rows: 0, columns: 0 };
    const heads = headsOf(grid, bolds, held.rows, [...named.tables.values()].filter((t) => t.tab === s.name && t.heads), areaOf(down(x, "autoFilter")?.a.ref));
    // A header at the top stays in view, frozen there or not.
    while (!pane && heads.has(held.rows)) held.rows++;
    if (held.rows || held.columns) tab.frozen = { ...(held.rows ? { rows: held.rows } : {}), ...(held.columns ? { columns: held.columns } : {}) };

    const wides = all(down(x, "cols"), "col").map((c) => ({ from: Number(c.a.min) - 1, to: Number(c.a.max) - 1, width: Number(c.a.width) }));
    const picks = listsOf(x, grid, s.name);
    const boxed = (areas: Area[], n: number) => areas.filter((a) => a.left <= n && a.right >= n).reduce((sum, a) => sum + Math.max(0, Math.min(a.bottom, tall - 1) - a.top + 1), 0);
    tab.columns.forEach((col, n) => {
      const below = [...grid.keys()].filter((y) => !heads.has(y) && grid[y][n] != null);
      const values = below.map((y) => valueOf(grid[y][n]!));
      const pick = picks.map((p) => ({ p, n: boxed(p.at, n) })).filter((p) => p.n).sort((a, b) => b.n - a.n)[0];
      if (pick && pick.n * 2 >= below.length) Object.assign(col, { type: "dropdown", options: pick.p.options });
      else if (values.length && values.every((v) => typeof v === "boolean")) col.type = "checkbox";
      else if (values.length && values.every((v) => v && typeof v === "object" && "date" in v)) col.type = "date";
      // The format most of its numbers have, or its dates.
      const count = new Map<string, number>();
      for (const [k, y] of below.entries()) {
        const v = values[k];
        if (typeof v === "number" || (v == null && isFormula(grid[y][n])) || (v && typeof v === "object" && ("number" in v || "date" in v || "time" in v || "dateTime" in v))) count.set(looks[y]?.[n] || "", (count.get(looks[y]?.[n] || "") || 0) + 1);
      }
      const look = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
      if (look && col.type !== "dropdown") col.format = look;
      for (let y = 0; y < tall; y++) {
        const c = grid[y][n];
        const own = looks[y]?.[n] || "";
        if (isFormula(c) && own !== (col.format || "")) c.format = own || "General";
        grid[y][n] = plainly(grid[y][n], heads.has(y) ? {} : col, place.locale);
      }
      const given = wides.find((w) => w.from <= n && w.to >= n)?.width;
      col.width = given && given < 255 ? Math.max(40, Math.min(800, Math.round(given * 7 + 5))) : fits(grid.map((l) => shownIn(l[n], col, place.locale)));
    });
    rows[tab.id] = rowsFrom(tab, grid, heads);
    tabs.push(tab);

    const merged = all(down(x, "mergeCells"), "mergeCell").length;
    const drawn = [...its[i].values()].filter((l) => l.kind === "drawing").flatMap((l) => [...links(l.path).values()]);
    const n = (kind: string) => drawn.filter((l) => l.kind === kind).length;
    if (n("chart")) lost.push(many(n("chart"), "chart"));
    if (n("image")) lost.push(many(n("image"), "picture"));
    if (merged) lost.push(`${many(merged, "merged cell")} (each came as single cells)`);
    if (all(x, "conditionalFormatting").length) lost.push("colours by value");
    if ([...its[i].values()].some((l) => l.kind === "comments")) lost.push("comments");
    if ([...its[i].values()].some((l) => l.kind === "pivotTable")) lost.push("a pivot table (the values came)");
    if (flat) lost.push(`${many(flat, "formula")} of other files or of Excel alone (the values came)`);
    if (lost.length) notes.push(`Not brought from "${name}": ${lost.join(", ")}.`);
    if (s.hidden) notes.push(`"${name}" was hidden, and shows here.`);
  }
  // Each tab's formulas name the others as they're called here.
  const renamed = sheets.flatMap((s, i) => (s.name === tabs[i].name ? [] : [[s.name, tabs[i].name]]));
  if (renamed.length)
    for (const list of Object.values(rows))
      for (const r of list)
        for (const c of Object.values(r.cells))
          if (isFormula(c)) for (const [from, to] of renamed) c.formula = c.formula.split(`'${from.replace(/'/g, "''")}'!`).join(`'${to.replace(/'/g, "''")}'!`);
  if (charts) notes.push(`Not brought: ${many(charts, "sheet")} that ${charts === 1 ? "is a chart" : "are charts"}.`);
  if (Object.keys(parts).some((p) => p.endsWith("vbaproject.bin"))) notes.push("Not brought: the macros.");
  return sheetFiles(place, tabs, rows, notes);
}

/* ---------- how its cells look ---------- */

// By a cell's style: its number format, and whether it's bold.
function stylesOf(x: Xml | null): { formats: string[]; bold: boolean[] } {
  const own: Record<number, string> = {};
  for (const f of all(down(x, "numFmts"), "numFmt")) own[Number(f.a.numFmtId)] = f.a.formatCode || "";
  const fonts = all(down(x, "fonts"), "font").map((f) => ((b) => !!b && !/^(0|false)$/.test(b.a.val || ""))(down(f, "b")));
  const styles = all(down(x, "cellXfs"), "xf");
  return { formats: styles.map((s) => ((id) => tidy(own[id] ?? BUILT[id] ?? ""))(Number(s.a.numFmtId) || 0)), bold: styles.map((s) => fonts[Number(s.a.fontId) || 0] || false) };
}
// A format as it'd be typed: no language, colour or room left for a bracket; "General" and "@" are none.
const tidy = (f: string): string => {
  const t = f.replace(/\[\$-[^\]]*\]/g, "").replace(/\[(black|blue|cyan|green|magenta|red|white|yellow|color ?\d+)\]/gi, "").replace(/(\\.|"[^"]*")|_.|\*./g, (_, kept = "") => kept).replace(/;@$/, "").replace(/"([$€£¥%])"/g, "$1").trim();
  return /^(general|@|)$/i.test(t) ? "" : t;
};

/* ---------- its cells ---------- */

interface With extends Names {
  sheet: number;
  own: string;
  row: number;
  column: number;
  array: boolean;
}
interface Of {
  strings: string[];
  formats: string[];
  bold: boolean[];
  since1904: number;
  named: Names;
  sheet: number;
  own: string;
  locale: string;
}
// `looks`: each cell's format. `flat`: how many formulas came as their values alone.
function cellsOf(x: Xml | null, o: Of): { grid: (Cell | null)[][]; looks: string[][]; bolds: boolean[][]; flat: number } {
  const grid: (Cell | null)[][] = [];
  const looks: string[][] = [];
  const bolds: boolean[][] = [];
  const shared = new Map<string, { formula: string; y: number; x: number }>();
  const filled: { area: Area; y: number; x: number }[] = []; // what a formula over several cells fills
  let flat = 0;
  let y = -1;
  for (const r of all(down(x, "sheetData"), "row")) {
    y = r.a.r ? Number(r.a.r) - 1 : y + 1;
    // Past what a Sheet holds it's refused, so an address far down costs nothing.
    if (!(y >= 0) || y > ROWS_MAX * 50) continue;
    const line: (Cell | null)[] = [];
    const look: string[] = [];
    const b: boolean[] = [];
    let n = -1;
    for (const c of all(r, "c")) {
      n = c.a.r ? columnAt(/^[A-Z]+/i.exec(c.a.r)?.[0] || "A") : n + 1;
      const style = Number(c.a.s) || 0;
      const format = o.formats[style] || "";
      const value = valueIn(c, format, o);
      const f = down(c, "f");
      let cell: Cell | null = value;
      if (f) {
        let formula = f.t.trim() ? `=${words(f.t.trim())}` : "";
        if (f.a.t === "shared") {
          const first = shared.get(f.a.si);
          if (formula) shared.set(f.a.si, { formula, y, x: n });
          else if (first) formula = shifted(first.formula, y - first.y, n - first.x);
        }
        const area = f.a.t === "array" ? areaOf(f.a.ref) : null;
        if (area && (area.bottom > area.top || area.right > area.left)) filled.push({ area, y, x: n });
        const own = formula && f.a.t !== "dataTable" ? formulaIn(formula, { ...o.named, sheet: o.sheet, own: o.own, row: y, column: n, array: f.a.t === "array" }) : null;
        if (own === "") cell = null; // one of the cells Google says another's formula fills
        else if (own) cell = { formula: own, value };
        else flat++;
      }
      if (cell == null) continue;
      line[n] = cell;
      look[n] = format;
      b[n] = o.bold[style] || false;
    }
    if (!line.length) continue;
    grid[y] = line;
    looks[y] = look;
    bolds[y] = b;
  }
  for (const { area: a, ...first } of filled) for (let i = a.top; i <= Math.min(a.bottom, grid.length - 1); i++) for (let n = a.left; n <= a.right; n++) if ((i !== first.y || n !== first.x) && grid[i]?.[n] != null) delete grid[i][n];
  // Every row there is, its blanks as nothing.
  for (let i = 0; i < grid.length; i++) grid[i] = Array.from(grid[i] || [], (c) => c ?? null);
  return { grid, looks, bolds, flat };
}
function valueIn(c: Xml, format: string, o: Of): Value | null {
  const v = down(c, "v")?.t;
  const kind = c.a.t || "n";
  if (kind === "inlineStr") return cut(textIn(down(c, "is"))) || null;
  if (v == null || v === "") return null;
  if (kind === "s") return cut(o.strings[Number(v)] || "") || null;
  if (kind === "str") return cut(words(v)) || null;
  if (kind === "b") return v === "1" || v === "true";
  if (kind === "e") return { error: v };
  if (kind === "d") return /T/.test(v) ? { dateTime: v.slice(0, 19) } : { date: v.slice(0, 10) };
  const n = Number(v);
  if (!Number.isFinite(n)) return cut(v);
  // Hours past a day ([h]:mm) are a number in that format.
  if (!isDateFormat(format) || /\[[hms]+\]/i.test(format)) return format ? { number: n, shown: formatNumber(n, format, o.locale) } : n;
  return moment(n + o.since1904, format);
}
function moment(n: number, format: string): Value {
  if (n < 0 || n > 2_958_465.99999) return n;
  const at = new Date(msOf(n)).toISOString();
  if (n < 1 && !saysDay(format)) return { time: at.slice(11, 19) };
  return Number.isInteger(n) ? { date: at.slice(0, 10) } : { dateTime: at.slice(0, 19) };
}

/* ---------- its header rows, and its dropdowns ---------- */

// The rows that name what's under them: those at the top that are kept in view, when they're words; a table's or a
// filter's first; or a first row all in bold.
function headsOf(grid: (Cell | null)[][], bolds: boolean[][], held: number, tables: Table[], filter: Area | null): Set<number> {
  const out = new Set<number>();
  const worded = (y: number) => grid[y]?.some((c) => c != null) && grid[y].every((c) => c == null || typeof valueOf(c) === "string");
  for (let y = 0; y < Math.min(held, 5); y++) if (worded(y)) out.add(y);
  for (const t of tables) out.add(t.area.top);
  if (filter && worded(filter.top)) out.add(filter.top);
  const first = grid.findIndex((l) => l.some((c) => c != null));
  if (!out.size && first === 0 && grid.length > 1 && grid[0].filter((c) => c != null).length > 1 && worded(0) && grid[0].every((c, x) => c == null || bolds[0]?.[x])) out.add(0);
  return out;
}
function listsOf(x: Xml | null, grid: (Cell | null)[][], own: string): { options: Option[]; at: Area[] }[] {
  const given = [...all(down(x, "dataValidations"), "dataValidation"), ...all(down(x, "extLst"), "ext").flatMap((e) => all(down(e, "dataValidations"), "dataValidation"))];
  return given.flatMap((d) => {
    if (d.a.type !== "list") return [];
    const f = down(d, "formula1");
    const formula = (down(f, "f")?.t || f?.t || "").trim();
    const at = (d.a.sqref || down(d, "sqref")?.t || "").split(/\s+/).flatMap((r) => areaOf(r) || []);
    const from = new RegExp(`^(?:${own.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}!|'${own.replace(/'/g, "''").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'!)?(\\$?[A-Z]+\\$?\\d+(?::\\$?[A-Z]+\\$?\\d+)?)$`, "i").exec(formula);
    const area = from ? areaOf(from[1].replace(/\$/g, "")) : null;
    const labels = /^".*"$/.test(formula) ? formula.slice(1, -1).replace(/""/g, '"').split(",") : area ? grid.slice(area.top, area.bottom + 1).flatMap((l) => l.slice(area.left, area.right + 1)).map((c) => ((v) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : ""))(valueOf(c))) : [];
    const had = new Set<string>();
    const options = labels.map((l) => l.trim()).filter((l) => l && l.length <= 100 && !had.has(l.toLowerCase()) && had.add(l.toLowerCase())).slice(0, 100);
    return options.length && at.length ? [{ options: options.map((label) => ({ label })), at }] : [];
  });
}

/* ---------- its formulas ---------- */

const TOKEN = /"(?:[^"]|"")*"|'(?:[^']|'')*'!?|[\p{L}_\\][\p{L}\p{N}_.\\]*/gu;
// One of Excel's, as it'd be typed here. Null: it can't be, as it names what isn't in the workbook. "": the cell is filled
// by another's formula.
export function formulaIn(said: string, o: With): string | null {
  // Google writes a function Excel lacks as IFERROR(__xludf.DUMMYFUNCTION("UNIQUE(A2:A9)"),"its value").
  const google = /^=IFERROR\(__xludf\.DUMMYFUNCTION\("((?:[^"]|"")*)"\),/i.exec(said);
  if (google) {
    const inner = google[1].replace(/""/g, '"');
    return /^"COMPUTED_VALUE"$/i.test(inner) ? "" : `=${inner.replace(/^=/, "")}`;
  }
  let f = said.replace(TOKEN, (t) => (t[0] === '"' || t[0] === "'" ? t : t.replace(/^(_xlfn\.|_xlws\.|_xludf\.|_xlpm\.)+/i, "")));
  // One of another tab's own, Rates!vat.
  f = f.replace(/('(?:[^']|'')*'|[\p{L}_][\p{L}\p{N}_.]*)!([\p{L}_\\][\p{L}\p{N}_.\\]*)(?![\p{L}\p{N}_.(!$])/gu, (t, tab: string, name: string) => o.names.get(`${o.sheets.indexOf((tab[0] === "'" ? tab.slice(1, -1).replace(/''/g, "'") : tab).toLowerCase())} ${name.toLowerCase()}`) ?? t);
  // A name may be of others.
  for (let turn = 0, was = ""; turn < 5 && f !== was && o.names.size + o.tables.size; turn++) {
    was = f;
    f = was.replace(TOKEN, (t, at: number) => {
      const key = t.toLowerCase();
      const is = o.names.get(`${o.sheet} ${key}`) ?? (was[at - 1] === "!" ? undefined : o.names.get(` ${key}`));
      const table = was[at - 1] === "!" ? undefined : o.tables.get(key);
      if ((is == null && !table) || /^\s*[(![]/.test(was.slice(at + t.length, at + t.length + 4)) || inColumn(was, at)) return t;
      if (is == null) return rangeIn(table!, "", o) || t;
      return /^('(?:[^']|'')*'|[\p{L}\p{N}_.]+)!\$?[A-Z]+\$?\d+(:\$?[A-Z]+\$?\d+)?$|^-?[\d.]+$/iu.test(is) ? is : `(${is})`;
    });
  }
  f = columns(f, o);
  // Another file's cells, [1]Sheet1!A1, or a table there isn't.
  if (f.replace(/"(?:[^"]|"")*"/g, "").includes("[")) return null;
  // To the last row or column Excel has is a whole one.
  f = f.replace(/(\$?[A-Z]{1,3})\$?1:(\$?[A-Z]{1,3})\$?1048576\b/g, "$1:$2").replace(/(\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3})\$?1048576\b/g, "$1").replace(/\$?A(\$?\d+):\$?XFD(\$?\d+)\b/g, "$1:$2");
  return o.array ? f : oneOf(f, o);
}
// A range a formula goes through, where it isn't an array's, as the one cell of it that Excel reads.
function oneOf(f: string, o: With): string {
  const each = eachIn(f);
  if (!each.size) return f;
  return piecesOf(f)
    .map(({ piece: p, at }) => {
      if (typeof p === "string" || !p.b || !each.has(at)) return typeof p === "string" ? p : refSaid(p);
      const { a, b } = p;
      const has = (from: number | null, to: number | null, n: number) => (from == null || from <= n) && (to == null || to >= n);
      if (a.col === b.col && a.col != null && has(a.row, b.row, o.row)) return refSaid({ ...p, a: { ...a, row: o.row, rowHeld: false }, b: null });
      if (a.row === b.row && a.row != null && has(a.col, b.col, o.column)) return refSaid({ ...p, a: { ...a, col: o.column, colHeld: false }, b: null });
      return "#VALUE!";
    })
    .join("")
    .replace(/\bSINGLE\(/gi, "(");
}
// Whether what's at `at` is inside the [ ] of a table's column.
const inColumn = (f: string, at: number): boolean => {
  let deep = 0;
  for (let i = 0; i < at; i++) {
    if (f[i] === '"') i = f.indexOf('"', i + 1) < 0 ? at : f.indexOf('"', i + 1);
    else if (f[i] === "[") deep++;
    else if (f[i] === "]") deep--;
  }
  return deep > 0;
};
// Orders[Amount], Orders[[#This Row],[Amount]], as the cells they are. One that can't be told stays, and so is found after.
function columns(f: string, o: With): string {
  let out = "";
  for (let i = 0; i < f.length; ) {
    const m = /^"(?:[^"]|"")*"|^'(?:[^']|'')*'!?|^[\p{L}_\\][\p{L}\p{N}_.\\]*/u.exec(f.slice(i));
    if (!m) {
      out += f[i++];
      continue;
    }
    const table = f[i + m[0].length] === "[" ? o.tables.get(m[0].toLowerCase()) : undefined;
    i += m[0].length;
    if (!table) {
      out += m[0];
      continue;
    }
    let deep = 0;
    let to = i;
    do {
      if (f[to] === "'") to++;
      else if (f[to] === "[") deep++;
      else if (f[to] === "]") deep--;
      to++;
    } while (deep && to < f.length);
    const inside = f.slice(i + 1, to - 1);
    out += rangeIn(table, inside, o) ?? m[0] + f.slice(i, to);
    i = to;
  }
  return out;
}
function rangeIn(t: Table, inside: string, o: With): string | null {
  const parts = /^\[/.test(inside.trim()) ? [...inside.matchAll(/(:)?\s*\[((?:'.|[^\]'])*)\]/g)].map((m) => ({ to: !!m[1], name: m[2] })) : inside.trim() ? [{ to: false, name: inside }] : [];
  let [top, bottom] = [t.area.top + t.heads, t.area.bottom - t.totals];
  let here = false;
  const cols: number[] = [];
  for (const p of parts) {
    const name = p.name.replace(/'(.)/g, "$1").trim().toLowerCase();
    if (name === "#all") [top, bottom] = [t.area.top, t.area.bottom];
    else if (name === "#headers") [top, bottom] = [t.area.top, t.area.top + t.heads - 1];
    else if (name === "#totals") [top, bottom] = [t.area.bottom - t.totals + 1, t.area.bottom];
    else if (name === "#data") continue;
    else if (name === "#this row" || name.startsWith("@")) {
      here = true;
      if (name.length > 1 && name[0] === "@") cols.push(t.columns.indexOf(name.slice(1)));
    } else cols.push(t.columns.indexOf(name));
  }
  if (cols.includes(-1)) return null;
  if (here) top = bottom = o.row;
  const [left, right] = cols.length ? [t.area.left + Math.min(...cols), t.area.left + Math.max(...cols)] : [t.area.left, t.area.right];
  const at = (x: number, y: number) => `$${letters(x)}${here ? "" : "$"}${y + 1}`;
  const where = t.tab === o.own ? "" : `'${t.tab.replace(/'/g, "''")}'!`;
  return `${where}${at(left, top)}${left === right && top === bottom ? "" : `:${at(right, bottom)}`}`;
}
