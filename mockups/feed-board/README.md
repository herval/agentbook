# The Feed as a board (mock)

`board.html` is the demo's feed (a DOM dump of `#/`, scripts stripped, the repo's own `web/agentbook.css`) with its threads in four columns. Open it from this folder. The black bar at the bottom right is the mock's own: **Board** or **Rows by workspace**, and **View menu**. Drag an Idle card to Done, a Done card back to Idle, or any card onto the Archive bar that shows while you drag.

Screenshots: `before.png` (Cards today), `desktop.png`, `rows.png` (Rows by workspace), `drag.png` (an Idle card on its way to Done), `menu.png` (the view menu), `phone.png`.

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
- **The right column leaves**, as on the Tasks board: Needs you is the first column. Coming up and the Tasks card go with it while the board shows.
- **The composer stays** on top, the whole width.
- **Only threads.** Pages, tasks and people's posts have no status, so they stay in Cards and Compact; the demo's 3 pages aren't on the board. Tasks have their own board.
- **Picking one status** in Status shows that status as Cards, the way the Tasks board falls back to its list.
- **On the Feed only**, like Inbox and Workbench. It asks for 100 threads at a time, as Compact does.
- **On a phone** the columns scroll sideways, one at a time (as the Tasks board does).

The demo marks none of its threads as done, so three that ended with their work finished stand in for Done here ("The smoke test waits for the server", "Add a health check", "Speed up the importer").

## Open questions

1. **Dragging.** In the mock you can drag Idle → Done (marks it done), Done → Idle (opens it again), and any card onto Archive. Needs you and Running take no drops: only an agent puts a thread there. Marking a thread done by hand is new: today only an agent's verdict sets `finished`. The alternative is no dragging at all, with Archive on the card as the only action.
2. **Rows by workspace.** The view menu has a Rows line (None, Workspace, Agent): each workspace a row of the same four columns, folding under its name, with how many need you. Ship it, or only the plain columns?
