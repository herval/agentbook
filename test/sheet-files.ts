#!/usr/bin/env node
// Sheets in and out of files: an Excel workbook or a CSV that becomes one (plugin/shared/sheet-import.ts), read from its
// XML as Excel and Google write it, and a Sheet written as a workbook (server/sheet-xlsx.ts), which comes back as it
// was; then both on a server, from a file an agent names and as a download.
// Run: node test/sheet-files.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { filesFromDisk } from "../plugin/cli/artifact-files.ts";
import { localDisk } from "../plugin/cli/tools/disk.ts";
import { isFormula, rowsGiven, shapeFrom, valueOf } from "../plugin/shared/sheet.ts";
import type { Shape } from "../plugin/shared/sheet.ts";
import { bookFrom, rowsIn } from "../plugin/shared/sheet-book.ts";
import type { Book } from "../plugin/shared/sheet-book.ts";
import { sheetFromFile } from "../plugin/shared/sheet-import.ts";
import { addressed, kept } from "../plugin/shared/sheet-refs.ts";
import { formatNumber, shownIn } from "../plugin/shared/sheet-values.ts";
import { unzip } from "../plugin/shared/unzip.ts";
import { xlsxOf } from "../server/sheet-xlsx.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { isUuid } from "../plugin/shared/ids.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const inflate = (b: Uint8Array, size: number) => zlib.inflateRawSync(b, { maxOutputLength: Math.max(1, size) });
// A .zip, packed as Excel does.
function zip(files: Record<string, string | Buffer>): Buffer {
  const [parts, dir]: [Buffer[], Buffer[]] = [[], []];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const [full, n] = [Buffer.from(text as string), Buffer.from(name)];
    const buf = zlib.deflateRawSync(full);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(8, 8);
    for (const [i, v] of [zlib.crc32(full), buf.length, full.length].entries()) h.writeUInt32LE(v, 14 + 4 * i);
    h.writeUInt16LE(n.length, 26);
    const d = Buffer.alloc(46);
    d.writeUInt32LE(0x02014b50, 0);
    h.copy(d, 6, 4, 28);
    d.writeUInt32LE(at, 42);
    parts.push(h, n, buf);
    dir.push(d, n);
    at += 30 + n.length + buf.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(Buffer.concat(dir).length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...dir, end]);
}
interface Read {
  error?: string;
  notes: string[];
  tabs: Shape["tabs"];
  rows: Record<string, Json[]>;
  book: Book;
  text: Record<string, string>;
}
const read = async (name: string, bytes: Buffer | string, locale = "en-US"): Promise<Read> => {
  const r = await sheetFromFile(name, Buffer.from(bytes as string), inflate, { locale, timeZone: "Europe/Lisbon" });
  if ("error" in r) return { error: r.error } as Read;
  const shape = shapeFrom(JSON.parse(r.files["sheet.json"])) as Shape;
  const given = rowsGiven(r.files["rows.json"], shape);
  if ("error" in given) return { error: given.error } as Read;
  return { notes: r.notes, tabs: shape.tabs, rows: JSON.parse(r.files["rows.json"]), book: bookFrom([["sheet/shape", shape], ...given]), text: r.files };
};
// A tab's cells as they're shown, and one by its address.
const seen = (r: Read, tab = 0): string[][] => rowsIn(r.book, r.tabs[tab].id).map((x) => r.tabs[tab].columns.map((c) => shownIn(x.cells[c.id], c, r.book.shape.locale)));
const at = (r: Read, a: string, tab = 0): Json => rowsIn(r.book, r.tabs[tab].id)[Number(a.slice(1)) - 1]?.cells[r.tabs[tab].columns[a.charCodeAt(0) - 65]?.id];

/* ---------- a CSV ---------- */

