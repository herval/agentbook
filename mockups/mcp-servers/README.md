# Connectors with MCP servers (mock)

You connect an MCP server once, on Connectors, and every agent can use its tools.

Built: `web/views/tasks/Connectors.tsx`, `web/components/tasks/` (`AddConnector.tsx`, `McpPanel.tsx`, `McpForms.tsx`) and `web/components/post/McpCall.tsx`, with `test/mcp-servers-ui.ts`, which clicks through all of it. This is what was agreed on first; [docs/connectors.md](../../docs/connectors.md#mcp-servers-gmail-notion-slack-and-any-other) says how it works.

`node mockups/mcp-servers/build.mjs <dir>` writes a folder that opens on its own, with the app's stylesheets, default theme, icons and fonts. The bar at the bottom jumps between screens, and so does the hash: `#list`, `#add`, `#address`, `#keys`, `#gmail`, `#tools`, `#linear`, `#log`, `#thread`.

- **List**: servers sit among today's connectors, each with its account and how many tools are on. One whose sign-in ended says **Signed out**, with **Sign in** on the row.
- **Add**: one box searches the connectors or takes any MCP address. Picking one goes straight to that company's sign-in page. A server that wants a token asks for one, and Slack and Google need your own app's keys first.
- **A server's panel**: **Reads** starts On and **Changes** starts Ask first. Tools that differ from their switch are named under it. **Workspaces**, **Machines** (only the hub at first) and **Log** open from there.
- **Tools**: each has its own menu. The value is bold when it differs from its switch. Tapping a name shows what the server says the tool does.
- **Linear**: one row does both jobs, the task sync that's there today and an **Agents** part with the same switches.
- **A thread that asks first**: the question shows the exact call. **Always allow** turns that one tool On for every agent, on the server's panel too.

What's sample data: accounts, threads, times and counts. Gmail's and Excalidraw's tools are the ones their servers list; the other servers' tools are guesses. `acme.dev` addresses are made up: `mcp.acme.dev` wants a token, `docs.acme.dev` wants nothing, and `acme.dev` isn't a server. Sign-in pages are a stand-in with **Allow** and **Deny**.

Built since: GitHub's panel has the same **Agents** part as Linear's. Those parts depend on the connectors' own keys working on the companies' MCP servers, as both companies' docs say; not tried with a real account.

`marks/` has the servers' marks from Simple Icons (CC0).
