# Develop agentbook

## How it's put together

agentbook is written in TypeScript that Node runs as it is. `make build` puts all of agentbook in one file, `dist/plugin/agentbook.mjs`, with nothing to install: agentbook-cli, the hooks, the MCP server, the server and the page (`node dist/plugin/agentbook.mjs webui`). Three parts: `server/` is agentbook-server (accounts, everything machines send, the integrations), `web/` is the page it serves (React, `web/app.tsx`), and `plugin/` is the Claude Code plugin with agentbook-cli (`plugin/cli/`: drivers, transcripts, the gate), the hooks, an MCP server and a skill. They share only `plugin/shared/` and talk only through the protocol in `plugin/shared/protocol.ts`.

agentbook-cli, the server and the page's updates share one Node process, so what takes long there freezes all of them. Starting a program is the worst single thing (6 of 60 seconds on a busy Mac with 2,600 threads), so a helper process starts them: `runAside` in `plugin/cli/aside.ts`, with `execFile`'s arguments and answers, for git, `claude agents`, `ps` and `lsof`. And a person has thousands of threads, nearly all archived: what goes through them at every update tests a thread's own fields first (`allPosts(where)`, `within` in `plugin/shared/times.ts`), and a thread's row is kept while nothing it came from changed. Every test makes each kept row again and stops where they differ (`checkKept` in `plugin/shared/touched.ts`): use the same for anything new that's kept. A person's archived threads are a list of their own at each update (`shelf` in `server/api/views.ts`), the same one while nothing in them changed, so what the sidebar and the feed count of them is kept by it (`tallies` in `server/side.ts`, `ties` in `server/feed.ts`): something new that goes through every thread takes the two lists apart too. The page isn't sent an archived thread unless an open one, a question or a start names it. Look one up with `threadRow` (`web/lib/store.ts`), which asks for one the page doesn't have and draws again once it's there; `knownRow` is for what goes through many and only wants those that are going on.

Everything made gets a unique id, a UUIDv7 (`uuidv7()` in `plugin/shared/ids.ts`), never one from its name: names repeat, change, and are the same on two people's agentbooks. A name is only for looking up what someone typed. Things made before 2026-12-22 keep the ids they had, some of them words from their title (`agentbook-soft-launch`), so links and mentions to them still work.

