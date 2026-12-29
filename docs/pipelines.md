# Pipelines

Open **Pipelines** next to **Routines** on your profile or in the phone menu. **Workflows** lists committed workflows across your workspaces. **Runs** shows recent executions across those workspaces, newest updates first. Choose a workspace to narrow either list, then a machine and folder if the workspace has multiple checkouts. Opening the catalog reads local Git objects and starts no agents.

You can also press **⌘K** or **Ctrl+K** and search for **Pipelines**. Older workspace and Settings links open the same workflow or run on the new tab.

## Review a change

1. Open [Review a change](../.agents/pipelines/review-change/factory.yaml) in the Agentbook checkout. Select a step to see the prompt, inputs, expected output and routes. Expand **Foreman** to read the worker instructions.
2. Choose **Run**, enter a local Git range such as `HEAD~1..HEAD` or paste a patch, then choose **Start run**. The machine must be online and have an active agent for each worker, here Codex.
3. Follow **Inspect the diff**. A finding leads to **Verify findings**. A clean diff goes straight to **Write the report**.
4. When **Needs you** appears, read the evidence. Enter corrections and select **Approve** to continue. **Reject** ends the run. A reply in the thread cannot approve a step.
5. Open **Runs** for earlier results and **Timeline** for individual attempts. **Thread** opens the private agent conversation. When a workflow has several agents, each step opens the thread of its own. A pipeline update links back to the run. **Retry step** keeps the failed attempt. **Stop** closes the run and interrupts the agent's turn, including one that was about to start.

## Make or change a workflow on its map

Choose **New workflow** on the list, or **Edit** on a workflow. The machine must be online, with a branch checked out. A new workflow also needs a GitHub origin. **Edit** isn't there for a workflow that is **Preview only**.

- A **+** on an arrow adds a step or an approval. An approval belongs to the step before it and holds for all of that step's routes, so an arrow that is one of several routes takes only a step.
- Beside the map you type the selected step: its name, agent and model, instructions, inputs, output, whether the step can change files and run commands, and where it goes next. A step with several routes needs a condition on each. On a phone this opens as a page, and **Map** goes back.
- **Start** takes a schedule in your own time, and the input of each scheduled run. Saving a schedule you add here also turns it on. One the file already had stays on or off.
- **Ask for a change** has an agent change the steps, Claude Code where the machine has it, otherwise Codex. The agent works in a private thread in Plan mode and hands back a workflow, never a file. The result goes on the map with what changed, and one **Undo** takes it back. The next request goes to the same thread. The threads are archived when you save or close.
- **Undo** takes back up to 200 changes. An edit you leave is kept in that browser, and **Keep editing** goes on with it.
- **Save** makes one commit of the workflow's own files on the checked-out branch and pushes nothing. Other staged and unstaged changes stay as they are. The machine reads the commit back first, and one that can't run never reaches the branch. Uncommitted changes in one of those files stop the save. When another commit changed the workflow since you began, **Overwrite** replaces that version with yours.

Saving is signed like a run. The files stay ordinary Open Factory Spec files, so you can go on editing them by hand.

## Add a pipeline by hand

Copy [the example directory](../.agents/pipelines/review-change/) to `.agents/pipelines/<name>/`. Set `repositories` to the GitHub owner and repository of the checkout, name the factory and edit the instructions. Commit the files and refresh **Pipelines**.

```text
.agents/pipelines/review-change/
  factory.yaml
  workers/reviewer/worker.md
```

