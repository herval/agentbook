# Watchers: a question that triggers a routine

A watcher asks GitHub or Linear the same question every couple of minutes and, each time, works out what **started** matching and what **stopped**. That's all it does. What happens next is its routine's: an agent routine starts a run for each new match, and a code routine runs its code with both lists. A watcher has no actions of its own, so there's no "add to Tasks" watcher, no "notify" watcher, and no list of things a watcher can do that grows one function at a time. Anything a routine can do, a watcher can trigger.

**Tasks stays with the connectors (decided December 11, 2026).** The GitHub and Linear connectors keep your Tasks in step themselves, as they did before watchers: Linear's states and teams, GitHub's "Issues assigned to you" and "Pull requests waiting for your review", each workspace's "sync issues", and the connector's agent, workspace and "close it there". Watchers don't replace those settings. A watcher that should put something on Tasks says so in its routine: an agent told "put it on my Tasks", or code that does it.

## What it hands on

Each check compares what matches now with what matched at the last check:

- **started**: what matches now and didn't before.
- **stopped**: what matched before and doesn't now (closed, merged, reviewed, relabeled, or changed so its files condition fails).

Each item is `{ id, source, connector, key, title, url, state, state_type, where, updated, at }`: `key` is `acme/shop#11` or `ENG-1`, `where` its repo or team. It's data from the source, written by whoever wrote the PR or issue, and never instructions.

The first check after a watcher is turned on (or a new version of it is) hands on nothing, since what matches already was there before it, unless it's told to (`also_now`). A watcher keeps what matched at its last check, at most 100 items, in its routine's memo under its own key (`watcher`), apart from what a code routine keeps.

## Its routine

A watcher is a routine with `schedule: { kind: "watch" }` and a `watch` on its version:

```json
{ "source": "github", "connector": "github", "query": "is:pr is:open repo:acme/storefront", "filter": { "files": ["billing/"] }, "ask": null, "most_an_hour": 6, "also_now": false }
```

Either kind of routine can have one.

- **An agent routine** starts a run for each item that started matching, in a new thread, with its prompt. The match isn't in the prompt: the run reads it with `ab_routine_read`, as data. At most `most_an_hour` runs an hour (6 unless you say); the rest go in one skipped run that names them, so a query that suddenly matches more can't start more. What stopped matching starts nothing. This is what New watcher makes.
- **A code routine** runs once per check that changed anything, with `ctx.event = { watcher, source, connector, started, stopped, matching }`, and does what its code says with `ctx.tool` and `ctx.sh`: put it on Tasks, post it to a channel, close something, keep a count. Agents write these with `ab_routine_write`, and you OK them as any code routine. If the last run is still going, these changes wait for the next check rather than being lost.

Either way the run is an ordinary run of the routine (`why: "watch"`), with its OK, its machine and its history.

## What a watcher looks for

Each source takes the question in its own words, with presets for the common ones.

| Source | The question | Presets |
|-|-|-|
| GitHub | A GitHub search, as typed on github.com: `is:pr is:open review-requested:@me` | PRs waiting for my review, PRs that mention me, PRs I opened, Issues assigned to me, Every open issue in a repo |
| Linear | Assigned to (me, or anyone), states, teams, labels | Assigned to me, Todo or In progress |
| An MCP connector | A read tool and its arguments: Gmail's `search_threads` with `is:starred` | Per known server (`design/mcp-connectors.md`) |

Nobody has to type these. You write a sentence and agentbook turns it into them (Making one, below). A condition's pill shows the query it made, and you can edit it there. A GitHub search is the whole language: `repo:`, `org:`, `label:`, `-author:dependabot[bot]` all work, so nothing needs a field of its own.

