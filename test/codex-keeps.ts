#!/usr/bin/env node
// What Codex can remember of a yes (plugin/cli/runtimes/codex/keeps.ts): offered only when Codex offers it, and said as
// what it covers, never less.
// Run: node test/codex-keeps.ts

import assert from "node:assert/strict";
import { commandKeeps, toolKeeps } from "../plugin/cli/runtimes/codex/keeps.ts";

// An MCP server's tool.
const tool = (persist: unknown, more = {}, meta = {}) => toolKeeps({ serverName: "weather", message: 'Allow the weather MCP server to run tool "forecast"?', ...more, _meta: { persist, ...meta } }, "forecast");
const both = (covers: string) => ({ always: covers, session: covers });
assert.deepEqual(tool(["session", "always"]), both("forecast call to weather"));
assert.deepEqual(tool("always"), { always: "forecast call to weather" });
assert.deepEqual(tool("session"), { session: "forecast call to weather" });
for (const no of [undefined, null, [], "once", { always: true }]) assert.deepEqual(tool(no), {}, "nothing Codex doesn't offer");
assert.deepEqual(tool("always", { serverName: "codex_apps" }, { connector_name: "Weather" }), { always: "forecast call to Weather" }, "an app goes by its name");

// Computer Use's is an app's, whichever tool asked.
const mac = (message: string) => tool(["session", "always"], { serverName: "cua_repl", message });
assert.deepEqual(mac('Allow Computer Use to use "Finder"?'), both("Computer Use action in Finder"));
assert.deepEqual(mac("Allow ChatGPT to use Finder?"), both("Computer Use action in Finder"));
assert.deepEqual(mac('Allow Computer Use to send a message to "Maria"?'), {}, "what isn't an app is asked each time");

// A command: the start Codex names, and its own answer with it.
const prefix = (words: unknown) => ({ acceptWithExecpolicyAmendment: { execpolicy_amendment: words } });
const npm = prefix(["npm", "run", "test"]);
assert.deepEqual(commandKeeps({ command: "npm run test" }), {});
assert.deepEqual(commandKeeps({ proposedExecpolicyAmendment: ["npm", "run", "test"] }), { always: "command starting with npm run test", decision: npm });
assert.deepEqual(commandKeeps({ availableDecisions: ["accept", npm, "cancel"] }), { always: "command starting with npm run test", decision: npm });
assert.deepEqual(commandKeeps({ availableDecisions: ["accept", "cancel"], proposedExecpolicyAmendment: ["npm"] }), {}, "what Codex says can be answered is all there is");
assert.deepEqual(commandKeeps({ availableDecisions: ["accept", "acceptForSession", "cancel"] }), { session: "run of this command" });
assert.deepEqual(commandKeeps({ availableDecisions: ["accept", "acceptForSession"], additionalPermissions: { network: { enabled: true } } }), {}, "a yes that would also keep more access isn't offered");
assert.equal(commandKeeps({ proposedExecpolicyAmendment: ["/bin/zsh", "-lc", "make deploy"] }).always, "command starting with make deploy");
assert.equal(commandKeeps({ proposedExecpolicyAmendment: ["git", "commit", "-m", "it's done"] }).always, "command starting with git commit -m 'it'\\''s done'");
for (const words of [["python3", "-c", "import os\nos.remove('a')"], ["echo", "x".repeat(200)], [], ["a", 1], "npm"]) assert.deepEqual(commandKeeps({ proposedExecpolicyAmendment: words }), {}, "nor one the card couldn't say whole");

// A connection: its host, for both.
const host = "registry.npmjs.org";
const allow = { host, action: "allow" };
const net = { networkApprovalContext: { host, protocol: "https" }, proposedNetworkPolicyAmendments: [{ host, action: "deny" }, allow] };
assert.deepEqual(commandKeeps(net), { ...both(`connection to ${host}`), decision: { applyNetworkPolicyAmendment: { network_policy_amendment: allow } } });
assert.deepEqual(commandKeeps({ ...net, proposedNetworkPolicyAmendments: null }), { session: `connection to ${host}` });
assert.deepEqual(commandKeeps({ ...net, availableDecisions: ["accept", { applyNetworkPolicyAmendment: { network_policy_amendment: { host, action: "deny" } } }] }), {}, "a block isn't a yes");

console.log("ok  what Codex can remember of a yes, and what the card says of it");
