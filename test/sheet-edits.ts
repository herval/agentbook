// A Sheet's edits and the cells its formulas name (plugin/shared/sheet-edits.ts, sheet-refs.ts), and its charts, colors by a
// rule and merged cells (sheet-looks.ts), with no server: each edit and what it does to them, tried on thousands at random.
import assert from "node:assert/strict";
import { shapeFrom } from "../plugin/shared/sheet.ts";
import type { Cell } from "../plugin/shared/sheet.ts";
import { rowsIn } from "../plugin/shared/sheet-book.ts";
import type { Book } from "../plugin/shared/sheet-book.ts";
import { EditError, applyEdits, changesIn, sortedBy } from "../plugin/shared/sheet-edits.ts";
import type { Edit } from "../plugin/shared/sheet-edits.ts";
import { mergedIn } from "../plugin/shared/sheet-looks.ts";
import { addressed, functionsIn, kept, refsIn, shifted } from "../plugin/shared/sheet-refs.ts";
import { bookOf, typedIn } from "./sheet-sample.ts";
import type { Typed } from "./sheet-sample.ts";

let n = 0;
const ok = (cond: unknown, label: string) => {
  assert.ok(cond, label);
  console.log(`  ok ${label}`);
  n++;
};
const is = (got: unknown, want: unknown, label: string) => {
  assert.deepEqual(got, want, label);
  console.log(`  ok ${label}`);
  n++;
};

const edit = (book: Book, ...edits: Edit[]) => applyEdits(book, edits);
const fails = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof EditError) return e.message;
    throw e;
  }
  return "";
};

/* ---------- what a formula names ---------- */

const b = bookOf({ One: [[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12], [13, 14, 15]], "It's 2": [[1], [2]] });
for (const [typed, as] of [
  ["=SUM(B2:B4)", "=SUM(«c2.r2:c2.r4»)"],
  ["=$A$1+B$2", "=«$c1.$r1»+«c2.$r2»"],
  ["=SUM(B2:B)", "=SUM(«c2.r2:c2»)"],
  ["=SUM(A:A)", "=SUM(«c1:c1»)"],
  ["=SUM(2:3)", "=SUM(«.r2:.r3»)"],
  ["='It''s 2'!A1", "=«t2!c1.r1»"],
  ["=LOG10(A1)", "=LOG10(«c1.r1»)"],
  ['="B2"&B2', '="B2"&«c2.r2»'],
  ["=B40", "=«c2.#40»"],
  ["=AA3", "=«#27.r3»"],
  ["=SUM(A1,1E5)", "=SUM(«c1.r1»,1E5)"],
  ["=Nope!A1", "=Nope!A1"],
  ['="«x»"&A1', '="««x»"&«c1.r1»'],
]) {
  const k = kept(typed, "t1", b);
  ok(k === as && addressed(k, "t1", b) === typed, `${typed} is kept as ${as}, and reads back`);
}
is(kept("=SUM(B4:A2)", "t1", b), "=SUM(«c1.r2:c2.r4»)", "A range typed the other way round has its corners in order");
is(shifted("=A1+$A1+A$1+$A$1+One!B2:B3+A:A", 2, 1), "=B3+$A3+B$1+$A$1+One!C4:C5+B:B", "A formula filled down and across moves what has no $");
is(shifted("=A1", -1, 0), "=#REF!", "…and names nothing above the first row");
is(functionsIn('=IF(SUM(A1)>1,"NO(",AVERAGE.WEIGHTED(B1:B2))'), ["IF", "SUM", "AVERAGE.WEIGHTED"], "Its functions are found, and not in quoted words");
is(refsIn("=SUM(B2:B4)+One!C1").map((r) => [r.tab, r.area.top, r.area.bottom, r.area.left]), [[null, 1, 3, 1], ["One", 0, 0, 2]], "What a formula names is found");

/* ---------- each edit ---------- */