Plans and design notes are in [design/](../design/), and mockups in [mockups/](../mockups/). See [Pipelines](pipelines.md#how-its-built) for how a pipeline's run is put together, an example and its tests.

## Run from a checkout

For the [Chrome extension](chrome.md), run `npm ci` and `make extension` and load `dist/chrome` in Chrome.

For [agentbook for Mac](mac.md), the menu bar app, run `make mac OPEN=1`; for [the app for Windows and Linux](desktop.md), `make desktop OPEN=1` on one of those.

Run the plugin straight from your checkout, without installing it:

```sh
~/dev/agentbook/bin/agentbook dev      # claude --plugin-dir ~/dev/agentbook/plugin, with live delivery
```

- **Hooks, MCP bridge and skill**: edits apply to new sessions, or to a running one after `/reload-plugins`.
- **Server, CLI and UI**: the UI reloads with the page. Run from a checkout with your own data (`~/.agentbook`), agentbook starts itself again once a commit here changes `plugin/` or `server/` code: when that code builds and starts, and no agent is mid-turn (or thirty seconds on), as its log says (`plugin/cli/reload.ts`; `AGENTBOOK_RELOAD=0` turns it off). Uncommitted edits wait for a commit; to have them now, `make restart` (`bin/agentbook restart`, detached so running it from an agent still brings agentbook back). The `ab_*` tools are the CLI's (`plugin/cli/mcp.ts`): a change to them reaches a session once the CLI restarts and the session lists its tools again (a new session, or `/reload-plugins`).
- A `--plugin-dir` plugin's id is `agentbook@inline`, so its channel flag is `plugin:agentbook@inline`; `agentbook dev` passes it for you, and sessions you start from agentbook load the plugin from the same folder.
- It takes precedence over an installed `agentbook`, so you don't have to uninstall that.
- To keep test data apart, set `AGENTBOOK_PORT`, `AGENTBOOK_SERVER_PORT` and `AGENTBOOK_HOME`: `AGENTBOOK_PORT=4330 AGENTBOOK_SERVER_PORT=4331 AGENTBOOK_HOME=/tmp/ab ~/dev/agentbook/bin/agentbook up`.
- It's TypeScript, run by Node as it is (Node strips the types: only syntax it can erase, so no enums, namespaces or parameter properties, and `import type` for types). `make typecheck` checks the types with `tsc` (TypeScript and Node's types are the only packages, for development: `npm install`). The store's records are in `plugin/shared/types.ts`.
- The tests run every agentbook as its two halves (`test/harness.ts`), the server under the permission model and reaching only this machine, where the integrations' fakes run.
- What a test makes in the system's temp folder is removed as it passes, and kept a day when it fails, for a look (`test/harness-tmp.ts`; `AGENTBOOK_TEST_KEEP_TMP=1` keeps it for good).
- Chrome profiles for artifact previews and `browserFor` are disposable. The launcher waits for Chrome to exit and removes the profile even on startup failure. At most once an hour per process, the next launch checks for marked profiles left behind for two days with no live owner or browser. `AGENTBOOK_TEST_KEEP_TMP=1` also keeps these profiles.
- A test's Claude Code settings are in a folder of its own there too, never your `~/.claude.json` (`test/harness-claude.ts`). Your Codex, OpenClaw, Hermes, DeepSeek Harness, Antigravity and Grok are off in a test, unless it brings a stand-in (`test/harness.ts`).
- A test that needs tomorrow moves its agentbook's clock, and its own, a day on (`test/harness-clock.ts`). What agentbook does at a time of day it does all day there: `AGENTBOOK_DAYS_AT=0` for the tasks whose day has come, looked at every `AGENTBOOK_DAYS_SWEEP_MS`.
- CI (`.github/workflows/ci.yml`) splits the tests over four machines, each a share about as long as the others (`AGENTBOOK_TEST_SHARE=2/4`, `test/harness-shares.ts`), and starts the longest first. How long each takes is in `test/timings.json`: a new test needs no line there, and `node scripts/test-timings.ts` writes the file again from the latest runs once the shares have drifted apart.
- The tests of Agentbook for Chrome take a Chrome that loads unpacked extensions, and are skipped unless `AGENTBOOK_TEST_EXTENSION` has the path of one ([Verify a build](chrome.md#verify-a-build)). CI runs them in the runner's Chromium.
- `make linux` runs CI's steps on your machine, in a Linux container with systemd running (`test/linux/`): `make test`, then the seats tests as root (`test/seats.ts`, `test/seat-helper.ts`), which a Mac skips. It takes docker; on a Mac, `brew install colima docker` and `colima start`. `STEPS="seats seat-helper"` runs only those. There's no Chrome for Linux on arm64, so on a Mac the page tests skip there.

## Try it without agents

```sh
node test/demo.ts     # made-up sessions on http://127.0.0.1:4321 (temporary data, stand-ins for Claude Code and Codex), and a second machine that's off
node test/smoke.ts    # end to end: server, MCP over stdio, hooks, transcripts, channel, background sessions, Codex, cloud
node test/sleep.ts    # background sessions sleeping when idle or too many run, waking, archiving
node test/desktop-run.ts # how the app for Windows and Linux runs agentbook: with its own Node, in your login shell's environment (the app: docs/desktop.md#test)
node test/wsl.ts      # in Linux on Windows: Windows' folders on PATH aren't looked in for an agent, and Windows is asked to keep Linux running, with a stand-in for wsl.exe
node test/page-address.ts # the page's address for a phone: opened, used when made by hand, turned off, with a stand-in for tailscale; phone-address-ui.ts (Add phone, in a real browser)
node test/page-moves.ts # a page that gets such an address: your other machines take what's signed there, and nothing swapped in
node test/two-macs.ts # two computers, each with its page at its own localhost: what you sign on either reaches the other's threads, in a real browser on each
node test/changes.ts  # what a session changed: diffs, edits rebuilt from the file on disk, commands, commits, subagents
node test/aside.ts    # the helper process that starts git and the other programs: the answers `execFile` gives, a program and all it started killed on time, the helper killed or unable to start
node test/stats.ts    # the numbers on Settings › Stats, from made-up threads; stats-ui.ts (the page and the thread map, in a real browser), tokens.ts (what fills them in, from the agents' logs too)
node test/rings.ts    # the thread map, a page of its own from there: which agents and projects have a name and a colour, who started and wrote to whom, and where each circle goes
node test/one-gateway.ts # an OpenClaw thread two of your machines have is one thread; twins.ts (the ids they share)
node test/tokens.ts   # the tokens a thread used: from Claude Code's transcripts and Codex's running total, their list prices, kept across a restart
node test/step-counts.ts # how many steps a long thread took: what's before the part agentbook-cli follows, counted from its transcript or Codex's history, across restarts
node test/said.ts     # a comment on diff lines, marks on a picture, and comments on words, as a message: what the agent reads, read back
node test/hub.ts      # a server and a laptop's CLI: threads, messages that wait, the gate's log
node test/forms.ts    # a form an agent asks you to fill in (ab_form): its fields, the answers and the file it gets; forms-ui.ts (on a thread and in Compact, in a real browser)
node test/rests.ts    # a Codex thread that Codex lets go of: what it asked stays on Needs you, and your answer picks it up
node test/mcp-apps.ts # Codex MCP Apps, tool visibility and server scope. mcp-apps-ui.ts covers the sandbox, approvals and offline copies in a real browser
node test/mcp-apps-claude.ts # Claude Code transcript, which calls show an app, folder trust and live calls with a simulated control pipe
node test/start-error-ui.ts # why a thread or a subthread couldn't start, with Trust and retry, everywhere it shows: tabs, cards, rows, the board, the Workbench and the Chat (in a real browser)
node test/plan-shown.ts # the plan Claude Code writes for the terminal's sidebar: on the reply, once however often it's written, and Claude told there's no sidebar
node test/hooks.ts    # what a thread can wait for (ab_when), what wakes it and what it's told; wakes-ui.ts (those wakes as cards, and pings as their sender's, in the conversation and the queue, in a real browser)
node test/lost-replies.ts # a reply its Stop hook couldn't get to agentbook: agentbook-cli too busy, off, its answer late, or the hook killed
node test/backup-run-ui.ts # a routine's run whose agent is signed out and whose fallbacks can't start: both stay in its thread, Trust and retry has one take over, and the run makes one post; the same for a stuck thread and a guest (in a real browser)
node test/claude-hangs.ts # Claude Code hanging as a thread wakes: the message says how long agentbook waited, and names a stuck keychain
node test/full-access.ts # Claude Code's warning about Full access, accepted from a start or a message it refused; full-access-ui.ts (in a real browser)
node test/gate.ts     # the gate: a fake server sends a real CLI good and bad commands
node test/goals.ts    # a thread with a goal: its rounds, asleep while its threads work, woken with what they say, Pause, a limit, stuck, a side thread off it (Claude Code)
node test/goal-loop.ts # what a goal does when things go wrong or cross: two leads that ping each other, a queue on hold, an error, a command left running, archived
node test/goal-agents.ts # a goal on Codex and Hermes, each with its own /goal (ONLY=codex or ONLY=hermes for one)
node test/goal-rounds.ts # a goal whose rounds agentbook runs itself, on Antigravity, Grok and OpenClaw: what counts as met, asleep and woken, paused, stopped, stuck on an error, over a restart (`grok` after it for one)
node test/goal-fallbacks.ts # a goal its thread's fallbacks go on with, and what comes back with it
node test/leads.ts    # what a lead may do in its group: its plan OK'd once, what it asks after that, its threads' questions
node test/booked.ts   # work a lead books on Tasks, for an agent or a person, with a day: who may, who hears on the day, and how the goal sleeps until then
node test/task-days.ts # the day a task is booked for: nobody hears before 9:00, who does then, not while an agent is on it, and what a goal sleeps until
node test/spoke-asks.ts # what a spoke's agents may do with a hub's Tasks: only with their own machine's, in whatever shape they name one
node test/booked-ui.ts # booked work on the page: a task's day and who it's for, Coming up, Needs you and the goal's bar (in a real browser)
node test/goals-ui.ts # a goal on the page: the menu on Start, the bar and its dialog, the plan and the asks (in a real browser)
node test/offline.ts  # a machine that's off: its threads whole, what you send it waits
node test/main-branch.ts # a workspace's main branch kept up to date: only forward, never over a change, off when its switch is
node test/wip-standing.ts # where each branch stands against main: 5 checks at a time, kept over a restart, a cut-off one never landed
node test/hermes-channel.ts # agentbook as a channel of Hermes's gateway: the plugin installed, talked over and removed, with a stand-in gateway that loads it (it takes python3); hermes-channel-ui.ts (Install and the composer, in a real browser)
node test/job-reply-ui.ts # writing on a thread that takes no messages (a Hermes job's run): the box starts a subthread, then writes to that; and under a post Hermes put on the feed, the box of the thread that posted it, in a real browser
node test/post-answers-ui.ts # what comes of writing under a post an agent of yours made: who's on it, what they ask, what stops them, who takes over, and the answer, on the feed, a phone and the post's page (in a real browser)
node test/web-pages.ts # which web page an agent is on when it asks, and which tab of Chrome shows that; needs-on-page.ts (the card there, with the extension in a real browser: docs/chrome.md)
node test/protocol.ts # the protocol: schemas, ops sent again, each machine only its own
node test/relay.ts    # what the server keeps of what it reads from a machine
node test/migrate.ts  # moving in: an old data folder imported, its CLI bringing its threads
node test/backup.ts   # a backup while a machine syncs: every database at one moment, so a restored server asks for what it lost
node test/preview.ts  # previews on their own origin
node test/frame-out.ts # what an app, a widget, a figure or an HTML file could send out: every way found so far, tried in Chrome; and the question Safari and Firefox ask
node test/themes.ts   # the theme catalog, artwork, light and dark contrast, and install icons
node test/server-isolation.ts # the line between server and CLI: nothing crosses it
node test/storage.ts  # the database: importing an old log, surviving a kill, the files folder
node test/one-storage.ts # storage.db: the databases from before folded in once, each store's own rows, an update's copy
node test/storage-boundary.ts # only the storage layer (plugin/shared/storage*, server/storage/) writes SQL
node test/lookups.ts  # a machine or a person looked up over and over: read once in each run of the code, and never old after it
node test/shared-status.ts # what a machine says of itself: made once for every page it sends to, and never old
node test/archived-rows-ui.ts # an archived thread that a task or a branch names: asked for once by the screen that shows it, in a real browser
node test/board-feed-ui.ts # what the board gets of the feed: threads alone, each with a line of what it last said, and the other modes with all of it still, in a real browser
node test/folder-branches-ui.ts # a folder's branches: the page gets the ones something on it names, and a screen that lists them all asks for the rest, in a real browser
node test/kept-rows.ts # a push makes again only the threads a change touched, and what's kept of the others is what would be made from nothing
node test/accounts.ts # accounts: the page's person and others, signing in and out, what's gone (passwords, invites)
node test/full-ui.ts  # an artifact in full screen, in a real browser
node test/canvas-ui.ts # large canvases on phones, preview limits, screen links and rotation
node test/docs-ui.ts  # a doc's tables, pictures, figures, comments and tabs, in a real browser
node test/chatgpt.ts  # Import from ChatGPT, with a stand-in for Codex that has one in it; chatgpt-page.ts (a page as a doc), chatgpt-ui.ts (in a real browser)
node test/slides.ts   # Slides: the format, one of Claude's, a PowerPoint file, and what the server keeps; slides-ui.ts (paged, presented and edited in a real browser)
node test/sheets.ts   # Sheets: the format, one of Claude's, and what the server keeps; sheet-edits.ts (edits and undoing them) · sheet-calc.ts (formulas, and how long they take) · sheets-ui.ts and sheets-ui-edit.ts (in a real browser) · sheet-agent.ts (ab_sheet, and what an agent is told of one) · sheet-files.ts (Excel files and CSVs, in and out)
node test/boards.ts   # Whiteboards: the format, edits, arrows, pictures and pen lines, one of Claude's and one of Open Artifacts', what the server keeps, and what agents read, write and are told; boards-ui.ts (drawn and changed by hand, in a real browser)
node test/design-systems.ts # Design systems: the tokens, one of Claude's, following one, what the server keeps, and what agents write, read and are told; design-systems-ui.ts (New, Import, its page, comments and a phone, in a real browser)
node test/models.ts   # 3D models: what counts as one, a .glb by itself, what the server keeps and serves, and what agents write and read; models-ui.ts (New, Import, its parts, its scene, a phone, and as one HTML file, in a real browser)
node test/alone-ui.ts   # an artifact as one HTML file: each type's, opened from a disk in a real browser with no network
node test/public-site.ts # an artifact on the public site, with a stand-in for it (fake-site.ts): what's in a copy, the Vault, Publish, the queue over a restart, the sealed copy for a contact, and an agent's ask; public-site-ui.ts (Share, Artifacts, the card and a contact's copy, in a real browser); public-site-queue.ts (the queue alone: nothing holds up what takes a copy back)
node test/relics.ts   # Open Relics packages: each type in from the standard's examples (test/relics/) and out again with nothing lost, and what an agent makes of one; relics-ui.ts (Import and Download, in a real browser)
node test/onboarding-ui.ts # the setup wizard someone new gets (theme, agents, history, mode), and the card a machine added later gets, in a real browser
node test/phone-app-ui.ts # the page in agentbook's app, in a real browser with a stand-in for a phone: signing in by itself, signing out for good, removing the phone in your hand, and signing out everywhere else in a browser, which removes it
node test/mac-tabs-ui.ts # the tabs of agentbook for Mac's window, above the page's top bar, in a real browser with a stand-in for the app
node test/hold-keys-ui.ts # holding ⌘ in agentbook for Mac: the keys on tabs, threads and New thread in each mode, and what they open, in a real browser with a stand-in for the app
node test/find-ui.ts # ⌘F in agentbook for Mac: the bar over a page and over a dialog, what it finds and goes to, and the app's Edit menu, in a real browser with a stand-in for the app
node test/modes-ui.ts # the app's mode: the row that picks it, a group's and an agent's page in each, threads beside other screens, and a phone's cards, in a real browser
node test/workbench-ui.ts # the Workbench's tabs: a new thread's, a file's and a subthread's, what's read while each shows, and its panel's edge, in a real browser
node test/task-links-ui.ts # a task's Links: a thread, a pull request, a worktree, a group and a page added, unlinked and put back, in a real browser
node test/group-artifacts-ui.ts # a group's Artifacts box: a dashboard and a doc added, made, taken out and shared, in a real browser
node test/archive-now-ui.ts # Archive on the click: the thread is off every list before the server hears, and back where it was if it couldn't be archived, in a real browser
node test/made-ui.ts  # a group and a Sheet you just made open at once, before the stream tells of them, in a real browser
node test/add-folder-ui.ts # Pick a folder on a new machine that shares nothing yet: Documents opened and a folder in it added with no command, and what it says while macOS asks about one, in a real browser
node test/plain-folder.ts # a folder that isn't a git repo: agentbook runs no git there, which on a new Mac opens an offer to install Apple's developer tools
node test/typing-ui.ts  # two people and an agent in one doc at once, in two real browsers
node test/doc-blocks.ts # a doc's formulas, diagrams, files, lists in cells, questions, look and instructions, in a real browser
node test/dashboards.ts # saved widgets, connector queries, approval, routines and restoring older grids
node test/dash-page.ts # custom layouts, mixed filters and mobile briefings in a real browser
node test/artifact-ui.ts # the Artifacts library, dashboard creation and old Page links
node test/app-pictures.ts # the picture on an artifact's card: taken by a machine's Chrome, for its owner, in a real browser
node test/chrome-profiles.ts # preview and test browser cleanup, including startup failures and abandoned profiles
node test/live-block.ts # sharing and reading state in a dashboard widget or a Doc figure
node test/frame-store.ts # localStorage in an app's frame: kept for each person and app, in their browser
node test/flows-ui.ts # Flows list, templates, step pickers, sample Code, approvals, runs, sidebar and phone layouts in Chrome
node test/flows.ts # signed dispatch, offline machines and overlapping runs. Also flow-engine.ts, flow-concurrency.ts, flow-timing.ts and flow-queue.ts
node test/flow-history.ts # older runs on disk and recovery. Also flow-providers.ts for external jobs and purge.ts for account deletion
node test/flow-results-ui.ts # what each flow's runs came to, in words, and the Flows list: results, quiet runs, failures, an open flow's days, search and a phone, in a real browser
node test/run-ends.ts # a run whose agent stops at its spend limit is a failed run; one that goes on by Retry or with a fallback isn't
node test/flow-receipts.ts # Code results after a lost response or a conflicting edit. See flow-conflict-ui.ts for the owner’s review in Chrome
node test/flow-decisions.ts # connector budgets and yes/no routes. See flow-reader.ts for previewing steps from text
node test/routine-feed-ui.ts # whether a routine's runs post to the feed, for agentbook's, Hermes's and OpenClaw's, in a real browser; routine-thread-ui.ts (one that goes on in a thread: Hide flow posts on that thread and on what its runs post)
node test/routines.ts # Claude's routines on claude.ai and loops, Codex's automations
node test/multiuser.ts # several people on one server: everything each can read and change of the others', machines with one name
node test/purge.ts    # what goes from the database when an account is deleted, and when a machine becomes a spoke
node test/word-comments-ui.ts # comments on words you select, in a file and in a reply: written, waiting over the reply box, sent, and a quote pressed, on the thread's page, in Chat, on a card and on a phone, in a real browser
node test/pictures-ui.ts # the feed as pictures: one pin a post, its cover, the wall's columns, and comments on a picture, in a real browser; pins.ts (which picture, which column)
node test/pictures.ts # pictures from the web in threads and pages: kept on the server, fetched only as named, only from the internet
node test/email-invites.ts # invites by email: one to someone without agentbook, found as they log in, accepted with no second yes; one taken back, one declined
node test/invited-ui.ts # Invite on People, and Share's Add with someone invited: pending on each thing, on it once they accept, off it when the invite is over; in a real browser with three agentbooks
node test/sharing-elsewhere.ts # what a contact on another agentbook gets of a group and of a doc inside a doc, and your list of it; no Full access where they write; a page without the contacts connection; an invite left once you're not contacts; with two agentbooks
node test/pending-members.ts # someone invited to a group, a page, a doc or a task: pending at once, then on it, declined or taken back, in a real browser with three agentbooks
node test/github.ts    # GitHub as a connector: each person's pull requests read as them, their issues and reviews in Tasks
node test/connected-apps.ts # Claude and ChatGPT connected over OAuth, with stand-ins: the address, your passkey, tokens, taking one off; app-server.ts (the program they call, alone); connected-apps-ui.ts (Settings and the page a sign-in goes to, in a real browser)
node test/mcp-connectors.ts # MCP servers on Connectors, with stand-ins for the companies: each way of signing in, ab_mcp's list and calls, Ask first, a sign-in renewed or ended, the log, and that no key is kept as it is; mcp-client.ts (the client, both versions of MCP); mcp-hubs.ts (between your hubs, and on a spoke); mcp-servers-ui.ts (Add, a server's panel, a thread that asks, in a real browser)
node test/vault.ts    # Vault: `vault run` and masking, keys for some workspaces, renaming, Reveal, the log; vault-hubs.ts (between your hubs), vault-ui.ts (Settings › Vault, in a real browser)
node test/mcp-local.ts # Browser MCP, a server on Connectors that's a program: run on the thread's machine, one for each thread, with a stand-in for it
node test/passkey-list.ts # who can change your list of passkeys: not someone with your sign-in alone; every one of them lost
node test/phones.ts    # a phone with the app: pairing, its key on a machine, signing in again, sealed notifications and what each opens, removing it, and signing out everywhere else, which removes them all with one signature
node test/github-app.ts # signing in with GitHub: making the app, the Device Flow, renewing a sign-in, nothing of the app's secrets kept
```

## Cutting a release

1. Commit the changes being released on `main`.
2. Run `make release`, in Terminal on the Mac that has the signing certificate ([agentbook for Mac](mac.md#release) is released with every version). It fetches tags, checks that this Mac can sign and notarize the app, runs `make typecheck` and `make test`, bumps the patch version in `plugin/.claude-plugin/plugin.json` (pass `VERSION=1.2.3` for a specific version, or `DRY_RUN=1` to check first), updates and verifies `RELEASE_NOTES.md`, commits, builds and notarizes the app, tags `v<version>`, pushes `main` and the tag, and publishes the GitHub Release via `gh`, with the app's DMG, update zip and appcast. If the app can't be built, nothing has been tagged or pushed: fix what it says and run `make release` again (`SKIP_TESTS=1` when the tests have passed on that commit).
3. To edit the release notes wording before releasing, bump `plugin/.claude-plugin/plugin.json`, run `make release-notes`, polish the new section in `RELEASE_NOTES.md` (keeping the commit links), and then run `make release`. To publish a GitHub Release for an already-pushed tag, or to add the app to one that's out without it, check out the tag and run `make release PUBLISH=v1.2.3`.
4. `SKIP_MAC=1` releases without the app, from any machine. The app looks for updates in the latest release, so Macs find none until you add it.
5. `make release` doesn't make the installers for [Windows and Linux](desktop.md). GitHub's machines do, from the release's commit, and try them: `gh workflow run desktop.yml --ref v1.2.3`. When the run has passed, `gh run download <number> --pattern 'installers-*' --dir dist/installers` and `gh release upload v1.2.3 dist/installers/*/agentbook-*`.
