# Claude replies as they're written: not now

A decision, 2026-12-20, from the thread that made agents feel faster (branch worktree-what-can-we-do-so). A Codex reply shows as it's written (`item/agentMessage/delta`, plugin/cli/runtimes/codex/codex.ts). A Claude Code reply shows once its whole text is in the transcript. This says what it would take for Claude's to show as it's written, and why that waits.

## Why a Claude reply comes whole

agentbook runs the Claude threads it starts as Claude Code background sessions (`claude --bg`, plugin/cli/drivers/claude.ts), and reads them from their transcripts. Claude Code writes a text block to the transcript once the block is done. Only `claude -p --output-format stream-json --include-partial-messages` gives the words as they come (`stream_event` → `content_block_delta` → `text_delta`). `--bg` doesn't take it, and `claude logs` and `claude attach` give the session's screen as Claude Code draws it, not its text.

## What it would take

- Each Claude thread agentbook runs is one `claude -p --input-format stream-json --output-format stream-json --include-partial-messages --resume <id>` process, kept open while the thread is awake, in place of a background session. What you send goes in on its input, mid-turn too; Stop is a `control_request` of subtype `interrupt`; it sleeps when its input closes.
- A small process outside agentbook-cli holds each one, which agentbook-cli talks to over a socket. Otherwise every agentbook restart (a commit on a dev install, `make restart`, an update) ends the turns that are running: Codex's turns live through one only because Codex's own daemon holds them.
- While agentbook runs a thread, Claude Code's `claude agents` and `claude attach` don't see it. A terminal takes it over with `claude --resume <id>` once agentbook lets go.
- test/fake-claude.ts learns `-p` stream-json, and the wake, stop, sleep, mid-turn and prompt tests run on it.

Already in place: the page shows a reply that grows (the Codex work: a `say` step that becomes the reply). Claude Code runs its hooks in `-p` mode (PermissionRequest, the turn's start and end) and writes its transcript, so what agentbook reads from both stays as it is.

## What it would buy

Measured with Opus 5.5 on brick, one kept-open `claude -p` (hooks off, nothing saved):

- A 163-word reply: its first words 1.9 s after it was sent, the whole of it at 5.3 s. Today the page shows it at about 5.3 s, plus the 1.5 s wake.
- A second message on the same process: its first words 1.8 s after it was sent, with no wake.
- Stop through its input: the turn ended 12 ms later. Today Stop is `claude attach` and an Esc.

## Why not now

A reply in Visual mode is under 120 words, so it would show 2 to 4 seconds sooner. The thread already shows Working at once, each step as it starts, and the line the agent says before its first tool within about a second. Against that, the work is more than the four changes of that thread together, and Claude threads would leave Claude Code's own list of sessions while agentbook runs them.

## When to look again

- Claude Code gives a background session its partial messages (`--include-partial-messages` with `--bg`, or a stream of a session's events).
- Replies get long enough for the wait to matter, or Stop and mid-turn messages through `claude attach` and the hooks give trouble that a kept-open process would end.
