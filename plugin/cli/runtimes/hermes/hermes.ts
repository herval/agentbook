// Hermes Agent (Nous Research). Hermes keeps every session in its SQLite database (~/.hermes/state.db, or
// $HERMES_HOME/state.db), which agentbook reads, read-only, for what to show; it steers sessions through `hermes acp`,
// Hermes's Agent Client Protocol server (kit/acp.ts), run as a child.
//
// - Hermes is a profile ("hermes"), and each session people have with it a thread: from its terminal app, its
//   desktop app, ACP clients, chat channels (Telegram, Discord…) and each run of its cron jobs since agentbook has had
//   them (its jobs' lists have the ones before). Subagent, tool and one-shot runs stay off, but a one-shot run whose
//   agent uses agentbook's tools (runsIn) is a thread from then on. A conversation Hermes compressed into a new session
//   stays one thread.
// - New message rows are the thread's conversation and steps: tool calls are steps, the tool rows their results.
//   A session holding a turn lease is working.
// - Starting a thread on Hermes's wall starts an ACP session in the folder picked. Writing on a thread sends a
//   prompt: over ACP for sessions started that way (loading them first after a restart), or `hermes chat --resume`
//   for its terminal sessions, which can't ask for approvals (Hermes denies them). Chat-channel sessions are read-only
//   here: their channel delivers them. Stop cancels an ACP turn, or interrupts a `hermes chat` agentbook runs; a turn
//   Hermes started by itself in an ACP thread, or one from before agentbook restarted, it cuts in Hermes's gateway
//   (gateway.ts), which is where ACP turns run.
// - ACP's permission requests are Allow/Deny on the thread; Hermes denies one left unanswered for 5 minutes (its
//   approvals.timeout), and the card closes, saying it expired.
//   Hermes has no questions to ask over ACP.
// - The ACP sessions agentbook starts or loads have agentbook's tools (ab_post, ab_ask…).
// - An ACP thread takes Hermes's slash commands: those it lists as a session opens (available_commands_update), sent
//   as a prompt between turns. What one it answers itself says comes only over ACP, never into its database, so
//   agentbook puts it on the thread as what the command printed.
// - Why an ACP turn failed, Hermes says as the turn's last message, over ACP only: the prompt's own error is "Internal
//   error" with a code. agentbook says that message as why it stopped (whyStopped).
// - Hermes 1.0 keeps a session an ACP client started as source "local", created_source "acp" (earlier ones as "acp"):
//   both are ACP threads, so writing on one loads it over ACP again after agentbook restarts.
// - Each of Hermes's profiles (profile.ts) is an agent of its own: the Hermes whose root they're in tells agentbook-cli
//   of them (foundAgents), which runs each as a Hermes added with that folder is run, this same runtime over it.
// - An ACP thread's mode is one of Hermes's ACP modes (HERMES_MODES), set as its session starts or loads, and
//   switched between turns: Hermes switches an idle session's only, so a switch asked mid-turn waits for its end, and
//   one for a session that isn't open yet for that to open (takeMode).
// - A thread's model is one of those Hermes lists (models.ts), set before its first prompt, or before the message that
//   starts its next turn: over ACP with session/set_model, in its gateway with Hermes's own /model, for that chat
//   alone. Hermes may ask before it uses one (a costly one), on the thread, and the message waits for the answer.
// - What you write while an ACP turn of agentbook's runs steers it (Hermes's /steer). Mid-turn in any other session
//   (a terminal's, or one working in Hermes elsewhere) it waits for the turn to end.
// - With `openai_runtime: codex_app_server`, each conversation runs in a Codex thread Hermes opens, which agentbook's
//   Codex keeps off (codex.ts's APPS). Its agent has agentbook's tools from Codex's settings, so their calls name that
//   Codex thread: runsIn says which conversation's it is.
// - agentbook can be one of Hermes's channels too (channel.ts), a plugin its machine's page installs. A thread started in
//   Hermes's gateway is a chat on it: Hermes runs it as it runs Telegram's, with its own approvals, and it goes on while
//   agentbook restarts. Its content still comes from the database; what you write, Stop, Allow/Deny, answers and
//   agentbook's tools go over the channel. What you write mid-turn steers it, as over ACP.
// - What Hermes writes to agentbook on its own (its send_message, a scheduled job that delivers there) is on a thread of
//   its own (HOME_CHAT), but for a job's run that is a thread already.
// - Its workspace is its own files in its home: SOUL.md, memories/ and skills/ (workspace.ts).

import { currentAgentConfig, defaultAgentDirectory } from "../../agent-context.ts";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { DatabaseSync } from "../../../shared/storage/sqlite.ts";
import { RUNTIMES } from "../../../shared/runtimes.ts";
import { addSay, addTool, blank, iso, liveOf, short, summaryOf, toolDone, toolTitle } from "../kit/steps.ts";
import { handedMcps } from "../kit/mcps.ts";
import type { DriverDigest } from "../kit/steps.ts";
import { countMcp } from "../../../shared/mcps.ts";
import { createAcp } from "../kit/acp.ts";
import { sameFolder } from "../kit/hosted.ts";
import { poll } from "../kit/poll.ts";
import { runtimeProviders } from "../../runtime-providers.ts";
import { onPath, startFolder } from "../kit/spawn.ts";
import { uuidv7 } from "../../../shared/ids.ts";
import { goalAsk, goalCommand } from "../../../shared/goals.ts";
import { CONFIRM_KEY } from "../../../shared/agent-answers.ts";
import { shown as shownWorkers, stateOf } from "../../workers.ts";
import type { Worker } from "../../workers.ts";
import { createChannel } from "./channel.ts";
import { cutTurn } from "./gateway.ts";
import type { ChannelAsk, ChannelPost } from "./channel.ts";
import type { AnswerEvent, PermissionEvent } from "../../../shared/types.ts";
import type { Hosted, PastSession, Runtime, RuntimeContext, SlashCommand, SlashCommands, StartRequest } from "../runtime.ts";
import { CLI_HOME, conversationOf } from "../../../shared/store.ts";
import { agentDataHome, bindAgentCallback } from "../../agent-context.ts";
import { hermesHomeLive, hermesProfileArgs, hermesProfiles } from "./profile.ts";
import { hermesRoutines } from "./cron.ts";
import { GOAL_COMMAND } from "../kit/goal.ts";
import { GOAL_ON, GOAL_SAYS, hermesGoals } from "./goal.ts";
import { createModels } from "./models.ts";
import type { AcpModels } from "./models.ts";
import { hermesWorkspace } from "./workspace.ts";
import type { Mode } from "../../../shared/runtimes.ts";

