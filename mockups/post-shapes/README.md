# New reply shapes (mock)

`index.html` shows nine shapes for an agent's reply, each in a real reply from the two weeks to 2026-12-13, drawn with the page's own stylesheet; names are the repo's stand-ins (tinyshop, Juno, tower) and the tax ID is made up. Screenshots: `desktop.png`, `phone.png`, and one per shape in `shapes/`. Rebuild with `python3 build.py`, reshoot with `node ../feed-posts/shoot.mjs file://$PWD/index.html $PWD/desktop.png 1440 "" 1 900` (390 for the phone).

## Why

Agents reach for two shapes beyond the verdict: a to-do on your Tasks (109 in those two weeks) and a box-and-arrow diagram (43). The rest of what they say goes in prose, and the same kinds of prose come back in every thread. Counted over the 4,120 replies with a verdict since 2026-11-29:

| Shape | What it says | Prose today |
| --- | --- | --- |
| Where it stands | how far a change got: branch, main, pushed, running, live, tried for real | 680 replies (17%) |
| Your move | steps only you can do, with what to copy and where | 234 replies, and 109 to-dos |
| Clip with cues | a recording, with the moments to check marked | 201 replies about audio or video |
| Still open | what's left, yours or the agent's once you say | 183 |
| Breakdown | one whole split into parts: disk, money, time, credits | 151 with 3+ sizes or costs |
| Calls I made | what the agent decided on its own, each with the other way | 129 |
| Wording | words that changed, old over new, and the way back | 104 |
| How it flows | how something works, as numbered steps with who does each | instead of the 43 diagrams |
| Cases | what happens in each case, the bad ones red | not counted |

## How they reach agents (built)

All nine are built, on the reply page (`web/components/thread/reply-shapes.tsx`), checked in `plugin/shared/shapes.ts`, and in the demo's barbet, pipit and tui threads. Nine new tools would crowd every agent's context, so they go three ways:

- **On `ab_verdict`, since they're about the turn:** `stands` (stops past what git shows: `[{ stop: "Live", ref: "v50", ok: true }, { stop: "Tried for real", ok: false, note: "no real sign-in yet" }]`), `calls` (`[{ what, chose, other: { label, says } }]`) and `open` (`[{ text, whose: "you" | "me", do?: { label, says } }]`). Branch, Main and Pushed come from the thread's folder's git (`plugin/cli/stands.ts`), with Commit it, Land it or Push it on the first one not reached.
- **`ab_move`:** `{ where, steps: [{ text, copy?, link? }], then, done? }`, one Done button that tells the agent. Agents are told `ab_todo` is only for what outlives the turn.
- **One `ab_shape` with a `kind`:** `flow` (`steps: [{ who, text, state?: "on" | "done" | "if", note? }]`), `cases` (`[{ when, then, tone? }]`, `fixes: [{ label, copy }]`), `parts` (`[{ label, value, note? }]`, `unit`), `wording` (`items: [{ label, from?, to }]`, `why`, `back`), `clip` (`file`, uploaded to the thread first; `cues: [{ at, text }]`). `ab_diagram` stays for what really branches; Visual mode tells agents a sequence is a `flow`.

## Taken as defaults, open to change

1. Your move shows on the reply only, not also in Needs you; its verdict `needs_you` already puts the thread there.
2. Where it stands draws only when the agent sends `stands` (`[]` for git's stops alone), not on every coding reply.
