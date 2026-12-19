# Pipelines

Open **Pipelines** next to **Routines** on your profile or in the phone menu. **Workflows** lists committed workflows across your workspaces. **Runs** shows recent executions across those workspaces, newest updates first. Choose a workspace to narrow either list, then a machine and folder if the workspace has multiple checkouts. Opening the catalog reads local Git objects and starts no agents.

You can also press **⌘K** or **Ctrl+K** and search for **Pipelines**. Older workspace and Settings links open the same workflow or run on the new tab.

## Review a change

1. Open [Review a change](../.agents/pipelines/review-change/factory.yaml) in the Agentbook checkout. Select a step to see the prompt, inputs, expected output and routes. Expand **Foreman** to read the worker instructions.
2. Choose **Run**, enter a local Git range such as `HEAD~1..HEAD` or paste a patch, then choose **Start run**. The machine must be online and have an active Codex agent.
3. Follow **Inspect the diff**. A finding leads to **Verify findings**. A clean diff goes straight to **Write the report**.
4. When **Needs you** appears, read the evidence. Enter corrections and select **Approve** to continue. **Reject** ends the run. A reply in the thread cannot approve a step.
5. Open **Runs** for earlier results and **Timeline** for individual attempts. **Thread** opens the private agent conversation. A pipeline update links back to the run. **Retry step** keeps the failed attempt. **Stop** closes the run and requests interruption of any active turn.

## Add a pipeline

Copy [the example directory](../.agents/pipelines/review-change/) to `.agents/pipelines/<name>/`. Set `repositories` to the GitHub owner and repository of the checkout, name the factory and edit the instructions. Commit the files and refresh **Pipelines**.

```text
.agents/pipelines/review-change/
  factory.yaml
  workers/reviewer/worker.md
```

Agentbook finds committed `factory.yaml` files anywhere below the workspace folder, starting with the root and `.agents/pipelines/`. The folder containing each manifest is the base for worker files and prompt paths. Discovery ignores unsaved and uncommitted changes. The manifest and worker use the [Open Factory Spec 0.2.0](https://github.com/warpdotdev/open-factory-spec/blob/131a6e04ef01c287967a0470a55a9cf48b05b907/SPEC.md). The pinned JSON schemas and license live in [schemas](../plugin/cli/pipelines/schemas/).

A runnable factory has one matching Git origin, one Codex foreman and a single blueprint with an unconditional start. Use `harness.model: ""` for the agent default. A stage can use a literal prompt or a relative prompt file. The agent reports evidence with `ab_pipeline_step`. For a conditional route the agent chooses the first match and explains why. After a gate, the owner chooses the route. Multiple gates run in order.

**Preview only** lists unmet requirements. You can inspect nested workflows, multiple workers, delegation, runners, scorers and other factory resources. This version cannot provision infrastructure, resolve imports, enforce custom network or credential policies, execute custom extensions, or activate automations. A malformed definition shows a diagnostic. Each factory is checked separately.

## Trust and recovery

- Run only instructions and checkouts you trust. The definition is pinned to the commit reviewed at launch. The agent sees the live working directory, including local changes, and its configured tools. Codex starts in Plan mode with a read-only filesystem sandbox. An approval advances the workflow and grants no extra tool permissions.
- The workspace owner controls runs through the usual machine gate and signing rules. Each run uses one private thread. Do not enter credentials. The machine stores the definition, input, evidence, decisions and attempts in its local database. Run history belongs to that workspace, machine and checkout.
- A run survives a page reload. Pending approvals survive a machine restart. A thread has three minutes to register. An idle turn without a result fails. After an hour without a result, Agentbook fails the attempt and asks Codex to stop the active turn. A run stops after 24 attempts including loops and retries. Waiting for a person has no timeout.
- If the machine stops after sending a decision but before recording delivery, Codex may already have acted. On restart, Agentbook marks the interrupted delivery as failed. Check **Thread** for tool calls before choosing **Retry step**. A retry includes the saved decision and can repeat work. Agentbook accepts one result per attempt.
- The catalog lists up to 40 factories. Each definition can read up to 160 files, 64 KiB per file and 256 KiB total. Use UTF-8 text and regular Git files. Aliases, symlinks, absolute paths and parent-directory traversal are rejected.

## Test locally

`node test/pipeline-factories.ts` exercises discovery, validation, transitions, history and workflow maps. `node test/pipelines.ts` uses a temporary repository, a test passkey, the server, the CLI, the actual MCP endpoint and a simulated Codex socket. `node test/pipeline-recovery.ts` interrupts deliveries and restarts the runner. `node test/pipelines-ui.ts` exercises a desktop and a phone-sized tab in headless Chrome. `node test/gate.ts` covers machine policy.
