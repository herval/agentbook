# A thread's details in its side column (mock)

`before.png` and `after.png` are the demo's avocet thread ("Embeds that look right on phones") at 1440 px, the first 1,400 px of the page; `before-full.png` and `after-full.png` are the whole page. The after is the real page with its sections moved by `move.js` in the browser, not a drawing: `node shoot.mjs "<demo>/#/threads/avocet-0000-4000-8000-demo-avocet" after.png 1440 @move.js 0 1400` against `DEMO_PORT=4431 node test/demo.ts`.

## What's wrong with it today

The conversation, the part you came for, starts 1,344 px down the page. Above it, after the plan and results, sit 12 rows of "Edit status.mjs plugin/ui/widgets +1 −1" (Steps), a full-width timeline (Where the time went), and three folded headings (Changes, Tasks, Files). On a laptop the first message is below the fold.

## What moves

| Section | Now | In the mock |
| --- | --- | --- |
| Where the time went | Main column, open, in a box inside the card | Side card under About this thread, no inner box, lane name narrowed to fit |
| Steps | Main column, open, latest 12 | Side card, latest 6 without their folders, "Show all 43" on top |
| Files | Main column, folded | Side card, open: the file rows |
| Tasks | Main column, folded heading even with no task linked | Side card, open: its tasks, or Link a task |

What stays in the main column: head, title and text, Plan, Results, Changes, the actions row, the conversation and the reply box. Changes stays because it's what you review.

With that, the conversation starts at 604 px (from 1,344), and the main column goes from 2,539 px to 1,799 px. The side column grows from 1,120 px to 1,906 px.

## Built

`web/views/thread/ThreadPage.tsx` hands the four sections to `ThreadSide` (`web/components/thread/Side.tsx`, its `details`), each in a `card rail-card side-sec` box; an empty one doesn't show (`.rail > div:empty`). As built:

- **The side column scrolls on its own** beside the page, as the feed's `.col-side` does (`max-height: calc(100vh - 96px); overflow-y: auto`), so Routines and the agent's other threads are reachable mid-conversation. On a phone it's still the drawer behind the panel button, which scrolls already.
- **Steps** shows its latest 6 there (`SIDE_STEPS`), without their folders. A step that changed files still opens its diff in the card; long lines scroll sideways, and Changes in the main column is the wide view.
- **Files and Tasks start open** (`SEC_OPEN` in `Sec.tsx`). Tasks shows whenever there's a task to link, as it did, so with none linked it's one line: Tasks, and Link a task.
- **Where the time went** has a 64 px lane name column (was 110 px); a lane name cut short says the whole name on hover.
- **Images** stays in the main column: they're pictures, and the mock left them there.
