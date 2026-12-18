// What agentbook-cli keeps of this machine's bots (../../../shared/bots.ts): cli/bots.json, which only its owner may
// read. A bot's key is kept as its hash; its webhook's key as it is, since it's sent with each call to it.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { HOME } from "../../../lib/common.ts";
import { hashKey } from "../../../botserver/wire.ts";
import type { OutFile } from "../../../botserver/wire.ts";
import type { BotMaker, BotStep } from "../../../shared/bots.ts";
import type { Iso } from "../../../shared/types.ts";
import type { Opened } from "./address.ts";
import type { Item } from "./sessions.ts";

// What a bot, or its page, is told instead of an answer.
export class No extends Error {}
export const no = (why: string): never => {
  throw new No(why);
};

// Something waiting for a bot: a message on a thread, a reply (or a picked button) under a post of its, or what it was
// asked in a comment on a page or a doc.
export interface Waiting {
  id: string;
  at: Iso;
  kind: "thread" | "post" | "comment";
  // The thread's id, the post's or the comment's, as the bot knows it.
  ref: string;
  // For a comment: the page or the doc it's on, by id, and the words, the line or the widget there.
  on?: { kind: "page" | "note"; id: string; quote?: string };
  title: string;
  text: string;
  files?: { name: string; size: number; token: string }[];
  // It asks for nothing back: its person pressed Stop.
  stop?: boolean;
  // Once given: the call that gave it last, and whether a later check-in said it's still unanswered.
  by?: number;
  said?: boolean;
}
export interface Bot {
  id: string;
  name: string;
  maker: BotMaker;
  made: Iso;
  hash: string;
  hint: string;
  // Its key before this one, which works a while longer.
  old?: { hash: string; until: number } | null;
  seen: Iso | null;
  // When it last checked in, newest last.
  checks: Iso[];
  paused: boolean;
  webhook: { url: string | null; key: string | null; no_key?: boolean; called: Iso | null; error: string | null };
  steps: Partial<Record<BotStep, Iso | "skipped">>;
  notes: Partial<Record<BotStep, string>>;
  // The version of the rules it was last told (RULES_VERSION).
  rules: number;
  waiting: Waiting[];
  // What its check-ins gave it that it hasn't answered since: said once more, and given again when it asks.
  given: Waiting[];
  // How many of what waited were dropped, as too many, since it last checked in.
  dropped?: number;
  // When it opened its threads today.
  opened: Iso[];
  // Its sessions as its own computer keeps them, by "<agent>/<session>" (sessions.ts): the most recent SESSIONS_MAX.
  sessions?: Record<string, BotSession>;
  // When threads were made for its sessions today.
  chats?: Iso[];
}
// One of its sessions, and the thread its steps go on.
export interface BotSession {
  // The thread its steps go on now: null until that's known.
  thread: string | null;
  // A thread made for it (a chat with its person, in its own app): what they said to each other is on the thread too.
  mine?: boolean;
  // Its first message's source (sessions.ts).
  from?: string;
  // Left off agentbook: its lines are read and dropped.
  off?: boolean;
  // The last line taken, and when.
  seq: number;
  at: Iso;
  // What came before its thread was known.
  held?: Item[];
}
interface Kept {
  bots: Bot[];
  files: OutFile[];
  // The address, once it was turned on; null while it's off. `leaving`: the last bot went and it couldn't be closed
  // then, so that's tried again.
  public: Opened | null;
  leaving?: boolean;
  // Why agentbook turned the address off by itself, until it's turned on again.
  shut?: string;
}

const file = () => path.join(HOME, "cli", "bots.json");
export const botServerDir = () => path.join(HOME, "cli", "bots");
export const newKey = (): string => `abb_${crypto.randomBytes(32).toString("base64url")}`;
export const hintOf = (key: string) => key.slice(0, 8);

export function createBotStore() {
  let kept: Kept = { bots: [], files: [], public: null };
  try {
    const k = JSON.parse(fs.readFileSync(file(), "utf8")) as Partial<Kept>;
    kept = { bots: Array.isArray(k.bots) ? k.bots : [], files: Array.isArray(k.files) ? k.files : [], public: k.public || null, leaving: !!k.leaving, ...(typeof k.shut === "string" ? { shut: k.shut } : {}) };
  } catch {}
  function save() {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = `${file()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(kept, null, 1) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, file());
  }
  return {
    kept,
    save,
    bot: (id: string) => kept.bots.find((b) => b.id === id) || null,
    make({ name, maker }: { name: string; maker: BotMaker }): { bot: Bot; key: string } {
      const key = newKey();
      const bot: Bot = {
        id: `bot-${crypto.randomBytes(5).toString("hex")}`, name, maker, made: new Date().toISOString(), hash: hashKey(key), hint: hintOf(key), seen: null, checks: [], paused: false,
        webhook: { url: null, key: null, called: null, error: null }, steps: {}, notes: {}, rules: 0, waiting: [], given: [], opened: [],
      };
      kept.bots.push(bot);
      save();
      return { bot, key };
    },
    remove(id: string) {
      kept.bots = kept.bots.filter((b) => b.id !== id);
      save();
    },
  };
}
export type BotStore = ReturnType<typeof createBotStore>;
