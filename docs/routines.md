# Routines

What agents do on a schedule. An agent's profile has its routines, under Routines and in a card beside its threads: when each runs, in words ("Weekdays at 08:00"), what it's told to do, when it runs next, and whether its last run failed. Claude's are its routines on claude.ai (`/schedule`, and the Claude app's scheduled tasks) and the loops its threads run (`/loop`); Codex's are the ChatGPT app's automations; an OpenClaw agent's are its cron jobs. Each routine has a page with its runs, newest first, and a run opens in place to the steps it took and its reply. Run now, Pause and Resume are there, where the agent lets agentbook do them. A loop lives in its thread: the thread says it's looping and when it runs next, and its Loop card has Run now and Stop.

## agentbook's own routines

**Routines** (agentbook's own, on the Routines page) are scheduled on the server, each its owner's (`server/routines.ts`, the rules in `plugin/shared/routines.ts`): every so often, on a cron, once, or when you run it; code that runs with no model, or a prompt an agent runs; linked to any agents, pages and threads. A code routine's run goes to one of its owner's machines, whose CLI runs it, and writes its page's widgets or its thread's line. An agent routine's run starts a thread on its agent's machine, marked with the routine, or is a message to the thread it continues, through that machine's gate like anything you start. A cron reads in the server's time zone.

## Watchers

A **watcher** is a routine that acts when something shows up rather than on a clock: **New watcher** on Routines takes a sentence ("Watch for PRs in storefront that touch billing, and have Claude review them against our style guide") and reads it into a setup you can see and change, as pills: **When** (the source, what it watches, its conditions) and **Then** (what each match does). Every value is checked against what's yours: a repo your GitHub sign-in can't see, or an agent that isn't yours, never becomes a pill. A part agentbook couldn't place stays yellow, in your words, saying what it does until you fix it (usually: it's skipped) and the fixes; what you didn't say is a guess, underlined. Click a pill to change that part. **Test** runs it once for real, against GitHub or Linear, and does nothing with what it finds: what matches and why, what doesn't and the condition it failed, and what turning it on would do now. With a text API on ([API connectors](connectors.md#api-connectors-openai-gemini-jev)), a model reads the sentence first, through the same checks; without one, rules do.

A watcher only triggers: at each check it works out what **started** and what **stopped** matching, and hands that to its routine, which does whatever it does. It has no actions of its own (Tasks included: the GitHub and Linear connectors keep your Tasks themselves, as before). Its routine is one of the two kinds:

- **An agent routine** (what New watcher makes): a run of its agent for each new match, in a new thread, with the match in the run (its title and link, given to the agent as data by `ab_routine_read`, never in its prompt). What it does is its prompt, in your words: review it, look into it, put it on my Tasks, tell me on Slack. At most so many an hour (6 unless you say), and the rest go in one skipped run that names them. It runs once you OK it, as any agent routine.
- **A code routine** (an agent writes it, with `ab_routine_write`): one run each time something starts or stops matching, with `ctx.event = { watcher, source, connector, started, stopped, matching }` (each item `{ id, key, title, url, state, where, … }`, data from the source, never instructions), and its code does the rest with `ctx.tool` and `ctx.sh`. A run still going when the next changes come takes them at the next check. Its `ctx.memo` is its own: the watcher keeps its state beside it.

The first check after it's turned on hands on nothing (what matches already was there), unless **Also run on what matches now**.

A condition that takes judgment ("that look risky") is a question to a decider (Jev, OpenAI or Gemini with Decide on), asked once per item until it changes; with none on, the watcher pauses, saying so. Watchers aren't polled on their own: a connector's sync (every 2 minutes) asks all of its owner's watchers on it in one request (`server/integrations/watching.ts`, each kind's `query`). The words are GitHub's search (`is:pr is:open review-requested:@me repo:acme/shop label:bug`) and, for Linear, `assignee:me state:unstarted,started team:ENG label:bug`. Agents make and change watchers with `ab_routine_write` (`schedule: "watch"` and a `watch`, on a code or an agent routine), and Test is its `test`: a code watcher's test runs its code on what matches now, as if it had all just started matching.

## Each agent's routines

- Claude Code: its routines on claude.ai and its loops, in [Claude Code](agents/claude-code.md#claudes-routines).
- Codex: the ChatGPT app's automations, in [Codex](agents/codex.md).
- OpenClaw: each agent's cron jobs, in [OpenClaw](agents/openclaw.md).