const orders = await read("orders.csv", '\ufeffItem,Day,Price,Share,Code,Paid,Total\r\n"Kayak, blue",2027-03-04,"$1,240.50",12%,02139,TRUE,=C2*2\r\n"He said ""no""",2027-03-05,$89,7%,00007,FALSE,\r\n"two\nlines",,,,12345678901234567890,TRUE,\r\n\r\n');
check(orders.tabs?.[0].columns.length === 7 && orders.rows.t1.length === 4 && orders.rows.t1[0].head && orders.tabs[0].frozen?.rows === 1, "a CSV is a Sheet of one tab, its first line the header", orders.error || orders.rows);
check(at(orders, "A2") === "Kayak, blue" && at(orders, "A3") === 'He said "no"' && at(orders, "A4") === "two\nlines", "a cell in quotation marks holds commas, quotation marks and lines");
check(at(orders, "C2") === 1240.5 && orders.tabs[0].columns[2].format === "$#,##0.00" && at(orders, "D2") === 0.12 && seen(orders)[1][3] === "12%" && orders.tabs[0].columns[1].type === "date" && orders.tabs[0].columns[5].type === "checkbox", "its numbers are numbers that show as they did, its dates dates, TRUE a tick", orders.tabs?.[0].columns);
check(at(orders, "E2") === "02139" && at(orders, "E4") === "12345678901234567890" && at(orders, "G2").formula === "=C2*2", "a code keeps its zeros and every digit, and a formula is one", [at(orders, "E2"), at(orders, "E4"), at(orders, "G2")]);
const euro = await read("vendas.csv", "Produto;Valor\r\nCaiaque;1.240,50\r\nRemo;89,00\r\n", "pt-BR");
const euroHere = await read("vendas.csv", "Produto;Valor\r\nCaiaque;1.240,50\r\n", "en-US");
check(at(euro, "B2") === 1240.5 && at(euroHere, "B2") === 1240.5, "with ; between cells, a comma is in the numbers, whoever's here", [at(euro, "B2"), at(euroHere, "B2")]);
const plain = await read("a.tsv", "1\t2\n3\t4\n");
check(at(plain, "A1") === 1 && at(plain, "B2") === 4 && !plain.rows.t1[0].head && !plain.tabs[0].frozen, "a TSV too, and numbers on top are no header");
const old = await read("cafe.csv", Buffer.from("Nome,Qtd\nCaf\xe9,3\n", "latin1"));
check(at(old, "A2") === "Café", "one from before UTF-8 keeps its accents", at(old, "A2"));
check(/empty/.test((await read("e.csv", "\n\n")).error || "") && /^600,000 rows, over the 25,000/.test((await read("long.csv", "1\n".repeat(600_000))).error || ""), "an empty one and one that's too long are refused, with why");

/* ---------- a workbook, as Excel writes one ---------- */

