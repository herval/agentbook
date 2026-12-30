# One Artifacts section, and imports from Claude

Status: planned and built, all five steps in order, December 15, 2026. Most of this file is the plan as it was written; "As built", at the end, says where what's built differs from it and what isn't done.

Pages, dashboards, notes and artifacts become one thing, an **artifact**, with a type. They share one list, one kind of address and one set of rules, and each type that has a counterpart on claude.ai can be imported from there. So each of our types has to hold everything its counterpart holds, or the import loses something.

## What maps to what

| agentbook today | Proposed type | On claude.ai | In the first batch |
|---|---|---|---|
| Note | **Doc** | Docs | Yes |
| Dashboard | **Dashboard** | Data (dashboards) | Yes, last |
| Artifact | **App** | A plain web page | Yes |
| (one screen of one, through `ab_artifact`) | **Canvas** | Design | Yes |
| Page of widgets | **Page** | None | Nothing to import |
| none | **Whiteboard** | Whiteboard | Yes (design/whiteboard.md) |
| none | **Slides** | Slides | Yes |
| none | **Design system** | Design System | Built December 22, 2026 (docs/artifacts.md) |
| none | **Sheet** | Sheets | Built (design/sheets.md) |

"Artifact" becomes the name of all of them, so today's freeform HTML artifact needs a name of its own. "App" is the proposal.

Docs, web pages and canvases are nearly all of what people make on claude.ai, as far as we've seen, with a few whiteboards, sheets and dashboards. That sets the order below.

## Where Claude keeps each one, and how we read it

| Type | Where its content is | Read with | Tested here |
|---|---|---|---|
| Web page | Files: `index.html` and what it loads | The artifact tools | No: `ab_artifact` takes these today |
| Design | Files: `project/canvas.json` and one `.dc.html` per screen | The artifact tools, or the project's .zip | Yes, from a zip |
| Docs | The Docs service, as a tree of blocks | The Docs connector: `read` | Yes, two docs |
| Data | The artifact's database: `dash/*`, `datasets/*`, `files/*`, and uploads | `db_list`, `db_get` | No: the one dashboard found is empty |
| Whiteboard | The artifact's database: `board/meta`, `elements/*` | `db_list` | Yes, two boards |

claude.ai has no API we can call from the server. The content is reached only by an agent signed in to claude.ai, with the artifacts server or the Docs connector. So an import has two ways in:

- **A link.** agentbook starts a thread that reads the artifact and hands it over. agentbook-cli takes the content from the conversation's record, as `docExports` does today, so the agent never retypes it.
- **A file.** Drop a `.zip`, `.html` or `.md`. No agent is needed.

Claude Code has two sets of tools for this, the built-in Artifact tool and the claude-artifacts server, and a session can swap one for the other midway. `ab_artifact`'s instructions name only the first. They should say what to read and where to save it, for whichever the agent has.

## What every type needs

Claude gives these to all its types. We have them on some.

| | Today | Change |
|---|---|---|
| Comments on a part of it, with replies, resolve and "send to the agent" | Notes only | Move notes' comments and suggestions into the shared record. A comment's place is words (Doc), a widget (Page, Dashboard), a screen (Canvas) or an element (App). |
| Files of its own: pictures, fonts, data | Artifacts only | Any type can have `files`. A Doc needs them for pictures and figures. |
| Size | 8 MB, 64 files | Claude allows 16 MB a page, 512 files and 256 MB. Ours is 512 files and 48 MB since step 2: an upload by hand goes as base64 in one request, which takes up to 80 MB. A contact's agentbook from before takes files up to 8 MB. |
| Uploads (`/_blob/<id>` addresses) | Named as missing | Read each with the artifact tools, keep it as a file, and rewrite the address. |
| Where it came from | A link, on artifacts | The link, its version and the date, on every type. "Import again" makes a new version. |

Two things Claude has that this batch doesn't match: several people typing in one document at once (notes refuse a write over someone else's change instead), and a public link for people without an account.

## Doc (notes, against Claude Docs)

Notes hold paragraphs, three heading levels, to-dos, lists, quotes, callouts, code, dividers and notes inside notes. Tables, pictures and raw HTML are kept as written and can't be edited in place: the parser calls them "raw". In two real docs put through it, every table came out raw.

