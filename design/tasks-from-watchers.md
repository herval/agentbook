# Tasks from watchers: a connector only signs in

Today a connector does two jobs: it signs you in to Linear or GitHub, and it decides what goes on Tasks. The second job is spread over settings that grew one at a time: Linear's states and teams, GitHub's two switches ("Issues assigned to you", "Pull requests waiting for your review"), each workspace's "sync issues" for its repo, and the connector's own agent, workspace and "close it there" settings.

This moves the second job to watchers (robin 9's watchers plan). A connector becomes a sign-in and what that sign-in can reach. A watcher says what to look for and what to do with it, and **Add to Tasks** is one of the things it can do. "Pull requests waiting for my review" stops being a switch on the GitHub card and becomes a watcher. So do "Linear issues assigned to me, Todo or In progress", "PRs that mention me", and "every open issue in agentbook/agentbook".

## Two ways of watching

A watcher asks a source the same question every few minutes. What it does with the answer depends on what it's for.

- **Each new one.** An email, a comment, a mention. Each item counts once, when it first shows up, and what happens to it later doesn't matter. This is robin 9's shape: a match starts an agent run.
- **While it matches.** PRs waiting for your review, issues assigned to you. What matters is the set: an item enters when it starts matching and leaves when it stops. A PR waiting for your review stops waiting when you review it, or when it merges, and its task should go with it.

Both come from the same query. "Each new one" acts on what entered since the last check. "While it matches" acts on what entered and on what left. Add to Tasks is always "while it matches", since that's what keeps Tasks true, and starting an agent is "each new one" unless you say otherwise.

## What a watcher looks for

Each source takes the question in its own words, with presets for the common ones.

| Source | The question | Presets |
|-|-|-|
| GitHub | A GitHub search, as typed on github.com: `is:pr is:open review-requested:@me` | PRs waiting for my review, PRs that mention me, PRs I opened, Issues assigned to me, Every open issue in a repo |
| Linear | Assigned to (me, or anyone), states, teams, labels | Assigned to me, Todo or In progress |
| An MCP connector | A read tool and its arguments: Gmail's `search_threads` with `is:starred` | Per known server (`design/mcp-connectors.md`) |

Nobody has to type these. You write a sentence and agentbook turns it into them (Making one, below). A condition's pill shows the query it made, and you can edit it there. A GitHub search is the whole language: `repo:`, `org:`, `label:`, `-author:dependabot[bot]` all work, so nothing needs a field of its own.

**No decider needed.** The query and robin 9's filter decide on their own, so a watcher works with no decide API connected (Jev, OpenAI or Gemini's `decide`, `design/api-connectors.md`). That's every preset above. A question, which a decider answers, is an optional extra on either way of watching: "PRs in storefront that look risky" is a search plus a question. With no decider switched on, the part of your sentence that needs judging turns yellow (below). Once you drop it, the watcher saves and runs without it. A watcher whose question's decider is later switched off or disconnected pauses and says why on its row. It never treats everything as a match, and it never drops everything.

## What it does

A watcher's Then is one of two things.

- **Add to Tasks.** Each item becomes a task while it matches. Its options are the ones the connector has today, moved here: which workspace it goes in (a fixed one, or "the repo's workspace", which is what GitHub does now), which agent it's handed to, and whether ticking the task closes the issue there.
- **Start an agent.** robin 9's run, with its prompt, its OK and its limits.

For both, make two watchers with the same query. Checking them costs one request, since watchers on one connector are checked together (below).

In robin 9's terms, a watcher is a routine with `schedule: { kind: "watch" }`. Add to Tasks is a new routine kind, `tasks`, beside `agent` and `code`. It has no prompt and no model, and it runs on the server:

```json
{
  "kind": "tasks",
  "name": "PRs waiting for my review",
  "schedule": { "kind": "watch" },
  "watch": { "source": "github", "query": "is:pr is:open review-requested:@me archived:false", "ask": null },
  "tasks": { "workspace": "repo", "agent": null, "close": false }
}
```

