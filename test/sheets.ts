#!/usr/bin/env node
// Sheets (plugin/shared/sheet.ts), without a browser: what a sheet.json and its rows say and what's wrong with them, rows
// put between others, how a value is typed and shown, a Claude Sheet brought in (plugin/cli/claude-sheet.ts), and one on
// a server: made, served, kept in versions, put back, found by its words and taken home.
// test/sheets-ui.ts has it in a browser.
// Run: node test/sheets.ts

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { bringIn } from "../plugin/shared/canvas.ts";
import { areaOf, keyBetween, keysBetween, letters, columnAt, rangeOf, rowsGiven, shapeSays, sheetProblem } from "../plugin/shared/sheet.ts";
import type { Cell, Column, Shape } from "../plugin/shared/sheet.ts";
import { formatFrom, formatNumber, shownIn, typed } from "../plugin/shared/sheet-values.ts";
import { bookFrom, readCells, readSheets } from "../plugin/shared/sheet-book.ts";
import { unzip } from "../plugin/shared/unzip.ts";
import { bookIn, docRead } from "../plugin/cli/claude-doc.ts";
import { bookRead, sheetOf } from "../plugin/cli/claude-sheet.ts";
import { LINK, ROWS_SAID, SHAPE_SAID, inBase64, readLog, readOrders, readProject, readSheets as claudeSheets, readWidths, sheetFiles } from "./sheet-sample.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { isUuid } from "../plugin/shared/ids.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};

