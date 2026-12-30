// What someone changes in a Sheet's page while others change it too, put together as the server does (server/sheet-rows.ts),
// with no server: the page says what each row it changed holds now, in a workbook that isn't the same any more.
// Run: node test/sheet-rows.ts
import assert from "node:assert/strict";
import { SHAPE, keysBetween } from "../plugin/shared/sheet.ts";
import type { Column, Shape, Tab } from "../plugin/shared/sheet.ts";
import { rowsIn } from "../plugin/shared/sheet-book.ts";
import type { Book } from "../plugin/shared/sheet-book.ts";
import { EditError, applyEdits, changesIn } from "../plugin/shared/sheet-edits.ts";
import type { CellAt, Edit } from "../plugin/shared/sheet-edits.ts";
import { kept } from "../plugin/shared/sheet-refs.ts";
import { withRows } from "../server/sheet-rows.ts";
import { bookOf, typedIn } from "./sheet-sample.ts";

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

type Rows = Record<string, object | null>;
// What the page says is in the workbook it had (`was`), once others have made `theirs` there.
function together(was: Book, theirs: Edit[], rows: Rows, shape?: (s: Shape) => Shape) {
  const now = theirs.length ? applyEdits(was, theirs).book : was;
  const { rows: changed, gone } = changesIn(was, now);
  return withRows(now, { rows, ...(shape ? { shape: { was: was.shape, now: shape(structuredClone(was.shape)) } } : {}) }, new Set([...changed.map(([path]) => path), ...gone, SHAPE]));
}
const fails = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof EditError) return e.message;
    throw e;
  }
  return "";
};
const cells = (...list: CellAt[]): Edit => ({ kind: "writeCells", tab: "t1", cells: list });
const tab = (s: Shape, change: (t: Tab) => Partial<Tab>): Shape => ({ ...s, tabs: s.tabs.map((t, i) => (i ? t : { ...t, ...change(t) })) });
const columns = (b: Book) => b.shape.tabs[0].columns.map((c) => c.id);
const two = () => bookOf({ One: [[1, 2], [3, 4]], Two: [["=One!A1"]] });
const keyIn = (b: Book, y: number) => keysBetween(rowsIn(b, "t1")[y - 1]?.at ?? null, rowsIn(b, "t1")[y]?.at ?? null, 1)[0];

/* ---------- cells ---------- */
{
  const was = two();
  const done = together(was, [cells(["r1", "c2", 9])], { "t1/r1": { set: { cells: { c1: 7 } } } });
  is(typedIn(done.book), [[7, 9], [3, 4]], "Two people in one row both keep what they typed");
  ok(!done.moved && done.cells.length === 1 && done.cells[0].column === "c1" && typedIn(was)[0][0] === 1, "…only the cell typed in is calculated again, and the workbook it was given is as it was");
  is(typedIn(together(was, [cells(["r1", "c1", 9])], { "t1/r1": { set: { cells: { c1: 7 } } } }).book)[0], [7, 2], "In one cell, whoever's change comes last has it");
  const same = together(was, [], { "t1/r1": { set: { cells: { c1: 1 } } } });
  ok(same.book.rows.get("t1") === was.rows.get("t1") && same.book.shape === was.shape && !same.cells.length, "What's there already is no change");
  is(typedIn(together(was, [{ kind: "deleteRows", tab: "t1", rows: ["r1"] }], { "t1/r1": { set: { cells: { c1: 7 } } }, "t1/r2": { set: { cells: { c1: 8 } } } }).book), [[8, 4]], "A row somebody took out stays out, and the rest of the change goes in");
  is(typedIn(together(was, [{ kind: "deleteColumns", tab: "t1", columns: ["c2"] }], { "t1/r1": { set: { cells: { c1: 7, c2: 8 } } } }).book), [[7], [3]], "So does a column");
  is(typedIn(together(was, [cells(["r1", "c2", 9])], { "t1/r1": null }).book), [[3, 4]], "A row that's taken out goes with what somebody just typed there");
  const at = keyIn(was, 1);
  is(typedIn(together(was, [{ kind: "insertRows", tab: "t1", after: "r1", rows: [{ id: "n9", cells: { c1: "theirs" } }] }], { "t1/n1": { new: true, set: { at, cells: { c1: "mine", c9: 1 } } } }).book), [[1, 2], ["mine"], ["theirs"], [3, 4]], "Two people put a row in one place, and there are both");
  is(rowsIn(together(was, [{ kind: "setHeader", tab: "t1", rows: ["r1"], head: true }], { "t1/r1": { set: { cells: { c1: 7 } } }, "t1/r2": { set: { head: true } } }).book, "t1").map((r) => !!r.head), [true, true], "What else a row says goes in by itself");
}

