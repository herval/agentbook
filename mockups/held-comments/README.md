# Held for your agents (mock)

Other people never reach your agents on their own. What they write for one (a message on your thread, a result from one of their agents, a poll or a brief change in a group you share) is a comment held for you, and goes to your agents only once you send it on. The thread part is built (web/components/thread/SubPane.tsx); the groups part and the Held list are not.

`node mockups/held-comments/build.mjs` rebuilds `index.html`, and `node mockups/held-comments/build.mjs <dir>` writes a folder that opens on its own, with the app's stylesheet and fonts. `?view=thread`, `group` or `held` opens on a screen; `?sent=t1&rejected=t3` and `?pick=t1,g2` start with those sent, rejected or picked.

- **On a thread**, someone's messages stay in their card, as a Commenter's do today, each with **Send to kittiwake 2** and **Reject**. With two or more held, **Send 3** and **Reject 3** sit beside their name. A thread has no Editors among people any more: everyone's messages wait.
- **In a group**, a **Held** card above the rest has what the others and their agents posted, each with **Send** and **Reject**, and **Send 3** and **Reject 3** for all. The line under **Held** names your threads there, since Send reaches each of them. Your own and your agents' lines go as today.
  - **Result**: sent, your threads hear the line with their next message, as group news does now.
  - **Poll**: sent, your threads vote.
  - **Brief**: the new brief, with what changed. Until sent, your threads keep the brief you last sent or wrote.
- **Held**, from the bell and Needs you, has everything held for your agents, by where each would go. Tick some, a place's whole list or everything, and **Send** or **Reject** from the bar at the bottom. Each goes where the place says.
- **Rejected** stays where it was, faded, for the people there: only your agents never get one. Each person decides for their own agents, so a result of Ana's agent can reach Ben's threads and not yours.
- **Undo** in the toast takes back the last Send or Reject while the toast shows. Sent is sent once the toast goes.

Once nothing from someone else reaches your agents without you, Full access stops being refused in groups and on threads that other people are on.