const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const rels = (list: [id: string, kind: string, to: string][]) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, kind, to]) => `<Relationship Id="${id}" Type="${REL}/${kind}" Target="${to}"/>`).join("")}</Relationships>`;
const sheet = (inner: string) => `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}">${inner}</worksheet>`;
const BOOK: Record<string, string> = {
  "[Content_Types].xml": `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>`,
  "xl/workbook.xml": `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheets><sheet name="Orders" sheetId="1" r:id="rId1"/><sheet name="Team &amp; rates" sheetId="2" state="hidden" r:id="rId2"/></sheets><definedNames><definedName name="vat">'Team &amp; rates'!$B$2</definedName><definedName name="local" localSheetId="1">'Team &amp; rates'!$C$2:$C$3</definedName><definedName name="_xlnm.Print_Area" localSheetId="0">Orders!$A$1:$B$2</definedName></definedNames></workbook>`,
  "xl/_rels/workbook.xml.rels": rels([["rId1", "worksheet", "worksheets/sheet1.xml"], ["rId2", "worksheet", "/xl/worksheets/sheet2.xml"], ["rId3", "sharedStrings", "sharedStrings.xml"], ["rId4", "styles", "styles.xml"]]),
  "xl/sharedStrings.xml": `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${["Item", "Day", "State", "Qty", "Price", "Total"].map((s) => `<si><t>${s}</t></si>`).join("")}<si><r><t>Ka</t></r><r><rPr><b/></rPr><t>yak</t></r><rPh sb="0" eb="1"><t>no</t></rPh></si><si><t xml:space="preserve">a &lt;b&gt;_x000D_
c</t></si><si><t>Sent</t></si><si><t>Open</t></si></sst>`,
  "xl/styles.xml": `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts><numFmt numFmtId="164" formatCode="_(&quot;$&quot;* #,##0.00_);[Red]_(&quot;$&quot;* \\(#,##0.00\\);_(@_)"/><numFmt numFmtId="165" formatCode="[$-409]d\\ mmm\\ yyyy;@"/><numFmt numFmtId="166" formatCode="[h]:mm"/></numFmts><fonts><font/><font><b/></font></fonts><cellXfs>${[[0, 0], [0, 1], [164, 0], [165, 0], [10, 0], [166, 0], [20, 0], [12, 0]].map(([n, f]) => `<xf numFmtId="${n}" fontId="${f}"/>`).join("")}</cellXfs></styleSheet>`,
  "xl/worksheets/sheet1.xml": sheet(`<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="1" width="30" customWidth="1"/><col min="3" max="4" width="10"/></cols><sheetData>
<row r="1">${["A", "B", "C", "D", "E", "F"].map((c, i) => `<c r="${c}1" s="1" t="s"><v>${i}</v></c>`).join("")}</row>
<row r="2"><c r="A2" t="s"><v>6</v></c><c r="B2" s="3"><v>46450</v></c><c r="C2" t="s"><v>8</v></c><c r="D2"><v>2</v></c><c r="E2" s="2"><v>1240.5</v></c><c r="F2" s="2"><f t="shared" ref="F2:F3" si="0">D2*E2*(1+vat)</f><v>2977.2</v></c></row>
<row r="3"><c r="A3" t="s"><v>7</v></c><c r="B3" s="3"><v>46451</v></c><c r="C3" t="s"><v>9</v></c><c r="D3"><v>10</v></c><c r="E3" s="2"><v>-35</v></c><c r="F3" s="2"><f t="shared" si="0"/><v>-420</v></c></row>
<row r="5"><c r="A5" t="inlineStr"><is><t>Share</t></is></c><c r="D5" s="4"><v>0.256</v></c><c r="E5" s="4"><f>E3/E2</f><v>-0.0282144</v></c><c r="F5" t="e"><f>1/0</f><v>#DIV/0!</v></c></row>
<row r="6"><c r="A6" t="str"><f>_xlfn.TEXTJOIN(", ",TRUE,A2:A3)</f><v>Kayak, a</v></c><c r="D6"><f t="array" ref="D6:D7">D2:D3*2</f><v>4</v></c><c r="E6"><f>SUM('Team &amp; rates'!local)</f><v>3</v></c><c r="F6"><f>'[1]Other book'!A1+1</f><v>9</v></c></row>
<row r="7"><c r="D7"><v>20</v></c><c r="E7"><f>D2:D3*2</f><v>0</v></c><c r="F7"><f>SUM(A1:F1048576)</f><v>0</v></c></row>
<row r="3"/></sheetData><mergeCells count="1"><mergeCell ref="A9:B9"/></mergeCells><dataValidations><dataValidation type="list" sqref="C2:C500"><formula1>"Open,Sent,Done"</formula1></dataValidation></dataValidations>`),
  "xl/worksheets/sheet2.xml": sheet(`<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Who</t></is></c><c r="B1" t="inlineStr"><is><t>Rate</t></is></c><c r="C1" t="inlineStr"><is><t>Hours</t></is></c><c r="D1" t="inlineStr"><is><t>Each</t></is></c></row>
<row r="2"><c r="A2" t="inlineStr"><is><t>Ana</t></is></c><c r="B2"><v>0.2</v></c><c r="C2"><v>1</v></c><c r="D2"><f>Team[[#This Row],[Hours]]*2</f><v>2</v></c></row>
<row r="3"><c r="A3" t="inlineStr"><is><t>Wen</t></is></c><c r="B3" t="b"><v>1</v></c><c r="C3"><v>2</v></c><c r="D3"><f>SUM(Team[Hours])+COUNTA(Team[#All])</f><v>15</v></c></row>
<row r="4"><c r="A4" s="5"><v>1.5</v></c><c r="B4" s="6"><v>0.385416666666667</v></c><c r="C4" s="7"><v>2.25</v></c><c r="D4" t="str"><f>IFERROR(__xludf.DUMMYFUNCTION("SPLIT(""a b"","" "")"),"a")</f><v>a</v></c><c r="E4" t="str"><f>IFERROR(__xludf.DUMMYFUNCTION("""COMPUTED_VALUE"""),"b")</f><v>b</v></c></row></sheetData><drawing r:id="rId2"/>`),
  "xl/worksheets/_rels/sheet2.xml.rels": rels([["rId1", "table", "../tables/table1.xml"], ["rId2", "drawing", "../drawings/drawing1.xml"]]),
  "xl/tables/table1.xml": `<table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" name="Team" displayName="Team" ref="A1:D3"><tableColumns>${["Who", "Rate", "Hours", "Each"].map((n, i) => `<tableColumn id="${i + 1}" name="${n}"/>`).join("")}</tableColumns></table>`,
  "xl/drawings/_rels/drawing1.xml.rels": rels([["rId1", "chart", "../charts/chart1.xml"]]),
};
const x = await read("orders.xlsx", zip(BOOK));
check(x.tabs?.map((t) => t.name).join() === "Orders,Team & rates" && x.rows.t1[0].head && JSON.stringify(x.tabs[0].frozen) === '{"rows":1,"columns":1}' && x.rows.t2[0].head, "an Excel file has its tabs, its header rows, and what stays in view", x.error || x.tabs);
check(at(x, "A2") === "Kayak" && at(x, "A3") === "a <b>\nc" && at(x, "A5") === "Share", "its words, whichever way they're written", [at(x, "A2"), at(x, "A3")]);
check(x.tabs[0].columns[0].width === 215 && x.tabs[0].columns[2].type === "dropdown" && x.tabs[0].columns[2].options?.map((o) => o.label).join() === "Open,Sent,Done" && x.tabs[0].columns[1].type === "date", "its columns' widths, dropdowns and dates", x.tabs[0].columns);
check(seen(x)[1].slice(1, 5).join("|") === "4 Mar 2027|Sent|2|$1,240.50" && seen(x)[2][4] === "$(35.00)" && seen(x)[4][3] === "25.60%" && seen(x)[4][4] === "-2.82%", "its numbers look as they did, one of another format in the column too", seen(x));
check(at(x, "F2").formula === "=D2*E2*(1+'Team & rates'!$B$2)" && at(x, "F3").formula === "=D3*E3*(1+'Team & rates'!$B$2)", "a formula shared by a column is each row's own, and what's named is the cell it names", [at(x, "F2"), at(x, "F3")]);
check(at(x, "A6").formula === '=TEXTJOIN(", ",TRUE,A2:A3)' && at(x, "D6").formula === "=D2:D3*2" && at(x, "D7") === undefined && at(x, "E6").formula === "=SUM('Team & rates'!$C$2:$C$3)" && at(x, "F7").formula === "=SUM(A:F)", "newer functions lose Excel's mark, an array's formula fills its cells itself, and the whole height is a whole column", x.rows.t1[5]);
check(at(x, "E7").formula === "=#VALUE!*2" && valueOf(at(x, "F6")) && (valueOf(at(x, "F6")) as Json).number === 9 && valueOf(at(x, "F5")) && (valueOf(at(x, "F5")) as Json).error === "#DIV/0!", "a range where Excel reads one cell is that cell, and a formula of another file is its value", [at(x, "E7"), at(x, "F6")]);
check(at(x, "D2", 1).formula === "=$C2*2" && at(x, "D3", 1).formula === "=SUM($C$2:$C$3)+COUNTA($A$1:$D$3)", "a table's columns are the cells they are", [at(x, "D2", 1), at(x, "D3", 1)]);
check(at(x, "D4", 1).formula === '=SPLIT("a b"," ")' && at(x, "E4", 1) === undefined && seen(x, 1)[3].slice(0, 3).join("|") === "36:00|9:15 AM|2 1/4" && at(x, "B3", 1) === true, "a function only Google has comes back as that, and hours past a day, a time and a fraction show right", [x.rows.t2[3], seen(x, 1)[3]]);
check(x.notes.some((n) => /"Orders": 1 merged cell .*1 formula of other files/.test(n)) && x.notes.some((n) => /"Team & rates": 1 chart/.test(n)) && x.notes.some((n) => /"Team & rates" was hidden/.test(n)), "what didn't come is said", x.notes);
const mac = await read("mac.xlsx", zip({ ...BOOK, "xl/workbook.xml": BOOK["xl/workbook.xml"].replace("<sheets>", '<workbookPr date1904="1"/><sheets>') }));
const slash = await read("back.xlsx", zip(Object.fromEntries(Object.entries(BOOK).map(([p, s]) => [p.replaceAll("/", "\\").toLowerCase(), s]))));
check(seen(mac)[1][1] === "5 Mar 2031" && seen(slash)[1][1] === "4 Mar 2027", "one whose days count from 1904 has the right ones, and one zipped the wrong way opens", [seen(mac)[1][1], slash.error]);
check(/isn't an Excel file/.test((await read("x.xlsx", "words")).error || "") && /isn't an Excel file/.test((await read("x.xlsx", zip({ "a.txt": "a" }))).error || "") && /password/.test((await read("x.xlsx", Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0]))).error || ""), "what isn't one is refused, and one with a password says so");

