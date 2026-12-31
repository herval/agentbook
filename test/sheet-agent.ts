#!/usr/bin/env node
// Sheets for agents (design/sheets.md, step 5): each edit of ab_sheet's as the workbook it leaves (plugin/shared/
// sheet-asks.ts), then the tool on a server: one made in a call, read, changed by its revision, refused when somebody
// edited since, filled from a file, and looked at with ab_artifact_check.
// Run: node test/sheet-agent.ts   (the look needs Chrome: AGENTBOOK_CHROME=<path> if it isn't where it usually is)

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SHAPE, blankShape, rowsGiven, shapeFrom } from "../plugin/shared/sheet.ts";
import type { Shape } from "../plugin/shared/sheet.ts";
import { bookFrom, readCells, readSheets } from "../plugin/shared/sheet-book.ts";
import type { Book } from "../plugin/shared/sheet-book.ts";
import { ASKS, asked } from "../plugin/shared/sheet-asks.ts";
import { EditError, applyEdits } from "../plugin/shared/sheet-edits.ts";
import { sheetSays } from "../plugin/shared/sheet-check.ts";
import { cellsIn, csvText } from "../plugin/shared/csv.ts";
import sheetTool from "../plugin/cli/tools/sheet.ts";
import guide from "../plugin/cli/tools/artifact-guide.ts";
import artifactCheck from "../plugin/cli/tools/artifact-check.ts";
import pageRead from "../plugin/cli/tools/page-read.ts";
import { localDisk } from "../plugin/cli/tools/disk.ts";
import { chromePath } from "../plugin/cli/artifact-look.ts";
import { spawnAgentbook, testPort } from "./harness.ts";
import type { Json } from "./harness-types.ts";
import { isUuid } from "../plugin/shared/ids.ts";

