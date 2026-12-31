// What the spec's drawings and lists say. The group, its threads and its numbers are made up, but for ROUNDS and RUNS:
// those were measured on 29 December 2026, ROUNDS with Claude Code 2.1.358 (Haiku) and Codex 0.180.0 (GPT-6-Luna), each
// with a goal only another worker could meet.
const WHO = {
  claude: { name: "Claude", model: "Opus", on: "orchard" },
  codex: { name: "Codex", model: "GPT-6-Luna", on: "orchard" },
};
const GROUP = "platform cleanup";
const GOAL = "A CI run on platform takes under 10 minutes, from 24 now";
const LEAD = { who: "claude", bird: "kestrel" };
// The threads that work on it.
const THREADS = [
  { who: "codex", bird: "teal", title: "Time every CI step" },
  { who: "claude", bird: "robin", title: "Split core-api's tests across 4 runners" },
  { who: "codex", bird: "stork", title: "Cache the Docker layers" },
];
// The lead's plan, a step for each thread it would start or message. `there`: one that's there already.
const PLAN = [
  { title: "Time every CI step", who: "codex" },
  { title: "Split core-api's tests across 4 runners", who: "claude" },
  { title: "Cache the Docker layers", who: "codex" },
  { title: "Cut dead tests from core-api", who: "claude", there: "Claude finch" },
];

// What the lead booked on Tasks: the day it's for, and who does it (an agent, "you", or someone in the group).
const BOOKED = [
  { title: "Pick the two runners that get 8 cores", day: "Today", who: "you" },
  { title: "Show the app team how to run one test file", day: "Mon", who: "@ines" },
  { title: "Time CI again after a week of merges", day: "Jan 8", who: "codex" },
  { title: "Time every CI step", who: "codex", done: true },
];

// What the lead's own checks said before the one on the bar, the latest first.
const EARLIER = [
  ["11:20", "Not met yet: a run takes 22 minutes."],
  ["10:41", "Not met yet: a run takes 24 minutes."],
];

// The goal's bar in each state: its look, what the bar says, the button on it, and what the app does then.
const STATES = [
  ["live", "Working", "Not met yet: a run takes 19 minutes.", "8m", "Pause", "A round is going. The second line is the agent's own reason, word for word."],
  ["asleep", "Waiting for 3 threads", "Not met yet: a run takes 19 minutes.", "1h 20m", "Pause", "Asleep: no rounds and no tokens until one of them has news. With nothing to do before a task booked for Friday, the bar says Waiting until Fri, Jan 8."],
  ["needs", "Needs you", "Which two runners get 8 cores?", "1h 35m", "Answer", "The lead asks, or passes on what one of its threads asked. Your answer goes to the one that asked."],
  ["paused", "Paused", "3 threads still work.", "1h 40m", "Resume", "You pressed Pause, or Stop. No new rounds, and its threads go on."],
  ["stuck", "Stuck", "No runner has 8 cores.", "1h 50m", "Message", "Three rounds that only talked, five with one reason and no file changed, or the agent itself says the goal can't be met. Anything you say sets it going again."],
  ["over", "Stopped after 40 rounds", "Not met yet: a run takes 11 minutes.", "2h 30m", "Go on", "The limit you set, or a stop rule in the goal's own words. Never shown as done."],
  ["done", "Done", "3 runs on main took 9 minutes or less.", "3h 10m", "Reopen", "The agent's check says met. Reopen asks what's missing, and sets the goal again with that."],
];

// What a lead can do, how much of that is built, and what it takes below Admin.
const POWERS = [
  ["Start a thread for each job, with any of your agents, and subthreads of its own", "Built. An agent from outside the group sees the group in that thread only, while the goal runs.", "In the plan you OK"],
  ["Message, stop and archive the group's threads", "Built.", "Free for its own and what's in the plan, else asks"],
  ["Book tasks for an agent, for you or for someone in the group, each with a day", "Built. The lead starts its own on the day, and a person finds theirs on Needs you.", "Free for an agent and for you, asks before others get work"],
  ["Tick tasks off, and reopen them", "Built.", "Free for its own, else asks"],
  ["Make, change and archive artifacts in the group", "Built.", "Free for its own, else asks"],
  ["Write the group's files", "Built, with every version kept. The brief stays yours to write.", "Free"],
  ["Answer its threads' questions about the work", "Built. One it leaves for 10 minutes comes to you.", "Free. Permissions still come to you"],
];

