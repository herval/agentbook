# Presets in the composer (mock)

The composer's picks (agent, model, effort, mode, workspace, branch, where it goes, who sees it) bundled into presets: one tap sets them all. `states.html` is the board: today, option A (desktop and phone) and option B, with the demo's own agents, workspaces, pages and groups. `feed.html` is the demo's feed with A in its composer. Screenshots: `states.png`, `desktop.png`, `before.png` (today). Rebuild with `python3 build.py`; reshoot with `node ../feed-posts/shoot.mjs file://$PWD/states.html $PWD/states.png 1600 "" 1 1200`. `shoot.mjs` takes the demo's own pictures and DOM (`DEMO_PORT=<n> node test/demo.ts`, then `node shoot.mjs http://presets.localhost:<n> <prefix> 1440`), which is what `src/` holds.

## The two options

- **A · The one in use spelled out (my pick).** The row under the box keeps today's words, in a band tinted with the preset's agent; each word still opens its menu. Beside it, the presets you used before it, folded to their names: one tap switches all the settings. **+** makes a new preset, a copy of the one in use. **All 7** lists every preset, last used first, with what each sets, and rename and remove on hover. At the feed's width one other preset fits beside the one in use; the rest are in the list. On a phone, the sheet's head (Claude and Feed today) holds the presets, scrolling sideways, and its bar spells out the one in use.
- **B · Names only.** Only the presets' names in the row. It saves the most room, but you only see what you're about to send by hovering or opening the list.

## Rules the mock assumes

- **What a preset holds:** the agent (with its machine), model, effort, mode, workspace, branch (current folder, new worktree, or a branch), where it goes (your feed, a page, a group) and who sees it.
- **Order:** by when you last started a thread with it, not when you picked it, so the row doesn't reorder under your finger.
- **Changing a word changes the preset in use.** There's no Save: a preset is like a tab that remembers its settings. To keep the old one, make a copy first with **+**.
- **Names make themselves** from the workspace, the branch kind and where it goes ("dashy · new worktree", "Reliability: platform"), adding the model or mode only when two would otherwise share a name ("dashy · Plan"). A rename sticks.
- **Full access** shows its amber hand on a folded preset too, so a risky one never hides.
- **A preset that can't start now** (its machine off) stays listed, greyed, saying so; picking it starts the thread when the machine is back, as today.
- **Other composers** (a page's, a group's, a task's, a branch's): a preset's parts that the screen fixes are ignored there, and presets whose agent can't work there (can't write pages, not on the branch's machine) are left out.
- **The first time:** the list starts from the combinations you started threads with lately, so it isn't empty.

## For herval to decide

1. **A or B.**
2. **The name:** Presets (my pick: your word, and Raycast's for the same bundle), Setups, Recipes or Shortcuts.
3. **Does a change to a word change the preset in use** (the mock), or make a new one, or ask?
4. **Where presets are kept:** with your account, so the phone and the Mac share them (my pick), or in each browser, as the composer's picks are today (`agentbook.compose` in localStorage).