A watcher you make yourself needs no OK. One an agent writes waits for your OK, as robin 9's do, since it changes what's on your Tasks.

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
- **Then, for Add to Tasks:** which workspace, which agent it's handed to, and whether ticking it closes the item there.
- **Then, for an agent:** which agent, on which machine, in which workspace, with which model and permissions; its prompt; one thread per match or one for all; and the hourly limit.

Each kind of pill has its own color. The source is blue, conditions are purple, who and where are green, and settings are grey.

**Tapping a pill lists only what would work.** The machine pill lists your machines and greys out the ones that are offline or don't have the repo. It also offers "Whichever is free" among the ones that do. A condition pill shows the GitHub search it makes, and you can edit it. The prompt stays text, with its references as pills inside it, like the PR or a note.

**Empty, the box shows the presets as examples:** "PRs waiting for my review", "Issues assigned to me", "Starred emails". Tapping one fills in its sentence, so a preset and a sentence you write go through the same steps.

**Editing the sentence reads it again**, but keeps what you changed by hand. A pill you picked stays picked unless the part of the sentence it came from is gone.

### Who reads the sentence

Reading the sentence never needs a model, and checking never uses one.

- Rules read it first (`server/watch-reader.ts`): the sources agentbook can watch, the conditions a GitHub search or Linear's filter can say, and a Then of "put them on Tasks" or "have <agent> [on <machine>] <do something>". What they can't place stays yellow.
- If a text API is on (OpenAI or Gemini), it rewrites the sentence into plain when and then words first, and the rules read those. Its answer goes through the same checks, and anything it gets wrong falls back to the rules.
- As built, there's no one-shot run of your default agent: it would take a machine that's online and seconds per read, and the rules cover what a watcher can do today. It can come back once sources outgrow them.

Either way, the watcher itself uses no model unless it has a question (No decider needed, above).

The reader gets a catalog of what's yours:

- your connectors, and what each can be asked
- your machines, and which repos and workspaces each one has
- your agents, with their models and permission modes
- your workspaces and notes
- whether a decider is connected

It answers with the routine, plus the parts it couldn't place. agentbook checks every value against the catalog before showing it. A repo your GitHub sign-in can't see, or a machine that isn't yours, turns yellow instead of becoming a pill. Nothing the reader answers runs until you press Turn it on.

The routine keeps your sentence (`said`), along with which parts were guessed and which are still open. Where robin 9's agent routine already has a field, this uses that field.