const sums = () => bookOf({ One: [["a", 1], ["b", 2], ["c", 3], ["total", "=SUM(B1:B3)"], ["first", "=B1"], ["far", "=B20"]], Two: [["=One!B2", "=SUM(One!B2:B)"]] });
const formulasIn = (book: Book) => Object.fromEntries(rowsIn(book, "t1").flatMap((r) => (typeof r.cells.c2 === "object" && r.cells.c2 && "formula" in r.cells.c2 ? [[r.cells.c1, addressed(r.cells.c2.formula, "t1", book)]] : [])));
{
  const was = sums();
  const { book, moved } = edit(was, { kind: "insertRows", tab: "t1", after: "r1", rows: [{ id: "n1", cells: { c1: "new", c2: 9 } }, { id: "n2" }] });
  is(formulasIn(book), { total: "=SUM(B1:B5)", first: "=B1", far: "=B22" }, "Rows put in a range widen it, and a blank cell past the end moves down too");
  is(typedIn(book, "t2"), [["=One!B4", "=SUM(One!B4:B)"]], "…and what another tab names follows");
  ok(moved && typedIn(was)[3][1] === "=SUM(B1:B3)", "The workbook it was given is as it was");
  const c = changesIn(was, book);
  ok(c.rows.length === 3 && c.rows.some(([p]) => p === "t1/r6") && !c.gone.length && !c.shape, "Only the new rows, and the one whose formula changed, are written");
}
{
  const { book, moved } = edit(sums(), { kind: "insertRows", tab: "t1", after: "r6", rows: Array.from({ length: 14 }, (_, i) => ({ id: `n${i}` })) });
  ok(!moved && formulasIn(book).far === "=B20", "Rows after the last one move nothing");
  const last = edit(book, { kind: "insertRows", tab: "t1", after: null, rows: [{ id: "top" }] }).book;
  is(formulasIn(last).far, "=B21", "…and a cell named while there was no row there follows the row that came");
}
{
  const was = sums();
  const first = edit(was, { kind: "deleteRows", tab: "t1", rows: ["r1"] });
  is(formulasIn(first.book), { total: "=SUM(B1:B2)", first: "=#REF!", far: "=B19" }, "A deleted row leaves the range that began with it, and is #REF! where it was named alone");
  is(formulasIn(edit(was, { kind: "deleteRows", tab: "t1", rows: ["r1", "r2", "r3"] }).book).total, "=SUM(#REF!)", "A range with no row left is #REF!");
  is(typedIn(edit(was, { kind: "deleteRows", tab: "t1", rows: ["r2"] }).book, "t2")[0], ["=One!#REF!".slice(0, 0) + "=#REF!", "=SUM(One!B2:B)"], "From another tab too; one with no end starts at the next row");
}
{
  const was = sums();
  const down = edit(was, { kind: "moveRows", tab: "t1", rows: ["r1"], after: "r5" });
  is(typedIn(down.book).map((r) => r[0]), ["b", "c", "total", "first", "a", "far"], "A row moves after another");
  is(formulasIn(down.book), { total: "=SUM(B1:B2)", first: "=B5", far: "=B20" }, "…a formula that names it alone follows, and a range it began doesn't stretch to it");
  is(formulasIn(edit(was, { kind: "moveRows", tab: "t1", rows: ["r1", "r2", "r3"], after: "r6" }).book).total, "=SUM(B4:B6)", "A range moved whole is the same rows");
  const order = edit(was, { kind: "moveRows", tab: "t1", rows: ["r1"], after: "r3" }).book;
  is([formulasIn(order), typedIn(order, "t2")], [{ total: "=SUM(B1:B3)", first: "=B3", far: "=B20" }, [["=One!B1", "=SUM(One!B1:B)"]]], "Put in another order, its rows are all in the range still");
  is(formulasIn(edit(order, { kind: "moveRows", tab: "t1", rows: ["r1"], after: null }).book), formulasIn(was), "…and back");
  const among = edit(was, { kind: "moveRows", tab: "t1", rows: ["r4"], after: "r1" }).book;
  is(formulasIn(edit(among, { kind: "moveRows", tab: "t1", rows: ["r4"], after: "r3" }).book).total, "=SUM(B1:B3)", "A total that was among its cells is out of them, once it's back under them");
}
{
  const was = bookOf({ One: [["n", "x", "twice", "share"], ["c", 3, "=B2*2", "=B2/B$5"], ["a", 1, "=B3*2", "=B3/B$5"], ["b", 2, "=B4*2", "=B4/B$5"], ["sum", "=SUM(B2:B4)", null, "=B2"]] });
  const rows = rowsIn(was, "t1").slice(1, 4);
  is(sortedBy(rows, "c1", false, "en-US"), ["r3", "r4", "r2"], "Rows are put in order by a column");
  const s = edit(was, { kind: "orderRows", tab: "t1", rows: sortedBy(rows, "c1", false, "en-US") });
  is(typedIn(s.book), [["n", "x", "twice", "share"], ["a", 1, "=B2*2", "=B2/B$5"], ["b", 2, "=B3*2", "=B3/B$5"], ["c", 3, "=B4*2", "=B4/B$5"], ["sum", "=SUM(B2:B4)", null, "=B2"]], "Sorted, each formula goes by its own row, and one outside names the same places");
  ok(changesIn(was, s.book).rows.length === 4, "Only the rows that moved, and the formula outside them, are written");
  const mixed = bookOf({ One: [["b10"], [null], [true], ["b9"], [5], ["=1/0"], ["B1"]] });
  is(sortedBy(rowsIn(mixed, "t1"), "c1", true, "en-US"), ["r3", "r1", "r4", "r7", "r5", "r2", "r6"], "Downwards, blank ones are last still");
}
{
  const was = bookOf({ One: [[1, 2, 3, "=SUM(A1:C1)", "=B1", "=Z1"]] });
  const ins = edit(was, { kind: "insertColumns", tab: "t1", after: "c1", columns: [{ id: "n1", width: 80 }], cells: [["r1", "n1", 7]] });
  is(typedIn(ins.book), [[1, 7, 2, 3, "=SUM(A1:D1)", "=C1", "=AA1"]], "A column put in moves what's right of it");
  const del = edit(was, { kind: "deleteColumns", tab: "t1", columns: ["c1", "c2"] });
  is(typedIn(del.book), [[3, "=SUM(A1:A1)", "=#REF!", "=X1"]], "Deleted columns take their cells, and leave a range what's left");
  const mv = edit(was, { kind: "moveColumns", tab: "t1", columns: ["c2"], after: "c5" });
  is(typedIn(mv.book), [[1, 3, "=SUM(A1:B1)", "=E1", 2, "=Z1"]], "A column moves as a row does");
  is(typedIn(edit(was, { kind: "moveColumns", tab: "t1", columns: ["c1"], after: "c3" }).book), [[2, 3, 1, "=SUM(A1:C1)", "=A1", "=Z1"]], "…and is still in a range it's moved in");
  ok(/one column at least/.test(fails(() => edit(was, { kind: "deleteColumns", tab: "t1", columns: was.shape.tabs[0].columns.map((c) => c.id) }))), "The last one stays");
}
{
  const was = sums();
  const del = edit(was, { kind: "deleteTab", tab: "t1" });
  is(typedIn(del.book, "t2"), [["=#REF!", "=SUM(#REF!)"]], "A tab that's deleted is #REF! where it was named");
  is(typedIn(edit(was, { kind: "renameTab", tab: "t1", name: "This year's" }).book, "t2"), [["='This year''s'!B2", "=SUM('This year''s'!B2:B)"]], "A renamed tab is named so in every formula");
  const early = edit(was, { kind: "writeCells", tab: "t1", cells: [["r5", "c2", { formula: kept("=Later!A1", "t1", was), value: null }]] }, { kind: "addTab", tab: { id: "t9", name: "Later", columns: [{ id: "a" }] }, after: "t2", rows: [{ id: "q", cells: { a: 4 } }] }, { kind: "insertRows", tab: "t9", after: null, rows: [{ id: "p" }] });
  is(formulasIn(early.book).first, "=Later!A2", "A formula may name a tab before there is one");
  ok(/already/.test(fails(() => edit(was, { kind: "renameTab", tab: "t2", name: "one" }))) && /one tab at least/.test(fails(() => edit(was, { kind: "deleteTab", tab: "t1" }, { kind: "deleteTab", tab: "t2" }))), "Two tabs can't have one name, and the last one stays");
  is(edit(was, { kind: "moveTabs", tabs: ["t1"], after: "t2" }).book.shape.tabs.map((t) => t.id), ["t2", "t1"], "Tabs change places");
}
{
  const was = bookOf({ One: [["Name", "Done"], ["x", true]] });
  const t = (x: Book) => x.shape.tabs[0];
  const set = edit(was, { kind: "setColumn", tab: "t1", column: "c2", to: { type: "dropdown", options: [{ label: "Yes", color: "green" }], width: 90 } }, { kind: "setFrozen", tab: "t1", rows: 1 }, { kind: "setHeader", tab: "t1", rows: ["r1"], head: true });
  ok(t(set.book).columns[1].type === "dropdown" && t(set.book).frozen?.rows === 1 && rowsIn(set.book, "t1")[0].head && !set.moved, "A column gets a type, and rows are frozen and made a header");
  const un = applyEdits(set.book, [{ kind: "setHeader", tab: "t1", rows: ["r1"], head: false }, { kind: "setFrozen", tab: "t1", rows: 0 }, { kind: "setColumn", tab: "t1", column: "c2", to: { type: null, options: null, width: null } }]).book;
  is([t(un), rowsIn(un, "t1").map((r) => !!r.head)], [t(was), [false, false]], "…and none of it any more");
  ok(/options/.test(fails(() => edit(was, { kind: "setColumn", tab: "t1", column: "c1", to: { type: "dropdown" } }))), "A dropdown without options is refused");
  const more = shapeFrom({ tabs: [{ id: "t1", name: "One", columns: [{ id: "c1" }, { id: "c2" }], frozen: { columns: 1, shade: "teal" } }] });
  if ("error" in more) throw new Error(more.error);
  const from = { ...was, shape: more };
  for (const [e, says] of [
    [{ kind: "setFrozen", tab: "t1", rows: 2, columns: 0 }, { rows: 2, shade: "teal" }],
    [{ kind: "setFrozen", tab: "t1", columns: 0 }, { shade: "teal" }],
    [{ kind: "deleteColumns", tab: "t1", columns: ["c1"] }, { shade: "teal" }],
    [{ kind: "insertColumns", tab: "t1", after: null, columns: [{ id: "c9" }] }, { columns: 2, shade: "teal" }],
  ] as [Edit, object][])
    is(t(edit(from, e).book).frozen, says, `What agentbook doesn't know of a tab's frozen part stays: ${e.kind}`);
}
{
  const was = sums();
  ok(/gone/.test(fails(() => edit(was, { kind: "writeCells", tab: "t1", cells: [["r1", "c1", "x"], ["zz", "c1", "x"]] }))) && typedIn(was)[0][0] === "a", "An edit that can't be made changes nothing");
  ok(/can't hold/.test(fails(() => edit(was, { kind: "writeCells", tab: "t1", cells: [["r1", "c1", { date: "yesterday" }]] }))), "What a cell can't hold is refused");
  ok(/25,000/.test(fails(() => edit(was, { kind: "insertRows", tab: "t1", after: "r6", rows: Array.from({ length: 25_000 }, (_, i) => ({ id: `n${i}` })) }))), "So are more rows than a Sheet holds");
  const spilled = bookOf({ One: [[1], [2]] });
  rowsIn(spilled, "t1")[1].cells.c1 = { spill: "«c1.r1»", value: 2 };
  is(changesIn(spilled, edit(spilled, { kind: "writeCells", tab: "t1", cells: [["r2", "c1", null]] }).book).rows, [], "Clearing a cell that a formula fills changes nothing");
}

/* ---------- what else names cells ---------- */

// "One" has a chart, a color by a rule and merged cells, and "Two" a chart of One's cells.
const looks = (): Book => {
  const book = bookOf({ One: [["Costs", null, null], ["Jan", 10, 3], ["Feb", 20, 4], ["Mar", 30, 5], ["Q2", 40, 6], [null, 50, 7], [null, 60, 8], ["Total", "=SUM(B2:B7)", null]], Two: [[1]] });
  const chart = { id: "k1", kind: "bar", title: "Costs", x: "A2:A4", series: [{ values: "B2:B4", color: "teal" }, { values: "C2:C4" }], at: "E2:H9" };
  const [one, two] = book.shape.tabs;
  Object.assign(one, { charts: [chart], conditionalFormats: [{ range: "B2:B7", when: { ">": 25 }, style: { fill: "red" } }, { range: "A2:A7", when: { column: "c3", ">": 5 }, style: { fill: "teal" } }] });
  Object.assign(two, { charts: [{ kind: "scatter", x: "One!B2:B4", series: [{ values: "One!C2:C4" }], at: "C1:F6" }] });
  Object.assign(rowsIn(book, "t1")[0], { merged: { c1: { columns: 3 } }, styles: { c1: { fill: "blue" } } });
  Object.assign(rowsIn(book, "t1")[4], { merged: { c1: { rows: 3 } }, styles: { c1: { color: "#224466" } } });
  return book;
};
type Looks = { charts?: { x?: string; at: string; series: { values: string }[] }[]; conditionalFormats?: { range: string }[] };
const saidOf = (book: Book, tab = "t1") => ((t) => ({ charts: (t.charts || []).map((c) => [c.x, ...c.series.map((s) => s.values), c.at]), rules: (t.conditionalFormats || []).map((r) => r.range), merged: mergedIn(book, tab).map((m) => `${m.row} ${m.column} ${m.area.bottom - m.area.top + 1}x${m.area.right - m.area.left + 1}`) }))(book.shape.tabs.find((t) => t.id === tab) as unknown as Looks);
{
  const was = looks();
  const said = saidOf(was);
  const put = edit(was, { kind: "insertRows", tab: "t1", after: null, rows: [{ id: "n1" }, { id: "n2" }] }).book;
  is(saidOf(put), { charts: [["A4:A6", "B4:B6", "C4:C6", "E4:H11"]], rules: ["B4:B9", "A4:A9"], merged: ["r1 c1 1x3", "r5 c1 3x1"] }, "Rows put in above them move what a chart draws, where it lies, and what a rule colors");
  is(saidOf(put, "t2").charts, [["One!B4:B6", "One!C4:C6", "C1:F6"]], "…in a chart on another tab too, which stays where it lies");
  is(saidOf(edit(was, { kind: "insertRows", tab: "t1", after: "r3", rows: [{ id: "n1" }] }).book).charts, [["A2:A5", "B2:B5", "C2:C5", "E2:H10"]], "One put in among them is drawn too");
  is(saidOf(edit(was, { kind: "insertRows", tab: "t1", after: "r5", rows: [{ id: "n1" }] }).book).merged, ["r1 c1 1x3", "r5 c1 4x1"], "…and under a merged cell when that goes past it");
  const side = edit(was, { kind: "insertColumns", tab: "t1", after: "c1", columns: [{ id: "n1" }] }).book;
  is(saidOf(side), { charts: [["A2:A4", "C2:C4", "D2:D4", "F2:I9"]], rules: ["C2:C7", "A2:A7"], merged: ["r1 c1 1x4", "r5 c1 3x1"] }, "A column does the same");
  is(saidOf(was), said, "The workbook it was given is as it was");
  ok(changesIn(was, put).shape && changesIn(was, put).rows.length === 2, "Only the shape and the new rows are written");
  is(edit(was, { kind: "insertRows", tab: "t1", after: "r8", rows: [{ id: "n1" }] }).book.shape, was.shape, "Rows after the last one change none of it");
}
{
  const was = looks();
  const less = edit(was, { kind: "deleteRows", tab: "t1", rows: ["r2", "r3"] }).book;
  is(saidOf(less), { charts: [["A2:A2", "B2:B2", "C2:C2", "E2:H7"]], rules: ["B2:B5", "A2:A5"], merged: ["r1 c1 1x3", "r5 c1 3x1"] }, "Deleted rows leave a chart what's left");
  const none = edit(was, { kind: "deleteRows", tab: "t1", rows: ["r2", "r3", "r4"] }).book;
  is([saidOf(none).charts, saidOf(none, "t2").charts, "charts" in none.shape.tabs[0]], [[], [], false], "A chart goes with the last of its cells");
  const cut = edit(was, { kind: "deleteColumns", tab: "t1", columns: ["c3"] }).book;
  is([saidOf(cut), saidOf(cut, "t2").charts], [{ charts: [["A2:A4", "B2:B4", "D2:G9"]], rules: ["B2:B7"], merged: ["r1 c1 1x2", "r5 c1 3x1"] }, []], "A deleted column takes the chart's line, the rule that looks at it, and a scatter that has nothing left");
  is(saidOf(edit(was, { kind: "deleteColumns", tab: "t1", columns: ["c1"] }).book).charts, [[undefined, "A2:A4", "B2:B4", "D2:G9"]], "Without its labels a chart still draws its numbers");
  const first = edit(was, { kind: "deleteRows", tab: "t1", rows: ["r5"] }).book;
  is([saidOf(first).merged, rowsIn(first, "t1")[4]], [["r1 c1 1x3", "r6 c1 2x1"], { ...rowsIn(was, "t1")[5], cells: { c1: "Q2", c2: 50, c3: 7 }, merged: { c1: { rows: 2 } }, styles: { c1: { color: "#224466" } } }], "What a merged cell says goes to the next of its rows, when the first is deleted");
  const next = edit(was, { kind: "deleteColumns", tab: "t1", columns: ["c1"] }).book;
  is([saidOf(next).merged, rowsIn(next, "t1")[0].cells, typedIn(next)[4]], [["r1 c2 1x2"], { c2: "Costs" }, [40, 6]], "…or of its columns");
  is(saidOf(edit(was, { kind: "deleteRows", tab: "t1", rows: ["r6", "r7"] }).book).merged, ["r1 c1 1x3"], "One that's down to a cell isn't merged any more");
}
{
  const was = looks();
  const up = edit(was, { kind: "moveRows", tab: "t1", rows: ["r2", "r3", "r4"], after: "r7" }).book;
  is(saidOf(up), { charts: [["A5:A7", "B5:B7", "C5:C7", "E2:H9"]], rules: ["B2:B7", "A2:A7"], merged: ["r1 c1 1x3", "r5 c1 3x1"] }, "Rows that move take along what a chart draws, and not where it lies");
  is(saidOf(edit(was, { kind: "moveRows", tab: "t1", rows: ["r8"], after: "r1" }).book).charts, [["A2:A5", "B2:B5", "C2:C5", "E2:H9"]], "One that's moved in under the header is drawn too");
  is(edit(was, { kind: "moveRows", tab: "t1", rows: ["r2", "r3"], after: "r1" }).book, was, "Rows that are there already move nothing");
  const flat = edit(was, { kind: "deleteRows", tab: "t1", rows: ["r1"] }).book;
  const left = edit(flat, { kind: "moveColumns", tab: "t1", columns: ["c2"], after: "c3" }, { kind: "renameTab", tab: "t1", name: "This year" }).book;
  is([saidOf(left).charts, saidOf(left, "t2").charts], [[["A1:A3", "C1:C3", "B1:B3", "E1:H8"]], [["'This year'!C1:C3", "'This year'!B1:B3", "C1:F6"]]], "A column does too, and a tab with another name is called that");
  is(saidOf(edit(was, { kind: "deleteTab", tab: "t1" }).book, "t2").charts, [], "What a tab that's deleted had goes from the charts of others");
}
{
  const was = looks();
  is(fails(() => edit(was, { kind: "moveRows", tab: "t1", rows: ["r6"], after: "r1" })), "Rows 5 to 7 share a merged cell: move them together.", "A merged cell's rows move together");
  is(fails(() => edit(was, { kind: "moveRows", tab: "t1", rows: ["r2"], after: "r5" })), "Rows 5 to 7 share a merged cell, so nothing goes between them.", "…and nothing goes in among them");
  is(fails(() => edit(was, { kind: "moveColumns", tab: "t1", columns: ["c1"], after: "c3" })), "Columns A to C share a merged cell: move them together.", "Its columns are the same");
  is(fails(() => edit(was, { kind: "orderRows", tab: "t1", rows: ["r7", "r6", "r5", "r4"] })), "Rows 5 to 7 share a merged cell (A5), so they can't be sorted.", "Rows that share one aren't sorted");
  is(saidOf(edit(was, { kind: "orderRows", tab: "t1", rows: ["r4", "r3", "r2"] }).book), saidOf(was), "Those a chart draws are, and it draws them in their new order");
  is(fails(() => edit(was, { kind: "writeCells", tab: "t1", cells: [["r6", "c1", "x"]] })), "A6 is under the merged cell A5, so nothing written there would be seen: write to A5.", "What can't be seen isn't written");
  ok(typedIn(edit(was, { kind: "writeCells", tab: "t1", cells: [["r6", "c1", null], ["r5", "c1", "Later"]] }).book)[4][0] === "Later", "The merged cell itself is, and clearing the ones under it does nothing");
}

{
  // A table with a header, a chart of its second column, and one right of it that has a name of its own.
  const book = bookOf({ One: [["Month", "Cost", "Kept"], ["Jan", 10, 1], ["Feb", 20, 2], ["Mar", 30, 3], [null], ["Trip", "Fare"], ["Rome", 80]] });
  const [first, , , , , sixth] = rowsIn(book, "t1");
  Object.assign(first, { head: true });
  Object.assign(sixth, { head: true });
  Object.assign(book.shape.tabs[0], { charts: [{ id: "k1", kind: "bar", x: "A2:A4", series: [{ values: "B2:B4" }], at: "E1:H8" }, { id: "k2", kind: "line", series: [{ values: "C2:C4", name: "Column C" }], at: "E10:H18" }] });
  const drawn = (b: Book) => (b.shape.tabs[0] as unknown as { charts: { x?: string; at: string; series: { values: string; name?: string }[] }[] }).charts.map((c) => [c.x, c.series[0].values, c.series[0].name, c.at]);
  is(drawn(edit(book, { kind: "insertRows", tab: "t1", after: "r1", rows: [{ id: "n1", cells: { c1: "Dec", c2: 5 } }] }).book), [["A2:A5", "B2:B5", undefined, "E1:H9"], [undefined, "C3:C5", "Column C", "E11:H19"]], "A row put in right under a header is the chart's as well");
  is(drawn(edit(book, { kind: "insertRows", tab: "t1", after: "r1", rows: [{ id: "n1", head: true, cells: { c2: "EUR" } }] }).book)[0], ["A3:A5", "B3:B5", undefined, "E1:H9"], "…but for another header, whose name it has then");
  is(drawn(edit(book, { kind: "deleteRows", tab: "t1", rows: ["r2"] }).book)[0], ["A2:A3", "B2:B3", undefined, "E1:H7"], "Without its first row it's called what it was");
  const fares = { ...book, shape: { ...book.shape, tabs: [{ ...book.shape.tabs[0], charts: [{ id: "k1", kind: "bar", x: "A7:A7", series: [{ values: "B7:B7" }], at: "E1:H8" }] }] } };
  is(drawn(edit(fares, { kind: "deleteRows", tab: "t1", rows: ["r5", "r6"] }).book)[0].slice(0, 3), ["A5:A5", "B5:B5", "Cost"], "One whose numbers come right under another number has the name of the nearest header");
  is(drawn(edit(book, { kind: "insertColumns", tab: "t1", after: "c1", columns: [{ id: "n1" }] }).book).map((c) => c[2]), [undefined, "Column D"], "A name that says where the numbers are goes on doing so");
  const under = edit(book, { kind: "writeCells", tab: "t1", cells: [["r2", "c3", 7]] }, { kind: "insertColumns", tab: "t1", after: "c3", columns: [{ id: "n1" }, { id: "n2" }] }).book;
  is(drawn(edit(under, { kind: "writeCells", tab: "t1", cells: [["r1", "n2", "Total"], ["r2", "n2", 17]] }).book).map((c) => c[3]), ["F1:I8", "E10:H18"], "A chart in the way of what's written goes aside, and one that isn't stays");
  const beside = edit(book, { kind: "insertColumns", tab: "t1", after: "c3", columns: [{ id: "n1" }] }).book;
  Object.assign(beside.shape.tabs[0], { charts: (beside.shape.tabs[0] as unknown as { charts: object[] }).charts.map((c) => ({ ...c, at: "D1:G8" })).slice(0, 1) });
  is(drawn(edit(beside, { kind: "writeCells", tab: "t1", cells: [["r3", "n1", 9]] }).book)[0][3], "D4:G11", "…to the nearest place that's free");
}

/* ---------- thousands at random ---------- */

// A workbook with formulas everywhere, and a run of edits: after each, what a formula names is what a plain model of the
// sheet says: the cells it named, wherever they went.
const seeded = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
let tried = 0;
for (let seed = 1; seed <= 400; seed++) {
  const rand = seeded(seed);
  const int = (k: number) => Math.floor(rand() * k);
  const cellIn = () => `${"$".repeat(int(5) ? 0 : 1)}${"ABCD"[int(4)]}${1 + int(9)}`;
  const refOf = () => ["", "", "", "Two!"][int(4)] + [cellIn(), `${cellIn()}:${cellIn()}`, `B${1 + int(8)}:B`, "C:D", "A40"][int(5)];
  const grid = () => Array.from({ length: 8 }, (_, y) => Array.from({ length: 4 }, (_, x) => (int(3) ? y * 10 + x : `=SUM(${refOf()})+${refOf()}`)));
  let book = bookOf({ One: grid(), Two: grid() });
  let made = 0;
  for (let i = 0; i < 12; i++) {
    const tab = `t${1 + int(2)}`;
    if (!book.shape.tabs.some((t) => t.id === tab)) continue;
    const rows = rowsIn(book, tab).map((r) => r.id);
    const cols = book.shape.tabs.find((t) => t.id === tab)!.columns.map((c) => c.id);
    const some = (list: string[]) => list.filter(() => !int(3));
    const one = (list: string[]) => (int(6) ? list[int(list.length)] : null);
    const fresh = () => `x${seed}_${made++}`;
    const any: Edit[] = [
      { kind: "insertRows", tab, after: one(rows) ?? null, rows: Array.from({ length: 1 + int(3) }, () => ({ id: fresh(), cells: { [cols[0]]: int(100) } })) },
      { kind: "deleteRows", tab, rows: some(rows) },
      { kind: "moveRows", tab, rows: some(rows), after: one(rows) ?? null },
      { kind: "orderRows", tab, rows: some(rows).reverse() },
      { kind: "insertColumns", tab, after: one(cols) ?? null, columns: [{ id: fresh() }] },
      { kind: "deleteColumns", tab, columns: some(cols) },
      { kind: "moveColumns", tab, columns: some(cols), after: one(cols) ?? null },
      { kind: "renameTab", tab, name: fresh() },
      { kind: "deleteTab", tab },
      { kind: "insertRows", tab, after: rows.at(-1) ?? null, rows: [{ id: fresh() }] },
      { kind: "writeCells", tab, cells: rows.length ? [[rows[int(rows.length)], cols[0], { formula: kept(`=${refOf()}`, tab, book), value: null }]] : [] },
    ];
    const e = any[int(any.length - (i < 10 ? 2 : 0))];
    const list = "rows" in e ? e.rows : "columns" in e ? e.columns : "cells" in e ? e.cells : [1];
    if (!(list as unknown[]).length || (e.kind === "deleteColumns" && e.columns.length === cols.length)) continue;
    if (e.kind === "deleteTab" && book.shape.tabs.length < 2) continue;
    const { book: next } = applyEdits(book, [e]);
    for (const t of next.shape.tabs) {
      const at = rowsIn(next, t.id).map((r) => r.at);
      assert.ok(at.every((k, y) => !y || at[y - 1] < k), `seed ${seed}, edit ${i}: rows in order by their keys`);
    }
    // One cell named alone is the same cell, by its ids, in whatever moves rows or columns but a sort.
    if (e.kind === "moveRows" || e.kind === "moveColumns" || e.kind === "insertRows" || e.kind === "insertColumns") {
      const alone = (x: Book) => new Map([...x.rows].flatMap(([t, list]) => list.flatMap((r) => Object.entries(r.cells).flatMap(([c, v]) => (typeof v === "object" && v && "formula" in v ? [[`${t}/${r.id}/${c}`, (v.formula.match(/«[^:»]*»/g) || []).filter((m) => !m.includes("#"))] as const] : [])))));
      const now = alone(next);
      for (const [k, refs] of alone(book)) assert.deepEqual(now.get(k)!.filter((_, j) => j < refs.length).length >= refs.length ? refs.every((r) => now.get(k)!.includes(r)) : false, true, `seed ${seed}, edit ${i}: ${k}`);
    }
    book = next;
    tried++;
  }
}
ok(tried > 2000, `${tried} edits at random, each with its rows in order`);

// Charts and rules, against formulas on another tab that name the same cells: whatever is done, both name the same. And
// merged cells: each still has its first and its last row and column, and what's between them.
let followedOn = 0;
for (let seed = 1; seed <= 300; seed++) {
  const rand = seeded(seed * 7);
  const int = (k: number) => Math.floor(rand() * k);
  const size = (n: number, from: number) => ((a, b) => [Math.min(a, b), Math.max(a, b)])(from + int(n), from + int(n));
  const range = () => ((x, y) => `${"ABCDEF"[x[0]]}${y[0]}:${"ABCDEF"[x[1]]}${y[1]}`)(size(6, 0), size(12, 1));
  const ranges = Array.from({ length: 4 }, range);
  let book = bookOf({ One: Array.from({ length: 10 }, (_, y) => Array.from({ length: 6 }, (_, x) => y * 10 + x)), Two: [ranges.map((r) => `=SUM(One!${r})`)] });
  Object.assign(book.shape.tabs[0], { charts: ranges.slice(0, 3).map((values, i) => ({ id: `k${i}`, series: [{ values, name: "Its own" }], at: "H1:K9" })), conditionalFormats: [{ range: ranges[3], when: { ">": 1 }, style: { fill: "red" } }] });
  const block = { row: `r${1 + int(6)}`, column: `c${1 + int(4)}`, rows: 1 + int(3), columns: 1 + int(3) };
  const isBlock = block.rows * block.columns > 1;
  if (isBlock) {
    const row = rowsIn(book, "t1").find((r) => r.id === block.row)!;
    Object.assign(row, { merged: { [block.column]: { ...(block.rows > 1 ? { rows: block.rows } : {}), ...(block.columns > 1 ? { columns: block.columns } : {}) } } });
  }
  const spanOf = (b: Book): string[][] | null => ((m) => m && [rowsIn(b, "t1").slice(m.area.top, m.area.bottom + 1).map((r) => r.id), b.shape.tabs[0].columns.slice(m.area.left, m.area.right + 1).map((c) => c.id)])(mergedIn(b, "t1")[0]);
  for (let i = 0; i < 10; i++) {
    const rows = rowsIn(book, "t1").map((r) => r.id);
    const cols = book.shape.tabs[0].columns.map((c) => c.id);
    const run = (list: string[]) => ((a) => list.slice(a, a + 1 + int(3)))(int(list.length));
    const one = (list: string[]) => (int(5) ? list[int(list.length)] : null);
    const any: Edit[] = [
      { kind: "insertRows", tab: "t1", after: one(rows), rows: [{ id: `n${i}` }] },
      { kind: "deleteRows", tab: "t1", rows: run(rows) },
      { kind: "moveRows", tab: "t1", rows: run(rows), after: one(rows) },
      { kind: "orderRows", tab: "t1", rows: run(rows).reverse() },
      { kind: "insertColumns", tab: "t1", after: one(cols), columns: [{ id: `m${i}` }] },
      { kind: "deleteColumns", tab: "t1", columns: run(cols) },
      { kind: "moveColumns", tab: "t1", columns: run(cols), after: one(cols) },
    ];
    const e = any[int(any.length)];
    if ((e as { rows?: unknown[] }).rows?.length === 0 || (e.kind === "deleteColumns" && e.columns.length >= cols.length)) continue;
    const span = spanOf(book);
    let next: Book;
    try {
      next = applyEdits(book, [e]).book;
    } catch (x) {
      if (!(x instanceof EditError) || !/share a merged cell/.test(x.message)) throw x;
      continue;
    }
    const named = rowsIn(next, "t2")[0].cells;
    const sums = ranges.map((_, n) => addressed((named[`c${n + 1}`] as { formula: string }).formula, "t2", next).slice(5, -1).replace("One!", ""));
    const tab = next.shape.tabs[0] as unknown as { charts?: { id: string; series: { values: string }[] }[]; conditionalFormats?: { range: string }[] };
    const drawn = [0, 1, 2].map((n) => tab.charts?.find((c) => c.id === `k${n}`)?.series[0].values ?? "#REF!");
    // One cell is said as one or as a range of one.
    const same = (a: string[], b: string[]) => assert.deepEqual(a.map((s) => s.replace(/^(\w+):\1$/, "$1")), b.map((s) => s.replace(/^(\w+):\1$/, "$1")), `seed ${seed}, edit ${i}: ${e.kind}`);
    same([...drawn, tab.conditionalFormats?.[0].range ?? "#REF!"], sums);
    if (span) {
      const now = spanOf(next);
      const [has, columns] = [new Set(rowsIn(next, "t1").map((r) => r.id)), new Set(next.shape.tabs[0].columns.map((c) => c.id))];
      const left = [span[0].filter((r) => has.has(r)), span[1].filter((c) => columns.has(c))];
      if (left[0].length * left[1].length < 2 && !now) continue;
      assert.ok(now, `seed ${seed}, edit ${i}: ${e.kind} lost a merged cell`);
      for (const n of [0, 1]) assert.ok(left[n][0] === now[n][0] && left[n].at(-1) === now[n].at(-1) && left[n].every((x) => now[n].includes(x)), `seed ${seed}, edit ${i}: ${e.kind} made ${JSON.stringify(now)} of ${JSON.stringify(span)}`);
    }
    book = next;
    followedOn++;
  }
}
ok(followedOn > 1500, `${followedOn} more, each with its charts, rules and merged cells on the cells they had`);

/* ---------- how long they take ---------- */
{
  const big = bookOf({ One: Array.from({ length: 5000 }, (_, i) => [i, i % 7, `=SUM(A${i + 1}:B${i + 1})`, `=C${i + 1}*2`] as Cell[] as Typed[]) });
  const ms = (f: () => unknown) => ((t) => (f(), Math.round(performance.now() - t)))(performance.now());
  const took = { write: ms(() => edit(big, { kind: "writeCells", tab: "t1", cells: [["r9", "c1", 1]] })), insert: ms(() => edit(big, { kind: "insertRows", tab: "t1", after: "r9", rows: [{ id: "n" }] })), delete: ms(() => edit(big, { kind: "deleteRows", tab: "t1", rows: ["r9"] })), sort: ms(() => edit(big, { kind: "orderRows", tab: "t1", rows: sortedBy(rowsIn(big, "t1"), "c2", false, "en-US") })) };
  ok(took.write < 50 && took.insert < 300 && took.delete < 300 && took.sort < 1500, `With 10,000 formulas: ${Object.entries(took).map(([k, v]) => `${k} ${v} ms`).join(", ")}`);
}
console.log(`\n${n} checks passed.`);
