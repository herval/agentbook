# Fallbacks card (mock)

Who takes over an agent's threads when that agent is out of usage, signed out, down or stuck: an ordered list on the agent's profile, after Usage. Nothing here is built in the app. The people, threads and accounts are the demo's.

`index.html` is one file that opens with no network. **Claude's profile** has the card, working: Add fallback, click a row to change its agent, model or effort, drag the grip (or focus it and press the arrow keys) to reorder, x to remove, up to 3. **Thread at the limit** shows what the list and the switch do there: the first fallback that isn't out takes over, or, with Switch automatically off, the usage-limit box offers Continue with that one.

`?empty`, `?off` (the switch), `?edit=0`, `?add` and `?view=thread` open on a state.

- `python3 build.py` rebuilds from `mock.css`, `mock.js` and `src/`. `python3 build.py http://127.0.0.1:4871` also takes the stylesheets again from a running demo (`DEMO_PORT=4871 node test/demo.ts`).
- `src/profile.html` is Claude's About tab in the demo, its DOM as the page drew it.
- `node shoot.mjs <dir>` screenshots each state at a desktop's width and a phone's.
