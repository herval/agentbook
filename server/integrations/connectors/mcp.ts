// An MCP server someone added on Connectors, by its name in the list or its address: its tools are what it's for, and
// agents use them (../mcp.ts). It fills no Tasks and answers no dashboard, so there's nothing here for a sync to do, and
// it's added and signed in to by its own routes (server/api/connect.ts), not by the form the other kinds have.

import { knownMcp } from "../../../plugin/shared/mcp-servers.ts";

export const kind = "mcp";
export const name = "MCP server";

// Its key was tried as it was added (mcp-signin.ts), by what it answered then.
export const check = async (): Promise<string> => "";

// The MCP server of a kind with an API of its own (Linear, GitHub), which takes the connector's key: which one agentbook
// knows, and where it is. `api`: another address its API is asked at than the company's (a server of your own, the tests'
// stand-in), whose keys aren't for the company to see: then there's none, unless `url` says where that one's is.
export interface OwnMcp {
  server: string;
  url: string;
}
export const ownMcp = (server: string, api: string | undefined, url: string | undefined): OwnMcp | null => (url ? { server, url } : api ? null : { server, url: knownMcp(server).url });
