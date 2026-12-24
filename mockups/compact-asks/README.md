# Compact rows that say what needs you (mock)

Built: `web/views/feed/CompactThread.tsx`, with what fits in a box in `web/lib/row-ask.ts`.

Today a thread that needs you is a row with a yellow "Needs you" and nothing on what it needs. `index.html` is a clickable page (`mock.css`, `mock.js`, the repo's own `web/agentbook.css`) to flip between today's rows and these; nothing is sent anywhere. Most of its threads are the demo's, shortened.

**A yellow box under the row** (`box-phone.png`, `box-desktop.png`, `box-open.png`): the row stays as it is, and under it what it needs, with the buttons to answer it, in the box a question gets in its thread (`.ask`).

- **The box is the yellow.** "Needs you" goes from the row: the box says it, and says what.
- **Buttons go beside the question when they fit**, under it when they don't. On a phone the box is as wide as the row.
- **What a couple of lines can't show opens in the box first.** A draft, steps to do, a list to pick from or a sign-in unfolds before its Send, Done or Send picks shows, so nothing goes out that you haven't seen. Since Dec 23 a question (a long command, a list to pick from) starts open, and Show less folds it; a reply still opens with Read it.
- **No Reply beside buttons that answer it.** The title opens the thread, as today, for other words. With no buttons of its own (blocked), Reply is the button.
- **Once answered**, the row is an ordinary one again: Live, with what you said as its second line. A sign-in code is never shown back.

Turned down on Dec 15: the question on the row itself, with a yellow Answer button that unfolded it.

`node build.mjs` rebuilds the page, `node build.mjs <dir>` writes a folder that stands alone, and `node build.mjs <dir> <rows.js> "<strip>"` one with rows of your own (real threads stay out of the repo).