const DAYS = Number(process.env.AGENTBOOK_HERMES_DAYS || 14);
const HIDDEN_SOURCES = new Set(["subagent", "tool", "oneshot", "kanban", "batch"]);
const CHANNELS = new Set(["telegram", "discord", "slack", "whatsapp", "signal", "matrix", "email", "sms", "api_server", "homeassistant"]);
// What a cron job's run answers when there's nothing to report, alone or on the first or last line of its reply
// (gateway/response_filters.py): Hermes delivers none of that reply.
const nothingNew = (text: string) => {
  const lines = text.trim().split("\n");
  return /^\[\s*SILENT\s*\]/i.test(lines[0]) || [lines[0], lines.at(-1)].some((l) => /^[\s*`.]*(\[\s*SILENT\s*\]|SILENT|NO[_ ]REPLY)[\s*`.]*$/i.test(l));
};
const sourceOf = (row) => (row.source === "local" && row.created_source === "acp" ? "acp" : row.source);
// Those agentbook won't send, and why: what you write mid-turn steers the turn already, and it sends commands only
// between turns.
const NOT_HERE: Record<string, string> = {
  steer: "steers a turn as it runs, as what you write while Hermes works does",
  queue: "queues a prompt for after the turn, and agentbook sends commands only once a turn ends",
};
// The same, of those its gateway lists for a chat (/help).
const NOT_IN_CHAT: Record<string, string> = {
  ...NOT_HERE,
  stop: "stops a turn, as Stop does",
  approve: "answers what Hermes asks, as Allow does",
  deny: "answers what Hermes asks, as Deny does",
  start: "is for Telegram",
  sethome: "picks where jobs write, which is agentbook already",
};
// The channel agentbook is to Hermes, the chat Hermes writes to when it names none, and what's a chat's in an id.
const CHANNEL = "agentbook";
const HOME_CHAT = "home";
const CHAT_ASK = "hch|";
const CHAT_CONFIRM = CONFIRM_KEY;
const CONFIRMS = { "Approve once": "once", "Always approve": "always", Cancel: "cancel" } as const;
// What you wrote mid-turn, as Hermes keeps that (display_kind "steer"): in a marker, after where the message came from.
const steerWords = (t: string) => (/\[OUT-OF-BAND USER MESSAGE[^\n]*\n([\s\S]*?)\[\/OUT-OF-BAND USER MESSAGE\]/.exec(t)?.[1] ?? t).trim().replace(/^Gateway message origin \([^\n]*\n(?:[^\n]+\n)+\n/, "").trim();
// What Hermes puts before the first message after its model changed, and keeps as part of that.
const MODEL_NOTE = /^\[Note: (?:model was just|the session model override was)[\s\S]*?Adjust your self-identification accordingly\.\]\s*/;
// How long Hermes has to say how a /model went: it may look the model up online first.
const SWITCH_MS = 60e3;
// How long after Hermes says something its database is read for it, before it's taken for what the database hasn't.
const KEPT_MS = 1500;
// A message's words, without its files (Hermes sends those on their own) and its Markdown.
const FILE_TAG = /^[ \t]*MEDIA:\s*\S.*$/gm;
const wordsOf = (t: string) => t.replace(FILE_TAG, "").replace(/[\s*_`]+/g, " ").trim();
const sameWords = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 40 && (a.includes(b) || b.includes(a)));
// A thread's mode as Hermes's ACP modes (acp_adapter/modes.py), which say what it edits without asking: Ask asks before
// each edit, Auto edits in its folder, Full access edits anywhere but sensitive paths. Each still asks before a
// dangerous command, as Hermes does, unless its own approvals are off. It has no Plan.
const HERMES_MODES: Partial<Record<Mode, string>> = { ask: "default", auto: "accept_edits", full: "dont_ask" };
const MODE_OF = Object.fromEntries(Object.entries(HERMES_MODES).map(([m, h]) => [h, m])) as Record<string, Mode>;
const MODE_NAMES: Partial<Record<Mode, string>> = { ask: "Ask", auto: "Auto", full: "Full access" };
// How long Hermes waits for an approval before it takes none as a no: approvals.timeout in its settings, in seconds.
function approvalMs(home: string): number {
  let secs: unknown;
  try {
    secs = parseYaml(fs.readFileSync(path.join(home, "config.yaml"), "utf8"))?.approvals?.timeout;
  } catch {}
  // (A longer timer than setTimeout takes would be over at once.)
  return Math.min((Number(secs) > 0 ? Number(secs) : 300) * 1000, 2 ** 31 - 2000);
}
// Its slash commands as Hermes lists them. What one takes is a hint ("model name to switch to"), and each does
// something bare too (/model says which it's on), so what it takes is optional.
function commandsOf(list: unknown, off = NOT_HERE): SlashCommands {
  const rows = (Array.isArray(list) ? list : []).filter((c) => c && typeof c.name === "string" && /^[\w:.-]+$/.test(c.name));
  const out: SlashCommand[] = rows.filter((c) => !off[c.name]).map((c) => {
    const hint = typeof c.input?.hint === "string" ? short(c.input.hint, 200) : "";
    return { name: c.name, hint: hint ? `[${hint}]` : "", description: short(String(c.description || ""), 200), takes: hint ? "opt" : "", from: "built-in" };
  });
  return { list: out, off: rows.filter((c) => off[c.name]).map((c) => ({ name: c.name, why: off[c.name] })) };
}
// Its gateway's, from the lines its /help has: "`/model [name]` -- Switch models".
const chatCommandsOf = (lines: string[]) =>
  commandsOf(lines.map((l) => /^`\/([\w-]+)\s*([^`]*)`\s+--\s+(.*)$/.exec(l)).filter(Boolean).map(([, name, hint, description]) => ({ name, description, input: { hint: hint.replace(/^\[(.*)\]$/, "$1") } })), NOT_IN_CHAT);
// What a command printed, as it printed it: Hermes lines up its tables with spaces.
const printed = (text: string) => {
  const t = text.replace(/\s+$/, "");
  if (!t.includes("\n")) return t;
  const fence = t.includes("```") ? "````" : "```";
  return `${fence}text\n${t}\n${fence}`;
};
// What an ACP error of Hermes's keeps beside its message, which is often only "Internal error": a sentence saying what
// went wrong, or a code of its own ("not_found").
const detailsOf = (data: unknown) => {
  const d = (data as { details?: unknown } | null)?.details;
  return typeof d === "string" ? d.trim() : "";
};
const isSentence = (s: string) => /\s/.test(s);
const errorText = (message: string, data?: unknown) => {
  const said = message || "Hermes refused";
  const details = detailsOf(data);
  if (!details || said.includes(details)) return said;
  return isSentence(details) ? details : `${said} (${details})`;
};
// The code of a turn that failed: why is in what Hermes said last, when it said.
const TURN_FAILED = "admitted_turn_failed";
const BOOT = Date.now() / 1000; // sessions that started since are new; older ones' messages are history

const textOf = (content) => {
  if (content == null) return "";
  if (typeof content !== "string") return Array.isArray(content) ? content.map((c) => c?.text || "").join("\n") : String(content);
  const t = content.trim();
  if (t.startsWith("[") && t.endsWith("]")) {
    try {
      return JSON.parse(t)
        .map((c) => c?.text || "")
        .join("\n");
    } catch {}
  }
  return content;
};
const parse = (s) => {
  try {
    return typeof s === "string" ? JSON.parse(s) : s;
  } catch {
    return null;
  }
};

// A conversation: the message rows read of each of its sessions, its steps, whether it works, where it's from, and
// its sessions (one, unless Hermes compressed it into more).
interface Conv {
  last: Map<string, number>;
  digest: DriverDigest;
  busy: boolean;
  source: string | null;
  sessions: Set<string>;
  // How many message rows of it were read: a command that became a turn wrote some.
  rows: number;
  // Those of its rows whose words Hermes holds back (HELD), to look at again.
  held: number[];
  // The last thing Hermes said in it that its database has, since its last prompt over ACP.
  replied: string;
  // Its chat on agentbook's channel, for one that's on it, and the last things Hermes said there that its database has.
  chat?: string | null;
  texts: string[];
  // How many of its notes are among its steps (weave).
  noted: number;
}
// What Hermes said on its own after a turn of a thread (channel.ts's aside).
interface Note {
  id: string;
  at: string;
  text: string;
}
const NOTES_KEPT = 200; // a thread
const CHANNEL_FROM = "2026-12-21";

export function createHermes(): Runtime {
  const config = currentAgentConfig();
  const AGENT = config?.id || "hermes";
  const NAME = config?.name || "Hermes";
  // Its own home, whichever agent's code asks: the main Hermes is asked from a profile's too.
  const HOME_DIR = () => config?.configDir || defaultAgentDirectory("hermes");
  let ctx: RuntimeContext = null;
  const log = (line: string) => ctx?.log(line);
  const bin = () => process.env.AGENTBOOK_HERMES_BIN || "hermes";
  const enabled = process.env.AGENTBOOK_HERMES !== "0";
  let db = null;
  let lastError = null;
  const posts = new Map<string, Conv>(); // thread id (a conversation's first session)
  const rootOf = new Map<string, string>(); // session id -> its thread id
  const called = new Set<string>(); // one-shot sessions whose agent used agentbook's tools
  let jobsFrom: number | null = null; // its jobs' runs since then are threads (s)
  const running = new Map(); // thread id -> a `hermes chat` child agentbook runs
  let workers = new Map<string, Worker[]>(); // thread id -> its subagents, as workers (noteWorkers)
  let commands: SlashCommands | null = null;
  const commandsHeard = new Set<() => void>(); // what waits for Hermes to list them
  const said = new Map<string, { text: string }>(); // session id -> what Hermes said over ACP to a command running in it
  const lastSaid = new Map<string, { id: string; text: string }>(); // session id -> the last message Hermes said over ACP in the turn running in it
  const loading = new Map<string, Promise<unknown>>(); // session id -> its session/load
  // Its slash commands as this Hermes (this profile: skills differ) last listed them, for a thread whose session isn't
  // open over ACP yet.
  const commandsFile = path.join(agentDataHome(CLI_HOME), "hermes-commands.json");
  // Its notes, by thread, oldest first: kept here, as its database doesn't have them and a thread's steps are read from
  // there again each time agentbook-cli starts.
  const notesFile = path.join(agentDataHome(CLI_HOME), "hermes-notes.json");
  let notes: Record<string, Note[]> | null = null;
  const models = createModels({ log, changed: () => ctx?.emit({ e: "changed" }) });

  /* ---------- the database ---------- */

  let created = "NULL AS created_source"; // Hermes before 1.0 has no created_source
  let chatId = "NULL AS chat_id"; // nor chat_id
  let metas = false; // whether it has state_meta, where its goals are
  // A turn Hermes starts by itself (a round of a goal, say) may end in a reply for nobody. Until it's over, Hermes keeps
  // what's said in it hidden, marked as held; then it shows it, or leaves it hidden.
  const HELD = "CASE WHEN display_kind = 'hidden' AND json_valid(display_metadata) THEN json_type(display_metadata, '$.pending_silence_turn') IS NOT NULL ELSE 0 END AS held";
  let held = "0 AS held";
  function open() {
    if (db) return db;
    const file = path.join(HOME_DIR(), "state.db");
    if (!fs.existsSync(file)) return null;
    db = new DatabaseSync(file, { readOnly: true });
    const has = new Set(db.prepare("PRAGMA table_info(sessions)").all().map((c) => c.name));
    created = has.has("created_source") ? "created_source" : "NULL AS created_source";
    chatId = has.has("chat_id") ? "chat_id" : "NULL AS chat_id";
    held = db.prepare("PRAGMA table_info(messages)").all().some((c) => c.name === "display_metadata") ? HELD : "0 AS held";
    metas = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'state_meta'").all().length > 0;
    return db;
  }
  const all = (sql, ...args) => open()?.prepare(sql).all(...args) || [];

  const post = (id) => ctx.state.sessions[id];
  const conv = (id: string): Conv => {
    if (!posts.has(id)) posts.set(id, { last: new Map(), digest: blank(), busy: false, source: null, sessions: new Set([id]), rows: 0, held: [], replied: "", texts: [], noted: 0 });
    return posts.get(id);
  };

  // A session Hermes compressed continues in a child session: both are the one thread, keyed by the first.
  function rootId(row, byId) {
    let r = row;
    for (let i = 0; i < 50 && r?.parent_session_id; i++) {
      const parent = byId.get(r.parent_session_id) || all("SELECT id, parent_session_id, end_reason FROM sessions WHERE id = ?", r.parent_session_id)[0];
      if (!parent || parent.end_reason !== "compression") break;
      r = parent;
    }
    return r.id;
  }

  function ensurePost(id, row, { lid, prompt }: { lid?: string; prompt?: string } = {}) {
    const c = conv(id);
    c.source = row.source || c.source;
    if (row.title) c.digest.ai_title = short(row.title, 120);
    // Its name alone is kept there: one picked by its provider too stays that one.
    const ran = c.digest.model || post(id)?.model;
    if (row.model) c.digest.model = ran && models.partsOf(ran).model === row.model ? ran : row.model;
    if (post(id) && !lid) return post(id);
    const cwd = row.cwd || parse(row.model_config)?.cwd || "";
    const g = ctx.gitInfo(cwd);
    ctx.emit({
      e: "thread",
      thread: id,
      agent: AGENT,
      agent_name: NAME,
      cwd,
      root: g.root,
      repo: g.repo,
      branch: row.git_branch || g.branch,
      host: os.hostname().split(".")[0],
      launch: lid,
      started: iso(row.started_at) || undefined,
      updated: iso(row.last_activity_at || row.started_at) || undefined,
      prompt: prompt ? short(prompt, 2000) : undefined,
    });
    ctx.emit({ e: "changed", thread: id, save: true });
    return post(id);
  }

  // Notes from before they were asides are messages of their threads: they move once, while there's no file yet. Only
  // Hermes's English ones, as the words are all there is to tell them by, on the threads that went on since there's a
  // channel (CHANNEL_FROM).
  function readNotes() {
    if (notes) return;
    if (fs.existsSync(notesFile)) {
      try {
        notes = JSON.parse(fs.readFileSync(notesFile, "utf8")) || {};
      } catch (e) {
        log(`hermes: couldn't read its notes: ${e.message}`);
      }
      notes ||= {};
      return;
    }
    notes = {};
    for (const s of Object.values(ctx.state.sessions)) {
      if (s.agent !== AGENT || !(s.updated >= CHANNEL_FROM)) continue;
      const old = conversationOf(ctx.state, s.id).filter((m) => m.from === "agent" && !m.command && !m.shape && m.text.startsWith("💾 Self-improvement review:"));
      if (old.length) notes[s.id] = old.map((m) => ({ id: `n${m.id}`, at: m.at, text: m.text }));
    }
    if (!keepNotes()) return;
    for (const [id, list] of Object.entries(notes)) ctx.emit({ e: "fact", op: { t: "message.drop", post: id, mids: list.map((n) => n.id.slice(1)) } });
  }
  function keepNotes(): boolean {
    try {
      fs.mkdirSync(path.dirname(notesFile), { recursive: true });
      fs.writeFileSync(`${notesFile}.tmp`, JSON.stringify(Object.fromEntries(Object.entries(notes).filter(([id]) => post(id)).map(([id, list]) => [id, list.slice(-NOTES_KEPT)]))));
      fs.renameSync(`${notesFile}.tmp`, notesFile);
      return true;
    } catch (e) {
      log(`hermes: couldn't keep its notes: ${e.message}`);
      return false;
    }
  }
  // A thread's notes from before `at` (all of them, without one) that aren't among its steps yet, put there.
  function weave(id: string, at?: string | null) {
    const c = conv(id);
    for (const list = notes?.[id] || []; c.noted < list.length && (!at || list[c.noted].at < at); c.noted++) addSay(c.digest, { ...list[c.noted], aside: true });
  }

  // Fold new message rows into their thread. `live`: they happened now, so they join its conversation.
  function take(id, session, rows, live) {
    const c = conv(id);
    c.rows += rows.length;
    for (const m of rows) {
      c.last.set(session, Math.max(c.last.get(session) || 0, m.id));
      weave(id, iso(m.timestamp));
      if (m.held) c.held.push(m.id);
      if (m.held || m.display_kind !== "hidden") takeRow(id, m, live);
    }
  }
  function takeRow(id, m, live) {
    const c = conv(id);
    const cron = c.source === "cron";
    const { text, calls } = fold(c.digest, cron && m.role === "assistant" && nothingNew(textOf(m.content)) ? { ...m, content: "" } : m, post(id)?.cwd);
    if (m.role === "user") {
      // What a cron job's run is told is Hermes's words: the job's are on its thread already (ranFor).
      // Nor is what starts a round of its goal its person's words (goal.ts).
      if (live && text && !cron && !GOAL_ON.test(text)) ctx.emit({ e: "message", thread: id, from: "human", via: c.source && c.source !== "acp" ? c.source : "terminal", text });
    }
    if (m.role !== "assistant" || !text) return;
    // All Hermes keeps of a turn that failed is that it wasn't processed. Over ACP it said why too (whyStopped).
    const failed = m.display_kind === "failed_turn";
    if (!failed) c.replied = text;
    if (!failed && c.chat) c.texts = [...c.texts, wordsOf(text)].slice(-12);
    // A reply with no tools to run ends the turn: it's what Hermes says on the thread.
    const shown = c.chat ? text.replace(FILE_TAG, "").trim() : text;
    if (live && shown && !calls.length && !(failed && (c.chat || acpTurns.has(id)))) ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text: shown, ...(cron ? { when: iso(m.timestamp) || undefined } : {}) });
  }
  // A cron job's run, on its thread: called as its job is until Hermes names the run, starting with the job's prompt,
  // and with what the run said, however soon it was over. One whose job is gone has its prompt as Hermes gave it.
  function ranFor(id, row, rows) {
    const job = routines.jobOf(row.id);
    if (job) conv(id).digest.ai_title ||= short(job.name, 120);
    const told = textOf(rows.find((m) => m.role === "user")?.content);
    ensurePost(id, row, { prompt: job ? undefined : told.replace(/^\[IMPORTANT: You are running as a scheduled cron job[\s\S]*?\n\n\[CURRENT RUN TIME:[^\n]*\n\n/, "") });
    if (job && post(id)) ctx.emit({ e: "message", thread: id, from: "human", via: "routine", text: job.prompt || job.name, routine: { id: job.id, name: short(job.name, 200), why: "cron" }, when: iso(row.started_at) || undefined });
    take(id, row.id, rows, !!post(id));
    ctx.emit({ e: "changed", thread: id, save: true });
  }
  // What it said that Hermes held back until now, of a thread's rows read already. True when there was some.
  function letGo(id): boolean {
    const c = conv(id);
    if (!c.held.length) return false;
    const now = all(`SELECT id, display_kind, ${held} FROM messages WHERE id IN (${c.held.map(() => "?").join()})`, ...c.held);
    c.held = now.filter((m) => m.held).map((m) => m.id);
    const shown = now.filter((m) => !m.held && m.display_kind !== "hidden").map((m) => m.id);
    if (shown.length) for (const m of all(`${messages()} WHERE id IN (${shown.map(() => "?").join()}) ORDER BY id`, ...shown)) takeRow(id, { ...m, late: true }, true);
    return shown.length > 0;
  }

  // A message row on a digest: a turn begun, what it said and the tools it called, or how one of them went. Of one that's
  // held back, only what it called, which is on it already once what it said comes (`late`).
  function fold(d, m, cwd) {
    const at = iso(m.timestamp) || new Date().toISOString();
    const steer = m.role === "user" && m.display_kind === "steer";
    const text = m.held ? "" : steer ? steerWords(textOf(m.content)) : m.role === "user" ? textOf(m.content).trim().replace(MODEL_NOTE, "") : textOf(m.content).trim();
    const calls = m.role === "assistant" ? parse(m.tool_calls) || [] : [];
    if (m.role === "user") d.turn += steer ? 0 : 1;
    else if (m.role === "assistant") {
      if (text) addSay(d, { id: `m${m.id}`, at, text, late: m.late });
      for (const call of m.late ? [] : calls) {
        const name = call.function?.name || call.name;
        addTool(d, { id: call.id, at, name, args: call.function?.arguments ?? call.arguments, cwd });
        // Hermes names an MCP server's tools mcp_<server>_<tool>, and a plugin's as they are; agentbook's are the ones
        // it has from here.
        const book = /^(?:mcp_agentbook_)?(ab_\w+)$/.exec(String(name || ""))?.[1];
        if (book) countMcp((d.mcp_uses ||= {}), `mcp__agentbook__${book}`, call.function?.arguments ?? call.arguments);
      }
    } else if (m.role === "tool") toolDone(d, m.tool_call_id, { at, error: /^(error|failed)\b/i.test(text) ? text : null, output: text });
    return { text, calls };
  }

  const messages = () => `SELECT id, role, content, tool_calls, tool_call_id, tool_name, timestamp, display_kind, ${held} FROM messages`;
  const messagesAfter = (session: string, id: number) => all(`${messages()} WHERE session_id = ? AND active = 1 AND id > ? ORDER BY timestamp, id`, session, id);

  /* ---------- keeping up ---------- */

  // Its sessions from before, for the welcome card (plugin/cli/history.ts): those a person started, not its
  // subagents' or its jobs'. Those picked come in with the next sync, as its recent ones do.
  async function pastList(): Promise<PastSession[]> {
    if (!enabled || !open()) return [];
    return all("SELECT id, source, started_at, last_activity_at, cwd FROM sessions WHERE hidden = 0 AND parent_session_id IS NULL")
      .filter((r) => !HIDDEN_SOURCES.has(r.source) && r.source !== "cron")
      .map((r) => ({ id: r.id, at: (r.last_activity_at || r.started_at) * 1000, cwd: r.cwd || null }));
  }

  function sync() {
    if (!enabled || !open()) return;
    try {
      const since = (ctx.pastSince ? ctx.pastSince("hermes", DAYS) : Math.max(Date.now() - DAYS * 86400e3, ctx.historyFrom?.() || 0)) / 1000;
      const rows = all(`SELECT id, source, ${created}, ${chatId}, title, started_at, ended_at, last_activity_at, cwd, model, model_config, git_branch, parent_session_id, end_reason, hidden FROM sessions WHERE hidden = 0 AND (last_activity_at > ? OR started_at > ?) ORDER BY started_at`, since, since);
      for (const row of rows) row.source = sourceOf(row);
      const byId = new Map(rows.map((r) => [r.id, r]));
      const leased = new Set(all("SELECT conversation_id FROM session_turn_leases WHERE expires_at > ?", Date.now() / 1000).map((r) => r.conversation_id));
      const busy = new Map(); // thread -> working
      const subs = [];
      // From when agentbook started, or from the last run it has: those that ran while it was stopped come on too.
      jobsFrom ??= rows.filter((r) => r.source === "cron" && post(r.id)).at(-1)?.started_at ?? BOOT;
      for (const row of rows) {
        if (row.source === "subagent") subs.push(row);
        const off = row.source === "cron" ? row.started_at < jobsFrom && !leased.has(row.id) : HIDDEN_SOURCES.has(row.source) && !called.has(row.id);
        if (off && !post(row.id)) continue;
        if (row.source === CHANNEL && starting.has(row.chat_id)) continue; // its start says whose thread it is
        const id = threadOfChat(row) || rootId(row, byId);
        rootOf.set(row.id, id);
        const c = conv(id);
        c.sessions.add(row.id);
        c.source = row.source || c.source;
        // A session's first read is its history, unless it started since agentbook did.
        const read = c.last.has(row.id);
        const rowsNew = messagesAfter(row.id, c.last.get(row.id) || 0);
        if (!read) c.last.set(row.id, 0);
        if (!post(id)) {
          const cron = row.source === "cron";
          if (!rowsNew.length && (cron || !leased.has(row.id))) continue; // nothing in it yet
          if (ctx.pastOut?.("hermes", row.cwd, (row.last_activity_at || row.started_at) * 1000)) continue;
          const first = rowsNew.find((m) => m.role === "user");
          if (cron) ranFor(id, row, rowsNew);
          else {
            take(id, row.id, rowsNew, false);
            ensurePost(id, byId.get(id) || row, { prompt: first ? textOf(first.content) : undefined });
          }
        } else {
          const ran = c.digest.model;
          ensurePost(id, byId.get(id) || row);
          const told = letGo(id);
          if (rowsNew.length) take(id, row.id, rowsNew, read || row.started_at > BOOT);
          const moved = read && c.digest.model !== ran; // on another model, by a /model typed to Hermes
          if (rowsNew.length || told || moved) ctx.emit({ e: "changed", thread: id, ...(moved ? { save: true } : {}) });
        }
        busy.set(id, busy.get(id) || leased.has(row.id) || running.has(id) || acpTurns.has(id) || askedModel.has(id) || (!!c.chat && turning.has(c.chat) && !commanded.has(c.chat) && !answers.has(c.chat)));
      }
      if (metas) for (const m of all("SELECT key, value FROM state_meta WHERE key >= 'goal:' AND key < 'goal;'") as { key: string; value: string }[]) {
        const session = m.key.slice(5);
        const id = rootOf.get(session);
        if (id && post(id) && newest(id) === session) goals.look(id, m.value);
      }
      for (const [id, b] of busy) {
        weave(id);
        if (b) goals.working(id);
        if (!b) rounds.delete(id);
        else if (goals.on(id)) rounds.add(id);
        setBusy(id, b || goals.between(id));
      }
      noteWorkers(subs, leased);
      lastError = null;
    } catch (e) {
      if (lastError !== e.message) log(`hermes: ${(lastError = e.message)}`);
      try {
        db?.close();
      } catch {}
      db = null;
    }
  }

  // A session's agent can delegate to subagents, sessions of their own (source "subagent") that stay off agentbook:
  // each is a worker (workers.ts) of the thread its parent session is on. One holding a turn lease is running, and so
  // is one that hasn't ended while its thread's turn goes on (the turn waits for it); one that ended says how by why it
  // ended. The tool it last called is its step while it runs.
  function noteWorkers(rows, leased) {
    const next = new Map<string, Worker[]>();
    for (const row of rows) {
      const id = row.parent_session_id && rootOf.get(row.parent_session_id);
      if (!id || !post(id)) continue;
      const going = leased.has(row.id) || (!row.ended_at && conv(id).busy);
      const why = String(row.end_reason || "");
      const state = going ? "running" : stateOf(why) || (/error|fail/i.test(why) ? "failed" : /interrupt|cancel|abort|kill/i.test(why) ? "stopped" : "done");
      const w = { id: row.id, title: short(row.title || "A subagent", 120), state, started: iso(row.started_at), ended: going ? null : iso(row.ended_at || row.last_activity_at), error: state === "failed" && why ? short(why, 300) : null, step: going ? lastStep(row.id, id) : null } as Worker;
      (next.get(id) || next.set(id, []).get(id)).push(w);
    }
    // Those its thread shows, each with how many tools it called, which its thread's page reads its steps by.
    for (const [id, list] of next) next.set(id, shownWorkers(list));
    const ids = [...next.values()].flat().map((w) => w.id);
    const n = new Map<string, number>(ids.length ? all(`SELECT session_id, SUM(CASE WHEN json_valid(tool_calls) AND json_type(tool_calls) = 'array' THEN json_array_length(tool_calls) ELSE 0 END) AS n FROM messages WHERE active = 1 AND role = 'assistant' AND tool_calls IS NOT NULL AND session_id IN (${ids.map(() => "?").join()}) GROUP BY session_id`, ...ids).map((r) => [r.session_id, r.n]) : []);
    for (const w of [...next.values()].flat()) w.n = n.get(w.id) || 0;
    workers = next;
  }
  // A worker's steps, from its own session's messages: read when you open it on its thread's page. Its latest WORKER_STEPS.
  const WORKER_STEPS = 40;
  function workerSteps(id, worker) {
    if (!(workers.get(id) || []).some((w) => w.id === worker) || !open()) return null;
    const d = blank();
    for (const m of messagesAfter(worker, 0)) if (m.display_kind !== "hidden" || m.held) fold(d, m, post(id)?.cwd);
    return { steps: d.steps.slice(-WORKER_STEPS).map(({ id, kind, at, tool, title, text, done, error }) => ({ id, kind, at, tool, title, text, done, error })), n: d.tools };
  }
  // A cron run's steps and last reply, from its own session's messages (cron.ts).
  function runSteps(session: string) {
    const d = blank();
    const cwd = all("SELECT cwd FROM sessions WHERE id = ?", session)[0]?.cwd || null;
    let reply = null;
    for (const m of messagesAfter(session, 0)) {
      if (m.display_kind === "hidden" && !m.held) continue;
      const { text, calls } = fold(d, m, cwd);
      if (m.role === "assistant" && text && !calls.length) reply = { text, at: iso(m.timestamp) };
    }
    return { steps: d.steps.map(({ id, kind, at, tool, title, text, done, error }) => ({ id, kind, at, tool, title, text, done, error })), reply };
  }
  function lastStep(session, id) {
    const m = all("SELECT tool_calls, timestamp FROM messages WHERE session_id = ? AND active = 1 AND role = 'assistant' AND tool_calls IS NOT NULL ORDER BY id DESC LIMIT 1", session)[0];
    const call = (parse(m?.tool_calls) || []).at(-1);
    return call ? { title: toolTitle(call.function?.name || call.name, call.function?.arguments ?? call.arguments, post(id)?.cwd), at: iso(m.timestamp) } : null;
  }

  // Whose Codex thread this is, as far as Hermes's database says. Hermes saves that on the session as the first turn
  // there ends. During that turn, it's a working session in the same folder whose last message, as the thread was
  // opened, is the one it began with (a spoken one has a note for the agent after it). A one-shot run comes on as it's
  // found, as `claude -p` does.
  function runsIn(h: Hosted): string[] {
    if (!enabled) return [];
    sync();
    try {
      let found = all("SELECT id, source FROM sessions WHERE json_valid(model_config) AND json_extract(model_config, '$.codex_thread_id') = ?", h.id);
      if (!found.length) {
        const working = new Set<string>([...all("SELECT conversation_id AS id FROM session_turn_leases WHERE expires_at > ?", Date.now() / 1000).map((r) => r.id), ...[...posts.keys()].filter((id) => conv(id).busy).map(newest)]);
        found = all(`SELECT id, source, cwd FROM sessions WHERE id IN (${[...working].map(() => "?").join()})`, ...working).filter((r) => {
          // Codex gives the time in whole seconds.
          const m = all("SELECT content FROM messages WHERE session_id = ? AND role = 'user' AND active = 1 AND timestamp < ? ORDER BY id DESC LIMIT 1", r.id, h.at + 1)[0];
          const text = textOf(m?.content).trim();
          return !!text && (h.prompt.trim() === text || h.prompt.startsWith(`${text}\n\n`)) && sameFolder(r.cwd, h.cwd);
        });
      }
      const ids = [...new Set<string>(found.map((r) => rootOf.get(r.id) || r.id))];
      if (ids.length === 1 && !post(ids[0]) && found[0].source === "oneshot") {
        called.add(ids[0]);
        sync();
      }
      return ids;
    } catch (e) {
      log(`hermes: couldn't tell whose Codex thread ${h.id} is: ${e.message}`);
      return [];
    }
  }

  function setBusy(id, busy) {
    if (!post(id)) return;
    ctx.emit(busy ? { e: "turn.start", thread: id } : { e: "turn.end", thread: id });
    conv(id).busy = busy;
    // A mode picked while it ran.
    if (!busy && post(id)?.mode_pick && posts.get(id)?.source === "acp" && !acpTurns.has(id)) takeMode(id);
  }

  /* ---------- ACP: Hermes's Agent Client Protocol server ---------- */

  // Threads with ACP prompts running, and how many: a steer that came as the turn ended is a turn of its own.
  const acpTurns = new Map<string, number>();
  const modeOf = new Map<string, Mode>(); // session id -> the mode it's in over ACP, as Hermes said or agentbook set
  const acp = createAcp({
    name: NAME,
    prefix: "hm",
    command: bin,
    args: () => ["acp", ...hermesProfileArgs()],
    env: () => ({ ...runtimeProviders.env("hermes"), HERMES_ACP_SKIP_CONFIGURED_MCP: "1" }),
    missing: "Hermes isn't installed here.",
    errorText,
    onPermission: (p, key) => {
      const id = rootOf.get(p.sessionId) || p.sessionId;
      if (!post(id)) return null;
      const tc = p.toolCall || {};
      const input = (tc.rawInput || {}) as Record<string, string>;
      // Asked before it uses a model, outside any turn: the thread works till then, as the end of a turn closes what's asked.
      if (switching.has(id)) (askedModel.add(id), setBusy(id, true));
      ctx.emit({ e: "ask", thread: id, kind: "permission", request_id: key, title: "Allow this?", tool_name: tc.kind === "execute" ? "Terminal" : String(tc.title || NAME), detail: String(tc.title || "Hermes wants to go ahead with this."), preview: input.command || input.path || "" });
      return id;
    },
    onAskClosed: (key) => closeAsk(key),
    // What it says over ACP is in its database too, but its slash commands (as a session opens), what a command it
    // answers itself printed, and why a turn failed.
    onUpdate: (p) => {
      const u = p.update as Record<string, any>;
      if (u?.sessionUpdate === "available_commands_update") return noteCommands(u.availableCommands);
      if (u?.sessionUpdate !== "agent_message_chunk" || u.content?.type !== "text") return;
      const session = String(p.sessionId);
      const text = String(u.content.text || "");
      if (GOAL_SAYS.test(text)) return;
      const heard = said.get(session);
      if (heard) heard.text += text;
      // A message comes in chunks with one id.
      const last = lastSaid.get(session);
      const mid = String(u.messageId || "");
      if (last) lastSaid.set(session, { id: mid, text: last.id === mid ? last.text + text : text });
    },
    onExit: () => (acpTurns.clear(), modeOf.clear(), asItWas.clear()),
  });

  // An approval Hermes stopped waiting for, with no answer from here: nobody gave one in the time it waits, or someone
  // did in another of its apps. Either way its card's buttons do nothing now, so it closes.
  function closeAsk(key: string) {
    const q = ctx.state.questions.findLast((x) => x.request_id === key && !x.answered && post(x.post)?.agent === AGENT);
    if (q) ctx.emit({ e: "fact", op: { t: "question.answer", qid: q.id, value: null, by: Date.now() - Date.parse(q.asked) > approvalMs(HOME_DIR()) - 2000 ? "timeout" : "terminal" } });
  }

  // Why a prompt failed, in Hermes's words: what its error says, else the last thing it said over ACP that its
  // database doesn't have. A reply that broke off is in the database, so it's no reason, and Hermes gave none.
  function whyStopped(id: string, sessionId: string, e: Error & { code?: unknown; data?: unknown }) {
    const heard = lastSaid.get(sessionId)?.text.trim() || "";
    if (lastSaid.has(sessionId)) lastSaid.set(sessionId, { id: "", text: "" }); // said once
    const details = detailsOf(e.data);
    // Not an error Hermes answered with (it exited), or one that says what went wrong.
    if (typeof e.code !== "number" || isSentence(details)) return e.message;
    const kept = conv(id).replied;
    const why = (kept && heard.startsWith(kept) ? heard.slice(kept.length) : heard).trim().replace(/^\u26a0\ufe0f?\s*/, "");
    return why || (details === TURN_FAILED ? "the turn failed, and Hermes gave no reason." : e.message);
  }

  function noteCommands(list: unknown) {
    const next = commandsOf(list);
    for (const heard of commandsHeard) heard();
    if (JSON.stringify(next) === JSON.stringify(commands)) return;
    commands = next;
    try {
      fs.mkdirSync(path.dirname(commandsFile), { recursive: true });
      fs.writeFileSync(`${commandsFile}.tmp`, JSON.stringify(commands));
      fs.renameSync(`${commandsFile}.tmp`, commandsFile);
    } catch (e) {
      log(`hermes: couldn't keep its commands: ${e.message}`);
    }
  }
  function knownCommands(): SlashCommands | null {
    if (commands) return commands;
    try {
      const saved = JSON.parse(fs.readFileSync(commandsFile, "utf8"));
      if (Array.isArray(saved?.list) && Array.isArray(saved?.off)) commands = saved;
    } catch {}
    return commands;
  }
  // /goal, which it takes over ACP and doesn't list there.
  const withGoal = (c: SlashCommands): SlashCommands => (c.list.some((x) => x.name === "goal") || !c.list.length ? c : { ...c, list: [...c.list, GOAL_COMMAND] });
  // Its commands for a thread: those Hermes last listed, or, before it ever has here, what it lists as the thread's
  // session opens over ACP (which the thread's next prompt would do anyway).
  async function listCommands(s): Promise<SlashCommands> {
    if (!knownCommands()) {
      const heard = new Promise<void>((resolve) => {
        const done = () => (commandsHeard.delete(done), resolve());
        commandsHeard.add(done);
        setTimeout(done, 10e3).unref?.();
      });
      await attach(s.id, newest(s.id));
      await heard;
    }
    return withGoal(knownCommands() || { list: [], off: [] });
  }

  // Its session, open over ACP: loaded, with agentbook's tools, unless it is already. Hermes gives a session other tools
  // only between turns, so one in the middle of a turn (a goal's round goes on while agentbook restarts) keeps those it
  // has, agentbook's from before, and is loaded with them again the next time it's opened between turns.
  const asItWas = new Set<string>();
  async function attach(id, sessionId) {
    const a = await acp.start();
    if (a.open.has(sessionId) && !(asItWas.has(sessionId) && !conv(id).busy)) return a;
    if (!loading.has(sessionId)) {
      const cwd = post(id)?.cwd || os.homedir();
      const open = (mcpServers: unknown[]) => a.rpc.call<{ modes?: { currentModeId?: string }; models?: AcpModels }>("session/load", { sessionId, cwd, mcpServers });
      const load = open(acp.equip(ctx, a, `hermes:${id}`, cwd))
        .then((r) => (asItWas.delete(sessionId), r))
        .catch((e) => {
          if (detailsOf(e.data) !== "session_busy") throw e;
          asItWas.add(sessionId);
          return open([]);
        })
        .then(async (r) => {
          a.open.add(sessionId);
          noteMode(sessionId, r);
          models.noteAcp(r?.models, false);
          await inMode(a, sessionId, post(id)?.mode).catch((e) => log(`hermes: couldn't put ${sessionId} in its mode: ${e.message}`));
        })
        .finally(() => loading.delete(sessionId));
      loading.set(sessionId, load);
    }
    await loading.get(sessionId);
    return a;
  }

  // The mode a session is in, as Hermes answered a session/new or session/load with it.
  function noteMode(sessionId: string, r: { modes?: { currentModeId?: string } } | null) {
    const m = MODE_OF[r?.modes?.currentModeId || ""];
    if (m) modeOf.set(sessionId, m);
  }
  // A session open over ACP, in `mode` (none leaves it as it is). Hermes switches an idle session's only.
  async function inMode(a, sessionId: string, mode?: Mode | null) {
    if (!mode || !HERMES_MODES[mode] || modeOf.get(sessionId) === mode) return;
    await a.rpc.call("session/set_mode", { sessionId, modeId: HERMES_MODES[mode] });
    modeOf.set(sessionId, mode);
  }
  // The mode picked for a thread, if one waits: the last picked, as another can be while Hermes switches.
  async function modeFor(a, id: string, sessionId: string) {
    for (let to = post(id)?.mode_pick; to && HERMES_MODES[to]; to = post(id)?.mode_pick) {
      try {
        await inMode(a, sessionId, to);
      } catch (e) {
        return unmoded(id, e);
      }
      // (Which settles a pick of the same, and leaves a newer one.)
      ctx.emit({ e: "fact", op: { t: "session.mode", post: id, mode: to } });
    }
  }
  function unmoded(id: string, e: Error) {
    const to = post(id)?.mode_pick;
    if (!to) return;
    const on = MODE_NAMES[post(id)?.mode];
    ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text: `Couldn't switch Hermes to ${MODE_NAMES[to]}: ${e.message.replace(/\.$/, "")}.${on ? ` Hermes stays on ${on}.` : ""}` });
    ctx.emit({ e: "fact", op: { t: "session.mode", post: id, pick: null } });
  }
  // Put a thread in the mode picked for it while nobody waits: Hermes's server can take 10 seconds to start and a
  // session 30 to open, and what else is done on the thread would stand behind that (uplink.ts does it in order). The
  // pick shows meanwhile. A turn that starts first takes the pick up before its prompt (acpPrompt).
  const taking = new Set<string>();
  function takeMode(id: string) {
    if (taking.has(id)) return;
    taking.add(id);
    void attach(id, newest(id))
      .then((a) => (acpTurns.has(id) || conv(id).busy ? null : modeFor(a, id, newest(id))))
      .catch((e) => unmoded(id, e))
      .finally(() => taking.delete(id));
  }

  /* ---------- its model ---------- */

  const switching = new Set<string>(); // threads being switched to a model
  const askedModel = new Set<string>(); // those of them Hermes asked about first, over ACP
  // A thread on another model from now on, between turns. Rejects with why Hermes left it as it was.
  async function toModel(id: string, to: string) {
    switching.add(id);
    try {
      const chat = chatOf(id);
      if (chat) await chatModel(chat, to);
      else {
        const { model, provider } = models.partsOf(to);
        const a = await attach(id, newest(id));
        await a.rpc.call("session/set_model", { sessionId: newest(id), modelId: provider ? `${provider}:${model}` : model }, 0).catch((e) => {
          throw /model_switch_cancelled/.test(e.message) ? new Error("that model wasn't allowed.") : e;
        });
      }
      conv(id).digest.model = to;
      ctx.emit({ e: "changed", thread: id, save: true });
    } finally {
      switching.delete(id);
      if (askedModel.delete(id)) setBusy(id, false);
    }
  }
  const says = (id: string, text: string) => ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text });
  // A model picked for a thread, taken up before what starts its next turn goes: whether that's to wait (`holds`). It
  // waits in the thread's queue, as Hermes may ask there first, and goes once this is over, however it went.
  function takesPick(id: string): boolean {
    if (switching.has(id)) return true;
    const to = post(id)?.model_pick;
    if (!to || conv(id).busy || acpTurns.has(id) || modelRefused(id) || !ctx.pending(id).some((x) => x.event.type !== "permission")) return false;
    const done = () => ctx.emit({ e: "fact", op: { t: "session.model", post: id, model: null } });
    void toModel(id, to)
      .then(done, (e) => {
        if (e === GATEWAY_LEFT) return; // once that's back
        says(id, `Couldn't switch to ${models.partsOf(to).model}: ${e.message}`);
        done();
      })
      .finally(() => ctx.deliver(id));
    return true;
  }
  const modelRefused = (id: string) => (chatOf(id) || posts.get(id)?.source === "acp" ? null : "Pick this thread's model in Hermes. agentbook switches models only in the threads started here.");

  // Send a prompt over ACP, and keep the thread working until its turn ends. A slash command (`command`) Hermes
  // answers itself writes nothing to its database: what it said over ACP goes on the thread as what it printed,
  // unless the command became a turn (/retry), whose rows say it as any turn's do. While a turn of ours runs, what
  // you write steers it (`/steer`), which Hermes takes as the next prompt instead when the turn ended meanwhile.
  async function acpPrompt(id, sessionId, text, command?: string) {
    const a = await attach(id, sessionId);
    if (!command) await goals.begun(id);
    else if (/^\/goal (--|resume\b)/.test(text)) goals.sent(id);
    const steers = !command && inTurn(id);
    if (steers) goals.steers(id);
    if (!steers) await modeFor(a, id, sessionId);
    if (!steers && !command) await goals.beforeMessage(id);
    acpTurns.set(id, (acpTurns.get(id) || 0) + 1);
    if (!steers) {
      setBusy(id, true);
      conv(id).replied = "";
      lastSaid.set(sessionId, { id: "", text: "" });
    }
    const rows = conv(id).rows;
    if (command) said.set(sessionId, { text: "" });
    a.rpc
      .call("session/prompt", { sessionId, prompt: [{ type: "text", text: steers ? `/steer ${text}` : text }] }, 0)
      .catch((e) => {
        goals.failed(id);
        sync(); // what its database has of the turn, first
        ctx.emit({ e: "failed", thread: id, why: whyStopped(id, sessionId, e) });
      })
      .finally(() => {
        const left = (acpTurns.get(id) || 1) - 1;
        if (left) acpTurns.set(id, left);
        else {
          acpTurns.delete(id);
          lastSaid.delete(sessionId);
        }
        sync();
        const heard = command ? said.get(sessionId) : null;
        if (command) said.delete(sessionId);
        if (heard?.text.trim() && conv(id).rows === rows) ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text: printed(heard.text), command });
        // (A command's answer isn't the end of a round it went in beside.)
        if (!left && !goals.between(id) && !(command && rounds.has(id))) setBusy(id, false);
      });
  }
  // Whether it's in a turn that takes what's written to it: one of agentbook's, or a round of its goal, which Hermes
  // starts by itself.
  const inTurn = (id: string) => acpTurns.has(id) || (conv(id).busy && goals.on(id));
  // Threads in a round of a goal.
  const rounds = new Set<string>();
  // Whether its turns run in the Hermes that's spoken to over ACP, wherever they came from: not one from a terminal.
  const isHere = (id: string) => conv(id).source === "acp" || !!acp.current()?.open.has(newest(id));
  // Whether the turn it's in is one Hermes started by itself: a goal's next round, or news of something it left running.
  // ACP's cancel leaves that alone, and takes back what was written meanwhile, which waits for its end.
  const startedItself = (id: string) => (all("SELECT display_kind FROM messages WHERE session_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1", newest(id)) as { display_kind: string | null }[])[0]?.display_kind === "internal_notification";

  const goals = hermesGoals({
    row: (id) => (all("SELECT value FROM state_meta WHERE key = ?", `goal:${newest(id)}`) as { value: string }[])[0]?.value || null,
    open: (id) => !!acp.current()?.open.has(newest(id)),
    here: (id) => isHere(id),
    say: async (id, text) => (await attach(id, newest(id))).rpc.call("session/prompt", { sessionId: newest(id), prompt: [{ type: "text", text }] }, 60e3),
    run: (id, text) => acpPrompt(id, newest(id), text, "goal"),
    busy: (id) => conv(id).busy,
    prompted: (id) => acpTurns.has(id),
    rows: (id) => (sync(), conv(id).rows),
    held: (id, now) => ctx.goalHeld?.(id, now) || null,
    seen: (id, goal) => void ctx.emit({ e: "goal", thread: id, goal }),
  });

  // A terminal session continues with `hermes chat --resume`, without approvals (Hermes denies them). Hermes refuses a
  // source other than the one a session started with.
  function chatResume(id, sessionId, text) {
    return new Promise<void>((resolve, reject) => {
      const child = spawn(bin(), ["chat", "--resume", sessionId, "--query-file", "-", "-Q", "--format", "stream-json", ...(conv(id).source === "oneshot" ? [] : ["--source", "cli"]), ...hermesProfileArgs()], { env: runtimeProviders.env("hermes"), cwd: post(id)?.cwd && fs.existsSync(post(id).cwd) ? post(id).cwd : os.homedir(), stdio: ["pipe", "pipe", "pipe"] });
      let err = "";
      child.stderr.on("data", (d) => (err += d));
      child.on("error", (e: NodeJS.ErrnoException) => reject(new Error(e.code === "ENOENT" ? "Hermes isn't installed here." : e.message)));
      child.on("spawn", () => {
        running.set(id, child);
        setBusy(id, true);
        resolve();
      });
      child.on("exit", (code) => {
        running.delete(id);
        sync();
        setBusy(id, false);
        if (code && code !== 130) ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text: `Hermes couldn't continue it: ${short(err.trim().split("\n").at(-1) || `exit ${code}`, 300)}` });
      });
      child.stdin.end(text);
    });
  }

  /* ---------- agentbook as one of Hermes's channels ---------- */

  const HOME_THREAD = `${AGENT}:${HOME_CHAT}`;
  const chats = new Map<string, string>(); // chat -> its thread id
  const starting = new Map<string, string>(); // a chat whose thread is starting -> its launch
  const turning = new Set<string>(); // chats Hermes works on
  const commanded = new Map<string, string>(); // chat -> the slash command whose answer it waits for
  const answers = new Map<string, { said(text: string): void; asked(a: ChannelAsk): boolean; answered(): void; left(): void }>(); // chat -> what waits for how its /model went
  const heard = new Map<string, string[]>(); // chat -> what Hermes said there that its database may not have
  let chatCommands: SlashCommands = { list: [], off: [] };
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // A chat is one thread, whichever sessions Hermes gives it (/new starts another): keyed by its first.
  function threadOfChat(row: { id: string; source: string; chat_id?: string | null }): string | null {
    if (row.source !== CHANNEL || !row.chat_id) return null;
    if (!chats.has(row.chat_id)) chats.set(row.chat_id, row.chat_id === HOME_CHAT ? HOME_THREAD : all("SELECT id FROM sessions WHERE source = ? AND chat_id = ? ORDER BY started_at, id LIMIT 1", CHANNEL, row.chat_id)[0]?.id || row.id);
    const id = chats.get(row.chat_id);
    conv(id).chat = row.chat_id;
    return id;
  }
  // The chat a thread is, or null for one that isn't on the channel. One from too long ago to have been read is looked up.
  function chatOf(id: string): string | null {
    const c = conv(id);
    if (id === HOME_THREAD) c.chat = HOME_CHAT;
    if (c.chat === undefined && c.source && c.source !== CHANNEL) c.chat = null;
    if (c.chat === undefined && open()) c.chat = chatId === "chat_id" ? all("SELECT chat_id FROM sessions WHERE id = ? AND source = ?", id, CHANNEL)[0]?.chat_id || null : null;
    return c.chat || null;
  }
  // The thread of a chat Hermes says something of, once it has one.
  async function threadFor(chat: string): Promise<string | null> {
    for (const until = Date.now() + 30e3; Date.now() < until; await sleep(200)) {
      if (chats.has(chat) && post(chats.get(chat))) return chats.get(chat);
      if (!starting.has(chat)) sync();
    }
    return null;
  }
  // The thread of what Hermes writes on its own.
  function homeThread() {
    chats.set(HOME_CHAT, HOME_THREAD);
    const c = conv(HOME_THREAD);
    c.chat = HOME_CHAT;
    c.source = CHANNEL;
    c.digest.ai_title ||= `Messages from ${NAME}`;
    if (post(HOME_THREAD)) return;
    ctx.emit({ e: "thread", thread: HOME_THREAD, agent: AGENT, agent_name: NAME, cwd: "", host: os.hostname().split(".")[0] });
    ctx.emit({ e: "changed", thread: HOME_THREAD, save: true });
  }
  // Whether a job's run said this: it's a thread of its own, with it.
  const saidByJob = (text: string) => all("SELECT m.content FROM messages m JOIN sessions s ON s.id = m.session_id WHERE s.source = 'cron' AND m.role = 'assistant' AND m.timestamp > ? ORDER BY m.id DESC LIMIT 30", Date.now() / 1000 - 86400).some((r) => {
    const said = wordsOf(textOf(r.content));
    return !!said && wordsOf(text).includes(said);
  });

  // Hermes sends each reply to the chat, and keeps it in its database, which its thread shows. What it keeps nowhere (what
  // a command printed, a notice, why a turn failed) goes on the thread as it said it, once the turn is over.
  function hear(chat: string) {
    const id = chats.get(chat);
    if (!id || !post(id) || !heard.has(chat)) return;
    sync();
    if (turning.has(chat) && !commanded.has(chat)) return;
    const list = heard.get(chat);
    heard.delete(chat);
    for (const text of list) {
      if (conv(id).texts.some((t) => sameWords(t, wordsOf(text)))) continue;
      const command = commanded.get(chat);
      ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text, ...(command ? { command } : {}) });
    }
    commanded.delete(chat);
  }
  // What it says on its own after a turn: among its thread's steps, not its messages.
  function aside(p: ChannelPost) {
    readNotes();
    sync();
    const id = chats.get(p.chat);
    if (!id || !post(id)) return;
    (notes[id] ||= []).push({ id: `n${p.id}`, at: new Date().toISOString(), text: p.text });
    keepNotes();
    weave(id);
    ctx.emit({ e: "changed", thread: id });
  }
  // A chat on another model, with Hermes's /model for that chat alone: what Hermes says to that isn't on the thread, but
  // for why it didn't switch. What it asks first is the thread's to answer; a chat without one yet (`starts`) says no.
  const GATEWAY_LEFT = new Error("Hermes's gateway stopped.");
  async function chatModel(chat: string, to: string, starts = false) {
    const { model, provider } = models.partsOf(to);
    const on = (): string | undefined => all("SELECT model FROM sessions WHERE source = ? AND chat_id = ? ORDER BY started_at DESC, id DESC LIMIT 1", CHANNEL, chat)[0]?.model;
    const was = on();
    let timer: NodeJS.Timeout;
    let first = "";
    try {
      const said = await new Promise<string>((resolve, reject) => {
        const wait = (why = "Hermes didn't answer in a minute.") => void (timer = setTimeout(() => reject(new Error(first || why)), SWITCH_MS));
        wait();
        answers.set(chat, {
          said: resolve,
          asked(a) {
            if (!starts) return (clearTimeout(timer), false); // it waits for an answer now
            first = `Hermes asks first. ${aboutOf(a) || a.question || ""}`.trim();
            channel.confirm(chat, a.session, a.confirm, "cancel");
            return true;
          },
          answered: () => wait("the answer came too late. Hermes waits 5 minutes for one."),
          left: () => reject(GATEWAY_LEFT),
        });
        channel.send(chat, `/model ${model}${provider ? ` --provider ${provider}` : ""} --session`).catch(reject);
      });
      // Its command is over a moment after its answer: what's sent before that would steer it.
      for (const until = Date.now() + 5e3; turning.has(chat) && Date.now() < until; ) await sleep(50);
      // Left as it was: a chat of its own from before, or a new one, made with the default or none.
      const now = on();
      if (now !== model && (!now || now === (was || models.starts()))) throw new Error(first || short(said.replace(/^\W*(?:Error:\s*)?/i, ""), 300));
    } finally {
      clearTimeout(timer);
      answers.delete(chat);
    }
  }
  const aboutOf = (a: ChannelAsk) => short((a.why || "").split(/\n\s*\n/)[1] || "", 1000);
  const hearSoon = (chat: string) => void setTimeout(bindAgentCallback(() => hear(chat)), KEPT_MS).unref?.();

  const channel = createChannel({
    home: HOME_DIR,
    bin,
    args: () => hermesProfileArgs(HOME_DIR()),
    env: () => ({ ...runtimeProviders.env("hermes"), HERMES_HOME: HOME_DIR() }),
    ctx: () => ctx,
    on: {
      linked() {
        if (!channel.connected()) {
          turning.clear();
          for (const x of [...answers.values()]) x.left();
        }
        ctx.emit({ e: "changed" });
        for (const s of Object.values(ctx.state.sessions)) if (s.agent === AGENT && ctx.pending(s.id).length) ctx.deliver(s.id);
      },
      turn(chat, on) {
        if (on) turning.add(chat);
        else turning.delete(chat);
        const id = chats.get(chat);
        if (!id || !post(id)) return;
        if (!on) (sync(), hearSoon(chat));
        else if (!commanded.has(chat) && !answers.has(chat)) setBusy(id, true);
      },
      post(p) {
        if (!p.text.trim() || (p.job && saidByJob(p.text))) return;
        if (p.chat === HOME_CHAT) homeThread();
        if (p.aside) return aside(p);
        if (!p.job && answers.has(p.chat)) return answers.get(p.chat).said(p.text);
        heard.set(p.chat, [...(heard.get(p.chat) || []), p.text]);
        hearSoon(p.chat);
      },
      async ask(a) {
        if (a.kind === "confirm" && answers.get(a.chat)?.asked(a)) return;
        const id = await threadFor(a.chat);
        if (!id) return;
        if (a.kind === "approve") {
          // (Its gateway tells a chat of one that expired in words alone, so its time is kept here.)
          setTimeout(() => closeAsk(`${CHAT_ASK}${a.session}|${a.request}`), approvalMs(HOME_DIR())).unref?.();
          return void ctx.emit({ e: "ask", thread: id, kind: "permission", request_id: `${CHAT_ASK}${a.session}|${a.request}`, title: "Allow this?", tool_name: "Terminal", detail: short(a.why || "Hermes wants to run this.", 1000), preview: short(a.command, 2000), ...(a.why && a.choices?.includes("always") ? { always: short(a.why, 200) } : {}) });
        }
        if (a.kind === "confirm") {
          const about = aboutOf(a) || null;
          return void ctx.emit({ e: "ask", thread: id, kind: "choice", title: short(a.question || "Go on?", 300), detail: about, options: Object.keys(CONFIRMS).map((label) => ({ label, detail: null })), key: `${CHAT_CONFIRM}${a.session}|${a.confirm}` });
        }
        // An option too long for a button keeps its words beside it, and those are the answer.
        const options = (a.choices || []).slice(0, 6).map((c) => ({ label: short(c, 80), detail: c.length > 80 ? c : null }));
        ctx.emit({ e: "ask", thread: id, kind: options.length ? "choice" : "text", title: short(a.question || `${NAME} asks`, 300), options, key: `${CHAT_ASK}${a.ask}`, blocks: true });
      },
      async call(chat, tool, args, cwd) {
        // Until its thread exists, the tools write to the launch's.
        const lid = starting.get(chat);
        const id = lid ? null : await threadFor(chat);
        if (!lid && !id) return { text: "This chat isn't a thread on agentbook, so agentbook's tools have nowhere to write.", error: true };
        const r = await ctx.mcpCall({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }, { proc: lid ? `launch:${lid}` : `hermes:${id}`, cwd });
        if (r?.error) return { text: r.error.message, error: true };
        return { text: (r?.result?.content || []).map((c) => c.text || "").join("\n"), error: !!r?.result?.isError };
      },
      commands: (lines) => void (chatCommands = chatCommandsOf(lines)),
      models: (list, starts) => models.note(list, starts),
    },
  });

  // A thread in Hermes's gateway: a chat of its own there, whose first message opens its session.
  async function startChat({ prompt, shown = prompt, lid, model }: StartRequest) {
    while (!channel.connected() && channel.up()) await sleep(200);
    if (!channel.connected()) throw new Error(`Hermes's gateway isn't running on ${ctx.machine}.`);
    const chat = `t-${uuidv7()}`;
    starting.set(chat, lid);
    let id: string;
    let unswitched: Error | null = null;
    try {
      if (model) unswitched = await chatModel(chat, model, true).then(() => null, (e) => e);
      await channel.send(chat, prompt);
      let row = null;
      for (const until = Date.now() + 30e3; !row && Date.now() < until; await sleep(150)) row = all(`SELECT id, source, title, started_at, last_activity_at, cwd, model, model_config, git_branch FROM sessions WHERE source = ? AND chat_id = ? ORDER BY started_at LIMIT 1`, CHANNEL, chat)[0];
      if (!row) throw new Error("Hermes's gateway took the message and opened no session.");
      id = row.id;
      const c = conv(id);
      c.chat = chat;
      c.source = CHANNEL;
      c.last.set(id, 0);
      rootOf.set(id, id);
      chats.set(chat, id);
      if (model && !unswitched) c.digest.model = model;
      ensurePost(id, row, { lid, prompt });
      ctx.emit({ e: "message", thread: id, from: "human", via: "dash", text: shown, resume: lid });
      ctx.echo(id, prompt);
      if (unswitched) says(id, unstarted(model, unswitched));
    } finally {
      starting.delete(chat);
    }
    if (turning.has(chat)) setBusy(id, true);
    sync();
    hearSoon(chat);
    return { id };
  }
  async function sendChat(id: string, chat: string, text: string, command?: string) {
    if (command) {
      commanded.set(chat, command);
      return channel.send(chat, text).catch((e) => {
        commanded.delete(chat);
        throw e;
      });
    }
    commanded.delete(chat);
    const steers = !!conv(id).busy;
    await channel.send(chat, steers ? `/steer ${text}` : text, { quiet: steers });
  }
  // Allow/Deny, or the answer to a question, for a turn that still waits for it: after that it goes as words.
  function answerChat(id: string, e: PermissionEvent | AnswerEvent): boolean {
    if (e.type === "permission") {
      if (!e.request_id.startsWith(CHAT_ASK)) return false;
      const at = e.request_id.lastIndexOf("|");
      channel.approve(e.request_id.slice(CHAT_ASK.length, at), e.request_id.slice(at + 1), e.behavior !== "allow" ? "deny" : e.always ? "always" : "once");
      return true;
    }
    const q = ctx.state.questions.find((x) => x.id === e.question_id);
    if (q?.key?.startsWith(CHAT_CONFIRM)) {
      const at = q.key.lastIndexOf("|");
      answers.get(chatOf(id))?.answered();
      channel.confirm(chatOf(id), q.key.slice(CHAT_CONFIRM.length, at), q.key.slice(at + 1), CONFIRMS[String(e.value)] || "cancel");
      return true;
    }
    if (!q?.key?.startsWith(CHAT_ASK) || !conv(id).busy) return false;
    const said = e.skipped || e.value == null ? null : String(e.value);
    channel.answer(q.key.slice(CHAT_ASK.length), q.options?.find((o) => o.label === said)?.detail || said);
    return true;
  }

  const newest = (id) => [...conv(id).sessions].at(-1) || id;
  const unstarted = (model: string, e: Error) => `Couldn't start on ${models.partsOf(model).model}, so this thread is on Hermes's default model: ${e.message}`;
  // Why a conversation takes no messages from here, if it doesn't.
  function blocked(id: string) {
    const src = posts.get(id)?.source;
    if (src === "cron") return "Hermes takes no messages in a scheduled job's run.";
    if (chatOf(id)) return !channel.installed() ? `The agentbook channel isn't in Hermes on ${ctx.machine}.` : channel.away() ? `Hermes's gateway isn't running on ${ctx.machine}.` : null;
    return CHANNELS.has(src) ? `This conversation is on ${src[0].toUpperCase()}${src.slice(1)}: write to Hermes there.` : null;
  }
  async function send(id: string, text: string, command?: string) {
    const c = conv(id);
    // An answer to what the run asked, after the run ended.
    if (c.source === "cron") throw new Error(blocked(id));
    const chat = chatOf(id);
    if (chat) return sendChat(id, chat, text, command);
    // (A goal whose first word is one of /goal's own is still the goal.)
    const ask = command === "goal" ? goalAsk(text) : null;
    if (ask?.do === "set") text = goalCommand(ask.text, { dashes: true });
    if (c.source === "acp" || acp.current()?.open.has(newest(id))) return acpPrompt(id, newest(id), text, command);
    return chatResume(id, newest(id), text);
  }

  async function start(req: StartRequest) {
    if (req.gateway) return startChat(req);
    const { cwd, prompt, shown = prompt, lid, mode, model, locked, goal } = req;
    startFolder(cwd);
    const a = await acp.start();
    // Its thread doesn't exist until Hermes names the session: the tools write to the launch's until then.
    const r = await a.rpc.call<{ sessionId: string; modes?: { currentModeId?: string }; models?: AcpModels }>("session/new", { cwd, mcpServers: acp.equip(ctx, a, `launch:${lid}`, cwd) });
    const id = r.sessionId;
    a.open.add(id);
    noteMode(id, r);
    models.noteAcp(r.models, true);
    const unmoded = await inMode(a, id, mode).then(() => null, (e) => e.message);
    if (unmoded && locked) throw new Error(`Hermes couldn't start in ${MODE_NAMES[mode]} mode: ${unmoded}`);
    rootOf.set(id, id);
    conv(id).source = "acp";
    ensurePost(id, { source: "acp", cwd, started_at: Date.now() / 1000 }, { lid, prompt });
    if (modeOf.get(id)) ctx.emit({ e: "fact", op: { t: "session.mode", post: id, mode: modeOf.get(id) } });
    ctx.emit({ e: "message", thread: id, from: "human", via: "dash", text: shown, resume: lid });
    ctx.echo(id, goal ? goal.text : prompt);
    if (unmoded) ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text: `agentbook couldn't put Hermes in ${MODE_NAMES[mode]} mode, so it starts in ${MODE_NAMES[modeOf.get(id)] || "its own"}: ${unmoded}` });
    // Hermes may ask on the thread before it uses that model.
    // A goal's first round takes the goal alone; what it's told beside it steers that round.
    const begin = async () => {
      if (!goal) return acpPrompt(id, id, prompt);
      await acpPrompt(id, id, goalCommand(goal.text, { dashes: true }), "goal");
      if (!goal.also) return;
      ctx.echo(id, goal.also);
      await acpPrompt(id, id, goal.also);
    };
    if (model) void toModel(id, model).catch((e) => says(id, unstarted(model, e))).then(begin).finally(() => ctx.deliver(id));
    else void begin();
    return { id };
  }

  const routines = hermesRoutines({ agent: AGENT, home: HOME_DIR, all, steps: runSteps, thread: (session) => !!post(session), bin, env: () => runtimeProviders.env("hermes"), args: () => hermesProfileArgs(), log });

  async function interrupt(id: string) {
    const chat = chatOf(id);
    if (chat) return channel.send(chat, "/stop", { quiet: true });
    const asked = acpTurns.has(id);
    if (isHere(id) && conv(id).busy && !(asked && !startedItself(id))) {
      const cut = await cutTurn({ bin: bin(), args: hermesProfileArgs(), env: runtimeProviders.env("hermes") }, newest(id)).catch((e) => {
        // One of a goal is the last one then, as the goal is held by now.
        if (!asked && !goals.on(id)) throw e;
        log(`hermes: couldn't cut the turn ${id} is in: ${e.message}`);
        return false;
      });
      if (cut) return;
    } else if (!asked) {
      if (running.has(id)) return void running.get(id).kill("SIGINT");
      throw new Error("Running in Hermes elsewhere: stop the turn there.");
    }
    acp.cancel(newest(id));
  }

  return {
    id: "hermes",
    info: RUNTIMES.hermes,
    echoes: "text",
    owns: (id) => id === AGENT && ctx?.state.agents[id]?.kind === "hermes",
    past: { list: pastList, bring: async () => sync(), agent: () => AGENT },
    connect(c) {
      ctx = c;
      if (!enabled) return;
      channel.begin();
      // A profile's database stays a while after `hermes profile delete`, which leaves it gone.
      const hasHermes = () => fs.existsSync(path.join(HOME_DIR(), "state.db")) && hermesHomeLive(HOME_DIR());
      let found = null; // the profiles it last told of
      poll(
        () => {
          // Hermes's profiles, each an agent of its own, told of by the Hermes they're in (not by one of them).
          if (!config) {
            const list = hermesProfiles(HOME_DIR());
            if (JSON.stringify(list) !== found) {
              found = JSON.stringify(list);
              ctx.foundAgents?.("hermes", path.join(HOME_DIR(), "profiles"), list);
            }
          }
          if (!hasHermes()) return;
          ctx.emit({ e: "agent", agent: AGENT, name: NAME, kind: "hermes" });
          readNotes();
          sync();
          for (const s of Object.values(ctx.state.sessions)) if (s.agent === AGENT && ctx.pending(s.id).length) ctx.deliver(s.id);
        },
        Number(process.env.AGENTBOOK_HERMES_SYNC_MS || 2000),
      );
    },
    health: () => ({ enabled, connected: !!db, error: lastError }),
    runsIn,
    providerChanged: () => acp.reset(),
    channel: { state: channel.state, on: channel.up, install: channel.install, remove: channel.remove },
    // Its row on Add agents: found once its database is here.
    row: () =>
      db
        ? { channel: channel.state(), ok: true, status: "Ready", detail: "Conversations come from its database as threads, and agentbook steers them through hermes acp." }
        : !enabled ? { ok: false, status: "Off", detail: "AGENTBOOK_HERMES=0 leaves it off." }
        : onPath(bin()) ? { ok: true, status: "Installed", detail: "Run hermes setup to choose your model provider. Conversations show here once you've used it." }
        : { ok: false, status: "Not found", detail: "Install Hermes Agent here. Once you've used it, it shows up as an agent." },
    start,
    send: (id, text, _files, opts) => send(id, text, opts?.command),
    // Over ACP and in its gateway: `hermes chat --resume` takes what you write as a prompt.
    commands: { ready: (s) => (conv(s.id).source === "acp" || chatOf(s.id) ? true : "terminal"), list: async (s) => (chatOf(s.id) ? chatCommands : listCommands(s)) },
    // While its provider changes, and mid-turn but in an ACP turn of agentbook's or a chat, which take what you write as
    // a steer; a chat, while Hermes's gateway is away; and while it's switched to the model picked for it.
    holds: (id) => runtimeProviders.changing("hermes") || (chatOf(id) ? !channel.connected() : !!posts.get(id)?.busy && !inTurn(id)) || takesPick(id),
    models: { list: () => models.list(), refuse: (s) => modelRefused(s.id) },
    // Over ACP only: a terminal session takes none from `hermes chat --resume`, and a channel's is its channel's.
    switches: {
      refuse: (s, what) => (what === "mode" && posts.get(s.id)?.source !== "acp" ? "agentbook switches the mode of a Hermes thread it started here only. Set this one's in Hermes." : null),
      mode: async (s, mode) => {
        if (acpTurns.has(s.id) || conv(s.id).busy) return "next";
        const a = acp.current();
        if (!a?.open.has(newest(s.id)) || asItWas.has(newest(s.id))) return takeMode(s.id), "next";
        await inMode(a, newest(s.id), mode);
      },
    },
    // Over ACP only: a chat in its gateway is its channel's, and one in a terminal takes no command from here.
    goals: goals.driver,
    answer: (id, e) => answerChat(id, e) || acp.answer(e),
    interrupt,
    read: async (id) => conv(id).digest,
    live: (s) => liveOf(posts.get(s.id)?.digest),
    summary: (s) => summaryOf(posts.get(s.id)?.digest, s),
    // Its MCP servers: agentbook's only, as its threads skip the ones its settings have (HERMES_ACP_SKIP_CONFIGURED_MCP).
    mcps: (id) => handedMcps(ctx, id),
    working: (id) => !!posts.get(id)?.busy,
    blocked: (s) => blocked(s.id),
    resumeCommand: (s) => (posts.get(s.id)?.source === "cron" || s.id === HOME_THREAD ? null : `hermes --resume ${s.session_id}`),
    workers: { list: (id) => workers.get(id) || [], steps: async (id, worker) => workerSteps(id, worker) },
    workspace: hermesWorkspace({ agent: AGENT, home: HOME_DIR }),
    // Its cron jobs (`hermes cron`), a profile's its own.
    routines,
  };
}
