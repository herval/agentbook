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
| Tasks | Main column, folded heading even when empty | Side card, only when the thread has tasks |

What stays in the main column: head, title and text, Plan, Results, Changes, the actions row, the conversation and the reply box. Changes stays because it's what you review.

With that, the conversation starts at 604 px (from 1,344), and the main column goes from 2,539 px to 1,799 px. The side column grows from 1,120 px to 1,906 px.

## Risks if it's built

- **The side column is sticky** (`.sess-side { position: sticky; top: 78px }`) and doesn't scroll on its own. Once it's taller than the window, its lower cards (Routines, the agent's other threads) only come into view at the end of a long conversation. Today's 1,120 px already overflows a laptop window; at 1,900 px it's worse. Give the column its own scroll (`max-height: calc(100vh - 78px); overflow-y: auto`) or drop the sticky.
- **On a phone the side column is the drawer behind the panel button**, so Steps, the timeline and Files would leave the page and live in that drawer. The page gets shorter, but those details then take a tap to reach.

## Building it

- `web/views/thread/ThreadPage.tsx`: drop the `time`, `steps`, `tasks` and `files` boxes from the article; `web/components/thread/Side.tsx` `ThreadSide` renders them after `AboutCard`.
- `Sec` (`web/components/thread/Sec.tsx`) needs a rail look: a `rail-card` with a `rail-h` heading, folding the same way.
- `StepsSection` takes a smaller cut in the rail (6, not 12) and hides `.sp-dir`.
- `.vz-time` loses its frame inside a rail card, and `.vz-axis` / `.vz-lane-n` take a narrower gutter (52 px, not 118).
