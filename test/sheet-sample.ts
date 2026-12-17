// A made-up Sheet for the tests (sheets.ts, sheets-ui.ts): as its files, and as what a session reads of the same one on
// claude.ai with the Docs connector (plugin/cli/claude-sheet.ts).

export const SHAPE_SAID = {
  locale: "en-US",
  tabs: [
    {
      id: "t1",
      name: "Orders",
      frozen: { rows: 1, columns: 1 },
      columns: [
        { id: "item", width: 200 },
        { id: "state", width: 130, type: "dropdown", options: [{ label: "To do", color: "gray" }, { label: "Sent", color: "green" }, { label: "Late", color: "red" }] },
        { id: "paid", width: 80, type: "checkbox" },
        { id: "price", width: 110, format: "$#,##0.00" },
        { id: "due", width: 120, type: "date", format: "d mmm yyyy" },
        { id: "who", width: 140, type: "person" },
        { id: "note", width: 260 },
      ],
    },
    { id: "t2", name: "Numbers", columns: [{ id: "a" }, { id: "b" }] },
    { id: "t3", name: "Blank", columns: [{ id: "a" }] },
  ],
};
const head = (cells: Record<string, string>) => ({ head: true as const, cells });
export const ROWS_SAID = {
  t1: [
    head({ item: "Item", state: "State", paid: "Paid", price: "Price", due: "Due", who: "Owner", note: "Notes" }),
    { cells: { item: "Blue kayak", state: "Sent", paid: true, price: 1240.5, due: { date: "2027-03-04" }, who: { user: "u_1", name: "Ana Prado" }, note: { markdown: "**Two** boxes, see [the list](https://example.com/list)" } } },
    { cells: { item: "Paddle", state: "Late", paid: false, price: 89, due: { date: "2027-02-11" }, who: { user: "u_2", name: "Ben Osei" }, note: "Waits on the supplier\nCall on Monday" } },
    { cells: { item: "Life jacket", state: "To do", price: 310, note: "=not a formula" } },
    { cells: { item: "Total", price: { formula: "=SUM(D2:D4)", value: 1639.5 }, note: { formula: "=D5/0", value: { error: "#DIV/0!" } } } },
  ],
  // Enough of them that most are out of view.
  t2: Array.from({ length: 5000 }, (_, i) => ({ cells: { a: i + 1, b: i % 7 ? `Row ${i + 1}` : `Needle ${i + 1}` } })),
};
export const sheetFiles = (): Record<string, string> => ({ "sheet.json": JSON.stringify(SHAPE_SAID), "rows.json": JSON.stringify(ROWS_SAID) });
export const inBase64 = (files: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(files).map(([p, t]) => [p, Buffer.from(t).toString("base64")]));

/* ---------- on claude.ai ---------- */

export const LINK = "https://claude.ai/artifact/QqWwEeRrTtYyUuIiOoPpAa";
export const SLUG = "99999999-8888-7777-6666-555555555555";
export const NODE = "node-sheet-1";
const frame = { slug: SLUG, url: LINK, artifactUrl: LINK };
const container = { kind: "project", id: SLUG };
let n = 0;
// One call of the session's and its answer, as two lines of its conversation's record.
export const turn = (input: object, answer: object, before = ""): string => {
  const id = `toolu_s${++n}`;
  const text = `${before}${JSON.stringify(answer)}`;
  return [JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id, name: "mcp__docs__read", input }] } }), JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text }] }] } })].join("\n");
};
const of = (payload: object) => ({ ref: { object: "node", id: NODE }, container, engine: "workbook", payload });
const says = (value: object) => ({ verdict: "allow", value, frame });
export const readProject = turn({ ref: { object: "project", id: LINK } }, { ...says({ name: "Kayak orders", tabs: {} }), files: [{ id: "f1", name: "Sheet", mime: "application/octet-stream", content: { id: NODE, engine: "workbook" } }] }, "<artifact-content-authored-by-others/>\n");
export const readSheets = turn(
  of({ kind: "readSheets" }),
  says({
    revision: 7,
    locale: "en-US",
    timeZone: "Europe/Lisbon",
    sheets: [
      { name: "Orders", rowCount: 1000, columnCount: 26, filledRange: "A1:G5", linkFragment: "#s1", lastFrozenColumn: "A", cellTables: [{ cellTableId: "tb1", columns: "A:G", headerRows: "1", footerRows: null }], chartCount: 1 },
      { name: "Log", rowCount: 3000, columnCount: 5, filledRange: "B2:F2500", linkFragment: "#s2", isHidden: true },
      { name: "Empty", rowCount: 1000, columnCount: 26, linkFragment: "#s3" },
    ],
    namedRanges: [{ name: "Prices", range: "Orders!D2:D4" }],
  }),
);
const options = [
  { optionId: "o1", label: "To do", color: { kind: "standard", hue: "gray", shade: 200 } },
  { optionId: "o2", label: "Sent", color: { kind: "standard", hue: "magenta", shade: 200 } },
  { optionId: "o3", label: "Late", color: { kind: "rgb", hex: "#AA3300" } },
];
export const readOrders = turn(
  of({ kind: "readCells", sheet: "Orders", range: "A1:G5" }),
  says({
    revision: 7,
    sheet: "Orders",
    range: "A1:G5",
    rows: {
      1: ["Item", "State", "Paid", "Price", "Due", "Owner", "Notes"],
      2: ["Blue kayak", "Sent", true, { number: 1240.5, shown: "$1,240.50" }, { date: "2027-03-04" }, { user: "u_1", name: "Ana Prado" }, { markdown: "**Two** boxes" }],
      3: ["Paddle", "Late", false, { number: 89, shown: "$89.00" }, { date: "2027-02-11" }, { user: "u_2", name: "Ben Osei" }, "'02139"],
      4: ["Life jacket", "To do", null, { number: 310, shown: "$310.00" }],
      5: ["Total", null, null, { formula: "=SUM(D2:D4)", value: { number: 1639.5, shown: "$1,639.50" } }, null, null, { formula: "=D5/0", value: { error: "#DIV/0!" } }],
    },
    mergedRanges: ["A6:B6"],
    dropdowns: [{ dropdownId: "ddn_1.0", ranges: ["B2:B5"], options }],
    checkboxes: [{ ranges: ["C2:C3"] }],
  }),
);
// A part of the second sheet: rows `from` to `to`, as one read of 10,000 cells takes them.
export const readLog = (from: number, to: number): string =>
  turn(
    of({ kind: "readCells", sheet: "Log", range: `B${from}:F${to}` }),
    says({ revision: 7, sheet: "Log", range: `B${from}:F${to}`, rows: Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [String(from + i), [`Entry ${from + i}`, from + i, { number: (from + i) / 100, shown: `${from + i}%` }]])) }),
  );
export const readWidths = turn(
  of({ kind: "readCellFormats", sheet: "Orders", range: "A1:G3" }),
  says({ sheet: "Orders", formats: [{ ranges: ["E2:E3"], format: { numberFormat: { pattern: "d mmm yyyy" } } }], columnWidths: [{ columns: "A", widthInPixels: 210 }, { columns: "B:C", widthInPixels: 96 }] }),
);
