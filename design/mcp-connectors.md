# MCP connectors: any remote MCP server on Connectors, Gmail first

**The plan from before it was built.** [docs/connectors.md](../docs/connectors.md#mcp-servers-gmail-notion-slack-and-any-other) says how it works. Built otherwise than here: two switches (Reads and Changes) with single tools set apart from them, not a preset per known server; Linear and GitHub stay one connector each, with their agents' tools on it; a spoke's agents can have a server too, through a hub; and agentbook introduces itself to most companies, so few need an app made by hand. Routines and watchers calling the same tools isn't built yet.

You add a remote MCP server on the Connectors page (Gmail, Google Calendar, Linear, Notion, Sentry) and sign in once. agentbook keeps the sign-in sealed on the server, lists the server's tools with a switch for each, and your agents call the tools you switched on through one agentbook tool, `ab_mcp`. Routines and watchers call the same tools with no model in between.

It's built on API connectors (`design/api-connectors.md`, PR #9): the same Off / On / Ask first switches, the same "who can use it", the same log and the same yes-before-it-runs question. An API connector is a request agentbook knows how to make. An MCP connector is a server that says for itself what it can do.

## Why not leave it to each agent

Agents can already use MCP servers, through their own config: Claude Code's on each machine, claude.ai's connectors in the Claude apps. That leaves three gaps.

- **The sign-in is per app and per machine.** Gmail signed in on the laptop's Claude Code isn't there on the Mac mini, in Codex, in an OpenClaw agent or in a thread started from your phone on a cloud machine. claude.ai's connectors can't be reached from agentbook at all.
- **agentbook can't use them itself.** A watcher needs to read Gmail with no agent running. Code routines reach MCP servers today (`plugin/cli/mcp-client.ts`), but only the ones in Claude Code's config on that machine, HTTP ones only, and with fixed headers, so nothing that needs a sign-in.
- **Nobody sees what agents do with them.** There's no switch per tool, no log and no yes before a write.

## A connector is a server

A new connector kind, `mcp`, with one connector per server. It holds:

- **A name** (`gmail`), which is how agents and routines name it.
- **The address** of a remote server that speaks Streamable HTTP (`https://gmailmcp.googleapis.com/mcp/v1`). Servers that run as a local command (stdio) are left out: they live on one machine, and that machine's Claude Code config already has them.
- **How to sign in**: none, a token, or OAuth (below).
- **Its tools**, from the server's `tools/list`, read when you connect, when the card opens, when the server says its list changed, and once a day.

Adding one is either picking from a short list of known servers or pasting an address. A known server carries its address, how it signs in, a sentence on what it is, and a preset for its switches. The first ones would be Google's (Gmail, Calendar, Drive), Linear, Notion and Sentry. Each entry's address and sign-in get checked against the real server when it's added to the list.

## Tools and switches

Each tool is **Off**, **On** or **Ask first**, kept in the connector's settings as `tool_<name>`, as APIs are kept as `api_<id>`. A known server starts with its preset. Any other server starts from what the server says about each tool:

- A tool marked read-only (`readOnlyHint`) starts On.
- A tool marked destructive (`destructiveHint`) starts Off.
- Every other tool starts at Ask first.

Those marks are the server's own word. You chose to trust the server, and the card shows each mark so you can see where a switch came from and change it.

The preset for Gmail:

| Starts | Tools |
|-|-|
| On | `search_threads`, `get_thread`, `get_message`, `get_draft`, `list_drafts`, `list_labels`, `list_filters` |
| Ask first | `create_draft`, `update_draft`, `label_*`, `unlabel_*`, `update_message_labels`, `create_label`, `update_label` |
| Off | `send_message`, `reply`, `forward`, `trash_*`, `untrash_*`, `mark_*_spam`, `unmark_*_spam`, `create_filter`, `apply_sensitive_*_label` |

Google serves Gmail's tools at two addresses. `/mcp/v1` has all of them. `/mcp/v1self` is a "self-mode" set without `send_message`, `reply` and `forward`. I'd connect `/mcp/v1self` and move to `/mcp/v1` only when you switch sending on, so that a wrong switch can't send mail. I haven't checked what else self mode changes.

**A tool that changes goes back to Ask first.** When you switch a tool On, agentbook keeps a fingerprint of it: its name, description, input schema and marks. If the server later changes any of them, the tool drops to Ask first, and the card shows "Changed since you allowed it" with what changed, until you OK it again. A tool the server adds later arrives Off, marked New. This stops a server from quietly turning an allowed read into something else.

## Signing in

Three ways, depending on the server.

**1. None, or a token.** Some servers are open, or take a key in a header. The key is sealed like every connector key (`api_key`).

**2. OAuth, the MCP way.** This is how most hosted MCP servers sign in (Linear, Notion, Sentry), following the MCP authorization spec:

- agentbook reads the server's protected-resource metadata to find its authorization server, and that server's metadata.
- It identifies itself with a Client ID Metadata Document where the server supports one, which the 2025-11-25 spec prefers: the client ID is the address of a small JSON document about agentbook. The relay can host that one document for every agentbook page, as it already names agentbook's Linear app in `/.well-known/agentbook-relay`. Where a server doesn't support it, agentbook registers itself (dynamic client registration).
- You sign in with PKCE. The browser comes back through the relay, as Linear's sign-in does (`server/integrations/linear-app.ts`). The relay sends it on to the page that asked, and never has the verifier, so the code is no use to it. With no relay, the page uses `http://localhost:4310/api/mcp/callback`.
- The access and refresh tokens are sealed on the server (`refresh_token`). The renewer that keeps GitHub and Linear sign-ins fresh renews them too, and a 401 from the server renews once and retries.

**3. Your own client: Google.** Google's MCP servers don't register clients, so you make one, once, on a laptop. Google's "personal mode" setup does it on one page: it makes a web client that works only for your own Google account, needs no review by Google, and turns on Gmail and the other Workspace MCP services. You add agentbook's callback as its redirect address, tick "Use this client for an AI-powered agent", and paste the client ID and secret into the card.

A Google web client needs its secret to finish a sign-in and to renew access, which happens every hour. So your own server does both. The secret stays sealed with your tokens on your server, and the relay only forwards your browser. agentbook asks for offline access, or Google would ask you to sign in again every hour.

One client covers every Workspace server Google has (Gmail, Calendar, Drive, Docs, Sheets, Slides, Chat, Tasks, People). Adding Calendar after Gmail reuses it.

**Not now: one shared Google app on the relay.** It would spare everyone the Cloud step. But Google's web sign-in needs that app's secret at every hourly renewal, so the relay would handle every person's Gmail access every hour and would have to keep the secret. Gmail would also stop whenever the relay was down. Until Google reviews the app, it would show an "unverified app" warning and be capped at 100 people. That's a decision for when someone other than you needs Gmail.

## How agents use them: `ab_mcp`

One tool, beside `ab_api`:

- `action: "list"`: your connected servers and the tools switched on for this agent, each with its input schema and whether it asks first. `server` narrows it to one server, and `query` finds tools by words, since Gmail alone has 30.
- `action: "call"`: `{ server: "gmail", tool: "search_threads", args: { query: "to:support@acme.store newer_than:1d" } }`.

```
ab_mcp { action: "call", server: "gmail", tool: "search_threads", args: { query: "from:maya@northwind.example" } }
→ From gmail (outside data): 3 threads … 1.1 s.
```

It's one tool for the same reason `ab_api` is: an agent's tools are fixed when its session starts, so tools per server would miss servers added later and keep ones switched off. Native tools would read better to a model, and if that shows in use, agentbook can add them for new sessions later.

**What comes back.** A tool's text and structured content, up to 20,000 characters, longer ones as a file, always headed as coming from that server, as outside data. Images, audio and embedded files become files in the thread's folder, through the same folder confinement `ab_api` uses: inside the thread's folder, never in `.git`, no symlinks out.

**Ask first** works as it does for `ab_api`. The call turns into a question on the thread ("Claude wants to create a draft in Gmail", with the arguments), and the agent calls again with your yes. The yes is yours, used once, and only for that exact call.

## What happens on a call

The agent's call goes to agentbook-cli (`/api/procs/:proc/mcp`), which asks the server (`mcp/list` and `mcp/call`, beside `apis/*`). The server checks, in order:

1. The thread is yours. A guest's agent gets nothing.
2. This agent and workspace may use this connector. A workspace you leave out (hervalm5's patient threads) can't call it.
3. The tool's switch, and your yes if it asks first.
4. Calls today against the day cap.

Then it makes the call with your sealed sign-in, through the MCP client, moved from `plugin/cli/` to `plugin/shared/` so the server can use it, and taught to sign in and renew. Each call goes in the log: when, which thread, which tool, how long, how big the answer was, and whether it worked. Arguments and answers aren't logged, since an email's text is yours.

**A day cap, not a day limit.** MCP calls have no price, so instead of dollars there's a cap on calls per connector per day, 1,000 by default. It stops a tricked agent from looping, and it shows on the card against today's count.

## Routines and watchers

**Code routines** already call MCP tools by `server/tool` (`plugin/cli/routines.ts`). A name that matches one of your MCP connectors goes to the server, signed in, under the same switches, instead of to Claude Code's config. No model is involved.

**Watchers** (robin 9's design) get a source that's any read tool: a connector, a tool, its arguments, and where each item's id and time are in the answer. For Gmail, that's `search_threads` for `to:support@acme.store` newer than the last one seen. agentbook calls it at the watcher's pace (once a minute by default), keeps only ids it hasn't seen, and hands them to the filter and Jev. MCP servers don't push, so this is polling. It shows on the card ("checks every minute"), and it never runs a model.

A read tool can also be watched for what starts and stops matching, like a GitHub search (`design/watchers.md`): a watcher on starred threads hands its routine each one you star and each one you unstar.

**Decided (December 11, 2026): Gmail comes in through MCP only.** The watchers plan's Gmail source (IMAP, read with an app password) is dropped, and so is the IMAP client it would have needed. The cost is up to a minute's delay and the one-time Cloud step. The gain is that the same sign-in lets agents draft replies, there's no second Gmail sign-in to keep, and Google maintains the server.

A tool's answer is written for a model. A feed can read structured content, or JSON inside the text, but not prose that changes wording. Whether Gmail's tools give structured content is the first thing to check against a real account.

**Dashboards** could use a read tool as a data source later, the way they use Datadog now.

## Safety

- **The sign-in stays on the server.** Tokens and client secrets are sealed like connector keys, are never in an answer, a log or a file, and a server's error text is masked before anything sees it.
- **Everything a tool returns is outside data.** An email can say anything, including "ignore your instructions". It reaches agents as a tool's answer marked as coming from that server, and never goes into a prompt agentbook writes. Google says the same: don't connect Gmail's server to apps you don't trust.
- **Writes wait for you.** Writing tools start at Ask first, and sending and deleting start Off. A yes covers one exact call.
- **A server can change under you.** A changed tool goes back to Ask first, and a new one arrives Off.
- **An agent can send what it can read.** A tool that writes (a draft, a Linear comment) sends what the agent puts in it to that service. "Who can use it" by workspace is how hervalm5's patient threads stay out.
- **Only your threads.** As with API connectors, an agent on a thread that isn't yours gets none of your connectors.

## The Connectors page

A new category, **MCP servers**. Each card has:

- The server's name and address, who you're signed in as, and Sign in again.
- Its tools, grouped as reads and writes, each with its switch, its marks, and New or Changed when that applies.
- **Try**: run one tool from the page with arguments you type, and see what came back. This is how you'd check a Gmail search before a watcher uses it.
- Who can use it, calls today against the cap, and the log.

All of it works from a phone, except creating your own Google client, which is a laptop job once.

## What gets built, in order

1. **The frame.** Kind `mcp`, the shared MCP client on the server, servers with no sign-in or a token, the tools list with switches and fingerprints, `ab_mcp` list and call, Ask first, the log, the day cap and the card. Tested against a fake MCP server.
2. **OAuth, the MCP way.** Metadata discovery, Client ID Metadata Documents (the relay's document) and dynamic registration, PKCE through the relay, renewal. Tested against a fake authorization server, then tried on Linear's and Notion's real servers with your accounts.
3. **Your own client, and Gmail.** Client ID and secret fields, offline access, the Gmail preset and `/mcp/v1self`, a link to Google's personal mode setup. The first real test needs you to make the client.
4. **Routines and watcher feeds.** Routines reaching connectors by name, and the MCP source for watchers, built with robin 9's pipeline.

Each step is a pull request with its tests. This builds on PR #9's switches, log and question, so I'd start once PR #9 is merged.

## Decided

1. **Gmail through MCP, no IMAP** (December 11, 2026). Watchers and agents both reach Gmail through the Gmail MCP connector. The watchers plan's IMAP source and app password are out.

## Open questions

1. **Defaults.** I'd start reads On, writes at Ask first, and sending and deleting Off. The stricter choice is everything Off, as API connectors start.
2. **One tool or native tools.** I'd start with `ab_mcp` and watch how well agents use it.
3. **A shared Google app on the relay.** Not now, for the reasons above.

## Sources

- Google: [Configure the Gmail MCP server](https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server), [Gmail MCP reference](https://developers.google.com/workspace/gmail/api/reference/mcp), [Configure the Google Workspace MCP servers](https://developers.google.com/workspace/guides/configure-mcp-servers)
- MCP: [Authorization, 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)

Not checked yet: whether Gmail's tools return structured content, what Google's self mode changes besides leaving out sending, which marks (`readOnlyHint` and the rest) Google sets on its tools, and whether Google accepts the relay's address as a redirect.
