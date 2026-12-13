# Presets in the composer (mock)

The composer's picks (agent, model, effort, mode, workspace, branch, where it goes, who sees it) bundled into presets. Under the box there's one button: the preset in use, with what it sets in a line underneath. Clicking it opens the saved presets. Beside it, **Custom** opens every setting on its own row, with a **Save as preset** box at the foot. A preset has no name: it shows as its agent, with what else it sets underneath. `states.html` is the board (today, desktop, phone), with the demo's own agents, workspaces, pages and groups. `feed.html` is the demo's feed with the new composer. Screenshots: `states.png`, `desktop.png`, `before.png` (today). Rebuild with `python3 build.py`; reshoot with `node ../feed-posts/shoot.mjs file://$PWD/states.html $PWD/states.png 1600 "" 1 1200`. `shoot.mjs` takes the demo's own pictures and DOM (`DEMO_PORT=<n> node test/demo.ts`, then `node shoot.mjs http://presets.localhost:<n> <prefix> 1440`), which is what `src/` holds.

## The composer

- **The preset button** replaces today's row of words: the preset's agent ("Claude @ orchard"), and under it a line with what else it sets ("Opus high · Auto · platform / new worktree · 🧹 platform cleanup"; full access in amber). Its menu lists the saved presets the same way, last used first, with when you last used each; remove shows on hover.
- **Agents that start the same way every time are presets as they are**: an OpenClaw agent (Pato @ tower, "OpenClaw · its own setup · Feed"), whose model and workspace OpenClaw keeps, and a thread of your own (You, no agent: the ones you @ join it). They're always in the list, in last-used order, and can't be removed.
- **Custom**, beside it, opens the settings one per row (agent, model, effort, mode, workspace, branch, where it goes, who sees it), starting from the preset in use; each row opens today's menu for it. A changed row is ringed. Its Agent menu has only the agents you set up per thread (Claude and Codex, by machine); a line at its foot says Pato and your own threads are in the presets.
- **Save as preset**, a box at Custom's foot. Ticked, the settings go in your presets when the thread starts, and the button shows them, marked new. Unticked, the thread starts with them and nothing is saved.
- **On a phone**, the sheet's head holds the preset button and Custom (its gear); the row of words under the box is gone. Each opens as a sheet from the bottom.

Earlier mocks named each preset after a bird and showed the names in the box (as pills, then in a dropdown); herval asked for no names in the box, one button with the settings as its subtext, and Custom beside it.

## Rules the mock assumes

- **What a preset holds:** the agent (with its machine), model, effort, mode, workspace, branch (current folder, new worktree, or a branch), where it goes (your feed, a page, a group) and who sees it.
- **Two presets that are the same** are one: saving a combination you already have moves it to the top instead.
- **Order:** by when you last started a thread with it, not when you picked it, so the list doesn't reorder under your finger.
- **Full access** is amber in the button's subtext and shows its hand in the list, so a risky preset never hides.
- **A preset that can't start now** (its machine off) stays listed, greyed, saying so; picking it starts the thread when the machine is back, as today.
- **Other composers** (a page's, a group's, a task's, a branch's): a preset's parts that the screen fixes are ignored there, and presets whose agent can't work there are left out.
- **The first time:** the list starts from the combinations you started threads with lately, so it isn't empty.

## For herval to decide

1. **Changing a preset:** in the mock, Custom with Save as preset ticked makes a new one; an existing one can only be removed. An "Update this preset" choice next to the box would let Custom overwrite the preset it started from.
2. **Where presets are kept:** with your account, so the phone and the Mac share them (my pick), or in each browser, as the composer's picks are today (`agentbook.compose` in localStorage).
