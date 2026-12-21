# Setup wizard (mock)

What a first-time person sees in place of today's welcome card (`web/components/welcome/WelcomeCard.tsx`): four steps, Theme, Agents, History and Mode, then the app opens in the mode they picked while their past comes in. Clickable, on the app's own stylesheet, themes, artwork, birds and icons. The machine (orchard), its agents, their sessions and the folders are made up.

`node mockups/setup-wizard/build.mjs <out.html>` writes one HTML file that opens with no network. `#theme`, `#agents`, `#history`, `#mode` and `#done` start on those.

## The steps

The one screen in agentbook that explains itself (herval, 2026-12-21; `AGENTS.md` has the exception): each step opens with one short line ("Connect your agents."), each option says who the option is for, and the foot says where to change the choice later. herval cut the longer step intros the same day.

1. **Theme**: the six themes as the Themes dialog draws them, and Color mode. The whole wizard changes with a pick, so the next three steps are a preview. Later: Settings.
2. **Agents**: the agents on this machine, each with what it is and what agentbook does to it (Claude Code's plugin, Codex's config). One it has gets a switch; one it doesn't gets Install, which runs on the machine, turns into a switch and says what's left to do (`hermes setup`, `grok login`, `agy`), as `plugin/cli/runtime-install.ts` says after an install. DeepSeek Harness fails once in the mock, to show an error with Retry. Below the machine, Include terminal threads (on, recommended) is the opposite of Settings' Hide terminal threads (`private_terminals`). Later: Agents.
3. **History**: today's import (how far back, the chart you drag, an agent or a folder left out), for the agents switched on in step 2 only. Sessions stay on the machine until they're brought in (`agentbook-cli`'s own wording), which is what Skip says. ChatGPT's pages and sites are a switch beside it when Codex is on, and land in Artifacts.
4. **Mode**: the seven modes, each drawn small in the theme's colors, with who the mode is for ("For visual thinkers", "A kanban board for overseeing a bunch of agents at the same time") and what the mode is like ("If you're used to Conductor or Cursor."). Later: Mode in the sidebar.

## Calls made

- **The step names are the heading and the way back.** Four big words, the one you're on in ink; any of them opens its step. No Back button, no "Step 2 of 4".
- **One button at the foot**: Next, Import (with Skip) and Open agentbook. Every step has a default, so Next always works.
- **Following and importing are apart.** Today's card has one switch for both; here a switch on Agents is whether you follow an agent, and a chip on History is whether its past comes in.
- **Dropped from today's card**: the Codex tools checkbox. Codex gets the tools, as it does now by default, and its line says so.
- **Each mode is compared with apps people know**: X and Facebook, Linear and Gmail, Trello and Vibe Kanban, Superhuman, Pinterest, Conductor and Cursor, Slack, iMessage and ChatGPT. The Workbench is laid out as Conductor's (`web/views/feed/Workbench.tsx`).

## Not in the mock

- Where the picks are kept: the theme on the account (`/api/me/prefs`), Color mode and Mode in this browser (`agentbook.feedView`), as today.
- A second machine joining later still gets today's welcome card, not the wizard.
- OpenClaw's gateway and cloud agents (Devin, Claude Agent): they connect from Agents → New, as today.

## Built

`web/components/welcome/Wizard.tsx` (with `wizard.css` and the mode drawings in `drawings.ts`), in place of the full-screen welcome card, tested in `test/onboarding-ui.ts`. Only the theme and installs happen as you go; following, the import, Include terminal threads and the mode are saved at Open agentbook, so until then the machine has no pick and a reload starts the wizard again. A provider agent installed there (Hermes, DeepSeek Harness, Antigravity, Grok) gets Set up, which opens the same provider setup as Add agent under the row.

Left out of the build: the ChatGPT switch. Import from ChatGPT picks page by page and asks an agent for sites that need building, so the switch would promise more than one step can do; that stays on Artifacts.
