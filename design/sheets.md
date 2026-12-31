# A Sheet type

Status: built, in the order at the end, but for what "Not built" lists. Planned December 16, 2026. It replaces the line for sheets in section 6 of design/artifact-primitives.md, which planned a sheet as "the doc's table, plus formulas". This plans it as a type of its own, kept as app rows, with formulas calculated by Formualizer on the server from the first editing step. "Today" below was read in the code at f632772. The engines were measured on December 16, on this Mac, in Node 22.

## What real sheets hold

Two Sheets made at work on claude.ai, read cell by cell with the Docs connector:

| | A long one, a list of permissions | A small one, a list of prompts |
|---|---|---|
| Size | 1,328 rows, 13 columns, one tab, 278 KB as CSV | 35 rows, 13 columns, one tab |
| Filled cells | 14,057 texts | 415 texts, 34 checkboxes |
| Formulas | None | None |
| What else | Row 1 and columns A to D frozen, row 1 a table's header | Dropdowns with coloured options, a checkbox column, row 1 a table's header |

Neither has a formula yet. They use typed columns, checkboxes, dropdowns, a frozen header and a long list to scroll, sort and filter. Those come first, and formulas come with editing, so a sheet made here can calculate from the day it can be typed in.

## Why not the doc's table, or files like slides

- **The doc's table** is one block. 1,328 rows in one block can't be scrolled on a phone, one save rewrites all of it, and docs merge by block (design/typing-together.md), so two people changing two different rows clash. Its cells are text, with no place for a dropdown, a checkbox, a number's format or a formula.
- **Files, as slides are kept,** give versions, search, download and travel between hubs for nothing. But a file is also the unit of a clash: a deck saves each file with the sha it started from, and a moved sha is a conflict (server/api/app-data.ts, `publish`). A 1,328-row tab as one file is a conflict whenever two people type at once.
- **App rows** (`claude.use("db")`, server/storage/app-rows.ts) are saved and sent live one row at a time, in SQLite, so the server can write the rows an edit changed, and only those, in one transaction.

So a Sheet's rows are app rows, written by the server's sheet edits (below) rather than by the page directly. What files give for nothing and rows don't have yet is under "What app rows need first".

## What a Sheet is

A workbook of tabs. Each tab has columns, each with a type, and rows. It's kept in two places:

- **`sheet.json`, a file of the artifact,** and the marker of its type, as `deck.json` is a deck's: the tabs in order, and each tab's columns (id, name, type, width, a dropdown's options with their colours, a number's format), which rows are its header, what's frozen, the locale and the time zone.
- **One app row per row of the sheet,** at `<tab id>/<row id>`: `{ "at": "<order key>", "cells": { "<column id>": <value> } }`.

Columns and rows have ids of their own, not letters and numbers, so inserting a column rewrites no row, and sorting, inserting or moving a row rewrites only that row's `at`. `at` is a key that sorts between its neighbours (a fractional index), so a row goes between two others without renumbering the rest. A comment's place is a tab, a row and a column, so it stays on its cell through a sort.

A cell holds what Claude's `readCells` gives, so an import keeps everything:

| The cell holds | Kept as |
|---|---|
| nothing | absent |
| a number, a boolean (a checkbox), text | itself |
| a number in a format | `{"number": 0.5, "shown": "50%"}` |
| words in bold, italic, a link, a list | `{"markdown": "…"}` |
| a date, a time, both | `{"date": "2026-03-15"}`, `{"time": …}`, `{"dateTime": …}` |
| a person, or several | `{"user", "name"}`, or a list of them |
| an option of a dropdown | its label |
| a formula | `{"formula": "=SUM(B2:B3)", "value": 1200}`, with its references kept by id (under "Formulas") |

A Sheet holds at most 25,000 rows across its tabs and 64 MB, the limits of one app's rows (`ROWS_MAX`, `ROWS_BYTES`). Claude allows a million cells. Raising it waits for a sheet that needs more.

## Edits: one way in, for the page and for agents

Every change to a Sheet goes to the server, which makes it in one transaction, calculates, and writes the rows that changed. An agent's is a list of edits, shaped as Claude's `applyEdits` is (topic.sheets of the Docs connector), so an agent that has worked a Claude Sheet already knows them:

- **Reads:** `readSheets` (the tabs, their size, what's frozen) and `readCells` (a range, as Claude's, with its dropdowns and checkboxes). A range is read whole, with no 1,000-row stop, in parts of at most 10,000 cells.
- **Edits:** `writeCells`, `insertRows`, `deleteRows`, `moveRows`, `sortRows`, `insertColumns`, `deleteColumns`, `setColumn` (name, type, width, options), `addTab`, `renameTab`, `moveTabs`, `deleteTab`, `setFrozen`.

