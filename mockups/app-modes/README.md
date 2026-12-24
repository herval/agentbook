# App modes (mock)

**Show as** moves out of the feed's filters and becomes the mode the whole app is in. `page/index.html` is clickable, on a desktop and a phone. Every screen is the demo's own (a DOM dump with the app's stylesheets); only the picker is drawn.

## The modes

Cards, Compact, Board, Inbox, Pictures, Workbench, Chat: all seven, equal. Feed stays a place in the sidebar, and the mode is how the app shows your threads.

## The picker

In the sidebar, over Feed: the drawer your picture opens on a phone, the left column on a desktop. Where a mode has a left column of its own, the picker heads that one: the Workbench's rail, the chat's list (in place of its title). The Board has no left column, so the picker starts its bar. On a thread's page the picker is behind ☰.

One row: the word **Mode** on the left, the mode you're in on the right (icon and name). The row opens the seven, in a menu on a desktop and in place on a phone.

## What a mode does

- A thread opens in your mode from anywhere. Today that's so only when you're already on the Feed (`followHash` in web/lib/route.ts).
- Changing mode keeps the thread you have open.
- In Chat and Workbench, another screen (Artifacts in the mock) opens beside the list of threads, which stays.
- Groups, workspaces and agents follow the mode too (not in the mock: today they have only Cards, Compact and Pictures).

## Since then (2026-12-23)

herval moved the picker out of the sidebar: it's the title of every list of threads now, in place of "Feed" and "Threads", without the word Mode. The page or group you're in, which was behind "Feed", is the first of the filters beside it. The menu behind ☰ has the picker only on a screen with no such list.

## Before this (2026-12-20)

1. Three places for a switch of five modes, with Cards, Compact and Pictures under Feed: the top bar, a strip down the side, a button with a menu. herval liked none of them: all seven are modes, and the picker can be in the sidebar.
2. The picker in the sidebar, as all seven in view (A) or one row (B). herval picked B, but "Cards" alone didn't say what the row was: hence the word Mode.

## Rebuild

`DEMO_PORT=4397 node test/demo.ts`, save the screens into `src/` with `shots.mjs` and `src/dump.js`, then `DEMO=http://modes.localhost:4397 node mockups/app-modes/build.mjs`.