// One minute of waiting. `at`: when each round ended, in seconds; `news`: when the message came; `met`: the round that
// met the goal.
const ROUNDS = [
  { name: "Claude Code, left alone", says: "15 rounds, then Claude Code cuts the loop", at: [6.5, 10.3, 14.4, 17.9, 21.2, 24.7, 29.9, 33.7, 37.4, 41, 44.6, 48.2, 52.4, 56.6, 60.3], waste: true },
  { name: "Claude Code, put to sleep", says: "1 round, then nothing until the news", at: [8.5], news: 18.7, met: 25.7 },
  { name: "Codex, left alone", says: "a round every 6 seconds, until I paused the try", at: [6.4, 12.4, 18.9], waste: true },
  { name: "Codex, put to sleep", says: "1 round, then nothing until the news", at: [6.6], news: 12.7, after: [19.3, 27.7], met: 38.1 },
];

// The three real leads, all at once on one machine: the agent, its model, the seconds from Start goal to Done, and its
// rounds as it counts them.
const RUNS = [
  ["Codex", "GPT-6-Luna", 60, 3],
  ["Claude Code", "Haiku", 91, 4],
  ["Hermes", "its own model", 123, 1],
];

// The example afternoon, in minutes from 14:05: when the lead is awake, and each thread's work ([from, to], and "asks").
const LANES = {
  long: 190,
  marks: [[0, "14:05"], [60, "15:05"], [120, "16:05"], [190, "17:15"]],
  lead: [[0, 8], [33, 36], [77, 79], [122, 125], [178, 190]],
  threads: [
    ["Codex teal", "times the CI steps", [[8, 33]]],
    ["Codex stork", "caches the Docker layers", [[8, 77]]],
    ["Claude robin", "splits the tests, and asks you once", [[36, 88], [88, 100, "asks"], [100, 122]]],
    ["Claude finch", "cuts dead tests, since before the goal", [[0, 178]]],
  ],
};

const AGENTS = [
  { name: "Claude Code", docs: "https://code.claude.com/docs/en/goal", how: "Tried, 2.1.358", rows: [
    ["Start", "`/goal` and the end state as the first message."],
    ["Sleep", "When the lead has to wait, agentbook's Stop hook answers `continue: false`. The turn ends and the goal stays set."],
    ["Wake", "Any message. The goal goes on from there."],
    ["Read", "`goal_status` lines in the transcript: met or not, the reason, rounds, tokens, time."],
    ["Judge", "A small model of its own that only reads the conversation, so the lead has to show its proof there."],
    ["Catch", "Waiting rules written into the goal make the check call it met, so the goal holds only the end state. And a side thread copies the goal along, so agentbook holds it there."],
  ] },
  { name: "Codex", docs: "https://developers.openai.com/cookbook/examples/codex/using_goals_in_codex", how: "Tried, 0.180.0", rows: [
    ["Start", "`thread/goal/set` with the end state, and Codex starts the first round itself."],
    ["Sleep", "`status: \"paused\"`, sent before the turn ends and marked automatic. Unmarked, Codex tells its agent that you paused the goal."],
    ["Wake", "The news as a message, and `status: \"active\"` right after."],
    ["Read", "`thread/goal/updated`: status, tokens, seconds. No reason comes with that, so the bar shows the lead's last line."],
    ["Judge", "Codex, after an audit of its own."],
    ["Catch", "It went two more rounds after the goal was true before it said so. It takes a token budget."],
  ] },
  { name: "Hermes", how: "Tried, 1.0.8", rows: [
    ["Start", "`/goal --` and the end state, as a message over ACP. The first round follows by itself a few seconds later."],
    ["Sleep", "`/goal wait`, with the process to wait for and why."],
    ["Wake", "`/goal unwait`, then the news as a message."],
    ["Read", "Its own database: status, turns, the judge's reason."],
    ["Judge", "A second model, after each turn. It can also say wait, blocked or needs you."],
    ["Catch", "A message sent into a running round pauses the goal, so agentbook sets it going again. Rounds run in Hermes's gateway and go on while agentbook restarts, so Stop ends one there. It stops after 250 turns, and a chat in its gateway can't take a goal."],
  ] },
  { name: "OpenClaw", docs: "https://docs.openclaw.ai/tools/goal.md", how: "Tried", text: "`/goal` only keeps the words, and nothing goes round for them. It runs on agentbook's own loop, over the gateway agentbook already talks to." },
  { name: "Grok Build", docs: "https://x.ai/news/introducing-goal", how: "Tried", text: "`/goal` runs the whole goal as one turn, so it can't sleep between rounds. It runs on agentbook's own loop." },
  { name: "Antigravity", docs: "https://antigravity.google/docs/commands/goal/", how: "Tried", text: "`/goal`, but no pause, so it can't sleep. It runs on agentbook's own loop: after each turn it's asked whether the goal is met, and answers with proof." },
  { name: "opencode, Devin, Rivet, DSH and bots", how: "No /goal found", text: "agentbook's own loop, with the same sleep and the same bar. After each turn it asks whether the goal is met, and the agent answers with proof. It stops after 3 rounds with nothing new." },
];