An agent names cells by address (`B7`) with the revision it read, as on Claude, and an edit whose rows or columns have moved since is refused, to read again.

The page sends the rows somebody changed, and in each only what's changed: its cells, its place, what else it says. They're named by the ids of rows and columns, which don't go stale while others insert, sort or delete. So what two people do at once is put together (server/sheet-rows.ts): each cell, field, tab and column by itself, whoever's change comes last where it's the same one, and a row, column or tab that one of them took out stays out.

A Sheet's rows are written only in these two ways, so every write is calculated. `ab_artifact_data` reads them and refuses to write them. Agents get one tool, `ab_sheet`, which takes a read or an `applyEdits`.

## Formulas

### The engine: Formualizer

Three engines run in JavaScript and are kept up. HyperFormula's licence ruled it out unrun. The other two each took Claude's 415 functions, 40 everyday formulas with known answers, and two workloads: the long sheet with a `COUNTIF` over its 1,327 rows in every row, and a model of 5,000 rows with five formulas each (25,000: sums, an `IF`, a running total, a `VLOOKUP` into a 500-row table). Both engines that ran gave the same answers to every workload.

| | Formualizer 0.17.1 | IronCalc 0.9.1 | HyperFormula 4.0.0 |
|---|---|---|---|
| Licence | MIT or Apache | MIT or Apache | Proprietary since 4.0: a paid licence |
| Claude's functions it has | 374 of 415 | 398 of 415 | Not run |
| Everyday formulas right | 39 of 40 (no `REGEXEXTRACT`) | 39 of 40 on ranges (`TEXTJOIN` keeps empty texts). On literal lists like `{1,2}`, `COUNTIF`, `SUMIFS`, `COUNTIFS` and `XLOOKUP` fail | |
| One edit, long sheet | 12 ms | 194 ms | |
| One edit, 25,000 formulas | 5 ms | 99 ms | |
| What an edit tells | The cells that changed | Nothing: everything is calculated again | |
| Inserting and deleting rows | Not in its JavaScript API | Yes, with references moved | |
| Functions of our own | Yes, `registerFunction` | No | |
| Size and memory | 14 MB of WebAssembly. About 100 MB for the first open sheet, then about 1 MB for each more of the long sheet's size | 8 MB native, or 2.2 MB WebAssembly. About 3 MB a sheet | 17 MB |
| Who keeps it | Started March 2025. One person wrote nearly all of it. 225 stars | Started November 2023. Two main authors, 71 contributors, 4,300 stars | |

**Formualizer**, because:
- It's 16 to 20 times faster on each edit.
- It returns exactly the cells an edit changed, which are the rows the server must write and send.
- Functions of our own fill what both engines lack.

What it lacks in row and column inserts is moot here, because references are kept by id (below). Its risk is that one person keeps it. So it sits behind a small interface of ours (server/sheet-calc.ts: load the tabs, set cells, calculate and get what changed, read a value), and IronCalc, measured above, is the one to swap in.

HyperFormula stopped offering GPL at 4.0. agentbook is under the PolyForm Strict licence, so it would be a paid licence either way.

### Where it runs

On the server, one calculator per Sheet that has a formula. It's loaded the first time the Sheet is edited or read, and let go after ten minutes with no edit. An edit sets its cells in the calculator and calculates. The server then writes each changed cell's value into its row, in the same transaction as the edit, and the rows go to the open pages as one change. The page draws what the rows hold, and agents and search read values from the rows, so every reader sees the same number.

Node 22 doesn't import a `.wasm` module without a flag, so the server reads Formualizer's file and starts it with its own JavaScript glue. The browser bundle doesn't grow, since the page never calculates.

### References by id

A formula is shown and typed with addresses (`=SUM(B2:B9)`), but kept with the ids of the rows and columns it names. The page, which knows its own order, turns the addresses into ids before it sends a formula. The server does the same for an agent's, with the order of the revision the agent read. When a Sheet's rows are inserted, deleted or moved, no formula is rewritten (a sort is the exception: a formula that moves with its row names the cells beside where it is now, as in Excel and Google Sheets): the calculator is loaded again with the addresses the new order gives. That took 73 ms plus 31 ms on the long sheet.

A range from row `r2` to row `r9` takes in a row inserted between them. When one of its ends is deleted, the server moves that end to its neighbour, in the same edit. `B:B` and `B2:B` stay whole columns.

Finding the references needs a small tokenizer of ours, in plugin/shared, the same for the page and the server: addresses and ranges, with a tab's name before them, outside quoted text.

### What else formulas need