```json
{
  "kind": "agent",
  "said": "Watch for PRs in storefront that touch billing, and have Claude on brick review them against our style guide",
  "schedule": { "kind": "watch" },
  "watch": { "source": "github", "query": "is:pr is:open repo:acme/storefront", "filter": { "files": "billing/" }, "ask": null },
  "agent": { "who": "claude", "machine": "brick", "workspace": "storefront", "model": "opus-5.5", "permissions": "ask",
             "prompt": "Review {item} against [[Style guide]], and post what you found as a comment on the PR.",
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
| Its connector isn't connected | "ping me on Slack" | Connect Slack, or a stand-in ("Tell me on agentbook") |
| Nothing can watch for it | "when I'm in a meeting", with no calendar connected | Connect one that can, or Drop it |
| It isn't understood | anything else | Rephrase, or Drop it |

**A guess fills in what you didn't say:** which machine, which model, how often, the hourly limit. It has a dashed outline and a line of why, like "You didn't say where, so it picked brick, the machine you use most for storefront." A guess doesn't block anything, and tapping one makes it yours.

**Yellow doesn't block (decided December 11, 2026).** Test runs with yellow parts, and you can turn the watcher on with them. It then runs on what's placed, and each yellow part does the plainest thing it can until you answer it:

| Yellow part | What it does until you answer it |
|-|-|
| More than one thing matches | Uses all of them. "storefront" watches both repos. |
| A condition that needs a decider, can't be watched, or isn't understood | It's skipped. In an "and" that matches more, and in an "or" ("touch billing or look risky") it matches less. Test shows which. |
| A Then step whose connector isn't connected | It's skipped, and each run says so on its thread. |

Two cases still wait:

- **The source itself is yellow.** With no source, there's nothing to check, so Test and Turn it on stay off.
- **An agent's prompt is yellow.** The agent would get a prompt with a hole in it, so Turn it on stays off.

Turning a watcher on with yellow parts asks once, and lists what each part will do instead: "Turn it on with 2 parts unanswered? It will watch both storefront repos, and it won't check for 'look risky'." While yellow parts are left, the watcher's row is yellow too ("Running without 2 parts"). An agent watcher keeps its hourly limit, so a match that grew wider still can't start more runs than the limit allows.

**If nothing parses,** agentbook keeps the sentence and says it couldn't make a watcher from it. It lists what your connectors can watch and offers the presets.

### Test

Test runs the watcher once, for real, and does nothing with the result. It asks the source with your sign-in, applies the conditions, and shows what it found: "Pulled 23 open PRs from acme/storefront in 1.4s. 2 match."

- Each match says why it matched, like "changes billing/tax.ts".
- Each item that doesn't match is greyed, with the first condition it failed, like "no files under billing/". The first few are listed and the rest are counted.

Nothing runs. No agent starts, no task is added, and nothing is marked as seen, so the first real check still sees everything as new. If the watcher has a question, Test asks the decider about at most 10 items, since each one costs, and says so. An error goes on the pill that caused it. If GitHub refuses `repo:acme/storfront`, that pill turns yellow with GitHub's message. With yellow parts, Test runs as the watcher would, and the result says what it did with them: "5 match, across both storefront repos, without checking 'look risky'."

Under the result, Test says what turning the watcher on would do right now:

- **Start an agent:** it acts only on items that show up after you turn it on. "Also run it on the 2 that match now" is there, and off by default.
- **Add to Tasks:** what matches goes on Tasks at once ("Turning it on puts these 7 on Tasks"), since that's what "while it matches" means.

## How Tasks stays in step

This is today's `syncTasks` in `server/integrations/connectors.ts`, fed by each watcher instead of each connector. Most of it doesn't change.

- **One task per item, whatever matched it.** A task's id is still `issueTaskId(owner, kind, issue)`. A PR matched by two watchers is one task. The task notes which watchers hold it, and it leaves only when none of them does.
- **Leaving says why.** When an item stops matching, agentbook looks it up (`lookup`) and ticks the task with the kind's reason (`goneWhy`): "Merged on GitHub", "Not waiting for your review any more", "Done in Linear". This exists today.
- **Renames and reopens follow,** as today: a renamed issue renames its task unless you edited the title here, and an issue reopened there reopens its task.
- **Ticking closes it there** when the watcher says so (`close`, moved from the connector). A review never closes anything (`closes`), as today.
- **A task you delete is forgotten** once nothing matches it any more, so it comes back if it matches again. Also as today.
- **Turning a watcher off** ticks the tasks only it held, with "Its watcher was turned off", as turning off a switch does now. Turning it back on brings them back.
- **Over the cap.** A query that matches more than 100 items adds the newest 100 and says so on the watcher ("100 of 340 shown"). Today it's silently 100.

## Checking, and GitHub's limits

Watchers don't add a timer. A connector already checks every 2 minutes (its `every`). That check now asks the questions of every watcher on it, in one request where the source allows: GitHub's searches go as aliased fields of one GraphQL query, which is what `pull` does today with its two searches. Ten watchers on one GitHub connector are still one request every 2 minutes.

This is robin 9's rule, "nothing polls for a watcher's sake": the poll is the one that already runs, asked more questions.

GitHub limits search to 30 requests a minute, and GraphQL by query cost. One request per connector per 2 minutes stays far below both. A watcher whose query GitHub refuses (a typo in `repo:`) shows GitHub's error on the watcher and doesn't hold up the others.

## Moving what's there

When this ships, each connector's Tasks settings become watchers once, on the server, with nothing for you to do.

| Today | Becomes |
|-|-|
| Linear: states and teams | "Linear issues assigned to me", with those states and teams |
| GitHub: Pull requests waiting for your review | "PRs waiting for my review" |
| GitHub: Issues assigned to you | "Issues assigned to me", with the repos of workspaces set to off left out (`-repo:`) |
| A workspace's sync issues: assigned | "Issues assigned to me in owner/name", into that workspace |
| A workspace's sync issues: all | "Every open issue in owner/name", into that workspace |
| The connector's agent, workspace and close | The same, on each of its watchers |

Every open task keeps its id and is marked as held by the watcher that now matches it, so nothing is added twice and nothing is ticked. Then agentbook stops reading `states`, `teams`, `agent`, `workspace` and `close` on connectors, and `sync_issues` on workspaces. They're kept for one release, so going back to the previous version finds them, and dropped after.

**A new connector offers its usual watcher.** Connecting Linear asks "Also put issues assigned to you on Tasks?", and connecting GitHub asks the same about PRs waiting for your review. One tap makes the watcher. Without it, a new person connects Linear and sees an empty Tasks with no idea why.

**A workspace's sync control stays where it is,** as a shortcut: choosing "All issues" for a workspace makes or changes that repo's watcher. It's where people look for it.

## What you see

- **Connectors**: each card has the sign-in, who it signs in as, what it offers (APIs, tools, data), and "Used by 3 watchers", linking to them. The Tasks settings are gone from it.
- **Routines**: Tasks watchers list with the rest. The row says *Watching GitHub · 7 on Tasks*.
- **A watcher's page**: your sentence over its pills, as when you made it, the count it matches now, and what it put on Tasks, each with why it left when it has. Test is there too.
- **A task**: its source line says which watcher holds it ("From PRs waiting for my review").

## What gets built, in order

This needs robin 9's watch routines (`schedule.kind: "watch"` and the routine page; the sentence and pills above replace its form), but none of their Jev pipeline. A Tasks watcher with `ask: null` uses no model, starts no agent and needs no new account, so it can ship before Gmail, Jev or runs.

1. **Queries.** `query(conf, q)` on the GitHub and Linear kinds, batched per connector, from today's `pull`. `syncTasks` takes items per watcher and tracks which watchers hold each task.
2. **Tasks watchers.** The `tasks` kind, the pill setup started from a preset, Test, and the routine row and page.
3. **The sentence.** The reader and its catalog, the check against the catalog, yellow parts and guesses. Until this ships, there's no box, and you start from a preset.
4. **Moving what's there.** The one-time move, the offer on a new connector, the workspace shortcut, and removing the Tasks settings from the cards.
5. **MCP sources,** once MCP connectors exist.

Tests, against the fake GitHub and Linear servers the connector tests use:

- The move leaves every open task open, with the same id and nothing added.
- A PR matched by two watchers is one task, and leaves only when both stop matching.
- A PR that merges is ticked with "Merged on GitHub". A review task never closes the PR.
- Turning a watcher off ticks only the tasks no other watcher holds.
- Ten watchers on one GitHub connector make one request per check.
- A refused query shows its error and doesn't stop the other watchers.
- An agent's Tasks watcher waits for an OK. Yours doesn't.
- With no decide API connected, every preset saves and runs. A watcher whose decider is switched off pauses and says why.
- A sentence naming a repo the sign-in can't see shows that part yellow, not as a pill.
- A watcher turned on with yellow parts uses every match of an ambiguous part, skips a condition it can't place, and its row says so.
- A yellow source, or a yellow part in an agent's prompt, keeps Turn it on off.
- Editing the sentence keeps the pills you changed by hand.
- Test starts no agent and adds no task, and the first real check after it still sees every match as new.
- With no decider and no machine online, the form starts from the presets.

## Open questions

1. **Ship Tasks watchers first?** They need robin 9's routine shape but nothing else, and they replace settings people use daily, so they'd prove the When side on GitHub, which robin 9's plan picks as the first source anyway. I'd build them first.
2. **Turning a watcher off.** I'd tick its tasks with the reason, as turning off a switch does today, since a task nothing keeps in step goes stale. The other way is to leave them open and unlinked.
3. **One Then per watcher.** Two watchers with one query cost nothing extra, so I'd keep one Then each, which keeps the form and the OK simple. The other way is a list of Thens. If a sentence asks for both ("put it on Tasks and have Claude look at it"), I'd make two watchers from it, shown as two Then sections over one When.
