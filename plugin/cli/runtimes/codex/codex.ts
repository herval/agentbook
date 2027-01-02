// Codex sessions, through Codex's own app-server daemon: the threads `codex agents` and the Codex apps show.
// agentbook connects to the daemon's control socket (WebSocket over a unix socket, kit/ws.ts) and speaks its
// JSON-RPC (kit/rpc.ts, without the "jsonrpc" field, as Codex does).
//
// - A thread is a post on the Codex profile, keyed by thread id. agentbook lists recent threads, and
//   follows the ones loaded in the daemon: their status, every item (commands, edits, messages), the plan.
// - Writing on a post sends a turn (or steers the running one); writing on a post whose thread isn't
//   loaded resumes it first. Posting on the Codex wall starts a thread.
// - Each message agentbook sends goes with an id of its own (clientUserMessageId), which Codex gives back on the
//   userMessage item it makes of it: that's how the adapter knows its own messages from what someone typed in Codex,
//   and shows each once (echoes "self").
// - Sending on the side forks the thread (`thread/fork`) into a side thread of its own, which
//   goes on with what you sent while the thread works on.
// - Codex's approval requests (run a command, edit files, more access) become Allow/Deny prompts on the
//   post, and its questions become polls. Stop interrupts the running turn.
// - A model picked for a thread goes with its next turn (`turn/start` takes one, for that turn and the
//   ones after). Its models come from its live account catalog, with `model/list` as a fallback.
// - Its slash commands are the calls its app-server has for them (commands.ts).
//
// Threads that run in a standalone `codex` (not through the daemon) are listed, but their progress only
// shows when they're loaded in the daemon.
//
// A thread another agent's app opened to run its own conversation in stays off agentbook: it's on that agent's thread
// already (APPS). What calls agentbook's tools from there writes to that one (`hosted`, and the app's `runsIn`).
//
// Its routines are the ChatGPT app's Codex automations (automations.ts). The threads their runs start
// stay off the feed: they're on their routine, and open there.
//
// Its usage limits (limits.ts) are its ChatGPT plan's, what `/status` shows: `account/rateLimits/read`, when its
// profile asks, at most once a minute, or again once Codex says they moved (`account/rateLimits/updated`).

import { agentDirectory, agentEnvironment, currentAgentConfig } from "../../agent-context.ts";
import { textOf } from "../../../shared/text.ts";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { COMMITS, codexEdits, filesChanged, noteEdit, shaIn } from "../../changes.ts";
import { notePrs } from "../../../shared/prs.ts";
import { RUNTIMES } from "../../../shared/runtimes.ts";
import { codexFailed, codexWhy } from "../../../shared/whynot.ts";
import { cleanEnv } from "../../../lib/common.ts";
import { isOlder, runCommand } from "../../runtime-update.ts";
import { said } from "../../transcript.ts";
import { codexLimitsOf, limitsReader } from "../../limits.ts";
import { going as workerGoing, settle, stateOf } from "../../workers.ts";
import { connectWs } from "../kit/ws.ts";
import type { WsConnection } from "../kit/ws.ts";
import { createRpc } from "../kit/rpc.ts";
import type { RpcMessage } from "../kit/rpc.ts";
import { poll } from "../kit/poll.ts";
import { onPath, startFolder } from "../kit/spawn.ts";
import { blank as blankDigest, KEEP, liveOf, short, summaryOf } from "../kit/steps.ts";
import { noteWeb, webAsked } from "../../web-pages.ts";
import { countMcp, mcpKey, mcpSorted } from "../../../shared/mcps.ts";
import { addTokens, chargedAs, codexTokens, hourOf, sum, usedSince } from "../../../shared/tokens.ts";
import type { CodexUsage } from "../../../shared/tokens.ts";
import { beyond, NONE, plus, saidOf, tallyOf } from "../../../shared/tally.ts";
import type { Tally } from "../../../shared/tally.ts";
import type { Digest, Step } from "../kit/steps.ts";
import type { CodexFileChange } from "../../../shared/diff.ts";
import { codexRoutines } from "./automations.ts";
import { codexHome, createModelReader } from "./models.ts";
import { createCodexLogs } from "../../log-tokens.ts";
import { createCommands } from "./commands.ts";
import { createCodexGoals } from "./goal.ts";
import { AppError } from "../../../shared/mcp-app-resource.ts";
import { commandKeeps, type Keeps } from "./keeps.ts";
import { codexApps, mcpToolApproval } from "./mcp-apps.ts";
import { equip, modeSettings, offerTools, turnModeSettings } from "./tools.ts";
import { cwdOf, errorOf, failed, heartbeatOf, iso, ownTurns, PLAN, serverIn, settingsOf, stepOf, toolOf, unwrap } from "./items.ts";
import type { CodexConfigRead, CodexInput, CodexItem, CodexItemEntry, CodexList, CodexMcpStatus, CodexModel, CodexSettings, CodexSkill, CodexThread, CodexThreadReply, CodexTurn } from "./items.ts";
import type { AnswerEvent, McpServerSeen, McpState, OutboxEvent, PermissionEvent, Session } from "../../../shared/types.ts";
import type { Worker } from "../../workers.ts";
import type { Hosted, PastSession, Runtime, RuntimeContext, RuntimeId, SideRequest, StartRequest } from "../runtime.ts";

const DAYS = Number(process.env.AGENTBOOK_CODEX_DAYS || 14);
// How many pages of 100 threads the welcome card's list reads, at most.
const PAST_PAGES = 30;
const HOST = os.hostname().split(".")[0];
// Headless `codex exec` runs stay off agentbook, like `claude -p` (AGENTBOOK_CODEX_EXEC=1 shows them).
const SOURCES = new Set(["cli", "vscode", "appServer", ...(process.env.AGENTBOOK_CODEX_EXEC === "1" ? ["exec"] : [])]);
const QUIET_S = Number(process.env.AGENTBOOK_CODEX_QUIET_S || 3600); // an idle thread untouched this long is over
const CALL_MS = 30e3;

// Agents whose app can run its conversations in Codex, by the name it gives Codex, which is the thread's originator:
// Hermes with `openai_runtime: codex_app_server`, OpenClaw's Codex plugin with `appServer.homeScope: "user"`.
const APPS = new Map<string, RuntimeId>([["hermes", "hermes"], ["openclaw", "openclaw"]]);

const userFacing = (t: CodexThread) => (typeof t.source === "string" ? SOURCES.has(t.source) : !!t.source?.custom) && !t.ephemeral && t.threadSource !== "automation" && !APPS.has(t.originator);

// A thread's digest: its steps and stats (kit/steps.ts), and what's already counted in them (`noted`, by id): your
// messages, how long each turn took, and the items in its edits and commits.
interface CodexDigest extends Digest {
  byId: Map<string, Step>;
  noted: Set<string>;
}
const blank = (): CodexDigest => Object.assign(blankDigest(), { noted: new Set<string>() });
// A call Codex didn't answer, which it may another time, unlike one it refused.
const UNANSWERED = /didn't answer|Not connected|disconnected/;
// As much of what it hears of a thread as is kept until its history is read: that has the rest.
const HEARD = 2000;

// How long Stop waits for Codex to say which turn a message started.
const STARTING_MS = 10_000;
// How soon a round of its goal shows that was starting as the goal was held.
const ROUND_MS = 300;
// What agentbook keeps of a thread it follows: its folder, whether it's subscribed to its events, the turn it's running
// (how many turns it heard start or end, `turnsHeard`, and how many messages are on their way to start one, `starting`),
// the messages agentbook sent it (by their client ids), what it last said in this turn, its digest, when its history was
// last read (ms), what it runs with, its subagents as workers, its fileChange items' changes by item, and whether a
// compaction it started is running.
interface ThreadState {
  cwd: string;
  subscribed: boolean;
  turn: string | null;
  endedByPoll?: string;
  // Codex said the thread hit an error, and its turn's end, which says what error, is still to come.
  broke?: boolean;
  turnsHeard: number;
  starting: number;
  sent: Set<string>;
  lastSay: string | null;
  // The message it's writing now, as far as it got.
  saying?: { id: string; text: string } | null;
  digest: CodexDigest;
  // Whether its digest has the thread from its start: it began here, or its history was read since it's been followed
  // (catchUp). Until then, `before`: what the thread said it came to beyond that digest as it was followed, and `heard`:
  // what was folded into that digest as it happened, for the one its history makes.
  whole: boolean;
  before: Tally | null;
  heard: ((d: CodexDigest) => void)[];
  read: number;
  reading: Promise<void> | null;
  settings?: CodexSettings | null;
  workers?: Map<string, Worker>;
  changes?: Record<string, { path: string }[]>;
  compacting?: boolean;
}
// A request Codex is waiting on agentbook to answer (an approval, or its questions), by its key on the thread's
// prompt: the call to answer, the thread, and for questions, each prompt's question (`asks`: qid -> question id) and
// the answers so far.
interface Request {
  rpcId: RpcMessage["id"];
  method: string;
  post: string;
  params: Record<string, unknown> & { permissions?: unknown };
  asks?: Map<string, string>;
  answers?: Record<string, { answers: string[] }>;
}

