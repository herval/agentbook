# Holding ⌘ shows the keys (mock)

In agentbook for Mac, holding ⌘ for 150 ms puts a key badge, drawn as Search's ⌘K, on everything there is to go to. Letting go, another key (⌘C) or leaving the window takes the badges away. `page/index.html` is clickable, on the Workbench and Cards; Keys lists every one, and which work today. The screens are the demo's own; only the badges and the window's three lights are drawn.

- A plain ⌘ goes to tabs, the Feed (⌘0) and the parts of a screen, ⌥⌘1–9 to the threads listed, ⌃⌘1–9 to the Workbench's open threads, ⇧⌘ and a letter to the menu's places.
- ⌘1–9 and ⌘T are in `mac/App/Sources/MainMenu.swift` already. ⌘N is New Window there, and becomes New thread, with New Window on ⇧⌘N.
- `ReplyBox.tsx` already holds ⌘ for Send now, after the same 150 ms.
- In a note, ⌘B and ⌘I stay Bold and Italic.
- A browser keeps ⌘1–9, ⌘T and ⌘N for itself.

## Built (2026-12-27)

herval found the badges too many: only window tabs (⌘1–9), threads (⌥⌘1–9) and New thread (⌘N) got theirs (`web/components/HoldKeys.tsx`). Cards and Pictures have no list of threads, and so no ⌥⌘1–9: not on Needs you either.

## Rebuild

`DEMO_PORT=4467 node test/demo.ts`, save the screens into `src/` with `BEFORE=src/before.js` `shots.mjs` and `../app-modes/src/dump.js`, then `DEMO=http://127.0.0.1:4467 node mockups/hold-cmd/build.mjs`.