- **Functions Claude has and Formualizer doesn't,** added with `registerFunction` in this order:
  - First: `REGEXMATCH`, `REGEXEXTRACT`, `REGEXREPLACE`, `REGEXTEST`, `SPLIT`, `JOIN`, `ISEMAIL`, `ISURL`, `ISBETWEEN`, `TO_DATE`, `EPOCHTODATE`, `COUNTUNIQUE`, `AVERAGE.WEIGHTED`, `ENCODEURL`. The patterns are run by RE2 (`re2js`, MIT), as Google Sheets' are: no pattern can hold the server up, and there are no lookaheads.
  - Then `SPARKLINE`, whose value is empty and which the page draws.
  - Later: the bond and matrix functions, which only Claude's finance sheets use.
  - Last: `ARRAYFORMULA`, `ARRAY_CONSTRAIN`, `FLATTEN`, `SORTN` and `COUNTUNIQUEIFS`, which need arrays handled by us.
- **Kept from day one:** an imported formula keeps the value it had on claude.ai until it's calculated here, so a function we lack shows that value, marked, and not an error.
- **`NOW` and `TODAY`** are calculated again on the hour while the Sheet is open, as Claude does. `RAND` keeps its numbers until its own cell is written.
- **Dates:** Formualizer gives a date as a JavaScript date; it's kept as `{"date"}`. The locale and the time zone are the Sheet's, as on Claude.

## What app rows need first

Two of these the Sheet can't do without:

| | Today | To build |
|---|---|---|
| **Live changes** | A change tells each open frame which collection changed, and the frame asks for the whole collection again, every listener a full query (server/app-bridge.ts:73-95), and again every 30 seconds. One cell typed in the long sheet sends the whole tab, some hundreds of KB, to every open copy | The rows changed since the `rev` a frame last saw. `rev` is already indexed. A deleted row leaves a mark with its `rev`, so deletes come too |
| **History** | None. A row keeps only what it holds now, and restoring an artifact's version leaves its rows as they are (app-data.ts:13) | When rows go quiet for a minute, and at most every ten minutes, their state is saved as a file in the artifact's version. Restoring a version puts its rows back. 300 versions are kept, as for every page |

