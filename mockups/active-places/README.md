# Places agents are working on, in the sidebar (mock)

The demo's real sidebar at 1440 px, with the places added by `places.js` in the browser, not drawn:
`node shoot.mjs "<demo>/#/" a.png 1440 @places.js a 0,112,310,1200 1400` against `DEMO_PORT=4447 node test/demo.ts`
(modes `a`, `a-folded`, `b`). `before.png` is the sidebar today.

The demo has no dashboard and no note with a thread on it, so the mock adds one of each: the dashboard "Checkout latency",
with egret's "Why is the orders page slow?", and the note "What platform keeps", read by finch's "Cut dead tests from
core-api". Every other row comes from the demo's own data.

## Two ways

| | Where | Each place | Good for |
| --- | --- | --- | --- |
| **A. Working on** (my pick) | One foldable row above Agents, like Agents | Its emoji icon, its name, how many of its threads run; its chevron folds its threads (the first is open in the mock). Folded, the row says how many places have threads running (`a-folded.png`) | One look at where work is going on, whatever kind of place |
| **B. Under its own row** | Groups, Pages, Dashboards and Notes each fold the ones being worked on | The same row, threads folded | No new heading; each place is where you'd look for it |

## Rules, in both

- **A place shows** while a thread on it is running or waiting on you, and isn't archived or hidden. It goes when the last one ends or goes idle.
- **The count** is the green running count an agent's row has. A place with no thread running, only one waiting on you, gets the same pill with a yellow dot.
- **Order:** places with threads running first, then the one whose threads moved last.
- **Its threads** are the same rows as under an agent (dot, title, live or needs you), needs-you first. They also stay under their agents.
- **Hover** says what the place is ("Reliability: platform, a page"); the row has no room for the kind word, which cut every name to a few letters.

## Decided (2026-12-07)

**B.** Each place under its own row.

## Built

`built.png` is the real sidebar on the demo with platform cleanup's threads opened; `built-folded.png` has Groups folded.
The demo's own notes show there too: by the time it had run a minute, two of them had threads tied to them.

- `sidebarPlaces` (`web/lib/sidebar.ts`) works out the places from the sidebar's rows, with `test/sidebar-places.ts`.
  `usePlacesNav` (`web/components/LeftNav.tsx`) draws them under Groups, Pages, Dashboards and Notes; a row with none
  has no chevron, as before.
- **Notes** count the threads in their `linked`: the one that made it, named it (`@note:`), commented or suggested in
  it, and now the one that changed it last (`server/api/notes.ts`). A thread that only read a note doesn't count, as
  `linked` already had it.
- **A place's threads start folded**; its chevron opens them (`place-open:<id>` in `sideFolded`). Folded, Groups,
  Pages, Dashboards and Notes keep only the place you're on, and count their places with threads running (or, with
  none running, the ones waiting on you, in yellow).
- **On a place's screen** its row is lit, not its kind's, as an agent's row is under Agents.
- An agent's threads and a place's share one list component (`NavThreads`, was `AgentThreads`), each dot in its
  thread's agent's colour.
