# Flows

Open **Flows** in the sidebar. A scheduled prompt or script is a flow with one step. Add steps to the same flow to keep the schedule, links and earlier runs. Saved pipelines and jobs from other schedulers appear in the same list. Old routine and pipeline links still open.

## The list

Each row shows the last thing the flow found, in the flow's own words, with the date of that result. Runs since then that found nothing new are counted beside the date. A flow whose last run failed is at the top and says why. What waits for you and what runs now are above the list. One-off flows that have run, paused flows and archived ones are folded below.

- **Runs** on a row opens the flow: what each day's runs found, what failed and how often, and the times of the runs that found nothing new. Each links to that run. **All runs** has the whole history.
- **Failed this week** lists what failed in the last seven days, why, and since when the flow has worked again. A run missed because the machine was off isn't counted as failed.
- **Filter** narrows the list by agent, by how a flow starts, and by the dashboard, workspace or app the flow is for. **Search** looks in names and results.

Where a run says what it found, and when that counts as nothing new, is in `server/api/flow-results.ts`.

## Make a flow

1. Choose **New**. Start with a **Template** such as **Review a change**, or name the flow and select the machine and folder. Leave the trigger on demand, choose a schedule or choose **Watch** for matching items. Use **Describe** to draft steps from a request. Select **Preview**, check the highlighted phrases and resolve missing agents before **Use steps**.
2. Choose **Agent** or **Code**. **Add step** also offers **Approval** and, with an enabled decision connector, **Decide**. Pick the next step or end the run under **Next**.
3. Set **Post to feed**. **Save draft** keeps the edit in the current browser. **Save** creates an on-demand flow. For a schedule or watch, choose **Review** and then **Save and enable**. Use **Apply** to update an existing flow. Check the machine, next start, time zone and new access before saving. A newly activated script version can run immediately.
4. Follow the first run under **Running** on the list, or open the flow. Select a result for the recorded steps, decisions and available actions.

Choose **Every…** for an interval such as 45 minutes, 2 hours or 3 days. Choose **Daily** for a particular time of day. An interval counts elapsed time across daylight saving changes.

Choose **New flow** on a doc or on a page’s **Flows** tab to start with a link already filled in. **Ask for widget code** on a dashboard asks an agent to write and test a refresh for your approval. **Repeat** on a thread starts with that thread as the destination.

Use **Copy as flow** on an eligible agentbook flow to open a separate, on-demand draft. Check the steps and access before saving. The original schedule, runs, approvals and memo stay with the source. Watches, live refreshes, assigned dashboard widgets and continuing threads have no copy action.

### Steps and branches

| Step | What to configure |
| --- | --- |
| Agent | Enter instructions. Open the same chip as in the post box to choose the agent, model, effort and access available on the selected machine. |
| Code | Write JavaScript, copy an **Existing module** or **Ask an agent** for a draft. Check **Compare changes**, command names, connector tools and timeout. Code uses no model. |
| Approval | Enter a question. Route just the cases that need a decision through the approval. The run waits for the owner. |
| Decide | Ask a yes/no question of a configured API connector such as Jev. Choose the **Yes** and **No** destinations. A refusal, timeout or exhausted budget stops the decision without choosing a path. |

For example, run the following **Code** step every 30 minutes in a Git workspace. Add `git` to **Commands**, choose a JSON result, then route `changed > 0` to an Agent step and `else` to the end.

```js
export default async function (ctx) {
  const files = await ctx.sh("git", ["status", "--porcelain"])
  if (files.code !== 0) throw Error("Git status failed")
  const changed = files.stdout.split("\n").filter(Boolean).length
  return { summary: changed + " changed paths", output: { changed } }
}
```

Expand **Test step** and enter `{"sh git":{"stdout":" M README.md\n","code":0}}` under **Sample responses**. **Run sample** uses sample data and commits no memo or dashboard changes. Choose **Current folder** to count local edits in a real run.

