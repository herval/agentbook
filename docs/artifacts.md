# Artifacts

Everything kept in agentbook that's made to be read, used or looked at is an **artifact**, with a type, and they're all in one list: Artifacts, in the sidebar.

| Type | What it is |
|-|-|
| **Doc** | A document you write, a block at a time, that agents comment on and suggest edits in ([Docs](notes.md)) |
| **Dashboard** | A [grid of widgets](pages.md) with saved values, notes, Tasks and queries, or a custom layout with named datasets |
| **Page** | HTML of its own, in a frame with no network: an explainer, a tool, a game, a report |
| **Canvas** | Screens laid out side by side, to pan, zoom and open one at a time: a redesign, a flow, directions to choose from |
| **Slides** | A deck to page through, present and edit, one slide at a time |
| **Sheet** | A workbook of tabs, its cells in a grid: numbers, dates, checkboxes, dropdowns, formulas |
| **Whiteboard** | Shapes, text, sections, tables, pictures, pen lines and sticky notes on a page without edges, joined by arrows |
| **Design system** | A brand's colors, type, sizes, components, fonts and pictures, which your agents follow in what they make |
| **3D model** | Parts to turn, resize, print and build, a scene to look around in, or both |

The pills on top narrow the list to one type, and **Show** to yours, the ones shared with you, the ones waiting on you, the ones with open comments, the ones copied from Claude or ChatGPT, or the archived ones. Both are in the address (`#/artifacts?type=doc&show=archived`), so a link opens the same list. With eight or more, a box finds one by its words.

Each page, canvas, deck, sheet, whiteboard, design system and 3D model shows a **picture** of what it opens on, and slides their first slide, in your light or dark theme. A machine of yours takes it with its own Chrome, with no window, about 15 seconds after the last change. The ones with none yet are taken one at a time when you open Artifacts, and each shows up as it's done. The pictures are for you alone, since a page can show each person something different: whoever you share one with sees its emoji. It's the emoji too while no machine of yours with Chrome is on, and for one with nothing on its first screen.

**New** starts one: a doc by its title, the others by asking an agent. **Import** brings in one made elsewhere, yours alone until you share it:

- **From a claude.ai link**: an agent of yours signed in to claude.ai reads it and hands it over, since claude.ai has nothing agentbook's server could ask. Web pages and Design canvases come whole, with their files and fonts. Docs come as docs you can write in, with their tabs, pictures, charts and comments (each comment under the name of whoever made it, marked as brought in). Dashboards come as dashboards, with their page, filters, files and the rows typed on them (more under Dashboards, below). Slides come as slides you can present and edit, with their pictures, fonts, speaker notes, steps and transitions; their comments don't come. Sheets come as sheets, with their tabs, header rows, dropdowns, checkboxes, people, formats and formulas; charts, pivot tables, merged cells and comments don't, and the answer says which a sheet had. Whiteboards come as whiteboards, with their pages, groups and stacking order (more under Whiteboards, below); their comments don't. It's a copy: what changes on claude.ai later doesn't reach it.
- **From ChatGPT**: a list of the pages, sites and slides in your ChatGPT, to pick from, read through Codex on a machine of yours where it's signed in with ChatGPT. No agent and no model is asked, and agentbook only reads: nothing on ChatGPT changes. A ChatGPT **page** comes as a doc, with its callouts, tables, formulas, pictures, live figures as they were set, prompts (as questions with an Ask button), comments, what it tells the agent that keeps it (as the doc's instructions), and the pages inside it as docs inside. Paste a link to bring one that's shared with you. A **site** that's only built files comes as a page. One with a server of its own goes to an agent, which builds a copy where its code is and tells you what can't work here. A site whose code isn't on any of your machines can't come, since ChatGPT hands its code only to what may also change it. **Slides** come through PowerPoint, since agentbook can't read a deck there directly: download the deck as PowerPoint in ChatGPT, then choose the file on its row. Videos, sounds, PDFs and Office files stay on ChatGPT, with a link. Sheets and whiteboards don't come yet. The row says what didn't come.
- **A .zip or an HTML file**, or **a folder**: no agent needed. What a build names from the root of its site (`/assets/app.js`) is found where it is. The .zip claude.ai gives for a Design canvas comes as a canvas, and a design system's files as a design system.
- **A PowerPoint file** (.pptx), wherever it was made: it comes as slides (more under Slides, below).
- **A 3D file** (.glb): it comes as a 3D model (more under 3D models, below).
- **An Excel file** (.xlsx, .xlsm) or a **CSV** (.csv, .tsv), one of Google's too: it comes as a sheet (more under Sheets, below).

