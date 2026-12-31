# Goals and leads

The spec for starting a thread **as a goal**: a goal makes the thread the lead of the group or task it's in, on the agent's own `/goal`. Being a lead and the access level are two settings: Start as a goal, in the menu on Start, starts Access on Admin, and Access can be turned down to keep the approvals. Steps 1 to 4 are built ([`design/goals.md`](../../design/goals.md) says how), and the page shows them as they are. It takes the place of a first mock, where a lead was a thread on Admin.

`node mockups/goals/build.mjs <out-dir>` makes the page as a folder that stands alone.

| File | What's in it |
| --- | --- |
| `page.html` | the words, with a place for each drawing (`data-fig`) and list (`data-list`) |
| `figs.js` | the drawings, with the app's own markup and classes |
| `data.js` | the example goal, every state of the bar, a lead's powers, the measured rounds and real runs, each agent's `/goal`, the steps, the decisions |
| `spec.css` | the page around the drawings, and what the app doesn't have: the ways to start that were left out |

## What was tried, 29 December 2026

| | Claude Code 2.1.358 | Codex 0.180.0 |
| --- | --- | --- |
| Left waiting for another worker | 15 rounds in 60 s, then Claude Code cut the loop | a round every 6 s, until the try paused the goal |
| Put to sleep | 1 round, with a Stop hook that answers `{"continue": false}` | 1 round, with `thread/goal/set` `status: "paused"` during the turn |
| Woken | any message; met one round later | `turn/start` with the news, then `status: "active"`; met three rounds later |
| Trap | waiting rules written into the goal make the checker call it met | the pause has to land before the turn ends |

Hermes 1.0.8 took `/goal` over ACP: the first round follows by itself seconds later, `/goal wait <pid> <why>` holds it, `/goal unwait` lets it go, and a message steered into a round pauses the goal. OpenClaw, Grok Build and Antigravity were read in their docs only, until 31 December: they go on agentbook's own loop now ([design/goals.md](../../design/goals.md#or-agentbooks)).

Then all three led a goal at once, each in a group on Auto, with the build of steps 1 to 3: Codex was done after 60 seconds, Claude Code after 91, Hermes after 123, with one plan to OK each.

On 30 December all three led one with work for a later day and for two people, with the build of step 4. Each booked the work, slept until the day (moved to today by hand), started a thread on the task, ticked the task off and slept until the people were done. Claude Code met the goal after 9 rounds and Hermes after 6. Codex booked another rewrite for the next day and went back to sleep, since the goal asked for a later day and that one had been today.