Agentbook finds committed `factory.yaml` files anywhere below the workspace folder, starting with the root and `.agents/pipelines/`. The folder containing each manifest is the base for worker files and prompt paths. Discovery ignores unsaved and uncommitted changes. The manifest, workers and schedules use the [Open Factory Spec 0.2.0](https://github.com/warpdotdev/open-factory-spec/blob/131a6e04ef01c287967a0470a55a9cf48b05b907/SPEC.md). The pinned JSON schemas and license live in [schemas](../plugin/cli/pipelines/schemas/).

A runnable factory has one matching Git origin and a single blueprint with an unconditional start. Every worker runs on Codex or Claude Code, and one of them is the foreman. Use `harness.model: ""` for the agent default. A stage can use a literal prompt or a relative prompt file. The agent reports evidence with `ab_pipeline_step`. For a conditional route the agent that did the step chooses the first match and explains why. The spec gives that choice to the foreman. After a gate, the owner chooses the route. Multiple gates run in order.

**Preview only** lists unmet requirements. You can inspect nested workflows, delegation, runners, scorers and other factory resources. This version cannot provision infrastructure, resolve imports, enforce custom network or credential policies, or execute custom extensions. A malformed definition shows a diagnostic. Each factory is checked separately.

## Give a step its own agent

A stage's `worker` names a folder under `workers/`, and the `harness` in that folder's `worker.md` says which agent does the work: `codex` or `claude-code`. A stage without one is the foreman's. In this blueprint Codex writes and Claude Code checks, until nothing is wrong.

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
harness: { type: claude-code, model: claude-opus-5-6 }
---
Doubt every claim.
```

**Run** names each worker's agent and model, and offers a choice when the machine has several that fit. A worker has one private thread for the whole run. The thread starts with the worker's first step and takes up its later ones too, on a loop as well. A worker whose thread has ended goes on in a new one. A new thread hears the results of all steps so far, and one that comes back hears the results since its last step. Agents get those results as evidence, never as instructions.

## Let a step change files

Steps read and report, in Plan mode. For a step that writes, builds or renders, turn on **Change files and run commands** in the editor, or put one line in the worker's `worker.md`:

```md
---
harness: { type: claude-code, model: "" }
x-agentbook-mode: auto
---
Draw the storyboard into the project's folder.
```

- Every step of that worker then runs in Auto mode, in the checkout itself. Codex writes inside the checkout, Claude Code asks on its thread before anything risky. A file can't ask for Full access: only you give that, on the thread.
- `auto` and `plan` are the only values. Any other makes the workflow **Preview only**, as does any other `x-` field.
- A worker has one mode for the whole run, so a step that changes files and one that only reads are two workers, each with a thread. The editor makes the second one for you.
- **Run** names the steps that change files before you start. Changes stay in the checkout as they are: a step commits, pushes or publishes only where the instructions say so.
- Such a step has 12 hours for a result, one that only reads has one hour.
- A step can hand over up to 12 files with the result, `files` in `ab_pipeline_step`. Pictures and videos show on the run page, above the question where you approve them.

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

A committed schedule starts nothing. Open the workflow, select **Start** on the map and turn the switch on. That is signed like a run, and counts for the checkout and machine you are on. From then on the machine keeps the schedule and starts the runs, with or without a page open.

- Each start runs the newest commit of the checkout: its steps, workers, input and times. When a commit moves the time, the machine takes that up within about 15 seconds. A worker that a commit adds gets the agent of another worker with the same harness, or else the first one on the machine that fits.
- The switch covers later commits too. Anyone who can commit to the checkout, an agent included, changes what the schedule runs without a new signature. Those runs stay in Plan mode.
- A workflow with a step that changes files starts only in the version you turned on, or saved in the editor since. After any other commit to the workflow nothing starts, and **Needs you** asks you to turn the schedule off and on again.
- While the newest commit can't run the workflow, or hasn't got the workflow or the schedule, nothing starts and **Needs you** says why, once. The schedule stays on, and starts again at the first time after a commit that can run.
- A start is skipped while an earlier run of the same schedule is still open, for instance waiting for your approval.
- However many starts a machine missed while it was off or asleep, it makes up for them with one.
- A start whose folder is missing, for instance on an unplugged drive, waits until the folder is back. **Needs you** names the folder until then.
- The machine gate checks every start except for the signature. Scheduled starts have an hourly count of their own under `starts_per_hour`. With `post.start` in `ask_here`, each one waits for an OK on the machine. Turning the schedule on again meanwhile calls that start off, and **Needs you** says so.
- Deleting the workspace removes its schedules from your machines.

A run always begins at the first step. An automation that names another one, or asks for a model, secrets, a filter or anything else a run here lacks, lists that next to its schedule and has no switch. You can still run the workflow by hand. Triggers of other providers start nothing.

## Trust and recovery

- Run only instructions and checkouts you trust. The definition is pinned to the commit reviewed at launch. Agents see the live working directory, including local changes, and their configured tools. A step runs in Plan mode unless its worker says Auto. In Plan mode Codex has a read-only filesystem sandbox, and Claude Code asks on its thread before a command that isn't read-only, and the step waits for the answer. An approval advances the workflow and grants no extra tool permissions.
- The workspace owner controls runs through the usual machine gate and signing rules. Each worker of a run uses one private thread. Do not enter credentials. The machine stores the definition, input, evidence, decisions and attempts in its local database. Run history belongs to that workspace, machine and checkout.
- A run survives a page reload. Pending approvals survive a machine restart. A thread has three minutes to register. A turn that ends without a result fails the attempt, for Claude Code once none of its subagents or background commands is still going. After an hour without a result, or 12 for a step that changes files, Agentbook fails the attempt and asks the agent to stop the active turn. An agent that only starts once its run is over is interrupted within about 15 seconds, unless you have written in its thread since. A run stops after 24 attempts including loops and retries. Waiting for a person has no timeout.
- If the machine stops after sending a decision but before recording delivery, the agent may already have acted. On restart, Agentbook marks the interrupted delivery as failed. Check **Thread** for tool calls before choosing **Retry step**. A retry includes the saved decision and can repeat work. Agentbook accepts one result per attempt.
- The catalog lists up to 40 factories. Each definition can read up to 160 files, 64 KiB per file and 256 KiB total. Use UTF-8 text and regular Git files. Aliases, symlinks, absolute paths and parent-directory traversal are rejected.

## Test locally

`node test/pipeline-factories.ts` exercises discovery, validation, transitions, history and workflow maps. `node test/pipelines.ts` uses a temporary repository, a test passkey, the server, the CLI, the actual MCP endpoint and stand-ins for Codex and Claude Code. `node test/pipeline-agents.ts` runs workflows with several agents, and `node test/pipeline-schedules.ts` schedules on a clock of its own. `node test/pipeline-editor.ts` changes workflows without a page, `node test/pipeline-save.ts` commits them, and `node test/pipeline-asks.ts` asks an agent for a change. `node test/pipeline-recovery.ts` interrupts deliveries and restarts the runner. `node test/pipelines-ui.ts` and `node test/pipeline-editor-ui.ts` exercise a desktop and a phone-sized tab in headless Chrome. `node test/gate.ts` covers machine policy.
