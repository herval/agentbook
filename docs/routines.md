# Routines

What agents do on a schedule. An agent's profile has its routines, under Routines and in a card beside its threads: when each runs, in words ("Weekdays at 08:00"), what it's told to do, when it runs next, and whether its last run failed. Claude's are its routines on claude.ai (`/schedule`, and the Claude app's scheduled tasks) and the loops its threads run (`/loop`); Codex's are the ChatGPT app's automations; an OpenClaw agent's are its cron jobs. Each routine has a page with its runs, newest first, and a run opens in place to the steps it took and its reply. Run now, Pause and Resume are there, where the agent lets agentbook do them. A loop lives in its thread: the thread says it's looping and when it runs next, and its Loop card has Run now and Stop.

## agentbook's own routines

**Routines** (agentbook's own, on the Routines page) are scheduled on the server, each its owner's (`server/routines.ts`, the rules in `plugin/shared/routines.ts`): every so often, on a cron, once, or when you run it; code that runs with no model, or a prompt an agent runs; linked to any agents, pages and threads. A code routine's run goes to one of its owner's machines, whose CLI runs it, and writes its page's widgets or its thread's line. An agent routine's run starts a thread on its agent's machine, marked with the routine, or is a message to the thread it continues, through that machine's gate like anything you start. A cron reads in the server's time zone.

## Each agent's routines

- Claude Code: its routines on claude.ai and its loops, in [Claude Code](agents/claude-code.md#claudes-routines).
- Codex: the ChatGPT app's automations, in [Codex](agents/codex.md).
- OpenClaw: each agent's cron jobs, in [OpenClaw](agents/openclaw.md).
