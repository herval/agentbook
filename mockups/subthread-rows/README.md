# Subthreads out of the conversation (mock)

`index.html` is a clickable page (`mock.css`, `mock.js`, the repo's own `web/agentbook.css`) to flip between today's cards and two other ways to show a thread's subthreads. The thread is made up, from the demo's quail; nothing is sent anywhere. `node build.mjs` rebuilds the page, `node build.mjs <dir>` writes a folder that stands alone.

## What's wrong with today's cards

A subthread's card sits in the conversation's columns, after the thread's last message, with the same faces, bubbles and times. So:

- **It reads as the last message.** `Convo.tsx` draws the cards as more rows of the same list (`[...shown, ...under]`), and one that's going, or newer than the thread's own last message, starts open (`startsOpen`).
- **The real last message is far from its box.** In the mock's thread, 1,226 px on a phone (230 px in A, 10 px in B).
- **Two reply boxes that look alike sit one over the other**, each for another agent.
- **It's narrow.** The messages are bubbles in a card in the message column (232 px of a 390 px phone), with all but the last cut to a few lines.

Moving the cards hasn't fixed it: where each started (until Dec 16), they got lost; under the conversation (5ecf087), they look like its end.

## A. Rows on the reply box

One row each, in one box with the reply box: face, name, the last thing it said (or what it's on), and a yellow one for a question. Opened, a subthread is beside the conversation where About this thread is, or the whole screen on a phone, at full size with its own box. Idle ones that you've read fold into "2 idle". One that's over (a subagent that ended, a thread you archived) is a grey line in the conversation where that happened, not a card.

## B. Tabs

A tab each over the conversation, which stays on top as you scroll. One conversation and one box at a time. A tab has room for a name and a dot, not for what was said; on a phone the third is already cut; and you can't see both conversations at once.
