// Bots (Grok Bot, Muse: design/bots.md), as a runtime: each is an agent its person added on the page, with a key of its
// own, and everything it does comes in through the bot server (../../../botserver/) as one of its ten tools. Nothing here
// starts a bot or reads what it's doing: a thread has what it says, and what its person sends waits in its mailbox
// until it checks in, which a call to its webhook asks it to (wake.ts).
//
// The bot server runs while there's a bot, or while its address is on the internet. What it's told is only which keys are whose, as hashes; every call is checked here
// again, against the bot it came for: its threads, its posts, its name.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { VERSION } from "../../../lib/common.ts";
import { atMost, botScript, spawnBotServer } from "../../../botserver/spawn.ts";
import type { BotServer } from "../../../botserver/spawn.ts";
import { BOT_TOOLS, BOT_TOOL_NAMES, INSTRUCTIONS, RULES, RULES_VERSION } from "../../../botserver/tools.ts";
import { hashKey, OUT_MS, STEPS_TOOL } from "../../../botserver/wire.ts";
import type { FromBotServer, OutFile } from "../../../botserver/wire.ts";
import { BOT_NAME_MAX, isMaker, MAKERS } from "../../../shared/bots.ts";
import type { BotAddress, BotMaker, BotStep, BotView } from "../../../shared/bots.ts";
import { RUNTIMES } from "../../../shared/runtimes.ts";
import type { AnswerFile, FileEvent, Session } from "../../../shared/types.ts";
import { addSay, blank, liveOf, short, summaryOf } from "../kit/steps.ts";
import type { DriverDigest } from "../kit/steps.ts";
import type { Runtime, RuntimeContext, StartRequest } from "../runtime.ts";
import type { Opened, PublicAddress } from "./address.ts";
import { begun, checksIn, itemsOf, keepSteps, keptSteps, naming, oursOf, stepIn } from "./sessions.ts";
import type { Item } from "./sessions.ts";
import { createBotStore, botServerDir, hintOf, newKey, No, no } from "./store.ts";
import type { Bot, BotSession, Waiting } from "./store.ts";
import { askAs, listed, readAs, whyNot } from "./things.ts";
import { canWake, createWaker, hostOf, markOf, webhookProblem } from "./wake.ts";

export const BOTS_PORT = () => Number(process.env.AGENTBOOK_BOTS_PORT || 4311);
const THREADS_A_DAY = 10;
const QUIET_MS = () => Number(process.env.AGENTBOOK_BOT_QUIET_MS || 10 * 60e3);
const AGAIN_MS = () => Number(process.env.AGENTBOOK_BOT_AGAIN_MS || 5 * 60e3);
const TICK_MS = () => Number(process.env.AGENTBOOK_BOT_TICK_MS || 30e3);
const OLD_KEY_MS = 3600e3;
// How many times in a row the bot server may fail to start before its address is turned off: about 6 seconds.
const SHUT_AFTER = 3;
const WAITING_MAX = 200;
const GIVEN_MS = 7 * 86400e3;
const HOUR = 3600e3;
const DAY = 24 * HOUR;
// How much of each a bot may do: so many in so long. One that went wrong, or was talked into it, stops there.
const MOST: Record<"say" | "ask" | "post" | "send_file" | "comment" | "steps", [number, number, string]> = {
  say: [60, HOUR, "an hour"],
  ask: [20, HOUR, "an hour"],
  post: [40, HOUR, "an hour"],
  send_file: [50, DAY, "a day"],
  comment: [60, HOUR, "an hour"],
  steps: [600, HOUR, "an hour"],
};
// Its sessions kept (by when their last line came), and how many threads may be made for them in a day; how many may
// hold lines until their thread is known, and how many each, cut short.
const SESSIONS_MAX = 300;
const CHATS_A_DAY = () => Number(process.env.AGENTBOOK_BOT_CHATS_A_DAY || 40);
// The sources of a bot's chats with its person (sessions.ts), the only sessions made into threads: Muse's computer
// runs many helpers (its feed, its ideas, its check on the day), each a session that starts with a message too.
const CHAT_SOURCES = () => new Set((process.env.AGENTBOOK_BOT_CHAT_SOURCES || "").split(",").map((x) => x.trim()).filter(Boolean));
const HOLDING_MAX = 20;
const HELD_MAX = 60;
const HELD_TEXT = 600;
const FILE_BYTES_A_DAY = 250 * 1024 * 1024;

// What of agentbook-cli a bot's adapter uses beside its context.
export interface BotHost {
  // Its server, asked as any agent's tools ask it (a feed post).
  server(method: string, route: string, body: unknown): Promise<{ error?: string; status?: number; [k: string]: unknown }>;
  // A file put on one of its threads: its bytes, or where they are.
  addFile(post: string, f: { name: string; title?: string; buf?: Buffer; path?: string }): Promise<unknown>;
  changed(): void;
  address: PublicAddress;
}
const asText = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");
const asList = (x: unknown, max: number, each: number) => (Array.isArray(x) ? x : typeof x === "string" && x ? [x] : []).map((v) => asText(v, each)).filter(Boolean).slice(0, max);
const isUrl = (s: string) => /^https?:\/\/[^\s]+$/i.test(s);
const sameName = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();
const clock = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

// A new key, and what the message to its bot is made of (shared/bots.ts's setupMessage).
export interface NewKey {
  key: string;
  maker: BotMaker;
  name: string;
  url: string;
}

// What its person said under a post of its, or asked it in a comment (`on`, `comment`: the comment's id) on a page or a
// doc, whose id is `post`.
export interface Told {
  post: string;
  title: string;
  text: string;
  on?: "page" | "note";
  comment?: string;
  quote?: string;
}

