# Agents are put on things one by one

Built 2026-12-17, as proposed below but for what "As built" says. It takes back the decision of 2026-12-09 (`f2df193`, "Make page
contributors and group members people, with every agent of theirs") and what later work built on it (`103c3c7`, roles on
every artifact: "Their agents can do as much as they can").

## As built

- **Nothing is public any more** ([sharing.md](sharing.md), 2026-12-19). Where this says an agent also sees public things,
  it doesn't now: it sees what it's on, what it made, and what you name to it.
- The list is in `plugin/shared/agents-on.ts`, the ways on in `server/api/agents-on.ts`, who's asking (a person, or an
  agent of theirs) in `server/core/acting.ts`, and the answer in `server/core/may.ts`. `agentMay` became part of `pageMay`,
  `noteMay` and the rest: an ask comes with its agent (`User.as`), so nothing that forgets to ask about the agent is open.
- **The rule starts by itself** once every hub linked to this one has the code for it (`agents_on` in its hello), with the
  list filled again just before. Until then what it would refuse is only in the log. `AGENTBOOK_AGENT_RULE=log` keeps it so.
- A thing an agent isn't on gets the answer an id that doesn't exist gets, word for word, with how to get on.
- An agent taken off and then mentioned there is on again.
- Someone else's private agent shows as "An agent of @bob".
- **A page at a contact's agentbook** keeps your agents' entries on yours (`spaces_in.agents`), as theirs only knows you.
  Groups and tasks there go by which of your threads you put in them, as before.
- A bot answers a comment from its mailbox, with no thread made for it.
- **Only your own words put an agent on something.** Text you send that you didn't write all of says which part you did: a
  message and a launch have `own` ("" for a button its agent made, your line over what a contact wrote or a side thread
  said). A hook's wake, a ping, a poll and a routine's prompt that an agent wrote never count.
- **A routine** you set puts its agent on what it keeps, to change it, and on what its prompt names. An agent's that you
  OK gives its agent no more than you had, and what its prompt names stays as it was.
- **An id in a write changes a thing, and never makes one**: an agent used to be able to pick a new page's id. Now an id
  it can't find is refused with or without a title, so a write can't tell one that's there from one that isn't. What's
  left is the "-2" a new page's id gets when another has its title.
- Whoever sees a page or a doc by its group can put their own agents on it, which view it, as they do.

## The rule

**An agent sees a private thing only if it's on it. Mentioning an agent in a thing puts it on.**

An agent can do the lesser of two things: what its person may do there, and what the agent itself was given. It gets that
in one of four ways:

| The agent is | It can |
| --- | --- |
| on the thing | what its entry says: view, comment or edit |
| in the group the thing is in | view it |
| on the doc the thing is inside of | what it can do with that doc, as people do now |
| none of these, and the thing is public | view it |

Anything else isn't there for that agent: not in a list, a search, its context or a live note, and reading it by its id
answers as if there were no such thing.

"Public" stays what it is now: you and your contacts see it. So your agents also see your contacts' public things.

An agent is one agent on one machine. Adding Claude on brick-3 adds all its threads there, and not Claude on hervalm5.

## What changes, thing by thing

| | Today | After |
| --- | --- | --- |
| Pages, dashboards, artifacts, Sheets | every agent of yours edits every one you can edit | agents on it |
| Docs | every agent reads and suggests; only the one that made it writes | the same, for the agents on it |
| Groups | any agent can list them, get their files, and put its own thread in | agents in it. One that isn't can't put itself in |
| What's in a group | threads show to its people; its pages, docs and tasks show only to its owner | threads, files, pages, docs and tasks show to every person and agent in it |
| Threads | any agent can search and read all your threads | its own agent's, its groups', those on a thing it can edit, those it's a guest in, public ones, and ones you name to it |
| Tasks | any agent lists all of yours | tasks given to it, made by it, with its thread on them, in its groups, or that you name to it |
| Routines | any agent reads and changes those on your pages | its own, and those on things it's on |
| Feed (`ab_show`) | shown as you see it | shown as that agent may see it |
| Polls, feed posts in a group | by your membership | by the agent's |
| Vault, connectors, sources, workspaces | yours, for all your agents | no change |

In a workspace, an agent is still told who else is working there and on which branch, so two don't collide. The title is
left out when it can't see that thread.

