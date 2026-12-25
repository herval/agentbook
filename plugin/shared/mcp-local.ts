// The MCP servers on Connectors that are programs, not addresses: agentbook-cli starts one on the machine a thread is on
// (plugin/cli/mcp-local.ts), as agentbook-server starts nothing. The server still decides each call by its switches and logs
// it (server/integrations/mcp.ts), then hands it back to be made there.
//
// What runs is said here and nowhere else: one version of one npm package, in agentbook's own code on both sides. A server
// names one of these by its id, never a command. Its tools are written down too, as that version lists them, so a page can
// show them, and ask about a call, with nothing running.

import type { McpTool } from "./mcp-client.ts";

export interface LocalMcp {
  id: string; // KNOWN_MCPS's
  name: string;
  pkg: string;
  version: string;
  main: string; // what Node runs, in the package's folder
  tools: McpTool[];
}

// Browser MCP (browsermcp.io): the person's own Chrome, signed in as they are, through its extension there. A program of
// its own holds the connection to Chrome, one per machine, whoever starts it first; each thread's is a session of that,
// with its own tabs.
const BROWSER = `Controls the user's Chrome. Runs one command per line, stopping at the first error. Actions print one ✓ line, reads print their output. Do many steps per call.
goto <url> | back | forward | reload
click <target>
fill <target> "<text>" [--submit]
type "<text>"
press <key>
select <target> "<value>"
check <target> | uncheck <target>
wait <ms> | wait --text "<text>" | wait <target>
tab list | tab new [<url>] | tab select <id> | tab close
snapshot [<target>] [-i] [--depth N]
find "<text>"
get text|value|count|url|title [<target>]
screenshot [<target>]
eval "<js function>"   # runs in the page
More (help <command>): scroll, hover, drag, upload, download, pdf, dialog, console, requests, request
Targets: e12 (a snapshot ref), getByRole('button', { name: 'Go' }), getByLabel/getByText/getByPlaceholder('…'), or CSS.
Quote text with spaces: "like this".`;

export const LOCAL_MCPS: LocalMcp[] = [
  {
    id: "browsermcp",
    name: "Browser MCP",
    pkg: "@browsermcp/mcp",
    version: "2.5.0",
    main: "dist/index.js",
    tools: [{ name: "browser", title: "Browser", description: BROWSER, readOnly: false, schema: { type: "object", properties: { commands: { type: "string", description: "Command lines, one per line" } }, required: ["commands"] } }],
  },
];
export const localMcp = (id: unknown): LocalMcp | null => LOCAL_MCPS.find((l) => l.id === id) || null;

// How long a call to one may take, and how long the server waits to hear how it ended before the log says it failed.
export const LOCAL_CALL_MS = 140e3;
export const LOCAL_LOST_MS = 5 * 60e3;
// How one ended, as agentbook-cli says it: `unsent` when the program never got it, so a yes it ran on still holds.
export const LOCAL_ENDS = ["ok", "failed", "error", "timeout", "unsent"] as const;
export type LocalEnd = (typeof LOCAL_ENDS)[number];
