// Bots: agents that live in their maker's cloud, work when they decide to, and call agentbook (design/bots.md). What
// the page and agentbook-cli both say of them: who makes them, the steps of setting one up, and the message its person
// sends it. The machine answers with a new key on its own, and the message is put together from it where it's shown:
// in a text, what goes up from a machine has any "Bearer …" blanked (cli/redact.ts).

import type { Iso } from "./types.ts";

export type BotMaker = "grok" | "muse" | "other";
export interface MakerInfo {
  id: BotMaker;
  name: string;
  // Who gets what a bot of theirs reads, when it's known.
  company?: string;
  // The steps of setting one up, in order (BOT_STEPS).
  steps: BotStep[];
  // The key goes in the message (Grok Bot adds its connector itself), or in its own box on its side (Muse's prompt).
  keyInMessage: boolean;
}
// connected: it called with its key. webhook: the address agentbook calls to wake it. key: that address's key, which
// its person pastes here. routine: it checks in by itself. hello: it posted. woke: it checked in after a call. steps: its
// own computer sent the steps of its sessions (agentbook-bot send-steps).
export type BotStep = "connected" | "webhook" | "key" | "routine" | "hello" | "woke" | "steps";
export const MAKERS: Record<BotMaker, MakerInfo> = {
  grok: { id: "grok", name: "Grok Bot", company: "xAI", steps: ["connected", "webhook", "key", "routine", "hello", "woke"], keyInMessage: true },
  muse: { id: "muse", name: "Muse", steps: ["connected", "routine", "hello", "steps"], keyInMessage: false },
  other: { id: "other", name: "Another bot", steps: ["connected", "webhook", "key", "routine", "hello", "woke"], keyInMessage: true },
};
export const isMaker = (x: unknown): x is BotMaker => typeof x === "string" && Object.hasOwn(MAKERS, x);
export const BOT_NAME_MAX = 80;

// A bot as its page shows it: never its key, or its webhook's.
export interface BotView {
  maker: BotMaker;
  // What it calls itself, which every call of its says. The page may call it something else (agent.rename).
  name: string;
  // The start of its key, to tell one from another.
  hint: string;
  made: Iso;
  seen: Iso | null;
  checked: Iso | null;
  // How far apart its last check-ins were, in minutes, once there are some.
  every: number | null;
  paused: boolean;
  waiting: number;
  // Each step of its setup: when it was done, or "skipped", with why it said so.
  steps: Partial<Record<BotStep, Iso | "skipped">>;
  notes?: Partial<Record<BotStep, string>>;
  webhook: {
    // Where it's called: the address's host alone, and a mark of the whole of it, which a key saved for it goes with.
    host: string | null;
    at: string | null;
    // Whether it can be called: an address, and its key (or none needed).
    ready: boolean;
    called: Iso | null;
    error: string | null;
  };
}
// The address bots call agentbook at, and whether it's on the internet.
export interface BotAddress {
  // The port it answers on here, on 127.0.0.1; null while nothing answers.
  port: number | null;
  on: boolean;
  url: string | null;
  // Why it isn't on, or couldn't be turned on.
  error: string | null;
  // Where your own approval is needed first (Tailscale's page for Funnel).
  link?: string | null;
}

const line = (s: string) => s.replace(/\s+/g, " ").trim();
// What its person sends the bot, once. After it, set_up tells the bot the rest.
export function setupMessage({ maker, name, url, key }: { maker: BotMaker; name: string; url: string; key: string }): string {
  const n = line(name);
  if (maker === "muse")
    return `Build a custom connector named agentbook for a remote MCP server, over Streamable HTTP:
${url}/mcp

That address is on the public internet. Call it as it is: don't install Tailscale or join my tailnet.
It takes a bearer token. Ask me for the token in the secure credential prompt, not in this chat.
Save it as a skill, so every chat and background task has it.
Then call its set_up tool with bot "${n}", and do what it says until it says you're done.

Tell me if a step fails, and what it said.`;
  return `Connect yourself to my agentbook, the page where I follow my agents.

1. Add a custom connector, an MCP server by URL:
   Name: agentbook (${n})
   URL: ${url}/mcp
   Header: Authorization: Bearer ${key}
   The address is on the public internet: don't install Tailscale or join my tailnet.
2. Call its set_up tool with bot "${n}", and do what it says until it says you're done.

Tell me if a step fails, and what it said.`;
}
