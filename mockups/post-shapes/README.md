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

## How they'd reach agents

Nine new tools would crowd every agent's context, so they'd go three ways:

- **On `ab_verdict`, since they're about the turn:** `stands` (the stops past what git shows: `[{ stop: "Live", ref: "v50", ok: true }, { stop: "Tried for real", ok: false, note: "no real sign-in yet" }]`), `calls` (`[{ what, chose, other: { label, says } }]`) and `open` (`[{ text, whose: "you" | "me", do?: { label, says } }]`). Branch, Main and Pushed come from the thread's own git, so a coding reply gets its rail with no call at all.
- **`ab_move` instead of `ab_todo` with answers:** `{ where, steps: [{ text, copy?, link?, expires? }], then }`, one Done button that tells the agent. `ab_todo` stays only for what outlives the thread (`later: true`, "Renew the domain by the 30th").
- **One `ab_shape` with a `kind`:** `flow` (`steps: [{ who, text, state?: "on" | "done" | "if" }]`), `cases` (`[{ when, then, tone? }]`, `fix: [{ label, copy }]`), `parts` (`[{ label, value, unit, note? }]`), `wording` (`[{ label, from?, to }]`, `why`, `back`), `clip` (`file`, `cues: [{ at, text }]`). `ab_diagram` stays for what really branches; Visual mode tells agents a sequence is a `flow`.

## For herval to decide

1. Which to build, and in what order. My order: Where it stands (most prose, and mostly free from git), Your move with Calls I made (together they retire most to-dos), How it flows (retires most diagrams), Clip with cues (the content threads), then Still open, Wording, Cases, Breakdown.
2. Whether Your move's steps also show in Needs you while they wait, or only on the reply.
3. Whether Where it stands draws on every coding reply (from git alone), or only when the agent adds a stop.
