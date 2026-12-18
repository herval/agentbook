// What the bot server (main.ts) and agentbook-cli (../cli/runtimes/bot/) say to each other, a JSON line each way: on the
// bot server's stdin what agentbook-cli tells it, on its stdout what came in. The bot server is a program apart, so this is all it
// ever hears of agentbook: which keys are whose (as hashes), the tools' names and shapes, and answers to calls.

import crypto from "node:crypto";
import type { BotTool } from "./tools.ts";

// The most a call's body holds, and a file.
export const CALL_MAX = 128 * 1024;
export const FILE_MAX = 25 * 1024 * 1024;
// What `agentbook-bot send-steps` calls, with the new lines of a bot's own record of its sessions: no tool of the MCP
// server's, so the bot's model is never offered it.
export const STEPS_TOOL = "steps";
// Calls a minute for one key.
export const CALLS_A_MINUTE = 60;
// How many one bot may have going at once, and how many of them files; how long it has to send a call.
export const AT_ONCE = 8;
export const FILES_AT_ONCE = 2;
export const OUT_AT_ONCE = 4;
export const SEND_MS = 30e3;
// How long an answer, or a file, waits for a bot that isn't taking it: up to twice this, as Node counts one that took
// some of it as still going the first time.
export const TAKE_MS = 15e3;
// How long agentbook-cli has to answer a call before its bot hears that it didn't.
export const ANSWER_MS = 45e3;
// How long a file you sent a bot can be fetched at its address.
export const OUT_MS = 24 * 3600e3;

// A key, as its SHA-256 (hex), and the bot it's for. `until`: an old one's last moment (ms), after a new one was made.
export interface BotKey {
  hash: string;
  bot: string;
  until?: number;
}
// A file you sent a bot, for it to fetch once at /f/<token>: `stored`, its name in the bot server's `out` folder.
export interface OutFile {
  token: string;
  bot: string;
  stored: string;
  name: string;
  until: number;
}
export type ToBotServer =
  | { t: "start"; port: number; tools: BotTool[]; instructions: string; version: string; script: string }
  | { t: "keys"; keys: BotKey[] }
  | { t: "files"; files: OutFile[] }
  | { t: "answer"; id: number; text: string; error?: boolean };
export type FromBotServer =
  | { t: "up"; port: number }
  | { t: "down"; error: string }
  | { t: "log"; line: string }
  // The answer to a call that its bot didn't get: the connection was gone, or it came too late.
  | { t: "undelivered"; id: number }
  // A call with a key agentbook-cli gave it. `conv`: which of its conversations it says it's in, when it says.
  // `upload`: a file's bytes that came with it, by its name in the bot server's `in` folder.
  | { t: "call"; id: number; bot: string; tool: string; args: Record<string, unknown>; conv?: string; upload?: { stored: string; size: number } };

export const hashKey = (key: string): string => crypto.createHash("sha256").update(key).digest("hex");