const STEPS = [
  ["The goal on the thread, for Claude Code, Codex and Hermes", "Built", "Set, sleep, wake and read back, and the bar on the thread and its card. A goal you type in a terminal shows up too, gives the thread no reach, and is paused once nothing goes on with it there.", "plugin/cli/goals.ts, plugin/shared/goals.ts, plugin/cli/runtimes/claude-code/goal.ts, plugin/cli/runtimes/codex/goal.ts, plugin/cli/runtimes/hermes/goal.ts, web/components/thread/GoalBar.tsx"],
  ["The menu on Start, and /goal typed", "Built", "Access goes to Admin with Start as a goal, unless you picked one, and back with Start thread.", "web/components/bar/StartButton.tsx, web/components/bar/compose-state.ts, web/components/Composer.tsx, server/api/launch.ts, server/api/goals.ts"],
  ["Reach from the goal, and asking below Admin", "Built", "The plan you OK once, and the asks outside it.", "server/core/reach.ts, server/core/may.ts, server/api/lead-asks.ts, server/api/admin-threads.ts, web/components/post/PlanSteps.tsx"],
  ["Tasks a lead can book", "Built", "For an agent, a person or nobody yet, with a day, and changed later. Pressing the bar lists them, each with the thread on it. You can give any task a day or a person yourself too.", "server/api/task-booking.ts, server/api/task-days.ts, plugin/cli/tools/tasks.ts, web/components/tasks/Booked.tsx"],
  ["A goal from a task's title, and the group's list", "Small", "The task's box asks only for what the title leaves out. The group shows its goals and who leads.", "web/views/tasks/TaskPage.tsx, web/components/groups/Home.tsx"],
  ["agentbook's own loop, for Antigravity, Grok Build and OpenClaw", "Built", "After each turn it asks whether the goal is met. The rest (opencode, Devin, Rivet, DSH, bots) can have the same, once each is tried for real.", "plugin/cli/runtimes/kit/goal.ts, plugin/cli/runtimes/antigravity, plugin/cli/runtimes/grok, plugin/cli/runtimes/openclaw"],
];

const CALLS = [
  ["Below Admin, what asks?", "The plan once, then only what isn't in the plan.", "Every start, every message and every tick."],
  ["Can a lead bring in an agent you never put in the group?", "Yes, for that one thread, while the goal runs.", "No, only the agents already in the group."],
  ["Who hears a thread's question first?", "Its lead, who answers or passes it on. After 10 minutes without a word the question is yours.", "You."],
  ["What does a goal started on the feed lead?", "Only what it starts, as there's no group to run.", "All your threads on that machine, as Admin on the feed does."],
  ["What does Stop do to a goal?", "Pauses it until you press Resume. A message in between gets an answer, and the goal stays paused.", "Stops the turn, and the goal goes on with the next message."],
  ["What does picking Start as a goal do?", "Turns the button into Start goal, so you can still write and change Access.", "Starts at once."],
  ["What does a plain Allow cover?", "This once, for a start, a stop or an archive. From then on, for a message to that thread, a change to that artifact or a tick on that task.", "Always this once."],
  ["Is a lead that waits at work?", "Yes, in lists and counts, since its threads are at work. Not while it waits for a day or a person.", "No, it counts as idle until there's news."],
  ["When does a booked day start?", "At 9:00 on the computer agentbook runs on.", "At midnight, or at a time set on each task."],
  ["Who starts a booked task?", "The lead, so its plan and your OKs still hold. With no lead left, the task goes on your Needs you.", "agentbook, by itself."],
  ["Can a lead give work to other people?", "Yes, to anyone in the group, and it asks you first below Admin.", "Only to you."],
];
