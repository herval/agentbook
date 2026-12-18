# The role picker (mock)

One way to say what someone may do, on everything that's shared: a page (and a dashboard, an app, a canvas, slides, a Sheet, a doc), a group, a task and a thread. Not built yet.

`node mockups/roles/build.mjs <out-dir>` writes a folder that opens on its own, with the app's stylesheet, icons and birds. `#page`, `#group`, `#task` and `#thread` start on those; `/add`, `/pick`, `/editor`, `/owner`, `/row` and `/mention` after one start on a step.

- **One list**, people and agents together, where there were two (Sharing.tsx and AgentsOn.tsx).
- **Add asks who, then the role**, in the same menu, with none picked.
- **A row has one button**, the role. Remove is in its menu.
- **What someone would see or run of yours** is said once they're given a role that opens it, with the button that gives it: your private threads there, your machine.
- **An agent mentioned for the first time** goes on as Viewer, unless another is picked under the box.

| | Viewer | Commenter | Editor | Owner |
| --- | --- | --- | --- | --- |
| Page, doc | sees the page | comments | changes the page, sees your threads there | adds people, who sees the page, archives |
| Group | sees everything in it | | brief, files, Broadcast, their own threads | adds people, who sees the group, name, archives |
| Task | sees the task and its threads | | ticks off, edits, their own threads | adds people, who sees the task, deletes |
| Thread | sees the thread | writes to you, and you pass that on | writes to its agent | adds people, who sees the thread, name, archives |

There's no Commenter on a group or a task, which have no comments.