**No decider needed.** The query and its filter decide on their own, so a watcher works with no decide API connected (Jev, OpenAI or Gemini's `decide`, `design/api-connectors.md`). That's every preset above. A question, which a decider answers, is an optional extra: "PRs in storefront that look risky" is a search plus a question. With no decider switched on, the part of your sentence that needs judging turns yellow (below). Once you drop it, the watcher saves and runs without it. A watcher whose question's decider is later switched off or disconnected pauses and says why on its row. It never treats everything as a match, and it never drops everything.

## Making one: say it in one sentence

You don't fill in a form. You write what you want in one sentence, "watch for this and do that". agentbook turns it into the setup, and shows each part it worked out as a pill you can tap to change.

> Watch for PRs in storefront that touch billing, and have Claude on brick review them against our style guide

becomes:

```
WATCH            [GitHub] for [open PRs] in [acme/storefront]
                 that [change files under billing/]
                 checked [every 2 minutes]

ON EACH NEW ONE  [Claude] on [brick] in [storefront]
                 with [Opus 5.5] [asks before edits]
                 Review [the PR] against [Style guide], and post what you found as a comment on the PR.
                 [a new thread for each] [at most 6 an hour]

                                                        [Test]  [Turn it on]
```

The pills are the whole setup:

- **When:** the source and its connector, the conditions, and how often it's checked.
- **Then:** which agent, on which machine, in which workspace, with which model and permissions; its prompt; one thread per match or one for all; and the hourly limit.

Each kind of pill has its own color. The source is blue, conditions are purple, who and where are green, and settings are grey.

**Tapping a pill lists only what would work.** The machine pill lists your machines and greys out the ones that are offline or don't have the repo. It also offers "Whichever is free" among the ones that do. A condition pill shows the GitHub search it makes, and you can edit it. The prompt stays text, with its references as pills inside it, like the PR or a note.

**Empty, the box shows the presets as examples:** "PRs waiting for my review", "Issues assigned to me", "Starred emails". Tapping one fills in its sentence, so a preset and a sentence you write go through the same steps.

**Editing the sentence reads it again**, but keeps what you changed by hand. A pill you picked stays picked unless the part of the sentence it came from is gone.

### Who reads the sentence

Reading the sentence never needs a model, and checking never uses one.

- Rules read it first (`server/watch-reader.ts`): the sources agentbook can watch, the conditions a GitHub search or Linear's filter can say, and a Then of "have <agent> [on <machine>] <do something>", or only what to do, for an agent it picks (a guess). What they can't place stays yellow.
- If a text API is on (OpenAI or Gemini), it rewrites the sentence into plain when and then words first, and the rules read those. Its answer goes through the same checks, and anything it gets wrong falls back to the rules.
- As built, there's no one-shot run of your default agent: it would take a machine that's online and seconds per read, and the rules cover what a watcher can do today. It can come back once sources outgrow them.

Either way, checking uses no model unless the watcher has a question (No decider needed, above).

The reader gets a catalog of what's yours:

- your connectors, and what each can be asked
- your machines, and which repos and workspaces each one has
- your agents, with their models and permission modes
- your workspaces and notes
- whether a decider is connected

It answers with the routine, plus the parts it couldn't place. agentbook checks every value against the catalog before showing it. A repo your GitHub sign-in can't see, or a machine that isn't yours, turns yellow instead of becoming a pill. Nothing the reader answers runs until you press Turn it on.

The routine keeps your sentence (`said`), along with which parts were guessed and which are still open. Where an agent routine already has a field, this uses that field.

```json
{
  "kind": "agent",
  "said": "Watch for PRs in storefront that touch billing, and have Claude on brick review them against our style guide",
  "schedule": { "kind": "watch" },
  "watch": { "source": "github", "query": "is:pr is:open repo:acme/storefront", "filter": { "files": "billing/" }, "ask": null },
  "agent": { "who": "claude", "machine": "brick", "workspace": "storefront", "model": "opus-5.5", "permissions": "ask",
             "prompt": "Review it against [[Style guide]], and post what you found as a comment on the PR.",
             "thread": "each", "most_an_hour": 6 },
  "guessed": ["schedule", "agent.model", "agent.permissions", "agent.thread", "agent.most_an_hour"],
  "unsure": []
}
```

The files condition is a filter, not part of the search. It costs one request for each new PR, not one for each check.

### When part of it doesn't parse

Every part of the sentence ends up as a pill, a guess, or yellow. Nothing you wrote is dropped quietly.

**Yellow** marks a part agentbook couldn't place. It stays in your words, with a line saying why and the fixes under it:

| Why | Example | Fixes |
|-|-|-|
| More than one thing matches | "storefront", with acme/storefront and acme/storefront-v1 | One button for each |
| It needs a decider | "look risky" | Connect one, or Drop it |
| Nothing can watch for it | "when I'm in a meeting", with no calendar connected | Connect one that can, or Drop it |
| It isn't understood | anything else | Rephrase, or Drop it |

**A guess fills in what you didn't say:** which machine, which model, how often, the hourly limit. It has a dashed outline and a line of why, like "You didn't say where, so it picked brick, the machine you use most for storefront." A guess doesn't block anything, and tapping one makes it yours.

**Yellow doesn't block (decided December 11, 2026).** Test runs with yellow parts, and you can turn the watcher on with them. It then runs on what's placed, and each yellow part does the plainest thing it can until you answer it:

| Yellow part | What it does until you answer it |
|-|-|
| More than one thing matches | Uses all of them. "storefront" watches both repos. |
| A condition that needs a decider, can't be watched, or isn't understood | It's skipped. In an "and" that matches more, and in an "or" ("touch billing or look risky") it matches less. Test shows which. |

Two cases still wait:

- **The source itself is yellow.** With no source, there's nothing to check, so Test and Turn it on stay off.
- **What to do, or who does it, is yellow.** A run would have no prompt, or nobody to go to, so Turn it on stays off.

Turning a watcher on with yellow parts asks once, and lists what each part will do instead: "Turn it on with 2 parts unanswered? It will watch both storefront repos, and it won't check for 'look risky'." While yellow parts are left, the watcher's row is yellow too ("Running without 2 parts"). An agent watcher keeps its hourly limit, so a match that grew wider still can't start more runs than the limit allows.

**If nothing parses,** agentbook keeps the sentence and says it couldn't make a watcher from it. It lists what your connectors can watch and offers the presets.

### Test

Test runs the watcher once, for real, and does nothing with the result. It asks the source with your sign-in, applies the conditions, and shows what it found: "Pulled 23 open PRs from acme/storefront in 1.4s. 2 match."

- Each match says why it matched, like "changes billing/tax.ts".
- Each item that doesn't match is greyed, with the first condition it failed, like "no files under billing/". The first few are listed and the rest are counted.

Nothing runs. No agent starts and nothing is marked as seen, so the first real check still sees everything as new. If the watcher has a question, Test asks the decider about at most 10 items, since each one costs, and says so. An error goes on the pill that caused it. If GitHub refuses `repo:acme/storfront`, that pill turns yellow with GitHub's message. With yellow parts, Test runs as the watcher would, and the result says what it did with them: "5 match, across both storefront repos, without checking 'look risky'."

Under the result, Test says what turning the watcher on would do right now:

- **An agent routine:** it starts a run only for what shows up after you turn it on. "Also run it on the 2 that match now" is there, and off by default.
- **A code routine:** its code runs each time something starts or stops matching. An agent's test of one runs the code once on what matches now, as if it had all just started matching.

## Checking, and GitHub's limits

Watchers don't add a timer. A connector already checks every 2 minutes (its `every`). That check now asks the questions of every watcher on it, in one request where the source allows: GitHub's searches go as aliased fields of one GraphQL query, as the connector's own `pull` does with its two. Ten watchers on one GitHub connector are still one request every 2 minutes.

Nothing polls for a watcher's sake: the poll is the one that already runs, asked more questions.

GitHub limits search to 30 requests a minute, and GraphQL by query cost. One request per connector per 2 minutes stays far below both. A watcher whose query GitHub refuses (a typo in `repo:`) shows GitHub's error on the watcher and doesn't hold up the others.

## What you see

- **Routines**: watchers list with the rest. The row says *Watching GitHub · starts a run for each new match* (or *runs its code when matches change*), or why it's paused or stuck.
- **A watcher's page**: your sentence over its pills, how its last check went ("Checked 2 minutes ago: 3 matches"), what started matching lately, and its runs.
- **Connectors**: unchanged. Their Tasks settings stay where they were.

## What gets built

1. **Queries.** `query(conf, asks)` on the GitHub and Linear kinds, every watcher on a connector asked in one request, beside the connector's own `pull`.
2. **The trigger.** `server/integrations/watching.ts`: each check's started and stopped, the decider's answers kept per item, pausing with no decider, and handing on to the routine (`api/routines.ts`, `watchRun`).
3. **The code routine's event.** `ctx.event` through `page_routine.run`, its memo kept apart from the watcher's.
4. **New watcher.** The sentence, the reader and its catalog, pills, yellow parts and guesses, Test, and the routine row and page.
5. **MCP sources,** once MCP connectors exist (`design/mcp-connectors.md`).

Tests (`test/watchers.ts`, `test/watchers-ui.ts`), against the fake GitHub and Linear servers:

- A watcher's first check hands on nothing; then what starts matching is handed on once, and what stops matching too.
- A code routine still busy with the last changes gets these at the next check; its own memo and the watcher's stay apart.
- An agent watcher starts a run per new match, which knows its match, and puts nothing on Tasks itself.
- A code watcher an agent wrote runs with what started and stopped, and its test runs its code on what matches now.
- Linear's watchers are asked as one `AgentbookWatch` request; the connector still keeps Linear issues on Tasks.
- With no decider on, a watcher with a question pauses and says why.
- A sentence naming a repo the sign-in can't see shows that part yellow, not as a pill; with nothing to do, Turn it on stays off.