Claude's markdown export isn't enough to import from: it turns date and people chips into text, and each chart or diagram into a placeholder line. The connector's `read` gives the whole tree, so the importer reads that.

**Keep markdown as what's stored.** Comments, suggestions, versions and every agent's edits find their place by the words, so a tree of blocks would mean rebuilding all of them. What markdown lacks gets a small extension:

| Claude has | Store it as | In the editor |
|---|---|---|
| Tables people edit, with column widths, cell colour, alignment, merged cells | A GFM table, with a `{: widths=… }` line under it. One with merged cells: an HTML table | A table block: add, remove and resize. New |
| Charts and diagrams | A `figure` fence: an SVG kept in the doc's files, plus its rows as JSON | Shown, with its data to open. New |
| Pictures, sized, cropped and aligned | `![alt](file){width=…}` | A picture block: drop, paste, resize. New |
| Dropdown chips (Status: In progress) | `[[status:In progress]]`, with its options in the doc's head | A chip with a menu. New |
| Date and people chips | `[[date:2026-12-15]]`, `@name` | Chips. New |
| Bullets that fold | `- > text` | A toggle. New |
| Underline, colour, highlight, superscript, subscript | A short list of inline HTML tags (`<u>`, `<mark>`, `<sup>`, `<sub>`, `<span data-color>`) | In the selection bar. New |
| Footnotes | GFM's `[^1]` | Numbered, with the notes at the end. New |
| Formulas, CSV, table of contents | `latex`, `csv` and `toc` fences | Built: KaTeX, and Mermaid too (design/artifact-primitives.md) |
| Tabs | Docs inside the doc, in order | A tab bar over them. Docs inside docs exist |
| Comments and their threads | The comments we have | A comment's `label` gives the words it's on |
| Suggested edits | The suggestions we have | Exists |
| Font and page width for the doc | Fields on the record | New |

What ours has beyond Claude's: callouts, any agent @'d at a point in the text, every thread that read or named it, and versions by thread.

**Charts and diagrams** are stored by Claude as a small JSX module. Claude's newer charts draw their own SVG from rows kept beside them, as the diagrams do. One real diagram was converted here: its source was read with the connector, compiled, run with a 30-line stand-in for the JSX runtime in a process with no network code and no file access outside its folder, and came out as a plain SVG with all 51 of its labels. So:

- The conversion runs in agentbook-cli, in a process of its own (`node --permission`, with a time limit). On Node 24 that flag stops files and programs but not the network, and `node:vm` isn't a security boundary. A doc others can edit is code others wrote, so the build should compare this with converting in the artifact's own frame, which has no network. The SVG is cleaned with DOMPurify before it's shown.
- agentbook-cli needs a JSX compiler. esbuild is only a development dependency today.
- Colours are Claude's CSS variables (`--cds-*`), mapped to our theme's.
- An older kind of chart is a definition that Claude's page draws, with no SVG in it. Those come as a picture, which the connector can give.

## Canvas (against Design)

A type of its own, with files like an App's: `canvas.json`, one HTML file per screen, and our viewer. The viewer was prototyped outside the repo with a real project: six screens, its fonts taken in (25 files, about 600 KB), links between screens, wide and on a phone, light and dark, with no errors.

- **The frame** (`artifactCsp`, server/api/artifacts.ts) gets `frame-src` for the artifact's own files. Each screen is served with the same rules as before, so it still has no network.
- **Both shapes of `canvas.json`**: the live one (`boards`, `order`, `notes`) and the export's (`artboards`, `annotations`). The prototype was run with the export's only.
- **Also to read**: pages, sticky notes, drawn shapes, sections, a screen that fills the window (`expand: "fill"`), which screen opens first (`launch`), components used across screens (`dc-import`), and design system files under `project/ds/`.
- **Uploading a .zip** by hand. Upload takes only an HTML file or a folder now.
- **Agents making one** write plain HTML screens and a `canvas.json`. They don't use Claude's `.dc.html` format, because its runtime is Anthropic's and no licence to ship it was found. An import keeps the runtime it came with.

Not matched: a properties panel for how a part of a screen looks. Since Dec 30, 2026, **Edit** has screens and notes to drag, a screen's words to type in, and its files as text (design/artifacts.md, "By hand"). The rest changes by asking an agent.

## App (against a plain web page)

This already works: files, libraries from a CDN taken in, theme, deep links, search, versions. The gap is `claude.use(name)`, which gives a page abilities it asks for. Most pages ask for nothing; `db` and `user` are what we've seen asked for.

