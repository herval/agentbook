# Presets in the composer (mock)

The composer's picks (agent, model, effort, mode, workspace, branch, where it goes, who sees it) bundled into presets. Under the box there's one button: the preset in use, with what it sets in a line underneath. Clicking it opens the saved presets. Beside it, **Custom** opens every setting on its own row, with a **Save as preset** box at the foot. Each preset is named after a bird, and the threads it starts take that bird and the next number (gannet 9, gannet 10). `states.html` is the board (today, desktop, phone), with the demo's own agents, workspaces, pages and groups. `feed.html` is the demo's feed with the new composer, and its working thread is gannet 9. Screenshots: `states.png`, `desktop.png`, `before.png` (today). Rebuild with `python3 build.py`; reshoot with `node ../feed-posts/shoot.mjs file://$PWD/states.html $PWD/states.png 1600 "" 1 1200`. `shoot.mjs` takes the demo's own pictures and DOM (`DEMO_PORT=<n> node test/demo.ts`, then `node shoot.mjs http://presets.localhost:<n> <prefix> 1440`), which is what `src/` holds.

## The composer

- **The preset button** replaces today's row of words: the preset's agent, its bird, and a line saying what it sets ("Claude @ orchard · Opus high · Auto · platform / new worktree · 🧹 platform cleanup"; full access in amber). Its menu lists the saved presets, last used first, each with its bird, what its next thread is called, what it sets and when you last used it; rename and remove show on hover.
- **Custom**, beside it, opens the settings one per row (agent, model, effort, mode, workspace, branch, where it goes, who sees it), starting from the preset in use; each row opens today's menu for it. A changed row is ringed.
- **Save as preset**, a box at Custom's foot. Ticked, the settings become a new preset with a bird of its own when the thread starts ("It'll be called kestrel, and this thread kestrel 1"), and the button shows kestrel, marked new. Unticked, the button says Custom and the thread gets today's name, a free bird.
- **On a phone**, the sheet's head holds the preset button and Custom (its gear); the row of words under the box is gone. Each opens as a sheet from the bottom, and the start button says the thread's name ("Start gannet 10").

Earlier mocks put the presets in the row as pills, then as a dropdown in front of today's words; herval asked for one button with the settings as its subtext, and Custom beside it.

## Rules the mock assumes

- **What a preset holds:** the agent (with its machine), model, effort, mode, workspace, branch (current folder, new worktree, or a branch), where it goes (your feed, a page, a group) and who sees it.
- **Its bird** is picked when it's made, from the birds threads use (`BIRDS` in `plugin/shared/ids.ts`), one no other preset and no open thread has. A rename sticks, and the threads after it take the new name.
- **Its threads' numbers** are per preset and never reused: gannet 10 comes after gannet 9 even if 1 to 9 are closed. That's new: today a thread gets a number only when every bird is taken (`freeName` in `plugin/shared/reducers/sessions.ts`). A thread renamed by hand keeps its name.
- **Order:** by when you last started a thread with it, not when you picked it, so the list doesn't reorder under your finger.
- **Full access** is amber in the button's subtext and shows its hand in the list, so a risky preset never hides.
- **A preset that can't start now** (its machine off) stays listed, greyed, saying so; picking it starts the thread when the machine is back, as today.
- **Other composers** (a page's, a group's, a task's, a branch's): a preset's parts that the screen fixes are ignored there, and presets whose agent can't work there are left out.
- **The first time:** the list starts from the combinations you started threads with lately, so it isn't empty.

## For herval to decide

1. **Changing a preset:** in the mock, Custom with Save as preset ticked makes a new one; changing an existing preset is rename and remove only. An "Update gannet" choice next to the box would let Custom overwrite the preset it started from.
2. **Where presets are kept:** with your account, so the phone and the Mac share them (my pick), or in each browser, as the composer's picks are today (`agentbook.compose` in localStorage).
