# A thread in the Workbench, as an IDE (mock)

The open thread in Workbench mode (`web/views/feed/Workbench.tsx`), laid out the way VS Code, Zed and Cursor lay out a project, to fit what the mode is called. `index.html` is a page of its own (`ide.css`, `ide.js`, `data.js`): open it in a browser, nothing is sent anywhere. Its threads are the demo's (`test/demo.ts`), shortened; three have a whole conversation: avocet (*Embeds that look right on phones*, done, 22 files changed), finch (*Cut dead tests from core-api*, working, with a pull request and its checks) and osprey (*Move the SIEM log sinks to Datadog*, asking to run a command).

`assets.js` holds the app's own icons, birds and the five themes' tokens, made by `node mockups/workbench-ide/assets.ts`, so the mock wears each theme as the app does. The dark strip on top is the mock's own: it flips the theme (Cutout, Getaway, Slip, Courier, Longhand), light or dark, and where the chat goes.

Screenshots, at 1440 × 900: `before.png` (the Workbench today), `editor.png`, `working.png`, `needs-you.png`, `changes.png`, `chat-right.png`, `palette.png`, `dark.png`, `getaway.png`, `longhand.png`. At 390 × 844, a phone: `phone.png`, `phone-threads.png`, `phone-details.png`, `phone-panel.png`, `phone-needs-you.png`, `phone-longhand.png`. The address picks what shows: `index.html#open=avocet,finch&on=1&view=changes&theme=getaway&dark=1&chat=side&ptab=checks` (on a phone also `drawer=side` or `drawer=aux`, and `sheet=1`) (a file is `thread:path`, as in `open=avocet,avocet:plugin/ui/embed.css`).

## What's wrong with it today

The Workbench already has an IDE's three columns (threads, the conversation, a right pane with About, Changes, Terminal and Preview), but each column is still a page of the app: the top bar, the install banner and the feed's filters over everything, one thread open at a time, the terminal and the changes in tabs of one pane so only one shows, and the branch and machine only in About.

## What is what

| In an IDE | Here |
| --- | --- |
| Title bar, with the command center | The logo, the Mode menu, Search (⌘K), and three toggles: side bar ⌘B, panel ⌘J, details ⌥⌘B. Replaces the app's top bar in this mode; the feed's filters move to the side bar's Group menu |
| Activity bar | Threads, Changes (the open thread's count), Search, Needs you (the count, in yellow). Clicking the one that's on hides the side bar, as in VS Code |
| Explorer | Threads by workspace, as the rail groups them now, at 24 px a row; a thread that needs you keeps a second line with the question. Under them, Outline: your messages and the agent's answers in the open thread, each jumping to its place |
| Source control | Changes: the open thread's files as a tree, folders compacted (`plugin/ui/widgets`), A, M or D and +/− on each, Last turn or Whole thread. A file opens in a tab |
| Editor tabs | Open threads and files. A click opens one in the peek tab (in italics), which the next click replaces; a double click, or writing a reply, keeps it. A working thread's tab has a green dot, one that needs you a yellow one |
| Breadcrumbs | Workspace › branch (› the file's folders). On the right: Preview, Archive, Open page, Details |
| The editor | The conversation as a document: a gutter of times where line numbers go, your messages with a rule on the left, the agent's as plain text, steps folded to one line ("9 steps Edit 3 · Write 1 · Test 3 · Ran 1") that opens to a row each, an edit as a diff with line numbers, a running step with Stop, a permission with Allow and Deny. The reply box sits under it |
| A file tab | The file with what changed marked, line numbers on the new side |
| Panel | Terminal (a shell in the thread's folder), Steps (every step, timed), Checks (the pull request's, a count of the ones not passed) |
| Secondary side bar | Details: the thread (agent, folder, started, turns, time worked), its pull request, its loops, its assets |
| Status bar | Branch, machine, checks on the left; files and +/−, context, model and how the thread stands on the right. Yellow while the open thread needs you |
| Command palette | ⌘K or ⌘P: threads by name; `>` for commands (⌘⇧P) |
| Simple Browser | Preview: the thread's server in a tab |

↑ ↓ move through the threads when you aren't typing, as the rail does now. The side bar, details and panel are dragged wider by their edges.

## A phone

At 640 px and under, the editor fills the screen between the title bar and the status bar, and the rest slides over it:

| Part | On a phone |
| --- | --- |
| Title bar | A menu button, the logo, Search, and two toggles: panel and details. The side bar's toggle is the menu; the Mode menu moves to the foot of the threads drawer, as the app's phone menu has it |
| Activity bar and side bar | One drawer from the left: the four views as a row across its top, the view under them, Workbench at the foot. Outline starts folded so the threads get the room. Opening a thread or a file closes the drawer |
| Tabs | Kept, 40 px high, scrolling sideways. Breadcrumbs only for a file; their buttons move to Details |
| The conversation | The gutter of times narrows to 46 px; steps fold from their line, not a caret. The reply box runs the full width, 16 px type so iOS doesn't zoom |
| Details | A drawer from the right, with Preview, Archive and Open page at its head, and the machine, model and context the status bar drops |
| Panel | A sheet from the bottom, 56% of the screen, full height with Maximize. The status bar's checks open the sheet on Checks |
| Status bar | Branch, checks, files and +/−, how the thread stands. Still yellow while the thread needs you |

A tap on the shade, the X or Escape closes a drawer or the sheet. Rows are 36 px for a finger. Chat on the right isn't offered on a phone: the right of a phone is the Details drawer.

## What it asks herval

Decided (2026-12-21): **the chat goes in the editor**, as a document with files in tabs beside it. The strip still flips to the chat on the right, as Cursor puts it, for comparison.

Built (2026-12-21) into the Workbench itself (`web/views/feed/Workbench.tsx`, `WbIde.tsx`), with the top bar kept, the status bar in the theme's button colour, peek tabs, and the panel shut until you open it. A file, a commit or the preview opens beside its thread's conversation, never in place of it.

Since then (2026-12-23), herval found the activity bar useless: its Changes and Needs you are tabs of the sidebar on the right, beside Details, and a button at the start of the open thread's head hides the list.

1. **The status bar's colour.** The theme's button colour (the mock: black in Cutout, olive in Getaway), turning yellow while the open thread needs you; or the side bar's colour, quieter.
2. **The title bar.** The mock drops the app's top bar in the Workbench for a 38 px bar of its own. Keeping the top bar keeps the bell and the filters where they are everywhere else.
3. **Peek tabs.** A single click replacing the italic tab keeps the tabs few, as VS Code does; some find it surprising. The other way: every click opens a tab.

## Not in the mock

- Two threads side by side (VS Code's split editor). The tabs make room for it.
- Subthreads. Today they're tabs over the conversation (`SubTabs.tsx`); here they'd be editor tabs of their own, under their thread's.
- New thread. The box in the middle, as now.
