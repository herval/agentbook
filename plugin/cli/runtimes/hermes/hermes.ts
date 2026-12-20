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
//   here: their channel delivers them. Stop cancels an ACP turn, or interrupts a `hermes chat` agentbook runs.
// - ACP's permission requests are Allow/Deny on the thread; Hermes denies one left unanswered for 5 minutes.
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
//   switched between turns: Hermes switches an idle session's only, so a switch asked mid-turn waits for its end.
// - What you write while an ACP turn of agentbook's runs steers it (Hermes's /steer). Mid-turn in any other session
//   (a terminal's, or one working in Hermes elsewhere) it waits for the turn to end.
// - With `openai_runtime: codex_app_server`, each conversation runs in a Codex thread Hermes opens, which agentbook's
//   Codex keeps off (codex.ts's APPS). Its agent has agentbook's tools from Codex's settings, so their calls name that
//   Codex thread: runsIn says which conversation's it is.
// - Its workspace is its own files in its home: SOUL.md, memories/ and skills/ (workspace.ts).

import { currentAgentConfig, defaultAgentDirectory } from "../../agent-context.ts";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "../../../shared/storage/sqlite.ts";
import { RUNTIMES } from "../../../shared/runtimes.ts";
import { addSay, addTool, blank, iso, liveOf, short, summaryOf, toolDone, toolTitle } from "../kit/steps.ts";
import { handedMcps } from "../kit/mcps.ts";
import type { DriverDigest } from "../kit/steps.ts";
import { countMcp } from "../../../shared/mcps.ts";
import { createAcp } from "../kit/acp.ts";
import { poll } from "../kit/poll.ts";
import { runtimeProviders } from "../../runtime-providers.ts";
import { onPath, startFolder } from "../kit/spawn.ts";
import { shown as shownWorkers, stateOf } from "../../workers.ts";
import type { Worker } from "../../workers.ts";
import type { Hosted, PastSession, Runtime, RuntimeContext, SlashCommand, SlashCommands, StartRequest } from "../runtime.ts";
import { CLI_HOME } from "../../../shared/store.ts";
import { agentDataHome } from "../../agent-context.ts";
import { hermesHomeLive, hermesProfileArgs, hermesProfiles } from "./profile.ts";
import { hermesRoutines } from "./cron.ts";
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
// A thread's mode as Hermes's ACP modes (acp_adapter/modes.py), which say what it edits without asking: Ask asks before
// each edit, Auto edits in its folder, Full access edits anywhere but sensitive paths. Each still asks before a
// dangerous command, as Hermes does, unless its own approvals are off. It has no Plan.
const HERMES_MODES: Partial<Record<Mode, string>> = { ask: "default", auto: "accept_edits", full: "dont_ask" };
const MODE_OF = Object.fromEntries(Object.entries(HERMES_MODES).map(([m, h]) => [h, m])) as Record<string, Mode>;
const MODE_NAMES: Partial<Record<Mode, string>> = { ask: "Ask", auto: "Auto", full: "Full access" };
// Its slash commands as Hermes lists them. What one takes is a hint ("model name to switch to"), and each does
// something bare too (/model says which it's on), so what it takes is optional.
function commandsOf(list: unknown): SlashCommands {
  const rows = (Array.isArray(list) ? list : []).filter((c) => c && typeof c.name === "string" && /^[\w:.-]+$/.test(c.name));
  const out: SlashCommand[] = rows.filter((c) => !NOT_HERE[c.name]).map((c) => {
    const hint = typeof c.input?.hint === "string" ? short(c.input.hint, 200) : "";
    return { name: c.name, hint: hint ? `[${hint}]` : "", description: short(String(c.description || ""), 200), takes: hint ? "opt" : "", from: "built-in" };
  });
  return { list: out, off: rows.filter((c) => NOT_HERE[c.name]).map((c) => ({ name: c.name, why: NOT_HERE[c.name] })) };
}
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

