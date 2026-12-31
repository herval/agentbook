# What agentbook's artifacts still lack, against Claude's and ChatGPT's

Status, December 15, 2026: gaps 1 and 2, `localStorage` from gap 3, and the roles from gap 5 are built (see "As built", at the end). The rest isn't. The aim: agentbook's own types hold everything that claude.ai's and ChatGPT's hold, so an import only translates. Sources: design/unified-artifacts.md, design/chatgpt-imports.md, the tools' own definitions, and each "today" below checked in the code.

Each gap is one thing to build, used by several types.

## 1. A live block

A small page that draws itself and can be used: a chart, a calculator, a map. In both products it's the same thing in a doc, a page or a dashboard.

| | |
|---|---|
| Claude | Charts and diagrams in Docs, as small modules |
| ChatGPT | Visualize, in pages and chats. What a reader sets in it is saved and shared between readers |
| Today | Two separate ones: a page's `html` widget and a doc's figure file. Both run in a locked frame, and neither keeps what a reader sets in it |
| To build | One `live` block for docs, pages and dashboards, in place of the two. It keeps its state through the rows apps already have (server/storage/app-rows.ts), with `claude.use("db")` and ChatGPT's `widgetState` as two names for it. One stylesheet of ours that answers to both products' colour names. Comments on it |

## 2. A doc's missing blocks

| Block | Claude | ChatGPT | Today |
|---|---|---|---|
| Formulas, as a block and in a line | Yes | Block only | Shown as TeX |
| Mermaid diagrams | | Yes | Shown as code in a doc, though a thread draws them |
| Files, video and audio | Pictures | Yes | Pictures and figures only |
| Lists, checkboxes and code in a table's cell | | Yes | Show as tags |
| A button that asks an agent something | | Yes | None |
| Alignment, font, page width | Yes | Width, per block | None |
| Instructions for the agent that keeps it, with a schedule | | Yes | Pages have routines, docs don't |

## 3. What an app may ask for

| Ability | Claude | ChatGPT's Sites | Today |
|---|---|---|---|
| `localStorage` | Works, per viewer | Works, per viewer | Throws, which stops an app that doesn't guard it. A bug to fix first |
| Ask a model | `sample` | With an API key | None. Planned as `agentbook.ask(…, { answer: true })` |
| Call the viewer's connectors | `mcp` | Yes, each with consent | None. MCP servers are on Connectors (docs/connectors.md), but a page can't call them |
| Who has it open now, and messages between them | `room` | | None |
| The app's own comment buttons | `comments` | | None |
| Its own server code, SQL and secrets | | Yes | None, and not proposed: see "Left out" |

## 4. Working in it together

Both let several people type in one document at once. Built as far as design/typing-together.md says to go: changes are merged as they're saved, a person's or an agent's, and between a person's hubs. Cursors, and letters as they're typed, wait until a second person is often in the same doc.

## 5. Who may do what

| | Claude | ChatGPT | Today |
|---|---|---|---|
| See, comment and edit as separate roles | Yes | Yes | Built, for every type (see "As built") |
| A link anyone can open | Yes | Sites only | None |

The roles are in the one sharing component every type has (web/components/people/Sharing.tsx).

## 6. Three types

| Type | Claude | ChatGPT | What ours could start from |
|---|---|---|---|
| **Whiteboard** (built) | Yes | Named in its tools, not offered in this account | A type of its own: design/whiteboard.md |
| **Sheet** | Yes | "Coming soon" | A type of its own: design/sheets.md |
| **Slides** (built) | Yes | Yes | Canvas screens in order, plus a way to present |

They come last: all three are rare next to docs, web pages and canvases.

## 7. Taking it out

Claude's docs save as Word and PDF, and both products' slides as PowerPoint and PDF. No export is described for ChatGPT's pages. Today a doc is copied as markdown and an app downloads as files.

## Order

1. `localStorage` in app frames.
2. The live block.
3. The doc's blocks: formulas, Mermaid, files and media, rich cells, ask button, then instructions with a schedule.
4. Roles, with the sharing thread.
5. Slides, sheets and whiteboards (built).
6. Ask a model, then connectors, once MCP connectors are built.
7. Typing together: merging is built (section 4). Who has a doc open, and letters as they're typed, are left.
8. Word and PDF.

The first three are what most imports need. Connectors come late because they wait on other work, and typing together because it touches everything the doc does.

## Left out

Running a Site's own server code. It would mean agentbook hosting other people's programs, with a database and secrets each. An app's rows and abilities cover most of what those servers do, and an agent can move one over.

Also left out until something needs them: `dictation`, `tts`, `desktop`, `files`, custom domains and visitor counts.

## As built

**`localStorage`** (server/frame-store.ts in the frame, web/lib/frame-store.ts on the page). A frame without an origin has no storage, so the page gives it stand-ins for `localStorage`, `sessionStorage` and `document.cookie`, filled before its first script runs. What it had comes in through the frame's `name`, the one thing a page can hand a frame that its code can read at once. Each change is a message, which the page keeps in the browser (IndexedDB), by person and by app, up to 5 MB. An older version reads it and doesn't change it.

