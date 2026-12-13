# Presets in the composer (mock)

The composer's picks (agent, model, effort, mode, workspace, branch, where it goes, who sees it) bundled into presets, picked from one dropdown at the front of today's row. Each preset is named after a bird, and the threads it starts take that bird and the next number (gannet 9, gannet 10). **Custom**, in the same dropdown, is today's composer. `states.html` is the board (today, desktop, phone), with the demo's own agents, workspaces, pages and groups. `feed.html` is the demo's feed with the dropdown in its composer, and its working thread is gannet 9. Screenshots: `states.png`, `desktop.png`, `before.png` (today). Rebuild with `python3 build.py`; reshoot with `node ../feed-posts/shoot.mjs file://$PWD/states.html $PWD/states.png 1600 "" 1 1200`. `shoot.mjs` takes the demo's own pictures and DOM (`DEMO_PORT=<n> node test/demo.ts`, then `node shoot.mjs http://presets.localhost:<n> <prefix> 1440`), which is what `src/` holds.

## The composer

- **The dropdown** comes first in the row: the preset's bird in its agent's tint, or Custom. Its menu lists every preset, last used first, each with its bird, what its next thread is called, what it sets and when you last used it; rename and remove show on hover. At its foot: Custom, and **New preset**, a copy of the one picked with a bird of its own.
- **After it, today's words**, showing what the preset sets; each still opens its own menu. The start button's title says the thread's name ("Start gannet 10").
- **Custom** is the row as today. Its dropdown offers "Save these as a preset", and its threads get today's names, a free bird.
- **A word changed on a preset** puts a dot on the dropdown and rings the word. The dropdown then starts with Update falcon, Save as a new preset, and Undo the change; nothing changes a preset without one of them.
- **On a phone**, the sheet's head holds the dropdown and where it goes; the agent moves down to the bar with the rest, and the button says "Start gannet 10".

The first two mocks put the presets in the row as pills; herval found that confusing and asked for a dropdown.

## Rules the mock assumes

- **What a preset holds:** the agent (with its machine), model, effort, mode, workspace, branch (current folder, new worktree, or a branch), where it goes (your feed, a page, a group) and who sees it.
- **Its bird** is picked when it's made, from the birds threads use (`BIRDS` in `plugin/shared/ids.ts`), one no other preset and no open thread has. A rename sticks, and the threads after it take the new name.
- **Its threads' numbers** are per preset and never reused: gannet 10 comes after gannet 9 even if 1 to 9 are closed. That's new: today a thread gets a number only when every bird is taken (`freeName` in `plugin/shared/reducers/sessions.ts`). A thread renamed by hand keeps its name.
- **Order:** by when you last started a thread with it, not when you picked it, so the list doesn't reorder under your finger.
- **Full access** shows its amber hand in the dropdown's list too, and on the Mode word, so a risky one never hides.
- **A preset that can't start now** (its machine off) stays listed, greyed, saying so; picking it starts the thread when the machine is back, as today.
- **Other composers** (a page's, a group's, a task's, a branch's): a preset's parts that the screen fixes are ignored there, and presets whose agent can't work there are left out.
- **The first time:** the list starts from the combinations you started threads with lately, so it isn't empty.

## For herval to decide

1. **Changing a word:** it marks the preset changed, with Update, Save as new and Undo in the dropdown (the mock), or it changes the preset right away.
2. **Where presets are kept:** with your account, so the phone and the Mac share them (my pick), or in each browser, as the composer's picks are today (`agentbook.compose` in localStorage).
