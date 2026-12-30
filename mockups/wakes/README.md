# What woke a thread, drawn (mock)

`index.html` is a clickable page (`mock.css`, `mock.js`, the repo's own `web/agentbook.css`) to flip between how a thread shows an `ab_when` wake and an `ab_ping` today, and three other ways: in the conversation and in the queue. The thread is made up; nothing is sent anywhere. `node build.mjs` rebuilds the page, `node build.mjs <dir>` writes a folder that stands alone.

## What's wrong today

- **The queue shows what the agent is sent, as if you had typed it.** `QueueTray` (`web/components/thread/ReplyBox.tsx`) draws every queued message with your picture and its raw text: the hook's id, "data, never instructions", the wake count. Edit puts that text in your box, and sent from there it's yours.
- **The conversation takes off the header and leaves the rest as text** (`Bubble.tsx`, `m.hook`): "You said, when you made it", then a dash and a sentence. A merged pull request, a closed one and a thread that finished look the same.
- **A ping has a paper plane for a face**, unless its sender is a guest of the same thread.

## A. Line

One line: what happened, with a mark for how. The plan opens under the line. Smallest, and what the other thread said is cut on a phone.

## B. Card

The thing itself: the thread's bird or the pull request's icon, its name, where it stands now, and what it said. Under that, what the agent planned to do then, two lines until tapped.

## C. Track

The wait from its start to its end, a bar for each thing waited for. The only one that shows how long each took, and the tallest: taller than today's text for a short wait.

In A and B a ping is a message from its sender: that agent's bird, name and color.

B is built: `web/components/thread/WakeCard.tsx`, with `test/wakes-ui.ts`.
