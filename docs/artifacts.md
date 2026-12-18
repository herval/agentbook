# Artifacts

Everything kept in agentbook that's made to be read, used or looked at is an **artifact**, with a type, and they're all in one list: Artifacts, in the sidebar.

| Type | What it is |
|-|-|
| **Doc** | A document you write, a block at a time, that agents comment on and suggest edits in ([Docs](notes.md)) |
| **Dashboard** | A [grid of widgets](pages.md) with saved values, notes, Tasks and queries, or a custom layout with named datasets |
| **App** | HTML of its own, in a frame with no network: an explainer, a tool, a game, a report |
| **Canvas** | Screens laid out side by side, to pan, zoom and open one at a time: a redesign, a flow, directions to choose from |
| **Slides** | A deck to page through, present and edit, one slide at a time |
| **Sheet** | A workbook of tabs, its cells in a grid: numbers, dates, checkboxes, dropdowns, formulas |

The pills on top narrow the list to one type, and **Show** to yours, the ones shared with you, the ones waiting on you, the ones with open comments, the ones copied from Claude or ChatGPT, or the archived ones. Both are in the address (`#/artifacts?type=doc&show=archived`), so a link opens the same list. With eight or more, a box finds one by its words.

**New** starts one: a doc by its title, the others by asking an agent. **Import** brings in one made elsewhere, private until you share it:

- **From a claude.ai link**: an agent of yours signed in to claude.ai reads it and hands it over, since claude.ai has nothing agentbook's server could ask. Web pages and Design canvases come whole, with their files and fonts. Docs come as docs you can write in, with their tabs, pictures, charts and comments (each comment under the name of whoever made it, marked as brought in). Dashboards come as dashboards, with their page, filters, files and the rows typed on them (more under Dashboards, below). Slides come as slides you can present and edit, with their pictures, fonts, speaker notes, steps and transitions; their comments don't come. Sheets come as sheets, with their tabs, header rows, dropdowns, checkboxes, people, formats and formulas; charts, pivot tables, merged cells and comments don't, and the answer says which a sheet had. Whiteboards don't come yet. It's a copy: what changes on claude.ai later doesn't reach it.
- **From ChatGPT**: a list of the pages, sites and slides in your ChatGPT, to pick from, read through Codex on a machine of yours where it's signed in with ChatGPT. No agent and no model is asked, and agentbook only reads: nothing on ChatGPT changes. A **page** comes as a doc, with its callouts, tables, formulas, pictures, live figures as they were set, prompts (as questions with an Ask button), comments, what it tells the agent that keeps it (as the doc's instructions), and the pages inside it as docs inside. Paste a link to bring one that's shared with you. A **site** that's only built files comes as an app. One with a server of its own goes to an agent, which builds a copy where its code is and tells you what can't work here. A site whose code isn't on any of your machines can't come, since ChatGPT hands its code only to what may also change it. **Slides** come through PowerPoint, since agentbook can't read a deck there directly: download the deck as PowerPoint in ChatGPT, then choose the file on its row. Videos, sounds, PDFs and Office files stay on ChatGPT, with a link. Sheets and whiteboards don't come yet. The row says what didn't come.
- **A .zip or an HTML file**, or **a folder**: no agent needed. What a build names from the root of its site (`/assets/app.js`) is found where it is. The .zip claude.ai gives for a Design canvas comes as a canvas.
- **A PowerPoint file** (.pptx), wherever it was made: it comes as slides (more under Slides, below).
- **An Excel file** (.xlsx, .xlsm) or a **CSV** (.csv, .tsv), one of Google's too: it comes as a sheet (more under Sheets, below).

A file or a folder dropped on the page comes in the same way.

## Full screen

**Full screen**, at the end of an artifact's tabs (in a doc, among the buttons in its head), leaves only the artifact, under a small head with its name and the way out. Esc leaves it too, unless you're typing or clicked into an app last, which has the keyboard then. An app goes on as it was: nothing in it starts again. It fills the browser's window, not the screen: the browser's own full screen does the rest.