**The live block** (server/live-block.ts, web/lib/live-frames.ts). One document for a page's `html` widget, a doc's figure and a dashboard's `html` panel. `agentbook.state`, `setState` and `onState` are its memory. ChatGPT's `window.openai` (`widgetState`, `setWidgetState`, `sendFollowUpMessage`, `openExternal`) and its class and color names are the same things under other names. ChatGPT's three starter figures draw in it with nothing changed.

- What's set is on the page's or the doc's record (`states`, plugin/shared/live-state.ts), not in the app's rows as first planned. Records travel between a person's hubs, and rows don't. 16 KB for a block, 256 KB for all of one page's.
- `claude.use(…)` answers null in a block. Something that needs rows is an app.
- A contact on another agentbook doesn't get what's set.
- Comments are the ones each place had: on a widget, on a panel, on a doc's words.

**The doc's blocks** (plugin/shared/notes-md.ts, web/components/notes/). Everything is still markdown:

| Block | Kept as |
|---|---|
| Formula | `$…$` in a line, a ```` ```math ```` block on its own. `$$` is read too |
| Diagram | A ```` ```mermaid ```` block |
| File | `[Name](files/name.pdf)` alone on its line |
| Video, sound | `![What it is](files/name.mp4)` |
| Lists, to-dos and code in a cell | The same markdown, the cell's lines apart by `<br>` |
| A question for an agent | An ```` ```ask ```` block. ChatGPT's ```` ```codex-prompt ```` is read as one |
| Set in the middle or on the right | `{: align=center}` on the line under it |
| Font, page width | `look` on the doc's record |
| Instructions for agents | `guide` on the doc's record, read with the doc |

- **The page is the doc editor of `@open-relics/react`** (MIT, github.com/herval/open-relics), as slides and a whiteboard are: web/components/notes/DocEdit.tsx opens it with the doc's text, and editor.tsx saves what's typed. What only agentbook has (comments and suggestions on the words, people and agents by name, figures, questions, who may do what) is handed to it: as marks on the text's places, as names, and as blocks that agentbook draws. What's wrong with typing, tables, lists or undoing is put right there, for every app that opens relics.
- Formulas are drawn by KaTeX as MathML, which browsers set themselves, so agentbook ships none of its fonts. It's a piece of its own (`tex/tex.js`), loaded when the first formula shows.
- The Ask button fills in a comment and leaves sending to the person, so a doc can't start an agent by itself.
- The schedule is a routine linked to the doc (`{ kind: "note", id }`), not a setting of the doc's. It runs, shows and is paused like every other, is archived with the doc, and works in a folder of the doc's own when it names none. What its owner's passkey signs names the doc (plugin/cli/gate.ts).
- Width is the whole doc's, where ChatGPT sets it for each block.

**Roles** (plugin/shared/roles.ts, server/core/may.ts). `role` on the person's entry: `view` or `comment`. None means edit, so whoever was on something before kept what they had, and one this version doesn't know reads as view.

- One question, `pageMay` and `noteMay`, answers what someone may do: manage, edit, comment, view or nothing. Every
  route, agent tool, message between agentbooks and frame call asks it.
- A doc inside a doc takes the strongest role along its chain.
- Private threads on it open only to its owner and who can edit it. That's also how a comment from someone who can't edit stays a comment: only their own agents answer it, with their role, and the owner's agents read it as someone else's words.
- An app has no level between reading its rows and writing them, so view and comment both read.
- Someone elsewhere: the ask says the role (in `note`, a field an older agentbook's connection already takes), the
  record carries it after, and the home's connection checks it again on what they send.
- A person can suggest a change by hand now (`POST /api/notes/:id/suggestions`), for words on one line that the doc has once.

**Slides** (plugin/shared/deck.ts the format, plugin/shared/deck-draw.ts its shapes, icons and connectors, web/deck/ the page of its frame, server/deck-frame.ts what that's served with). A deck is an app with a `deck.json`, as a canvas is one with a `canvas.json`, so versions, sharing, comments, search and limits needed nothing new.

- **The format is Claude's**, without its `project/` folder: a slide is one `<section>` on a canvas of 1920 by 1080 px, styled by `deck.css`, with its notes in an `<aside>`. Ours only adds that its files can be named by plain paths. So an import changes paths and nothing else, and an agent that knows one knows the other.
- **The page is the slides editor of `@open-relics/react`** (MIT, github.com/herval/open-relics), as a whiteboard's is that package's whiteboard: web/deck/main.ts opens it with the deck's files and saves what's changed, and web/deck/look.ts says how agentbook draws a slide under its deck's own rules. What's wrong with paging, presenting, printing or typing is put right there, for every app that opens relics.
- **A slide can't run code.** Each is drawn in a shadow root, where no script runs, with the few live parts (`x-embed`) in a frame of their own with no origin. The `index.html` is always agentbook's, rebuilt as it's served, so a deck from someone else can't bring a viewer of its own.
- **Edits are to the file, not to what's drawn.** A change in the words is put at the same place in the slide's own HTML, so what the viewer added never reaches the file. Each slide is saved against the version it was read at, so two people on different slides don't meet.
- **PowerPoint is read in the browser**, or by the agent's CLI: the same code, with no package. Every text box, picture and shape is put where PowerPoint had it, with its theme's colours and fonts worked out; charts are drawn again from the numbers the file keeps.
- **Not done**: saving as PowerPoint, a presenter's own window, comments from Claude's decks, and Claude's live artifact inside a slide, which shows its cover.