- **Result** declares the output type. **Input** and **Input field** choose what a later step receives. Pass JSON up to 8 KiB as data. The script reads `ctx.input`, can keep state in `ctx.memo` and returns a summary and optional output. Agent results are checked before the run advances.
- Code conditions compare output values in order. Give the final route an `else`. Approval and agent routes use the recorded choice. **Why?** shows evidence from the run.
- Select an allowed MCP tool or enter `server/tool` under **Connector tools**, then use `ctx.tool(server, tool, args)`. A command grant allows the named program to run unattended. Review the module and permissions together. See [routine permissions](routines.md#what-needs-your-ok) and [agent proposals](agent-tools.md#flow-proposals).

### Folder for each step

Open the branch picker on an Agent or Code step in a Git checkout.

- **Current folder** sees local edits and ignored files. A multi-step run waits when another writable step holds the same folder. Approvals release the folder.
- **Run’s worktree** gives each run a separate checkout. Steps in the same run share that checkout across branches, retries and approvals. Local edits and ignored files such as `.env` stay in the original folder. A missing checkout stops the step.

A step in another folder cannot see earlier file edits. Pass a result explicitly or use the same folder for both steps. Review retained worktrees on the flow before discarding unfinished changes.

## Run a flow from a message

In the post box or a reply, type **@** and choose a name under **Flows**. You can type the request before or after choosing. Check the destination and press **Run**. The request goes to the flow once. The original conversation receives no extra copy. **Open run** goes to the result. Use **×** on the flow name to return to a regular message and keep the words.

- The picker shows your approved, manually runnable flows for the current machine and folder or workspace. A paused schedule can still run once. Running from a box leaves the schedule alone. A flow that continues an existing thread appears only there.
- On your own doc or page, the comment box offers flows linked to that doc or page. Comments on selected words and diffs include the quoted passage or lines.
- When a reply starts a new agent, a removable thread reference supplies context. Code gets the run input as `ctx.input`. A flow expecting JSON takes the text as entered. Run input has a limit of 6,000 characters and 8 KiB as JSON.
- The picker skips offline or incompatible machines, busy single steps, watches, live refreshes and schedules managed by other apps. A draft with attached files stays a regular message.
- Only a selection from the menu changes the destination. Pasting a name or receiving a message that names a flow never runs a command. A changed version or a refused start leaves the draft in the box.

## Runs, feed and approvals

- **Runs** on a flow's row keeps the history. Ongoing runs also appear under **Flows** in the sidebar, including quiet runs. The sidebar shows the run once, with the current step. Open the run to see each worker.
- Tap an agent step to open the full thread. **All** returns to the run. An approval, a Code step or a step still waiting to start opens inside the run.
- In **All**, reply under an agent’s result. The message and answer stay in the step’s thread. Comments leave the run and pending approvals unchanged. If a step reuses a thread, reply under the latest result. Earlier exchanges stay with their original results.
- When an agent offers options, choose from the proposals in the approval. Add a note for changes. **View result** opens the report. The next agent receives the selected labels and note. Asking for another set discards the current pick and keeps answers to earlier questions.
- For an older report, a question asking for a pick can show a single numbered list as choices. When the list is unclear, type your choice.
- Set **Post to feed** per flow. New agent flows default to on and Code-only flows default to off. A quiet run can still ask for a decision. Replies can turn a run thread into a conversation on the feed. **Share result** shares the selected result separately from the whole run.
- **Hide flow posts** and **Show flow posts** on a run change the feed setting for the whole flow. Existing runs keep their history.
- At a scheduled start, an active run of the same schedule and target prevents overlap. If the previous run is waiting for approval, the next admitted start replaces the waiting run. Failure to start leaves the old approval open. Each replacement sends one notification, even for quiet flows. The old run links to the new one. Manual runs and watch matches are separate.
- A replacement repeats all steps before the question. A half-hour schedule left waiting for eight hours can send 16 alerts and repeat those steps 16 times. Put changes that require permission after the approval.
- A queued start names the offline machine. When delivery of a completed Code result fails, **Retry delivery** reuses the saved result. If the dashboard or memo changed, compare **Current** with **Saved**. **Use saved result** replaces the listed values and continues the run. Another edit requires another review. Neither action reruns the command.

## Existing schedules

| Source | Where changes happen |
| --- | --- |
| agentbook | Edit the flow here. A single-step routine keeps the original ID and schedule as the flow grows. A flow continuing an existing thread needs a new run thread to gain steps. |
| Saved pipeline | Open the existing definition or [import a repository](pipelines.md#import-one-from-a-repository). Existing machine schedules keep their own clocks. Importing a definition does not enable a second schedule. |
| OpenClaw | One external flow per gateway job. Run, pause and resume through the gateway where supported. Isolated reports can share a report thread. A job targeting an existing session keeps that conversation. Native scripts stay with OpenClaw. |
| Claude Desktop | Cowork tasks reported by claude.ai appear once, with the device when known. Open the row for instructions, available runs and Claude controls. Edit in Claude. Local-only tasks are invisible to agentbook. |
| Claude Code | Cloud schedules appear under claude.ai. A `/loop` stays in the original thread. |
| Other providers | **External** includes connected schedulers such as Codex. Each provider controls available actions and evidence. |

## Upgrades and history

Upgrade the page and every machine that runs a flow before enabling newer step types. Older machines cannot safely interpret worktrees or typed results. A refused start shows the reason. The schedule stays on the original owner.

Agentbook keeps every stored run. The routine cache holds the latest 200 per flow plus pending work and pages through older records on disk. Old history can be recovered only where records or events survive. An offline source can leave a gap until reconnection. A provider can supply only the history available through the provider's API.

Back up the page and machine databases before rolling back. An older writer can prune routine history to 200 rows. Retention grows with use. Check run storage and unfinished worktrees separately.
