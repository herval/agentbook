#!/usr/bin/env node
// A Sheet's formulas calculated (server/sheet-calc.ts), with the engine agentbook builds (web/calc/) and no server:
// everyday formulas with answers worked out by hand, the functions of our own (server/sheet-functions.ts), formulas that
// fill other cells, what's kept as it came, and how long long ones take.
// Run: node test/sheet-calc.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { rowsGiven, shapeFrom } from "../plugin/shared/sheet.ts";
import type { Cell, Formula, Shape } from "../plugin/shared/sheet.ts";
import { bookFrom, rowsIn } from "../plugin/shared/sheet-book.ts";
import type { Book } from "../plugin/shared/sheet-book.ts";
import { addressed, kept } from "../plugin/shared/sheet-refs.ts";
import type { Came } from "../server/sheet-calc.ts";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-calc-"));
process.env.AGENTBOOK_HOME = HOME;
process.env.AGENTBOOK_SHEET_CALC_MS = "1500";
const { sheetEngine } = await import("../server/sheet-engine.ts");
const { Calc, TooSlow, hasFormulas } = await import("../server/sheet-calc.ts");
const { clockIn } = await import("../server/sheet-functions.ts");
const { packageAt } = await import("../server/web-assets.ts");

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const engine = (await sheetEngine())!;
check(engine, "the engine is built with the page's files, and starts");

// Its package is found from a worktree inside a checkout, which has none of its own, as Node finds the others.
const checkout = path.join(HOME, "checkout");
const worktree = path.join(checkout, ".claude", "worktrees", "one");
fs.mkdirSync(path.join(checkout, "node_modules", "engine"), { recursive: true });
fs.mkdirSync(worktree, { recursive: true });
check(packageAt("engine", worktree) === path.join(checkout, "node_modules", "engine"), "a worktree has the packages of the checkout it's in", packageAt("engine", worktree));
fs.mkdirSync(path.join(worktree, "node_modules", "engine"), { recursive: true });
check(packageAt("engine", worktree) === path.join(worktree, "node_modules", "engine") && packageAt("no-such-package", worktree) === "", "its own come first, and one that's nowhere isn't found");

// A workbook of what each cell holds: "=…" is a formula, as it's typed.
type Given = string | number | boolean | null | object;
const bookOf = (tabs: Record<string, Given[][]>, timeZone?: string): Book => {
  const names = Object.keys(tabs);
  const shape = shapeFrom({ ...(timeZone ? { timeZone } : {}), tabs: names.map((name, i) => ({ id: `t${i + 1}`, name, columns: Array.from({ length: Math.max(...tabs[name].map((r) => r.length), 1) }, (_, x) => ({ id: `c${x + 1}` })) })) }) as Shape;
  const rows = rowsGiven(JSON.stringify(Object.fromEntries(names.map((name, i) => [`t${i + 1}`, tabs[name].map((r) => ({ cells: Object.fromEntries(r.flatMap((v, x) => (v == null ? [] : [[`c${x + 1}`, typeof v === "string" && v.startsWith("=") ? { formula: v, value: null } : v]]))) }))]))), shape);
  if ("error" in rows) throw new Error(rows.error);
  const book = bookFrom([["sheet/shape", shape], ...rows]);
  for (const [tab, list] of book.rows) for (const r of list) for (const c of Object.values(r.cells)) if (c && typeof c === "object" && "formula" in c) c.formula = kept(c.formula, tab, book);
  return book;
};
const putIn = (book: Book, came: Came[]): Came[] => {
  for (const c of came) {
    const row = rowsIn(book, c.tab)[c.y];
    const id = book.shape.tabs.find((t) => t.id === c.tab)!.columns[c.x]?.id;
    if (!row || !id) continue;
    if (c.cell == null) delete row.cells[id];
    else row.cells[id] = c.cell;
  }
  return came;
};
const at = (book: Book, a: string, tab = "t1"): Cell | undefined => rowsIn(book, tab)[Number(a.slice(1)) - 1]?.cells[`c${a.charCodeAt(0) - 64}`];
const val = (book: Book, a: string): unknown => ((c) => (c && typeof c === "object" && "value" in c ? c.value : (c ?? null)))(at(book, a));
const near = (a: unknown, b: unknown) => (typeof a === "number" && typeof b === "number" ? Math.abs(a - b) < 1e-9 * Math.max(1, Math.abs(b)) : JSON.stringify(a) === JSON.stringify(b));