let failures = 0;
const check = (cond: unknown, label: string, more: unknown = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${!cond && more ? `\n      ${typeof more === "string" ? more : JSON.stringify(more)}` : ""}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---------- each edit, on the workbook ----------
const blank = () => bookFrom([[SHAPE, blankShape("en-US")]]);
// What a tab holds, as an agent reads it, its formulas alone.
const held = (book: Book, name = "Sheet1"): unknown[][] => {
  const t = book.shape.tabs.find((x) => x.name === name)!;
  const rows = (readCells(book, t, "") as Json).rows as Record<string, Json[]>;
  return Object.values(rows).map((r) => r.map((c) => (c && typeof c === "object" && "formula" in c ? c.formula : c)));
};
const tabOf = (book: Book, name = "Sheet1") => book.shape.tabs.find((x) => x.name === name)!;
const S = "Sheet1";
const write = (topLeft: string, rows: unknown[][], sheet = S) => ({ kind: "writeCells", sheet, topLeft, rows });
const fails = (book: Book, ...edits: unknown[]): string => {
  try {
    asked(book, edits);
  } catch (e) {
    if (e instanceof EditError) return `${e.at}: ${e.message}`;
    throw e;
  }
  return "";
};
const base = asked(blank(), [write("A1", [["Item", "Cost", "Share"], ["Train", "$48.00", "=B2/B$5"], ["Hotel", "$310.50", "=B3/B$5"], ["Food", 90, "=B4/B$5"], ["Total", "=SUM(B2:B4)", null]])]).book;
check(same(held(base), [["Item", "Cost", "Share"], ["Train", { number: 48, shown: "$48.00" }, "=B2/B$5"], ["Hotel", { number: 310.5, shown: "$310.50" }, "=B3/B$5"], ["Food", { number: 90, shown: "$90.00" }, "=B4/B$5"], ["Total", "=SUM(B2:B4)"]]) && tabOf(base).columns[1].format === "$#,##0.00", "cells are written as they'd be typed, formulas by the cells they name", held(base));
const typed = asked(blank(), [write("A1", [["'007", "15%", "2026-03-14", "3/14/2026", "14:30", true, null, "=1+(2*3"]]), write("C3", [[1]])]).book;
check(same(held(typed), [["007", { number: 0.15, shown: "15%" }, { date: "2026-03-14" }, { date: "2026-03-14" }, { time: "14:30:00" }, true, null, "=1+(2*3)"], [null, null, 1]]) && (readSheets(typed).sheets[0] as Json).filledRange === "A1:H3", "words, a percentage, dates, a time, true, a blank, and a formula left open", held(typed));
const back = asked(base, [write("A1", Object.values((readCells(base, tabOf(base), "") as Json).rows as Record<string, unknown[]>))]);
check(same(held(back.book), held(base)), "what a read gives can be written back as it is");
const wide = asked(blank(), [write("AB40", [["far"]])]).book;
check((readSheets(wide).sheets[0] as Json).filledRange === "AB40" && tabOf(wide).columns.length === 28, "rows and columns past the end are made");

const after = (...edits: unknown[]) => asked(base, edits).book;
const ins = after({ kind: "insertRows", sheet: S, besideRow: 3, side: "below", count: 2 }, write("A4", [["Museum", 20]]));
check(held(ins)[5][1] === "=SUM(B2:B6)" && same(held(ins)[3], ["Museum", { number: 20, shown: "$20.00" }]), "a row inserted inside a sum is in the sum, and the next edit goes by where it is now", held(ins));
const colIn = after({ kind: "insertColumns", sheet: S, besideColumn: "B", side: "left" }, { kind: "deleteRows", sheet: S, rows: "4" });
check(held(colIn)[3][2] === "=SUM(C2:C3)" && held(colIn)[1][3] === "=C2/C$4", "a column in, a row out", held(colIn));
check(same(held(after({ kind: "deleteColumns", sheet: S, columns: "B" }))[1], ["Train", "=#REF!/#REF!"]), "a column that's gone is #REF! in what named it", held(after({ kind: "deleteColumns", sheet: S, columns: "B" })));
check(held(after({ kind: "moveRows", sheet: S, rows: "4", afterRow: 1 })).map((r) => r[0]).join() === "Item,Food,Train,Hotel,Total" && held(after({ kind: "moveRows", sheet: S, rows: 2, afterRow: null }))[0][0] === "Train", "rows moved");
check(same(held(after({ kind: "moveColumns", sheet: S, columns: "A", afterColumn: "C" }))[0], ["Cost", "Share", "Item"]), "columns moved");
const sorted = after({ kind: "setHeader", sheet: S }, { kind: "sortRows", sheet: S, rows: "2:4", byColumn: "B", direction: "descending" });
check(held(sorted).map((r) => r[0]).join() === "Item,Hotel,Food,Train,Total" && tabOf(sorted).frozen?.rows === 1 && (readSheets(sorted).sheets[0] as Json).headerRows[0] === "1", "a header set, and rows sorted under it", held(sorted));
const list = asked(blank(), [write("A1", [["Name"], ["c"], ["a"], ["b"]]), { kind: "setHeader", sheet: S, rowCount: 1 }, { kind: "sortRows", sheet: S, byColumn: "A", direction: "ascending" }]).book;
check(held(list).flat().join() === "Name,a,b,c", "with no rows said, all of them but the header");
check(tabOf(asked(list, [{ kind: "setHeader", sheet: S, rowCount: 0 }]).book).frozen === undefined, "a header taken off");
const copied = after({ kind: "addSheet", name: "Plan" }, { kind: "copyCells", sheet: S, range: "A1:C3", toSheet: "Plan", toTopLeft: "B2" });
check(same(held(copied, "Plan")[1], [null, "Train", 48, "=C3/C$5"]), "cells copied to another sheet, their formulas moved along", held(copied, "Plan"));
const cols = after({ kind: "makeDropdown", sheet: S, range: "D2:D5", options: [{ label: "Paid", color: { kind: "standard", hue: "green", shade: "light" } }, { label: "Due", color: "magenta" }, "Late"] }, { kind: "setColumns", sheet: S, columns: "E:F", type: "checkbox", widthInPixels: 90 }, { kind: "setColumnWidths", sheet: S, columns: "A", widthInPixels: 220 }, { kind: "setColumns", sheet: S, columns: "B", format: "#,##0" });
const said = (readCells(cols, tabOf(cols), "A1:F5") as Json) as Json;
check(same(said.dropdowns, [{ column: "D", options: [{ label: "Paid", color: "green" }, { label: "Due", color: "pink" }, { label: "Late", color: "orange" }] }]) && same(said.checkboxes, ["E", "F"]) && tabOf(cols).columns[0].width === 220 && said.rows["3"][1].shown === "311", "a dropdown (Claude's colours or ours), checkboxes, widths and a format, each a whole column's", [said.dropdowns, said.checkboxes, said.rows["3"]]);
const tabs = after({ kind: "addSheet", name: "Plan" }, { kind: "addSheet", name: "Notes" }, { kind: "moveSheets", sheets: ["Notes"], afterSheet: null }, { kind: "renameSheet", sheet: "Sheet1", name: "Trip costs" }, write("A1", [["='Trip costs'!B5*2"]], "Plan"), { kind: "deleteSheet", sheet: "Notes" }, { kind: "setSheetSettings", sheet: "Plan", settings: { lastFrozenRow: 2, lastFrozenColumn: "A" } }, { kind: "setTimeZone", timeZone: "America/Sao_Paulo" }, { kind: "setLocale", locale: "pt-BR" });
check(same(readSheets(tabs).sheets.map((t: Json) => t.name), ["Trip costs", "Plan"]) && held(tabs, "Plan")[0][0] === "='Trip costs'!B5*2" && same(tabOf(tabs, "Plan").frozen, { rows: 2, columns: 1 }) && tabs.shape.timeZone === "America/Sao_Paulo" && tabs.shape.locale === "pt-BR", "sheets added, named, moved and deleted; what's kept in view; a place's clock and signs", tabs.shape);
const all = asked(base, [{ kind: "setLocale", locale: "pt-BR" }, { kind: "addSheet", name: "Plan" }, write("A1", [["=Sheet1!B2"]], "Plan"), { kind: "insertRows", sheet: S, besideRow: 1, side: "above" }]);
const there = applyEdits(base, all.edits).book;
check(same(held(there), held(all.book)) && held(there, "Plan")[0][0] === "=Sheet1!B3" && there.shape.locale === "pt-BR", "the edits it's made into leave the same workbook");

const NO: [string, RegExp, ...unknown[]][] = [
  ["an edit there isn't, with the ones there are", /^0: There's no edit "paintCells": writeCells, copyCells/, { kind: "paintCells" }],
  ["a sheet there isn't", /^1: There's no sheet "Costs": "Sheet1"/, write("A1", [[1]]), write("A1", [[1]], "Costs")],
  ["a corner that's no cell", /^0: "A" isn't a cell/, write("A", [[1]])],
  ["a formula's own cell written as an error", /^0: B1: an error is what a formula comes to/, write("A1", [[1, { error: "#N/A" }]])],
  ["a row there isn't", /^0: "Sheet1" has 5 rows/, { kind: "deleteRows", sheet: S, rows: "9" }],
  ["rows as a list", /^0: rows is "3:4"/, { kind: "deleteRows", sheet: S, rows: [3, 4] }],
  ["a name taken", /^0: .*"sheet1"/, { kind: "addSheet", name: "sheet1" }],
  ["a time zone that's none", /^0: "Mars\/Base" isn't a time zone/, { kind: "setTimeZone", timeZone: "Mars/Base" }],
  ["a dropdown with no options", /^0: options: a dropdown has options/, { kind: "makeDropdown", sheet: S, range: "A:A", options: [] }],
  ["a setting a sheet hasn't", /^0: A sheet here has no tabColor/, { kind: "setSheetSettings", sheet: S, settings: { tabColor: "red" } }],
];
for (const [label, re, ...edits] of NO) check(re.test(fails(base, ...edits)), `refused, with which and why: ${label}`, fails(base, ...edits));
check(/Up to 100 edits go at once/.test(fails(base, ...Array.from({ length: 101 }, () => write("A1", [[1]])))), "a hundred at once");
const looks = structuredClone(base);
Object.assign(looks.shape.tabs[0], { charts: [{ title: "Costs", kind: "bar", x: "A2:A4", series: [{ values: "B2:B4", color: "teal" }], at: "E2:H10" }] });
Object.assign(looks.rows.get(looks.shape.tabs[0].id)![4], { merged: { [looks.shape.tabs[0].columns[1].id]: { columns: 2 } } });
const told = readSheets(looks).sheets[0] as Json;
check(same([told.mergedCells, told.charts], [["B5:C5"], [{ title: "Costs", kind: "bar", at: "E2:H10", x: "A2:A4", series: ["B2:B4"] }]]) && !("charts" in readSheets(base).sheets[0]) && !("mergedCells" in readSheets(base).sheets[0]), "a tab's merged cells and charts are told of, where there are any", told);
check(/under|merged/.test(fails(looks, write("C5", [["x"]]))), "nothing is written under a merged cell", fails(looks, write("C5", [["x"]])));
let big = blank();
const t0 = performance.now();
big = asked(big, [write("A1", Array.from({ length: 20_000 }, (_, i) => [`row ${i}`, i, "2026-03-14", `=B${i + 1}*2`]))]).book;
check((readSheets(big).sheets[0] as Json).filledRange === "A1:D20000" && performance.now() - t0 < 4000, `20,000 rows in one edit (${Math.round(performance.now() - t0)} ms)`);

// ---------- what's wrong in one ----------
const shape = shapeFrom({ tabs: [{ id: "t1", name: "Jobs", columns: [{ id: "a" }, { id: "b", type: "dropdown", options: [{ label: "Done" }] }, { id: "c", width: 60, format: "$#,##0.00" }, { id: "d" }] }] }) as Shape;
const given = rowsGiven(JSON.stringify({ t1: [{ cells: { a: "Job", b: "State", c: "Cost" } }, { cells: { a: "Wash", b: "Done", c: 1234567.5 } }, { cells: { a: "Dry", b: "Started", c: "90" } }, { cells: { a: "Fold", d: { formula: "=1/0", value: { error: "#DIV/0!" } } } }] }), shape) as [string, never][];
const wrongs = sheetSays(bookFrom([[SHAPE, shape], ...given]));
check(wrongs.length === 5 && /Jobs D4: =1\/0 comes to #DIV\/0!/.test(wrongs[0]) && wrongs.some((w) => /B's dropdown: B3 "Started"/.test(w)) && wrongs.some((w) => /kept as text.*: C3/.test(w)) && wrongs.some((w) => /C is too narrow for C2/.test(w)) && wrongs.some((w) => /reads as a header/.test(w)), "a look says the error, the option there isn't, the number that's text, the narrow column and the header", wrongs);
check(same(cellsIn('a;"b;c"\r\n1,5;"say ""hi"""\r\n'), [["a", "b;c"], ["1,5", 'say "hi"']]) && same(cellsIn("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]) && csvText([["a,b", 'x"y', "plain"]]).trim() === '"a,b","x""y",plain', "a CSV is read by its own separator, and written");

// ---------- the server, and the tool ----------
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sheet-agent-")));
fs.mkdirSync(path.join(HOME, "cli"), { recursive: true });
fs.writeFileSync(path.join(HOME, "cli", "gate.json"), JSON.stringify({ folders: [HOME], starts_per_hour: 1000 }));
const PORT = testPort(4892);
const URL_ = `http://127.0.0.1:${PORT}`;
const project = path.join(HOME, "dev", "app");
fs.mkdirSync(project, { recursive: true });
async function req(method: string, p: string, body?: unknown, cookie = ""): Promise<Json> {
  const r = await fetch(URL_ + p, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let data: Json = {};
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], ...data };
}
const env: Record<string, string | undefined> = { ...process.env, AGENTBOOK_HOME: HOME, AGENTBOOK_PORT: String(PORT), AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_AGY: "0", AGENTBOOK_GROK: "0", AGENTBOOK_TERMINAL: "0" };
for (const k of ["AGENTBOOK_PLUGIN_DIR", "AGENTBOOK_CHANNEL", "AGENTBOOK_HUB", "AGENTBOOK_URL", "AGENTBOOK_OWNER", "AGENTBOOK_LAUNCH_ID", "AGENTBOOK_LABEL", "AGENTBOOK_PREVIEW_URL", "CLAUDE_JOB_DIR"]) delete env[k];
const server = spawnAgentbook({ env, stdio: ["ignore", "ignore", "pipe"] });
server.stderr.on("data", (d) => process.env.DEBUG && process.stderr.write(d));
type Out = { content: { type: string; text?: string; data?: string }[]; isError?: boolean };
try {
  for (let i = 0; i < 100 && !(await fetch(`${URL_}/api/health`).then((r) => r.ok, () => false)); i++) await sleep(100);
  const me = (await req("POST", "/api/auth/test-person", { username: "oscar", display_name: "Oscar" })).cookie as string;
  await req("POST", "/api/hello", { proc: "box-1", label: "osprey", agent: "Claude", session_id: "sess-a", cwd: project });
  const call = async (method: string, p: string, body?: unknown) => {
    const r = await req(method, `/api/procs/box-1${p}`, body);
    if (r.status >= 400) throw new Error(String(r.error));
    return r;
  };
  const run = async (args: Json, t: { run: typeof sheetTool.run } = sheetTool) => {
    const r = (await Promise.resolve(t.run(args, { call, disk: localDisk, where: project } as never)).catch((e: Error) => ({ content: [{ type: "text", text: e.message }], isError: true }))) as Out;
    return { text: r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n"), isError: !!r.isError, pictures: r.content.filter((c) => c.type === "image") };
  };
  const revOf = (said: string) => Number(/revision (\d+)/.exec(said)?.[1]);

  const made = await run({ title: "Trip budget", emoji: "🧳", edits: [write("A1", [["Item", "Cost"], ["Train", "$48.00"], ["Hotel", "$310.50"], ["Total", "=SUM(B2:B3)"], ["Each", "=B4/B9"]]), { kind: "setHeader", sheet: S, rowCount: 1 }] });
  const id = /\(([\w-]+)\): http/.exec(made.text)?.[1] || "";
  check(!made.isError && isUuid(id) && /#\/artifacts?\/|pages\//.test(made.text) && revOf(made.text) > 0 && /Sheet1 B5: #DIV\/0!, =B4\/B9/.test(made.text), "a Sheet is made with its cells in one call, which says the formula that comes to an error", made.text);
  const page = await req("GET", `/api/pages/${id}`, undefined, me);
  check(page.status === 200 && page.title === "Trip budget" && page.artifact_type === "sheet" || page.type === "sheet" || /sheet/.test(JSON.stringify(page).slice(0, 4000)), "and is one of its person's artifacts", Object.keys(page));
  const none = await run({ title: "Broken", edits: [write("A1", [["x"]], "Nope")] });
  check(none.isError && /edits\[0\] \(writeCells\): There's no sheet "Nope"/.test(none.text) && (await req("GET", "/api/pages/broken", undefined, me)).status === 404, "one whose edits can't be made isn't made", none.text);

  const about = await run({ artifact: id });
  check(/1 sheet:/.test(about.text) && /"filledRange":"A1:B5"/.test(about.text) && /"headerRows":\["1"\]/.test(about.text) && /you: \{"user":"[^"]+","name":"Oscar"\}/.test(about.text), "read, it says its sheets, its revision and who its person is", about.text);
  const read = await run({ artifact: id, sheet: S, range: "A2:B5" });
  const rev = revOf(read.text);
  check(/2: \["Train",\{"number":48,"shown":"\$48\.00"\}\]/.test(read.text) && /4: \["Total",\{"formula":"=SUM\(B2:B3\)","value":\{"number":358\.5,"shown":"\$358\.50"\}\}\]/.test(read.text) && rev > 0, "and its cells by their rows, formulas with what they come to", read.text);

  const edit = await run({ artifact: id, base: rev, edits: [{ kind: "insertRows", sheet: S, besideRow: 3, side: "above" }, write("A3", [["Food", 90]]), write("B6", [["=B5/2"]])] });
  const rev2 = revOf(edit.text);
  check(!edit.isError && rev2 > rev && !/error/.test(edit.text), "changed, the answer is the new revision, and no error is left", edit.text);
  const now = await run({ artifact: id, sheet: S });
  check(/5: \["Total",\{"formula":"=SUM\(B2:B4\)","value":\{"number":448\.5,"shown":"\$448\.50"\}\}\]/.test(now.text) && /"number":224\.25/.test(now.text), "and all of it is calculated again", now.text);

  // Its person edits it on their page: an agent that read before that is told, and theirs stays.
  const book = await req("GET", `${new URL((await req("GET", `/api/pages/${id}/artifact`, undefined, me)).url, URL_).pathname.replace(/[^/]*$/, "")}_sheet/rows.json`, undefined, me);
  const rows = (book.rows as [string, Json][]).filter(([p]) => p !== SHAPE);
  const [tab, row] = rows.find(([, r]) => Object.values(r.cells).includes("Food"))![0].split("/");
  const col = Object.keys(rows.find(([, r]) => Object.values(r.cells).includes("Food"))![1].cells)[1];
  const theirs = await req("POST", `/api/pages/${id}/use`, { op: "sheet.edit", args: { edits: [{ kind: "writeCells", tab, cells: [[row, col, 400]] }], since: book.rev, marks: {} } }, me);
  const late = await run({ artifact: id, base: rev2, edits: [write("B3", [[1]])] });
  check(theirs.status === 200 && late.isError && /was edited since revision/.test(late.text) && /Sheet1 3/.test(late.text) && /base \d+/.test(late.text), "refused when somebody edited since, with where", late.text);
  const again = await run({ artifact: id, base: Number(/base (\d+)/.exec(late.text)?.[1]), edits: [{ kind: "copyCells", sheet: S, range: "A3:B3", toTopLeft: "D3" }] });
  check(!again.isError && /"shown":"\$400\.00"/.test((await run({ artifact: id, sheet: S, range: "B3" })).text), "and goes through with the revision it names, theirs still there", again.text);
  for (const [label, args, re] of [
    ["with no base", { edits: [write("A1", [[1]])] }, /base is the revision/],
    ["with a later one than there is", { base: 1e6, edits: [write("A1", [[1]])] }, /was edited since/],
    ["that change nothing", { base: revOf(again.text), edits: [write("A2", [["Train"]]), { kind: "sortRows", sheet: S, rows: "2", byColumn: "A" }] }, /leave it as it is|Changed/],
  ] as [string, Json, RegExp][]) check(re.test((await run({ artifact: id, ...args })).text), `edits ${label}`, (await run({ artifact: id, ...args })).text);
  check(/isn't a range/.test((await run({ artifact: id, sheet: S, range: "??" })).text) && /There's no sheet "X"/.test((await run({ artifact: id, sheet: "X" })).text) && /No Sheet "nope"/.test((await run({ artifact: "nope" })).text), "what isn't there is said");

  // Rows from a file where the agent works.
  fs.writeFileSync(path.join(project, "orders.csv"), `Order,Day,Amount\n${Array.from({ length: 3000 }, (_, i) => `"Order, ${i + 1}",2026-03-${String((i % 28) + 1).padStart(2, "0")},${i}.5`).join("\n")}\n`);
  fs.writeFileSync(path.join(project, "more.json"), JSON.stringify([["Extra", { date: "2026-04-01" }, 7]]));
  const filled = await run({ title: "Orders", edits: [{ kind: "writeCells", sheet: S, topLeft: "A1", file: "orders.csv" }, { kind: "writeCells", sheet: S, topLeft: "A3002", file: "more.json" }, { kind: "addSheet", name: "Totals" }, write("A1", [["=SUM(Sheet1!C2:C)", "=COUNTA(Sheet1!A2:A)"]], "Totals")] });
  const ORDERS = /\(([\w-]+)\): http/.exec(filled.text)?.[1] || "";
  const totals = await run({ artifact: ORDERS, sheet: "Totals" });
  check(!filled.isError && /"value":4500007/.test(totals.text) && /"value":3001/.test(totals.text), "a CSV and a JSON file fill one, with totals over them", [filled.text, totals.text]);
  const part = await run({ artifact: ORDERS, sheet: S });
  check(part.text.length < 70_000 && /\nnext: A\d+:Z?/.test(part.text), "a long read says what's left", part.text.slice(-200));
  const missing = await run({ title: "None", edits: [{ kind: "writeCells", sheet: S, topLeft: "A1", file: "none.csv" }] });
  fs.writeFileSync(path.join(project, ".env"), "KEY=1");
  const secret = await run({ title: "None", edits: [{ kind: "writeCells", sheet: S, topLeft: "A1", file: ".env" }] });
  check(missing.isError && /edits\[0\]: couldn't read rows/.test(missing.text) && secret.isError && !/KEY/.test(secret.text), "a file that isn't there, or holds secrets, isn't read", [missing.text, secret.text]);

  // What else an agent has for one.
  const asPage = await run({ page: id }, pageRead as never);
  check(/ab_sheet/.test(asPage.text) && /filledRange/.test(asPage.text), "ab_page_read says its sheets, and where its cells are", asPage.text.slice(0, 1200));
  const topic = (await run({ topic: "sheets" }, guide as never)).text;
  const example = /ab_sheet\((\{ title[\s\S]*?\n\] \})\)/.exec(topic)?.[1] || "";
  const shown = asked(blank(), (new Function(`return ${example}`)() as Json).edits).book;
  check(held(shown, "Costs")[3][2] === "=SUM(C2:C3)" && ASKS.every((k) => topic.includes(k)), "the guide's example can be made, and it names every edit there is", ASKS.filter((k) => !topic.includes(k)));
  const spoke = await run({ artifact: "@wen/orders" });
  check(spoke.isError, "one on somebody else's agentbook can't be reached", spoke.text);

  if (!chromePath()) console.log("SKIP  the look: no Chrome here (AGENTBOOK_CHROME names one)");
  else {
    const bad = await run({ artifact: id, base: revOf((await run({ artifact: id })).text), edits: [write("F1", [["=NOSUCH(1)"]])] });
    const look = await run({ artifact: id }, artifactCheck as never);
    if (process.env.AGENTBOOK_SHOT_DIR) look.pictures.forEach((p, i) => fs.writeFileSync(path.join(process.env.AGENTBOOK_SHOT_DIR!, `sheet-look-${i}.jpg`), Buffer.from(p.data!, "base64")));
    check(/#NAME\?/.test(bad.text) && !look.isError && look.pictures.length === 1 && /In its cells:\n- Sheet1 F1: =NOSUCH\(1\) comes to #NAME\?/.test(look.text), "a look has a picture of its grid, and what's wrong in its cells", look.text);
  }
} finally {
  server.kill("SIGTERM");
  await sleep(300);
  fs.rmSync(HOME, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
