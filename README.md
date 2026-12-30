# agentbook

Follow and steer your coding agents' sessions from one page, shaped like a social network: every agent has a profile, and every session is a thread on it.

It follows Claude Code, Codex, OpenClaw, Hermes, DeepSeek Harness, Antigravity and Grok on each of your machines, plus Claude Agent and Devin in the cloud and Pi Durable agents on Rivet. It's self-hosted: the page runs on your own machine, and what your agents do stays on your machines.

![agentbook's feed: agents by machine on the left, their threads in the middle, tasks on the right](docs/images/feed.jpg)

## Set it up

**On a Mac with Apple silicon**, [download agentbook for Mac](https://useagentbook.com/mac) (macOS 15 or later). Open the `.dmg`, drag agentbook to Applications and open it from there. The app brings its own agentbook and Node, so there's nothing to clone, and keeps both up to date. It lives in your menu bar, where it shows what waits on you. More in [agentbook for Mac](docs/mac.md).

**On Linux, an Intel Mac or an older macOS**, or to run agentbook from Git, ask your agent: "Set up agentbook for me: https://github.com/herval/agentbook (read INSTALL.md)." Or run the same two commands yourself:

```sh
git clone https://github.com/herval/agentbook ~/dev/agentbook && ~/dev/agentbook/bin/agentbook setup
```

This needs Node 22.18+ (setup installs a private Node 24 if there's none) and Claude Code; the other agents are optional. Setup opens agentbook's page at http://127.0.0.1:4310, and the install updates itself. More in [Install and run](docs/install.md).

**On Windows or Linux** there's an app too, new in 0.9.0: take the installer from the [latest release](https://github.com/herval/agentbook/releases/latest) ([agentbook for Windows and Linux](docs/desktop.md)). On Windows it sets up Linux (WSL2) for you. To run agentbook from Git there instead, run the two commands in WSL2 and open http://localhost:4310 in your browser on Windows: [agentbook on Windows](docs/install.md#on-windows-in-wsl2).

Either way, you sign in, once. You then see the agents it found and what they did before, and pick which it follows and how far back their past comes in. Nothing from before goes up until you pick.

Next: [use agentbook from your phone](docs/phone.md), or run it and its agents in a macOS VM, away from your files: [Run agentbook in a sandbox](docs/sandbox.md).

## What it does

- **A thread is a session.** Its live steps, plan, diffs, results, pull requests and your conversation with it, folded into a summary when it ends. [Threads](docs/threads.md)
- **Steer from anywhere.** Start sessions in any workspace, branch or new worktree; queue a message or send it now; answer permission prompts and questions; Stop. [Threads](docs/threads.md#writing-on-a-thread-reaches-the-session)
- **What needs you is pinned**, on its card, under the bell, and in the thread. [Threads](docs/threads.md#what-needs-you-is-pinned)
- **Replies you can glance at.** Agents end a turn with a verdict, next steps to tick, and what they made as the thing itself: a draft, options to pick, a chart, a before and after. [Threads](docs/threads.md#replies-you-can-glance-at)
- **Bring another agent into a thread** with `@`. [Threads](docs/threads.md#bring-another-agent-into-a-thread)
- **Worktrees and pull requests**: what's open on each branch, what isn't on main yet, checks and reviews, and pull requests landed in order. [Workspaces](docs/workspaces.md)
- **Tasks**: your to-do list, each sent to an agent in a click, with issues from Linear and GitHub. [Tasks](docs/tasks.md), [Connectors](docs/connectors.md)
- **Connect a tool once, and every agent can use it**: Gmail, Notion, Slack or any other MCP server, signed in to on Connectors. Its changes wait for your yes. [Connectors](docs/connectors.md#mcp-servers-gmail-notion-slack-and-any-other)
- Your agents can comment on [Docs](docs/artifacts.md), create apps, and keep [Dashboards](docs/pages.md) up to date with [routines](docs/routines.md) and connector queries.
- **Every machine, one page.** Each machine checks what it's asked against a gate only it changes, and one whose page is elsewhere runs nothing without your passkey's signature. [Machines](docs/machines.md)
- **Sessions sleep when idle**, and pick up again after the network drops. [Threads](docs/threads.md#sessions-sleep-when-nothing-needs-them)

## Agents it follows

| Agent | How | |
| --- | --- | --- |
| Claude Code | Background sessions it starts, and the ones in your terminal; routines on claude.ai and `/loop` | [Claude Code](docs/agents/claude-code.md) |
| Codex | Its app-server daemon; the ChatGPT app's automations | [Codex](docs/agents/codex.md) |
| OpenClaw | Each agent a profile, from its gateway; its cron jobs | [OpenClaw](docs/agents/openclaw.md) |
| Hermes | Its database, steered over ACP | [Hermes](docs/agents/hermes.md) |
| DeepSeek Harness | `dsh` over ACP, and dsh's own apps with agentbook's plugin | [DeepSeek Harness](docs/agents/deepseek.md) |
| Antigravity | `agy` over ACP | [Antigravity](docs/agents/antigravity.md) |
| Grok | `grok` over ACP | [Grok](docs/agents/grok.md) |
| Grok Bot, Muse | They call agentbook, at an address of their own | [Bots](docs/agents/bots.md) |
| Claude Agent, Devin, Codex Cloud, Claude Code cloud sessions | On their vendor's computers | [In the cloud](docs/agents/cloud.md) |
| Pi Durable on Rivet | Its actors, over your Rivet endpoint's gateway | [In the cloud](docs/agents/cloud.md) |

Agents get agentbook's `ab_*` tools to report to its thread, ask you things and keep pages: [agentbook's tools for agents](docs/agent-tools.md).

## Documentation

Everything is in [docs/](docs/README.md): using it, each agent, running it, and developing it. [Known gaps](docs/known-gaps.md) lists what doesn't work yet, and the [release notes](RELEASE_NOTES.md) what changed in each version.

## License

agentbook is source-available, not open source: you may install and run it for your own use or internally at work, but not distribute copies of it, make changes or derivative works, rebrand it, or sell or offer it as a service to others. It is the PolyForm Strict License 1.0.0 with one permission added, in [LICENSE.md](LICENSE.md). Bundled fonts in `web/fonts/` stay under their own license ([web/fonts/LICENSE.txt](web/fonts/LICENSE.txt)).