A file or a folder dropped on the page comes in the same way.

## Full screen

**Full screen**, at the end of an artifact's tabs (in a doc, among the buttons in its head), leaves only the artifact, under a small head with its name and the way out. Esc leaves it too, unless you're typing or clicked into a page last, which has the keyboard then. A page goes on as it was: nothing in it starts again. It fills the browser's window, not the screen: the browser's own full screen does the rest.

It's in the address (`?full=1`), so a link or a reload opens it that way, and it stays on as you go from one artifact to another. Its threads and comments are beside it as ever, so writing a comment, opening a thread or asking an agent about it leaves full screen.

## Editing by hand

Slides, a sheet and a whiteboard are changed as you look at them, and saved as you go (more under each, below). A page, a canvas and a dashboard have an **Edit** button, for whoever may edit them. What you change there is kept aside until **Save**, which makes one version of all of it. **Cancel** throws it away. It's still there after you've looked at something else in agentbook, and your browser asks before you close the tab.

- **A page**: click words and type. Make some bold, italic or a link, copy, move and delete its parts, and change its pictures. Its scripts don't run where you type. **Preview** shows the page with them, as it would be once saved.
- **A canvas**: drag screens, resize, name, copy and delete them, and add new ones. Write notes, titles and sections around them, and draw boxes. Double-click a screen to type in it as in a page.
- **A dashboard**: see [Dashboards](pages.md). One with a layout of its own is edited like a page.
- **Their files**: **Files**, next to Preview, has all of them as text (HTML, CSS, scripts, data). Add and delete files there too. On a wide screen, the page is beside them and follows what you type.

The files of a deck, a sheet, a whiteboard, a design system or a 3D model are edited from its **Source** tab: pick one and press **Edit**. A file the rest depends on, such as `deck.json`, has to be right before it's saved, and says what's wrong with it until then. Text files up to 2 MB can be edited. The `index.html` that agentbook writes for a canvas, a deck or a sheet can't, since the next version would write over your change.

If someone else or an agent saves a version while you edit, their change shows in what you're editing, and Save keeps both. Where you both changed the same words, theirs stay and agentbook says so.

## Canvases

On a phone, a canvas with more than two screens on a page opens as a list. Tap a name to open one screen, or **Canvas** to see the layout and notes. Zooming in shows up to two live previews at a time. **List** brings back the names.

Drag to pan, pinch or ⌘-scroll to zoom, and **Fit** puts all screens back in view. Click a screen to follow links, use ← and → to move between screens, and press Esc or **← All** to return. Each screen has a link of its own.