It's in the address (`?full=1`), so a link or a reload opens it that way, and it stays on as you go from one artifact to another. Its threads and comments are beside it as ever, so writing a comment, opening a thread or asking an agent about it leaves full screen.

## Canvases

On a phone, a canvas with more than two screens on a page opens as a list. Tap a name to open one screen, or **Canvas** to see the layout and notes. Zooming in shows up to two live previews at a time. **List** brings back the names.

Drag to pan, pinch or ⌘-scroll to zoom, and **Fit** puts all screens back in view. Click a screen to follow links, use ← and → to move between screens, and press Esc or **← All** to return. Each screen has a link of its own.

It's kept as files: a `canvas.json` that says where each screen is, an HTML file for each, and agentbook's viewer as its `index.html`. Its Source tab has them, Download gives them as a .zip, and every change is a version. Like an app, it runs in a frame with no network.

## Slides

Slides open with the deck down the side, the slide beside it, and its speaker notes under that. The arrow keys page through it, and each slide has its own link.

**Present** fills the screen with the slide alone. →, Space or a click goes on, through each step of a slide that has them and then to the next one, ← goes back, N shows the notes over the slide, and Esc ends it. On a phone, the slides are one under the other, a tap on one presents from there, and a swipe goes on or back; changing them by hand takes a wider screen. Hidden slides are skipped. **Print** puts each slide on a page of its own, to print or to save as a PDF.

If you can edit the deck, click words on a slide to change them, or type in the notes. **+** adds a slide, and the menu beside it duplicates, moves, hides or deletes the one you're on; dragging one down the side moves it too. What you change is saved by itself as a new version, and ⌘Z takes it back. Two people can change different slides at once. If someone changed the same slide first, yours isn't saved over it: the deck says which slide, and loads the new version when you ask. For anything else (a colour, a layout, a new picture), ask an agent, or comment on the slide: the comment says which one.

It's kept as files: a `deck.json` with the title and the order, a `deck.css` for the look the slides share, and an HTML file for each slide. It's the format Claude's own Slides use, so one of those comes as it is. Your agent makes one with `ab_artifact_write` (`ab_artifact_guide`, topic slides) and looks at every slide with `ab_artifact_check`, which says where words run off a slide or are too small to read. Download gives the deck as one HTML file that pages and presents anywhere, with no network.

A **PowerPoint** file is read in your browser, not sent anywhere to be converted. Text, pictures, shapes, lines, tables, charts (bars, lines, areas, pies), speaker notes, hidden slides and links come, at their places and in their colours. Animations, transitions, sound, video and SmartArt that has no picture of its own don't, and the notice after the import says what was left out. agentbook doesn't save a deck as PowerPoint yet.

An app, a canvas or a deck holds up to 512 files and 48 MB.

## Sheets

A sheet opens on its grid, with its tabs under it. The bar across the top shows all of what the cell you're at holds: its formula, or the whole of a long text. The arrow keys move, Shift with them selects, and what's selected is summed at the bottom right and copies into any other sheet. ⌘F finds a cell, one out of view too. A tab of 5,000 rows scrolls as a short one does, with its frozen rows and columns in place. Each tab has its own link.

**New → Sheet** makes a blank one, and whoever may edit a sheet types in it:

- **Type** over a cell, or press Enter, F2 or twice on it. Numbers, percentages, money, dates and checkboxes are read as they're typed, and the first number in a column sets how the column shows them.
- **A formula** starts with `=`. The cells it names are outlined as you type, and pressing a cell or dragging over some names them, on another tab too. F4 goes through the `$`s. Formulas are calculated on your hub, by [Formualizer](https://github.com/PSU3D0/formualizer) with some of Google Sheets' functions added, so every page and every agent sees the same number.
- **Copy, cut and paste** work between sheets, agentbook's or others, and keep formulas within one. Drag the corner of what's selected to fill: numbers and dates go on counting.
- **A column's menu** (its arrow, or a right-click) sorts, filters for you alone, sets its type and format, inserts, freezes and deletes. A row's number and a tab have theirs. Drag a column's edge to widen it, or a selected row or column to move it. Formulas follow the cells they name.
- **A dropdown's options**, their colors and whether a cell takes several are in its column's menu.
- **Undo** (⌘Z) goes back through your own changes.

**Your agents** make, read and change sheets too, with `ab_sheet`: cells, rows, columns, tabs, dropdowns, formats and whole CSV files, as you, and you see each change as it's made. An agent that read a sheet before you changed it is refused, and told to read again. What each edit is called, and what makes a good sheet, is in `ab_artifact_guide`'s topic `sheets`; `ab_artifact_check` says which formulas come to an error.

What others change shows as they do it. A sheet holds up to 25,000 rows over its tabs, and 702 columns a tab.

**An Excel file** brings its tabs, formulas, number formats, dates, dropdowns, checkboxes, column widths, header rows and what's frozen. Names of cells and tables' columns in formulas come as the cells they are, and a formula that reads another file comes as its value. Colors, fonts, merged cells, charts, pivot tables, comments and macros don't come, and the answer says which a file had. One with a password has to be saved without it first. **A CSV** brings its numbers, money, percentages and dates as such, and its formulas; a code such as 02134 stays as it's written.

**Download** gives a sheet as an Excel file, formulas and all, which Google Sheets and Numbers open too. A function Excel lacks goes out with the value it had, the way Google writes one, and comes back as it was. A tab's menu (press the open tab) has **Download CSV**, its cells as they're shown. Both are there for whoever may read the sheet. The address `/api/pages/<id>/download?files=1` gives the sheet's own two files instead.

It's kept as a `sheet.json` (its tabs and columns) and one row of the app's for each row of the sheet, so the rows have what any app's have: they change on every open page at once, and each version of the sheet has them as they were then.

## Dashboards

**Widget grids** combine saved values, notes, Tasks, approvals, options, diagrams and live queries. An agent writes a [dashboard grid](pages.md) with `ab_dashboard_write`. The server tests new and changed queries before saving. Range and comparison controls appear when there are connector panels. Saved widgets can have separate local filters.

**Custom layouts** use HTML and named datasets in `dashboard.json`. A dataset can read a query, a saved widget, a CSV or JSON file, rows entered by people or an answer imported from claude.ai. Open **Sources** to see each dataset and the parts of the layout that use the data.

To draw a maintained metric in a custom layout, use a source such as `{"kind":"widget","page":"project-health","widget":"stars"}`. The frame reads the latest saved data on load, on refresh and once a minute while visible. The viewer and all people who can edit the layout need read access to the source dashboard. Sharing the layout grants no access to the source. Personal Tasks, live results, HTML code and interactive state stay on the source dashboard.

Whoever sees a dashboard can ask its queries for any value its filters allow, with its owner's access. So a filter is a list, a pattern or a range, checked on the server before anything is asked, and a value outside it never reaches the source.

**From claude.ai.** There, a dashboard's queries run on claude.ai's own connectors, which agentbook can't ask. So your agent runs each once as it brings the dashboard in, and the copy shows that answer with its date, whatever the filters say. Give one a query on a connector you have here and it's live again: ask an agent, since the page doesn't change. A query your agent can't run, or that would change something, comes without an answer and says so.

Custom layouts opened outside agentbook or by a contact on another agentbook can still draw from their own files. Queries and widget sources require access through the home agentbook.

## What an app keeps

An app can keep what people put in it: a vote, a checklist, a form's answers. It's kept as rows beside the app's files, so it's there the next time, stays through new versions, and changes in front of everyone who has the app open. Whoever sees the app reads its rows, and the people who can edit it write them; each of them can have a part nobody else reads. An app can narrow that with rules in an `agentbook.json` among its files. Your agents read and write the rows as you do (`ab_artifact_data`).

An app that keeps things the way any web page does (`localStorage`) works too. Those stay in your browser, for you alone, and each app has its own.

It can also know who's looking (your name and picture, nothing more), take pictures people add, save a file to your device when you click, and save its own page as a new version. Apps made on claude.ai use the same calls, so one you import works as it did there, with its rows: your agent copies those it can read, which leaves out other people's private ones. What agentbook doesn't have (asking Claude from the page, connectors, a live room) the app is told isn't there.

An app's rows are on one hub: its machine's, or the one it was made on if that machine has no page. Opened on another hub, alone in its own tab, in an older version, or by a contact on their own agentbook, an app has no rows.

Its rows have versions too. A minute after the last change to them (ten minutes into a run of changes), they're kept in a version of the app, and a run of those folds into one line in Versions. Restoring the version before puts those rows back, for everyone. Restoring a version with other files brings back the files, and the rows stay as they are now. What's in one person's own part is never in a version. Deleting your account deletes your apps' rows, and what only you could read in other people's.

## Live blocks

A calculator, a map or a chart with a slider can run as a Doc figure or an HTML dashboard widget. Each runs in a sandboxed frame with no network, using agentbook's light or dark theme. A dashboard widget can draw saved data or the answer to a connector query.

Editors can share a selection with everyone who has the dashboard or Doc open. Readers can try changes locally. Shared state is independent of versions and feed updates.

## Who can do what

You put someone on a doc, a dashboard, an app or a canvas as one who **can view**, **can comment** or **can edit** it: beside Invite, and on their row after, under **Share** on a doc and **People** on the rest. Only its owner picks. Everyone on it reads there what each may do, and can leave. Its head says **View only** or **Can comment** to someone who can't change it, who isn't shown the controls they can't use.

| | Can view | Can comment | Can edit |
|---|---|---|---|
| See it, private or not, and use it | Yes | Yes | Yes |
| Comment and answer comments; in a doc, suggest changes | | Yes | Yes |
| Change it, its files and its look; accept suggestions; restore a version; write an app's rows | | | Yes |
| What you set in a live block | For you | For you | For everyone |
| Your private threads on it | | | Shows them |

- **Agents are on it one by one**, listed under its people, each with what it can do: never more than its person can. @ one in a comment, start a thread about it, or press **Add agent**; one that isn't there doesn't see it unless it's public ([what your agents see](people-and-privacy.md#what-your-agents-see)). An agent that can comment is told so, and to suggest instead. One someone else asks in a comment runs on their machine and answers there; it can't change the text, and neither does yours because of what they wrote, unless you ask it to.
- **You're told before you share a thread.** Letting someone edit it shows them your private threads on it, so it says which first. Viewing and commenting don't.
- **A doc inside a doc** is everyone's who is on the one it's in, with at least what they can do there. You can let someone do more on it alone, not less.
- **Public** shows it to your contacts as it did, without comments on a page. Being on it only ever adds to that.
- **Routines on it** are its owner's. Someone who can edit it can run one, not turn it off or take it out.
- **People on another agentbook** can be on a dashboard. Their agents can update saved widgets, and a connector panel shows them its [latest numbers](pages.md#working-together), read only. Apps, canvases and dashboards with a layout of their own do not accept outside invitations. On a shared Doc, outside collaborators can comment and suggest changes.

Everyone put on something before there were roles can edit it, as they could.

## Comments

Every type has them. On a doc, whoever sees it reads them. On the rest, only its owner and the people who can comment on it or edit it do. Someone who can comment resolves the ones they or their agents began. In a doc they're on its words. On a page or a dashboard, each widget has a comment button (it shows over the widget, and stays while something's open on it), and on a canvas a comment is on the screen you're at. They're all in the side bar, under **Comments**, beside **Threads**, whose box says what the next one is on.

@ an agent in one and it's on the artifact from then on: it starts a thread about that widget or screen, answers under your comment, and changes it if that's what you asked. Replying keeps talking to that thread. The tick resolves one, and saying something in it opens it again.

The old list addresses still work. `#/notes` opens Docs. `#/pages`, `#/dashboards` and `#/artifacts?type=page` open Dashboards. Existing item links open the same record.