// Codex resolves links in a folder's path, and Hermes keeps it as it was given. One Hermes has none for fits any.
const sameFolder = (mine: string, codexs: string) => {
  try {
    return !mine || fs.realpathSync(mine) === fs.realpathSync(codexs);
  } catch {
    return mine === codexs;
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
  // The last thing Hermes said in it that its database has, since its last prompt over ACP.
  replied: string;
}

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

  /* ---------- the database ---------- */

  let created = "NULL AS created_source"; // Hermes before 1.0 has no created_source
  function open() {
    if (db) return db;
    const file = path.join(HOME_DIR(), "state.db");
    if (!fs.existsSync(file)) return null;
    db = new DatabaseSync(file, { readOnly: true });
    created = db.prepare("PRAGMA table_info(sessions)").all().some((c) => c.name === "created_source") ? "created_source" : "NULL AS created_source";
    return db;
  }
  const all = (sql, ...args) => open()?.prepare(sql).all(...args) || [];

  const post = (id) => ctx.state.sessions[id];
  const conv = (id: string): Conv => {
    if (!posts.has(id)) posts.set(id, { last: new Map(), digest: blank(), busy: false, source: null, sessions: new Set([id]), rows: 0, replied: "" });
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
    if (row.model) c.digest.model = row.model;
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

  // Fold new message rows into their thread. `live`: they happened now, so they join its conversation.
  function take(id, session, rows, live) {
    const c = conv(id);
    c.rows += rows.length;
    for (const m of rows) {
      c.last.set(session, Math.max(c.last.get(session) || 0, m.id));
      if (m.display_kind === "hidden") continue;
      const cron = c.source === "cron";
      const { text, calls } = fold(c.digest, cron && m.role === "assistant" && nothingNew(textOf(m.content)) ? { ...m, content: "" } : m, post(id)?.cwd);
      if (m.role === "user") {
        // What a cron job's run is told is Hermes's words: the job's are on its thread already (ranFor).
        if (live && text && !cron) ctx.emit({ e: "message", thread: id, from: "human", via: c.source && c.source !== "acp" ? c.source : "terminal", text });
      }
      if (m.role !== "assistant" || !text) continue;
      // All Hermes keeps of a turn that failed is that it wasn't processed. Over ACP it said why too (whyStopped).
      const failed = m.display_kind === "failed_turn";
      if (!failed) c.replied = text;
      // A reply with no tools to run ends the turn: it's what Hermes says on the thread.
      if (live && !calls.length && !(failed && acpTurns.has(id))) ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text, ...(cron ? { when: iso(m.timestamp) || undefined } : {}) });
    }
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
  // A message row on a digest: a turn begun, what it said and the tools it called, or how one of them went.
  function fold(d, m, cwd) {
    const at = iso(m.timestamp) || new Date().toISOString();
    const text = textOf(m.content).trim();
    const calls = m.role === "assistant" ? parse(m.tool_calls) || [] : [];
    if (m.role === "user") d.turn++;
    else if (m.role === "assistant") {
      if (text) addSay(d, { id: `m${m.id}`, at, text });
      for (const call of calls) {
        const name = call.function?.name || call.name;
        addTool(d, { id: call.id, at, name, args: call.function?.arguments ?? call.arguments, cwd });
        // Hermes names an MCP server's tools mcp_<server>_<tool>; agentbook's are the ones it has from here.
        const book = /^mcp_agentbook_(ab_\w+)$/.exec(String(name || ""))?.[1];
        if (book) countMcp((d.mcp_uses ||= {}), `mcp__agentbook__${book}`);
      }
    } else if (m.role === "tool") toolDone(d, m.tool_call_id, { at, error: /^(error|failed)\b/i.test(text) ? text : null, output: text });
    return { text, calls };
  }

  const MESSAGES = "SELECT id, role, content, tool_calls, tool_call_id, tool_name, timestamp, display_kind FROM messages WHERE session_id = ? AND active = 1 AND id > ? ORDER BY timestamp, id";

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
      const rows = all(`SELECT id, source, ${created}, title, started_at, ended_at, last_activity_at, cwd, model, model_config, git_branch, parent_session_id, end_reason, hidden FROM sessions WHERE hidden = 0 AND (last_activity_at > ? OR started_at > ?) ORDER BY started_at`, since, since);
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
        const id = rootId(row, byId);
        rootOf.set(row.id, id);
        const c = conv(id);
        c.sessions.add(row.id);
        c.source = row.source || c.source;
        // A session's first read is its history, unless it started since agentbook did.
        const read = c.last.has(row.id);
        const rowsNew = all(MESSAGES, row.id, c.last.get(row.id) || 0);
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
          ensurePost(id, byId.get(id) || row);
          if (rowsNew.length) {
            take(id, row.id, rowsNew, read || row.started_at > BOOT);
            ctx.emit({ e: "changed", thread: id });
          }
        }
        busy.set(id, busy.get(id) || leased.has(row.id) || running.has(id) || acpTurns.has(id));
      }
      for (const [id, b] of busy) setBusy(id, b);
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
    for (const m of all(MESSAGES, worker, 0)) if (m.display_kind !== "hidden") fold(d, m, post(id)?.cwd);
    return { steps: d.steps.slice(-WORKER_STEPS).map(({ id, kind, at, tool, title, text, done, error }) => ({ id, kind, at, tool, title, text, done, error })), n: d.tools };
  }
  // A cron run's steps and last reply, from its own session's messages (cron.ts).
  function runSteps(session: string) {
    const d = blank();
    const cwd = all("SELECT cwd FROM sessions WHERE id = ?", session)[0]?.cwd || null;
    let reply = null;
    for (const m of all(MESSAGES, session, 0)) {
      if (m.display_kind === "hidden") continue;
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
      ctx.emit({ e: "ask", thread: id, kind: "permission", request_id: key, title: "Allow this?", tool_name: tc.kind === "execute" ? "Terminal" : String(tc.title || NAME), detail: String(tc.title || "Hermes wants to go ahead with this."), preview: input.command || input.path || "" });
      return id;
    },
    // What it says over ACP is in its database too, but its slash commands (as a session opens), what a command it
    // answers itself printed, and why a turn failed.
    onUpdate: (p) => {
      const u = p.update as Record<string, any>;
      if (u?.sessionUpdate === "available_commands_update") return noteCommands(u.availableCommands);
      if (u?.sessionUpdate !== "agent_message_chunk" || u.content?.type !== "text") return;
      const session = String(p.sessionId);
      const text = String(u.content.text || "");
      const heard = said.get(session);
      if (heard) heard.text += text;
      // A message comes in chunks with one id.
      const last = lastSaid.get(session);
      const mid = String(u.messageId || "");
      if (last) lastSaid.set(session, { id: mid, text: last.id === mid ? last.text + text : text });
    },
    onExit: () => (acpTurns.clear(), modeOf.clear()),
  });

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
    return knownCommands() || { list: [], off: [] };
  }

  // Its session, open over ACP: loaded, with agentbook's tools, unless it is already.
  async function attach(id, sessionId) {
    const a = await acp.start();
    if (a.open.has(sessionId)) return a;
    if (!loading.has(sessionId)) {
      const cwd = post(id)?.cwd || os.homedir();
      const load = a.rpc
        .call<{ modes?: { currentModeId?: string } }>("session/load", { sessionId, cwd, mcpServers: acp.equip(ctx, a, `hermes:${id}`, cwd) })
        .then(async (r) => {
          a.open.add(sessionId);
          noteMode(sessionId, r);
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
  // A mode picked while a turn ran, taken up before the next prompt.
  async function modeFor(a, id: string, sessionId: string) {
    const to = post(id)?.mode_pick;
    if (!to || !HERMES_MODES[to]) return;
    try {
      await inMode(a, sessionId, to);
      ctx.emit({ e: "fact", op: { t: "session.mode", post: id, pick: null, mode: to } });
    } catch (e) {
      ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text: `agentbook couldn't put Hermes in ${MODE_NAMES[to]} mode, so it carries on as it was: ${e.message}` });
      ctx.emit({ e: "fact", op: { t: "session.mode", post: id, pick: null } });
    }
  }

  // Send a prompt over ACP, and keep the thread working until its turn ends. A slash command (`command`) Hermes
  // answers itself writes nothing to its database: what it said over ACP goes on the thread as what it printed,
  // unless the command became a turn (/retry), whose rows say it as any turn's do. While a turn of ours runs, what
  // you write steers it (`/steer`), which Hermes takes as the next prompt instead when the turn ended meanwhile.
  async function acpPrompt(id, sessionId, text, command?: string) {
    const a = await attach(id, sessionId);
    const steers = !command && acpTurns.has(id);
    if (!steers) await modeFor(a, id, sessionId);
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
        if (!left) setBusy(id, false);
      });
  }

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

  const newest = (id) => [...conv(id).sessions].at(-1) || id;
  // Why a conversation takes no messages from here, if it doesn't.
  function blocked(id: string) {
    const src = posts.get(id)?.source;
    if (src === "cron") return "Hermes takes no messages in a scheduled job's run.";
    return CHANNELS.has(src) ? `This conversation is on ${src[0].toUpperCase()}${src.slice(1)}: write to Hermes there.` : null;
  }
  async function send(id: string, text: string, command?: string) {
    const c = conv(id);
    // An answer to what the run asked, after the run ended.
    if (c.source === "cron") throw new Error(blocked(id));
    if (c.source === "acp" || acp.current()?.open.has(newest(id))) return acpPrompt(id, newest(id), text, command);
    return chatResume(id, newest(id), text);
  }

  async function start({ cwd, prompt, shown = prompt, lid, mode }: StartRequest) {
    startFolder(cwd);
    const a = await acp.start();
    // Its thread doesn't exist until Hermes names the session: the tools write to the launch's until then.
    const r = await a.rpc.call<{ sessionId: string; modes?: { currentModeId?: string } }>("session/new", { cwd, mcpServers: acp.equip(ctx, a, `launch:${lid}`, cwd) });
    const id = r.sessionId;
    a.open.add(id);
    noteMode(id, r);
    const unmoded = await inMode(a, id, mode).then(() => null, (e) => e.message);
    rootOf.set(id, id);
    conv(id).source = "acp";
    ensurePost(id, { source: "acp", cwd, started_at: Date.now() / 1000 }, { lid, prompt });
    if (modeOf.get(id)) ctx.emit({ e: "fact", op: { t: "session.mode", post: id, mode: modeOf.get(id) } });
    ctx.emit({ e: "message", thread: id, from: "human", via: "dash", text: shown, resume: lid });
    ctx.echo(id, prompt);
    if (unmoded) ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text: `agentbook couldn't put Hermes in ${MODE_NAMES[mode]} mode, so it starts in ${MODE_NAMES[modeOf.get(id)] || "its own"}: ${unmoded}` });
    acpPrompt(id, id, prompt);
    return { id };
  }

  const routines = hermesRoutines({ agent: AGENT, home: HOME_DIR, all, steps: runSteps, thread: (session) => !!post(session), bin, env: () => runtimeProviders.env("hermes"), args: () => hermesProfileArgs(), log });

  async function interrupt(id: string) {
    if (acpTurns.has(id)) return acp.cancel(newest(id));
    if (running.has(id)) return void running.get(id).kill("SIGINT");
    throw new Error("It's running in Hermes elsewhere. Stop it there.");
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
          sync();
          for (const s of Object.values(ctx.state.sessions)) if (s.agent === AGENT && ctx.pending(s.id).length) ctx.deliver(s.id);
        },
        Number(process.env.AGENTBOOK_HERMES_SYNC_MS || 2000),
      );
    },
    health: () => ({ enabled, connected: !!db, error: lastError }),
    runsIn,
    providerChanged: () => acp.reset(),
    // Its row on Add agents: found once its database is here.
    row: () =>
      db
        ? { ok: true, status: "Ready", detail: "Conversations come from its database as threads, and agentbook steers them through hermes acp." }
        : !enabled ? { ok: false, status: "Off", detail: "AGENTBOOK_HERMES=0 leaves it off." }
        : onPath(bin()) ? { ok: true, status: "Installed", detail: "Run hermes setup to choose your model provider. Conversations show here once you've used it." }
        : { ok: false, status: "Not found", detail: "Install Hermes Agent here. Once you've used it, it shows up as an agent." },
    start,
    send: (id, text, _files, opts) => send(id, text, opts?.command),
    // Over ACP only: `hermes chat --resume` takes what you write as a prompt.
    commands: { ready: (s) => (conv(s.id).source === "acp" ? true : "terminal"), list: (s) => listCommands(s) },
    // While its provider changes, and mid-turn but in an ACP turn of agentbook's, which takes what you write as a steer.
    holds: (id) => runtimeProviders.changing("hermes") || (!!posts.get(id)?.busy && !acpTurns.has(id)),
    // Over ACP only: a terminal session takes none from `hermes chat --resume`, and a channel's is its channel's.
    switches: {
      refuse: (s, what) => (what === "mode" && posts.get(s.id)?.source !== "acp" ? "agentbook switches the mode of a Hermes thread it started here only. Set this one's in Hermes." : null),
      mode: async (s, mode) => {
        if (acpTurns.has(s.id) || conv(s.id).busy) return "next";
        await inMode(await attach(s.id, newest(s.id)), newest(s.id), mode);
      },
    },
    answer: (id, e) => acp.answer(e),
    interrupt,
    read: async (id) => conv(id).digest,
    live: (s) => liveOf(posts.get(s.id)?.digest),
    summary: (s) => summaryOf(posts.get(s.id)?.digest, s),
    // Its MCP servers: agentbook's only, as its threads skip the ones its settings have (HERMES_ACP_SKIP_CONFIGURED_MCP).
    mcps: (id) => handedMcps(ctx, id),
    working: (id) => !!posts.get(id)?.busy,
    blocked: (s) => blocked(s.id),
    resumeCommand: (s) => (posts.get(s.id)?.source === "cron" ? null : `hermes --resume ${s.session_id}`),
    workers: { list: (id) => workers.get(id) || [], steps: async (id, worker) => workerSteps(id, worker) },
    workspace: hermesWorkspace({ agent: AGENT, home: HOME_DIR }),
    // Its cron jobs (`hermes cron`), a profile's its own.
    routines,
  };
}