export function createCodex(): Runtime {
  const config = currentAgentConfig();
  const AGENT = config?.id || "codex";
  const NAME = config?.name || "Codex";
  const SOCK = (!config && process.env.AGENTBOOK_CODEX_SOCK) || path.join(agentDirectory("codex"), "app-server-control", "app-server-control.sock");
  let ctx: RuntimeContext = null;
  const log = (line: string) => ctx?.log(line);
  const threads = new Map<string, ThreadState>();
  const requests = new Map<string, Request>(); // request key (on the question) -> what it answers
  let conn: WsConnection | null = null;
  let ready: Promise<WsConnection> | null = null;
  const enabled = process.env.AGENTBOOK_CODEX !== "0";
  const bin = () => process.env.AGENTBOOK_CODEX_BIN || "codex";
  // There was no codex command to start its daemon with. Looked for again at each sync, so one installed since is found.
  let missing = false;
  const isMissing = () => (missing &&= !onPath(bin()));
  let retry = 2000;
  let lastError = null;
  let version = null; // its daemon's, from initialize

  /* ---------- connection ---------- */

  const rpc = createRpc({
    name: NAME,
    lite: true,
    send: (json) => void conn?.send(json),
    errorText: (message) => message || "Codex error",
    onMessage: (m) => {
      if (m.id != null) return onRequest(m).catch((e) => log(`codex request ${m.method}: ${e.message}`));
      try {
        onNotification(m.method, m.params || {});
      } catch (e) {
        log(`codex ${m.method}: ${e.message}`);
      }
    },
  });
  const call = <T = unknown>(method: string, params?: unknown): Promise<T> => (conn ? rpc.call<T>(method, params, CALL_MS) : Promise.reject(new Error("Not connected to Codex")));
  const readConfig = async () => (await call<CodexConfigRead>("config/read", { includeLayers: false }))?.config || {};
  const modelReader = createModelReader({
    call: () => call<CodexList<CodexModel>>("model/list", {}),
    version: () => version,
    usesOpenai: async () => {
      const c = await readConfig();
      return !c.model_provider || c.model_provider === "openai";
    },
    configured: async () => {
      const c = await readConfig();
      return { model: c.model || null, effort: c.model_reasoning_effort || null };
    },
  });

  function startDaemon() {
    return new Promise<void>((resolve) =>
      execFile(bin(), ["app-server", "daemon", "start"], { timeout: 30000, env: agentEnvironment() }, (err: NodeJS.ErrnoException) => {
        if (err?.code === "ENOENT") {
          missing = true;
          log("codex: not installed");
        } else if (err) log(`codex: couldn't start its daemon: ${err.message}`);
        resolve();
      }),
    );
  }

  function connect(): Promise<WsConnection> {
    if (!enabled || isMissing()) return Promise.reject(new Error("Codex isn't installed here."));
    ready ||= (async () => {
      if (!fs.existsSync(SOCK)) await startDaemon();
      if (missing) throw new Error("Codex isn't installed here.");
      conn = await connectWs(SOCK, { onMessage: (text) => rpc.line(text), onClose });
      // Its daemon's version is in the user agent it answers with: "agentbook/0.160.0 (Mac OS …)".
      const hi = await call<{ userAgent?: string }>("initialize", { clientInfo: { name: "agentbook", title: "agentbook", version: "2.0" } });
      version = /^[^/\s]+\/(\d[\w.-]*)/.exec(hi?.userAgent || "")?.[1] || version;
      rpc.notify("initialized", {});
      retry = 2000;
      lastError = null;
      log("codex: connected");
      loadModels().catch(() => {});
      offerTools(ctx, call).catch((e) => log(`codex: couldn't give its threads agentbook's tools: ${e.message}`));
      return conn;
    })().catch((e) => {
      ready = null;
      conn = null;
      lastError = e.message;
      throw e;
    });
    return ready;
  }

  function onClose() {
    conn = null;
    ready = null;
    rpc.fail(new Error("Codex disconnected"));
    for (const th of threads.values()) Object.assign(th, { subscribed: false });
    log("codex: disconnected");
    setTimeout(() => sync().catch(() => {}), (retry = Math.min(retry * 2, 60000)));
  }

  /* ---------- threads and posts ---------- */

  const post = (id: string) => ctx.state.sessions[id];
  const changed = (id: string) => void ctx.emit({ e: "changed", thread: id });
  // Keep the post's summary (title, model, plan, stats) in the log, like Claude's.
  const snapshot = (id: string) => void (post(id) && ctx.emit({ e: "changed", thread: id, save: true }));
  const say = (id: string, text: string) => void ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text });

  const spawnedBy = new Map<string, string>(); // a spawned agent's thread id -> the thread that spawned it
  const agentModels = new Map<string, string>(); // a spawned agent's thread id -> its model, where Codex says it
  // The post a thread's calls to agentbook's tools write to: its own, or, for an agent a thread spawned (no post of
  // its own), the post of the thread that spawned it, as a Claude subagent's write to its session's. A call means
  // it's running, so a post agentbook took for over (a codex CLI thread that went quiet) is back.
  function postOf(id: string) {
    for (let at = id, hops = 0; at && hops < 10; at = spawnedBy.get(at), hops++)
      if (post(at)) {
        revive(at);
        return at;
      }
    return id;
  }
  // The conversation another agent's app runs in this thread, or null for a thread of Codex's own. Codex is asked once
  // for each: who opened a thread, and its first message, never change.
  const hosting = new Map<string, Hosted | null>();
  async function hosted(id: string): Promise<Hosted | null> {
    if (!hosting.has(id)) {
      const t = (await call<CodexThreadReply>("thread/read", { threadId: id }).catch(() => null))?.thread;
      if (!t) return null;
      const app = APPS.get(t.originator);
      const h = app ? { app, id, cwd: cwdOf(t), prompt: t.preview || "", at: t.createdAt || 0 } : null;
      if (h && !h.prompt) return h;
      hosting.set(id, h);
    }
    return hosting.get(id);
  }
  const thread = (id: string) => {
    if (!threads.has(id)) threads.set(id, { cwd: "", subscribed: false, turn: null, turnsHeard: 0, starting: 0, sent: new Set(), lastSay: null, digest: blank(), whole: false, before: null, heard: [], read: 0, reading: null });
    return threads.get(id);
  };

  /* ---------- the agents a thread spawns ---------- */

  // A thread's agent can spawn agents (spawnAgent), which run as threads of their own and stay off agentbook: each is
  // a worker (workers.ts) of the thread that spawned it. The spawn, and its calls after it (wait, closeAgent…), say
  // how each is going (agentsStates); so do its activity items (subAgentActivity).
  const AGENT_STATES = { interacted: "running" };
  function worker(id: string, child: string, { title, at }: { title: unknown; at: string }) {
    const th = thread(id);
    th.workers ||= new Map();
    if (!th.workers.has(child)) {
      th.workers.set(child, { id: child, title: short(String(title || "A subagent").split("\n")[0], 120), state: "running", started: at, ended: null, error: null, step: null, n: 0 });
      spawnedBy.set(child, id);
      if (th.workers.size > 200) th.workers.delete(th.workers.keys().next().value);
    }
    return th.workers.get(child);
  }
  function noteAgents(id: string, item, at: string) {
    if (item.type === "subAgentActivity" && item.agentThreadId) {
      const w = item.kind === "started" ? worker(id, item.agentThreadId, { title: item.agentPath, at }) : thread(id).workers?.get(item.agentThreadId);
      // Its task name, which its parent's collaboration tools take, as well as its id.
      if (w && item.agentPath && !w.agent) w.agent = String(item.agentPath);
      if (w) settle(w, stateOf(item.kind) || AGENT_STATES[item.kind], at);
      return;
    }
    if (item.type !== "collabAgentToolCall") return;
    for (const child of item.receiverThreadIds || []) {
      const w = item.tool === "spawnAgent" ? worker(id, child, { title: item.prompt, at }) : thread(id).workers?.get(child);
      const st = item.agentsStates?.[child];
      if (!w || !st) continue;
      // Closed: one still going was stopped; one that had finished stays as it ended.
      if (st.status === "shutdown") {
        if (workerGoing(w)) settle(w, "stopped", at);
      } else settle(w, stateOf(st.status), at, st.status === "errored" && st.message ? short(st.message, 300) : null);
    }
  }
  // Stopping one: Codex interrupts the turn its thread is on, as Stop does any thread's. The thread that spawned it
  // goes on, and hears from agentbook-cli who stopped it.
  async function stopWorker(id: string, child: string) {
    const w = threads.get(id)?.workers?.get(child);
    if (!w || !workerGoing(w)) return { error: "It isn't running anymore." };
    const t = (await call<CodexThreadReply>("thread/read", { threadId: child, includeTurns: true }).catch(() => null))?.thread;
    const turn = [...(t?.turns || [])].reverse().find((x) => stateOf(x.status) === "running");
    if (!turn) return { error: t ? "Codex says it isn't working on anything right now." : "Codex has no thread for it." };
    const failed = await call("turn/interrupt", { threadId: child, turnId: turn.id }).then(
      () => null,
      (e) => e.message,
    );
    if (failed) return { error: `Codex couldn't stop it: ${failed}` };
    settle(w, "stopped", new Date().toISOString());
    changed(id);
    return { title: w.title, now: true };
  }
  // The tokens a thread used, by the hour and the model (shared/tokens.ts): Codex says a running total, of the thread
  // and of each agent it spawned (`of`), so what's new since the last one it said counts. They go on from what was
  // kept before agentbook-cli restarted.
  function noteTokens(id: string, of: string, u: { total?: CodexUsage; last?: CodexUsage } | null | undefined, busy: boolean): void {
    if (!u?.total || !u.last) return;
    const { digest: d, settings } = thread(id);
    if (!d.spent) {
      const kept = structuredClone(ctx.spent?.(id));
      d.spent = kept?.hours || {};
      d.totals = kept?.totals || {};
    }
    const [total, last] = [codexTokens(u.total), codexTokens(u.last)];
    const used = usedSince(d.totals[of], total, last, busy);
    d.totals[of] = total;
    const model = (of !== id && agentModels.get(of)) || d.model;
    if (used && model) addTokens(d.spent, hourOf(Date.now()), chargedAs(model, sum(last) - last[1], !!settings?.fast), used);
  }
  // What a thread used before that, in Codex's own logs.
  const logs = createCodexLogs(codexHome, (id) => !!post(id));
  // A spawned agent's own events, when Codex sends them: the step it's on.
  function agentEvent(id: string, child: string, method: string, p) {
    if (method === "thread/tokenUsage/updated") return noteTokens(id, child, p.tokenUsage, true);
    if (method === "thread/settings/updated" && p.threadSettings?.model) return void agentModels.set(child, p.threadSettings.model);
    const w = thread(id).workers?.get(child);
    const title = method === "item/started" && w && stepOf(p.item, thread(id).cwd);
    if (!title) return;
    w.step = { title, at: p.startedAtMs ? new Date(p.startedAtMs).toISOString() : new Date().toISOString() };
    w.n = (w.n || 0) + 1;
    changed(id);
  }
  // Its workers, each with its last step while it's going.
  const workersOf = (id: string): Worker[] => [...(threads.get(id)?.workers?.values() || [])].map((w) => (workerGoing(w) ? { ...w } : { ...w, step: null }));
  // A worker's steps, from its own thread (thread/read): read when you open it on its thread's page. What it said, and
  // each item it ran, at its turn's times (Codex gives an item none of its own). Its latest WORKER_STEPS.
  const WORKER_STEPS = 40;
  async function workerStepsOf(id: string, child: string) {
    const w = threads.get(id)?.workers?.get(child);
    if (!w) return null;
    const t = (await call<CodexThreadReply>("thread/read", { threadId: child, includeTurns: true }))?.thread;
    const cwd = (t && cwdOf(t)) || thread(id).cwd;
    const steps = [];
    for (const turn of t?.turns || []) {
      const at = iso(turn.startedAt) || w.started;
      const end = iso(turn.completedAt);
      for (const item of turn.items || []) {
        if (item.type === "agentMessage") {
          if (item.text?.trim()) steps.push({ id: item.id, kind: "say", at: end || at, text: said(item.text) });
          continue;
        }
        const title = stepOf(item, cwd);
        if (!title) continue;
        const over = item.status ? item.status !== "inProgress" : !!end;
        steps.push({ id: item.id, kind: "tool", tool: toolOf(item), at, title, ...serverIn(item), ...(over ? { done: end || at } : {}), ...(over && failed(item) ? { error: errorOf(item) } : {}) });
      }
    }
    const n = steps.filter((x) => x.kind === "tool").length;
    if (n > (w.n || 0)) w.n = n;
    return { steps: steps.slice(-WORKER_STEPS), n };
  }

  // A thread nothing has happened in yet (a new one opened in Codex, nothing sent): no first message, no name,
  // no turns, not running. It gets its post at its first turn, as a Claude session in a terminal gets its thread
  // at its first prompt, so opening Codex and leaving leaves nothing behind. Until then it's held here.
  const untried = (t: CodexThread) => !String(t.preview || "").trim() && !t.name && !(t.turns || []).length && t.status?.type !== "active";
  const held = new Map<string, CodexThread>(); // thread id -> the thread, as Codex last said it
  const siding = new Map<string, number>(); // thread id -> side threads being forked from it (side)

  // Make sure a thread has a post, or hold it if nothing has happened in it yet (null), or nothing since where its
  // person said the past starts: a thread still loaded in Codex stays off until it's used again. `lid`: the launch it
  // answers, so the post takes over its placeholder; `active`: something is happening in it.
  function ensurePost(t: CodexThread, { lid, active = false }: { lid?: string; active?: boolean } = {}): Session | null {
    const th = thread(t.id);
    th.cwd = cwdOf(t) || th.cwd;
    if (t.model) th.digest.model = t.model;
    if (t.name) th.digest.ai_title = short(t.name, 120);
    const known = post(t.id);
    if (known && !lid) return known;
    if (!known && !lid && !active && (untried(t) || t.updatedAt < (ctx.historyFrom?.() || 0) / 1000 || ctx.pastOut?.("codex", th.cwd, t.updatedAt * 1000))) {
      held.set(t.id, t);
      return null;
    }
    held.delete(t.id);
    const g = ctx.gitInfo(th.cwd);
    ctx.emit({
      e: "thread",
      thread: t.id,
      agent: AGENT,
      agent_name: NAME,
      kind: "codex",
      cwd: th.cwd,
      root: g.root,
      repo: g.repo,
      branch: t.gitInfo?.branch || g.branch,
      host: HOST,
      launch: lid,
      started: iso(t.createdAt) || undefined,
      updated: iso(t.updatedAt) || undefined,
      prompt: t.preview ? short(t.preview, 2000) : undefined,
    });
    snapshot(t.id);
    return post(t.id) || null;
  }

  // A post that ended comes back when its thread does: the same hello it had (the core fills it in).
  function revive(id: string) {
    if (post(id)?.state === "done") ctx.emit({ e: "thread", thread: id, agent: AGENT, agent_name: NAME, kind: "codex" });
  }

  // How a thread is, as Codex says it: running (and waiting on you, for an approval or an answer), idle, or gone.
  function setStatus(id: string, status: CodexThread["status"]) {
    const s = post(id);
    if (!s || !status) return;
    if (status.type === "active") {
      const flags = status.activeFlags || [];
      const st = flags.length ? "waiting" : "working";
      const text = flags.includes("waitingOnApproval") ? "Waiting for your approval" : flags.includes("waitingOnUserInput") ? "Waiting for your answer" : undefined;
      ctx.emit({ e: "turn.start", thread: id });
      // Within its turn: waiting on you, or working again.
      if (post(id).state !== st) ctx.emit({ e: "fact", op: { t: "session.status", post: id, state: st, text } });
    } else if (status.type === "idle") {
      if (goals.between(id)) return; // the next round is about to start (goal.ts)
      revive(id);
      // A poll or reconnect can recover a missed completion. Retire the
      // old ID before releasing the queue, never a still-unannounced turn.
      const th = thread(id);
      if (s.busy) {
        th.endedByPoll = th.turn;
        th.turn = null;
        th.turnsHeard++;
        sayLast(id, th);
      }
      ctx.emit({ e: "turn.end", thread: id });
    } else if (status.type === "notLoaded" || status.type === "systemError") {
      ctx.emit({ e: "gone", thread: id, reason: status.type === "systemError" ? "Codex hit an error" : "Closed", rests: true });
    }
  }

  // A Codex that won't take agentbook's tools still runs the thread, without them.
  // `method`: one that loads a thread (thread/start, thread/resume, thread/fork).
  async function loading(method: string, params: Record<string, unknown>, extra: Record<string, unknown>) {
    try {
      return await call<CodexThreadReply>(method, { ...params, ...extra });
    } catch (e) {
      if (/didn't answer|Not connected/.test(e.message)) throw e; // it may have done it: don't do it twice
      log(`codex ${method} with agentbook's tools: ${e.message}; trying without them`);
      return await call<CodexThreadReply>(method, params);
    }
  }

  // Subscribe to a thread's events (loading it in the daemon if it isn't).
  async function follow(id: string) {
    await connect();
    const th = thread(id);
    if (th.subscribed) return th;
    const r = await loading("thread/resume", { threadId: id, excludeTurns: true, ...modeSettings(post(id)?.mode) }, equip(ctx, `codex:${id}`, th.cwd || post(id)?.cwd));
    // From here on: what it did before is in its history, read once there's something to say of it (read).
    const s = post(id);
    Object.assign(th, { subscribed: true, whole: false, heard: [], read: 0, before: s ? beyond(saidOf(s), tallyOf(th.digest)) : NONE });
    th.settings = settingsOf(r) || th.settings;
    // Subagents' threads stay off agentbook; their parent's post shows their work.
    if (r?.thread && userFacing(r.thread)) {
      ensurePost(r.thread);
      setStatus(id, r.thread.status);
    }
    return th;
  }

  // Recent threads, and every thread the daemon has loaded. Runs at start and every 15 seconds.
  let syncing: Promise<void> | null = null;
  // A live change between thread/list and thread/loaded/list supersedes
  // the snapshot. Replaying an older idle status would end a new turn.
  let changedDuringPoll: Set<string> | null = null;
  function sync() {
    syncing ||= (async () => {
      await connect();
      // Codex is an agent here once its daemon answers, before it has a thread, so there's one to start a thread with.
      const a = ctx.state.agents[AGENT];
      if (!a || (version && a.version !== version)) ctx.emit({ e: "agent", agent: AGENT, name: a?.name || NAME, kind: a?.kind || "codex", ...(version ? { version } : {}) });
      if (!modelReader.get().list.length) loadModels().catch(() => {});
      const since = (ctx.pastSince ? ctx.pastSince("codex", DAYS) : Math.max(Date.now() - DAYS * 86400e3, ctx.historyFrom?.() || 0)) / 1000;
      changedDuringPoll = new Set();
      const list = await call<CodexList<CodexThread>>("thread/list", { limit: 50, sortKey: "updated_at", sourceKinds: [...SOURCES] });
      const loaded = new Set((await call<CodexList<string>>("thread/loaded/list", {}))?.data || []);
      for (const t of list?.data || []) {
        if (!userFacing(t) || changedDuringPoll.has(t.id)) continue;
        const isLoaded = loaded.has(t.id);
        if (!post(t.id) && !isLoaded && t.updatedAt < since) continue;
        const fresh = !post(t.id);
        if (!ensurePost(t)) continue;
        if (!isLoaded) {
          // Not in the daemon. A thread updated in the last few minutes is probably open in a standalone codex.
          const recent = Date.now() / 1000 - t.updatedAt < 180;
          if (!recent) ctx.emit({ e: "gone", thread: t.id, reason: "Closed", ended: iso(t.updatedAt), rests: true });
          else if (fresh) ctx.emit({ e: "fact", op: { t: "session.status", post: t.id, state: "idle", text: "Open in another Codex window" } });
        } else if (t.status?.type === "idle" && Date.now() / 1000 - t.updatedAt > QUIET_S) {
          // Loaded in the daemon, but untouched for an hour: it's over until you write to it, or it's used again.
          ctx.emit({ e: "gone", thread: t.id, reason: "Quiet", ended: iso(t.updatedAt), rests: true });
        } else setStatus(t.id, t.status);
        if (t.name && thread(t.id).digest.ai_title !== short(t.name, 120)) {
          thread(t.id).digest.ai_title = short(t.name, 120);
          snapshot(t.id);
        }
      }
      for (const id of loaded) if (!thread(id).subscribed) await follow(id).catch((e) => log(`codex follow ${id}: ${e.message}`));
      for (const s of Object.values(ctx.state.sessions)) if (s.agent === AGENT && ctx.pending(s.id).length) ctx.deliver(s.id);
    })().finally(() => {
      changedDuringPoll = null;
      syncing = null;
    });
    return syncing;
  }

  // Its threads from before, for the welcome card (plugin/cli/history.ts): every one Codex lists, newest first, a
  // page at a time. Those picked come in as the sync brings in its recent ones: a thread each, ended.
  const listed = new Map<string, CodexThread>();
  async function pastList(): Promise<PastSession[]> {
    if (!enabled || missing) return [];
    await connect();
    const out: PastSession[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < PAST_PAGES; page++) {
      const got = await call<CodexList<CodexThread>>("thread/list", { limit: 100, sortKey: "updated_at", sourceKinds: [...SOURCES], ...(cursor ? { cursor } : {}) });
      for (const t of got?.data || []) {
        if (!userFacing(t) || untried(t)) continue;
        listed.set(t.id, t);
        out.push({ id: t.id, at: t.updatedAt * 1000, cwd: cwdOf(t) || null });
      }
      cursor = got?.nextCursor || null;
      if (!cursor) break;
    }
    return out;
  }
  async function pastBring(ids: string[]) {
    const loaded = new Set((await call<CodexList<string>>("thread/loaded/list", {}))?.data || []);
    for (const id of ids) {
      const t = listed.get(id);
      if (!t || post(id)) continue;
      if (!ensurePost(t, { active: true })) continue;
      if (!loaded.has(id)) ctx.emit({ e: "gone", thread: id, reason: "Closed", ended: iso(t.updatedAt), rests: true });
      await new Promise((r) => setImmediate(r));
    }
  }

  /* ---------- what Codex sends ---------- */

  function onNotification(method: string, p) {
    if (method === "account/rateLimits/updated") return void limits.stale();
    if (method === "account/updated") {
      return void loadModels().catch(() => {});
    }
    if (method === "skills/changed") return void commands.forget();
    if (method === "mcpServer/startupStatus/updated") {
      if (p.status === "failed") mcpFailed.set(p.name, p.error || (p.failureReason === "reauthenticationRequired" ? "It needs you to sign in again." : "It couldn't start."));
      else if (p.status === "ready") mcpFailed.delete(p.name);
      mcpListed = null;
      return;
    }
    const id = p.threadId || p.thread?.id;
    if (method === "thread/started") {
      // A side thread's post is side()'s to make, under its own name: the fork starts with the thread's, and a thread
      // keeps the first name it's given (the store's session.snapshot).
      if (userFacing(p.thread) && !siding.has(p.thread?.forkedFromId)) ensurePost(p.thread);
      // An agent a thread spawned: its worker, by the name it was given.
      const spawn = p.thread?.source?.subAgent?.thread_spawn;
      if (spawn?.parent_thread_id && post(spawn.parent_thread_id)) {
        if (p.thread.model) agentModels.set(p.thread.id, p.thread.model);
        worker(spawn.parent_thread_id, p.thread.id, { title: spawn.agent_nickname || spawn.agent_role, at: iso(p.thread.createdAt) || new Date().toISOString() });
        changed(spawn.parent_thread_id);
      }
      return;
    }
    if (id && spawnedBy.has(id) && !post(id)) return void agentEvent(spawnedBy.get(id), id, method, p);
    // A held thread's first turn makes its post; one closed before anything happened in it is let go.
    if (id && held.has(id) && !post(id)) {
      if (method === "turn/started" || method.startsWith("item/") || (method === "thread/status/changed" && p.status?.type === "active")) ensurePost(held.get(id), { active: true });
      else if (method === "thread/closed" || (method === "thread/status/changed" && p.status?.type === "notLoaded")) held.delete(id);
    }
    if (!id || !threads.has(id) || !post(id)) return;
    const th = thread(id);
    const d = th.digest;
    if (method === "thread/status/changed" || method === "thread/closed" || method === "turn/started" || method === "turn/completed") changedDuringPoll?.add(id);
    switch (method) {
      case "thread/status/changed":
        // Codex can announce idle just before turn/completed. Releasing
        // the queue here can steer a message into the finishing turn.
        // After reconnect, an active turn may have no known ID yet.
        if (p.status?.type === "idle" && post(id).busy) return;
        // An error too is announced before the turn/completed that says what it was. Ending the thread here would lose
        // why it stopped, which its fallbacks and Needs you go by. (If that never comes, the next sync ends it.)
        if (p.status?.type === "systemError" && post(id).busy) {
          th.broke = true;
          return;
        }
        return setStatus(id, p.status);
      case "thread/name/updated":
        d.ai_title = p.threadName ? short(p.threadName, 120) : d.ai_title;
        return snapshot(id);
      case "thread/closed":
        th.subscribed = false;
        if (th.whole) th.read = Date.now(); // it has all of it until now
        return setStatus(id, { type: "notLoaded" });
      case "turn/started":
        th.turn = p.turn?.id || null;
        th.broke = false;
        th.turnsHeard++;
        th.lastSay = th.saying = null;
        goals.started(id);
        ctx.emit({ e: "turn.start", thread: id });
        return changed(id);
      case "thread/goal/updated":
        return goals.heard(id, p.goal);
      case "thread/goal/cleared":
        return goals.cleared(id);
      case "turn/completed": {
        worked(d, p.turn);
        hear(th, (into) => worked(into, p.turn));
        // A late completion must not end the next turn or take its reply.
        const finished = p.turn?.id;
        if (finished && (finished === th.endedByPoll || (th.turn && finished !== th.turn))) return snapshot(id);
        th.turn = null;
        th.turnsHeard++;
        const error = p.turn?.error?.message;
        const failed = error ? codexFailed(error) : null;
        const closing = th.saying?.text.trim() ? th.saying.text : th.lastSay;
        if (error) say(id, `Stopped: ${codexWhy(error, ctx.machine)}`);
        else sayLast(id, th);
        th.lastSay = th.saying = null;
        const cut = !!error || !!th.broke || p.turn?.status === "interrupted";
        const text = failed ? short(codexWhy(error, ctx.machine), 200) : p.turn?.status === "interrupted" ? "Stopped" : "Finished, waiting for your next message";
        // A round of its goal, with another to follow, isn't its turn over (goal.ts).
        goals.over(id, closing, { cut, end: () => void (post(id)?.busy && !th.turn && ctx.emit({ e: "turn.end", thread: id, text, ...(failed ? { failed } : {}) })) });
        if (th.broke) setStatus(id, { type: "systemError" });
        th.broke = false;
        return snapshot(id);
      }
      case "turn/plan/updated":
        d.plan = (p.plan || []).map((x) => ({ text: short(x.step, 120), now: short(x.step, 120), status: PLAN[x.status] || "pending" }));
        return changed(id);
      case "thread/tokenUsage/updated":
        d.context = Number(p.tokenUsage?.last?.inputTokens) || d.context;
        return noteTokens(id, id, p.tokenUsage, !!th.turn || !!post(id).busy);
      case "thread/settings/updated":
        if (p.threadSettings) th.settings = settingsOf({ ...p.threadSettings, sandbox: p.threadSettings.sandboxPolicy, reasoningEffort: p.threadSettings.effort });
        if (!p.threadSettings?.model || p.threadSettings.model === d.model) return;
        d.model = p.threadSettings.model;
        return snapshot(id);
      // Deprecated for the contextCompaction item, which a Codex that sends both sends too: whichever comes first.
      case "thread/compacted":
        return commands.compacted(id, th);
      // What it's writing, a few letters at a time.
      case "item/agentMessage/delta":
        if (th.saying?.id !== p.itemId) th.saying = { id: p.itemId, text: "" };
        th.saying.text += p.delta || "";
        if (!th.saying.text.trim()) return;
        saying(d, p.itemId, new Date().toISOString(), th.saying.text);
        return changed(id);
      case "item/started":
        take(id, p.item, p.startedAtMs, false);
        return changed(id);
      case "item/completed":
        take(id, p.item, p.completedAtMs, true);
        return changed(id);
    }
  }

  // What it said last in a turn that's over, which is its reply: one it was still writing as it was stopped, as far as
  // it got.
  function sayLast(id: string, th: ThreadState) {
    const text = th.saying?.text.trim() ? th.saying.text : th.lastSay;
    if (text) say(id, text);
    th.lastSay = th.saying = null;
  }
  // A step of what it says: one it's still writing grows.
  function saying(d: CodexDigest, itemId: string, at: string, text: string) {
    const step = d.byId.get(itemId);
    if (step) return void (step.text = said(text));
    const now: Step = { id: itemId, turn: d.turn, at, kind: "say", text: said(text) };
    d.steps.push(now);
    d.byId.set(itemId, now);
  }

  // How long a turn took, once.
  function worked(d: CodexDigest, turn: CodexTurn | null | undefined) {
    if (!turn?.durationMs || d.noted.has(turn.id)) return;
    d.noted.add(turn.id);
    d.worked += Number(turn.durationMs) || 0;
  }
  // What it heard of a thread whose history isn't read yet, to go in that too.
  function hear(th: ThreadState, fold: (d: CodexDigest) => void) {
    if (th.whole) return;
    th.heard.push(fold);
    if (th.heard.length > HEARD) th.heard.splice(0, HEARD / 2);
  }

  // Fold an item into a thread's steps, once however often it's said: as it happens (mirroring what someone typed
  // elsewhere), or into a digest of its history (`into`).
  function take(id: string, item: CodexItem, ms: number, completed: boolean, into?: CodexDigest) {
    const th = thread(id);
    const live = !into;
    const d = into || th.digest;
    const at = ms ? new Date(ms).toISOString() : new Date().toISOString();
    if (live) hear(th, (into) => take(id, item, Date.parse(at), completed, into));
    if (item.type === "userMessage") {
      if (completed || d.noted.has(item.id)) return;
      d.noted.add(item.id);
      d.turn++;
      // What agentbook sent comes back with the id it was sent with: it's on the thread already.
      if (live && !(item.clientId && th.sent.has(item.clientId as string))) {
        const text = textOf(item.content);
        // A heartbeat's prompt isn't you writing: its runs are on its routine.
        if (text && !heartbeatOf(text)) ctx.emit({ e: "message", thread: id, from: "human", via: "terminal", text });
      }
      return;
    }
    // What it says, and what a review it ran found (its findings, which end the review's turn as its reply).
    if (item.type === "agentMessage" || item.type === "exitedReviewMode") {
      const text = (item.type === "agentMessage" ? item.text : item.review) as string;
      if (!completed || !text?.trim()) return;
      saying(d, item.id, at, text);
      if (live) th.lastSay = text;
      if (live && th.saying?.id === item.id) th.saying = null;
    } else {
      if (item.type === "contextCompaction" && completed && live) commands.compacted(id, th);
      if (live) noteAgents(id, item, at);
      const title = stepOf(item, th.cwd);
      if (!title) return;
      let step = d.byId.get(item.id);
      if (!step) {
        step = { id: item.id, turn: d.turn, at, kind: "tool", tool: toolOf(item), title, ...serverIn(item) };
        d.steps.push(step);
        d.byId.set(item.id, step);
        d.tools++;
        if (item.type === "mcpToolCall") countMcp((d.mcp_uses ||= {}), `mcp__${mcpKey(item.server)}__${item.tool}`, item.arguments);
      } else step.title = title;
      if (item.type === "fileChange" && (live || item.status === "inProgress")) th.changes = { ...(th.changes || {}), [item.id]: item.changes as { path: string }[] };
      const call = item.type === "mcpToolCall" && { turn: d.turn, n: d.tools, tool: toolOf(item), input: item.arguments };
      if (call && !completed) webAsked(d, call);
      if (completed) {
        step.done = at;
        if (call) noteWeb(d, { ...call, text: textOf((item.result as { content?: unknown } | null)?.content) || (item.error as { message?: string } | null)?.message });
        if (failed(item)) {
          if (!step.error) d.errors++;
          step.error = errorOf(item);
        } else if (!d.noted.has(item.id)) {
          if (item.type === "mcpToolCall") {
            const app = apps.remember(id, item);
            if (app) step.mcpApp = app;
          }
          // What it changed, once: from a file change's diffs, and the commits a command made.
          d.noted.add(item.id);
          if (item.type === "fileChange") for (const e of codexEdits(item as CodexFileChange, th.cwd)) noteEdit(d, step, { ...e, at }, th.cwd);
          if (item.type === "commandExecution" && COMMITS.test(unwrap(item.command))) d.commits.push({ step: step.id, turn: step.turn, from: step.at, to: at, sha: shaIn(item.aggregatedOutput) });
          if (item.type === "commandExecution") notePrs(d.prs, unwrap(item.command), item.aggregatedOutput as string, at);
        }
      }
    }
    if (d.steps.length > KEEP) for (const s of d.steps.splice(0, d.steps.length - KEEP)) d.byId.delete(s.id);
  }

  /* ---------- approvals and questions ---------- */

  async function onRequest(m: RpcMessage) {
    const p = m.params || {};
    const id = (p.threadId || p.conversationId) as string;
    if (id && !post(id)) {
      const r = await call<CodexThreadReply>("thread/read", { threadId: id }).catch(() => null);
      if (r?.thread) ensurePost(r.thread, { active: true }); // it's asking something of a turn it's running
    }
    if (!id || !post(id)) return rpc.refuse(m.id, "agentbook doesn't know this thread");
    const key = `x${m.id}`;
    const ask = (q: { title: string; tool_name: string; detail: string; preview: string } & Keeps) => {
      requests.set(key, { rpcId: m.id, method: m.method, post: id, params: p });
      ctx.emit({ e: "ask", thread: id, kind: "permission", request_id: key, ...q });
    };
    const reason = p.reason as string;
    switch (m.method) {
      case "item/commandExecution/requestApproval":
      case "execCommandApproval": {
        const { always, session } = commandKeeps(p);
        const host = (p.networkApprovalContext as { host?: string } | null)?.host;
        return ask({ title: "Allow Shell?", tool_name: "Shell", detail: reason || (host ? `Codex wants to connect to ${host}.` : "Codex wants to run a command."), preview: unwrap(p.command), ...(always ? { always } : {}), ...(session ? { session } : {}) });
      }
      case "item/fileChange/requestApproval":
      case "applyPatchApproval": {
        const changes = p.fileChanges ? Object.keys(p.fileChanges as object) :(thread(id).changes?.[p.itemId as string] || []).map((c) => c.path);
        return ask({ title: "Allow edits?", tool_name: "Edit", detail: reason || "Codex wants to change files.", preview: changes.join("\n") });
      }
      case "item/permissions/requestApproval":
        return ask({ title: "Allow more access?", tool_name: "Permissions", detail: reason || "Codex wants more access for this turn.", preview: JSON.stringify(p.permissions, null, 2) });
      case "item/tool/requestUserInput": {
        const req: Request = { rpcId: m.id, method: m.method, post: id, params: p, asks: new Map(), answers: {} };
        requests.set(key, req);
        for (const q of (p.questions || []) as { id: string; question: string; header?: string; options?: { label: string; description?: string }[] }[]) {
          const op = ctx.emit({
            e: "ask",
            thread: id,
            kind: q.options?.length ? "choice" : "text",
            title: q.question,
            detail: q.header || "",
            options: (q.options || []).slice(0, 6).map((o) => ({ label: short(o.label, 80), detail: short(o.description, 140) || null })),
            key: `${key}:${q.id}`,
            blocks: true,
          });
          if (op) req.asks.set(op.qid, q.id);
        }
        if (!req.asks.size) rpc.reply(m.id, { answers: {} });
        return;
      }
      case "mcpServer/elicitation/request": {
        const approval = mcpToolApproval(p);
        return approval ? ask(approval) : rpc.reply(m.id, { action: "decline" });
      }
      default:
        return rpc.refuse(m.id, `agentbook can't handle ${m.method}`);
    }
  }

  // Allow (once, for this session or always) or Deny on one of Codex's approvals, in the words its method answers with.
  function answerPermission(e: PermissionEvent) {
    const r = requests.get(e.request_id);
    if (!r) return false;
    requests.delete(e.request_id);
    const yes = e.behavior === "allow";
    if (r.method === "execCommandApproval" || r.method === "applyPatchApproval") rpc.reply(r.rpcId, { decision: yes ? "approved" : "abort" });
    else if (r.method === "item/permissions/requestApproval") rpc.reply(r.rpcId, yes ? { permissions: r.params.permissions || {}, scope: "turn" } : { permissions: {} });
    else if (r.method === "mcpServer/elicitation/request") rpc.reply(r.rpcId, yes ? { action: "accept", content: {}, ...(e.always || e.session ? { _meta: { persist: e.always ? "always" : "session" } } : {}) } : { action: "decline" });
    else rpc.reply(r.rpcId, { decision: !yes ? "decline" : e.always ? commandKeeps(r.params).decision : e.session ? "acceptForSession" : "accept" });
    return true;
  }

  // An answer to one of Codex's questions. Once every question in its request is answered, reply.
  function answerInput(e: AnswerEvent) {
    for (const [key, r] of requests) {
      if (!r.asks?.has(e.question_id)) continue;
      r.answers[r.asks.get(e.question_id)] = { answers: e.skipped || e.value == null ? [] : [String(e.value)] };
      if (Object.keys(r.answers).length === r.asks.size) {
        requests.delete(key);
        rpc.reply(r.rpcId, { answers: r.answers });
      }
      return true;
    }
    return false;
  }
  // What answers a request Codex waits on: it goes to Codex even while a slash command waits for the turn to end, since
  // a turn waiting on it wouldn't end.
  const answersCodex = (e: OutboxEvent) => (e.type === "permission" && requests.has(e.request_id)) || (e.type === "answer" && [...requests.values()].some((r) => r.asks?.has(e.question_id)));

  /* ---------- what you send ---------- */

  // A call that starts a turn. Its reply says which turn, so a message or Stop can reach one Codex hasn't announced yet.
  // But the turn can be over by the time the reply is read, and it would then count as running for good, holding back
  // every command: what turn/started and turn/completed said while the call was out stands.
  async function startTurn(th: ThreadState, method: string, params: unknown) {
    const heard = th.turnsHeard;
    const r = await call<{ turn?: { id: string } }>(method, params);
    if (th.turnsHeard === heard) th.turn = r?.turn?.id || th.turn;
    return r;
  }

  // Send a message as a turn, or steer the turn that's running. A model, effort or mode picked for the post goes with
  // the next turn it starts (steering keeps the running turn's), and stays with the thread's later turns, as `effort`
  // does.
  // `also`: more input beside the text (a skill it's to use).
  async function sendTurn(id: string, text: string, opts: { effort?: string; also?: CodexInput[] } = {}) {
    const th = thread(id);
    th.starting++;
    try {
      return await sendNow(id, text, opts);
    } finally {
      th.starting--;
    }
  }
  async function sendNow(id: string, text: string, { effort, also = [] }: { effort?: string; also?: CodexInput[] }) {
    const th = await follow(id);
    const clientUserMessageId = `ab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    th.sent.add(clientUserMessageId);
    const input = [{ type: "text", text, text_elements: [] }, ...also];
    if (th.turn) {
      try {
        return await call("turn/steer", { threadId: id, expectedTurnId: th.turn, input, clientUserMessageId });
      } catch {}
    }
    const s = post(id);
    const model = s?.model_pick || undefined;
    const effortPick = s?.effort_pick || undefined;
    const modePick = s?.mode_pick || undefined;
    const r = await startTurn(th, "turn/start", { threadId: id, input, clientUserMessageId, model, effort: effort || effortPick, ...(modePick ? turnModeSettings(modePick, th.settings?.roots) : {}) });
    if (model) {
      th.digest.model = model;
      ctx.emit({ e: "fact", op: { t: "session.model", post: id, model: null } });
      snapshot(id);
    }
    if (effortPick) ctx.emit({ e: "fact", op: { t: "session.effort", post: id, pick: null, effort: effortPick } });
    if (modePick) ctx.emit({ e: "fact", op: { t: "session.mode", post: id, pick: null, mode: modePick } });
    return r;
  }

  /* ---------- its slash commands (commands.ts) ---------- */

  const goals = createCodexGoals({ ctx: () => ctx, call, follow, loaded: (id) => !!threads.get(id)?.subscribed });
  const commands = createCommands({
    ctx: () => ctx,
    goals,
    call,
    connect,
    follow,
    thread,
    startTurn,
    sendTurn,
    models: () => modelReader.get(),
    limits: () => limits(),
    adopt: (t) => ensurePost(t, { active: true }),
  });

  async function start({ cwd, prompt, shown = prompt, lid, model, effort, mode, dirs = [], goal }: StartRequest) {
    startFolder(cwd);
    await connect();
    // What it's told about agentbook stays with the thread, as its developer instructions.
    const context = await ctx.context({ launch: lid, cwd }).catch((e) => log(`codex context: ${e.message}`));
    // A thread in a group can write the group's folder too.
    const extra = equip(ctx, `launch:${lid}`, cwd);
    if (dirs.length) extra.config["sandbox_workspace_write.writable_roots"] = dirs;
    const r = await loading("thread/start", { cwd, model: model || undefined, ...modeSettings(mode) }, { ...extra, ...(context ? { developerInstructions: context } : {}) });
    const t = r.thread;
    const th = thread(t.id);
    Object.assign(th, { subscribed: true, whole: true });
    th.settings = settingsOf(r);
    ensurePost(t, { lid });
    ctx.emit({ e: "message", thread: t.id, from: "human", via: "dash", text: shown, resume: lid });
    await sendTurn(t.id, prompt, { effort });
    // Its rounds go on from this turn.
    if (goal) await goals.set(t.id, goal.text);
    return { id: t.id, model: th.settings?.model, effort: effort || th.settings?.effort };
  }

  // A side thread: the thread forked as it is, its copy going on with what you sent while the
  // thread works on, untouched. The copy works where the thread works, with agentbook's tools as itself (`launch:`
  // until its post is there, as a thread agentbook starts). Codex gives it the thread's name too: it's named after
  // what you sent, there and here.
  async function side({ id, cwd, prompt, shown = prompt, lid, model, effort, mode, modePick, dirs = [] }: SideRequest) {
    await connect();
    cwd = startFolder(cwd || thread(id).cwd || post(id)?.cwd || "");
    const extra = equip(ctx, `launch:${lid}`, cwd);
    if (dirs.length) extra.config["sandbox_workspace_write.writable_roots"] = dirs;
    siding.set(id, (siding.get(id) || 0) + 1);
    let t: CodexThread;
    try {
      const r = await loading("thread/fork", { threadId: id, cwd, excludeTurns: true, ...(model ? { model } : {}), ...modeSettings(modePick || mode) }, extra);
      const name = short(String(shown).split("\n")[0], 80) || "Side thread";
      t = { ...r.thread, name, preview: shown };
      const th = thread(t.id);
      Object.assign(th, { subscribed: true, whole: true });
      th.settings = settingsOf(r);
      await call("thread/name/set", { threadId: t.id, name }).catch((e) => log(`codex: couldn't name side thread ${t.id}: ${e.message}`));
      ensurePost(t, { lid });
    } finally {
      if (siding.get(id) > 1) siding.set(id, siding.get(id) - 1);
      else siding.delete(id);
    }
    ctx.emit({ e: "message", thread: t.id, from: "human", via: "dash", text: shown, resume: lid });
    await sendTurn(t.id, prompt, { effort });
    return { id: t.id };
  }

  async function interrupt(id: string) {
    const th = thread(id);
    // A message on its way to Codex, or still to be handed over: Stop is for the turn it starts, once Codex says which.
    for (const until = Date.now() + STARTING_MS; !th.turn && (th.starting || ctx.pending(id).length) && Date.now() < until; ) await new Promise((r) => setTimeout(r, 25));
    // Between two rounds of its goal, which is held by now (post.stop): there's none to stop, but one that was starting
    // already.
    for (const until = Date.now() + ROUND_MS; !th.turn && goals.between(id) && Date.now() < until; ) await new Promise((r) => setTimeout(r, 25));
    if (!th.turn && goals.rest(id)) return;
    let turnId = th.turn;
    // After a CLI restart, resume reports an active thread without replaying turn/started.
    // Ask for just the latest turn ID. A newer turn must never inherit this Stop.
    if (!turnId && post(id)?.busy) {
      const heard = th.turnsHeard;
      await connect();
      const latest = (await call<CodexList<CodexTurn>>("thread/turns/list", { threadId: id, limit: 1, sortDirection: "desc", itemsView: "notLoaded" })).data?.[0];
      if (th.turnsHeard !== heard || !post(id)?.busy) throw new Error("The Codex turn changed before Stop arrived.");
      if (latest?.status === "inProgress") turnId = latest.id;
    }
    if (!turnId) throw new Error("Codex has no active turn.");
    await call("turn/interrupt", { threadId: id, turnId });
  }

  /* ---------- its history ---------- */

  // A list of Codex's, a page at a time.
  async function* pages<T>(method: string, params: Record<string, unknown>): AsyncGenerator<T> {
    let cursor: string | null = null;
    do {
      const r: CodexList<T> = await call(method, { ...params, limit: 100, ...(cursor ? { cursor } : {}) });
      yield* r?.data || [];
      cursor = r?.nextCursor || null;
    } while (cursor);
  }
  // What Codex's history says a thread did, as a digest: its turns, then their items a page at a time, each at its own
  // times and with the id it's heard under. One Codex has no pages of (an older version's) comes whole, its items at their
  // turn's times and numbered. `each`: hears of every item too.
  async function fromHistory(id: string, each: (item: CodexItem, at: string) => void = () => {}): Promise<CodexDigest> {
    const s = post(id);
    const th = thread(id);
    th.cwd ||= s?.cwd || "";
    let d: CodexDigest;
    const put = (turn: CodexTurn, item: CodexItem, from?: number | null, to?: number | null) => {
      const start = from || (turn.startedAt || 0) * 1000;
      const end = to || (turn.completedAt || turn.startedAt || 0) * 1000;
      take(id, item, start, false, d);
      each(item, iso(start / 1000));
      if (item.status === "inProgress" && turn.status === "inProgress") return;
      take(id, item, end, true, d);
      each(item, iso(end / 1000));
    };
    try {
      d = blank();
      const turns = new Map<string, CodexTurn>();
      for await (const t of pages<CodexTurn>("thread/turns/list", { threadId: id, sortDirection: "asc", itemsView: "notLoaded" })) turns.set(t.id, t);
      const own = new Set<CodexTurn>(ownTurns([...turns.values()], s?.side_at));
      // One of a turn that began meanwhile is heard as it happens.
      for await (const x of pages<CodexItemEntry>("thread/items/list", { threadId: id })) if (own.has(turns.get(x.turnId))) put(turns.get(x.turnId), x.item, x.startedAtMs, x.completedAtMs);
      for (const t of own) worked(d, t);
    } catch (e) {
      if (UNANSWERED.test(e.message)) throw e;
      d = blank();
      const t = (await call<CodexThreadReply>("thread/read", { threadId: id, includeTurns: true }))?.thread;
      th.heard = []; // it's in there, under other ids
      for (const turn of ownTurns(t?.turns, s?.side_at) as CodexTurn[]) {
        for (const item of turn.items || []) put(turn, item);
        worked(d, turn);
      }
    }
    return Object.assign(d, { whole: true });
  }
  const counted = (id: string, d: CodexDigest) => void (post(id) && ctx.emit({ e: "counted", thread: id, tally: tallyOf(d), files: filesChanged(d.edits, post(id)) }));

  // A thread's digest made whole. agentbook hears of a thread only while it's subscribed to it, so what happened before
  // that, or as agentbook or Codex's daemon started again, is only in Codex's history.
  async function catchUp(id: string): Promise<void> {
    const th = thread(id);
    th.read = Date.now();
    let d: CodexDigest;
    try {
      d = await fromHistory(id, (item, at) => noteAgents(id, item, at));
    } catch (e) {
      log(`codex: couldn't read the history of ${id}: ${e.message}`);
      // Codex has none of it, and what it hears is all there is; or it didn't answer, and is asked again.
      if (th.subscribed && !UNANSWERED.test(e.message)) Object.assign(th, { whole: true, heard: [] });
      return;
    } finally {
      th.read = Date.now();
    }
    // What the history doesn't say goes on.
    const { model, ai_title, spent, totals, context, plan } = th.digest;
    Object.assign(d, { model, ai_title, spent, totals, context, plan });
    for (const fold of th.heard) fold(d);
    Object.assign(th, { digest: d, whole: true, before: null, heard: [] });
    counted(id, d);
    for (const w of [...(th.workers?.values() || [])].filter(workerGoing)) void stillGoing(id, w);
  }
  // An agent it spawned that its history leaves at work may have ended unheard: its own thread's latest turn says.
  async function stillGoing(id: string, w: Worker) {
    const turn = (await call<CodexList<CodexTurn>>("thread/turns/list", { threadId: w.id, limit: 1, sortDirection: "desc", itemsView: "notLoaded" }).catch(() => null))?.data?.[0];
    const state = stateOf(turn?.status);
    if (!state || state === "running" || !workerGoing(w)) return;
    settle(w, state, iso(turn.completedAt) || new Date().toISOString());
    changed(id);
  }

  // Every step of a thread. One it follows has them from its history and what it heard since; any other is read again,
  // at most every 10 seconds. Null while Codex can't say: a digest of only its latest would take the rest off its page.
  async function read(id: string) {
    const th = thread(id);
    if (conn && !(th.subscribed && th.whole) && Date.now() - th.read > 10000) th.reading ||= catchUp(id).finally(() => (th.reading = null));
    await th.reading;
    return th.whole ? th.digest : null;
  }

  // What a thread came to, by its history (counts.ts). There can be hundreds: one nobody follows isn't kept. False when
  // Codex can't be asked now.
  async function recount(id: string): Promise<boolean> {
    if (!(await connect().catch(() => null))) return false;
    const th = thread(id);
    try {
      const d = th.subscribed ? null : await fromHistory(id);
      if (d && !th.subscribed) counted(id, d);
      else if (!(await read(id))) return false; // it's followed: its own digest counts from there too
    } catch (e) {
      if (UNANSWERED.test(e.message)) return false;
      log(`codex: couldn't read the history of ${id}: ${e.message}`);
    }
    return true;
  }

  // A thread's MCP servers, as Codex has them (mcpServerStatus/list): for a thread loaded in its daemon, how each one
  // is in that thread; else what its settings have, each as its tools were listed (once a minute at most). One that
  // failed to start says why, as Codex said it (mcpServer/startupStatus/updated).
  const MCP_STATE: Record<string, McpState> = { connected: "on", authenticationRequired: "auth", failed: "failed", starting: "pending", notStarted: "pending", cancelled: "off", disabled: "off" };
  const mcpFailed = new Map<string, string>(); // server name -> why it last failed to start
  let mcpListed: { at: number; list: McpServerSeen[] } | null = null;
  function mcpOf(m: CodexMcpStatus): McpServerSeen {
    const tools = Object.keys(m.tools || {}).length;
    const why = m.toolsError || mcpFailed.get(m.name) || null;
    const state: McpState = m.runtimeStatus ? MCP_STATE[m.runtimeStatus] || "set" : m.authStatus === "notLoggedIn" ? "auth" : why ? "failed" : tools ? "on" : "set";
    return { name: m.name, key: mcpKey(m.name), tools: state === "on" ? tools : 0, state, ...(state === "failed" ? { error: short(why || "It couldn't connect.", 300) } : {}) };
  }
  async function mcps(id: string): Promise<McpServerSeen[] | null> {
    if (!enabled || missing) return null;
    await connect();
    const loaded = !!threads.get(id)?.subscribed;
    if (!loaded && mcpListed && Date.now() - mcpListed.at < 60e3) return mcpListed.list;
    const list = mcpSorted((await catalog(loaded ? id : null)).map(mcpOf));
    if (!loaded) mcpListed = { at: Date.now(), list };
    return list;
  }

  async function catalog(id: string | null, scope?: { serverName: string; environmentId?: string; connectorId?: string }) {
    const all: CodexMcpStatus[] = [];
    let cursor: string | null = null;
    do {
      const r = await call<CodexList<CodexMcpStatus>>("mcpServerStatus/list", { detail: "toolsAndAuthOnly", ...(id ? { threadId: id } : {}), ...scope, ...(cursor ? { cursor } : {}) });
      all.push(...(r?.data || []));
      cursor = r?.nextCursor || null;
    } while (cursor && all.length < 300);
    return all;
  }

  const apps = codexApps(call, async (id, scope) => {
    // A historical call can outlive the daemon's connection. Load the original thread only on Open.
    await follow(id);
    return catalog(id, scope);
  });

  // The skills Codex can use, for the newest thread's folder. Kept on the newest post when they change.
  async function skills() {
    const newest = Object.values(ctx.state.sessions).filter((s) => s.agent === AGENT && s.cwd).sort((a, b) => b.started.localeCompare(a.started))[0];
    if (!newest) return;
    const r = await call<CodexList<{ skills?: CodexSkill[] }>>("skills/list", { cwds: [newest.cwd] }).catch(() => null);
    const list = (r?.data || []).flatMap((e) => e.skills || []).filter((k) => k.enabled !== false);
    const out = list.map((k) => ({ name: k.name, description: short(k.shortDescription || k.description, 200), file: k.path || null }));
    if (out.length && JSON.stringify(newest.skills || null) !== JSON.stringify(out)) ctx.emit({ e: "fact", op: { t: "session.skills", post: newest.id, skills: out } });
  }

  let loadingModels: Promise<void> | null = null;
  function loadModels() {
    loadingModels ||= (async () => {
      try {
        // Account notifications can arrive before initialize has answered.
        await connect();
        await modelReader.read();
        if (!modelReader.get().list.length) throw new Error("Codex returned no models; retrying on the next sync");
        log(`codex: listed ${modelReader.get().list.length} models for daemon ${version || "unknown"}`);
      } catch (e) {
        log(`codex: couldn't refresh its models: ${e.message}`);
        throw e;
      }
    })().finally(() => (loadingModels = null));
    return loadingModels;
  }

  // How much of its ChatGPT plan's limits it has used (limits.ts).
  const limits = limitsReader(async () => {
    await connect();
    return { limits: [codexLimitsOf(await call("account/rateLimits/read", { excludeResetCreditDetails: true }))] };
  });

  // Its routines: the ChatGPT app's automations (automations.ts), a heartbeat's runs read from its thread.
  const routines = codexRoutines({
    read: async (threadId) => {
      await connect();
      return (await call<CodexThreadReply>("thread/read", { threadId, includeTurns: true }))?.thread || null;
    },
    post: (id) => post(id),
    log,
  });

  const digest = (s: Session) => threads.get(s.id)?.digest || null;

  // Its update (runtime-update.ts). `codex update` updates the codex command, however it was installed; the daemon
  // agentbook's threads run in keeps a copy of its own, which updates by itself only now and then, so
  // `codex app-server daemon update` catches it up, restarting it. agentbook reconnects as it does whenever the
  // daemon goes, and reads its version then.
  const daemonVersions = () =>
    new Promise<{ cliVersion?: string; appServerVersion?: string }>((resolve) =>
      execFile(bin(), ["app-server", "daemon", "version"], { timeout: 30000, env: agentEnvironment() }, (err, stdout) => {
        try {
          resolve(err ? {} : JSON.parse(String(stdout).slice(String(stdout).indexOf("{"))) || {});
        } catch {
          resolve({});
        }
      }),
    );
  async function update(output: (text: string) => void, signal: AbortSignal) {
    const env = agentEnvironment(cleanEnv({ CODEX_NON_INTERACTIVE: "1" }));
    await runCommand(bin(), ["update"], { output, signal, env });
    const v = await daemonVersions();
    if (isOlder(v.appServerVersion, v.cliVersion)) await runCommand(bin(), ["app-server", "daemon", "update"], { output, signal, env });
    version = (await daemonVersions()).appServerVersion || version;
    sync().catch(() => {});
  }

  return {
    id: "codex",
    info: RUNTIMES.codex,
    echoes: "self",
    owns: (agent) => agent === AGENT,
    past: { list: pastList, bring: pastBring, agent: () => AGENT, picked: () => void (conn && offerTools(ctx, call).catch((e) => log(`codex: couldn't give its threads agentbook's tools: ${e.message}`))) },
    connect(c) {
      ctx = c;
      if (!enabled) return;
      poll(() => sync().catch((e) => lastError !== e.message && log(`codex: ${(lastError = e.message)}`)), Number(process.env.AGENTBOOK_CODEX_SYNC_MS || 15000));
      setTimeout(() => skills().catch(() => {}), 5000).unref();
      setInterval(() => skills().catch(() => {}), 30 * 60e3).unref();
      setInterval(() => loadModels().catch(() => {}), 30 * 60e3).unref();
    },
    health: () => ({ enabled, installed: !missing, connected: !!conn, error: missing ? null : lastError }),
    installed: () => sync(),
    start,
    send: (id, text) => sendTurn(id, text),
    answer: (id, e) => (e.type === "permission" ? answerPermission(e) : answerInput(e)),
    awaits: (id, e) => answersCodex(e),
    interrupt,
    read,
    live: (s) => liveOf(digest(s)),
    spentInLogs: (s) => logs(s.id),
    recount,
    summary(s) {
      const th = threads.get(s.id);
      const sum = summaryOf(th?.digest, s);
      if (!sum || (th.whole && !th.before)) return sum;
      // Its digest has only the latest of it, or, while nobody follows it, nothing.
      const own = tallyOf(th.digest);
      const all = plus(th.before || beyond(saidOf(s), own), own);
      const files = Math.max(sum.stats.files || 0, s.stats?.files || 0);
      return { ...sum, ...(Object.keys(all.mcps).length ? { mcp_uses: all.mcps } : {}), stats: { steps: all.steps, errors: all.errors, worked_ms: all.worked, ...(files ? { files } : {}) } };
    },
    mcps,
    async mcpApp(s, step, request) {
      try {
        await connect();
        return await apps.open(s.id, step, s.side_at, request);
      } catch (e) {
        return { status: 502, error: e instanceof AppError ? e.message : request ? "Codex didn't confirm the call. Check before repeating." : "Codex couldn't open the app." };
      }
    },
    working: (id) => !!threads.get(id)?.turn,
    blocked: () => null,
    resumeCommand: (s) => `cd ${s.cwd || s.root || "."} && codex resume ${s.session_id}`,
    fork: { side },
    models: { list: () => modelReader.get() },
    commands: { list: (s) => commands.list(s), run: (id, text, name) => commands.run(id, text, name) },
    goals: goals.driver,
    // A message for one that's running goes from its parent, whose collaboration tools reach it (Codex refuses one from
    // outside): followup_task delivers it at the agent's next message boundary, by its task name or its id.
    workers: { list: workersOf, steps: workerStepsOf, stop: stopWorker, reach: (_thread, w) => `followup_task with target: "${w.agent || w.id}"` },
    routines,
    limits: { read: (agent) => (agent === AGENT && enabled && !missing ? limits() : null) },
    threadOf: postOf,
    hosted,
    update: {
      pkg: "@openai/codex",
      version: () => version,
      wait: () => ([...threads.values()].some((th) => th.turn) ? "A Codex turn is running here, and the update restarts Codex's app server, which would cut it off. Update once it ends." : null),
      run: update,
    },
    // Its row on Add agents.
    row() {
      return { ok: !!conn, status: conn ? "Connected" : !enabled ? "Off" : isMissing() ? "Not found" : "Can't reach it", detail: conn ? "Through Codex's own daemon, the one the Codex apps use." : !enabled ? "AGENTBOOK_CODEX=0 leaves it off." : missing ? "Install Codex here (the codex command), then restart agentbook." : lastError || "Starting Codex's daemon…" };
    },
  };
}