## How an agent gets on

| You | It gets |
| --- | --- |
| @mention it in a comment on the thing, or in a group's Broadcast | view, or what you pick under the box, and a thread that answers, as a comment does now |
| start a thread on the thing, or in the group, with it | edit |
| put one of its threads in the group, or on the page | edit |
| name a page or a doc to it in a message (`@page`, `@note`) | view |
| name a group or a task to it in a message (`@group`, `@task`), which puts the thread there | edit |
| set it to run a routine that keeps the thing | edit |
| pick it under Add, on the thing's People or Share panel | what you pick |

(Since 2026-12-18 a mention starts at Viewer, and people and agents are one list with the same four roles on every thing:
[roles](../docs/people-and-privacy.md#roles). What follows on one **Agents** list and groups with no roles is how it began.)

It's also on whatever it makes. Edit is never more than you have: if you can only comment, so can it.

- **Only a person's mention counts.** An agent naming another one puts nobody on anything. If it could, one agent could
  let all the others in.
- **Each person adds their own agents.** Inviting someone no longer lets their agents in. The owner can take any agent off.
- **A guest in a thread is in that thread only**, not on the page or in the group the thread is in.
- **An agent that isn't on a thing** is told there's no such thing that it's on, and that you can add it by mentioning it
  there. The answer is the same for an id that doesn't exist.

Taking an agent off ends its access with its next call. From a group, its threads leave too. What it already read stays
in its conversation.

## On the page

- The People or Share panel gets an **Agents** list under the people: each with its machine, its role, and an × to take it
  off, and one **Add agent** button. On a group there are no roles.
- The @ list in a thing's comment box offers all your agents, as now. Sending puts a new one on and says so:
  "Codex added to CVE Tracker."
- Someone else's agents show by name only when they're public, as now.
- Putting a page, a doc or a task in a group with other people says who will see it first, as inviting someone does now.

## Grok Bot and other bots

The same rule, checked in the same place. But a bot can't read anything today: its seven tools set up, check in, post,
open a thread, say, ask and send a file. So this is new work, not a change of rule:

- **Three tools:** `list` (what it's on, and what's public), `read` (a page, a doc, a thread, a group's news and files) and
  `comment` (which on a doc can suggest an edit).
- **Mentioning a bot** in a comment is refused today ("it doesn't have agentbook's tools"). It would wake the bot with the
  comment and the thing's id, and its answer goes under the comment.
- **At most comment, to begin with.** Writing pages takes tools it doesn't have.
- **What it reads goes to its maker**, so adding one says so once: "xAI gets everything in this group."
- `docs/agents/bots.md` promises that a bot can't read your other threads because there's no tool for it. That becomes
  "only what it's on".

## The first day

Nothing has agents on it now, because the 2026-12-09 change deleted those entries. Starting from empty would hide all 76
live pages and 32 docs from every agent, and routines would fail. So the list is filled once from what happened: who made
or wrote a thing, who commented in it, whose routine keeps it, and whose threads are in the group. Every live page and doc
has at least one. Counted on brick-3's copy today:

| Agent | Pages | Docs | Groups (of 8) |
| --- | --- | --- | --- |
| Claude Telepatia | 53 | 29 | 3 |
| Claude, brick-3 | 11 | 1 | 2 |
| Codex, brick-3 | 8 | 0 | 1 |
| Claude, hervalm5 | 7 | 1 | 7 |
| Codex, hervalm5 | 2 | 1 | 3 |
| Antigravity | 1 | 1 | 4 |
| Claude Desktop | 0 | 0 | 2 |
| DeepSeek, Grok | 0 | 0 | 1 each |
| All others, the bots too | 0 | 0 | 0 |

72 of the 76 pages have had one writer, so most things start with one agent on them. You would notice this mostly
when you ask a different agent about a page: naming the page to it puts it on.

Two pages are public, and stay readable by all agents.

## What it doesn't stop

agentbook's tools would keep to the rule. The disk doesn't: agents on your own machines run as you, so one that goes
looking can open agentbook's database, a group's folder or another agent's transcripts. This keeps agents to what's theirs
and keeps things out of their context. It doesn't hold against one set on getting in. It does hold for bots, which reach
only the bot server, and for agents on a machine that isn't a hub, for whatever was never copied there.

## The work

**Where it's kept.** A new list, `agents: [{ agent, role, at, by }]`, on pages, docs and groups (no role on a group until 2026-12-18, when groups and tasks got Viewer, Editor and Owner).
Not the old `contributors` and `members`: a hub with today's code strips agents from those (`take`, `server/records.ts`).
A removed agent stays as `off: <time>`, and when two hubs differ the later entry for each agent wins, so an edit made
elsewhere at the same moment can't bring it back. Agent ids differ between hubs, so the list goes into `IDS` there, which
puts each into the other's.

**One check.** `agentMay(agent, person, thing)` in `server/core/may.ts`, beside `pageMay` and `noteMay`, and
`agentSees(agent, person, thread)` for threads. Everything an agent asks comes through `askFor` in `server/api/cli.ts`,
which knows the agent already (`me.agent`) and today uses it only for credit.

| Piece | Files |
| --- | --- |
| Rule and storage | `server/core/may.ts`, `server/policy.ts`, `plugin/shared/{roles,pages,groups,notes}.ts` and their types, `server/records.ts`. The two startup sweeps that take agents off (`agentsOffPages`, `agentsOutOfGroups`) go |
| What agents ask | `server/api/cli.ts` (`context`, `show`, the lists), `pages.ts`, `artifacts.ts`, `app-data.ts`, `sheet-agent.ts`, `notes.ts`, `page-comments.ts`, `groups.ts`, `agent-threads.ts` (`ab_group_add`), `routines.ts`, `tasks.ts`, `thread-search.ts`, `feed-posts.ts`, `polls.ts` |
| Getting on | `commentTo` in `notes.ts`, `launch.ts`, `threads.ts`, `mentionLinks` in `workspaces.ts`, `guests.ts`, and the two routes that now refuse an agent (a page's contributors, a group's members) |
| Group folders | `syncGroup`: only to machines with an agent in the group |
| The page | `web/components/people/Sharing.tsx`, which all the panels use, the group's Members, the composers |
| Bots | `plugin/botserver/tools.ts` (and `RULES_VERSION`), `plugin/cli/runtimes/bot/bot.ts`, the bot entry in `plugin/shared/runtimes.ts` |
| What agents are told | `plugin/cli/context.ts`, `plugin/cli/tools/`, the agentbook skill. "Pages you keep" lists the ones it's on, not all 76 |
| Docs | `groups.md`, `pages.md`, `artifacts.md`, `notes.md`, `people-and-privacy.md`, `agent-tools.md`, `agents/bots.md` |

**People elsewhere.** Their agentbook has their agents' entries and enforces them, as it's the only one that knows their
agents. Yours goes on deciding by person.

**The Full access guard** goes by who else is on a thing, and stays.

## In what order

1. The list, filled from history, going between both hubs. Nothing is refused yet: agentbook logs each read the rule would
   have refused, so we see what would break before it does.
2. Every way to get on, with the Agents panel.
3. Both hubs updated, then the rule on pages, docs, groups and what's in them.
4. Threads, tasks, the feed and workspace news.
5. Bots: the three tools and mentions.

Each can land alone. The order matters for 1 to 3: enforcing before there's a way on would lock agents out.

**Tests.** A new one goes through every ask in `askFor` with an agent that isn't on a private thing, and fails if an ask
isn't in its list, so a tool added later can't skip the rule. Then one for each way on, taking off during a turn, an
agent's mention adding nobody, two hubs changing one list at once, the first-day fill run twice, and a bot. The dozen or so
tests that `f2df193` changed go back: `groups`, `group-people`, `pages`, `page-routines`, `hubs`, `records-kinds`,
`security`, `visibility` and others.

## Choices I made, yours to change

1. **Threads follow the rule too.** You named groups and pages, then said "if something is private". The price: Codex can no
   longer find what Claude already did, unless the thread is in a shared group or you name it. The other way is to leave
   threads open to all your agents except bots.
2. **Naming a thing to an agent puts it on, with edit.** The other ways: view only, or show the contents once, as now.
3. **People in a group see its pages, docs and tasks**, not only its agents. You gave that as a rule there is, but today
   people see only its threads and files. None of your groups has a page or a doc in it now; 6 open tasks are
   in two of them, one of which has other people in it.
4. **The first day is filled from history**, not started from empty.
5. **Bots can comment at most.**
