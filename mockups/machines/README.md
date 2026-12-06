# The Machines tab, redone (mock)

`a.html`, `b.html` and `c.html` are your profile's Machines tab with your two machines as they were on 2026-12-05 (from `/api/people/herval` and `/api/machines/<name>`), in the repo's own `web/agentbook.css`. `a-activity.html` and `a-access.html` show A's sheet open. `phone.html#a` shows A at 390 px. `python3 build.py` rebuilds them all. `av.webp` is only for the mock: leave it out of a commit.

## What's wrong with it today

The page is 6,000 px tall for two machines.

1. **Three quarters of it is two lists nobody reads.** hervalm5's command log ("Ran · Deliver a message · from @herval, 7m ago", 50 rows, 3,000 px) and its gate's folder list (30 paths and "and 170 more", 930 px) are both open by default.
2. **The folder list says nothing.** It includes `/Users/herval`, and the gate counts everything under a listed folder as inside it, so 198 of its 200 entries add nothing. What it should say is "all of your home folder".
3. **Facts are said twice, and disagree.** OS and plugin version are in the card head and again in the grey grid under it; the head says "20 agents", the grid "18 agents".
4. **A dead box on every machine.** "Its sandbox: If hervalm5 runs in a boat sandbox, say which one… Your boat account has no sandboxes." It shows on a MacBook and on a Lume VM, because a boat connector exists.
5. **What matters is buried or missing.** brick-3-sandbox is offline with 245 of hervalm5's changes waiting for it; the page says so only as small grey text on hervalm5's card ("161 changes not on brick-3-sandbox yet"). Three of hervalm5's agents can't start a thread (Claude Agent's key is invalid, Devin's key expired, Codex doesn't answer): `/api/machines/hervalm5` has it in `drivers`, and the page shows none of it.
6. **The head is a row of chips and buttons.** Online · This machine · Contacts reach you here · Linked, then Hub / Spoke beside Disconnect at the same weight, on the machine you're using.
7. **Boxes inside boxes.** Page, white card, grey grid, grey boxes with their own titles.
8. **Internal names show.** `mesh.hubs`, `post.run` and `post.queue` as headings in the log; passkey fingerprints in "Other pages".

## Three ways

All three keep one rule: a machine's card says how it is and what needs you; what it permits and what it did open on request.

| | Overview | Details | Good for |
| --- | --- | --- | --- |
| **A. A card each** (my pick) | A widget card per machine, two to a row: name, Online or Offline, Hub / Spoke; agents, workspaces and threads as tiles that open those tabs for that machine; a yellow row for what needs you, a grey one for what's under way; one line of facts | Access, Activity and Waiting in a sheet from the right; Disconnect and Unlink under ⋯ | 1 to 6 machines, read on a phone |
| **B. One table** | A row per machine with role, sync, counts and agentbook-cli version, so machines compare at a glance; what needs you under the table | The row you pick opens under the table, with Overview, Access and Activity tabs | Many machines; comparing versions and sync |
| **C. How they sync** | A picture of hubs and spokes with what waits between them, then a line per machine | The same sheet as A | Seeing the hub / spoke setup at once |

What each card or row says, from the real data:

- **hervalm5**: Online, this machine, Hub; 20 agents, 19 workspaces, 1,551 threads; "3 of its agents can't start a thread" with Fix in Agents; "Run a page's routine waits for it" with Take back; macOS 26.5, agentbook-cli 0.3.46 from its checkout, clones into ~/dev, contacts reach you here, linked Oct 13; Activity 100, 3 refused.
- **brick-3-sandbox**: Offline, last seen 8m ago, Hub; 1 agent, 5 workspaces, 0 threads; "245 changes from hervalm5 wait for it"; macOS 26.4, agentbook-cli 0.3.46 updates itself, its own page at brick:4410, linked Dec 5 over iroh; Activity 3.
- **Activity** sums what ran ("39 messages delivered, 16 threads put to sleep…"), lists what was refused with why, and keeps each command behind Show more.
- **Access** says who steers it, the hourly cap, what's turned off, whether it needs your passkey, and the folders it opens as their roots: "all of your home folder", not 200 paths.

## Building it

A is built (`web/components/people/MachinesTab.tsx`, `web/components/machines/MachineSheet.tsx`). `built-desktop.png`, `built-activity.png` and `built-phone.png` are the real tab with the same two machines (brick-3-sandbox set offline, with a start waiting, to show every kind of row). What the mock planned:

- `web/components/people/MachineAgents.tsx` `MachineDetails` draws the cards; `MachineDetailsPanel` (`web/components/machines/Machine.tsx`) becomes the sheet's tabs.
- The runtime row needs the machine's `drivers` (already in `/api/machines/<name>`), or the agents' own link errors.
- Folder roots: drop every shared folder inside another (`inside()` in `plugin/cli/gate.ts`), on the page.
- `kindWords` needs `mesh.hubs`, `post.run`, `post.queue`.
- The boat "say which one" box shows only when the boat account has sandboxes.