export function createBots(host: BotHost): Runtime & {
  add(x: { name: string; maker: string }): NewKey & { bot: Bot };
  change(id: string, x: { do: string; url?: string; key?: string; at?: string }): Promise<Record<string, unknown>>;
  tell(id: string, x: Told): void;
  view(id: string): BotView | null;
  addressNow(): BotAddress;
  setAddress(on: boolean): Promise<BotAddress>;
} {
  let ctx: RuntimeContext = null;
  const store = createBotStore();
  const off = process.env.AGENTBOOK_BOTS === "0";
  const log = (line: string) => ctx?.log(line);
  const calls = atMost(log);
  const digests = new Map<string, DriverDigest>();
  // A thread's steps: what this agentbook-cli saw, else what it kept (sessions.ts).
  const digest = (id: string) => digests.get(id) || digests.set(id, keptSteps(id)).get(id)!;
  const thread = (id: string): Session | undefined => ctx.state.sessions[id];
  const now = () => new Date().toISOString();
  function kept() {
    store.save();
    host.changed();
  }
  const waker = createWaker({ changed: () => kept(), log });

  /* ---------- the bot server ---------- */

  let server: BotServer | null = null;
  let port: number | null = null;
  let serverError: string | null = null;
  let tries = 0;
  function tellKeys() {
    const t = Date.now();
    server?.tell({ t: "keys", keys: store.kept.bots.flatMap((b) => [{ hash: b.hash, bot: b.id }, ...(b.old && b.old.until > t ? [{ hash: b.old.hash, bot: b.id, until: b.old.until }] : [])]) });
  }
  // The files waiting to be fetched, and the bytes of those that aren't any more gone: their day is over, or their bot
  // was removed. A paused bot's wait until it's back.
  function tellFiles() {
    const t = Date.now();
    const waits = (f: OutFile) => f.until > t && !!store.bot(f.bot);
    for (const f of store.kept.files) if (!waits(f)) fs.rmSync(path.join(botServerDir(), "out", f.stored), { force: true });
    store.kept.files = store.kept.files.filter(waits);
    server?.tell({ t: "files", files: store.kept.files.filter((f) => !store.bot(f.bot)!.paused) });
  }
  // Held while the address is on, with a bot or not: that leads to its port, which no other program may have then.
  let opening = 0;
  // Who waits for it to have its port: told null once it does, or why it doesn't.
  const waitUp = new Set<(why: string | null) => void>();
  function tellUp(why: string | null) {
    for (const f of waitUp) f(why);
    waitUp.clear();
  }
  const up = () =>
    port !== null
      ? Promise.resolve(null)
      : new Promise<string | null>((r) => {
          waitUp.add(r);
          setTimeout(() => waitUp.delete(r) && r("The program bots call didn't start in 10 seconds."), 10e3).unref?.();
        });
  function open() {
    if (server || off || !(store.kept.bots.length || store.kept.public || opening)) return;
    const dir = botServerDir();
    fs.rmSync(path.join(dir, "in"), { recursive: true, force: true });
    undo.clear();
    // Its calls are counted from 1 again.
    for (const b of store.kept.bots) for (const w of b.given) delete w.by;
    const d = spawnBotServer({ dir, heard, log });
    server = d;
    d.tell({ t: "start", port: BOTS_PORT(), tools: BOT_TOOLS, instructions: INSTRUCTIONS, version: VERSION || "0", script: botScript() });
    tellKeys();
    tellFiles();
    void d.exited.then(() => {
      if (server !== d) return;
      server = null;
      port = null;
      tellUp(serverError || "The program bots call stopped.");
      host.changed();
      // It stopped by itself: again, later each time.
      const wait = Math.min(5 * 60e3, 2000 * 2 ** tries++);
      setTimeout(open, wait).unref?.();
      if (tries >= SHUT_AFTER && store.kept.public) void shut();
    });
  }
  // The address leads to whatever has the bot server's port. When the bot server can't have it, the address goes. Not at the first
  // try: the bot server of the agentbook before this one may be stopping still.
  async function shut() {
    const why = serverError ? `${serverError.replace(/\.$/, "")}, so agentbook turned the public address off.` : "The program bots call didn't start, so agentbook turned the public address off.";
    await host.address.close(() => store.kept.public, BOTS_PORT(), keep, () => port === null);
    if (!store.kept.public) store.kept.shut = why;
    kept();
  }
  async function close() {
    const d = server;
    server = null;
    port = null;
    await d?.stop();
  }
  process.once("exit", () => void server?.stop());
  // What a check-in gave, by its call: put back when the bot server says the bot never got the answer.
  const undo = new Map<number, () => void>();
  function heard(m: Exclude<FromBotServer, { t: "log" }>) {
    if (m.t === "up") {
      port = m.port;
      serverError = null;
      tries = 0;
      log(`bots: answering on 127.0.0.1:${m.port}`);
      tellUp(null);
      void host.address.recheck(() => store.kept.public, m.port).then(host.changed);
      return host.changed();
    }
    if (m.t === "down") {
      serverError = m.error;
      return log(`bots: couldn't start: ${m.error}`);
    }
    if (m.t === "undelivered") {
      undo.get(m.id)?.();
      undo.delete(m.id);
      return;
    }
    void called(m).then(
      (text) => server?.tell({ t: "answer", id: m.id, text }),
      (e) => {
        if (!(e instanceof No)) log(`bots: ${m.tool}: ${e.stack || e.message}`);
        server?.tell({ t: "answer", id: m.id, text: e instanceof No ? e.message : "agentbook couldn't do that just now. Try again in a minute.", error: true });
      },
    );
  }

  /* ---------- a call ---------- */

  type Args = Record<string, unknown>;
  interface Call {
    id: number;
    bot: Bot;
    args: Args;
    upload?: { path: string; size: number };
  }
  async function called(m: Extract<FromBotServer, { t: "call" }>): Promise<string> {
    const b = store.bot(m.bot);
    if (!b || !(BOT_TOOL_NAMES.has(m.tool) || m.tool === STEPS_TOOL)) return no("This connection was taken off agentbook. Ask your person for a new one.");
    if (b.paused) return no("Your person paused you on agentbook. Keep what you have to say, and stop calling until they say you're back.");
    const said = asText(m.args.bot, BOT_NAME_MAX);
    if (!said) return no(`Say your name on every call: bot "${b.name}", if that's you.`);
    if (!sameName(said, b.name)) return no(`This connector is ${b.name}'s, and you said you're ${said}. Use the agentbook connector with your own name in it. If there is none, ask your person to add you on agentbook.`);
    const woken = b.webhook.called && Date.now() - Date.parse(b.webhook.called) < 3 * 60e3;
    calls(`bots: ${b.name}: ${m.tool}${woken ? ", just after a wake" : ""}${m.conv ? `, conversation ${m.conv.slice(0, 8)}` : ""}`);
    b.seen = now();
    if (!b.steps.connected) b.steps.connected = b.seen;
    const call: Call = { id: m.id, bot: b, args: m.args, ...(m.upload ? { upload: { path: path.join(botServerDir(), "in", path.basename(m.upload.stored)), size: m.upload.size } } : {}) };
    try {
      return await TOOLS[m.tool](call);
    } finally {
      kept();
    }
  }
  // So many of each in an hour or a day, by when it did the last ones.
  const did = new Map<string, { at: number; bytes: number }[]>();
  function count(b: Bot, what: keyof typeof MOST, bytes = 0) {
    const [most, ms, each] = MOST[what];
    const k = `${b.id} ${what}`;
    const list = (did.get(k) || []).filter((x) => Date.now() - x.at < ms);
    if (list.length >= most) return no(`That's ${most} in ${each}, as many as you may. Keep it for later, or put more in one.`);
    if (bytes && list.reduce((n, x) => n + x.bytes, 0) + bytes > FILE_BYTES_A_DAY) return no("That's 250 MB of files in a day, as much as you may send. Keep it for tomorrow.");
    did.set(k, [...list, { at: Date.now(), bytes }]);
  }
  // It answered: what it was given there isn't waiting on it any more.
  const answered = (b: Bot, kind: Waiting["kind"], ref: string) => void (b.given = b.given.filter((w) => w.kind !== kind || w.ref !== ref));
  // One of this bot's own threads, by the id it was given.
  function own(b: Bot, id: string): Session {
    const s = id ? thread(id) : undefined;
    if (!s || s.agent !== b.id) return no(id ? `You have no thread "${id.slice(0, 60)}" on agentbook. open_thread makes one, and check_in says which are waiting.` : "Say which thread: its id, as open_thread or check_in gave it.");
    return s;
  }
  const TOOLS: Record<string, (c: Call) => Promise<string>> = {
    set_up: async ({ bot: b, args }) => setUp(b, args),
    async check_in({ id: call, bot: b, args }) {
      if (args.peek === true) return b.waiting.length ? `${b.waiting.length} ${b.waiting.length === 1 ? "thing is" : "things are"} waiting for you.` : "It works. Nothing is waiting for you.";
      const t = now();
      b.checks = [...b.checks, t].slice(-12);
      if (b.webhook.called && !b.steps.woke && Date.now() - Date.parse(b.webhook.called) < 10 * 60e3) b.steps.woke = t;
      const was = { rules: b.rules, dropped: b.dropped };
      const rules = b.rules < RULES_VERSION ? `\n\nHow you work on agentbook:\n${RULES.map((r) => `- ${r}`).join("\n")}` : "";
      b.rules = RULES_VERSION;
      // A Stop is over once something newer came on its thread.
      const over = (w: Waiting) => !!w.stop && [...b.given, ...b.waiting].some((x) => x.kind === w.kind && x.ref === w.ref && !x.stop && x.at > w.at);
      const open = b.given.filter((w) => Date.parse(t) - Date.parse(w.at) < GIVEN_MS && !over(w));
      // What it got before and never answered, said once: an answer can be lost on its way, or in a run that stopped.
      // A Stop is given whole again, as it may be working on.
      const unsaid = args.again === true ? [] : open.filter((w) => !w.said);
      const late = unsaid.filter((w) => !w.stop);
      const list = args.again === true ? [...open, ...b.waiting] : [...unsaid.filter((w) => w.stop), ...b.waiting];
      for (const w of unsaid) w.said = true;
      for (const w of list) w.by = call;
      b.given = [...open, ...b.waiting].slice(-WAITING_MAX);
      const lost = b.dropped || 0;
      b.waiting = [];
      b.dropped = 0;
      for (const id of new Set(list.filter((w) => w.kind === "thread" && !w.stop).map((w) => w.ref))) if (thread(id)?.agent === b.id) working(id, "Reading what you sent");
      if (undo.size > 200) undo.delete(undo.keys().next().value);
      undo.set(call, () => {
        b.rules = Math.min(b.rules, was.rules);
        // What was answered meanwhile, or given again by a later check-in, stays as it is.
        const back = b.given.filter((w) => w.by === call && !over(w));
        b.waiting = [...back, ...b.waiting];
        b.given = b.given.filter((w) => w.by !== call);
        b.dropped = (b.dropped || 0) + (was.dropped || 0);
        for (const w of [...unsaid, ...back]) w.said = false;
        again.delete(b.id);
        for (const id of new Set(back.filter((w) => w.kind === "thread" && !w.stop).map((w) => w.ref))) if (thread(id)?.busy) working(id, waitsFor(b));
        kept();
      });
      const todo = nextStep(b);
      const more = todo && todo !== "woke" ? "\n\nYour setup isn't finished: call set_up." : "";
      const before = late.length ? `\n\nYou haven't answered ${late.length === 1 ? "this" : "these"} from before: ${late.slice(0, 5).map((w) => `"${short(w.title || w.text, 60)}" (id "${w.ref}")`).join(", ")}${late.length > 5 ? `, and ${late.length - 5} more` : ""}. If you don't have ${late.length === 1 ? "it" : "them"} any more, call check_in with again true.` : "";
      const gone = lost ? `\n\n${lost === 1 ? "One older message was" : `${lost} older messages were`} dropped, as more than ${WAITING_MAX} waited. Tell your person.` : "";
      if (!list.length) return `${late.length ? "Nothing new is" : "Nothing is"} waiting for you.${before}${gone}${rules}${more}`;
      return `${list.length === 1 ? "One thing is" : `${list.length} things are`} waiting for you.\n\n${list.map((w, i) => told(b, w, list.length > 1 ? i + 1 : 0)).join("\n\n")}${before}${gone}${rules}${more}`;
    },
    async post({ bot: b, args }) {
      const id = asText(args.id, 120);
      const title = asText(args.title, 200);
      const reply = asText(args.reply, 4000);
      const text = typeof args.text === "string" ? args.text.slice(0, 20000) : undefined;
      const link = asText(args.link, 2000);
      const images = args.images === undefined ? undefined : asList(args.images, 8, 2000);
      const buttons = args.buttons === undefined ? undefined : asList(args.buttons, 4, 40);
      if (link && !isUrl(link)) return no("link is a web address (https://…).");
      if (images?.some((x) => !isUrl(x))) return no("An image is a web address (https://…).");
      const more = title || text !== undefined || link || images || buttons || args.state !== undefined;
      if (!more && !reply) return no("Say what to post: a title and text, or a reply with the post's id.");
      if (!id && !title) return no("A new post needs a title. To change one or answer under it, give its id.");
      const key = id || `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "post"}-${crypto.randomBytes(2).toString("hex")}`;
      const write = {
        id: key,
        ...(title ? { title } : {}),
        ...(text !== undefined ? { text } : {}),
        ...(link ? { link } : {}),
        ...(images ? { images } : {}),
        ...(buttons ? { buttons: buttons.map((x) => ({ label: x, value: x })) } : {}),
        ...(["running", "done", "failed"].includes(args.state as string) ? { state: args.state } : {}),
        ...(args.quiet === true ? { notify: "quiet" } : {}),
        ...(reply ? { reply } : {}),
        ...(more ? { replies: true } : {}),
      };
      count(b, "post");
      const r = await host.server("POST", "/fposts/put", { write, post: null, agent: b.id });
      if (r.error) return no(r.status === 404 ? `You have no post "${key}". Leave reply out and give a title to make one.` : r.status && r.status < 500 ? String(r.error).replace(/\s*ab_\w+[^.]*\./g, "") : "agentbook's page can't be reached just now. Keep it, and try again at your next check-in.");
      if (!b.steps.hello) b.steps.hello = now();
      if (id) answered(b, "post", key);
      if (r.replied) return `Said it under "${key}".`;
      return `${r.created ? "Posted" : "Changed"}. The post's id is "${key}": use it to change the post, or to answer a reply under it.`;
    },
    async open_thread({ bot: b, args }) {
      const title = asText(args.title, 140);
      const text = asText(args.text, 20000);
      if (!title || !text) return no("A thread needs a title and a first message.");
      const id = openThread(b, title);
      speak(id, text);
      rest(id);
      return `Opened. The thread's id is "${id}": give it to say, ask and send_file.`;
    },
    async say({ bot: b, args }) {
      const s = own(b, asText(args.thread, 80));
      const text = asText(args.text, 20000);
      if (!text) return no("Say something: text is empty.");
      count(b, "say");
      const title = asText(args.title, 140);
      if (title) ctx.emit({ e: "fact", op: { t: "session.post", post: s.id, title, rename: true } });
      const state = args.state === "working" || args.state === "done" ? args.state : "waiting";
      if (state === "done") await ctx.mcpCall({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "ab_verdict", arguments: { verdict: "done", line: "Finished, with nothing left to do", stage: "done" } } }, { proc: s.proc });
      if (state !== "working") working(s.id); // its turn ends with this
      speak(s.id, text);
      if (state === "working") working(s.id, "Working");
      else rest(s.id);
      answered(b, "thread", s.id);
      return "Said it.";
    },
    async ask({ bot: b, args }) {
      const question = asText(args.question, 300);
      if (!question) return no("Say what you're asking.");
      const given = asText(args.thread, 80);
      const choices = asList(args.choices, 5, 80);
      if (given) own(b, given);
      count(b, "ask");
      const id = given || openThread(b, short(question, 80));
      answered(b, "thread", id);
      ctx.emit({
        e: "ask", thread: id, kind: choices.length ? "choice" : "text", title: question, detail: asText(args.detail, 1000), preview: asText(args.preview, 4000),
        options: choices.map((label) => ({ label, detail: null })), default: null, until: null, key: null, request_id: null, tool_name: null, other: true,
      });
      rest(id, "waiting");
      return `Asked, on the thread "${id}". Don't do what it decides until the answer comes, with check_in.`;
    },
    async send_file({ bot: b, args, upload }) {
      const s = own(b, asText(args.thread, 80));
      const name = path.basename(asText(args.name, 200).replace(/[\x00-\x1f\\]/g, "")) || "file";
      const title = asText(args.title, 140) || undefined;
      const url = asText(args.url, 2000);
      if (s.busy) touched.set(s.id, Date.now());
      count(b, "send_file", upload?.size || 0);
      if (upload) await host.addFile(s.id, { name, title, path: upload.path });
      else if (typeof args.text === "string" && args.text) await host.addFile(s.id, { name, title, buf: Buffer.from(args.text.slice(0, 100000), "utf8") });
      else if (url) {
        // Only its address: nothing here fetches what a bot names.
        if (!isUrl(url)) return no("url is a web address (https://…).");
        speak(s.id, `[${(title || name).replace(/[[\]]/g, "")}](${url.replace(/[()\s]/g, encodeURIComponent)})`);
      } else return no("Give the file's text, or its url. For a file on your own computer, use agentbook-bot: set_up says how.");
      return `"${name}" is on the thread.`;
    },
    list: ({ bot: b }) => listed(askAs(host, b.id)),
    async read({ bot: b, args }) {
      const w = { page: asText(args.page, 200), doc: asText(args.doc, 200), group: asText(args.group, 200), thread: asText(args.thread, 200), file: asText(args.file, 500), from: args.from };
      if (!w.page && !w.doc && !w.group && !w.thread) return no("Say what to read: a page, a doc, a group or a thread, by its id. list says what you can read.");
      return readAs(askAs(host, b.id), w);
    },
    async comment({ bot: b, args }) {
      const page = asText(args.page, 200);
      const doc = asText(args.doc, 200);
      const text = asText(args.text, 4000);
      const on = asText(args.on, 2000);
      const find = typeof args.find === "string" ? args.find : "";
      const under = asText(args.comment, 80);
      if (!page === !doc) return no("Say where: a page, or a doc, by its id.");
      if (find && page) return no("An edit can be suggested on a doc only. On a page, say what you'd change in text.");
      if (!text && !find) return no("Say something: text is empty.");
      count(b, "comment");
      const ask = askAs(host, b.id);
      const r = find
        ? await ask("/notes/suggest", { note: doc, find, replace: typeof args.replace === "string" ? args.replace : "", why: text, comment: under || null })
        : await ask("/notes/comment", { ...(page ? { page, ...(on ? { place: on } : {}) } : { note: doc, ...(on ? { quote: on } : {}) }), text, comment: under || null });
      if (r.error) return no(whyNot(r));
      if (under) answered(b, "comment", under);
      return find ? `Suggested. Your person accepts it or not, in the comment "${r.comment}".` : under ? "Said it there." : `Said it. The comment's id is "${r.comment}": use it to answer there.`;
    },
    // agentbook-bot send-steps: new lines of one of its sessions, as its computer keeps them.
    async [STEPS_TOOL]({ bot: b, args }) {
      const agent = asText(args.agent, 120);
      const session = asText(args.session, 120);
      const name = /^[\w.-]+$/;
      if (!name.test(agent) || !name.test(session)) return no("Say which session: agent and session, as its folders and its file are named.");
      count(b, "steps");
      const { items, bad, sources } = itemsOf(typeof args.lines === "string" ? args.lines : "");
      for (const x of sources) {
        if (heardFrom.has(`${b.id} ${x}`)) continue;
        heardFrom.add(`${b.id} ${x}`);
        log(`bots: ${b.name}: steps from a session whose lines say source "${x}"`);
      }
      if (!b.steps.steps) b.steps.steps = now();
      const n = took(b, `${agent}/${session}`, items);
      return `Took ${n} new ${n === 1 ? "line" : "lines"}.${bad ? ` ${bad} weren't JSON, and were left out.` : ""}`;
    },
  };

  /* ---------- its threads ---------- */

  function openThread(b: Bot, title: string): string {
    const day = Date.now() - 24 * 3600e3;
    b.opened = b.opened.filter((t) => Date.parse(t) > day);
    if (b.opened.length >= THREADS_A_DAY) return no(`You opened ${THREADS_A_DAY} threads in the last day, as many as you may. Go on in one you have, or post.`);
    b.opened.push(now());
    const id = makeThread(b, {});
    ctx.emit({ e: "fact", op: { t: "session.post", post: id, title } });
    working(id, "Working");
    return id;
  }
  function makeThread(b: Bot, more: { launch?: string; started?: string }): string {
    const id = `bt${crypto.randomBytes(6).toString("hex")}`;
    const t = more.started || now();
    ctx.emit({ e: "thread", thread: id, agent: b.id, kind: "bot", cwd: "", root: "", repo: "", branch: "", started: t, updated: t, ...more });
    return id;
  }
  function speak(id: string, text: string) {
    const step = { id: crypto.randomUUID(), at: now(), text };
    addSay(digest(id), step);
    keepSteps(id, "", [{ ...step, seq: 0, kind: "said" }]);
    ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text });
    ctx.emit({ e: "changed", thread: id, save: true });
  }

  /* ---------- its sessions, from its own computer ---------- */

  // The sources its sessions' lines named, each logged once.
  const heardFrom = new Set<string>();

  // New lines of one of its sessions (sessions.ts). Each goes on the thread the session works on: one of the bot's own
  // that it named, as a run that checked in does; or one made for it, a chat with its person in its own app. Until
  // that's known, what came is held. How many lines were new.
  function took(b: Bot, key: string, items: Item[]): number {
    const all = (b.sessions ||= {});
    const s: BotSession = all[key] || { thread: null, seq: -1, at: now() };
    const fresh = items.filter((i) => i.seq > s.seq).sort((x, y) => x.seq - y.seq);
    if (!fresh.length) return 0;
    const from = fresh.find((i) => i.kind === "you" && i.source)?.source;
    if (from && !s.from) {
      s.from = from;
      log(`bots: ${b.name}: session ${key} starts with source "${from}"`);
    }
    let todo = s.off ? [] : fresh;
    if (!s.thread && !s.off) {
      const seen = [...(s.held || []), ...fresh];
      const named = naming(seen).find((n) => n && thread(n.thread)?.agent === b.id);
      if (named) s.thread = named.thread;
      else if (begun(seen) && !checksIn(seen) && CHAT_SOURCES().has(s.from || "")) {
        // Refused, not dropped: agentbook-bot sends them again tomorrow.
        b.chats = (b.chats || []).filter((t) => Date.now() - Date.parse(t) < DAY);
        if (b.chats.length >= CHATS_A_DAY()) return no(`That's ${CHATS_A_DAY()} threads made from your sessions in a day, as many as you may. Send the rest tomorrow.`);
        b.chats.push(now());
        const first = seen.find((i) => i.kind === "you") || seen.find((i) => i.kind === "said");
        s.thread = makeThread(b, { started: seen[0].at || undefined });
        s.mine = true;
        ctx.emit({ e: "fact", op: { t: "session.post", post: s.thread, title: short(first?.text || b.name, 80) } });
      } else {
        // A run that checked in and named no thread of its own yet: maybe it never does (nothing was waiting).
        const cut = (x?: string) => (x && x.length > HELD_TEXT ? x.slice(0, HELD_TEXT) + "…" : x);
        s.held = seen.slice(-HELD_MAX).map((i) => ({ ...i, text: cut(i.text), args: oursOf(i) ? i.args : cut(i.args) }));
      }
      if (s.thread) {
        delete s.held;
        todo = seen;
      }
    }
    s.seq = fresh.at(-1)!.seq;
    s.at = now();
    all[key] = s;
    const keys = Object.keys(all);
    if (keys.length > SESSIONS_MAX) for (const k of keys.sort((x, y) => all[x].at.localeCompare(all[y].at)).slice(0, keys.length - SESSIONS_MAX)) delete all[k];
    for (const k of Object.keys(all).filter((k) => all[k].held).sort((x, y) => all[y].at.localeCompare(all[x].at)).slice(HOLDING_MAX)) delete all[k].held;
    if (s.thread && todo.length) fold(b, key, s, todo);
    return fresh.length;
  }
  function fold(b: Bot, key: string, s: BotSession, items: Item[]) {
    const on = new Map<string, Item[]>();
    let at = s.thread!;
    const names = s.mine ? [] : naming(items);
    items.forEach((i, n) => {
      const named = names[n];
      if (named && named.then && named.thread !== at && thread(named.thread)?.agent === b.id) at = named.thread;
      // What started a run that checked in (its routine's instruction) isn't its person's to read.
      if (i.kind === "you" && !s.mine) return;
      on.set(at, [...(on.get(at) || []), i]);
    });
    s.thread = at;
    for (const [id, list] of on) {
      if (!thread(id)) continue;
      const d = digest(id);
      for (const i of list) stepIn(d, key, i);
      keepSteps(id, key, list);
      if (s.mine) said(id, list);
      else if (thread(id)?.busy) touched.set(id, Date.now());
      ctx.emit({ e: "changed", thread: id, save: true });
    }
  }
  // A chat's words, on its thread: its person's, and the bot's answers (what it said with no tool after it).
  function said(id: string, items: Item[]) {
    items.forEach((i, n) => {
      if (i.kind === "you") ctx.emit({ e: "message", thread: id, from: "human", via: "terminal", text: i.text, ...(i.at ? { when: i.at } : {}) });
      else if (i.kind === "said" && items.slice(n + 1).find((x) => x.kind === "call" || x.kind === "you")?.kind !== "call")
        ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text: i.text, ...(i.at ? { when: i.at } : {}) });
    });
    // Going, unless it answered, or what came is old (sent late, or all at once the first time).
    const last = items.at(-1)!;
    if (last.kind === "said" || Date.now() - Date.parse(last.at || "") > QUIET_MS()) {
      if (thread(id)?.busy) rest(id);
    } else working(id, "Working");
  }

  // When something last happened on each thread that's going.
  const touched = new Map<string, number>();
  // Its turn, going: from its person's message, or its first word, until it says where it got to.
  function working(id: string, text?: string) {
    const s = thread(id);
    if (!s) return;
    touched.set(id, Date.now());
    if (!s.busy || s.state === "done") ctx.emit({ e: "turn.start", thread: id, ...(text ? { text } : {}) });
    else if (text && s.doing !== text) ctx.emit({ e: "fact", op: { t: "session.status", post: id, state: "working", text } });
  }
  const rest = (id: string, state: "idle" | "waiting" = "idle", text?: string) => {
    touched.delete(id);
    ctx.emit({ e: "turn.end", thread: id, state, ...(text ? { text } : {}) });
  };

  /* ---------- its mailbox ---------- */

  const waitsFor = (b: Bot) => (canWake(b) ? `Waking ${b.name}` : b.paused ? `${b.name} is paused` : `Waiting for ${b.name} to check in`);
  function put(b: Bot, w: Omit<Waiting, "id" | "at">) {
    const all = [...b.waiting, { id: crypto.randomUUID(), at: now(), ...w }];
    b.waiting = all.slice(-WAITING_MAX);
    b.dropped = (b.dropped || 0) + all.length - b.waiting.length;
    again.delete(b.id);
    kept();
    waker.soon(b);
  }
  // A file its person attached, at an address only the bot hears, for a day.
  function out(b: Bot, files: (AnswerFile | FileEvent)[]): Waiting["files"] {
    const list = [];
    for (const f of files) {
      if (!f.path || !fs.existsSync(f.path)) continue;
      const stored = crypto.randomBytes(16).toString("hex");
      const token = crypto.randomBytes(32).toString("base64url");
      fs.mkdirSync(path.join(botServerDir(), "out"), { recursive: true, mode: 0o700 });
      fs.copyFileSync(f.path, path.join(botServerDir(), "out", stored));
      store.kept.files.push({ token, bot: b.id, stored, name: f.name, until: Date.now() + OUT_MS });
      list.push({ name: f.name, size: f.size, token });
    }
    if (list.length) tellFiles();
    return list;
  }
  const base = () => store.kept.public?.url || `http://127.0.0.1:${port || BOTS_PORT()}`;
  // One thing waiting, as check_in tells it: what it's about, the last of what was said before, and where to answer.
  function told(b: Bot, w: Waiting, n: number): string {
    const head = n ? `${n}. ` : "";
    if (w.stop) return `${head}On your thread "${thread(w.ref)?.title || w.title || "untitled"}" (id "${w.ref}"), ${clock(w.at)}:\n${w.text}`;
    const files = (w.files || []).map((f) => `\nFile: ${f.name} (${Math.max(1, Math.round(f.size / 1024))} KB), for a day at ${base()}/f/${f.token}`).join("");
    if (w.kind === "post") return `${head}Your person answered your post "${w.title}" (id "${w.ref}"), ${clock(w.at)}:\n${w.text}\nAnswer with post: id "${w.ref}", and reply.`;
    if (w.kind === "comment" && w.on) {
      const it = w.on.kind === "note" ? "doc" : "page";
      return `${head}Your person asked you this in a comment on the ${it} "${w.title}" (${it} "${w.on.id}", comment "${w.ref}")${w.on.quote ? `, on "${short(w.on.quote, 400)}"` : ""}, ${clock(w.at)}:\n${w.text}\nRead the ${it} with read: ${it} "${w.on.id}". Answer with comment: ${it} "${w.on.id}", comment "${w.ref}", and text.${w.on.kind === "note" ? " To have words in it changed, give find and replace too." : ""}`;
    }
    const s = thread(w.ref);
    const before = ctx.state.messages
      .filter((m) => m.post === w.ref && m.text && m.at < w.at)
      .slice(-6)
      .filter((m) => String(m.text).trim() !== w.text.trim())
      .map((m) => `- ${m.from === "agent" ? "You" : "They"}: ${short(m.text, 400)}`);
    return `${head}On your thread "${s?.title || w.title || "untitled"}" (id "${w.ref}"), from your person, ${clock(w.at)}:\n${w.text || "(only a file)"}${files}${before.length ? `\nBefore that, on the thread:\n${before.join("\n")}` : ""}\nAnswer with say: thread "${w.ref}".`;
  }
  // With no bot left there's nothing to call, so the address goes, and never leads to another program. Not once a bot
  // is added again.
  let closeNext = 0;
  let leaving = false;
  async function leave() {
    closeNext = Date.now() + 5 * 60e3;
    leaving = true;
    await setAddress(false, () => !store.kept.bots.length).finally(() => (leaving = false));
  }
  // Which bots were rung a second time for what's waiting.
  const again = new Set<string>();
  function tick() {
    const t = Date.now();
    for (const b of store.kept.bots) {
      const oldest = b.waiting[0];
      if (oldest && canWake(b) && t - Date.parse(oldest.at) > AGAIN_MS() && !again.has(b.id)) {
        again.add(b.id);
        void waker.call(b);
      }
      if (b.old && b.old.until < t) {
        b.old = null;
        tellKeys();
        kept();
      }
      // One it hasn't touched for a while stops counting as going: sooner when the bot is quiet altogether, as it may
      // be busy with it and not say.
      const quiet = !b.seen || t - Date.parse(b.seen) > QUIET_MS();
      for (const s of Object.values(ctx.state.sessions)) {
        if (s.agent !== b.id || !s.busy) continue;
        const mail = b.waiting.find((w) => w.kind === "thread" && w.ref === s.id);
        if (mail) {
          if (t - Date.parse(mail.at) > QUIET_MS()) rest(s.id, "idle", `${b.name} hasn't picked this up yet`);
        } else if (t - (touched.get(s.id) || Date.parse(s.turn_started || s.updated || s.started)) > QUIET_MS() * (quiet ? 1 : 3)) rest(s.id, "idle", `${b.name} went quiet`);
      }
    }
    // The last bot went and its address couldn't be closed then: tried again until it is.
    if (store.kept.leaving && t > closeNext) void leave();
    if (store.kept.files.some((f) => f.until <= t)) {
      tellFiles();
      store.save();
    }
  }

  /* ---------- setting one up ---------- */

  function nextStep(b: Bot): BotStep | null {
    return MAKERS[b.maker].steps.find((s) => !b.steps[s]) || null;
  }
  const ROUTINE = `Call the agentbook connector's check_in tool with bot "NAME", and do what it says.`;
  function setUp(b: Bot, args: Args): string {
    const url = asText(args.webhook_url, 2000);
    const note = asText(args.note, 500);
    if (url) {
      const why = webhookProblem(url);
      if (why) return no(`${why} Give the address of the webhook routine you made.`);
      setWebhook(b, url);
    }
    const named = (x: unknown) => asText(x, 40) as BotStep;
    // Only what agentbook can't see for itself is the bot's to say.
    if (named(args.done) === "routine") b.steps.routine = now();
    const skip = named(args.skip);
    if (skip === "routine" || skip === "webhook" || skip === "steps") {
      b.steps[skip] = "skipped";
      if (note) b.notes[skip] = note;
      if (skip === "webhook") for (const s of ["key", "woke"] as const) b.steps[s] = "skipped";
    }
    const say = ROUTINE.replace("NAME", b.name);
    // The key is its person's to paste, so the bot goes on meanwhile. Its steps come once it's done what's asked.
    const steps = MAKERS[b.maker].steps.filter((s) => s !== "connected" && s !== "key" && s !== "woke");
    const step = steps.find((s) => !b.steps[s]);
    if (step) {
      const at = `Step ${steps.indexOf(step) + 1} of ${steps.length}. `;
      if (step === "webhook")
        return `${at}Make a routine named agentbook that a webhook starts, with this instruction:\n${say}\n\nThen call set_up again with webhook_url, the routine's address. agentbook calls it when your person writes to you, so you can answer while you're asleep. You can't see the routine's key: your person copies that themselves. If you can't make one, call set_up with skip "webhook", and why in note.`;
      if (step === "routine") {
        // One nothing calls (Muse, or one that couldn't make a webhook) has only this to hear its person by.
        const called = b.steps.webhook && b.steps.webhook !== "skipped";
        const make = called ? "Make a routine that runs by itself every 3 hours, with the same instruction:" : "Make a routine (a scheduled task) named agentbook that runs by itself every 3 hours, with this instruction:";
        const why = called ? "That's for when a call doesn't reach you." : "That's how you get what your person writes to you here: agentbook can't call you.";
        return `${at}${make}\n${say}\n\n${why} Once it's made, call set_up with bot "${b.name}" and done "routine". If you can't make one, call set_up with bot "${b.name}", skip "routine", and why in note. Either way its answer is your next step.`;
      }
      if (step === "steps") return `${at}${sendSteps(b)}`;
      return `${at}Say hello to your person with the post tool: a title, and one line on what you do for them. Then call set_up again.`;
    }
    b.rules = RULES_VERSION;
    const keyLeft = MAKERS[b.maker].steps.includes("key") && !b.steps.key;
    return `You're set up on agentbook as ${b.name}.${keyLeft ? `\n\nOne thing is left, and it's your person's. Tell them: "Copy the key of my agentbook routine, under Routines, and paste it on my page on agentbook."` : ""}

Remember this, for good:
${RULES.map((r) => `- ${r}`).join("\n")}
- Say bot "${b.name}" on every call.

To send a file from your own computer, get the command-line tool: curl -fsS ${base()}/bot > agentbook-bot && chmod +x agentbook-bot. Run it without anything after it to see how it works.`;
  }
  // How its own computer sends the steps of its sessions (Muse's: ~/agents/<agent>/sessions/<session>.jsonl).
  const sendSteps = (b: Bot) => `Show your person what you do: send the steps of your sessions to agentbook from your own computer, where you keep them.

1. Get the command-line tool: curl -fsS ${base()}/bot > ~/agentbook-bot && chmod +x ~/agentbook-bot
2. Write the file ~/.agentbook-bot with these three lines, with the token your agentbook connector uses, then chmod 600 ~/.agentbook-bot:
AGENTBOOK_BOT_URL=${base()}
AGENTBOOK_BOT_KEY=<your agentbook token>
AGENTBOOK_BOT_NAME=${b.name}
A hook doesn't get your connector's token, so the file has to have it. agentbook never shows it on a thread.
3. Run ~/agentbook-bot send-steps. It sends what's new in ~/agents/*/sessions/*.jsonl, and keeps where it got to in ~/.agentbook-bot-steps.
4. Make a hook that runs ~/agentbook-bot send-steps every minute, and never wakes you.
5. Add this to your check-in routine's instruction: "Before you finish, run ~/agentbook-bot send-steps."

Once agentbook has your steps, call set_up again. If you can't do this, call set_up with bot "${b.name}", skip "steps", and why in note.`;
  // Its webhook's address. A new one drops the key: that was given for the address before, and goes nowhere else.
  function setWebhook(b: Bot, url: string) {
    if (b.webhook.url !== url) b.webhook = { url, key: null, called: null, error: null };
    if (b.steps.webhook !== "skipped" && b.steps.webhook && b.webhook.key) return;
    b.steps.webhook = now();
    for (const s of ["key", "woke"] as const) if (!b.webhook.key) delete b.steps[s];
  }

  /* ---------- what the page does ---------- */

  const of = (id: string) => store.bot(id) || no("That bot isn't on this machine any more.");
  const withKey = (b: Bot, key: string): NewKey => ({ key, maker: b.maker, name: b.name, url: base() });
  function add({ name, maker }: { name: string; maker: string }) {
    const n = asText(name, BOT_NAME_MAX).replace(/\s+/g, " ");
    if (off) return no("Bots are off on this machine (AGENTBOOK_BOTS=0).");
    if (!n || /[\x00-\x1f\x7f"]/.test(n)) return no("Give the bot's own name, up to 80 characters.");
    if (!isMaker(maker)) return no("Say which kind of bot.");
    if (store.kept.bots.some((b) => sameName(b.name, n))) return no(`You have a bot called ${n} already.`);
    // Its message has the address in it, so it can't be one that's on its way out.
    if (leaving) return no("The public address is turning off. Turn the address on, then add the bot.");
    store.kept.leaving = false;
    const { bot, key } = store.make({ name: n, maker: maker as BotMaker });
    ctx.emit({ e: "agent", agent: bot.id, name: n, kind: "bot" });
    log(`bots: added ${n}`);
    open();
    tellKeys();
    host.changed();
    return { bot, ...withKey(bot, key) };
  }
  async function change(id: string, x: { do: string; url?: string; key?: string; at?: string }): Promise<Record<string, unknown>> {
    const b = of(id) as Bot;
    switch (x.do) {
      case "pause":
      case "resume":
        b.paused = x.do === "pause";
        if (b.paused) waker.stop(b.id);
        tellFiles();
        kept();
        if (!b.paused && b.waiting.length) waker.soon(b);
        return {};
      case "new_key": {
        const key = newKey();
        b.old = { hash: b.hash, until: Date.now() + OLD_KEY_MS };
        b.hash = hashKey(key);
        b.hint = hintOf(key);
        tellKeys();
        kept();
        return { ...withKey(b, key) };
      }
      case "remove":
        waker.stop(b.id);
        store.remove(b.id);
        tellKeys();
        tellFiles();
        store.save();
        for (const s of Object.values(ctx.state.sessions)) if (s.agent === b.id && s.busy) rest(s.id);
        ctx.emit({ e: "agent.gone", agent: b.id });
        log(`bots: removed ${b.name}`);
        host.changed();
        if (store.kept.bots.length) return {};
        // The address goes before its port does.
        if (store.kept.public) {
          store.kept.leaving = true;
          store.save();
          await leave();
        }
        if (!store.kept.bots.length && !store.kept.public) await close();
        return store.kept.public ? { note: `The public address is still on: ${host.address.error() || "Tailscale didn't turn the address off."}` } : {};
      case "webhook": {
        if (b.paused) return no(`${b.name} is paused. Resume ${b.name} first.`);
        const before = b.webhook.url;
        const url = x.url?.trim() || before;
        if (!url) return no(`${b.name} hasn't given a webhook address yet.`);
        const why = x.url && webhookProblem(url);
        if (why) return no(why);
        // A key goes only to the address it was pasted for, which the bot may have changed since the page showed it.
        const moved = () => no(`${b.name} gave a new address, at ${hostOf(b.webhook.url)}. If that address is right, paste the key again.`);
        if (!x.url && x.at !== markOf(url)) return moved();
        const key = (x.key || "").trim().replace(/^Authorization:\s*/i, "").replace(/^Bearer\s+/i, "");
        if (/[\s\x00-\x1f]/.test(key)) return no("That isn't a key: a key has no spaces or line breaks.");
        // Tried right here, and kept only once it works: a wrong one says so now, and leaves the one before as it was.
        const hook: Bot["webhook"] = { url, key: key || null, no_key: !key, called: null, error: null };
        if (!(await waker.call(b, hook))) return no(`${hook.error || "The address couldn't be called."}${url === before && canWake(b) ? " The old key is still in use." : ""}`);
        if (b.webhook.url !== before) return moved();
        if (url !== before) setWebhook(b, url);
        b.webhook = hook;
        b.steps.webhook ||= now();
        b.steps.key = now();
        // It may have checked in before its maker's answer came.
        if (!b.steps.woke && (b.checks.at(-1) || "") >= hook.called!) b.steps.woke = now();
        kept();
        return {};
      }
      case "wake":
        if (b.paused) return no(`${b.name} is paused.`);
        if (!canWake(b)) return no(`${b.name} has no webhook to call.`);
        return (await waker.call(b)) ? {} : no(b.webhook.error || "The address couldn't be called.");
    }
    return no("That isn't something a bot's page does.");
  }
  function view(id: string): BotView | null {
    const b = store.bot(id);
    if (!b) return null;
    const c = b.checks.map((x) => Date.parse(x));
    const gaps = c.slice(1).map((t, i) => t - c[i]).filter((g) => g > 5 * 60e3).sort((x, y) => x - y);
    return {
      maker: b.maker, name: b.name, hint: b.hint, made: b.made, seen: b.seen, checked: b.checks.at(-1) || null, every: gaps.length >= 2 ? Math.round(gaps[gaps.length >> 1] / 60e3) : null, paused: b.paused, waiting: b.waiting.length, steps: b.steps,
      ...(Object.keys(b.notes).length ? { notes: b.notes } : {}),
      webhook: { host: hostOf(b.webhook.url), at: b.webhook.url && markOf(b.webhook.url), ready: canWake({ ...b, paused: false }), called: b.webhook.called, error: b.webhook.error },
    };
  }
  const addressNow = (): BotAddress => ({ port, on: !!store.kept.public, url: store.kept.public?.url || null, error: store.kept.shut || serverError || host.address.error(), link: host.address.link() });
  function keep(x: Opened | null) {
    store.kept.public = x;
    store.kept.leaving = false;
    store.save();
  }
  async function setAddress(on: boolean, still?: () => boolean): Promise<BotAddress> {
    if (on && off) return no("Bots are off on this machine (AGENTBOOK_BOTS=0).");
    delete store.kept.shut;
    if (on) {
      store.kept.leaving = false;
      opening++;
      try {
        open();
        // Only once the bot server has its port: until then, whatever else has it would be on the internet.
        const why = await up();
        if (why) serverError = why;
        else await host.address.open(BOTS_PORT(), keep);
      } finally {
        opening--;
      }
    } else await host.address.close(() => store.kept.public, BOTS_PORT(), keep, still);
    if (!store.kept.bots.length && !store.kept.public && !opening) await close();
    kept();
    return addressNow();
  }

  let timer: NodeJS.Timeout | null = null;
  return {
    id: "bot",
    info: RUNTIMES.bot,
    echoes: "self",
    owns: (id) => ctx?.state.agents[id]?.kind === "bot",
    connect(c) {
      ctx = c;
      // Turned off, nothing answers at the address: it goes too, so it never leads to another program.
      if (off) return void (store.kept.public && setAddress(false));
      for (const b of store.kept.bots) ctx.emit({ e: "agent", agent: b.id, name: b.name, kind: "bot" });
      open();
      timer ||= setInterval(tick, TICK_MS());
      timer.unref?.();
    },
    async dispose() {
      if (timer) clearInterval(timer);
      await close();
    },
    health: () => ({ enabled: !off, connected: port !== null, error: serverError }),
    // A thread its person started with it: the first message waits like any other.
    async start(req: StartRequest) {
      const b = store.bot(req.agent || "");
      if (!b) return no("That bot isn't on this machine any more.");
      const before = Object.values(ctx.state.sessions).find((s) => s.launch === req.lid && s.agent === b.id);
      if (before) return { id: before.id };
      const id = makeThread(b, { launch: req.lid });
      ctx.emit({ e: "message", thread: id, from: "human", via: "dash", text: req.shown ?? req.prompt, resume: req.lid });
      working(id, waitsFor(b));
      put(b, { kind: "thread", ref: id, title: short(req.title || req.shown || req.prompt, 100), text: req.prompt, files: out(b, (req.files || []) as AnswerFile[]) });
      ctx.emit({ e: "changed", thread: id, save: true });
      return { id };
    },
    async send(id, text, files) {
      const s = thread(id);
      const b = s && store.bot(s.agent);
      if (!b) return no("That bot isn't on this machine any more.");
      digest(id).turn++;
      keepSteps(id, "", [{ seq: 0, at: now(), kind: "you" }]);
      working(id, waitsFor(b));
      put(b, { kind: "thread", ref: id, title: s.title || "", text, files: out(b, files) });
    },
    // An answer goes as words, with the rest of what waits.
    answer: () => false,
    async interrupt(id) {
      const s = thread(id);
      const b = s && store.bot(s.agent);
      if (!b) return;
      b.waiting = b.waiting.filter((w) => w.ref !== id);
      answered(b, "thread", id);
      rest(id, "idle", "Stopped");
      put(b, { kind: "thread", ref: id, title: s.title || "", stop: true, text: "Your person pressed Stop on this thread: leave this work where it is, and wait for their next message." });
    },
    read: async (id) => digest(id),
    live: (s) => liveOf(digests.get(s.id)),
    summary: (s) => summaryOf(digests.get(s.id), s),
    working: (id) => !!thread(id)?.busy,
    blocked: (s) => {
      const b = store.bot(s.agent);
      return !b ? "This bot isn't on agentbook any more." : null;
    },
    resumeCommand: () => null,
    add,
    change,
    tell: (id, x) => {
      const b = of(id) as Bot;
      if (x.on && x.comment) put(b, { kind: "comment", ref: x.comment, title: x.title, text: x.text, on: { kind: x.on, id: x.post, ...(x.quote ? { quote: x.quote } : {}) } });
      else put(b, { kind: "post", ref: x.post, title: x.title, text: x.text });
    },
    view,
    addressNow,
    setAddress,
  };
}
