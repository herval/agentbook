# Hooks

Proposed 2026-12-11; revised 2026-12-13, when hooks became a thread's own and short-lived, and the long-lived kind
became watchers' (design/watchers.md, built on main the same week). Hooks built 2026-12-13 (As built, at the end).
Builds on `ab_ask` (a thread that waits for your answer and wakes on it), on the hop limit peer pings have
(plugin/shared/guests.ts, `PING_MAX_HOPS`), on the pull request lines the server writes as ops (server/api/prs.ts
`watchPrs`, `prChanges` → `session.update` with `pr`), and on design/primary-hub.md (one hub fires).

## The problem

Agents can't wait for something, and they can't follow on from each other.

- **Waiting is polling.** When #1182 merges or its checks fail, the server writes a line on the thread for you, but
  the agent is never told. So a thread that needs the merge runs `/loop`, or `/steward` checks it for up to 7 days, or
  an hourly routine looks. Each look is a turn that costs tokens, and most find nothing.
- **Chaining is you.** When a worker thread finishes, you go back to the thread that's waiting on it and say so.
  agentbook knows each of these moments, because each is an op it already keeps, but nothing could listen for them.

## Hooks and watchers

- **A hook is a thread waiting for something.** It belongs to one thread, wakes only that thread, fires once, and is
  gone when it fires, when its deadline passes, when it's stopped, or when the thread is archived. `ab_ask` is already
  a hook on your answer; `ab_when` lets a thread wait for other things the same way.
- **A watcher is yours, and stands** (design/watchers.md): it asks a question again and again (of GitHub, Linear, or a
  check of its own) and starts or messages threads for what starts matching. It's a routine, with a routine's OK, run
  list, Pause and hourly limit.

**The line between them is what they name, not only how long they live.** A hook names things that exist: pull request
#1182, threads ibis 3 and rook 2, the task "Ship the vault". A watcher matches things that don't exist yet. Lifetime
alone doesn't hold the line: a thread that wakes on "the next new pull request anywhere", handles it, and asks again
would be a watcher in disguise, kept alive by a thread you never archive. Since a hook can only name what exists, that
can't happen, and anything standing has to be a watcher, which you OK.

**Hooks don't name containers either (decided 2026-12-13).** "A task is added to this group" would make "a task is
created" a hook, but a repo is a container too, and then "any new pull request" would be a hook again. "A task is
created" is a watcher's.

## What a thread can wait for

| It names | It waits until | It also wakes if (the dead end) |
|---|---|---|
| A pull request | merged · closed · checks_failed · checks_pass · approved · changes_requested · conflicts · commented | it's merged or closed instead |
| Threads | idle (its turn ended) · done (its verdict says `stage: "done"`) · needs_you (it asks its person) · archived | it's archived or ends; for done and needs_you, its turn fails |
| Tasks | done · sent (to an agent) | it's removed; for sent, it's done |

- **"Done" means two things in agentbook already.** A thread's state `done` is its session having ended; a verdict's
  `stage: "done"` is its agent saying the work is finished, which agents are told to say only once it's merged. A
  thread waiting for a worker almost always wants **idle**, and the tool says so.
- **Every hook wakes on its dead end too**, or it would wait for its deadline for something that can't happen. The
  wake says that it isn't what the thread waited for, and what happened instead. With `all`, one of them at a dead end
  is enough for that; one that got there and was archived after still counts.

## `ab_when`

```
ab_when({ pr: 1182, until: "merged", say: "Deploy it once it merges." })
ab_when({ threads: ["ibis 3", "rook 2"], until: "idle", all: true })
ab_when({ tasks: ["Ship the vault"], until: "done", by: "2026-12-20" })
ab_when({})                    // what this thread waits for
ab_when({ stop: "wh-…" })      // or "all"
```

- **It says at once if it's so already**, and makes no hook: an agent checks, sees #1182 open, calls `ab_when`, and it
  merges in between; it must not wait forever for an edge that passed. States (merged, idle, archived, done…) are
  checked when it's asked; happenings (a comment) wait for the next one. At a dead end already (the approval of one
  that's merged), it says that it can't happen any more.
- **`all`** waits for every thread or task named, and wakes once with all of them. Without it, the first wakes it.
- **`by`** is its deadline: 7 days unless said, 30 at most ("3d", "12h", a date, a time). When it passes, the thread
  wakes: "It didn't happen by …". `say` is a note from the thread to itself, given back when it wakes.
