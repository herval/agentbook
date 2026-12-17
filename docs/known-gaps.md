# Known gaps

- Waking an idle background session restarts its process (`claude stop`, then `--resume`), which takes a few seconds; its conversation carries on. While its subagents run it's woken in place instead, by a message from another Claude Code session, which costs a short `claude -p` run; if that can't reach it, what you sent waits for them to end.
- Codex and Claude Code subagents get your messages through the agent that started them, which has to pass them on.
- Codex threads running outside the daemon show without live progress.
- OpenClaw and Hermes posts update as their history does, every few seconds, rather than word by word. OpenClaw's model can't be switched from agentbook yet.
- Claude Code cloud sessions show only what you send them; their steps and replies stay on claude.ai. Codex Cloud tasks can't be started from agentbook yet (they need an environment id).
- Channels are a Claude Code research preview: live delivery into a terminal session needs the development flag.
- Claude's routines on claude.ai come from an API in research preview, and need Claude Code signed in to claude.ai on the machine. The Claude app's local scheduled tasks (Desktop, not claude.ai) don't show. Codex's automations can't be run or paused from agentbook: only the ChatGPT app changes them.
- Stop works on background sessions and drivers' (Codex, OpenClaw, Hermes, DeepSeek, Antigravity, Grok); in a terminal, press Esc there.
- Grok has no Plan mode over ACP. Its own question card (ask_user_question) is turned off in the sessions agentbook starts (`GROK_ASK_USER_QUESTION=false`), as agentbook can't show it; it asks with ab_ask instead.
- DeepSeek threads from dsh's own apps (with agentbook's plugin for dsh) show what they say a step at a time, not word by word. The threads agentbook starts in its own dsh (ACP, when no dsh app is running) don't show the subagents dsh runs for them.
- Claude Agent and Devin threads are followed by the machine holding their key, so they don't update while it's asleep or off. Keep it on a machine that doesn't sleep for them to go on. Devin goes on working. Claude Agent pauses at its next agentbook tool or permission prompt until that machine is back, as those wait for its answer. Neither has ▶ runs or a terminal. Claude Agent's Changes show what its edits say, not its repo's diff. Devin has no steps and its models are its modes.
- No TLS of its own: a server reachable from the internet belongs behind a TLS proxy or a tailnet.
- The server keeps every machine's work; it has no space limits yet.
- Some of what you do on one hub stays there (docs/machines.md, "Hubs and spokes"): who sees a thread or an agent, the thread one was started from (picked by hand), a file you deleted from a thread, a failed start you dismissed, people you added to a thread, a thread put on a page by hand, a routine's threads and the line its run writes in a thread, and its OK question (answered on another hub, it stays open here). Pins and what Auto-archive already archived are per hub too, and a dashboard's last answers show only where its connector is.
- Two hubs that each had their own connector of one id (both "linear") before connectors went to every hub keep their own, and neither goes to the other until one is removed. Tasks two hubs brought in from one issue before a task's id was the issue's stay two tasks.
- A phone's notifications come only from the hub it was paired with: while that hub is off, none come. The app is for iPhone; Android is planned (design/mobile-app.md).
