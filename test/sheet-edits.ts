// A Sheet's edits and the cells its formulas name (plugin/shared/sheet-edits.ts, sheet-refs.ts), with no server: each
// edit, what it does to the formulas, and that undoing one puts back all it changed, tried on thousands at random.
import assert from "node:assert/strict";
import { rowsGiven, shapeFrom } from "../plugin/shared/sheet.ts";
import type { Cell, Shape } from "../plugin/shared/sheet.ts";
import { bookFrom, rowsIn } from "../plugin/shared/sheet-book.ts";
import type { Book } from "../plugin/shared/sheet-book.ts";
import { EditError, applyEdits, changesIn, sortedBy } from "../plugin/shared/sheet-edits.ts";
import type { Edit } from "../plugin/shared/sheet-edits.ts";
import { addressed, functionsIn, kept, refsIn, shifted } from "../plugin/shared/sheet-refs.ts";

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

// A workbook of what's typed in each cell: "=…" is a formula, as it would be typed.
type Typed = string | number | boolean | null;
function bookOf(tabs: Record<string, Typed[][]>, wide?: number): Book {
  const names = Object.keys(tabs);
  const shape = shapeFrom({ tabs: names.map((name, i) => ({ id: `t${i + 1}`, name, columns: Array.from({ length: wide || Math.max(...tabs[name].map((r) => r.length), 1) }, (_, x) => ({ id: `c${x + 1}` })) })) }) as Shape;
  const rows = rowsGiven(JSON.stringify(Object.fromEntries(names.map((name, i) => [`t${i + 1}`, tabs[name].map((r) => ({ cells: Object.fromEntries(r.flatMap((v, x) => (v == null ? [] : [[`c${x + 1}`, typeof v === "string" && v.startsWith("=") ? { formula: v, value: null } : v]]))) }))]))), shape);
  assert.ok(Array.isArray(rows));
  const book = bookFrom([["sheet/shape", shape], ...rows]);
  for (const [tab, list] of book.rows) for (const r of list) for (const c of Object.values(r.cells)) if (c && typeof c === "object" && "formula" in c) c.formula = kept(c.formula, tab, book);
  return book;
}
// And back: each cell as it would be typed.
const typedIn = (book: Book, tab = "t1"): Typed[][] => {
  const t = book.shape.tabs.find((x) => x.id === tab)!;
  return rowsIn(book, tab).map((r) => {
    const line = t.columns.map((c) => ((v) => (v == null ? null : typeof v === "object" && "formula" in v ? addressed(v.formula, tab, book) : (v as Typed)))(r.cells[c.id]));
    while (line.length && line.at(-1) == null) line.pop();
    return line;
  });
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
is(refsIn("=SUM(B2:B4)+One!C1").map((r) => [r.tab, r.area.top, r.area.bottom, r.at, r.to]), [[null, 1, 3, 5, 10], ["One", 0, 0, 12, 18]], "What a formula names is found, with where it says so");

/* ---------- each edit ---------- */

const sums = () => bookOf({ One: [["a", 1], ["b", 2], ["c", 3], ["total", "=SUM(B1:B3)"], ["first", "=B1"], ["far", "=B20"]], Two: [["=One!B2", "=SUM(One!B2:B)"]] });
const formulasIn = (book: Book) => Object.fromEntries(rowsIn(book, "t1").flatMap((r) => (typeof r.cells.c2 === "object" && r.cells.c2 && "formula" in r.cells.c2 ? [[r.cells.c1, addressed(r.cells.c2.formula, "t1", book)]] : [])));
{
  const was = sums();
  const { book, moved, back } = edit(was, { kind: "insertRows", tab: "t1", after: "r1", rows: [{ id: "n1", cells: { c1: "new", c2: 9 } }, { id: "n2" }] });
  is(formulasIn(book), { total: "=SUM(B1:B5)", first: "=B1", far: "=B22" }, "Rows put in a range widen it, and a blank cell past the end moves down too");
  is(typedIn(book, "t2"), [["=One!B4", "=SUM(One!B4:B)"]], "…and what another tab names follows");
  ok(moved && typedIn(was)[3][1] === "=SUM(B1:B3)", "The workbook it was given is as it was");
  is(typedIn(applyEdits(book, back).book), typedIn(was), "Undone, all of it is back");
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
  is(typedIn(applyEdits(first.book, first.back).book), typedIn(was), "…undone, both name it again");
  is(formulasIn(edit(was, { kind: "deleteRows", tab: "t1", rows: ["r1", "r2", "r3"] }).book).total, "=SUM(#REF!)", "A range with no row left is #REF!");
  is(typedIn(edit(was, { kind: "deleteRows", tab: "t1", rows: ["r2"] }).book, "t2")[0], ["=One!#REF!".slice(0, 0) + "=#REF!", "=SUM(One!B2:B)"], "From another tab too; one with no end starts at the next row");
}
{
  const was = sums();
  const down = edit(was, { kind: "moveRows", tab: "t1", rows: ["r1"], after: "r5" });
  is(typedIn(down.book).map((r) => r[0]), ["b", "c", "total", "first", "a", "far"], "A row moves after another");
  is(formulasIn(down.book), { total: "=SUM(B1:B2)", first: "=B5", far: "=B20" }, "…a formula that names it alone follows, and a range it began doesn't stretch to it");
  is(typedIn(applyEdits(down.book, down.back).book), typedIn(was), "…and it goes back");
  is(formulasIn(edit(was, { kind: "moveRows", tab: "t1", rows: ["r1", "r2", "r3"], after: "r6" }).book).total, "=SUM(B4:B6)", "A range moved whole is the same rows");
}
{
  const was = bookOf({ One: [["n", "x", "twice", "share"], ["c", 3, "=B2*2", "=B2/B$5"], ["a", 1, "=B3*2", "=B3/B$5"], ["b", 2, "=B4*2", "=B4/B$5"], ["sum", "=SUM(B2:B4)", null, "=B2"]] });
  const rows = rowsIn(was, "t1").slice(1, 4);
  is(sortedBy(rows, "c1", false, "en-US"), ["r3", "r4", "r2"], "Rows are put in order by a column");
  const s = edit(was, { kind: "orderRows", tab: "t1", rows: sortedBy(rows, "c1", false, "en-US") });
  is(typedIn(s.book), [["n", "x", "twice", "share"], ["a", 1, "=B2*2", "=B2/B$5"], ["b", 2, "=B3*2", "=B3/B$5"], ["c", 3, "=B4*2", "=B4/B$5"], ["sum", "=SUM(B2:B4)", null, "=B2"]], "Sorted, each formula goes by its own row, and one outside names the same places");
  is(typedIn(applyEdits(s.book, s.back).book), typedIn(was), "…and undone, they're as they were");
  ok(changesIn(was, s.book).rows.length === 4, "Only the rows that moved, and the formula outside them, are written");
  const mixed = bookOf({ One: [["b10"], [null], [true], ["b9"], [5], ["=1/0"], ["B1"]] });
  is(sortedBy(rowsIn(mixed, "t1"), "c1", true, "en-US"), ["r3", "r1", "r4", "r7", "r5", "r2", "r6"], "Downwards, blank ones are last still");
}
{
  const was = bookOf({ One: [[1, 2, 3, "=SUM(A1:C1)", "=B1", "=Z1"]] });
  const ins = edit(was, { kind: "insertColumns", tab: "t1", after: "c1", columns: [{ id: "n1", width: 80 }], cells: [["r1", "n1", 7]] });
  is(typedIn(ins.book), [[1, 7, 2, 3, "=SUM(A1:D1)", "=C1", "=AA1"]], "A column put in moves what's right of it");
  is(typedIn(applyEdits(ins.book, ins.back).book), typedIn(was), "…and goes out again");
  const del = edit(was, { kind: "deleteColumns", tab: "t1", columns: ["c1", "c2"] });
  is(typedIn(del.book), [[3, "=SUM(A1:A1)", "=#REF!", "=X1"]], "Deleted columns take their cells, and leave a range what's left");
  is(typedIn(applyEdits(del.book, del.back).book), typedIn(was), "…which come back");
  const mv = edit(was, { kind: "moveColumns", tab: "t1", columns: ["c2"], after: "c5" });
  is(typedIn(mv.book), [[1, 3, "=SUM(A1:B1)", "=E1", 2, "=Z1"]], "A column moves as a row does");
  is(typedIn(applyEdits(mv.book, mv.back).book), typedIn(was), "…and back");
  ok(/one column at least/.test(fails(() => edit(was, { kind: "deleteColumns", tab: "t1", columns: was.shape.tabs[0].columns.map((c) => c.id) }))), "The last one stays");
}
{
  const was = sums();
  const del = edit(was, { kind: "deleteTab", tab: "t1" });
  is(typedIn(del.book, "t2"), [["=#REF!", "=SUM(#REF!)"]], "A tab that's deleted is #REF! where it was named");
  const back = applyEdits(del.book, del.back).book;
  ok(typedIn(back, "t2")[0][0] === "=One!B2" && JSON.stringify(typedIn(back)) === JSON.stringify(typedIn(was)) && back.shape.tabs[0].id === "t1", "…and undone, it's back where it was");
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
  const un = applyEdits(set.book, set.back).book;
  is([t(un), rowsIn(un, "t1").map((r) => !!r.head)], [t(was), [false, false]], "…all of it undone");
  ok(/options/.test(fails(() => edit(was, { kind: "setColumn", tab: "t1", column: "c1", to: { type: "dropdown" } }))), "A dropdown without options is refused");
  const more = shapeFrom({ tabs: [{ id: "t1", name: "One", columns: [{ id: "c1" }, { id: "c2" }], frozen: { columns: 1, shade: "teal" } }] });
  if ("error" in more) throw new Error(more.error);
  const from = { ...was, shape: more };
  for (const [e, says] of [
    [{ kind: "setFrozen", tab: "t1", rows: 2, columns: 0 }, { rows: 2, shade: "teal" }],
    [{ kind: "setFrozen", tab: "t1", columns: 0 }, { shade: "teal" }],
    [{ kind: "deleteColumns", tab: "t1", columns: ["c1"] }, { shade: "teal" }],
    [{ kind: "insertColumns", tab: "t1", after: null, columns: [{ id: "c9" }] }, { columns: 2, shade: "teal" }],
  ] as [Edit, object][]) {
    const done = edit(from, e);
    is([t(done.book).frozen, t(applyEdits(done.book, done.back).book).frozen], [says, { columns: 1, shade: "teal" }], `What agentbook doesn't know of a tab's frozen part stays: ${e.kind}, and undone`);
  }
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

/* ---------- thousands at random ---------- */

// A workbook with formulas everywhere, and a run of edits: each, undone, leaves it as it was, and what each formula names
// is what a plain model of the sheet says: the cells it named, wherever they went.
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
    const { book: next, back } = applyEdits(book, [e]);
    const all = (x: Book) => JSON.stringify(x.shape.tabs.map((t) => [t, typedIn(x, t.id), rowsIn(x, t.id).map((r) => r.id)]));
    const un = back.length ? applyEdits(next, back).book : next;
    assert.equal(all(un), all(book), `seed ${seed}, edit ${i}: ${JSON.stringify(e)} undone by ${JSON.stringify(back)}`);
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
ok(tried > 2000, `${tried} edits at random, each undone, each with its rows in order`);

/* ---------- how long they take ---------- */
{
  const big = bookOf({ One: Array.from({ length: 5000 }, (_, i) => [i, i % 7, `=SUM(A${i + 1}:B${i + 1})`, `=C${i + 1}*2`] as Cell[] as Typed[]) });
  const ms = (f: () => unknown) => ((t) => (f(), Math.round(performance.now() - t)))(performance.now());
  const took = { write: ms(() => edit(big, { kind: "writeCells", tab: "t1", cells: [["r9", "c1", 1]] })), insert: ms(() => edit(big, { kind: "insertRows", tab: "t1", after: "r9", rows: [{ id: "n" }] })), delete: ms(() => edit(big, { kind: "deleteRows", tab: "t1", rows: ["r9"] })), sort: ms(() => edit(big, { kind: "orderRows", tab: "t1", rows: sortedBy(rowsIn(big, "t1"), "c2", false, "en-US") })) };
  ok(took.write < 50 && took.insert < 300 && took.delete < 300 && took.sort < 1500, `With 10,000 formulas: ${Object.entries(took).map(([k, v]) => `${k} ${v} ms`).join(", ")}`);
}
console.log(`\n${n} checks passed.`);
