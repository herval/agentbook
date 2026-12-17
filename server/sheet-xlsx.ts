// A Sheet as an Excel workbook, to take elsewhere: its tabs, cells, formulas with what they come to, formats, widths, header
// rows, what stays in view, and dropdowns. plugin/shared/xlsx-in.ts reads one back.
//
// A formula goes as Excel keeps it in its files: functions newer than 2007 with their mark (_xlfn.), one that fills or
// reads several cells at once as an array's, and one with a function Excel lacks (SPLIT, REGEXMATCH) the way Google's
// export writes it, so Excel shows its value and Google Sheets calculates it.

import { address, isFormula, isSpill, letters, plainMarkdown, rangeOf, shown, valueOf } from "../plugin/shared/sheet.ts";
import type { Cell, Column, Formula, Tab, Value } from "../plugin/shared/sheet.ts";
import { rowsIn } from "../plugin/shared/sheet-book.ts";
import type { Book } from "../plugin/shared/sheet-book.ts";
import { addressed, eachIn, functionsIn, piecesOf, refSaid } from "../plugin/shared/sheet-refs.ts";
import { formatFrom, isDayFirst, msFrom, serialOf, shownIn, suits } from "../plugin/shared/sheet-values.ts";

const LAST_ROW = 1_048_576; // Excel's
const BOOK = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const TYPES = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const x = (s: string): string =>
  s
    .replace(/_x[0-9A-F]{4}_/gi, (m) => `_x005F${m}`)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: what XML can't hold
    .replace(/[\u0000-\u0008\u000b\u000c\u000d\u000e-\u001f\ufffe\uffff]/g, (c) => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`)
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "\ufffd")
    .replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

// Its files, for a .zip.
export function xlsxOf(given: Book): [path: string, bytes: Buffer][] {
  const book = named(given);
  const { tabs } = book.shape;
  const styles = new Styles();
  const sheets = tabs.map((t, i) => sheetOf(book, t, styles, i === 0));
  const many = (say: (n: number) => string) => tabs.map((_, i) => say(i + 1)).join("");
  const files: [string, string][] = [
    ["[Content_Types].xml", `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPES}.sheet.main+xml"/>${many((n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="${TYPES}.worksheet+xml"/>`)}<Override PartName="/xl/styles.xml" ContentType="${TYPES}.styles+xml"/><Override PartName="/xl/metadata.xml" ContentType="${TYPES}.sheetMetadata+xml"/></Types>`],
    ["_rels/.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<workbook xmlns="${BOOK}" xmlns:r="${RELS}"><sheets>${tabs.map((t, i) => `<sheet name="${x(t.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${many((n) => `<Relationship Id="rId${n}" Type="${RELS}/worksheet" Target="worksheets/sheet${n}.xml"/>`)}<Relationship Id="rId${tabs.length + 1}" Type="${RELS}/styles" Target="styles.xml"/><Relationship Id="rId${tabs.length + 2}" Type="${RELS}/sheetMetadata" Target="metadata.xml"/></Relationships>`],
    ["xl/styles.xml", styles.xml()],
    // What marks a formula as one that fills as many cells as it needs (cm="1" on its cell).
    ["xl/metadata.xml", `<metadata xmlns="${BOOK}" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray"><metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>`],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, s]),
  ];
  return files.map(([path, text]) => [path, Buffer.from(HEAD + text, "utf8")]);
}
// A tab's name in Excel has 31 characters at most: cut, and still no other's.
function named(book: Book): Book {
  const had = new Set<string>();
  const tabs = book.shape.tabs.map((t) => {
    let name = "";
    for (let i = 1; !name || had.has(name.toLowerCase()); i++) {
      const end = i > 1 ? ` ${i}` : "";
      name = `${t.name.replace(/[[\]*?:\\/\p{Cc}]/gu, " ").slice(0, 31 - end.length)}${end}`.replace(/^'|'$/g, " ");
    }
    had.add(name.toLowerCase());
    return { ...t, name };
  });
  return { ...book, shape: { ...book.shape, tabs } };
}

/* ---------- how cells look ---------- */

class Styles {
  #formats = new Map<string, number>();
  #styles = new Map<string, number>([["0 0 0", 0]]);
  // The number of a look. A format Excel wouldn't take is none: one that isn't a format makes a file it won't open.
  at(format: string | undefined, bold: boolean, lines: boolean): number {
    let id = 0;
    if (format && !/^general$/i.test(format) && isSafe(format)) {
      id = this.#formats.get(format) ?? 164 + this.#formats.size;
      this.#formats.set(format, id);
    }
    const key = `${id} ${bold ? 1 : 0} ${lines ? 1 : 0}`;
    if (!this.#styles.has(key)) this.#styles.set(key, this.#styles.size);
    return this.#styles.get(key)!;
  }
  xml(): string {
    const font = '<sz val="11"/><name val="Calibri"/><family val="2"/>';
    const xfs = [...this.#styles.keys()].map((k) => {
      const [id, bold, lines] = k.split(" ");
      return `<xf numFmtId="${id}" fontId="${bold}" fillId="0" borderId="0" xfId="0"${id !== "0" ? ' applyNumberFormat="1"' : ""}${bold === "1" ? ' applyFont="1"' : ""}${lines === "1" ? ' applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' : "/>"}`;
    });
    return `<styleSheet xmlns="${BOOK}">${this.#formats.size ? `<numFmts count="${this.#formats.size}">${[...this.#formats].map(([f, id]) => `<numFmt numFmtId="${id}" formatCode="${x(f)}"/>`).join("")}</numFmts>` : ""}<fonts count="2"><font>${font}</font><font><b/>${font}</font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  }
}
const isSafe = (format: string): boolean => format.split(";").length <= 4 && /^([0#?.,%/ +()$€£¥:;@-]|E\+|\/[1-9]\d*|\[[<>=]{1,2}-?[\d.]+\]|a\/p|\\.|"[^"]*"|_.|\*.|\[\$[^\]"]{1,12}\]|\[(h+|m+|s+)\]|am\/pm|y+|m+|d+|h+|s+|general)+$/i.test(format);

/* ---------- a tab ---------- */

const EXCELS = new Set(["#DIV/0!", "#N/A", "#NAME?", "#NULL!", "#NUM!", "#REF!", "#VALUE!"]);

function sheetOf(book: Book, t: Tab, styles: Styles, first: boolean): string {
  const rows = rowsIn(book, t.id);
  const day = isDayFirst(book.shape.locale) ? "d mmm yyyy" : "mmm d, yyyy";
  const twelve = / [ap]\.?m/i.test(shownIn({ time: "09:15:00" }, null, book.shape.locale).replace(/\s/g, " "));
  // What each formula that fills more than its own cell fills, by its place.
  const fills = new Map<string, { bottom: number; right: number }>();
  const from = new Map<string, string>();
  rows.forEach((r, y) =>
    t.columns.forEach((c, n) => {
      const v = r.cells[c.id];
      if (!isSpill(v)) return;
      const at = addressed(v.spill, t.id, book);
      from.set(`${y} ${n}`, at);
      const now = fills.get(at) || { bottom: y, right: n };
      fills.set(at, { bottom: Math.max(now.bottom, y), right: Math.max(now.right, n) });
    }),
  );
  const lines = rows.map((r, y) => {
    const cells = t.columns.map((c, n) => {
      const cell = r.cells[c.id];
      return cell == null ? "" : cellOf(cell, c, y, n, !!r.head);
    });
    return cells.some(Boolean) ? `<row r="${y + 1}">${cells.join("")}</row>` : "";
  });

  function cellOf(cell: Cell, col: Column, y: number, n: number, head: boolean): string {
    const at = address(y, n);
    const v = valueOf(cell);
    const { kind, text, format } = written(v, (isFormula(cell) && cell.format) || col.format);
    const style = styles.at(format, head, /\n/.test(text));
    const open = `<c r="${at}"${style ? ` s="${style}"` : ""}`;
    const f = isFormula(cell) ? formulaOf(cell, at, text, kind) : isSpill(cell) ? filledBy(from.get(`${y} ${n}`)!, text, kind) : "";
    if (!f) return kind === "str" ? `${open} t="inlineStr"><is><t${/^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : ""}>${x(text)}</t></is></c>` : `${open}${kind ? ` t="${kind}"` : ""}><v>${x(text)}</v></c>`;
    return `${open}${kind ? ` t="${kind}"` : ""}${/ t="array"/.test(f) ? ' cm="1"' : ""}>${f}${text ? `<v>${x(text)}</v>` : ""}</c>`;
  }
  function written(v: Value | null, format: string | undefined): { kind: string; text: string; format?: string } {
    if (typeof v === "boolean") return { kind: "b", text: v ? "1" : "0" };
    if (typeof v === "number") return { kind: "", text: String(v), format };
    if (v == null) return { kind: "str", text: "", format };
    if (typeof v === "string") return { kind: "str", text: v };
    if ("error" in v) return { kind: "e", text: EXCELS.has(v.error) ? v.error : "#VALUE!" };
    if ("number" in v) return { kind: "", text: String(v.number), format: formatFrom(v.number, v.shown, book.shape.locale) ?? undefined };
    if ("markdown" in v) return { kind: "str", text: plainMarkdown(v.markdown) };
    const ms = msFrom(v);
    // Excel counts days from 1900, and takes that for a leap year.
    if (ms == null || (!("time" in v) && serialOf(ms) < 61)) return { kind: "str", text: shown(v) };
    const n = serialOf(ms);
    const time = `h:mm${/:\d\d:(?!00)\d\d$/.test("time" in v ? v.time : "dateTime" in v ? v.dateTime : "") ? ":ss" : ""}${twelve ? " AM/PM" : ""}`;
    return { kind: "", text: String(Number(n.toFixed(10))), format: suits(v, format) ? format : "time" in v ? time : "dateTime" in v ? `${day} ${time}` : day };
  }
  function formulaOf(f: Formula, at: string, value: string, kind: string): string {
    const said = addressed(f.formula, t.id, book);
    const fill = fills.get(at);
    const names = functionsIn(said);
    if (names.some((n) => LACKS.has(n)) || /\{[^}"]*[A-Za-z]+\d/.test(said)) {
      const x_ = googles(said.slice(1), value, kind);
      return x_ && `<f>${x(x_)}</f>`;
    }
    // Excel reads one cell of a range where this goes through them all, unless it's an array's: =SUM(A2:A9*B2:B9).
    const array = fill || names.some((n) => FILLS.has(n)) || eachIn(said).size;
    const [y, n] = cornerOf(at);
    return `<f${array ? ` t="array" ref="${fill ? rangeOf({ top: y, left: n, ...fill }) : at}"` : ""}>${x(excels(said))}</f>`;
  }
  // A cell another's formula fills is that formula's, but when Excel can't calculate that one.
  function filledBy(at: string, value: string, kind: string): string {
    const [y, n] = cornerOf(at);
    const f = rows[y]?.cells[t.columns[n]?.id];
    if (!isFormula(f) || !functionsIn(f.formula).some((g) => LACKS.has(g))) return "";
    const said = googles('"COMPUTED_VALUE"', value, kind);
    return said && `<f>${x(said)}</f>`;
  }

  const froze = t.frozen || {};
  const pane = froze.rows || froze.columns ? `<pane${froze.columns ? ` xSplit="${froze.columns}"` : ""}${froze.rows ? ` ySplit="${froze.rows}"` : ""} topLeftCell="${address(froze.rows || 0, froze.columns || 0)}" activePane="${froze.rows && froze.columns ? "bottomRight" : froze.rows ? "bottomLeft" : "topRight"}" state="frozen"/>` : "";
  const below = rows.findIndex((r) => !r.head);
  const lists = t.columns.flatMap((c, n) => {
    const labels = (c.type === "dropdown" && c.options) || [];
    const list = labels.map((o) => o.label).join(",").replace(/"/g, '""');
    // Excel's list takes 255 characters, with a comma between two. Other words are let through, as they are here.
    if (!labels.length || list.length > 255 || labels.some((o) => o.label.includes(","))) return [];
    return `<dataValidation type="list" allowBlank="1" showInputMessage="1" sqref="${letters(n)}${(below < 0 ? rows.length : below) + 1}:${letters(n)}${LAST_ROW}"><formula1>${x(`"${list}"`)}</formula1></dataValidation>`;
  });
  return `<worksheet xmlns="${BOOK}" xmlns:r="${RELS}"><sheetViews><sheetView${first ? ' tabSelected="1"' : ""} workbookViewId="0">${pane}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${t.columns.map((c, n) => `<col min="${n + 1}" max="${n + 1}" width="${(((c.width || 120) - 5) / 7).toFixed(2)}" customWidth="1"/>`).join("")}</cols><sheetData>${lines.join("")}</sheetData>${lists.length ? `<dataValidations count="${lists.length}">${lists.join("")}</dataValidations>` : ""}</worksheet>`;
}
const cornerOf = (at: string): [y: number, x: number] => {
  const m = /^([A-Z]+)(\d+)$/.exec(at);
  return m ? [Number(m[2]) - 1, [...m[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1] : [-1, -1];
};

/* ---------- its formulas ---------- */

const list = (s: string) => new Set(s.trim().split(/\s+/));
// Functions here that Excel hasn't, or has otherwise.
const LACKS = list(`ADD ARRAY_CONSTRAIN AVERAGE.WEIGHTED COUNTUNIQUE COUNTUNIQUEIFS DETECTLANGUAGE DIVIDE EPOCHTODATE EQ FLATTEN GOOGLEFINANCE GOOGLETRANSLATE GT GTE IMPORTDATA IMPORTFEED
  IMPORTHTML IMPORTRANGE IMPORTXML ISBETWEEN ISDATE ISEMAIL ISURL JOIN LT LTE MINUS MULTIPLY NE POW QUERY REGEXEXTRACT REGEXMATCH SORTN SPARKLINE SPLIT TO_DATE TO_DOLLARS TO_PERCENT TO_PURE_NUMBER TO_TEXT UMINUS UNARY_PERCENT UPLUS`);
// Those newer than Excel 2007's files, which go with a mark.
const NEWER = list(`ACOT ACOTH AGGREGATE ARABIC ARRAYTOTEXT BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING.MATH CEILING.PRECISE
  CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DROP
  ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FILTER FLOOR.MATH FLOOR.PRECISE FORECAST.ETS FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV
  GAMMALN.PRECISE GAUSS GROUPBY HSTACK HYPGEOM.DIST IFNA IFS IMAGE IMCOSH IMCOT IMCSC IMCSCH IMSEC IMSECH IMSINH IMTAN ISFORMULA ISOMITTED ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV
  MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTOF PERCENTRANK.EXC
  PERCENTRANK.INC PERMUTATIONA PHI PIVOTBY POISSON.DIST QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG RANK.EQ REDUCE REGEXREPLACE REGEXTEST RRI SCAN SEC SECH SEQUENCE SHEET SHEETS SKEW.P SORT
  SORTBY STDEV.P STDEV.S SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW TRIMRANGE UNICHAR UNICODE UNIQUE VALUETOTEXT VAR.P
  VAR.S VSTACK WEIBULL.DIST WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR Z.TEST`);
const FILLS = list("BYCOL BYROW CHOOSECOLS CHOOSEROWS DROP EXPAND FILTER FREQUENCY HSTACK LAMBDA LET MAKEARRAY MAP MUNIT RANDARRAY REDUCE SCAN SEQUENCE SORT SORTBY TAKE TEXTSPLIT TOCOL TOROW TRANSPOSE UNIQUE VSTACK WRAPCOLS WRAPROWS XLOOKUP ARRAYFORMULA");
function excels(said: string): string {
  const own = localsIn(said);
  return piecesOf(said)
    .map(({ piece: p }, i) => {
      // From a row down, B2:B, goes to Excel's last.
      if (typeof p !== "string") return refSaid(p.b && p.a.row != null && p.b.row == null ? { ...p, b: { ...p.b, row: LAST_ROW - 1 } } : p);
      return (i ? p : p.replace(/^=/, "")).replace(/"(?:[^"]|"")*"|[\p{L}_][\p{L}\p{N}_.]*(?=(\s*\()?)/gu, (w, call: string | undefined) => {
        if (w[0] === '"') return w;
        if (own.has(w.toLowerCase())) return `_xlpm.${w}`;
        const name = w.toUpperCase();
        if (!call) return w;
        if (name === "ARRAYFORMULA") return "";
        return NEWER.has(name) ? `_xlfn.${name === "FILTER" || name === "SORT" ? "_xlws." : ""}${name}` : w;
      });
    })
    .join("");
}
// The names a formula gives things itself, with LET and LAMBDA.
function localsIn(said: string): Set<string> {
  const out = new Set<string>();
  const f = said.replace(/"(?:[^"]|"")*"/g, (s) => "\u0001".repeat(s.length));
  for (const m of f.matchAll(/\b(LET|LAMBDA)\s*\(/gi)) {
    const args: string[] = [""];
    for (let i = m.index + m[0].length, deep = 0; i < f.length && deep >= 0; i++) {
      if (f[i] === "(" || f[i] === "{") deep++;
      else if (f[i] === ")" || f[i] === "}") deep--;
      if (f[i] === "," && !deep) args.push("");
      else args[args.length - 1] += f[i];
    }
    args.slice(0, -1).forEach((a, i) => (/^let$/i.test(m[1]) && i % 2) || (/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(a.trim()) && out.add(a.trim().toLowerCase())));
  }
  return out;
}
// As Google writes one in a workbook for Excel, with its value: none when there's more to say than Excel's 255 characters.
function googles(said: string, value: string, kind: string): string {
  const text = (s: string) => `"${s.replace(/"/g, '""')}"`;
  if (said.length > 250 || (kind === "str" && value.length > 250)) return "";
  return `IFERROR(__xludf.DUMMYFUNCTION(${text(said)}),${kind === "b" ? (value === "1" ? "TRUE" : "FALSE") : kind ? text(value) : value || '""'})`;
}