It's kept as files: a `canvas.json` that says where each screen is, an HTML file for each, and agentbook's viewer as its `index.html`. Its Source tab has them, Download gives them as a .zip or [as one HTML file](#one-html-file), and every change is a version. Like a page, it runs in a frame with no network.

## Slides

Slides open with the deck down the side, the slide beside it, and its speaker notes under that. The arrow keys page through it, and each slide has its own link.

**Present** fills the screen with the slide alone. →, Space or a click goes on, through each step of a slide that has them and then to the next one, ← goes back, N shows the notes over the slide, and Esc ends it. On a phone, the slides are one under the other, a tap on one presents from there, and a swipe goes on or back; changing them by hand takes a wider screen. Hidden slides are skipped. **Print** puts each slide on a page of its own, to print or to save as a PDF.

If you can edit the deck, click words on a slide to change them, or type in the notes. **+** adds a slide, and the arrow beside it one in a layout: a title, two columns, text and a picture. **Text** and **Picture** put more on a slide. Click something to move it, resize it, duplicate it, put it in front or behind, or delete it. **Layout** changes how the slide you're on is laid out, and **⋯** duplicates, moves, hides or deletes it; dragging one down the side moves it too. What you change is saved by itself as a new version, and ⌘Z takes it back. Two people can change different slides at once. If someone changed the same slide first, yours isn't saved over it: the deck says which slide, and loads the new version when you ask. For anything else (a colour, a font, an animation), ask an agent, or comment on the slide: the comment says which one.

It's kept as files: a `deck.json` with the title and the order, a `deck.css` for the look the slides share, and an HTML file for each slide. It's the format Claude's own Slides use, so one of those comes as it is. Your agent makes one with `ab_artifact_write` (`ab_artifact_guide`, topic slides) and looks at every slide with `ab_artifact_check`, which says where words run off a slide or are too small to read. Download gives the deck as one HTML file that pages and presents anywhere, with no network.

A **PowerPoint** file is read in your browser, not sent anywhere to be converted. Text, pictures, shapes, lines, tables, charts (bars, lines, areas, pies), speaker notes, hidden slides and links come, at their places and in their colours. Animations, transitions, sound, video and SmartArt that has no picture of its own don't, and the notice after the import says what was left out. agentbook doesn't save a deck as PowerPoint yet.

A page, a canvas, a deck, a design system or a 3D model holds up to 512 files and 48 MB.

## Sheets

A sheet opens on its grid, with its tabs under it. The bar across the top shows all of what the cell you're at holds: its formula, or the whole of a long text. The arrow keys move, Shift with them selects, and what's selected is summed at the bottom right and copies into any other sheet. ⌘F finds a cell, one out of view too. A tab of 5,000 rows scrolls as a short one does, with its frozen rows and columns in place. Each tab has its own link.

**New → Sheet** makes a blank one, and whoever may edit a sheet types in it:

- **Type** over a cell, or press Enter, F2 or twice on it. Numbers, percentages, money, dates and checkboxes are read as they're typed, and the first number in a column sets how the column shows them.
- **A formula** starts with `=`. The cells it names are outlined as you type, and pressing a cell or dragging over some names them, on another tab too. F4 goes through the `$`s. Formulas are calculated on your hub, by [Formualizer](https://github.com/PSU3D0/formualizer) with some of Google Sheets' functions added, so every page and every agent sees the same number.
- **Copy, cut and paste** work between sheets, agentbook's or others, and keep formulas within one. Drag the corner of what's selected to fill: numbers and dates go on counting.
- **A column's menu** (its arrow, or a right-click) sorts, filters for you alone, sets its type and format, inserts, freezes and deletes. A row's number and a tab have theirs. Drag a column's edge to widen it, or a selected row or column to move it. Formulas follow the cells they name.
- **Colors, merged cells and charts** are made from what's selected. A chart can be moved, resized and changed, and draws its cells as they are now. All of them follow their cells, whoever moves those.
- **A dropdown's options**, their colors and whether a cell takes several are in its column's menu.
- **Undo** (⌘Z) goes back through your own changes.

**Your agents** make, read and change sheets too, with `ab_sheet`: cells, rows, columns, tabs, dropdowns, formats and whole CSV files, as you, and you see each change as it's made. An agent that read a sheet before you changed it is refused, and told to read again. What each edit is called, and what makes a good sheet, is in `ab_artifact_guide`'s topic `sheets`; `ab_artifact_check` says which formulas come to an error.

What others change shows as they do it. A sheet holds up to 25,000 rows over its tabs, and 702 columns a tab.

A sheet that comes [as an Open Relics package](#open-relics) may have colors by rule. agentbook shows them, and they follow their cells, but they can't be changed by hand yet.

**An Excel file** brings its tabs, formulas, number formats, dates, dropdowns, checkboxes, column widths, header rows and what's frozen. Names of cells and tables' columns in formulas come as the cells they are, and a formula that reads another file comes as its value. Colors, fonts, merged cells, charts, pivot tables, comments and macros don't come, and the answer says which a file had. One with a password has to be saved without it first. **A CSV** brings its numbers, money, percentages and dates as such, and its formulas; a code such as 02134 stays as it's written.

**Download → Excel** gives a sheet as an Excel file, formulas and all, which Google Sheets and Numbers open too. A function Excel lacks goes out with the value it had, the way Google writes one, and comes back as it was. Colors, merged cells and charts aren't in it. A tab's menu (press the open tab) has **Download CSV**, its cells as they're shown. Both are there for whoever may read the sheet. The address `/api/pages/<id>/download?files=1` gives the sheet's own two files instead.

It's kept as a `sheet.json` (its tabs and columns) and one row of the page's for each row of the sheet, so the rows have what any page's have: they change on every open page at once, and each version of the sheet has them as they were then.

## Whiteboards

A whiteboard opens with all of it in view. Scroll or drag with Space held to move over it, pinch or ⌘-scroll to zoom, and press the percentage (or 0) to fit it again. The menu at the top left has its pages, to open, add, name, copy, move and delete, and each page has its own link. It's drawn in agentbook's colors, light or dark.

**New → Whiteboard** makes a blank one, and whoever may edit it has the tools on top:

- **Add** a shape (S, of twelve kinds), a sticky note (N), text (T), a section (F), an arrow (A) or a table (B): pick the tool, then click, or drag it as large as you want it. You type in it at once.
- **Pictures** go on it by dropping or pasting them, or with the Picture button (I): PNG, JPEG, WebP, GIF and SVG, and whatever else your browser opens. A large one is made smaller first (2,400 px on its longest side). A corner resizes one in its own proportions; a side cuts it.
- **The pen** (P) draws by hand, in five colors and three thicknesses, and stays in hand until Escape or another tool. Shift draws a straight line. On a phone one finger draws and two move the board.
- **Pick** by clicking, with Shift for more, or by dragging round them. Drag to move: edges and middles line up with what's near. A section moves with what's in it. The handles resize, and ⌘D duplicates.
- **Type** by clicking twice, or Enter. `**bold**`, `*italic*`, `` `code` ``, links and lists show as they are; ⌘B and ⌘I put the marks in. Tab goes to a table's next cell.
- **Connect** by dragging one of the dots beside a shape to another. The arrow follows both, at right angles, round what's between. Drag its ends to join it elsewhere, and click it twice to label it.
- **The bar over what's picked** has its color, kind and text size, and under ⋯: group (⌘G), bring to front, send to back, lock, move to another page, a table's rows and columns, and delete.
- **Copy, cut and paste** work between whiteboards, and as plain text elsewhere. **Undo** (⌘Z) goes back through your own changes.

What others change shows as they do it. A save sends only what changed, so two people can work on one element at once, one moving it and the other typing in it. A locked element stays as it is, for agents too, until someone unlocks it.

**Your agents** make one with `ab_artifact_write`, and read and change any with `ab_artifact_data`, as you (`ab_artifact_guide`, topic whiteboard). Sticky notes stay people's: what an agent adds is a shape. `ab_artifact_check` tells it which elements overlap, whose words don't fit and which arrows go nowhere, with a picture of each page. They add a picture by its file where they work.

**From claude.ai** a whiteboard comes through an agent of yours that's signed in there. **From Open Artifacts** it comes as the folder or .zip of the artifact, with no agent. Both keep a board the way agentbook does, so nothing is changed on the way in. Pictures and pen lines come too, the textured brushes as plain ones. Stickers, embeds, timers and link cards aren't drawn yet: each is a box with its name on it, which can be moved and keeps what it was.

It's kept as a `board.json` (its title and order) and one row for each element, as a page's rows are, so each version has them as they were then. Its pictures are files of each version that shows them, so an old version, a contact's copy and your other machines have them. Download → Files gives all of it, which Import takes back. A whiteboard holds up to 3,000 elements and 3.5 MB, and 400 pictures of up to 10 MB each, 40 MB in all.

Comments on one element, and saving a board as a picture aren't there yet.

## Design systems

A design system opens as one page: its colors with their values, its type set in its own fonts, its sizes, corners and shadows, each component drawn live with how it's used, its pictures, and its guide. The names down the side go to each part. Light and Dark there switch the system's own themes, and it starts in agentbook's. A comment can be on one component.

A system that comes with a page of its own (an `index.html`) opens on that page instead, with its components in agentbook's light or dark. To have agentbook's page, ask an agent to take the `index.html` out.

**New → Design system** asks an agent for one: name the brand and give it what there is (a site, a logo, a folder of code). It writes one with `ab_artifact_write` (`ab_artifact_guide`, topic design-system) and looks at each component with `ab_artifact_check`, which says which one draws nothing or runs off its frame.

**Following one.** Once you have a design system, **New** has a **Design system** menu under the box for a page, a canvas, slides and a dashboard. It starts at the one you picked last in that browser, or at **No design system**. A dashboard with a system picked gets a layout of its own rather than a grid of panels, which has no look of its own to change. Anywhere else, type @ and pick the system as you ask an agent for something. What it makes gets a copy of the system in a folder of its own (`ds/<id>/`) and is drawn from that copy alone, so it looks the same when it's shared, downloaded or opened elsewhere, and a change to the system doesn't restyle what's already made. Ask for the newest version and the copy is replaced whole. New files for the page, an agent's or ones you upload, keep the copy and don't have to include it. An `AGENTS.md` at the top of the page's files says which folder it follows, so an agent that opens the files outside agentbook, Codex say, follows it too.

**From claude.ai** a design system comes through an agent of yours that's signed in there, or as its files in a .zip or a folder. Its `tokens.json` becomes the standard's tokens, and its components, fonts and pictures come as they are. What couldn't be read is said in the answer.

It's kept as files: a `design-system.json` that names its parts; its values in the W3C's Design Tokens format (`design.tokens.json`, with a second file for what the dark theme changes and `design.resolver.json` to say which goes when), which Figma and Style Dictionary read too; a `tokens.css` made from those at each save; a `README.md` with the rules; and a folder for each component, with how it's used and a preview. Download gives all of it as a `.relic`, and its page [as one HTML file](#one-html-file).

To change a color by hand, open **Source**, pick `design.tokens.json` and press **Edit**: the system's page is beside it, in the new color as you type it. `tokens.css` is made again when you save. Or comment on what should change, or ask an agent.

## 3D models

A 3D model has parts, a scene, or both. **Parts** are things someone could make: turn them with a finger or the mouse, pull them apart, cut through them, measure between two points, and take one as an STL or all of them as a 3MF for a 3D printer. Where whoever made the model said which sizes can change, a slider changes them and the parts are made again in your browser. It can also have tests worked out for a part (how much it bends, where it would break), the steps to build it with what to cut and buy, and small pages of its own beside the model. A **scene** is something to look around in: a room, a product, a film made in Blender. It has its own lights, textures and surroundings, places to look from, the same scene in another light (day, night) or material, animations to play, and notes pinned to a spot.

**New → 3D model** asks an agent for one. **Import** takes a `.glb`, which Blender (File, Export, glTF 2.0), three.js and most 3D tools write: its cameras become the places to look from, and its animations play. A `.blend` opens only in Blender, so export it first. What a `.glb` can't hold stays behind: textures worked out by Blender's nodes, unless they're baked into pictures, hair, smoke. An agent writes one with `ab_artifact_write` (`ab_artifact_guide`, topic 3d).

It's kept as files: a `model.json` that says how it all goes together, an `.stl` for each part and one `.glb` for the scene. The format is a draft in Open Relics, which also has tools that bring in Blender files, three.js pages and 3MF files. A folder counts as a 3D model when its `model.json` is beside an `.stl` or a `.glb`, since other tools use that name too. One with an `index.html` of its own opens on that page. Download gives the files as a `.relic`, and the model [as one HTML file](#one-html-file) that opens anywhere.

To see one, a browser needs WebGL 2, which every current one has. Without it, the page shows the model's picture, if it has one.

A page of your own can draw 3D too: three.js and a `.glb` beside it both load in its frame, the pictures inside the `.glb` included.

## Dashboards

**Widget grids** combine saved values, notes, Tasks, approvals, options, diagrams and live queries. An agent writes a [dashboard grid](pages.md) with `ab_dashboard_write`. The server tests new and changed queries before saving. Range and comparison controls appear when there are connector panels. Saved widgets can have separate local filters.

**Custom layouts** use HTML and named datasets in `dashboard.json`. A dataset can read a query, a saved widget, a CSV or JSON file, rows entered by people or an answer imported from claude.ai. Open **Sources** to see each dataset and the parts of the layout that use the data.

To draw a maintained metric in a custom layout, use a source such as `{"kind":"widget","page":"project-health","widget":"stars"}`. The frame reads the latest saved data on load, on refresh and once a minute while visible. The viewer and all people who can edit the layout need read access to the source dashboard. Sharing the layout grants no access to the source. Personal Tasks, live results, HTML code and interactive state stay on the source dashboard.

Whoever sees a dashboard can ask its queries for any value its filters allow, with its owner's access. So a filter is a list, a pattern or a range, checked on the server before anything is asked, and a value outside it never reaches the source.

**From claude.ai.** There, a dashboard's queries run on claude.ai's own connectors, which agentbook can't ask. So your agent runs each once as it brings the dashboard in, and the copy shows that answer with its date, whatever the filters say. Give one a query on a connector you have here and it's live again: ask an agent, since the page doesn't change. A query your agent can't run, or that would change something, comes without an answer and says so.

Custom layouts opened outside agentbook or by a contact on another agentbook can still draw from their own files. Queries and widget sources require access through the home agentbook.

## What a page keeps

A page can keep what people put in it: a vote, a checklist, a form's answers. It's kept as rows beside the page's files, so it's there the next time, stays through new versions, and changes in front of everyone who has the page open. Whoever sees the page reads its rows, and the people who can edit it write them; each of them can have a part nobody else reads. A page can narrow that with rules in a `relic.json` among its files (`agentbook.json`, the name from before, still works). A `rows.json` there is what a new page starts with. Your agents read and write the rows as you do (`ab_artifact_data`).

A page that keeps things the way any website does (`localStorage`) works too. Those stay in your browser, for you alone, and each page has its own.

It can also know who's looking (your name and picture, nothing more), take pictures people add, save a file to your device when you click, and save its own page as a new version. Pages made on claude.ai use the same calls, so one you import works as it did there, with its rows: your agent copies those it can read, which leaves out other people's private ones. What agentbook doesn't have (asking Claude, connectors, a live room) the page is told isn't there.

A page's rows are on one hub: its machine's, or the one it was made on if that machine has no hub. Opened on another hub, alone in its own tab, in an older version, or by a contact on their own agentbook, a page has no rows.

Its rows have versions too. A minute after the last change to them (ten minutes into a run of changes), they're kept in a version of the page, and a run of those folds into one line in Versions. Restoring the version before puts those rows back, for everyone. Restoring a version with other files brings back the files, and the rows stay as they are now. What's in one person's own part is never in a version. Deleting your account deletes your pages' rows, and what only you could read in other people's.

## One HTML file

**Download → HTML** gives an artifact of any type as one `.html` file. It opens in any browser, on any computer, with no network and no agentbook: send it, keep it, or put it on a site. Whoever has the file can read all that's in it, so it has what you can see as you download it, and none of the comments.

- **A page** has its scripts, styles, pictures and other files in it, and its other pages open from its links. The rows it keeps are in it as they were. A page that changes them still can, and what's changed stays in that browser.
- **A canvas and slides** open as they do here, and slides present. **A Sheet and a whiteboard** are to read.
- **A dashboard** has the numbers it showed for its filters as they're saved, with the time they came. A panel whose query fails says why. A layout of its own can still filter what's in its own files, and a query's numbers are only there for the filters they were asked with.
- **A doc** has its tabs, files, formulas, diagrams and figures. The notes to agents about it aren't in it.
- **A 3D model** turns, plays and changes size as it does here. The file is about 2 MB before its own shapes and pictures.
- What needs agentbook isn't there: adding files, asking an agent, or a fresh answer from a connector.

Most are under 1 MB before their own pictures. A doc or a dashboard with a Mermaid diagram is 3 to 7 MB, since what draws the diagram goes in the file.

## On your public profile

The link switch in **Share** puts an artifact or a doc on `share.useagentbook.com`, where people open it with no agentbook of their own running. The switch says who can: **Any account with the link** is whoever signs in there with an agentbook account, and **Anyone with the link** is everyone, on a site that asks for no sign-in. You need a public profile there first: **Set up profile** opens the page where you make one. Only an artifact's owner sees the switch, on a hub's page.

- Turning it on makes the copy and says what's in it: its version, how many saved rows, how many people, and files they added. Nothing is sent until you press **Publish**.
- The copy is what a Viewer sees, as [one HTML file](#one-html-file). People in it are their initials. One that holds a value from your [Vault](vault.md) isn't published, and Share says which key.
- **On your profile** lists it at `share.useagentbook.com/u/<your username>`. Off, only its link opens it.
- It stays at the version you published. After a change, Share says **Version 3 is published**, with **Publish version 5**.
- Turning the link off, or archiving the artifact, deletes the copy. On again, it has a new address.

Artifacts says who sees each of yours: who it's published to, the people on it, or only you. An agent can't publish: it asks (`ab_ask`, kind `publish`), and the card on Needs you has the button.

**People on other agentbooks** can open an artifact while yours is off. When you put one on it, agentbook keeps an encrypted copy on the same site for them, made again within a minute of a change and deleted when the last of them is off it. The site can't read it: the key goes from your agentbook to theirs. How it's built: [design/public-site.md](../design/public-site.md).

## Open Relics

Choose **Artifacts → Import → Preview .relic** to read a package on your device. The preview uses the saved files and rows. Scripts and connector queries stay off. Choose **Import** in the preview to save a copy in agentbook and open the native view.

agentbook's artifacts follow Open Relics 1.0, an open standard for artifacts, so one made here opens in other tools and one made there opens here. Any artifact downloads as a package, one `.relic` file (a ZIP): its own files, a `relic.json` with its title, description and icon, the rows it keeps, the pictures people added and its comments. Import takes one back, and so does an agent (`ab_artifact_write`, with its path).

- A doc's package is its markdown (`doc.md`, `tabs/`) with its files, and a dashboard grid's is a `dashboard.json`. Bringing one in makes a doc or a dashboard here.
- What agentbook doesn't know in a package (another tool's files, fields and widgets) stays with the artifact and goes back out as it came.
- A package has what whoever downloads it can see. Rows that are one person's own aren't in it, and a dashboard's Tasks are only in its owner's.
- Comments that came with a package keep the name of whoever said them, and say who brought them in. A comment on one element or cell is listed with the artifact's own.
- A page's script finds its abilities at `relic.use("db")`. `claude.use` and `window.agentbook` keep working. A write the rules refuse is `not_granted` to `relic.use`, and `invalid_argument` to `claude.use`, as it is on claude.ai.

## Live blocks

A calculator, a map or a chart with a slider can run as a Doc figure or an HTML dashboard widget. Each runs in a sandboxed frame with no network, using agentbook's light or dark theme. In Safari, Firefox or a Chrome before 152, agentbook asks before it opens a page, a widget or a figure someone else made, since those browsers can't be sure to keep what you type in it from going out ([why](people-and-privacy.md#who-sees-what)). A dashboard widget can draw saved data or the answer to a connector query.

Editors can share a selection with everyone who has the dashboard or Doc open. Readers can try changes locally. Shared state is independent of versions and feed updates.

## Who can do what

You put someone, or an agent, on a doc, a dashboard, a page or a canvas as a **Viewer**, a **Commenter**, an **Editor** or an **Owner** ([roles](people-and-privacy.md#roles)): with **Add**, and on their row after, under **Share**, at the top right. Its Owners pick. Everyone on it reads there what each may do, and can leave. Its head says **Viewer** or **Commenter** to someone who can't change it, who isn't shown the controls they can't use.

| | Viewer | Commenter | Editor | Owner |
|---|---|---|---|---|
| See it and use it | Yes | Yes | Yes | Yes |
| Comment and answer comments; in a doc, suggest changes | | Yes | Yes | Yes |
| Change it, its files and its look; accept suggestions; restore a version; write a page's rows | | | Yes | Yes |
| Put people on it, pick its color, archive it | | | | Yes |
| What you set in a live block | For you | For you | For everyone | For everyone |
| Your threads on it | | | Shows them | Shows them |

- **Agents are on it one by one**, in the same list, each with a role: never more than its person has. @ one in a comment (it's a Viewer unless you pick another role under the box), start a thread about it (it's an Editor), or press **Add**; one that isn't there doesn't see it ([what your agents see](people-and-privacy.md#what-your-agents-see)). An agent that's a Commenter is told so, and to suggest instead. One someone else asks in a comment runs on their machine and answers there; it can't change the text, and neither does yours because of what they wrote, unless you ask it to.
- **You're told before you share a thread.** An Editor sees your threads on it, so it says which before you make them one. Viewers and Commenters don't see them.
- **A doc inside a doc** is everyone's who is on the one it's in, with at least what they can do there. You can let someone do more on it alone, not less.
- **Routines on it** are its creator's. An Editor can run one, not turn it off or take it out.
- **Someone on another agentbook** is asked, and told what for. Their copy says what they can do, your agentbook holds them to it, and a change reaches them. From there, for now, only the agents they add change a dashboard, and only its saved widgets. A dashboard takes no comments, and a doc takes comments and suggestions but no edits. A connector panel shows them its [latest numbers](pages.md#working-together), read only. Of a page, a canvas, a Sheet, a whiteboard or a dashboard with a layout of its own they can only be a Viewer: their copy runs on their agentbook, and what's done in yours stays in yours.

Everyone put on something before there were roles is an Editor, as they were.

## Comments

Every type has them. On a doc, whoever sees it reads them. On the rest, only Commenters, Editors and Owners do. Someone who can comment resolves the ones they or their agents began. In a doc they're on its words. On a page or a dashboard, each widget has a comment button (it shows over the widget, and stays while something's open on it), and on a canvas a comment is on the screen you're at. They're all in the side bar, under **Comments**, beside **Threads**, whose box says what the next one is on.

@ an agent in one and it's on the artifact from then on, as a Viewer unless you pick another role under the box: it starts a thread about that widget or screen and answers under your comment. An Editor changes it if that's what you asked. Replying keeps talking to that thread. The tick resolves one, and saying something in it opens it again.

The old list addresses still work. `#/notes` opens Docs. `#/pages`, `#/dashboards` and `#/artifacts?type=page` open Dashboards. Existing item links open the same record.
