# Routines

Open [Flows](flows.md) for all schedules, or an agent's profile for one agent. **External** filters the list to jobs managed by other schedulers. Open a flow to see the next start, instructions, latest results and the actions the scheduler supports. Claude Code loops stay in the original thread.

## agentbook's own routines

An agentbook routine backs a flow scheduled by the owner's page (`server/routines.ts` and `plugin/shared/routines.ts`). A schedule can be an interval, a cron in the server's time zone, a single start or manual. A watch can also supply the input. Code runs on one of the owner's machines and can update linked widgets. An agent can start a new thread or continue a linked thread. Adding steps keeps the same identity, history and schedule. See [Flows](flows.md) for multi-step runs and replacement rules.

## What needs your OK

A routine an agent writes runs without your OK while it's nothing the agent couldn't do without asking you:

- **A prompt it runs itself**, each run a new thread (in its own folder or one it named) or a message to the thread it wrote it in. A run is that agent, with the permissions it has in any thread, at most hourly. One written in a thread in Ask or Plan can only be a message to that thread: a new thread could ask less.
- **Code that reaches nothing**: no command and no tool, so it can fetch, and write its page's widgets or its thread's line.

It's on as the agent saves it, its thread says so ("Turned on “Nightly triage”: daily at 22:00."), and Pause is on its page. So is each change the agent makes to it, unless it's code whose test run fails (saving runs one): then the version that ran keeps running, and the agent is told why. The rest waits for you, asked on the agent's thread, and the version that ran keeps running until you choose:

- code that runs commands or calls tools (its reach), since a routine's code runs with none of the questions its agent would be asked, and a watcher's check that does;
- a prompt another agent runs, or into another thread;
- a change to a routine you made, and anything written after a version you turned down, until you OK one.

What you make or change yourself needs no OK. The rule is `runsUnasked` in `plugin/shared/routines.ts`; on a machine that keeps your passkeys, see [Machines](machines.md).

## When a run fails

A run of an agent's is saved as its prompt goes out. If its turn then stops on an error (the agent reached its usage or spend limit, its sign-in expired, its API stays down), the run is marked as failed, with what the agent said. A run that goes on after all, by **Retry** on its thread or with a fallback agent, counts as one that worked once that turn ends. Runs that had stopped before agentbook kept this are marked when it starts, where their thread still says why. The rule is in `server/run-ends.ts`.

## Off the feed

A routine's runs are on the feed, like any thread, and so is what they post there with `ab_feed_post`. **Post to feed**, on a routine's page, turns that off for all of its runs and their posts, the ones it had too. It works the same whichever agent runs the routine: agentbook's own agent routines (also in the form that makes one, and `feed` in `ab_routine_write`), and Hermes's and OpenClaw's cron jobs. The runs stay on the routine's page, on their agent's and in search, and a long one ending puts nothing on your bell. What a run flags for your bell still rings: `ab_update` with `notify`, and a post with `notify: "bell"` or one that failed.

Use **Hide flow posts** on a run or one of the resulting posts to take all the flow’s runs off the feed. **Show flow posts** puts them back. Both actions also appear in the thread menu in Chat.

A routine that continues a thread has the switch too, and that thread has the button. Off, the thread is off the feed from each run until you write in it.

A run shows on the feed all the same while it needs you or one of the threads it started does, once you write in one of them, and while you have one pinned. What an agent writes there isn't you writing: the prompt it starts a subthread with, or a ping. A post does while it asks you something, and once you pick a button or write under it. The setting goes to your other agentbooks. The rule is in `plugin/shared/routine-feed.ts`.

Routines with no switch: code routines, a job of OpenClaw's that writes in a conversation you had going, Claude's routines on claude.ai and Codex's automations.

## Dashboards

On a [dashboard](pages.md), a routine can keep saved widgets up to date alongside connector queries. Pick the IDs of the saved widgets the routine writes. Only one active or paused routine can keep a widget. Archive the routine before assigning a connector query to the same ID.

## New

In **Flows**, choose **New** and enter the steps directly, or choose **Describe**. Try “Every weekday at 9, have @Claude post a digest of yesterday’s changes.” Select an @ mention to refer to a specific agent, workspace or artifact. **Preview** shows which part of the request led to each step. Review the schedule, routes and permissions in the [editor](flows.md#make-a-flow) before applying.

## Watchers

Select **Watch** for events such as a pull request requesting your review. Choose a connected source and enter a search. **Test watch** checks the source and shows matches without starting runs. When a watch uses Decide, testing sends matches to the selected connector.

A watcher only triggers: at each check it works out what **started** and what **stopped** matching, and hands that to its routine, which does whatever it does. It has no actions of its own (Tasks included: the GitHub and Linear connectors keep your Tasks themselves, as before). Its routine is one of the two kinds:

- **An agent routine** (what New makes from a watching sentence): a run of its agent for each new match, in a new thread, with the match in the run (its title and link, given to the agent as data by `ab_routine_read`, never in its prompt). What it does is its prompt, in your words: review it, look into it, put it on my Tasks, tell me on Slack. At most so many an hour (6 unless you say), and the rest go in one skipped run that names them. It needs your OK when any agent routine does ([What needs your OK](#what-needs-your-ok)).
- **A code routine** (an agent writes it, with `ab_routine_write`): one run each time something starts or stops matching, with `ctx.event = { watcher, source, connector, started, stopped, matching }` (each item `{ id, key, title, url, state, where, … }`, data from the source, never instructions), and its code does the rest with `ctx.tool` and `ctx.sh`. A run still going when the next changes come takes them at the next check. Its `ctx.memo` is its own: the watcher keeps its state beside it.

The first check after it's turned on hands on nothing (what matches already was there), unless **Also run on what matches now**.

What a watcher watches is a GitHub search, a Linear filter, or a **check**: code that runs on one of your machines every so often (a minute at the least), with no model, and returns `{ matches: [{ id, title }] }` for whatever is true now (a disk under 20 GB, a site that's down, a file that showed up). It's `watch: { source: "check", query, check: { code, reach, every, machine } }`; when it runs commands or calls tools, you OK it with its routine, in the same OK, which shows its code and what it runs, and a machine that keeps your passkeys runs only the check you signed. An agent writes it: a sentence only a check can watch offers **Have an agent write a check** on New. See `design/watchers.md`.

A condition that takes judgment ("that look risky") is a question to a decider (Jev, OpenAI or Gemini with Decide on), asked once per item until it changes; with none on, the watcher pauses, saying so. Watchers aren't polled on their own: a connector's sync (every 2 minutes) asks all of its owner's watchers on it in one request (`server/integrations/watching.ts`, each kind's `query`). The words are GitHub's search (`is:pr is:open review-requested:@me repo:acme/shop label:bug`) and, for Linear, `assignee:me state:unstarted,started team:ENG label:bug`. Agents make and change watchers with `ab_routine_write` (`schedule: "watch"` and a `watch`, on a code or an agent routine, its source a connector's or a check), and Test is its `test`: a code watcher's test runs its code on what matches now, as if it had all just started matching.

## Each agent's routines

- Claude Code: its routines on claude.ai and its loops, in [Claude Code](agents/claude-code.md#claudes-routines).
- Codex: the ChatGPT app's automations, in [Codex](agents/codex.md).
- OpenClaw: each agent's cron jobs, in [OpenClaw](agents/openclaw.md).
- Hermes: its cron jobs, each profile's its own, in [Hermes](agents/hermes.md).