/* ---------- formulas ---------- */
{
  const was = bookOf({ One: [[1, "=A1*2"], [2, "=SEQUENCE(2)"], [3]] });
  const [first, second] = [rowsIn(was, "t1")[0].cells, rowsIn(was, "t1")[1].cells];
  const [double, fills] = [first.c2, second.c2] as { formula: string; value: unknown }[];
  Object.assign(double, { value: 2 });
  Object.assign(fills, { value: 1 });
  rowsIn(was, "t1")[2].cells.c2 = { spill: "«c2.r2»", value: 2 };
  const b1 = (to: object) => rowsIn(together(was, [], { "t1/r1": { set: { cells: { c2: to } } } }).book, "t1")[0].cells.c2;
  is([b1({ ...double, value: 999 }), b1({ ...double, value: 999, format: "0%" })], [double, { ...double, format: "0%" }], "What a formula comes to isn't the page's to say, and its format is");
  const b3 = (book: Book, to: unknown) => rowsIn(together(book, [], { "t1/r3": { set: { cells: { c2: to } } } }).book, "t1")[2].cells.c2 ?? null;
  is([b3(was, null), b3(was, "x")], [{ spill: "«c2.r2»", value: 2 }, "x"], "Clearing a cell that a formula fills changes nothing, and one may be typed over");
  is(b3(applyEdits(was, [cells(["r3", "c2", "x"])]).book, { spill: "«c2.r2»", value: 2 }), null, "…and back to filled is to hold nothing");

  const moved = { "t1/r1": { set: { cells: { c2: { formula: "=«c1.r2»*2", value: null } } }, when: { c2: double.formula } } };
  is([typedIn(together(was, [], moved).book)[0][1], typedIn(together(was, [cells(["r1", "c2", "theirs"])], moved).book)[0][1]], ["=A2*2", "theirs"], "A formula nobody typed, whose cells moved, isn't put over what somebody typed there since");
}
{
  // The page puts rows in and takes one out, while somebody types formulas it hasn't heard of.
  const was = bookOf({ One: [[1], [2], [3]] });
  const says = (f: string) => ({ formula: kept(f, "t1", was), value: null });
  const theirs = [cells(["r2", "c1", says("=SUM(A1:A3)")], ["r3", "c1", says("=A9")])];
  const down = together(was, theirs, { "t1/n1": { new: true, set: { at: keyIn(was, 1), cells: {} } } });
  is(typedIn(down.book).flat(), [1, "=SUM(A1:A4)", "=A10"], "Formulas typed meanwhile name the same cells once rows are put in, the blank ones past the last row too");
  ok(down.moved, "…and all of it is calculated again");
  is(typedIn(together(was, theirs, { "t1/r1": null }).book).flat(), ["=SUM(A1:A2)", "=A8"], "…and once one they name is taken out");
  const mine = { "t1/r1": { set: { cells: { c1: says("=A4") } } } };
  const later = together(was, [{ kind: "insertRows", tab: "t1", after: "r3", rows: [{ id: "n4", cells: { c1: 5 } }] }], mine);
  is((rowsIn(later.book, "t1")[0].cells.c1 as { formula: string }).formula, "=«c1.n4»", "A cell that was blank when the page named it is the one there now");
  // It says so again, as it hasn't heard of that.
  const again = withRows(later.book, { rows: mine }, new Set(["t1/r1"]));
  ok(!again.cells.length && rowsIn(again.book, "t1").every((r, y) => r === rowsIn(later.book, "t1")[y]), "…and said once more, nothing changes");
  const lost = { "t1/r1": { set: { cells: { c1: { formula: "=#REF!*«c1.#4»", value: null } } } } };
  is((rowsIn(withRows(later.book, { rows: lost }, new Set()).book, "t1")[0].cells.c1 as { formula: string }).formula, "=#REF!*«c1.#4»", "One that names a cell that's gone too is as the page has it, which would only say so again");
  is(typedIn(together(bookOf({ One: [[1]], Two: [["=One!A1"]] }), [], {}, (s) => tab(s, () => ({ name: "Costs" }))).book, "t2"), [["=Costs!A1"]], "A tab's new name is in what names it");
}

