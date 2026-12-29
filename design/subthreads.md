# Subthreads: one mechanism for side threads, workers and background work

Mockup: [`mockups/subthreads.html`](../mockups/subthreads.html) (today's pieces, cropped from the demo, then the proposal).
Written 2026-12-01, from the code on `main` at 810c0b6.

## What's there today

A thread can set five kinds of things going beside it. Each has its own data, its own card, and its own controls.

| Kind | Data on the thread | Where it shows | Opens to | Stop | Write to it | Parent hears its end |
|---|---|---|---|---|---|---|
| Side thread (Send on the side) | a real thread, `started_from` + `side_at`; launch on the message | `SideCard` under your message (Bubble.tsx), "Threads it started" (Side.tsx), its own feed card, the agent's "other threads" | its own page | yes | yes | no: Bring back, by hand |
| Thread it started (Desktop task) | a real thread, `started_from` | "Threads it started", its own feed card, "from X" chip | its own page | yes | yes | no |
| Guest (an agent you @-ed into it) | a real thread, `guest_of`; the host's `guests` roster | its words in the host's conversation, "With" under the header, `GuestLive` under the live line, its own feed card with a "guest in X" chip | its own page | yes | yes | its words show in the host; the host hears them with its next message |
| Worker (subagent, every runtime) | `workers[]` (workers.ts) | `WorkersBox` at its launch (Convo.tsx); a running one moves to `GoingCard` once the turn ends (`atEnd`) | its steps, inline (`read.worker`) | **no** | **no** | yes |
| Command / monitor (run_in_background, Monitor) | `going[]`, from Claude Code's job state or the transcript | `GoingCard` (Live.tsx), **only after the turn**: `goingOf` returns null while `busy` | its output, inline (`read.going`) | only if its output file is found (`out`) | n/a | yes |
| Left running (`cmd &`, nohup) | `left[]` (detached.ts) | `LeftCard`, thread page only | nothing | yes (process group) | n/a | no |

What that does to the page:

1. **Five looks for one idea.** A white box with dots (workers), a lavender agent card (going), a second lavender card (left), a thread-row card with an avatar and Bring back (side), a side-column list (started), plus the "side of X" and "from X" chips. Five headers: "Started 3 workers", "Going in the background", "Left running on its own", "Side thread", "Threads it started".
2. **Things move.** A running worker jumps from where it started to the end of the conversation when the turn ends. A background command appears only after the turn, though it started mid-turn.
3. **Controls follow the kind, not what's possible.** Workers have no Stop and no box, though Codex and OpenClaw subagents are sessions of their own. A command has Stop only when its output file turns up.
4. **A side thread shows up four times** (under your message, the side column, the other-threads list, its own feed card) while a worker shows once.
5. **Bring back exists only for side threads.**

## Recommendation

One concept, **subthread**: anything a thread set going that runs beside it. One shape, one row, one dock, one page. The kind is a small label on the row, not a different component.

### The row
State dot, kind glyph, title, what it's on now (its current step, its last printed line) or its result once ended, time, and Stop. The same row in every place below. Tapping it opens the subthread.

### Where rows show
- **Where it started, in the conversation:** a card per subthread that opens in place (`SubCard.tsx`, built 2026-12-01), under the agent message that launched it (workers) or under what you sent on the side. Closed, it's one line: title, kind, state, Stop while it runs, and how it ended. Every card starts closed (decided 2026-12-01: open, a few running commands each with its box filled the conversation), and one still going stays in view when the conversation folds. Open, a subagent shows what it said, each line on its own, with the tool steps between folded ("3 steps"), and the step it's on; a box writes to its parent about it. A side thread shows its last three messages, its open question answered in place, what it's on while it works, and a box that writes to it directly. A row in the dock or the side column opens the card there instead of the subthread's page, which stays a click away (↗). Replaces `WorkersBox` and `SideCard`.
- **The dock, by the reply box:** one "Subthreads · N running" box above the live line, during the turn too, for what has no card in the conversation (one with no start to place it by; `hasCard` in `web/lib/subs.ts`; guests had none until 2026-12-02). Running first, ended folded ("2 ended ▸"). Replaces `GoingCard` and `LeftCard`, and ends the jump to the end. One with a card isn't in it: decided 2026-12-01: "We don't need that list at the end basically, if the interactables are there".
- **The side column:** "Subthreads", all of them, one sorted list. Replaces "Threads it started".
- **The feed card:** one line on the parent, "2 subthreads running · Find N+1 queries, the test suite". Side threads and tasks nest there too, with no feed card of their own (picked 2026-12-01). Since 2026-12-06 ("Subthreads should not show individually in the feed") that holds whatever the subthread is doing and wherever its parent is in the list: one that needs you is a card on its parent's (as one with a recent message is), and puts its parent under Needs you.

### Opening one
Every subthread opens to a thread page: breadcrumb to its parent, a header saying "Subagent of egret is working", its first message (the prompt its parent gave it, or what you sent), then its body, a live line with Stop, and a reply box.
- Side thread, task: their own page, as now (`#/threads/<id>`), with "subthread of quail" in place of "side of quail".
- Subagent: `#/threads/<parent>/sub/<id>`, its steps as the conversation (`read.worker` already gives them).
- Command, monitor: same route, its output where the conversation goes (`read.going`); the box writes to the parent about it ("Ask egret about it").
- Left running: same route, what runs in it now; Stop only.

### What Stop and the box do, per kind

| Kind | Stop | The box | Bring back |
|---|---|---|---|
| Side thread, task | `post.stop` (built) | its own thread (built) | yes (built for side) |
| Guest | `post.stop` (built) | its own thread (built) | no: its words are in the host's conversation already |
| Subagent, Claude Code | `post.worker_stop` (built): its own PostToolUse hook ends it after its next tool call (`continue: false`), and its parent hears who stopped it | to the parent, quoting it (built). Its own hook can't do it: tried, see below | no, it reports back |
| Subagent, Codex | `post.worker_stop` (built): `turn/interrupt` on the turn its own thread is on, and its parent hears who stopped it | to the parent, quoting it; Codex refuses `turn/steer` and `turn/start` on its own thread (tried 2026-12-01) | no |
| Subagent, Grok | `post.worker_stop` (built): grok's `_x.ai/subagent/cancel`, which ends it at once, and its parent hears who stopped it | to the parent, quoting it; grok has `_x.ai/subagent/message` (untried) | no |
| Subagent, OpenClaw | **new**: abort its session's run | **new**: to its session | no |
| Command, monitor | `post.going_stop` (built) | to the parent, quoting it | no |
| Left running | `post.going_stop` with `pg:` (built) | to the parent, quoting it | no |

The row and the page show only what a subthread can do (`can` below), so a runtime that gains Stop for its subagents gets the button without a new card.

### The box
A side thread or task is a thread, so its page is a thread's, with Enqueue and Send now. Every other subthread's page has a box that writes to its parent, quoting the subthread, and waits for the parent's turn as any message does. For a Claude Code subagent that's the only way: its own hook can carry a message to it, but it refuses one (see the probe below). A Codex subagent is a thread of its own, but Codex refuses a message to it from outside (see the Codex probe below); its parent can pass one on with its own `sendMessage`/`sendInput` tools. Grok 1.0.97 has `_x.ai/subagent/message` (a `SendSubagentMessageRequest` with `agentAddress` and `content`; `subagent_spawned` carries the address), also untried.

### Send on the side
It stays as the way to start one (⌘⇧Enter, and the send menu's row), renamed **New subthread**. What it starts shows as a subthread: a card under your message, a row in the dock, and on the feed under its parent. Bring back stays on side subthreads, which don't report back on their own.

## Data shape

Phase 1 builds this on the page from what the thread already has (`workers`, `going`, `left`, `startedThreads`, launches). Phase 2 has the machine send it.

```ts
interface Sub {
  id: string;
  kind: "side" | "task" | "subagent" | "command" | "monitor" | "process";
  title: string;
  state: "starting" | "running" | "needs" | "idle" | "done" | "failed" | "stopped";
  started: string;
  ended?: string | null;
  now?: string | null;      // its current step, its last printed line, what runs in it
  result?: string | null;   // its reply's verdict or first paragraph, its error
  thread?: string;          // side, task: the thread it is
  from?: { message?: string; at: string }; // where it started, for its line in the conversation
  can: { open: "page" | "steps" | "output" | "process"; stop: boolean; say: "direct" | "parent" | null; back: boolean };
}
```

## What the probe found (2026-12-01)

Headless `claude -p` runs with a probe hook on PostToolUse, a general-purpose subagent making two Bash calls:

- A subagent's tool calls run its session's hooks with its `agent_id` and `agent_type`; the call that starts it (Agent) runs them without.
- `continue: false` from the subagent's own hook ends only that subagent: it stopped before its second call and said a hook reported the person stopped it. Its parent went on, read the short report as empty, and sent it another message (SendMessage). So the parent has to hear that you stopped it and that it didn't fail: agentbook-cli puts a note in its outbox when you press Stop.
- `additionalContext` from the subagent's own hook reaches the subagent, not its parent, but the subagent refused it both times ("not from you, so I did not run it"), even worded as agentbook words Send now for a main session. A subagent never got agentbook's SessionStart context, so it reads a message in a tool result as an injection. The box on a subagent's page writes to its parent, quoting the subagent.
- The subagent's transcript is `subagents/agent-<agent_id>.jsonl`, with `toolUseId` in its `.meta.json`, so agentbook-cli knows which `agent_id` a running worker is before its call returns.

How Stop works: the page posts `/api/sessions/:id/workers/:w/stop` → `post.worker_stop` → the runtime's `workers.stop` (claude-code.ts) queues the stop by `agent_id` (follow.ts) and writes the steer file for the session's process, so hooks.json starts its PostToolUse hook → the subagent's hook asks `/api/procs/:proc/subagent-stop?agent=…` → `continue: false`, once. A worker running in a runtime with `workers.stop` carries `stop: true`, which is the row's and the page's Stop. The queued stop lives in agentbook-cli's memory for an hour; a restart drops it.

### Codex: a message straight to a subagent (2026-12-01)

Codex 0.172.0, a `codex app-server` over stdio of its own, `gpt-6-astra` at low effort, a parent told to spawn one subagent that runs `sleep 40`:

- `turn/steer` on the subagent's own thread, with `expectedTurnId` its running turn, was refused: "direct app-server input is not allowed for multi-agent v2 sub-agents" (-32600). The subagent never saw the message.
- After it finished, `turn/steer` and `turn/start` on its thread were refused with the same error. So nothing outside reaches a Codex subagent, running or idle; only its parent can, with its collab tools (`sendInput`, `sendMessage`, `followupTask`). The box stays a message to the parent.
- The spawn came as a `subAgentActivity` item (`kind: "started"`, `agentThreadId`), not a `collabAgentToolCall` with `tool: "spawnAgent"`; the parent's `wait` was a `collabAgentToolCall` with no receivers. `noteAgents` in codex.ts reads both.
- `turn/interrupt` on its running turn did reach it: the turn was `interrupted` a second later, mid-`sleep`, so Codex Stop works for real, not only against the fake.
- An ephemeral parent can't spawn one: "collab spawn failed … no rollout found for thread id".

## Phases

1. **Page only, no protocol change.** `web/lib/subs.ts` (`subsOf`), one `SubRow`, `SubDock`, `SubMarks`, a `SubPage` view and its route. Files: `components/thread/Live.tsx` (GoingCard, LeftCard, WorkersBox go), `Bubble.tsx` (SideCard goes), `Convo.tsx` (no `atEnd`), `Side.tsx` (Subthreads card), `views/thread/ThreadPage.tsx`, `post/PostHead.tsx` (chip), `ThreadCard.tsx` (feed line). Subagents still have no Stop or box here; their page says the agent can be asked instead.
2. **Machine side.** Built: `goingOf` lists background work during the turn too; Grok's subagents are workers (`subagent_spawned`/`subagent_finished`, their steps from their own session's log); Claude Code, Codex and Grok subagents stop (`post.worker_stop`, each runtime's `workers.stop`; agentbook-cli writes the note to the parent). Not built: the post view carrying `subs` (the page still builds them from `workers`, `going`, `left`), one `read.sub`/`post.sub_stop` in place of today's commands, OpenClaw subagents' Stop.
3. **Feed nesting.** The feed leaves out a thread with `started_from` whose parent is on it, unless it needs you; the parent's card gets the subthreads line. The same goes for the agent's "other threads" list and the sidebar's threads under each agent. Since 2026-12-06 the server's feed does it (`nestOf` in `server/feed.ts`), not the page, so it holds past the first page: a side thread, a thread another started or a guest has no card where its parent could have one (in the same narrowing, on the same shelf), even when it needs you. Its parent's card stands for them all: where the newest of them would be (but oldest first, its own start), by the latest change of them by activity, under Needs you, Running or Unread when one of them is. A side thread or a guest still starting isn't on top either. Nor, since 2026-12-29, is a subthread that couldn't start, wherever its parent is: the parent's page says why, or the agent that asked for it hears (`ab_threads`), and a card would offer its person Retry on a start they never made. A search, the Inbox's order and `subs=1` (the tests' harness) list each thread on its own. The agent's "other threads" list and the sidebar still give one that needs you a row of its own (`nestsUnder`).

## Risks

- **Claude Code subagents live in their parent's process.** Waking a parent that isn't on live delivery is `claude stop` then resume, which ends its running subagents. A message for a subagent must go over live delivery, or wait.
- **Claude Code has no outside Stop for one subagent.** Its own hook stops it, but only at its next tool call: one in a long Bash call stops when that call ends.
- **Grok's subagents may call agentbook's tools as their thread.** In a probe on 2026-12-01, a subagent called ab_post, ab_update and ab_verdict on its own. It reached agentbook through the session's MCP servers, so in a Grok thread those calls would likely retitle the parent's thread and set its verdict. Not yet tried through agentbook, and not handled.
- **Codex Stop was tried for real once, in an app server of its own.** `turn/interrupt` stopped a subagent spawned there. One spawned by a `codex` CLI thread that agentbook's app server hasn't loaded may refuse, and the page says Codex couldn't stop it. OpenClaw's Stop is not tried, and Codex refuses direct messages to a subagent.

### Guests (built 2026-12-01)

An agent you @ into a thread is a subthread of kind Guest: in the side column's Subthreads, and on the feed under its host's card (since 2026-12-06 even when it needs you). "With" under the header stays: it's who's in the conversation, where × takes one out. `GuestLive` stays only on a thread of a person's own (a talk), whose guests are its agents, not its subthreads. A guest doesn't count as "replied" on its host's card. One taken out has its own feed card again. `parentOf` in `web/lib/subs.ts` says which thread a thread of its own is under.

Since 2026-12-02 (asked for: "I can't comment inline on them (like I can for subprocesses)") a guest has a card in the conversation, with Stop on its line while it works and a box that writes to it directly. It left the dock, which no kind uses now. While it starts it has no thread or label yet: it goes by its agent's name (`Sub.name`), never "null".

Since 2026-12-05 (asked for: "the subthread messages show in a sub-box, w/ a reply box of its own. If new messages pop up, they move forward in the thread history, and the agents should see each other context, but the messages SHOULD NOT BE MIXED") a guest's words, what you said to it and its questions are in its card only, not among its host's messages: the host's detail still has them, each with `guest` (`withGuests`), and `inCards` in `web/lib/subs.ts` says which the page leaves out of the conversation. The card sits at its latest message (`Sub.at`), so a new one moves it down; it starts open, with its latest three messages, what it's on, its open question and its box. A side thread's and a task's cards do the same, and what you sent on the side goes into its card once it's a thread (until then a line under it says how its start goes). On a feed card, a guest or a side thread with a message since the card's oldest shown one is a card there too, closed but for a question for you, with its latest reply under its line (`guestsCard` no longer cuts the host's own last messages to make room for a guest's). A thread open in a page's threads column (`BarOpen` in `web/components/pages/bar.tsx`) has the same cards, closed since the column is narrow (asked for 2026-12-05: "Fix the page's threads column too"). The agents' context is unchanged: the host hears its guests' words, and a guest its host's.

Since 2026-12-16 every card on a thread's page is under the conversation, by the reply box, whenever its subthread started (asked for: "subthreads should show on the bottom of the page"), but a subagent's that ended, done or not, which stays among the messages (asked for the same day: "can "done" subagents stay where they are in the conversation, instead of moving to the bottom?"). It stays where it ended (`settledAt` in `web/lib/subs.ts`), not where it started, so its card doesn't jump as it ends: what's said after goes below it, and it folds away with the older messages.

### Tabs (2026-12-17)

(Subagents, commands, monitors and processes had tabs too, for a day: see Background tasks, below.) Every subthread that's going has a tab over its thread's conversation, in place of the cards under it (said of those: "They feel like theyre the last message but they arent, then it's hard to read them"; picked over rows on the reply box that open beside the conversation: "love the tabs, let's go w that"). Mockup: [`mockups/subthread-rows`](../mockups/subthread-rows/README.md), B. On a 390px phone the thread's last message was 1,226px above its reply box with three open cards between; with tabs it's 10px.

- `components/thread/SubTabs.tsx` has the strip, which tab is open (a store by thread, so a line in the conversation or a row in the side column can open one: `openInTab`), and the lines for those that are over. `components/thread/SubPane.tsx` has what an open one shows, in three parts, as the Workbench and a page's column keep the box apart from what scrolls: `SubHead` (title, state, its buttons), `SubBody`, `SubFoot`.
- Only the thread's head and title are over the tabs. What it's about, its steps, results and changes, and its buttons are in its own tab ("shouuld this be part of the main conversation instead of being above the fold/tabs?"). Each tab has its own buttons under it ("these options should show UNDER the tabs no? And they dont apply to all the subagents"): Watch, Stop while it runs, and Archive on a side thread, a task or a guest. A subagent, a command or a process isn't a thread, so there's nothing to archive: it's a line once it ends. Pin and Hide place a card in the feed, which a subthread doesn't have. The Workbench and a page's column have the thread's own buttons elsewhere, and a subthread's in its tab.
- Order: needing you first, then the newest to start. Not by latest message, so a tab doesn't move under your finger. Nothing opens by itself after the first draw, either (but on a feed card you can't see, below): a question marks its tab.
- Since 2026-12-25 a thread opens on the tab with the latest message (`latestTab` in `web/lib/subs.ts`), at the end of the conversation (`startAtEnd` in `web/lib/scroll.ts`), not on its own at the top ("should open the tab w the latest activity instead of the first one. And it should start scrolled all the way down in the conversation"). One that needs you still goes first. An address that asks for something in the thread (a question, a message, a turn's changes) goes there instead, and a link from a subthread to its parent opens the parent's own tab (`threadOwnHref`).
- Feed cards too, since 2026-12-25 ("Make feed cards show the tab with the latest message too"): `useCardTabs` in `SubTabs.tsx`. A card stays in the list for hours, so a later message moves the card to its tab, but only while the card is below the screen or the page is hidden, and never with something unsent in the box that shows. Pin and Hide are on the thread's own tab, the first one, a click away then.
- One that's over (`settledAt`) has no tab but while you have it open. It's a line where it ended or was archived, and a row under Ended subthreads, which no longer lists the ones with a tab.
- A thread's own messages are read when its own tab is in view, a subthread's when that one's is.
- A feed card has a tab for one that runs, needs you, is unread or spoke since the oldest message the card shows (`onCard`). It had cards among its messages for some and an "N subthreads running" line for the rest.
- Chat keeps its one-line notes, Compact its yellow box, and the board's cards and the Inbox their status: none of them draws a conversation with a box under it to switch.
- Gone: `SubDock`, `SubMarks`, `SubsLine`, `SubCard`. On a thread of a person's own, someone's messages are still a card among the others (`PersonCard`): it has no agent whose conversation to keep apart.

### Background tasks (2026-12-17)

Only what you can write to has a tab. The rest (subagents, commands, monitors, processes: `inBackground` in `lib/subs.ts`) are the agent's own, and are rows at the end of its conversation while they run ("show the background tasks type in the agent conversation like before? A little activity indicator and a foldable subthread if they have steps to show but otherwise no reply box and no need for a tab for them. They should show pinned to the bottom of the conversation until they're done").

- `components/thread/BgTasks.tsx`: one box over the reply box, a row each, the oldest first: that it works, its kind's icon, its title, what it's on, its step and time, and Stop where its runtime has one. Not the cards they had, which were among the messages where they started and read as the last thing said.
- A row opens in place when there's something to read (`can.open`): steps, output, or what runs in a process. No link to its page, no Archive, no box. To say something about one, write to its agent, which hears which of its subagents run and how to reach them. The box on a subagent's page stays.
- Where the conversation scrolls in a box of its own (the Workbench, a page's column) the rows are the end of what scrolls, not over the reply box: in a page's column, five of them left no room for the messages.
- One that ended goes from the bottom. A subagent is a line where it ended, as before, which now opens under itself rather than in a tab, and stays open if you were reading it. The side column lists those apart: Ended subthreads, Ended background tasks.
- A thread with only background tasks has no tabs. In a subthread's tab, its own background tasks are at the end of its conversation.

## Open questions

1. ~~**The feed:** nest side threads and tasks under their parent, or keep their own cards?~~ Decided 2026-12-01: nest them (4a).
2. **Words:** "Subthread" for all of them, with kind labels Side thread, Task, Subagent, Command, Monitor, Process. "Subagent" would replace today's "worker".
3. ~~**Claude Code subagents:** try the hook route first.~~ Tried 2026-12-01: Stop works by it, messages don't (see above).