| Ability | Ours |
|---|---|
| `db`: rows kept outside the page, shared or each person's, with rules | New: rows kept per artifact on the server, through the bridge. The most useful one, since agents can read and write them too |
| `user`: who's looking | New, small |
| `artifact`: the page saves itself as a new version | New, through the bridge, for its owner and who can edit it |
| `downloads`, `assets` | New, small |
| `sample`: ask Claude | Our plan for `agentbook.ask(…, { answer: true })` (design/artifacts-quality.md, item 5) |
| `mcp`: the viewer's connectors | MCP servers are on Connectors (docs/connectors.md); letting a page call them isn't built |
| `room`, `comments`, `tts`, `dictation`, `files`, `desktop`, `ui` | `null`, which Claude's contract tells pages to expect |

The frame gets a `window.claude.use` that answers for the abilities we have and gives `null` for the rest. An imported page then runs without its code being changed.

## Dashboard (against Data)

This is the largest gap, because the two are built differently:

- **Ours** is a grid of panels (number, chart, table, list), each with a query in its source's language. agentbook runs the queries through the owner's connectors. It has time ranges, variables, comparison with the period before and thresholds, which Claude's format doesn't define.
- **Claude's** is a free HTML page, with scripts that draw it with d3 from named datasets through a `dash` object. A dataset is a connector's call, an attached file or rows people typed.

A free page can't be turned into panels reliably, so ours needs both layouts:

1. **Datasets as their own thing**: `{ title, description, source }`, where a source is a query (as now), a connector call, a file or saved rows. Panels and scripts both read them.
2. **A free layout** beside the grid: the dashboard's HTML in the App's frame, with a `dash` object we write ourselves: `data`, `onData`, `draw`, `calc`, `loader`, `params`, `setParams`, `resetParams`, `refresh`, `colors`, `setLink`. d3 comes from npm. Claude's own runtime isn't ours to ship.
3. **Filters with rules**: Claude's `{{name}}` blanks each have a rule (a list, a pattern, a range), checked before a query runs. Our variables have only lists.
4. **Where a number came from**: elements marked `data-source` open the dataset behind them.

**Live numbers after an import.** Claude's datasets call claude.ai's connectors, as whoever is looking. We can't use those. An imported dataset keeps its query and comes with its rows saved at import, marked with their date. It goes live once the same connector is on agentbook: Datadog now, others after MCP connectors are built.

The instructions for this type were read in full, but with no filled-in dashboard to read, nothing has been tested. The first step is to make one on claude.ai to import.

## Page

Claude has no page of widgets that agents keep current, so there's nothing to import. Pages gain the shared comments, and can show a Doc's figures and a dashboard's datasets.

## What changes in agentbook

**One record.** A page is already the record for dashboards and artifacts (`kind`), with versions, contributors, archive, groups, feed, mentions, search and contacts. Notes are the odd one out: 25 files read or write `state.notes`. A note becomes `kind: "doc"` with its `text`, and its `comments`, `suggestions`, `parent` and `refs` become fields any kind may have. A note's `people` become contributors.

- A note and a page can have the same id today. One of the two gets a new id, and its old address keeps opening it (`alias`).
- Hubs send each other `pages` and `notes` records, and may run different versions. A hub says which it takes (`TAKES`, server/records.ts), so one that doesn't know docs yet is still sent notes. The same goes for contacts' agentbooks, whose `note` and `page` records stay readable.

