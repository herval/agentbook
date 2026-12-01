# Tasks on the feed (mock)

`feed.html` is the demo's feed as it renders today (a DOM dump, scripts stripped, the repo's own `web/agentbook.css`), with five task cards placed among the threads. `states.html` shows only the five cards. Open either one from this folder. Screenshots: `desktop.png`, `phone.png`, `states.png`.

## The cards

A task gets one card, the way a page does, and the card moves up whenever the task itself changes.

| Card | What moved it up | What's on it |
| --- | --- | --- |
| Under way | One of its pull requests merged | Needs you chip, its body, the progress strip (1 of 4 merged), its threads with needs-you first (up to 3, then "and N more"), the newest 3 History lines under "Show all" |
| Added | You added it | Title and chips (workspace, agent). **Send** sends it to the agent it names |
| Brought in | Linear (or GitHub) synced an issue | A card per issue, with its key, and **Send** |
| Done | An agent ticked it off | A green Done chip, how long it took and what it took, its History, **Reopen** |
| Left for you | An agent's `ab_todo` with `later: true` | The to-do's answer buttons, which go to the thread that left it |

## Rules

- **What moves a task's card up:** it was added, sent to an agent, linked to a thread or a page, a pull request opened or merged, someone joined it, it was ticked off, or it was reopened. A thread's messages move the thread's card, not the task's.
- **The head** says the latest change, who made it, and the thread it came from (as page cards do).
- **History** shows the newest lines at the bottom, with Show all on top (the same fold as conversations).
- **Not on the feed:** a thread's own to-dos (`scope: "thread"`), which are already on that thread's card, and connector tasks you removed here.
- **Filters:** Status gets **Tasks**, like Pages. Agent, Workspace and Group filter on the task's own agent, workspace and group. Archive takes a card off the feed until the task changes again, and it doesn't touch the task.
- **Views:** Compact shows a task as one row (☐ title · Task · what changed · when). Pictures and Inbox leave tasks out.
- **Shared tasks** show on every member's feed. Only the owner gets a working tick box; for everyone else it's a mark, as on Tasks.
- The **Tasks card in the right column** stays as it is.

## Decided (herval, 2026-12-01)

1. **A card each.** A sync or a cleanup that touches several tasks gives each task its own card; nothing is batched.
2. **Threads on a task keep their own cards.** The task card lists its threads as rows, the way a page card names the thread that changed it.

## Built (2026-12-01)

- `plugin/shared/task-changes.ts` lists a task's changes, oldest first, from fields it already had (`at`, `sent`, `posts`, `pages`, `people`, `ship.events`, `done_at`) and one new field, `reopened` (when, and by you, an agent's thread or its connector). `taskMoved` is the latest; the server puts it on each task as `moved`.
- `server/feed.ts` has a `task` kind (`task:<id>`), placed by `moved` in every sort, on your own feed only (`feed=1`), not in the Inbox. Status has **Tasks**; Agent (its own agent and the ones it was sent to), Workspace, Page and Group narrow it, and count it in their menus.
- Archive is `POST /api/feed/archive { task }`, the page card's `feed_archived`, keyed `task:<id>`.
- `web/components/post/TaskFeedCard.tsx`: the card, and `TaskRowLine` for Compact. Pictures leaves tasks out.
- Changed after building it (herval, 2026-12-01): no Open task button, since the title opens the task. **Send** is **Assign agent**, and it fills the post box of the page you're on: the feed's, with the task's group picked when it's in one of yours, or the task page's own. From Tasks it still goes to the group's page or the feed.
- Not built from the mock: the answer buttons of an agent's to-do (Tasks doesn't have them either; the title gets there).
