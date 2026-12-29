// Starting the bot server (main.ts), a program apart that reads its own code and its folder, and writes only its folder
// (../apart/spawn.ts).

import fs from "node:fs";
import path from "node:path";
import { type Apart, apartArgs, spawnApart } from "../apart/spawn.ts";
import { CODE_ROOT } from "../shared/bundle.ts";
import type { FromBotServer, ToBotServer } from "./wire.ts";

// agentbook-bot, the command-line tool it serves at /bot.
export const botScript = (): string => fs.readFileSync(path.join(CODE_ROOT, "botserver", "agentbook-bot"), "utf8");

export type BotServer = Apart<ToBotServer>;
export const botServerArgs = (dir: string): string[] => apartArgs(dir, "botserver");
export const spawnBotServer = (o: { dir: string; heard: (m: Exclude<FromBotServer, { t: "log" }>) => void; log: (line: string) => void; args?: (dir: string) => string[] }): BotServer => spawnApart({ name: "bots", args: botServerArgs, ...o });