/* ---------- tabs and columns ---------- */
{
  const was = two();
  const add = (id: string, width?: number): Column => ({ id, ...(width ? { width } : {}) });
  const both = together(was, [{ kind: "setColumn", tab: "t1", column: "c1", to: { width: 90 } }, { kind: "insertColumns", tab: "t1", after: "c2", columns: [add("n2")] }], {}, (s) => tab(s, (t) => ({ columns: [{ ...t.columns[0], format: "0%" }, add("n1"), t.columns[1]] })));
  is([columns(both.book), both.book.shape.tabs[0].columns[0]], [["c1", "n1", "c2", "n2"], { id: "c1", width: 90, format: "0%" }], "Two people change a column and put one in, and both are there");
  is(columns(together(was, [{ kind: "insertColumns", tab: "t1", after: "c1", columns: [add("n1")] }], {}, (s) => tab(s, (t) => ({ columns: [...t.columns].reverse() }))).book), ["c2", "c1", "n1"], "Columns moved here have the ones put in beside them there");
  is(columns(together(was, [{ kind: "setColumn", tab: "t1", column: "c2", to: { width: 90 } }], {}, (s) => tab(s, (t) => ({ columns: [t.columns[0]] }))).book), ["c1"], "A column that's taken out goes, though somebody made it wider");
  const last = together(was, [{ kind: "deleteColumns", tab: "t1", columns: ["c1"] }], {}, (s) => tab(s, (t) => ({ columns: [t.columns[0]] })));
  is([columns(last.book), typedIn(last.book)], [["c2"], [[2], [4]]], "Two people take out the two columns there are, and the last one stays, with what it holds");
  is(together(was, [{ kind: "deleteTab", tab: "t2" }], {}, (s) => ({ ...s, tabs: s.tabs.slice(1) })).book.shape.tabs.map((t) => t.id), ["t1"], "So does the last tab");

  const later = (id: string): Tab => ({ id, name: "Later", columns: [{ id: "a" }] });
  const tabs = together(was, [{ kind: "addTab", tab: later("t8"), after: "t2" }], { "t9/r1": { new: true, set: { at: "a0", cells: { a: "mine" } } }, "t1/r1": { set: { cells: { c1: 7 } } } }, (s) => ({ ...s, tabs: [...s.tabs, later("t9")] }));
  is([tabs.book.shape.tabs.map((t) => t.name), typedIn(tabs.book, "t9"), typedIn(tabs.book)[0]], [["One", "Two", "Later 2", "Later"], [["mine"]], [7, 2]], "Two people add a tab by one name: the second gets a number, with what was typed in it");
  is(together(was, [{ kind: "addTab", tab: later("t8"), after: "t2" }], {}, (s) => tab(s, () => ({ name: "later" }))).book.shape.tabs.map((t) => t.name), ["later 2", "Two", "Later"], "…and so does one that's named so");
  is(together(was, [{ kind: "renameTab", tab: "t1", name: "Costs" }], {}, (s) => tab(s, () => ({ frozen: { rows: 1 } }))).book.shape.tabs[0], { id: "t1", name: "Costs", columns: was.shape.tabs[0].columns, frozen: { rows: 1 } }, "A tab is renamed by one and frozen by another");
}

/* ---------- what moved, and what's refused ---------- */
{
  const was = two();
  const put = (y: number) => together(was, [], { "t1/n1": { new: true, set: { at: keyIn(was, y), cells: { c1: 5 } } } }).moved;
  ok(!put(2) && put(1) && put(0), "A row after the last moves nothing, and one before others does");
  ok(!together(was, [], {}, (s) => tab(s, (t) => ({ columns: [...t.columns, { id: "n1" }] }))).moved && together(was, [], {}, (s) => ({ ...s, locale: "pt-BR" })).moved, "So with columns, and with whose signs numbers are in");
  ok(/can't hold that: a date/.test(fails(() => together(was, [], { "t1/r1": { set: { cells: { c1: { date: "yesterday" } } } } }))) && typedIn(was)[0][0] === 1, "What a cell can't hold is refused, and nothing of it goes in");
  ok(/25,000/.test(fails(() => together(was, [], Object.fromEntries(Array.from({ length: 25_000 }, (_, i) => [`t1/n${i}`, { new: true, set: { at: "b0", cells: {} } }]))))), "So are more rows than a Sheet holds");
  ok(["sheet/shape", "t1", "t1/r1/c1", "t1/r 1"].every((path) => /isn't a row/.test(fails(() => together(was, [], { [path]: null })))) && /isn't a row/.test(fails(() => together(was, [], { "t1/r1": { cells: {} } }))), "…and what's no row of it");
  ok(/can't have/.test(fails(() => together(was, [], {}, (s) => tab(s, () => ({ name: "A/B" }))))), "…and a name a tab can't have");
}
{
  const big = bookOf({ One: Array.from({ length: 5000 }, (_, i) => [i, `=A${i + 1}*2`]) });
  const at = performance.now();
  together(big, [], { "t1/r9": { set: { cells: { c1: 1 } } } });
  together(big, [cells(["r7", "c1", 1])], { "t1/n1": { new: true, set: { at: keyIn(big, 9), cells: {} } } });
  const ms = Math.round(performance.now() - at);
  ok(ms < 500, `A cell and a row go into 5,000 rows in ${ms} ms`);
}
console.log(`\n${n} checks passed.`);
