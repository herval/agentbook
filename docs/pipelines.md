# Pipelines

A pipeline is a row of steps, each done by one of your agents, with approvals where you want a look before the work goes on. A pipeline is kept in your repository, as [Open Factory Spec](https://github.com/warpdotdev/open-factory-spec/blob/131a6e04ef01c287967a0470a55a9cf48b05b907/SPEC.md) files, so a change to one is a commit. A run of one is a single thread.

Open **Pipelines** next to **Routines** on your profile or in the phone menu, or press **⌘K** or **Ctrl+K** and search for **Pipelines**. The list has the pipelines committed in your workspaces' checkouts, each as its row of steps, with how the last run went. **Runs** lists the runs of all of them, newest updates first. Pick a workspace to narrow either list. Opening the list reads local Git objects and starts no agents.

## Run one

1. Press **Run** on a pipeline, type what to work on and press **Start**. The dialog names the steps with Full access. The machine must be online and have an active agent for each step.
2. The run is one thread, on your feed like any other: named after the pipeline and titled with the first line you typed. The pipeline's row is on the card and at the top of the thread, on a phone too. The step at work has a ring, one that's done a check, one that waits for you a hand. The row is saved with the thread, so it shows with the machine off as well.
3. Under the row is the run's conversation: what you typed, each step's result with its files, what you decided, and what failed.
4. Each step works in a thread of its own, under the run's. Press a step's face to read that thread, the step's instructions included.
5. At an approval the run asks you on its thread, so the question is on your bell, in **Needs you** and on your phone.

To try one, open [Review a change](../.agents/pipelines/review-change/factory.yaml) in agentbook's own checkout, and give it a Git range such as `HEAD~1..HEAD` or a pasted patch. A finding leads to **Verify findings**, and then to your approval. A clean diff goes straight to **Write the report**.

## Steer a run

- **Approve** goes on, with a note or without. **Send back** gives the work back to any step that already ran, with your note if you wrote one. When the last approval of a step can lead to several steps, you pick which. Only you can answer: no agent can, and a reply on a step's thread approves nothing.
- **Stop** interrupts the agent at work and keeps the run's place. A command Codex has already started goes on to its end, as on any Codex thread. **Go on** starts that step again, or asks for the same approval again.
- A step that failed says why. **Retry** tries again, with a note if you have an answer to what the agent asks there, and with the same agent or with another agent, model, effort or access that you pick.
- A step that hasn't started can take another agent, model, effort or access as well: press its face, then the chip under its instructions. The pick holds for this run alone.
- What you write on the run goes to the step at work. What you haven't sent yet is still in the box as the next step starts, and is your note when the run asks for an approval or a step fails.
- **Run again**, on a run that's over, starts the pipeline as it is now, with the same input filled in.
- A run has room for 24 steps, with loops, retries and what you send back included.
- Archiving a run stops it. With the machine off, the run stops once the machine is back. **Go on** or **Retry** on an archived run brings it back to your feed.
- A run's steps go where the run goes: hide the run and they're hidden too. A workspace and a machine count the run as one thread.

Sharing a run shows people the row and the results. The steps' threads and their instructions stay private: people see that a step is at work, and not what the step is doing. When a step fails they read what its agent said of that, or "Ended without a result." where your machine ended the step, for a reason only you see. Only you can steer the run.

A run counts as one start toward [`starts_per_hour`](machines.md#the-gate), however many steps it has. **Retry** and **Go on** count as one each.

## Make or change a pipeline

Press **New pipeline** on the list, or the name of one that's there. The machine must be online, with a branch checked out. A new pipeline also needs a GitHub origin. One that is **Preview only** can't be changed here.

- The row is at the top. A **+** on an arrow adds a step or an approval. An approval belongs to the step before it and holds for all of that step's routes, so an arrow that is one of several routes takes only a step. When several routes go to the same step they share an arrow, and a step added there is on all of them. An open lock marks a step with Full access.
- Under the row is the step you picked: its instructions on the left, and on the right who does it, with the agent, model, effort and access, and where it goes next. A step with several routes needs a condition on each.
- **Start**, the first face, takes a schedule in your own time with the input of each scheduled run, and what **Run** asks for. Saving a schedule you add here also turns it on. One that's saved has a switch that works at once, for the version that's saved.
- **Ask for a change** has an agent change the steps, Claude Code where the machine has it, otherwise Codex. The agent works in a private thread in Plan mode and hands back a pipeline, never a file. The result goes on the row with what changed, and one **Undo** takes it back. The next request goes to the same thread. The threads are archived once you save, or leave with nothing changed.
- **Undo** takes back up to 200 changes. An edit you leave is kept in that browser, and is there when you open the pipeline again.
- **Save** makes one commit of the pipeline's own files on the checked-out branch and pushes nothing. Other staged and unstaged changes stay as they are. The machine reads the commit back first, and one that can't run never reaches the branch. Uncommitted changes in one of those files stop the save. When another commit changed the pipeline since you began, **Overwrite** replaces that version with yours, and undoing your changes shows you that version.
- **Run** with changes that aren't saved says **Save and start**, and makes that commit first.

Saving is signed like a run. The files stay ordinary Open Factory Spec files, so you can go on editing them by hand.

## Add a pipeline by hand

Copy [the example directory](../.agents/pipelines/review-change/) to `.agents/pipelines/<name>/`. Set `repositories` to the GitHub owner and repository of the checkout, name the factory and edit the instructions. Commit the files and refresh **Pipelines**.

```text
.agents/pipelines/review-change/
  factory.yaml
  workers/reviewer/worker.md
```

Agentbook finds committed `factory.yaml` files anywhere below the workspace folder, starting with the root and `.agents/pipelines/`. The folder containing each manifest is the base for worker files and prompt paths. Discovery ignores unsaved and uncommitted changes. The manifest, workers and schedules use the Open Factory Spec 0.2.0. The pinned JSON schemas and license live in [schemas](../plugin/cli/pipelines/schemas/).

A runnable factory has one matching Git origin and a single blueprint with an unconditional start. Every worker runs on an agent that can do a step ([below](#what-a-step-runs-on)), and one of them is the foreman. A stage can use a literal prompt or a relative prompt file. The agent reports evidence with `ab_pipeline_step`. For a conditional route the agent that did the step chooses the first match and explains why. The spec gives that choice to the foreman. After a gate, the owner chooses the route. Multiple gates run in order.

**Preview only** lists unmet requirements. You can inspect nested workflows, delegation, runners, scorers and other factory resources. This version cannot provision infrastructure, resolve imports, enforce custom network or credential policies, or execute custom extensions. A malformed definition shows a diagnostic. Each factory is checked separately.

## What a step runs on

A stage's `worker` names a folder under `workers/`, and that folder's `worker.md` says what the work runs on. A stage without one is the foreman's. In this blueprint Codex writes and Claude Code checks, until nothing is wrong.

```yaml
workerDefaults:
  harness: { type: codex, model: "" }
blueprint:
  worker: writer
  start: { to: draft }
  stages:
    draft:
      worker: writer
      prompt: Write the answer.
      to: check
    check:
      worker: checker
      prompt: Find what is wrong.
      to:
        - { stage: draft, when: Something is wrong }
        - { stage: end, when: Nothing is wrong }
```

```md
---
harness: { type: claude-code, model: claude-opus-5-6, reasoningLevel: high }
x-agentbook-mode: ask
---
Doubt every claim.
```

- `type` is the agent: `claude-code`, `codex`, `antigravity`, `grok`, `dsh` (DeepSeek), `hermes`, or for one that runs over ACP its id in the ACP registry (`opencode`), or the name you added it with. OpenClaw can't do a step, because it works in its own folder and not in your repository.
- `model` is one of that agent's, or `""` for its default. In Plan, Claude Code answers for `haiku` with Sonnet. The full name, `claude-haiku-5-5`, stays Haiku.
- `reasoningLevel` is the effort, in the agent's own words (`low`, `high`). Leave the line out for its default.
- `x-agentbook-mode` is the access: `plan`, `ask`, `auto` or `full` ([below](#what-a-step-may-do)). Any other value makes the pipeline **Preview only**, as does any other `x-` field.

A worker has one agent, model, effort and access, so two steps that differ in one of these are two workers. The editor makes the second one for you.

The file says which kind of agent does a step, never which of yours, since other people read the file. Your pick, one of two Claudes for instance, is kept on the machine for that checkout and pipeline. Without a pick, the first active agent of that kind there does the step. When the agent that has a step is no longer active, or is gone from the machine, the run or the schedule says so and doesn't start, until you pick another agent. The step never passes to another account by itself.

A step's new thread is told what you typed, the results so far with the files handed over, your approvals, and what you wrote with **Retry**. Agents get the results as evidence, never as instructions. A step that comes round again, in a loop, sent back or tried again, goes on in the thread it had, so it remembers its first try. It gets a new thread when that one has ended, or when you gave the step another agent, model, effort or access.

## What a step may do

- **Plan** reads and reports, and has one hour for a result. A worker whose file names no access has this. Antigravity asks before every command there, so a step of one is told to read with the agent's own tools. When the agent runs a command all the same, the run waits for your answer.
- **Ask**, **Auto** and **Full access** can change files in the checkout and run commands, and have 12 hours. They mean what they mean on any thread ([Access](threads.md#starting-sessions)): in Full access nothing is asked.
- Grok and Hermes have no Plan mode. Their steps start at Ask and follow the rules for steps that change files. So does a step of an ACP agent that has no modes at all: agentbook asks you before writing a file or running a command for that agent.
- A step starts in its access or not at all: when an agent can't be put in its mode, the step fails instead of going on in another one. The same holds when its thread goes on, for instance after the machine restarted.
- What a step asks you on its thread shows on the run's too, and the run then says **Needs you**.
- Anyone who can commit to the repository can ask for Full access in the file. Two checks stand in between: **Run** names the steps with Full access before you start, and a schedule runs only the version you turned on or saved in the editor.
- Claude Code starts nothing in Full access until you have accepted its warning. A step it refused for that shows the warning, with **Accept and retry**.
- Changes stay in the checkout as they are: a step commits, pushes or publishes only where the instructions say so.
- A step can hand over up to 12 files with the result: those its agent names in `files` in `ab_pipeline_step`, and those it sends with `ab_file` while it works. Pictures and videos show beside the result on the run's thread, above the question where you approve them. The next steps are told where the files are.

## Start on a schedule

Add `automations/<name>/automation.md` next to `workers/`. The text below the header is the input of each run.

```md
---
displayName: Every morning
triggers:
  - provider: schedule
    event: cron_fired
    schedule: { cron: "0 9 * * 1-5" }
---
What changed since yesterday?
```

The spec reads crons in UTC. A cron has five fields, or is a name such as `@daily`, or an interval such as `@every 90m` between a minute and a year. The page shows the times in your own time zone, where they move by an hour when daylight saving starts or ends.

A committed schedule starts nothing. Open the pipeline, press **Start** on its row and turn the switch on. That is signed like a run, and counts for the checkout and machine you are on. From then on the machine keeps the schedule and starts the runs, with or without a page open.

- Each start runs the newest commit of the checkout: its steps, workers, input and times. When a commit moves the time, the machine takes that up within about 15 seconds. A step that a commit adds gets an agent the schedule already has for another step of that kind, or else the first one on the machine that fits.
- The switch covers later commits too, while every step is in Plan. Anyone who can commit to the checkout, an agent included, then changes what the schedule runs without a new signature.
- A pipeline with a step that can change files starts only in the version you turned on, or saved in the editor since. After any other commit to the pipeline nothing starts, and **Needs you** asks you to turn the schedule off and on again.
- While the newest commit can't run the pipeline, or hasn't got the pipeline or the schedule, nothing starts and **Needs you** says why, once. The schedule stays on, and starts again at the first time after a commit that can run.
- A start is skipped while an earlier run of the same schedule is still open, for instance waiting for your approval.
- However many starts a machine missed while it was off or asleep, it makes up for them with one.
- A start whose folder is missing, for instance on an unplugged drive, waits until the folder is back. **Needs you** names the folder until then.
- The machine gate checks every start except for the signature. Scheduled starts have an hourly count of their own under `starts_per_hour`. With `post.start` in `ask_here`, each one waits for an OK on the machine. Turning the schedule on again meanwhile calls that start off, and **Needs you** says so.
- Deleting the workspace removes its schedules from your machines.

A run always begins at the first step. An automation that names another one, or asks for a model, secrets, a filter or anything else a run here lacks, lists that next to its schedule and has no switch. You can still run the pipeline by hand. Triggers of other providers start nothing.

## Trust and recovery

- Run only instructions and checkouts you trust. The definition is pinned to the commit reviewed at launch. Agents see the live working directory, including local changes, and their configured tools. In Plan mode Codex has a read-only filesystem sandbox, and Claude Code asks before a command that isn't read-only, and the step waits for the answer. An approval advances the pipeline and grants no extra tool permissions.
- The workspace owner controls runs through the usual machine gate and signing rules. Do not enter credentials. The machine stores the definition, input, evidence, decisions and attempts in its local database. Run history belongs to that workspace, machine and checkout.
- A run survives a page reload. Pending approvals survive a machine restart. An agent has three minutes to start. A turn that ends without a result fails the step, for Claude Code once none of its subagents or background commands is still going. After an hour without a result, or 12 for a step that can change files, Agentbook fails the step and asks the agent to stop. An agent that only starts once its run is over is interrupted within about 15 seconds, unless you have written in its thread since. Waiting for a person has no timeout.
- If the machine stops after sending a decision but before recording delivery, the agent may already have acted. On restart, Agentbook marks the interrupted delivery as failed. Look for tool calls in the step's thread before you press **Retry**, which can repeat work. Agentbook accepts one result per attempt.
- The catalog lists up to 40 factories. Each definition can read up to 160 files, 64 KiB per file and 256 KiB total. Use UTF-8 text and regular Git files. Aliases, symlinks, absolute paths and parent-directory traversal are rejected.

## Older runs and machines

A run from before a run was one thread keeps the page it had, under **Runs**. A machine whose agentbook-cli is older than that goes on as it did: its runs have that page, its steps are done by Claude Code or Codex in Plan or Auto, and its editor has no effort. Update agentbook-cli there for the rest.

## How it's built

A run is a thread of a runtime of agentbook's own (`plugin/cli/runtimes/pipeline/`), whose agent is on no list people or agents pick from. The runs themselves are in `plugin/cli/pipelines/`: `engine.ts` has what a run can do next, `runner.ts` gives the steps to their agents, `thread.ts` writes the run's thread, and `factory.ts` reads the files. The row is laid out in `web/components/pipelines/row.ts` and drawn in `Row.tsx`, on the card, the thread, the list and in the editor. [mockups/pipeline-runs](../mockups/pipeline-runs/) is the clickable mock both follow.

## Test locally

- `node test/pipelines.ts` runs one from start to end with a temporary repository, a test passkey, the server, the CLI, the actual MCP endpoint and stand-ins for Codex and Claude Code. It also goes through every list the runs' own agent must not be on.
- `node test/pipeline-threads.ts` has a run's thread and its steps' threads, `node test/pipeline-row.ts` how the row is laid out, `node test/pipeline-lists.ts` where a run stands for its steps on the feed and in the sidebar, and `node test/pipeline-kinds.ts` a step for each type of agent, played by its stand-in.
- `node test/pipeline-agents.ts` runs pipelines with several agents, and `node test/pipeline-recovery.ts` interrupts deliveries and restarts the runner.
- `node test/pipeline-factories.ts` has discovery, validation, transitions and history, and `node test/pipeline-schedules.ts` schedules on a clock of its own.
- `node test/pipeline-editor.ts` changes pipelines without a page, `node test/pipeline-save.ts` commits them, and `node test/pipeline-asks.ts` asks an agent for a change.
- `node test/pipelines-ui.ts` (the list and Run), `node test/pipeline-run-ui.ts` (steering a run) and `node test/pipeline-editor-ui.ts` (the editor) use a desktop and a phone-sized tab in headless Chrome.
- `node test/gate.ts` covers machine policy.
