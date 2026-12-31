# Goals, and the threads that lead by them

Specified 2026-12-29 (`mockups/goals`, with what the page looks like and the ideas left out), steps 1 to 4 built
2026-12-29 and 30. Replaces the first idea, a lead as an access level. Builds on Admin (plugin/shared/admin.ts), on hooks
(design/hooks.md), on threads an agent starts (design/subthreads.md), and on the question a thread asks before it reaches
another of its person's (server/api/thread-yes.ts).

## The problem

A thread does a step and stops. Work that takes twenty steps, three agents and a day has its person as the clock: they
come back, read, and say go on. Admin lets a thread run the others, but it's an access level: having a thread
coordinate meant giving it everything, unasked, and it still stopped after each turn.

So two things are apart now:

- **A goal** is what a thread is for: what should be true at the end. It keeps the thread going, and it's what gives it
  a say over others: it leads.
- **Access** is how much it does without asking, as for any thread. Admin for a goal unless its person picks another.

## Each agent's own

A goal is set in the agent, not made up here. Its app has the loop, the check and the words for it, and a person who
opens the thread there finds the goal they set. (Where nothing there can hold it: [below](#or-agentbooks).) What agentbook adds is what none has: sleeping while there's nothing to
do but wait, being woken with the news, and a say over other threads.

| | Claude Code (2.1.358) | Codex (0.180) | Hermes (1.0.8, over ACP) |
|---|---|---|---|
| Set | `/goal <text>`, as a prompt | `thread/goal/set` | `/goal -- <text>`, as a prompt |
| Who says it's met | a small model, after each round | its agent (`update_goal`) | its judge, after each round |
| Read from | the transcript (`goal_status`) | `thread/goal/updated` | `state.db` (`goal:<session>`) |
| Held | the Stop hook: `continue: false` | status `paused`, `automatic` | `/goal wait <pid> <why>` |
| Let go | the next prompt goes on with it | status `active`, `automatic` | `/goal unwait` |
| Its own limits | none | a token budget | 250 turns |

Tried for real, each of these, and written down where the code relies on it (`plugin/cli/runtimes/*/goal.ts`). What
took finding out:

- **Claude Code** checks after the Stop hook, seconds later, so the hook's word that the turn is over isn't taken as
  that while there's a goal. Left to itself it goes round for nothing while a thread it started works: 15 rounds in a
  minute, until it gives up. A session forked from one with a goal goes on with that goal as well, so a side thread's
  rounds are held for good, and its agent is told whose goal it is.
- **Codex** tells its agent "the user paused the goal" unless the change says it's `automatic`.
- **Hermes** submits the goal's first round seconds after taking the command, so what's said meanwhile would run ahead
  of it. It pauses a goal when anything is steered into a round (its person, stepping in), which its driver takes back.
  A question answered before its judge has called the goal waiting doesn't count for it, so that's resumed too.
  Its rounds run in the gateway its clients share, not in the `hermes acp` agentbook runs. So they go on while agentbook
  starts again, and ACP can't end one: its cancel takes only a turn that client asked for. Stop joins that gateway as a
  local client (`hermes gateway attach`) and interrupts the round there. A session in a turn is refused other tools than
  it has, so one that's opened then keeps those. What's said in a round Hermes started is hidden in its database until
  the round is over: its steps show meanwhile, and its words then.

The rest (opencode, DSH, bots, the ones in a vendor's cloud) have no goal agentbook can set, or none tried. Their composer
has no such menu.

## Or agentbook's

Three have a `/goal` that doesn't fit. Antigravity's (1.5.32) goes on until its agent says it's met: nothing pauses it, so it
can't sleep. Grok's (1.0.122) runs the whole goal as one turn, with subagents that check it, so there's no end of a round to
sleep at or for its person's words to go in at: three one-line steps took it 4½ minutes. OpenClaw's (2026.9.4) is only words
its session keeps, with nothing that goes round for them. Their rounds are agentbook's own
(`plugin/cli/runtimes/kit/goal.ts`), and an agent with no `/goal` at all can have the same:

- **A round is a question.** As a turn ends, the next prompt asks whether the goal is met, each part with its proof from
  the conversation. If something is missing its agent goes on with the work in that same turn, so asking costs no turn of
  its own, but for the last one.
- **The answer is a line** at the end of each reply: "Goal met: …", "Goal not met: …", "Goal blocked: …". It's the check on
  the bar. A reply with no such line is not met, for what it says first.
- **Met counts only when asked.** The turn that did the work says it's done too early, and one that answers its person
  isn't about the goal. Both are asked first.
- **Held is not asked.** There's nothing to pause in the agent, and nothing that a restart loses.
- **What's left out:** a second model as the judge, as Claude Code and Hermes have. It would need a model of agentbook's own.
  An agent that shows no proof can say it's met, as with Codex.

Antigravity was tried for real with 1.5.32 (Gemini Neon): a lead that started a thread, slept, and was met with proof in 2
rounds; one line a turn over 7 rounds, with agentbook started again in the middle of one; Pause, Stop, Resume and taken off.
agy keeps a turn open while a command it left in the background runs, so that costs no round either.

Two differ in how a turn ends:

- **Grok** ends its turn when what it asked to do is denied. That's Stuck, with that as why: asked again, it would only ask
  for the same. Tried for real with 1.0.122 (Grok 4.7): one small step a turn over 4 rounds, with Pause, Stop, Resume, and
  agentbook started again in the middle of one; a denied command, then a word that has it go on; a command in the
  background, which it waited for inside its second round.
- **OpenClaw** runs its turns in its gateway, so a round goes on while agentbook starts again, and agentbook hears that one
  is over from the gateway's list of sessions. What its person writes goes into the round it's on. A command its agent left
  running is one of the gateway's tasks (`tasks.list`). As that ends, OpenClaw wakes the agent and has it say nothing, which
  is no round: agentbook asks after that. Rounds go over agentbook's everyday connection: the owner's, with admin, takes
  only the owner's own words. Tried for real with a 2026.9.4 gateway. With a scripted model: a command in the background
  slept through, a message steered in, Pause, Stop, Resume, agentbook started again in the middle of a round, a model that
  fails, and met. With a small local one (Qwen, 9B): three files, one a round, met with proof. Through the
  `openclaw` command, with no gateway connected, rounds are slower and Stop is refused; the rest goes the same.

## Starting one

A menu on Start: Start thread, Start as a goal. The button says which it is, and is Start thread again for the next one.
Or `/goal …` typed as a message, which each agent's own app knows too. Its words are the thread's title, without the
command.

Left out: a switch in the box (one more thing to read on every start, for something most aren't), a form of its own, and
having the agent guess.

## Following one

The bar under the thread's title says how it stands, why, and has the one button that fits. A press on the rest unfolds
the tasks it booked, what its checks said earlier and what it used, right there. Edit goal, in that, is the only window:
the goal's words, and when it stops.

Left out: one window for all of that. It was a form, a list and a log at once, and didn't say what it was.

## Asleep and awake

`plugin/cli/goals.ts`, on the thread's machine, whichever agent it is. A round costs what a turn costs. So as a round
ends, its thread is held when there's nothing to do but wait:

- a thread it started is at work, or it asked its person something, or its reply said it needs them;
- a hook of its own waits (`ab_when`), or work it left running will wake it (a monitor, a subagent, a wakeup). A command
  left running holds it only after a round that did nothing but talk, ten minutes, then twice as long each time;
- a message waits in its queue, unless its person holds that.

A monitor or a cron that has gone on for half an hour counts as left running too: it may never end. Two leads that wait
only for each other don't hold each other.

What happens is gathered for a moment and told as one message, in the machine's own words, under a header that says the
lines are data: a thread's end of turn with what it said, a question, a start that failed, and from the server what's
new on its tasks and on the pull requests of its threads (`post.goal_news`). Something told once isn't told twice: a
hook of its own that fires is that event's news. A goal that's idle with nothing to wait for gets a nudge. Everything it
goes by is on the thread, so a restart goes on from there. A wake that doesn't get there is sent again after 30 seconds,
2 minutes and 10, with the same news and what came since; only then is it Stuck, with why. News for a thread that's in a
turn waits in its queue, out of its person's own: it goes in while the goal is on, waits with a paused one, and goes
nowhere once the goal is done or off.

What's told to the agent and what the thread shows can cross, so the record goes first and the agent's word is taken by
when it was: a goal set again isn't met by the check of the one before, one whose words are still going in isn't held
for them, and a turn that's stopped from here has its rounds held before it ends (Codex starts the next one at once).

It stops by itself when it's met, at its limit, or when it goes nowhere: three rounds that only talked, or five with the
same reason and no file changed. The same for an error neither its agent nor agentbook gets past by itself, in that
error's words. It's Stuck then, on Needs you, and goes on when its person says anything. An agent that says it can't go
on while something it waits for is on its way (a question, a thread) sleeps instead.

An app's own Esc, or its own pause, is that person's: the goal is Paused, and nothing but Resume has it go on. So does
Archive, which would else be undone by the next wake, out of sight.

One typed in an agent's own app is that app's to go on with, so nothing nudges it from here. Closed in the middle of a
round, that app leaves it on for good, and its thread would count as at work for good. So it's Paused here once that app
is closed, or once nothing has been on for two minutes. Its agent isn't told: opened there again it goes on, and is on
here again as its next turn starts. Hermes goes on with one after its window is closed, for as long as its gateway runs.

A limit is rounds, hours or tokens. Tokens are Codex's alone: Claude Code says what a goal used only with the check that
it's met, and Hermes never.

## What it leads

`server/core/reach.ts`. The threads it starts, and those of what it's in: a group, a task, a page or a doc. On the feed
only the ones it starts, on Admin too (`admin_own`); one its person had on Admin over the feed keeps all of them. What
it's in is what its person made so, as for Admin.

Only a goal its person set here (`by: "you"`) gives that. One typed in the agent's app or set by the agent shows, and
gives nothing: an agent can write to its own app, and a page it reads could have it do so.

Paused, it leads nothing and does nothing it was let to. It still sees what's there, so what comes in meanwhile makes
sense to it, and a yes to something it had asked has the goal go on.

## Asking, below Admin

`server/api/lead-asks.ts`. One question per action would be a night of questions, and none would be Admin. So:

1. **The plan, once.** A step for each thread it would start or message, up to 20. OK the plan, or Not yet. A step is
   for its agent, not for the prompt's words, which change.
2. **What it made is its own:** its threads, its tasks, its artifacts.
3. **What the plan hasn't got is asked as it comes up:** one more thread; a word to, or a stop or an archive of, a thread
   it didn't start; a tick on a task that isn't its own; a change to an artifact someone else made. Allow, Allow for this
   goal, or Deny. A no stands an hour, for that very thing, whatever else they allow for the goal.

A yes for once, and a step, are taken as the start is asked for: two calls at the same moment are one thread. `ab_ping`
brings in the agents its person named in the thread, and any other is a thread to start, by the plan. What others wrote
(the news of its threads, a wait of its own) names nobody for its person.

A yes counts only as the server hears its person give it, on the question the server asked, word for word: an agent can
write a question too, though not one with the key agentbook gives its own. Each is for one goal (`Goal.at`); the next
asks again, and what's open closes with the goal.

**Its threads' questions** go to it first when they're about the work (pick one, pick some, write something). It answers
as its person would, or passes them on. They go to the person when it lets them lie for ten minutes, when its turn with
one ends without a word on it, and when its goal is over or paused. Permission prompts, approvals, keys, forms and files
never go to it.

Never, on any access: raising access, saying yes for its person, spending, sharing, publishing, or a thread with more
access than its own. A lead's prompt, answer or message is told as a lead's, with that its person put it in charge.

## Booking work

Step 4, built 2026-12-30. A lead that can only start threads plans no further than today: what's for Friday, or for a
person, lived in its conversation, where nobody else sees it. So it books that on Tasks, which its person has anyway:
`ab_tasks({ book: [{ text, for, on }] })` (`server/api/task-booking.ts`).

A task has two fields more, for anyone who writes one:

- `day`: the calendar day it's for ("2027-01-08"). An agent starts that day; a person does it that day. No clock.
- `for`: the person it's for, instead of an agent. Not the same as nobody: a task that's for you isn't the lead's to
  hand out.

**On the day, at 9:00** where the hub runs, as a routine's clock has it, or as soon as the hub is up after that, whoever
has to do something hears, once (`server/api/task-days.ts`): the lead, of a task for an agent or for nobody; the person, of
one that's for them. It's on their Needs you until they tick it off, move it to another day or dismiss it: a line on the
bell alone is gone once the bell is opened. A person's that's still open the next morning is told to the lead as late.
Nobody hears of one an agent is on: sent to it that day, or at work on it since before. That it was once sent to a thread
that does nothing now says nothing.

Told once is kept on the task (`told`), so a restart tells nobody again. Another day, or another person, is told anew. The
lead is told once its machine has the message, not when it was sent. And to be told is no change of a task: with two hubs,
one ticked off on the other before 9:00 stays ticked off, and each keeps the other's word of who was told.

**Nothing starts by itself.** The lead starts the thread, `ab_threads({ do: "start", task })`: it knows what changed since
it booked that, and its plan, its yeses and its limit hold as for any start. The thread is told the task's note, and the
issue behind it, as one is that a person sends a task to. With no lead to hear (its goal is done or
paused, or there never was one), the task is on its owner's Needs you instead, and they send it themselves. So is one whose
lead was told and then ended, with nothing started.

One lead hears: the one that booked it, else the first that leads where the task is. So a person can fill a group's list
with dates and start one lead for all of it.

**Asleep until then.** A lead with nothing to do before Friday sleeps until Friday, which its rounds would else cut short:
three that only talked and it's Stuck. The server works out what its bookings wait for next and tells the machine
(`post.booked`): a day ahead, or a person who has one of them now, or that there's nothing any more. The machine says what
it has (`session.booked`), so the server tells it again when that isn't so. It holds the goal only once a round did nothing
but talk, so one that ended its turn early isn't left for a week; that costs one short round. So does the third round in a
row that ran things and changed nothing: real leads looked at the files and at the list again and again (Codex four times,
Hermes seven) before they said there was nothing to do. Nobody is working then, so such a thread counts as idle and not as
at work.

A lead whose machine is off that day hears once it's back. One in a cloud sandbox comes back only when it's woken, so it
is, every half hour while there's something for its lead to hear.

**Below Admin** it books without asking what it could make or change without asking: tasks of its own, for an agent (whose
start is asked for, on the day) or for its person. It asks first (Allow, Allow for this goal, Deny) before it changes a
task it didn't make or book, takes one from whom its person gave it to, or gives work to anyone else, and before it changes
the words or the day of what someone else has. What its agent may do there as an Editor doesn't count: that's for when its
person asks it to. A yes is for the task's words and its note as they were on the question.

Only people in the group the task is in are given one, with an account on this agentbook: they're put on the task, as an
Editor, and see it on their Tasks, until it's someone else's. Being on a task shows its threads, so one with threads they
don't see already isn't given to them, on any level; nor does a person give one that way, who shares it with them first. It
never deletes one.

**Where they work.** A thread a lead starts, now or on the day, works in the lead's own folder when the lead names none: the
group's folder is agentbook's, with no code in it. Not from a lead that agentbook gave a folder of its own.

An agent from outside the group that a task is booked for is no more in the group than one a lead brings in: it sees the
task from the thread the lead starts, while the goal runs.

**On the page** the boxes a task is written in pick both: "For" (any agent, you, whoever is on the task or in its group, an
agent) and a date, from the browser's own calendar. Rows, cards and the task's page say them. What a lead starts by itself
is nothing its person does, so while the goal goes on it's off the feed and its Tasks card, and under Coming up with its
day; the Tasks page has all of them. The goal's bar, unfolded, lists what the lead booked, with the thread on each.

Left out: a clock time (a task is a day's work, and `ab_when` waits for an hour); tasks that repeat (a routine); one that
waits for another (the lead knows); booking for an agent on another machine, which this lead couldn't start.

## Decided on the way

- **Stop pauses the goal.** Stop means stop. A message to a paused one gets a round, and the goal stays paused.
- **A lead asleep is at work** in lists and counts, since work is going on. Stuck is on Needs you, and can be dismissed.
- **The bell** rings for a question, stuck, stopped at the limit and done. Never for a round.
- **An agent it brings in** from outside the group, or the task, sees that from the one thread, while the goal runs. That
  puts it in neither: its other threads see nothing of them, and the thread itself no more once the goal is over.
- **A side thread** off a lead leads nothing and has no goal.
- **A fallback** that takes goals takes it over with the thread and gives it back; with one that doesn't, it's paused. What
  becomes of the goal there is the thread's: other words, a limit, met, taken off. Whoever had it before is held.
- **A question of a thread with its lead** can't be answered from the page: two answers would cross.

## Not built

- **A goal from a task** (step 5): its title as the goal, and a group's list as one.
- Goals in a pipeline or a routine; a goal for the agents that have none yet (opencode, Devin, Rivet, DSH, bots).
- A thread in Hermes's gateway takes no goal: there's nothing to hold its rounds with.
- Hermes looks at a wait again only as a turn ends, and lets it lapse after 30 minutes. A wait that long wasn't tried.