Three more every app would use: a batch of writes from the bridge in one call, an update that replaces a value at a path (`update` merges objects into objects today, so a cell's old keys stay), and reading past 1,000 rows. A Sheet doesn't wait for them, because its rows are written and read by the server's own edits.

## The page

A frame of its own, like the deck's, with the sheet editor of `@open-relics/react` in it (`@open-relics/react/editor/standalone/sheet`): the one Open Relics has, so what's put right in one is right in both. It draws rows of one height, and only those on screen, so 1,328 rows scroll as smoothly as 35, with the header and frozen columns held in place. What's ours is what the package can't know:

- **The rows, and who may change them** (web/frame/rows.ts, web/sheet/main.ts): they come through the bridge, and what somebody changed goes to the server as rows (web/sheet/rows.ts).
- **What formulas come to:** the package has a calculator too, which isn't in our script (server/web-assets.ts). Ours is the server's, so every reader has the same number.
- **Its colors** in each edition, and the size of its text (web/sheet/sheet.css, web/themes/editor.css).

What a person can do in it, in the order it's built:

1. Read: scroll, frozen rows and columns, widths, each type drawn as itself (a checkbox ticks, a dropdown is a coloured pill), and a formula's value.
2. Edit a cell, or a formula in a bar above the grid, with the cells it names outlined. Paste a block from another sheet (tab-separated text), fill down with references moved, undo their own.
3. Rows: add, insert, delete, move. Columns: add, rename, change type, resize, delete.
4. Sort by a column, which saves the order for everyone. Filter, for the person alone, as Claude does.
5. Tabs: add, rename, reorder, delete.
6. Comments on a cell, with the comments every type has.

On a phone it scrolls both ways with the first column held, and a tap opens a cell to edit. Whoever may edit the artifact may send edits. A commenter comments and can't, as for apps (app-data.ts:50).

## Where it plugs in

There's no list of types. A type is told by its marker file, and that test is copied by hand in seven places: web/lib/artifacts.ts:9-22, server/api/page-comments.ts:26, server/api/artifacts.ts:77, web/components/pages/artifact.tsx:33, web/components/people/TheirThings.tsx:470, web/components/pages/state.ts:37 and plugin/shared/canvas.ts:107. The first step puts it in one function that all seven call, then adds `sheet.json` to it.

The rest follows what slides touched in d5f5948:

- **Format:** plugin/shared/sheet.ts, with `sheetProblem()` to check it and `sheetShell()` for the `index.html` the server writes.
- **Edits and calculation:** server/api/sheets.ts for the reads and `applyEdits`, plugin/shared/sheet-edits.ts for what an edit does, server/sheet-rows.ts for what comes from the page, server/sheet-calc.ts for the engine, plugin/shared/sheet-refs.ts for the tokenizer and references by id.
- **Server:** in server/api/artifacts.ts, `withViewer` (check and write the shell), serving the viewer, `artifactCheckForAgent`, search text from the rows' values (through `searchArtifactsBy`), download as one file, and the title from `sheet.json`.
- **Agents:** `ab_sheet`, and a topic `sheets` in `ab_artifact_guide` (the format, the edits, formulas and the functions we lack), a sheet branch in `ab_artifact_check` (every cell names a column of its tab, every dropdown cell is one of its options, every value fits its column's type, no formula is an error), and `ab_artifact_write` taking a folder with `sheet.json`, a `.csv` or an `.xlsx`.
- **Artifacts:** New Sheet in the list, its tile and icon.
- **Tests:** test/sheets.ts, test/sheet-calc.ts (the 40 formulas above and the two workloads, with their times), test/sheet-rows.ts (two people at once) and test/sheets-ui.ts, with the two real sheets as samples.

## Bringing one in, and taking it out

**From Claude.** Today the import loops. plugin/cli/claude-doc.ts:357 keeps only a doc's tabs with no mime or with `application/vnd.claude.page`. A Sheet's one tab is `application/octet-stream` with `content.engine: "workbook"`, so none is kept, and line 364 asks for "the doc itself again" forever. The project's own read already carries `workbook.readSheets`, beside `value`. So the import takes that, asks for `readCells` of each tab's `filledRange` in parts of at most 10,000 cells (250 rows of the long sheet), and maps:

| Claude | agentbook |
|---|---|
| a sheet | a tab |
| `dropdowns` over a column | that column's type dropdown, with its options and colours |
| `checkboxes` over a column | that column's type checkbox |
| `{formula, value}` | the same, with its references turned to ids |
| `lastFrozenRow`, `lastFrozenColumn` | what's frozen |
| `cellTables` header rows | the header |
| locale, time zone | the same |

Charts, pivot tables, conditional formats, merged cells and protections are named on the import's row as not brought, until there's a Sheet that has them. The parts are read back from the transcript as every Docs read is, so the agent never retypes a cell.

**From ChatGPT.** Its sheets are "coming soon" (plugin/shared/chatgpt.ts:25). Nothing to bring yet.

**From a file.** A `.csv` or `.xlsx` dropped on Artifacts becomes a Sheet. Formualizer reads `.xlsx`, formulas and all (`Workbook.fromXlsxBytes`), but drops the number formats, widths, dropdowns, frozen rows and headers, so the reader is ours (plugin/shared/xlsx-in.ts). It runs where the file is, in the browser or beside the agent, as the one for `.pptx` does. Of 364 Excel files from Apache POI's tests, 344 came in and 20 were refused with a reason; 30,067 of their 30,753 formulas came to the value Excel had saved.

**Out.** Each tab downloads as CSV. Formualizer doesn't write a new `.xlsx`, so the workbook's `.xlsx` is written by us (server/sheet-xlsx.ts), its cells with their formulas and values. Read back, 467,350 of 467,495 cells of those files were the same. There's no Excel on this Mac: what's written was checked against the format's schema and opened with openpyxl.

## Order

1. One function that tells an artifact's type, in place of the seven copies.
2. Live changes since a `rev`, and rows kept in an artifact's versions.
3. `sheet.json`, the rows, the reads, a grid that only reads, and the import from Claude. The two sheets above come in as Sheets rather than CSV files.
4. Editing with formulas: `applyEdits`, Formualizer on the server, references by id, the first functions of our own, and the page's editing.
5. `ab_sheet`, the guide topic and the check, for agents.
6. CSV and `.xlsx`, in and out.

Step 4 is the largest. Steps 1 and 2 help every artifact, and are worth doing on their own.

## Not built

- The three more every app would use, under "What app rows need first".
- Comments on one cell. A Sheet has the comments every artifact has.
- The phone's own date picker for a date cell.
- QUERY, MMULT, MINVERSE, MDETERM, IMPORTRANGE, IMPORTDATA, GOOGLEFINANCE, GOOGLETRANSLATE, IMAGE and some functions for bonds: 39 of the 512 asked for. A formula with one keeps the value it came with.
- Pivot tables. And an import from Claude or Excel leaves merged cells, conditional formats and charts, and says so, though the page draws those of a Sheet that has them (one from another Open Relics app).

## To decide

- **Rows on a person's other machines.** Rows answer only on the machine that holds the artifact's files, and a machine that becomes a spoke drops them (server/api/mesh.ts:273). That's as for apps today. A sheet may be what makes it matter.
- **A doc's table to a Sheet,** and back: "Make a sheet of this table" is cheap once both exist.
- **Whiteboard first, or Sheets?** design/artifact-primitives.md puts the whiteboard first. Neither imports from claude.ai today.
- **Calculating in the page too.** A typed formula's value comes back from the server, tens of milliseconds on the same network. If that feels slow, the page could run IronCalc's 2.2 MB WebAssembly for the cells on screen, with the server's answer still the one kept.