// ---------- its files ----------
const says = (tabs: unknown, more: object = {}) => shapeSays(JSON.stringify({ tabs, ...more })) as Json;
const col = [{ id: "a" }];
check(says([{ id: "t1", name: " Tasks ", columns: col }]).tabs[0].name === "Tasks" && says([{ id: "t1", name: "T", columns: col }]).locale === "en-US", "a sheet.json names its tabs and their columns");
const wrong: [string, unknown, RegExp][] = [
  ["no tabs", [], /1 to 200 tabs/],
  ["two tabs by one name", [{ id: "a", name: "T", columns: col }, { id: "b", name: "t", columns: col }], /a tab called "t" already/],
  ["a name a formula couldn't hold", [{ id: "a", name: "A/B", columns: col }], /can't have/],
  ["two columns by one id", [{ id: "a", name: "T", columns: [...col, ...col] }], /two columns have the id "a"/],
  ["a dropdown with nothing in it", [{ id: "a", name: "T", columns: [{ id: "a", type: "dropdown" }] }], /a dropdown has options/],
  ["a colour that's none", [{ id: "a", name: "T", columns: [{ id: "a", type: "dropdown", options: [{ label: "x", color: "mauve" }] }] }], /"mauve"/],
  ["a type there isn't", [{ id: "a", name: "T", columns: [{ id: "a", type: "money" }] }], /no type "money"/],
];
for (const [label, tabs, re] of wrong) check(re.test(says(tabs).error || ""), `refused, with why: ${label}`, says(tabs));
check(/isn't JSON/.test(sheetProblem("{") || "") && sheetProblem(JSON.stringify(SHAPE_SAID)) === null, "and so is a sheet.json that isn't JSON");
const shape = shapeSays(JSON.stringify(SHAPE_SAID)) as Shape;
const given = rowsGiven(JSON.stringify(ROWS_SAID), shape);
check(Array.isArray(given) && given.length === 5005 && given[0][0] === "t1/r1" && given[0][1].head, "its rows are each a row of the app's", Array.isArray(given) ? given[0] : given);
const badRows = (t1: unknown) => ((r) => ("error" in r ? r.error : ""))(rowsGiven(JSON.stringify({ t1 }), shape) as { error: string });
check(/row 1: no column "zz"/.test(badRows([{ cells: { zz: 1 } }])) && /D1 holds a formula/.test(badRows([{ cells: { price: { formula: "1+1" } } }])) && /E1 holds a date/.test(badRows([{ cells: { due: { date: "4 March" } } }])), "what's wrong with one says where");

// ---------- addresses, and the order of rows ----------
check([0, 25, 26, 701, 702].map(letters).join() === "A,Z,AA,ZZ,AAA" && [0, 25, 26, 701, 702].every((i) => columnAt(letters(i)) === i), "columns have letters");
check(rangeOf(areaOf("d9:$B$2")!) === "B2:D9" && rangeOf(areaOf("C3")!) === "C3" && areaOf("B") === null && areaOf("B0") === null, "a range is its corners, in any order");
const inOrder = (k: string[]) => k.every((x, i) => !i || k[i - 1] < x);
let before = "a0";
let after = keyBetween(before, null);
const tight = [before, after];
for (let i = 0; i < 300; i++) tight.push(i % 2 ? (before = keyBetween(before, after)) : (after = keyBetween(before, after)));
check(inOrder(keysBetween(null, null, 20_000)) && inOrder(["a0", ...keysBetween("a0", "a1", 3000), "a1"]) && new Set(tight).size === tight.length && inOrder([...tight].sort()) && Math.max(...keysBetween(null, null, 20_000).map((k) => k.length)) <= 4, "a row goes between any two, and 20,000 in a row have short keys");

// ---------- typed and shown ----------
const type = (text: string, c: Partial<Column> = {}, locale = "en-US") => typed(text, { id: "a", ...c } as Column, locale);
const T: [string, Partial<Column>, string, Cell | null][] = [
  ["1,240.50", {}, "en-US", 1240.5],
  ["1.240,50", {}, "pt-BR", 1240.5],
  ["12%", {}, "en-US", 0.12],
  ["TRUE", {}, "en-US", true],
  ["'007", {}, "en-US", "007"],
  ["3/4/2027", {}, "en-US", { date: "2027-03-04" }],
  ["3/4/2027", {}, "en-GB", { date: "2027-04-03" }],
  ["14:30", {}, "en-US", { time: "14:30:00" }],
  ["3/4/2027", { type: "text" }, "en-US", "3/4/2027"],
  ["sent", { type: "dropdown", options: [{ label: "Sent" }] }, "en-US", "Sent"],
  ["maybe 5", {}, "en-US", "maybe 5"],
];
for (const [text, c, locale, want] of T) {
  const r = type(text, c, locale) as Json;
  const got = r?.cell ?? null;
  check(JSON.stringify(got) === JSON.stringify(want) || (got && typeof got === "object" && "number" in got && got.number === want), `"${text}"${c.type ? ` in a ${c.type} column` : ""} (${locale}) is ${JSON.stringify(want)}`, r);
}
check(formatNumber(-1234.5, "$#,##0.00;($#,##0.00)", "en-US") === "($1,234.50)" && formatNumber(0.256, "0.0%", "en-US") === "25.6%" && formatNumber(1.5e6, '0.0,,"M"', "en-US") === "1.5M", "a number is shown in its format");
check(shownIn({ date: "2027-03-04" }, { format: "d mmm yyyy" }, "en-US") === "4 Mar 2027" && formatFrom(1240.5, "$1,240.50", "en-US") === "$#,##0.00", "a date too, and a format is told from how a number was shown");

// ---------- what an agent reads ----------
const book = bookFrom((given as [string, object][]).concat([["sheet/shape", SHAPE_SAID]]));
const listed = readSheets(book) as Json;
check(listed.sheets[0].filledRange === "A1:G5" && listed.sheets[0].headerRows[0] === "1" && listed.sheets[0].lastFrozenColumn === "A" && listed.sheets[1].filledRange === "A1:B5000" && !listed.sheets[2].filledRange, "its tabs are listed with what each holds", listed);
const cells = readCells(book, shape.tabs[0], "A1:G5") as Json;
check(cells.rows[2][3].number === 1240.5 && cells.rows[2][3].shown === "$1,240.50" && cells.rows[4][6] === "'=not a formula" && cells.rows[5][3].formula === "=SUM(D2:D4)" && cells.rows[4].length === 7 && cells.dropdowns[0].column === "B", "a range comes as rows by their numbers, each cell as what it is", cells.rows);
const long = readCells(book, shape.tabs[1], "A:B") as Json;
const rest = readCells(book, shape.tabs[1], long.next) as Json;
check(/^A1:B\d{4}$/.test(long.range) && /^A\d{4}:B5000$/.test(long.next) && JSON.stringify(long).length < 90_000 && Object.keys(rest.rows)[0] === /\d+/.exec(long.next)![0], "a long one comes in parts, each saying where the next starts", [long.range, long.next, JSON.stringify(long).length]);
check( (readCells(book, shape.tabs[0], "Z1:Z9") as Json).error && (readCells(book, shape.tabs[0], "huh") as Json).error, "a range it hasn't is said");

// ---------- from claude.ai ----------
const from = (...read: string[]) => {
  const d = docRead(read.join("\n"), LINK, () => null);
  const b = bookIn(d.doc);
  return (b ? sheetOf(d.books[b] || bookRead(), "REF") : { need: ["the Sheet"] }) as Json;
};
check(from().need?.[0] === "the Sheet" && /readSheets/.test(from(readProject).need[0]), "a Claude Sheet is told from a doc, and asks for its list of sheets first", from(readProject));
const asks = from(readProject, claudeSheets).need as string[];
check(asks.filter((x) => /readCells"/.test(x)).length === 3 && asks.some((x) => x.includes('"Orders", "range": "A1:G5"')) && asks.some((x) => x.includes('"Log", "range": "B2:F2001"')) && asks.some((x) => x.includes('"B2002:F2500"')) && !asks.some((x) => x.includes("Empty")), "then for each filled part, 10,000 cells at most", asks);
const part = from(readProject, claudeSheets, readOrders, readLog(2, 2001)).need as string[];
check(part.filter((x) => /readCells"/.test(x)).length === 1 && part[0].includes("B2002:F2500"), "and only for what's left", part);
const got = from(readProject, claudeSheets, readOrders, readLog(2, 2001), readLog(2002, 2500), readWidths);
const theirs = shapeSays(got.files?.["sheet.json"] || "") as Json;
const rows = JSON.parse(got.files?.["rows.json"] || "{}");
const cols = theirs.tabs?.[0].columns || [];
check(theirs.tabs?.map((t: Json) => t.name).join() === "Orders,Log,Empty" && theirs.timeZone === "Europe/Lisbon" && got.rows === 2505, "all of them read, the Sheet is made", got.need || got.error);
check(cols[1]?.type === "dropdown" && cols[1].options.map((o: Json) => o.color).join() === "gray,pink,#aa3300" && cols[2].type === "checkbox" && cols[4].type === "date" && cols[5].type === "person" && cols[3].format === "$#,##0.00" && cols[0].width === 210, "its columns have the types their cells had there: options in their colours, checkboxes, dates, people, and how numbers look", cols);
check(rows.t1[0].head && theirs.tabs[0].frozen.rows === 1 && rows.t1[1].cells.c4 === 1240.5 && rows.t1[2].cells.c7 === "02139" && rows.t1[4].cells.c4.formula === "=SUM(D2:D4)" && rows.t1[4].cells.c4.value === 1639.5, "its header row is one, kept in view, and a formula comes with its value", rows.t1);
check(Array.isArray(rowsGiven(got.files["rows.json"], theirs as Shape)) && rows.t2.length === 2500 && rows.t2[2499].cells.c2 === "Entry 2500", "every row of a long one is where it was");
check(got.notes.some((n: string) => /1 chart, merged cells/.test(n)) && got.notes.some((n: string) => /named ranges/.test(n)) && got.notes.some((n: string) => /"Log" was hidden/.test(n)), "and what didn't come is said", got.notes);

// ---------- a folder of one ----------
const folder = bringIn(Object.fromEntries(Object.entries(sheetFiles()).map(([p, s]) => [`out/${p}`, new TextEncoder().encode(s)]))) as Json;
check(folder.kind === "sheet" && Object.keys(folder.files).sort().join() === "rows.json,sheet.json", "a folder with a sheet.json and its rows is a Sheet", folder.error);
{
  const sheet = sheetFiles();
  const of = (files: Record<string, string>) => {
    const r = bringIn(Object.fromEntries(Object.entries(files).map(([p, s]) => [p, new TextEncoder().encode(s)]))) as Json;
    return [r.kind ?? r.error, ...Object.keys(r.files || {}).sort()].join(" ");
  };
  const under = (dir: string) => Object.fromEntries(Object.entries(sheet).map(([p, s]) => [`${dir}/${p}`, s]));
  const page = "<title>Orders</title><script src=app.js></script>";
  const held = [of({ "index.html": page, ...under("data") }), of({ "shop/index.html": page, ...under("shop/data") }), of({ "shop.html": page, ...under("data") }), of({ "doc.md": "# Plan", "files/sheet.json": sheet["sheet.json"] }), of({ "board.json": '{"v":1,"title":"B","order":[]}', ...under("data") })];
  check(held.join() === ["page data/rows.json data/sheet.json index.html", "page data/rows.json data/sheet.json index.html", "page data/rows.json data/sheet.json index.html", "doc doc.md files/sheet.json", "whiteboard board.json data/rows.json data/sheet.json rows.json"].join(), "one in a folder of a page, a doc or a whiteboard is a file of theirs", held);
  const top = [of(sheet), of({ ...sheet, "index.html": page }), of({ "README.md": "Exported.", ...under("out") })];
  check(top.join() === ["sheet rows.json sheet.json", "sheet index.html rows.json sheet.json", "sheet rows.json sheet.json"].join(), "one at the top still is a Sheet", top);
}

// ---------- on a server ----------
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sheets-")));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(5370, 10);
const URL_ = `http://127.0.0.1:${PORT}`;
const env: NodeJS.ProcessEnv = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_TERMINAL: "0", AGENTBOOK_CLAUDE: path.join(import.meta.dirname, "fake-claude.ts"), AGENTBOOK_CLAUDE_ROUTINES: "0", AGENTBOOK_ROWS_QUIET_MS: "400" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_FILES", "AGENTBOOK_PREVIEW_URL", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env });
const req = async (method: string, p: string, body?: unknown, cookie = ""): Promise<Json> => {
  const r = await fetch(URL_ + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const raw = Buffer.from(await r.arrayBuffer());
  let data: Json = {};
  try {
    data = JSON.parse(raw.toString());
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], raw, text: raw.toString(), headers: r.headers, ...data };
};
try {
  for (let i = 0; i < 200 && !(await fetch(`${URL_}/api/health`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100));
  const me = (await req("POST", "/api/auth/test-person", { username: "oscar", display_name: "Oscar" })).cookie;
  const page = (id: string) => req("GET", `/api/pages/${id}`, undefined, me);
  const rowsAt = async (id: string, v = 0): Promise<Json> => {
    const link = (await req("GET", `/api/pages/${id}/artifact${v ? `?v=${v}` : ""}`, undefined, me)).url as string;
    return req("GET", `${new URL(link, URL_).pathname.replace(/[^/]*$/, "")}_sheet/rows.json`, undefined, me);
  };
  const cellOf = (r: Json, at: string, c: string) => (r.rows as [string, Json][])?.find(([p]) => p === at)?.[1].cells[c];
  const made = await req("POST", "/api/pages/artifact", { files: inBase64({ ...sheetFiles(), "index.html": "<script>parent.postMessage('mine','*')</script>" }), title: "Kayak orders" }, me);
  check(made.status === 200 && isUuid(made.id), "a Sheet is made as any artifact is", made);
  const p1 = await page(made.id);
  check(!Object.keys(p1.files || {}).includes("rows.json") && p1.rows?.sha, "its rows aren't a file of it, and go with its version", p1.files);
  const link = (await req("GET", `/api/pages/${made.id}/artifact`, undefined, me)).url as string;
  const base = new URL(link, URL_).pathname.replace(/[^/]*$/, "");
  const served = await req("GET", `${base}index.html`, undefined, me);
  check(/id="agentbook-sheet"/.test(served.text) && /_sheet\/sheet\.js/.test(served.text) && !/parent\.postMessage\('mine'/.test(served.text), "it's served as agentbook's grid, whatever page came with it", served.text.slice(0, 300));
  check((await req("GET", `${base}_sheet/sheet.js`, undefined, me)).status === 200 && (await req("GET", `${base}_sheet/sheet.css`, undefined, me)).status === 200 && (await req("GET", `${base}_sheet/../../x`, undefined, me)).status !== 200, "with the grid's own files");
  const all = await rowsAt(made.id);
  check(all.rows?.length === 5006 && all.rev > 0 && cellOf(all, "t1/r2", "item") === "Blue kayak", "and all of its rows", all.text?.slice(0, 200));
  let found = "";
  for (let i = 0; i < 40 && !found.includes(made.id); i++, await new Promise((r) => setTimeout(r, 100))) found = (await req("GET", "/api/q/search?q=supplier", undefined, me)).text;
  check(found.includes(made.id), "its cells are looked through", found.slice(0, 300));
  check((await req("POST", `/api/pages/${made.id}/use`, { op: "sheet.since", args: { since: all.rev, marks: {} } }, me)).status === 200, "its frame asks what changed");

  // ---------- edits ----------
  const edit = (edits: object[], cookie = me, since = 0) => req("POST", `/api/pages/${made.id}/use`, { op: "sheet.edit", args: { edits, since, marks: {} } }, cookie);
  const write = (row: string, column: string, cell: unknown) => ({ kind: "writeCells", tab: "t1", cells: [[row, column, cell]] });
  const sumOf = (r: Json) => cellOf(r, "t1/r5", "price") as Json;
  check(sumOf(all).formula === "=SUM(«price.r2:price.r4»)" && sumOf(all).value === 1639.5 && JSON.stringify((cellOf(all, "t1/r5", "note") as Json).value) === '{"error":"#DIV/0!"}', "its formulas are kept by the ids of the cells they name, and calculated as it's made", sumOf(all));
  const one = (await edit([write("r3", "price", 100)], me, all.rev)).value as Json;
  check(one.rows.length === 2 && cellOf(one, "t1/r3", "price") === 100 && sumOf(one).value === 1650.5 && one.rev > all.rev, "a cell written, its frame gets that row and the ones whose formulas changed", one.rows?.map((x: Json) => x[0]));
  const most = (await edit([{ kind: "insertRows", tab: "t1", after: "r2", rows: [{ id: "new1", cells: { item: "Flag", price: 9.5 } }] }, write("r4", "note", { formula: "=XLOOKUP(«item.r3»,«item:item»,«due:due»)", value: null }), { kind: "deleteRows", tab: "t1", rows: ["r2"] }], me, one.rev)).value as Json;
  check(sumOf(most).formula === "=SUM(«price.new1:price.r4»)" && sumOf(most).value === 419.5 && JSON.stringify((cellOf(most, "t1/r4", "note") as Json).value) === '{"date":"2027-02-11"}' && most.ids.t1?.length === 5, "rows in and out, the sum goes by what's there", most.rows);
  const whole = await rowsAt(made.id);
  check(whole.rev === most.rev && whole.rows.length === 5006 && sumOf(whole).value === 419.5, "and it's what anyone who opens it gets");
  const wrongly = await edit([write("r3", "price", 5), write("gone", "price", 5)]);
  check(wrongly.error?.message === "Couldn't save: that row is gone." && cellOf(await rowsAt(made.id), "t1/r3", "price") === 100, "one that can't be made says why, and none of them is", wrongly);
  const filled = (await edit([write("r5", "note", null), write("r5", "who", { formula: "=SEQUENCE(4,3)", value: null })], me, most.rev)).value as Json;
  check(filled.rows.filter(([x]: [string]) => x.startsWith("t1/")).length === 4 && filled.ids.t1.length === 8 && (filled.rows.find(([x]: [string]) => x === "sheet/shape") as Json)?.[1].tabs[0].columns.length === 8, "a formula that fills more cells than there are gets the rows and the columns for them", filled.rows?.map((x: Json) => x[0]));
  const other = (await req("POST", "/api/auth/test-person", { username: "wen", display_name: "Wen" })).cookie;
  const theirs2 = await edit([write("r3", "price", 1)], other);
  check(theirs2.status !== 200 || theirs2.error, "someone who can't change the Sheet can't", theirs2.text);
  for (let i = 0; i < 40 && (await page(made.id)).version < 2; i++) await new Promise((r) => setTimeout(r, 100));
  const p2 = await page(made.id);
  const v1 = await rowsAt(made.id, 1);
  check(p2.version === 2 && sumOf(v1).value === 1639.5 && JSON.parse(Buffer.from((await req("GET", `/api/pages/${made.id}/file?path=sheet.json`, undefined, me)).raw).toString() || "{}").tabs?.[0].columns.length !== 7, "a while after, all of it is a version, and the one before has what it had", { v: p2.version, sum: sumOf(v1) });
  const homeRows = (await req("GET", `/api/pages/${made.id}/download?files=1`, undefined, me)).raw;
  const homeZip = (await unzip(homeRows, (b, n) => zlib.inflateRawSync(b, { maxOutputLength: Math.max(1, n) }), { max: 1e8, files: 10 })) as Json;
  const homeText = Object.values(homeZip.files || {}).map((b) => Buffer.from(b as Uint8Array).toString("utf8")).join("");
  check(Object.keys(homeZip.files || {}).sort().join() === "rows.json,sheet.json" && /=SUM\(D2:D4\)/.test(homeText) && homeText.includes("Waits on the supplier") && !homeText.includes("price.new1"), "taken home, it has its rows, and formulas name cells as people do", homeZip.error || homeText.slice(0, 500));

  // Its rows written again, as an agent's folder or a fresh import would.
  const less = { ...ROWS_SAID, t1: ROWS_SAID.t1.slice(0, 3), t2: [] };
  const again = await req("POST", `/api/pages/${made.id}/files`, { files: inBase64({ "sheet.json": JSON.stringify(SHAPE_SAID), "rows.json": JSON.stringify(less) }) }, me);
  const now = await rowsAt(made.id);
  check(again.status === 200 && now.rows?.length === 4 && now.rev > all.rev, "a write with rows has them be the Sheet's", again);
  const then = await rowsAt(made.id, 1);
  check(then.rows?.length === 5006 && !then.rev, "and the version before has the ones it had", then.text?.slice(0, 200));
  const back = await req("POST", `/api/pages/${made.id}/restore`, { v: 1 }, me);
  const put = await rowsAt(made.id);
  check(back.status === 200 && put.rows?.length === 5006, "put back, they're back", { back, n: put.rows?.length });
  const narrow = { ...SHAPE_SAID, tabs: [{ ...SHAPE_SAID.tabs[0], columns: SHAPE_SAID.tabs[0].columns.slice(0, 2) }] };
  const cut = await req("POST", `/api/pages/${made.id}/files`, { files: inBase64({ "sheet.json": JSON.stringify(narrow) }) }, me);
  const few = await rowsAt(made.id);
  check(cut.status === 200 && few.rows?.length === 6 && cellOf(few, "t1/r2", "state") === "Sent" && cellOf(few, "t1/r2", "price") === undefined, "a sheet.json alone changes its tabs and columns, and the rows go by those", { cut, n: few.rows?.length });

  const bad = await req("POST", `/api/pages/${made.id}/files`, { files: inBase64({ "sheet.json": JSON.stringify({ tabs: [] }) }) }, me);
  const plain = await req("POST", `/api/pages/${made.id}/data`, { writes: [{ path: "t1/r2", data: { at: "a0", cells: {} } }] }, me);
  check(bad.status === 400 && /1 to 200 tabs/.test(bad.error), "a write that breaks one is refused, with why", bad);
  check(plain.status !== 200, "and its rows can't be written as any app's, past what keeps them right", plain);
} finally {
  server.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 300));
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