/* ---------- everyday formulas ---------- */

const DATA: Given[][] = [
  ["Item", "Qty", "Price", "Day", "State"],
  ["Paddle", 4, 25.5, { date: "2027-01-15" }, "Sent"],
  ["Kayak", 1, 900, { date: "2027-02-03" }, "Open"],
  ["Vest", 10, 49.9, { date: "2027-02-20" }, "Sent"],
  ["Rope", null, 8, { date: "2027-03-01" }, "Late"],
];
const EVERYDAY: [string, unknown][] = [
  ["=SUM(B2:B5)", 15],
  ["=SUM(B:B)", 15],
  ["=SUM(B3:B)", 11],
  ["=AVERAGE(C2:C5)", 245.85],
  ["=MIN(C2:C5)", 8],
  ["=MAX(C2:C5)", 900],
  ["=COUNT(B2:B5)", 3],
  ["=COUNTA(A2:A5)", 4],
  ["=COUNTBLANK(B2:B5)", 1],
  ["=SUMPRODUCT(B2:B5,C2:C5)", 1501],
  ['=IF(B2>3,"many","few")', "many"],
  ['=IFS(B2>9,"a",B2>3,"b",TRUE,"c")', "b"],
  ['=IFERROR(1/0,"none")', "none"],
  ["=1/0", { error: "#DIV/0!" }],
  ['=COUNTIF(E2:E5,"Sent")', 2],
  ['=SUMIF(E2:E5,"Sent",B2:B5)', 14],
  ['=SUMIFS(C2:C5,E2:E5,"Sent",B2:B5,">5")', 49.9],
  ['=COUNTIFS(E2:E5,"Sent",C2:C5,"<30")', 1],
  ['=AVERAGEIF(E2:E5,"Sent",C2:C5)', 37.7],
  ['=VLOOKUP("Vest",A2:C5,3,FALSE)', 49.9],
  ['=XLOOKUP("Kayak",A2:A5,C2:C5)', 900],
  ['=INDEX(A2:A5,MATCH(900,C2:C5,0))', "Kayak"],
  ['=VLOOKUP("Boat",A2:C5,3,FALSE)', { error: "#N/A" }],
  ["=ROUND(C2/3,2)", 8.5],
  ["=ROUNDUP(8.01,0)", 9],
  ["=MOD(10,4)", 2],
  ["=ABS(-3)", 3],
  ['=CONCATENATE(A2," x",B2)', "Paddle x4"],
  ['=A2&" / "&A3', "Paddle / Kayak"],
  ['=TEXTJOIN(", ",TRUE,A2:A5)', "Paddle, Kayak, Vest, Rope"],
  ["=UPPER(LEFT(A2,3))", "PAD"],
  ['=SUBSTITUTE(A2,"dd","t")', "Patle"],
  ['=TRIM("  a  b ")', "a b"],
  ["=LEN(A2)", 6],
  ["=YEAR(D2)", 2027],
  ["=DATE(2027,2,28)+1", { date: "2027-03-01" }],
  ["=EDATE(D2,1)", { date: "2027-02-15" }],
  ["=EOMONTH(D3,0)+1", { date: "2027-03-01" }],
  ['=WORKDAY(D2,1)&""', "46405"],
  ["=MAX(D2:D5)", { date: "2027-03-01" }],
  ['=XLOOKUP("Vest",A2:A5,D2:D5)', { date: "2027-02-20" }],
  ["=YEAR(EDATE(D2,12))", 2028],
  ["=D3-D2", 19],
  ['=TEXT(0.256,"0.0%")', "25.6%"],
  ['=AND(B2>1,OR(C2>100,E2="Sent"))', true],
  ["=DATE(2027,2,28)", { date: "2027-02-28" }],
  ["=TIME(14,30,0)", { time: "14:30:00" }],
  ["=DATE(2027,2,28)+TIME(6,0,0)", { dateTime: "2027-02-28T06:00:00" }],
];
{
  const book = bookOf({ Orders: DATA, Try: EVERYDAY.map(([f]) => [f.replace(/(?<![A-Za-z"(,!$])([A-E])(\d*):([A-E])(\d*)/g, "Orders!$1$2:$3$4").replace(/(?<=[(,])([A-E])(\d*):([A-E])(\d*)/g, "Orders!$1$2:$3$4").replace(/(?<![A-Za-z"!:$0-9])([A-E][2-5])(?![0-9:(])/g, "Orders!$1")]) });
  const calc = new Calc(engine, book);
  putIn(book, calc.load(book));
  const wrong = EVERYDAY.map(([f, want], i) => ({ f, want, got: (rowsIn(book, "t2")[i].cells.c1 as Formula).value })).filter((x) => !near(x.got, x.want));
  check(wrong.length === 0, `${EVERYDAY.length} everyday formulas come to what they should, across tabs`, wrong);
  calc.free();
}

/* ---------- functions of our own ---------- */

const OWN: [string, unknown][] = [
  ['=REGEXMATCH("ab-12","\\d+")', true],
  ['=REGEXMATCH("ab","(?i)AB")', true],
  ['=REGEXEXTRACT("order 1204","\\d+")', "1204"],
  ['=REGEXREPLACE("a1b22","\\d+","#")', "a#b#"],
  ['=REGEXTEST("abc","^a")', true],
  ['=REGEXMATCH("a","(")', { error: "#VALUE!" }],
  ['=REGEXEXTRACT("2026-03-14","(\\d+)-(\\d+)")', "2026"],
  ['=REGEXREPLACE("Ana Lima","(\\w+) (\\w+)","$2, $1")', "Lima, Ana"],
  ['=ROWS(REGEXEXTRACT("a1b22c3","\\d+",1))', 3],
  ['=JOIN("-",1,"b",TRUE)', "1-b-TRUE"],
  ['=ISEMAIL("ana@example.com")', true],
  ['=ISEMAIL("ana@")', false],
  ['=ISURL("https://example.com/a?b=1")', true],
  ["=ISBETWEEN(5,1,5)", true],
  ["=ISBETWEEN(5,1,5,TRUE,FALSE)", false],
  ["=TO_DATE(46446)", { date: "2027-02-28" }],
  ["=EPOCHTODATE(1803081600)", { date: "2027-02-20" }],
  ['=COUNTUNIQUE(1,1,"a","A",2)', 4],
  ["=AVERAGE.WEIGHTED(10,1,20,3)", 17.5],
  ['=ENCODEURL("a b&c")', "a%20b%26c"],
  ["=SUM(ARRAYFORMULA(SEQUENCE(3,1)*2))", 12],
  ["=SUM(SORTN(SEQUENCE(5,1),2,0,1,FALSE))", 9],
  ["=ADD(2,3)", 5],
  ['=IFERROR(REGEXEXTRACT("a","b"),"none")', "none"],
];
{
  const book = bookOf({ One: OWN.map(([f]) => [f]) });
  const calc = new Calc(engine, book);
  putIn(book, calc.load(book));
  const wrong = OWN.map(([f, want], i) => ({ f, want, got: val(book, `A${i + 1}`) })).filter((x) => !near(x.got, x.want));
  check(wrong.length === 0, `${OWN.length} with functions the engine lacks, given by agentbook`, wrong);
  const t = performance.now();
  const bad = bookOf({ One: Array.from({ length: 60 }, () => ['=REGEXMATCH(REPT("a",40)&"b","(a+)+$")']) });
  const slow = new Calc(engine, bad);
  let said = "";
  try {
    putIn(bad, slow.load(bad));
    said = JSON.stringify(val(bad, "A1"));
  } catch (e) {
    said = e instanceof TooSlow ? "slow" : String(e);
  }
  check(performance.now() - t < 1000 && said === "false", `a pattern that would take for ever elsewhere has its answer (${Math.round(performance.now() - t)} ms for 60)`, said);
  for (const c of [calc, slow]) c.free();
}

/* ---------- edits, and cells a formula fills ---------- */
{
  const book = bookOf({ One: [["x", 1, "=SUM(B1:B3)"], ["y", 2, "=SEQUENCE(2,2)"], ["z", 3, null, null], [null, null, "=C1*2"]] });
  const calc = new Calc(engine, book);
  putIn(book, calc.load(book));
  check(val(book, "C1") === 6 && val(book, "C4") === 12 && JSON.stringify(["C2", "D2", "C3", "D3"].map((a) => val(book, a))) === "[1,2,3,4]" && addressed((at(book, "D3") as { spill: string }).spill, "t1", book) === "C2", "a formula fills the cells beside it, each saying which fills it");
  const edit = (a: string, v: Given | null) => {
    const row = rowsIn(book, "t1")[Number(a[1]) - 1];
    const c = `c${a.charCodeAt(0) - 64}`;
    if (v == null) delete row.cells[c];
    else row.cells[c] = (typeof v === "string" && v.startsWith("=") ? { formula: kept(v, "t1", book), value: null } : v) as Cell;
    return putIn(book, calc.set(book, [{ tab: "t1", y: Number(a[1]) - 1, x: a.charCodeAt(0) - 65 }])).map((x) => `${"ABCDEF"[x.x]}${x.y + 1}`).sort().join();
  };
  check(edit("B1", 10) === "C1,C4" && val(book, "C4") === 30, "an edit says which cells changed, and no others");
  check(edit("D3", "in the way") === "C2,C3,D2" && JSON.stringify(val(book, "C2")) === '{"error":"#SPILL!"}' && at(book, "C3") === undefined, "something in the way of one that fills cells empties the rest");
  edit("D3", null);
  check(val(book, "D3") === 4 && val(book, "C2") === 1, "…and taken away, they're filled again");
  edit("C2", "gone");
  check([at(book, "D2"), at(book, "C3"), at(book, "D3")].every((c) => c === undefined), "the formula written over, so is what it filled");
  edit("C2", "=C1");
  edit("B1", "=C2");
  check(JSON.stringify([val(book, "B1"), val(book, "C1")]) === '[{"error":"#CIRC!"},{"error":"#CIRC!"}]', "formulas that go round in a circle say so");
  edit("B1", 1);
  check(val(book, "C1") === 6, "…and stop when the circle's broken");
  calc.free();
}

/* ---------- kept as it came ---------- */
{
  const book = bookOf({ One: [[{ formula: "=BONDTHING(1)", value: 7 }], ["=A1+1"], ["=BONDTHING(2)"], [{ formula: "=RAND()", value: 0.25 }], ["=RAND()"]] });
  const calc = new Calc(engine, book);
  putIn(book, calc.load(book));
  check(val(book, "A1") === 7 && (at(book, "A1") as Formula).kept && val(book, "A2") === 8, "a formula with a function agentbook lacks keeps the value it came with, marked, and others go by it");
  check(JSON.stringify(val(book, "A3")) === '{"error":"#NAME?"}', "without one it's #NAME?");
  const was = val(book, "A5");
  check(val(book, "A4") === 0.25 && typeof was === "number" && calc.set(book, [{ tab: "t1", y: 1, x: 0 }]).length === 0 && val(book, "A5") === was, "a random number stays until its cell is written");
  calc.free();
  const clock = bookOf({ One: [["=TODAY()"], ["=NOW()"], ["=HOUR(NOW())"], ['=TODAY()+7&"(TODAY()"'], ["=TODAY()+1-TODAY()"]] }, "Pacific/Auckland");
  const c = new Calc(engine, clock);
  putIn(clock, c.load(clock));
  check(c.clock && JSON.stringify(val(clock, "A1")) === JSON.stringify({ date: clockIn("Pacific/Auckland").toISOString().slice(0, 10) }) && val(clock, "A3") === clockIn("Pacific/Auckland").getUTCHours() && val(clock, "A5") === 1, "today is today in the Sheet's time zone", [val(clock, "A1"), val(clock, "A2")]);
  c.free();
  check(hasFormulas(book) && !hasFormulas(bookOf({ One: [[1]] })), "a Sheet without a formula needs no calculator");
  // Formualizer's workbook starts with a Sheet1 of its own.
  const named = bookOf({ Other: [["=sheet1!A1+SHEET1!B1"]], sheet1: [[4, 5]] });
  const c1 = new Calc(engine, named);
  putIn(named, c1.load(named));
  check(val(named, "A1") === 9, "a tab called sheet1 is calculated with as any other", val(named, "A1"));
  c1.free();
}

/* ---------- long ones ---------- */
{
  const ms = async (f: () => void) => {
    const t = performance.now();
    f();
    return Math.round(performance.now() - t);
  };
  const list = bookOf({ List: [["Name", "Team", "Same team"], ...Array.from({ length: 1327 }, (_, i) => [`Person ${i}`, `Team ${i % 40}`, `=COUNTIF(B$2:B$1328,B${i + 2})`])] });
  const a = new Calc(engine, list);
  const load1 = await ms(() => putIn(list, a.load(list)));
  rowsIn(list, "t1")[1].cells.c2 = "Team 5";
  let n = 0;
  const edit1 = await ms(() => (n = putIn(list, a.set(list, [{ tab: "t1", y: 1, x: 1 }])).length));
  check(val(list, "C2") === 35 && n === 34 + 34 && load1 < 3000 && edit1 < 400, `1,327 rows that each count their team: ${load1} ms to load, ${edit1} ms an edit`, { n, v: val(list, "C2") });
  a.free();
  const rows = 5000;
  const model = bookOf({ Model: Array.from({ length: rows }, (_, i) => [i, i % 500, `=SUM(A${i + 1}:B${i + 1})`, `=IF(C${i + 1}>100,"big","small")`, i ? `=E${i}+A${i + 1}` : "=A1", `=VLOOKUP(B${i + 1},A$1:B$500,2,FALSE)`, `=C${i + 1}*2`]) });
  const b = new Calc(engine, model);
  const load2 = await ms(() => putIn(model, b.load(model)));
  rowsIn(model, "t1")[4000].cells.c1 = 1;
  const edit2 = await ms(() => putIn(model, b.set(model, [{ tab: "t1", y: 4000, x: 0 }])));
  check(val(model, "E5000") === (rows * (rows - 1)) / 2 - 4000 + 1 && load2 < 5000 && edit2 < 400, `25,000 formulas: ${load2} ms to load, ${edit2} ms an edit that changes 1,000 of them`, val(model, "E5000"));
  b.free();
  const heavy = bookOf({ One: Array.from({ length: 6000 }, (_, i) => [i, `=SUMPRODUCT((A$1:A$6000>A${i + 1})*(A$1:A$6000<99999)*A$1:A$6000)`]) });
  const h = new Calc(engine, heavy);
  let threw = false;
  const took = await ms(() => {
    try {
      h.load(heavy);
    } catch (e) {
      threw = e instanceof TooSlow;
    }
  });
  check(threw && took < 3000, `one that takes too long is stopped (${took} ms)`);
  h.free();
}
fs.rmSync(HOME, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