/* ---------- out, and back in ---------- */

const LONG = "A tab whose name is longer than Excel lets one be";
const shape = shapeFrom({
  locale: "en-US",
  tabs: [
    { id: "t1", name: LONG, frozen: { rows: 1 }, columns: [{ id: "a", width: 215 }, { id: "b", type: "dropdown", options: [{ label: "Open", color: "gray" }, { label: "Sent", color: "green" }] }, { id: "c", format: "$#,##0.00" }, { id: "d", type: "date", format: "d mmm yyyy" }, { id: "e", type: "checkbox" }, { id: "f" }] },
    { id: "t2", name: `${LONG} too`, columns: [{ id: "a" }, { id: "b" }, { id: "c" }] },
  ],
}) as Shape;
const f = (formula: string, value: unknown = null, format?: string) => ({ formula, value, ...(format ? { format } : {}) });
const ROWS = {
  t1: [
    { cells: { a: "Item", b: "State", c: "Price", d: "Due", e: "Paid", f: "Note" }, head: true },
    { cells: { a: "Kayak <blue> & \"co\"", b: "Sent", c: 1240.5, d: { date: "2027-03-04" }, e: true, f: " two\nlines_x0041_\u0007" } },
    { cells: { a: { markdown: "**Two** [paddles](https://example.com)" }, b: "Open", c: { number: 0.5, shown: "50%" }, d: { date: "1812-06-18" }, e: false, f: { user: "u1", name: "Ana" } } },
    { cells: { a: "=not a formula", c: f("=SUM(C2:C3)", 1241), d: { dateTime: "2027-03-04T14:30:00" }, f: { time: "09:15:00" } } },
    { cells: { a: "Share", c: f("=C3/C2", 0.0004, "0.00%"), f: f("=1/0", { error: "#DIV/0!" }) } },
  ],
  t2: [
    { cells: { a: f(`='${LONG}'!C2*2`, 2481), b: f("=FILTER(A1:A3,A1:A3>1)", 2481), c: f("=SUM(A1:A3*2)", 4962) } },
    { cells: { a: f('=LET(rate,2,rate*LEN("rate"))', 8), b: { spill: "B1", value: 8 }, c: f('=SPLIT("a b"," ")', "a") } },
    { cells: { a: f("=SUM(A2:A)", 8), c: f("=COUNTA(A:A)", 3) } },
    { cells: { a: f("=MAP(A1:A2,LAMBDA(x,x+1))", 2482), c: f("=SUMPRODUCT(A1:A2*2)", 4978) } },
    { cells: { a: { spill: "A4", value: 9 } } },
  ],
};
const bookOf = (): Book => {
  const given = rowsGiven(JSON.stringify(ROWS), shape);
  if ("error" in given) throw new Error(given.error);
  const b = bookFrom([["sheet/shape", shape], ...given]);
  for (const [t, list] of b.rows)
    for (const r of list)
      for (const [c, v] of Object.entries(r.cells) as [string, Json][]) {
        if (isFormula(v)) v.formula = kept(v.formula, t, b);
        else if (v?.spill) r.cells[c] = { ...v, spill: kept(`=${v.spill}`, t, b).slice(1) } as never;
      }
  return b;
};
const mine = bookOf();
const files = xlsxOf(mine);
const part = (p: string) => files.find(([name]) => name === p)?.[1].toString("utf8") || "";
const [one, two] = [part("xl/worksheets/sheet1.xml"), part("xl/worksheets/sheet2.xml")];
check(part("xl/workbook.xml").includes('<sheet name="A tab whose name is longer than"') && part("xl/workbook.xml").includes('<sheet name="A tab whose name is longer th 2"'), "a Sheet is an Excel workbook: its tabs' names cut to Excel's 31 characters, and each its own", part("xl/workbook.xml"));
check(/<pane ySplit="1" topLeftCell="A2"/.test(one) && one.includes("<formula1>&quot;Open,Sent&quot;</formula1>") && /sqref="B2:B1048576"/.test(one) && /width="30\.00"/.test(one), "what stays in view, dropdowns and widths", one.slice(0, 900));
check(one.includes("<f>SUM(C2:C3)</f><v>1241</v>") && /t="e"><f>1\/0<\/f><v>#DIV\/0!<\/v>/.test(one) && /<v>46450<\/v>/.test(one) && one.includes("=not a formula") && !one.includes("\u0007") && one.includes("_x005F_x0041_"), "its formulas with what they come to, its dates as Excel counts them, and words that only look like something else", one);
check(/t="array" ref="B1:B2">_xlfn\._xlws\.FILTER\(/.test(two) && /cm="1"><f t="array" ref="C1">SUM\(A1:A3\*2\)/.test(two) && two.includes("_xlfn.LET(_xlpm.rate,2,_xlpm.rate*LEN(&quot;rate&quot;))") && two.includes("_xlfn.MAP(A1:A2,_xlfn.LAMBDA(_xlpm.x,_xlpm.x+1))") && two.includes("<f>SUM(A2:A1048576)</f>") && two.includes("<f>SUMPRODUCT(A1:A2*2)</f>"), "formulas as Excel keeps them: one that fills or reads several cells as an array's, newer functions marked", two);
check(two.includes('IFERROR(__xludf.DUMMYFUNCTION("SPLIT(""a b"","" "")"),"a")'.replaceAll('"', "&quot;")), "and one Excel lacks with the value it had, as Google writes them");
const again = await read("again.xlsx", zip(Object.fromEntries(files)));
const here = (b: Book) => b.shape.tabs.map((t) => rowsIn(b, t.id).map((r) => t.columns.map((c) => ((v) => (v == null ? "" : `${isFormula(v) ? addressed(v.formula, t.id, b) : ""}|${shownIn(v, c, "en-US")}`))(r.cells[c.id]))));
const renamed = { ...mine, shape: { ...shape, tabs: shape.tabs.map((t, i) => ({ ...t, name: again.tabs?.[i].name })) } } as Book;
const [was, now] = [here(renamed), again.book ? here(again.book) : []];
check(!again.error && again.notes.length === 0, "read back, nothing's left out", again.error || again.notes);
const off = was.flatMap((t, i) => t.flatMap((r, y) => r.flatMap((s, n) => (s === (now[i]?.[y]?.[n] ?? "") ? [] : [[i, y, n, s, now[i]?.[y]?.[n]]]))));
check(JSON.stringify(off) === '[[0,2,3,"|18 Jun 1812","|1812-06-18"],[1,1,1,"|8",""],[1,4,0,"|9",""]]', "and every cell is as it was, but for a day before 1900, which Excel has none of, and what formulas fill, which is worked out again", off);
check(again.tabs[0].columns[1].options?.length === 2 && again.tabs[0].columns[4].type === "checkbox" && again.rows.t1[0].head, "its dropdown, its checkboxes and its header too", again.tabs);

/* ---------- numbers as files have them shown ---------- */

const SHOWN: [number, string, string][] = [
  [5551234567, "(000) 000-0000", "(555) 123-4567"],
  [123456789, "000-00-0000", "123-45-6789"],
  [0.5, "# ?/?", "1/2"],
  [3.14159, "# ??/??", "3 14/99"],
  [2.75, "# ?/4", "2 3/4"],
  [1_234_567, '[>=1000000]0.0,,"M";[>=1000]0.0,"K";0', "1.2M"],
  [4321, '[>=1000000]0.0,,"M";[>=1000]0.0,"K";0', "4.3K"],
  [12, '[>=1000000]0.0,,"M";[>=1000]0.0,"K";0', "12"],
  [1.5, "[h]:mm:ss", "36:00:00"],
  [-0.0625, "[h]:mm", "-1:30"],
  [46450.5, "d-m-y", "4-3-27"],
  [0.00035, "0.00%", "0.04%"],
];
for (const [n, format, want] of SHOWN) check(formatNumber(n, format) === want, `${n} as ${format} is ${want}`, formatNumber(n, format));

/* ---------- on a server ---------- */

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sheet-files-")));
const PORT = testPort(5410, 10);
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(import.meta.dirname, "fake-claude.ts"), AGENTBOOK_CLAUDE_ROUTINES: "0" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_PREVIEW_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env });
const req = async (method: string, p: string, body?: unknown, cookie = ""): Promise<Json> => {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const raw = Buffer.from(await r.arrayBuffer());
  const data = /json/.test(r.headers.get("content-type") || "") ? JSON.parse(raw.toString("utf8")) : {};
  return { ...data, raw, status: r.status, name: /filename="([^"]+)"/.exec(r.headers.get("content-disposition") || "")?.[1], cookie: r.headers.get("set-cookie")?.split(";")[0] };
};
try {
  for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${PORT}/api/health`).catch(() => null))?.ok; i++) await new Promise((r) => setTimeout(r, 100));
  const me = (await req("POST", "/api/auth/test-person", { username: "oscar", display_name: "Oscar" })).cookie;
  fs.writeFileSync(path.join(HOME, "orders.xlsx"), zip(BOOK));
  fs.writeFileSync(path.join(HOME, "orders.csv"), "Item,Qty,Price,Total\nKayak,2,10,=B2*C2\nPaddle,3,4,=B3*C3\n,,,=SUM(D2:D3)\n");
  const take = async (file: string, title: string) => {
    const r = await filesFromDisk(localDisk, path.join(HOME, file));
    if ("error" in r) return { error: r.error } as Json;
    return { notes: r.notes, ...(await req("POST", "/api/pages/artifact", { title, files: Object.fromEntries(Object.entries(r.files).map(([p, b]) => [p, b.toString("base64")])) }, me)) };
  };
  const made = await take("orders.csv", "Orders");
  const book = await take("orders.xlsx", "Order book: 2027");
  check(isUuid(made.id) && book.id && book.notes.length === 3, "a file an agent names becomes a Sheet, and what didn't come is told", made.error || book.error || [made, book]);
  const home = async (id: string, more = "") => {
    const r = await req("GET", `/api/pages/${id}/download${more}`, undefined, me);
    const z = await unzip(r.raw, inflate, { max: 1e8, files: 100 });
    return { ...r, files: "error" in z ? {} : z.files } as Json;
  };
  const out = await home(made.id);
  const csv = await read("orders.xlsx", out.raw);
  check(out.status === 200 && out.name === "Orders.xlsx" && seen(csv)[3][3] === "32" && at(csv, "D4").formula === "=SUM(D2:D3)", "Download gives a Sheet as an Excel file, its formulas calculated", [out.name, seen(csv)]);
  const whole = await home(book.id, "?files=1");
  const back = await home(book.id);
  check(whole.name === "Order book 2027.zip" && Object.keys(whole.files).sort().join() === "rows.json,sheet.json" && back.name === "Order book 2027.xlsx", "or as its own files, to bring back whole", [whole.name, back.name]);
  const [b1, b2] = [1, 2].map((n) => Buffer.from(back.files[`xl/worksheets/sheet${n}.xml`] || "").toString("utf8"));
  check(/<c r="F2"[^>]*><f>D2\*E2\*\(1\+'Team &amp; rates'!\$B\$2\)<\/f><v>2977\.2<\/v>/.test(b1) && /ref="D6:D7"/.test(b1) && /<c r="D7"><v>20<\/v>/.test(b1) && /<c r="E6"><f>[^<]*<\/f><v>3<\/v>/.test(b1) && /<c r="E4" t="str"><f>[^<]*COMPUTED_VALUE[^<]*<\/f><v>b<\/v>/.test(b2), "what formulas come to is worked out here: a name's cell, an array's, a function of Google's that fills two", [b1, b2]);
} finally {
  server.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