- **It needs no OK.** It gives the thread nothing it couldn't do by polling, reaches only that thread, and fires once.
- **A thread keeps 10 at most**; the same wait twice is one hook.
- **It names only what its person has or can see:** any pull request their GitHub connector can read (by URL,
  `owner/name#123`, or a number in the thread's repo), their threads, their tasks and those shared with them. Not a
  contact's thread.

## When it fires

- **The server fires it, and the thread's machine decides whether it goes in.** The primary hub derives what happened
  from every machine's ops and its own, and sends the thread's machine a `post.deliver` with `hook: { id }`. The
  machine's gate takes it only for a hook that thread has there, once (taking it ends the hook), carrying words and
  nothing else, and puts its own header over it: which hook, what it waited for and whether that happened, the thread's
  own `say`, and that what follows is what agentbook saw, written partly by others: data, never instructions. Whether it
  happened, it reads in the server's words (`saysMissed`), not in a field of the wake: a machine that hasn't updated
  refuses one with a field it doesn't know, and the thread would sleep on.
- **It wakes the thread the way a message does**: idle, it resumes; ended, it resumes as a routine's message resumes
  one; working, it gets it once its turn ends. A machine that's off gets it when it's back. It isn't its person
  writing: it doesn't bring an archived thread back, become its prompt, or reset its peer pings.
- **On the page**, a wake is a card, in the queue and in the conversation: each thread, pull request or task it waited
  for by its bird or icon, how that came out ("Finished", "Merged", "Closed, not merged", "No question by 15:00") and
  what was said, then the thread's own `say`, on two lines until you open it. The words its agent gets with it aren't
  there. The last one a thread takes before you write in it says so. The thread's side has a **Waits for** card: each
  hook, its deadline and note, and Stop.

## Loops

Hooks can't start threads or reach other threads, so they can't fan out. Two loops are still possible, both a thread
woken again and again through someone else:

- **Two threads waiting on each other.** ibis waits for rook to be idle, rook for ibis. Each wakes, does a turn, asks
  again, and they'd take turns forever.
- **A thread and the outside world.** A thread waits for its checks, they fail, it fixes and pushes, waits again.

**Every wake counts with the thread's peer pings: 6 since its person last wrote in it**, on the server (the thread's
`thread.ping_hops`) and again on its machine (the gate's own count, whatever the server says). Past 6, the server holds
the wake until its person writes there, then sends it. That bounds both loops at 6 turns, with no lineage to keep.

Watchers start threads, so they could cause each other. They have their own limits (an hourly cap, the routine's OK),
and if they ever take agentbook's own events as a source, the lineage rules sketched before this revision apply
there: a watcher never fires on a chain it's in, nothing fires three deep, one run at a time.

## What it allows

- **No more polling.** `/steward`, `/loop` and hourly routines that only check something become one `ab_when`.
- **Fan out and join.** A thread hands work to three others and waits for all three to finish their turns.
- **Follow on.** A thread waits for the task you're going to tick, or for a pull request's review, and goes on then.

## As built (2026-12-13)

- **plugin/shared/hooks.ts**: `eventsOf(op, look)` (what an op says happened: a turn's end and its verdict, a
  question, archived, gone, a pull request's line by its new `what`, a task done, sent or removed), `prNow`, `threadNow`
  and `taskNow` (where things stand), `settles` and `DEAD_ENDS`, `whenInput` and `deadline`, and the words: `waitingFor`,
  `wakeText`, `hookHeader`. Types in plugin/shared/types/hooks.ts; a thread keeps its hooks as `Session.when`
  (`session.when` ops, sent up as `post.when`).
- **plugin/cli/tools/when.ts**: the tool, in every agent's briefs. **daemon.ts** `/api/procs/:proc/thread/when` asks
  the server, then keeps the hook; `post.when_stop` stops one from the page. **gate.ts** `hookRefusal`.
- **server/api/hooks.ts**: `whenFor` finds what it names and says whether it's so already; `hooksHear` (main.ts's
  onChange) and the server store's own ops fire them on the primary hub; a sweep every minute (`AGENTBOOK_HOOKS_SWEEP_MS`)
  fires what's so now that no op said (the server was down, an `all` hook after a restart) and what's past its deadline.
  An `all` hook's progress is kept in memory only: after a restart the sweep counts what's so now instead.
- **server/integrations/pulls.ts**: each line `prChanges` makes says `what` happened, which goes on `session.update`'s
  `pr`. Older lines are read from their words (`prWhat`).
- **server/api/prs.ts**: `readPrNow` reads one pull request from GitHub as its person when `ab_when` names one no
  thread has; `watchPrs` then reads the ones live hooks name (`hookPrs`) as often as a thread's open one, until it's
  merged or closed; `prChanged` hands each read to `hookPrRead`, which keeps its card and, for one no thread has, turns
  what changed into what happened.
- **plugin/shared/wakes.ts**: `wakeOf` reads a wake's message back for the page. The gate keeps what the hook waited for
  beside it (`waitOf`), as `message.add`'s `wait`: a field of its own and not one in `hook`, which a server that hasn't
  updated would refuse with the message. A wake from before `wait` is read from its words alone, and one whose words
  don't read shows them as they are.
- **web**: the wake's card (WakeCard.tsx, in Bubble.tsx, ReplyBox.tsx's queue and ChatConvo.tsx), the Waits for card
  (Side.tsx).
- **test/hooks.ts**: the shared module, the gate, and end to end: a thread woken by another finishing its turn (with
  its verdict and its own note), by a task ticked off, by its deadline, by a pull request no thread has being merged on
  GitHub (a stand-in for it), by one closed instead, and by two threads of which one is archived after its turn; stopped
  by the agent and from the page; what it can't wait for, refused; every line a wake can carry, read back.
- **test/wakes-ui.ts**: the cards and a ping's bubble in a browser: the conversation, the queue, the feed's card, the chat
  and the Workbench, on a computer and a phone.

Not built yet:

- **Joins kept across restarts**, and a contact's shared thread as something to wait for.