**One list.** `#/artifacts` lists everything, narrowed by type, by whose it is (yours, your agents', shared with you), by what needs you (waits for your OK, open comments), by where it came from (Claude), and archived. The sidebar's Pages, Dashboards, Artifacts and Notes become one row, which still lists the ones your agents are working on. `#/pages`, `#/dashboards` and `#/notes` open the list at their type, and every old link keeps working. New offers the types, and beside it is Import, which takes a link or a file.

**The tools.** There are 13 today. Listing, reading, commenting, suggesting and importing become one each for all types. Writing stays one tool per type (`ab_doc_write`, `ab_page_write`, `ab_dashboard_write`, `ab_app_write`, `ab_canvas_write`), since each takes a different body and a single tool would describe them all badly. The old names keep working, for sessions already running and plugins not yet updated.

## Order

1. **One list and one name** (built). The list, filters, sidebar, addresses and Import's shell, over the records as they are. No data changes, so it can ship alone.
2. **Canvas and App imports** (built). A canvas is an app with a `canvas.json` (plugin/shared/canvas.ts), so it needed no new kind of record. The viewer, `frame-src`, zips, uploads and the new limits. The risky part is prototyped.
3. **Docs** (built, but for the one record). Notes move into the one record, comments go to every type, then the new blocks, then the importer. The largest step, and the one most artifacts need.
4. **What an App keeps** (built): `db`, `user`, `artifact` and `downloads` behind `claude.use`.
5. **Dashboards** (built). Datasets, the free layout, filters with rules, then the importer, with saved rows first.

Slides (design/artifact-primitives.md), sheets (design/sheets.md), whiteboards (design/whiteboard.md) and design systems (docs/artifacts.md) are built.

## To decide

1. **The names.** Doc, Page, Dashboard, App, Canvas. "App" is the least certain: many of these are reports or explainers. "Web page" is Claude's word, but it's too close to Page.
2. **Dashboards now or later.** They're the most work, can't be live until MCP connectors exist, and the account has none to import. The plan keeps them in the batch, last.

## As built

**Names.** Doc, Page, Dashboard, App and Canvas, as planned. The tools kept their names (`ab_note_write`, `ab_artifact_write`), since running sessions and plugins know them, and none were merged. New ones: `ab_artifact_data`, and topics data, canvas and dashboard in `ab_artifact_guide`.

**One record: not done.** Docs are still `state.notes`. The list, comments, files, tabs and "where it came from" work the same on both, so nothing in the app waited on it, and moving it risks what hubs and contacts' agentbooks send each other. It's a change of its own if it's wanted.

**Comments** are on every type (server/api/page-comments.ts), for the people who keep the thing, in the side bar. A place is a widget, a screen or a dataset's name. Suggestions are still a doc's only.

**Docs.** Markdown is still what's stored. A chart or a diagram from Claude Docs is a file of the doc's that draws itself, in a locked frame (plugin/shared/doc-figure.ts). Comments come under the name of whoever said them, recorded as brought in by the agent. Formulas and paragraph alignment come too, now that docs have them. Not brought: fonts and page width.

**Apps** (server/app-bridge.ts, server/api/app-data.ts, plugin/shared/app-rows.ts). `db`, `user`, `artifact`, `assets` and `downloads` answer; the rest is null. An app doesn't have to declare what it uses: `agentbook.json` only narrows it. Rows stay on the hub with the app's files, aren't rolled back with a version, and aren't there for a contact on another agentbook.

**Dashboards** are of two kinds:

- The grid (plugin/shared/dashboards.ts) gained datasets, which are queries several panels share (`dash.datasets`; a panel keeps a copy with the dataset's name, which a change to it rewrites), and variables with a rule. Its panels don't read files or saved rows: a panel's number always comes from a query, as before.
- The free layout is an artifact with a `dashboard.json` (plugin/shared/dash-page.ts): the file's name decides, so an app can't have an unrelated file of that name at its top. Its runtime is ours (web/dash/), bundled with d3 and put in the page as it's served (server/dash-frame.ts), so a fix to it reaches every dashboard. Its scripts run once the page is in place. The frame asks for a query by its dataset's name and its filters (`dash.query`), never by its text, and the server checks each filter against its rule before it asks the owner's connector.

A rule is the few words of JSON Schema that limit a value (plugin/shared/filter-rules.ts). A query's filter without one is refused when the dashboard is written. Filters are in the address.

**The Data importer** (plugin/cli/claude-data.ts) was written against a small dashboard made on claude.ai for it, with made-up numbers: a CSV, a query, saved rows, a filter, a page in three files. It came in and drew with no change to its code. What a session read is taken from its conversation's record, as a doc is, with each query's answer found by its tool and its arguments. Nothing of it is run by agentbook, and the agent is told to run only what reads. It hasn't been tried on a dashboard somebody uses, as the account has none.

**Importing again** (`ab_artifact` with `into`) makes the next version of an app, a canvas or a dashboard, and leaves the rows kept here alone. A doc comes as a new one.

**Not done**: a Page showing a doc's figure or a dashboard's dataset; design systems; claude.ai connectors that agentbook doesn't have, whose datasets stay at the answer saved.
