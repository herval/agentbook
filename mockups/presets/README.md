# Presets in the composer (mock)

The composer's picks (agent, model, effort, mode, workspace, branch, where it goes, who sees it) bundled into presets: one tap sets them all. Each preset is named after a bird, and the threads it starts take that bird and the next number (gannet 9, gannet 10). **Custom** is today's composer, each setting picked on its own. `states.html` is the board (today, desktop, phone), with the demo's own agents, workspaces, pages and groups. `feed.html` is the demo's feed with presets in its composer, and its working thread is gannet 9. Screenshots: `states.png`, `desktop.png`, `before.png` (today). Rebuild with `python3 build.py`; reshoot with `node ../feed-posts/shoot.mjs file://$PWD/states.html $PWD/states.png 1600 "" 1 1200`. `shoot.mjs` takes the demo's own pictures and DOM (`DEMO_PORT=<n> node test/demo.ts`, then `node shoot.mjs http://presets.localhost:<n> <prefix> 1440`), which is what `src/` holds.

## The composer

- **Row 1, the presets.** The ones you used last, each its agent's letter and its bird, one tap each (five fit at the feed's width), then **Custom**, then **All 8**, the list of them all. The list gives each one's bird, how many threads it started and what the next is called, what it sets, and when you last used it; rename and remove show on hover. At its foot: Custom, and **New preset**, a copy of the one picked with a bird of its own.
- **Row 2, the preset picked, spelled out** in today's words, tinted with its agent, and "starts gannet 10" at the end. The start button's title says the same.
- **Custom** brings back today's row of words, each its own menu, with **Save as preset**. Its threads get today's names, a free bird.
- **A word changed on a preset** turns it into Custom, "from falcon", with **Update falcon** and **Save as new**. Nothing changes a preset without one of those two.
- **On a phone**, the sheet's head (Claude and Feed today) holds the presets and Custom, scrolling sideways; its bar spells out the one picked, and its button says "Start gannet 10".

The first mock had two options, the one in use spelled out (A) or names only (B). This one is A: a bird name says nothing about what it sets, so the words have to stay in view.

## Rules the mock assumes

- **What a preset holds:** the agent (with its machine), model, effort, mode, workspace, branch (current folder, new worktree, or a branch), where it goes (your feed, a page, a group) and who sees it.
- **Its bird** is picked when it's made, from the birds threads use (`BIRDS` in `plugin/shared/ids.ts`), one no other preset and no open thread has. A rename sticks, and the threads after it take the new name.
- **Its threads' numbers** are per preset and never reused: gannet 10 comes after gannet 9 even if 1 to 9 are closed. That's new: today a thread gets a number only when every bird is taken (`freeName` in `plugin/shared/reducers/sessions.ts`). A thread renamed by hand keeps its name.
- **Order:** by when you last started a thread with it, not when you picked it, so the row doesn't reorder under your finger.
- **Full access** shows its amber hand on the preset's pill too, so a risky one never hides.
- **A preset that can't start now** (its machine off) stays listed, greyed, saying so; picking it starts the thread when the machine is back, as today.
- **Other composers** (a page's, a group's, a task's, a branch's): a preset's parts that the screen fixes are ignored there, and presets whose agent can't work there are left out.
- **The first time:** the list starts from the combinations you started threads with lately, so it isn't empty.

## For herval to decide

1. **Changing a word:** it turns the preset into Custom, with Update and Save as new (the mock), or it changes the preset right away.
2. **Where presets are kept:** with your account, so the phone and the Mac share them (my pick), or in each browser, as the composer's picks are today (`agentbook.compose` in localStorage).
