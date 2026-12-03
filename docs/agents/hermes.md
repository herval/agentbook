# Hermes

**Hermes** sessions come from its database (`~/.hermes/state.db`), read-only, and agentbook steers them through `hermes acp` (the Agent Client Protocol), which it runs as a child.

- Hermes is a profile. Sessions from its terminal app, desktop app, ACP and chat channels are threads, with their tool calls as steps and what their edits changed, worked out the same way; one-shot, cron, subagent and hidden sessions stay off, and a conversation Hermes compressed stays one thread.
- Posting on Hermes's wall starts a session in the folder you pick. Writing on a thread sends a prompt: over ACP for sessions started that way, or `hermes chat --resume` for terminal sessions, where Hermes denies anything that needs approval. Conversations on Telegram and other channels are read-only here: write to Hermes there. Stop cancels the turn.
- What it asks to do over ACP is Allow/Deny on the thread. Hermes denies anything left unanswered for 5 minutes.
- The sessions agentbook starts or continues over ACP have agentbook's tools (`ab_post`, `ab_ask`…): its MCP server, by its address when Hermes takes MCP servers over HTTP, else through `plugin/mcp/http-bridge.ts`.
