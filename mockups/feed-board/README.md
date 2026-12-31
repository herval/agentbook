# The Feed as a board (mock)

`board.html` is the demo's feed (a DOM dump of `#/`, scripts stripped, the repo's own `web/agentbook.css`) with its threads in four columns. Open it from this folder. The black bar at the bottom right is the mock's own: **View menu** opens the Show as menu. A card's corner archives it, with Undo.

Screenshots: `before.png` (Cards today), `desktop.png`, `menu.png` (the view menu), `phone.png`.

Rebuild: `node mockups/feed-board/build.mjs` (from `src/`: the dump, the demo's feed as `feed.json`, and `board.css`, `board.js`).

## The board

**Board** is a sixth view in the feed's Show as menu, after Compact. Its icon is the one the Tasks board uses.

| Column | What's in it | What its card shows under the title |
| --- | --- | --- |
| Needs you | Threads asking you something | The question in a white box on the yellow card, with its buttons: Allow / Deny for a permission; the options for a choice of up to 3 (Yes / No for an approval); otherwise Answer, or Reply when it asks in its reply |
| Running | Threads with a turn going, and starts that haven't started yet (on top) | Its latest update with a green pulse, how long it's worked, its loops |
| Idle | Waiting for a prompt, asleep or ended, with work not declared done | Its latest update or reply, 2 lines |
| Done | Work declared done (an agent's verdict, `stage: "done"`) | Its last update with a green tick, on a quieter card |

These are the Status filter's own words and rules (`inFilter` in `web/components/pages/pages.ts`), so a thread is in the same column as the Status menu would put it.

- **Every card's top line:** who (agent and its name, or the person who started it), its workspace and branch, and when it last moved. Unread is a bolder title and a blue time, as in Compact.
- **A pull request** gets a line at the card's foot: its number, a dot per check, and how it stands (3 failing, ready, merged).
- **In a column**, the feed's Sort decides the order. Idle shows 8 cards, then "Show N more". Done shows the past week, then "N older", the way the Tasks board does.
- **Clicking a title** opens the thread. **Archive** is a button on the card's corner on hover (always shown on a phone), with Undo in the toast.
- **No dragging.** A card's column is what its thread's state says, set by its agent; you move a thread by answering it, writing to it or archiving it, as on Cards.
- **The right column leaves**, as on the Tasks board: Needs you is the first column. Coming up and the Tasks card go with it while the board shows.
- **The composer stays** on top, the whole width.
- **Only threads.** Pages, tasks and people's posts have no status, so they stay in Cards and Compact; the demo's 3 pages aren't on the board. Tasks have their own board.
- **No Status menu** on the board (herval, 2026-12-31), as its columns are the statuses. Until then, picking one showed that status as Cards. Archived threads have a button in the bar instead, **Archived**, which adds a column with them at the end.
- **On the Feed only**, like Inbox and Workbench. It asks for 100 threads at a time, as Compact does.
- **On a phone** the columns scroll sideways, one at a time (as the Tasks board does).

The demo marks none of its threads as done, so three that ended with their work finished stand in for Done here ("The smoke test waits for the server", "Add a health check", "Speed up the importer").

## Decided (2026-12-13)

1. **No dragging at all.** The mock had Idle → Done, Done → Idle and drop-to-archive; herval picked none of it. Archive on the card is the only action besides answering.
2. **Plain columns only.** The mock had a Rows line in the view menu (None, Workspace, Agent), each workspace a row of the four columns; herval picked plain columns. The Workspace and Agent filters narrow the board instead.
3. **Build it** as mocked: web/views/feed/Board.tsx, picked as Board in the Feed's view menu. Two things the mock didn't have: a guest thread's question on its host's card names who asks ("wren asks: …"), and Archive's toast has Undo unless archiving deletes the thread's worktree too, which Undo can't bring back.

## Changed (2026-12-16)

1. **Columns:** Idle, Running, Needs you, Done.
2. **A card opens its thread over the board** (web/views/feed/BoardThread.tsx), a click anywhere on it, rather than leaving for its page; its page is a button in its head.
3. **A merged or closed pull request** has no check dots, and its state is never cut ("Me…").
4. **No left column:** the menu is behind ☰, as in the Workbench, and the board has its room.
