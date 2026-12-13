# Presets in the composer (mock)

The composer's picks (agent, model, effort, mode, workspace, branch, where it goes, who sees it) bundled into presets. Under the box there's one button: the preset in use, with what it sets in a line underneath. Clicking it opens the saved presets. Beside it, **Custom** opens every setting on its own row, with a **Save as preset** box at the foot. Each saved preset is named after a bird; its agent and machine lead the line underneath. `states.html` is the board (today, desktop, phone), with the demo's own agents, workspaces, pages and groups. `feed.html` is the demo's feed with the new composer. Screenshots: `states.png`, `desktop.png`, `before.png` (today). Rebuild with `python3 build.py`; reshoot with `node ../feed-posts/shoot.mjs file://$PWD/states.html $PWD/states.png 1600 "" 1 1200`. `shoot.mjs` takes the demo's own pictures and DOM (`DEMO_PORT=<n> node test/demo.ts`, then `node shoot.mjs http://presets.localhost:<n> <prefix> 1440`), which is what `src/` holds.

Built in the app (bar/presets.tsx; docs/threads.md says how it works). **Since replaced** (herval, Dec 13): the row of settings came back, the presets moved into the Agent menu (the row's first), on a phone the agent and where it goes stay above the box, the rest under it on one line that scrolls sideways, one picked sets every field, and the bookmark after the row is on (its bird) when what's picked matches a preset and off when it doesn't: off saves a new one, on takes that one out; Custom and the preset button are gone. The first build was: The demo's own shots, taken with `live-shoot.mjs` (signs in to a demo, runs a few clicks, screenshots): `live-list.png` (gannet picked, the list open), `live-custom.png` (Custom, effort changed, Save as preset ticked), `live-at.png` (@ in finch's reply box), `live-phone.png` (the sheet, its list, Custom). A page's, a group's or a task's composer keeps the row of settings for now.

## The composer

- **The preset button** replaces today's row of words: the preset's bird ("gannet"), and under it a line with what it sets ("Claude @ orchard · Opus high · Auto · platform / new worktree · 🧹 platform cleanup"; full access in amber). Its menu lists the presets the same way, last used first, with when you last used each; remove shows on hover.
- **Agents that start the same way every time are presets under their own names**: an OpenClaw agent (Pato, "OpenClaw @ tower · its own setup · Feed"), whose model and workspace OpenClaw keeps, and a thread of your own (You, no agent: the ones you @ join it). They're always in the list, in last-used order, and can't be removed.
- **Custom**, beside it, opens the settings one per row (agent, model, effort, mode, workspace, branch, where it goes, who sees it), starting from the preset in use; each row opens today's menu for it. A changed row is ringed. Its Agent menu has only the agents you set up per thread (Claude and Codex, by machine); a line at its foot says Pato and your own threads are in the presets.
- **Save as preset**, a box at Custom's foot. Ticked, the settings go in your presets under a new bird when the thread starts ("It goes in your presets as skua"), and the button shows skua, marked new. Unticked, the thread starts with them and nothing is saved.
- **@ in a thread's reply box** lists, under Bring into this thread, your presets by their birds, last used first, then "Agents without a preset" (in the demo, reel, an OpenClaw agent the composer doesn't start). A preset brought in keeps its model, effort and mode; the thread sets where it goes and who sees it, and on the thread's machine it works in the thread's folder ("Claude @ orchard · Opus high · Auto · in this thread's folder"). You isn't there: it's not an agent to bring in. The rest of the list stays as it is. `src/thread.html` is the demo's thread page with @ typed, from `node mention-shoot.mjs http://presets.localhost:<n> src/thread finch-0000-4000-8000-demo-finch 1440`.
- **On a phone**, the sheet's head holds the preset button and Custom (its gear); the row of words under the box is gone. Each opens as a sheet from the bottom.

Earlier mocks showed several presets in the box at once (as pills, then a dropdown in front of today's words); herval asked for one button with the settings as its subtext, Custom beside it, the birds as the names in the list, and the agent and machine in the subtext.

## Rules the mock assumes

- **What a preset holds:** the agent (with its machine), model, effort, mode, workspace, branch (current folder, new worktree, or a branch), where it goes (your feed, a page, a group) and who sees it.
- **Its bird** is picked when it's saved, from the birds threads use (`BIRDS` in `plugin/shared/ids.ts`), one no other preset and no open thread has.
- **Two presets that are the same** are one: saving a combination you already have moves it to the top instead.
- **Order:** by when you last started a thread with it, not when you picked it, so the list doesn't reorder under your finger.
- **Full access** is amber in the button's subtext and shows its hand in the list, so a risky preset never hides.
- **Online or offline is a dot** on each agent's face, the app's own (`.av .on`): green while its machine is online, grey while it's off, with what happens then in its tooltip. It's on the preset button, the presets list, Custom's Agent menu and the @ list; a preset whose machine is off stays listed as it is, and picking it starts the thread when the machine is back, as today. You has no agent, so no dot.
- **Other composers** (a page's, a group's, a task's, a branch's): a preset's parts that the screen fixes are ignored there, and presets whose agent can't work there are left out.
- **The first time:** the list starts from the combinations you started threads with lately, so it isn't empty.

## For herval to decide

1. **Changing a preset:** in the mock, Custom with Save as preset ticked makes a new one; an existing one can only be removed. An "Update this preset" choice next to the box would let Custom overwrite the preset it started from.
2. **Where presets are kept:** with your account, so the phone and the Mac share them (my pick), or in each browser, as the composer's picks are today (`agentbook.compose` in localStorage).
