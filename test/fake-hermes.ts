#!/usr/bin/env node
// A stand-in for the `hermes` command in tests, writing to $HERMES_HOME/state.db the way Hermes does (the test
// makes the database). Each call is logged to FAKE_HERMES_DIR/calls.jsonl.
//   hermes acp                   ACP over stdio: initialize, session/new, session/load, session/prompt,
//                                session/cancel. A prompt runs a command and replies "Done: <prompt>"; one
//                                that deletes something asks permission first, and when it says "unanswered" takes the
//                                request back after a second, its turn going on while FAKE_HERMES_DIR/turn-hold exists;
//                                session/load waits while load-hold does; a "slow" one waits to be cancelled;
//                                "Headline: <title>" calls agentbook's ab_post through the MCP server the session
//                                was given (logged as a "tool" call), "Rename: <title>" with rename: true. It takes MCP servers over HTTP while
//                                FAKE_HERMES_DIR/http exists when it starts, else only as commands. As Hermes 1.0 does, it
//                                keeps its sessions as source "local", created_source "acp", and lists its slash commands
//                                as each opens: /help and /version it answers only over ACP, writing nothing to the
//                                database; /retry says the last prompt again, as a turn. Its modes are Hermes's ACP
//                                modes (default, accept_edits, dont_ask), switched with session/set_mode while a session
//                                is idle only. session/set_model takes one of the models it lists as "provider:model";
//                                "dear-1" asks permission first, and "shut-1" is refused. A prompt that "waits" holds its turn until /steer guides it, and then says
//                                "Steered: <guidance>"; /steer with no turn running is a prompt. Three fail as Hermes
//                                1.0's do, the prompt's error only "Internal error" with the code admitted_turn_failed:
//                                "Fail: signed out" says why over ACP alone, "Fail: key refused" says a reply first and
//                                keeps that the request wasn't processed (display_kind "failed_turn"), and "Fail: cut
//                                off" breaks off its reply, kept, with no reason given. /goal works as Hermes 1.0.8's
//                                does over ACP, which doesn't list it: its first round runs in the prompt that sets it,
//                                a judge reads each round (its row in state_meta moves on), and the next starts by itself,
//                                but while it waits on a process ("/goal wait <pid>"). What a round does: fake-step.ts.
//                                As with Hermes 1.0.8, session/cancel ends only a turn that this client's own prompt runs,
//                                and a session in a turn is refused other MCP servers than it has ("session_busy"); with
//                                none given, it keeps those.
//   hermes gateway attach        where its gateway is, and a ticket for it that's good once: a WebSocket that takes
//                                session.resume and session.interrupt, which ends a turn whoever started it. It lives in
//                                the last "hermes acp" that started, and runs in every one.
//   hermes plugins enable|disable agentbook, hermes config set platforms.agentbook.enabled true|false
//                                noted for the stand-in gateway; "plugins" fails while FAKE_HERMES_DIR/plugins-fail exists.
//   hermes chat --resume <id> …  the prompt on stdin continues that session: it replies "Resumed: <prompt>".
//   hermes cron <action> <job>   pause and resume change $HERMES_HOME/cron/jobs.json; run fires it then and there, as
//                                Hermes does: a row in cron/executions.db, and a session of its own (source "cron",
//                                local-<hash>, its admission naming the job and fire) that runs a command and says
//                                "Ran: <prompt>", held while FAKE_HERMES_DIR/cron-hold exists; cancel stops that run.
//                                A job it doesn't have: "Failed to <action> job: …", and it exits 0, as Hermes does.

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import readline from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { accept, refuse } from "../plugin/shared/ws.ts";
import { STEP_TOOL, goalRound, stepIn } from "./fake-step.ts";

// An MCP server ACP gives a session: at an address, or a command to run.
export interface McpServer {
  name: string;
  type?: string;
  url?: string;
  command?: string;
  args?: string[];
}
// What a tool call answered.
export interface ToolResult {
  isError?: boolean;
  content?: { type: string; text?: string }[];
}
// A message from the client: a request, or its answer to one of ours.
interface AcpMessage {
  id?: number;
  method?: string;
  params?: { sessionId?: string; cwd?: string; mcpServers?: McpServer[]; prompt?: { type: string; text: string }[]; modeId?: string; modelId?: string };
  result?: unknown;
}
// More of a message in the database: the tool calls it made, or the call it answers.
interface Extra {
  display_kind?: string;
  // The turn that holds it back until it's over.
  held?: string;
  tool_calls?: object[];
  tool_call_id?: string;
  tool_name?: string;
}

const args = process.argv.slice(2);
const log = (entry: object) => fs.appendFileSync(path.join(process.env.FAKE_HERMES_DIR, "calls.jsonl"), JSON.stringify(entry) + "\n");
const db = new DatabaseSync(path.join(process.env.HERMES_HOME, "state.db"));
db.exec("PRAGMA busy_timeout = 5000");
db.exec("CREATE TABLE IF NOT EXISTS state_meta (key TEXT PRIMARY KEY, value TEXT)");
const now = () => Date.now() / 1000;
const say = (sid: string, role: string, content: string, extra: Extra = {}) =>
  db.prepare(`INSERT INTO messages (session_id, role, content, tool_calls, tool_call_id, tool_name, display_kind, timestamp, active${extra.held ? ", display_metadata" : ""}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1${extra.held ? ", ?" : ""})`)
    .run(sid, role, content, extra.tool_calls ? JSON.stringify(extra.tool_calls) : null, extra.tool_call_id || null, extra.tool_name || null, extra.held ? "hidden" : extra.display_kind || null, now(), ...(extra.held ? [JSON.stringify({ pending_silence_turn: extra.held })] : []));
// What it keeps by name, in its database: "goal:<session>", as Hermes does, and what every `hermes` here has to know.
const kept = (key: string) => (db.prepare("SELECT value FROM state_meta WHERE key = ?").get(key) as { value: string } | undefined)?.value;
const keep = (key: string, value: string) => db.prepare("INSERT OR REPLACE INTO state_meta (key, value) VALUES (?, ?)").run(key, value);
const inTurn = (sid: string) => (db.prepare("SELECT COUNT(*) AS n FROM session_turn_leases WHERE conversation_id = ?").get(sid) as { n: number }).n > 0;
const turnOf = (sid: string) => Number(kept(`turn:${sid}`) || 0);
function lease(sid: string, on: boolean) {
  if (!on) return db.prepare("DELETE FROM session_turn_leases WHERE conversation_id = ?").run(sid);
  keep(`turn:${sid}`, String(turnOf(sid) + 1));
  return db.prepare("INSERT INTO session_turn_leases (conversation_id, holder, expires_at) VALUES (?, ?, ?)").run(sid, `pid=${process.pid}:fake`, now() + 300);
}
const ranCommand = (sid: string, cmd: string) => {
  const id = `call_${crypto.randomUUID().slice(0, 8)}`;
  say(sid, "assistant", "", { tool_calls: [{ id, type: "function", function: { name: "terminal", arguments: JSON.stringify({ command: cmd }) } }] });
  say(sid, "tool", "ok", { tool_call_id: id, tool_name: "terminal" });
};

// What a plugin's install says, for the stand-in gateway (fake-hermes-gateway.py): the plugin, and its platform.
const marked = (name: string, on: boolean) => (on ? fs.writeFileSync(path.join(process.env.FAKE_HERMES_DIR, name), "") : fs.rmSync(path.join(process.env.FAKE_HERMES_DIR, name), { force: true }));
if (args[0] === "plugins") {
  log({ cmd: "plugins", args });
  if (fs.existsSync(path.join(process.env.FAKE_HERMES_DIR, "plugins-fail"))) {
    console.error("Plugin 'agentbook' was refused.");
    process.exit(1);
  }
  marked("plugin-on", args[1] === "enable");
} else if (args[0] === "config") {
  log({ cmd: "config", args });
  if (args[2] === "platforms.agentbook.enabled") marked("platform-on", args[3] === "true");
  const wait = setInterval(() => {
    if (!fs.existsSync(path.join(process.env.FAKE_HERMES_DIR, "config-hold"))) { clearInterval(wait); process.exit(0); }
  }, 20);
} else if (args[0] === "gateway") {
  log({ cmd: "gateway", args });
  const at = JSON.parse(kept("gateway") || "null") as { port: number; pid: number } | null;
  let up = false;
  try {
    up = !!at && process.kill(at.pid, 0);
  } catch {}
  if (fs.existsSync(path.join(process.env.FAKE_HERMES_DIR, "no-attach"))) {
    console.error("hermes gateway: error: argument gateway_command: invalid choice: 'attach'");
    process.exit(2);
  }
  if (!up) {
    console.log(JSON.stringify({ state: "absent", reason_code: "not_running", message: "gateway absent: not_running" }));
    process.exit(3);
  }
  const ticket = crypto.randomUUID();
  keep(`ticket:${ticket}`, "1");
  console.log(JSON.stringify({ state: "ready", reason_code: null, url: `ws://127.0.0.1:${at.port}/api/ws`, protocol: "hermes-gateway-v1", protocols: ["hermes-gateway-v1", `hermes-gateway-ticket.${ticket}`], ticket }));
  process.exit(0);
} else if (args[0] === "cron") {
  const [, action, job] = args;
  log({ cmd: "cron", args });
  const file = path.join(process.env.HERMES_HOME, "cron", "jobs.json");
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const j = data.jobs.find((x) => x.id === job);
  const save = () => fs.writeFileSync(file, JSON.stringify(data, null, 2));
  const fires = new DatabaseSync(path.join(process.env.HERMES_HOME, "cron", "executions.db"));
  const iso = () => new Date().toISOString();
  if (!j) {
    console.log(`Failed to ${action} job: Job with ID or name '${job}' not found.`);
    process.exit(0);
  }
  if (action === "pause" || action === "resume") {
    Object.assign(j, action === "pause" ? { enabled: false, state: "paused", paused_at: iso() } : { enabled: true, state: "scheduled", paused_at: null });
    save();
    console.log(`${action === "pause" ? "Paused" : "Resumed"} job: ${j.name} (${job})`);
  } else if (action === "cancel") {
    fires.prepare("UPDATE executions SET status = 'cancelled', finished_at = ? WHERE job_id = ? AND status = 'running'").run(iso(), job);
    console.log(`Cancelled job: ${j.name} (${job})`);
  } else if (action === "run") {
    const fire = crypto.randomUUID().replace(/-/g, "");
    const sid = `local-${crypto.createHash("sha256").update(fire).digest("hex")}`;
    fires.prepare("INSERT INTO executions (id, job_id, source, process_id, pid, status, claimed_at, started_at) VALUES (?, ?, 'direct', ?, ?, 'running', ?, ?)").run(fire, job, String(process.pid), process.pid, iso(), iso());
    db.prepare("INSERT INTO sessions (id, source, created_source, title, started_at, last_activity_at, cwd) VALUES (?, 'cron', 'cron', ?, ?, ?, ?)").run(sid, `${j.name} · now`, now(), now(), j.workdir || null);
    db.prepare("INSERT INTO session_admissions (request_id, principal_id, target_session_id) VALUES (?, 'cron-owner', ?)").run(`cron:${job}:${fire}`, sid);
    say(sid, "user", j.prompt);
    ranCommand(sid, "git log --since=yesterday");
    const wait = setInterval(() => {
      if (fs.existsSync(path.join(process.env.FAKE_HERMES_DIR, "cron-hold"))) return;
      clearInterval(wait);
      if (fires.prepare("SELECT status FROM executions WHERE id = ?").get(fire)?.status === "cancelled") process.exit(0);
      say(sid, "assistant", `Ran: ${j.prompt}`);
      db.prepare("UPDATE sessions SET ended_at = ?, end_reason = 'cron_complete' WHERE id = ?").run(now(), sid);
      fires.prepare("UPDATE executions SET status = 'completed', finished_at = ? WHERE id = ?").run(iso(), fire);
      // Read again: a pause may have come in while it ran.
      const fresh = JSON.parse(fs.readFileSync(file, "utf8"));
      Object.assign(fresh.jobs.find((x) => x.id === job), { last_run_at: iso(), last_status: "ok", last_error: null, failure_streak: 0 });
      fs.writeFileSync(file, JSON.stringify(fresh, null, 2));
      console.log(`Triggered job: ${j.name} (${job})\n  Ran now: succeeded.`);
      process.exit(0);
    }, 50);
  }
} else if (args[0] === "chat") {
  const sid = args[args.indexOf("--resume") + 1];
  const source = args.includes("--source") && args[args.indexOf("--source") + 1];
  if (source && source !== db.prepare("SELECT source FROM sessions WHERE id = ?").get(sid)?.source) {
    console.error(`Error: Resume retains gateway session policy; creation overrides are unsupported on resume. --source differs from this session's launch: resume without it, or start a new session to use it.\n\nsession_id: `);
    process.exit(2);
  }
  let text = "";
  process.stdin.on("data", (d) => (text += d));
  process.stdin.on("end", () => {
    log({ cmd: "chat", args, cwd: process.cwd(), text });
    say(sid, "user", text);
    say(sid, "assistant", `Resumed: ${text}`);
    process.stdout.write(JSON.stringify({ type: "result", session_id: sid, exit_code: 0, text: `Resumed: ${text}` }) + "\n");
    process.exit(0);
  });
} else if (args[0] === "acp") {
  const send = (m: object) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
  let asked = 0;
  const waiting = new Map<number, (result: unknown) => void>(); // our requests to the client
  const cancels = new Map<string, () => void>(); // session -> resolve
  const steers = new Map<string, (guidance: string) => void>(); // session -> its turn waiting to be steered
  const modes = new Map<string, string>(); // session -> its mode
  const MODES = ["default", "accept_edits", "dont_ask"];
  const modeState = (sid: string) => ({ currentModeId: modes.get(sid) || "default", availableModes: MODES.map((id) => ({ id, name: id })) });
  const LISTED = [["nous", "Nous Portal", "gpt-6-luna"], ["nous", "Nous Portal", "dear-1"], ["nous", "Nous Portal", "shut-1"], ["openai-codex", "ChatGPT", "gpt-6.3-astra"], ["openai-codex", "ChatGPT", "gpt-6-luna"], ["custom:relay", "My relay", "llama3:8b"]];
  const DEFAULT = "gpt-6.3-astra";
  const modelState = () => ({ currentModelId: `openai-codex:${DEFAULT}`, availableModels: LISTED.map(([slug, by, m]) => ({ modelId: `${slug}:${m}`, name: `${by} · ${m}`, description: `Provider: ${by}${m === DEFAULT ? " • current" : ""}` })) });
  let nextId = 1000;
  const ask = (method: string, params: object) => new Promise<{ outcome?: { outcome?: string; optionId?: string } }>((resolve) => (waiting.set(nextId, resolve), send({ id: nextId++, method, params })));
  const overHttp = fs.existsSync(path.join(process.env.FAKE_HERMES_DIR, "http"));
  // The MCP servers ACP gave a session, whoever opens it next.
  const serversOf = (sid: string): McpServer[] => JSON.parse(kept(`servers:${sid}`) || "[]");
  const giveServers = (sid: string, list: McpServer[]) => keep(`servers:${sid}`, JSON.stringify(list));

  // One of agentbook's tools, through the server the session has: at its address, or a command it runs.
  async function callTool(sid: string, name: string, args: object): Promise<ToolResult | null> {
    const s = serversOf(sid).find((x) => x.name === "agentbook");
    if (!s) return null;
    const msg = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
    if (s.type === "http") return ((await (await fetch(s.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(msg) })).json()) as { result?: ToolResult }).result;
    return new Promise<ToolResult>((resolve) => {
      const child = spawn(s.command, s.args, { stdio: ["pipe", "pipe", "ignore"] });
      readline.createInterface({ input: child.stdout }).once("line", (l) => {
        resolve(JSON.parse(l).result);
        child.kill();
      });
      child.stdin.write(JSON.stringify(msg) + "\n");
    });
  }

  // Its slash commands, as Hermes 1.0 lists them (a few).
  const COMMANDS = [
    { name: "help", description: "List available commands" },
    { name: "model", description: "Show current model and provider, or switch models", input: { hint: "model name to switch to" } },
    { name: "steer", description: "Inject guidance into the currently running agent turn", input: { hint: "guidance for the active turn" } },
    { name: "queue", description: "Queue a prompt to run after the current turn finishes", input: { hint: "prompt to run next" } },
    { name: "retry", description: "Resend the last user message" },
    { name: "version", description: "Show Hermes version" },
  ];
  const listCommands = (sid: string) => setTimeout(() => send({ method: "session/update", params: { sessionId: sid, update: { sessionUpdate: "available_commands_update", availableCommands: COMMANDS } } }), 10);
  const chunk = (sid: string, text: string, messageId?: string) => send({ method: "session/update", params: { sessionId: sid, update: { sessionUpdate: "agent_message_chunk", ...(messageId ? { messageId } : {}), content: { type: "text", text } } } });
  const NOT_PROCESSED = "Your request was not processed. Send it again if you still want me to carry it out.";
  // A turn that fails, as Hermes 1.0.4 was seen to: what it says and keeps of it, before the prompt's error.
  function fail(sid: string, how: string) {
    if (how === "signed out") return chunk(sid, `⚠️ No Anthropic credentials found. Run 'hermes auth add anthropic' to sign in.\n\n${NOT_PROCESSED}`, crypto.randomUUID());
    say(sid, "user", `Fail: ${how}`);
    if (how === "key refused") {
      chunk(sid, "Looking at the logs.", crypto.randomUUID());
      say(sid, "assistant", "Looking at the logs.", { tool_calls: [{ id: `call_${crypto.randomUUID().slice(0, 8)}`, type: "function", function: { name: "terminal", arguments: JSON.stringify({ command: "ls logs" }) } }] });
      const id = crypto.randomUUID();
      chunk(sid, "custom rejected your API key, so the model can't be reached.\n\n", id);
      chunk(sid, `Provider said: HTTP 401\n\n${NOT_PROCESSED}`, id);
      say(sid, "assistant", NOT_PROCESSED, { display_kind: "failed_turn" });
    } else {
      const id = crypto.randomUUID();
      for (const part of ["Half of ", "a reply "]) chunk(sid, part, id);
      say(sid, "assistant", "Half of a reply");
    }
  }
  // One it answers itself: what it says goes only over ACP.
  const ANSWERS: Record<string, string> = {
    help: "Available commands:\n\n  /help        List available commands\n  /version     Show Hermes version\n",
    version: "Hermes Agent v1.0.4 (fake)\n",
  };

  /* ---------- /goal ---------- */

  type GoalRow = { goal: string; status: string; turns_used: number; max_turns: number; created_at: number; last_turn_at: number; last_verdict: string | null; last_reason: string | null; paused_reason: string | null; waiting_on_pid: number | null };
  const goalKey = (sid: string) => `goal:${sid}`;
  const goalOf = (sid: string): GoalRow | null => JSON.parse(kept(goalKey(sid)) || "null");
  const putGoal = (sid: string, to: Partial<GoalRow>) => keep(goalKey(sid), JSON.stringify({ ...goalOf(sid), ...to }));
  const nap = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const waits = (g: GoalRow): boolean => {
    try {
      return !!g.waiting_on_pid && process.kill(g.waiting_on_pid, 0);
    } catch {
      return false;
    }
  };
  // A turn that takes a while, cut: by this client, when its prompt runs it, or by any other in the gateway.
  async function cutWithin(sid: string, ms: number, asked: boolean): Promise<boolean> {
    let cut = false;
    const turn = turnOf(sid);
    if (asked) cancels.set(sid, () => (cut = true));
    for (const end = Date.now() + ms; !cut && Date.now() < end; ) {
      await nap(20);
      cut ||= Number(kept(`cut:${sid}`) || 0) === turn;
    }
    cancels.delete(sid);
    return cut;
  }
  // One round, its user row the goal, or Hermes's own words for going on with it. What's said in one that Hermes starts by
  // itself (`own`) stays hidden until it's over, and for good when that's for nobody.
  async function goalTurn(sid: string, text: string, own = false) {
    while (inTurn(sid)) await nap(20);
    lease(sid, true);
    const guided: string[] = [];
    // Hermes takes a word in the middle of a round as its person stepping in, and pauses the goal. Only a round that a
    // prompt over ACP started can be steered from there.
    if (!own)
      steers.set(sid, (guidance) => {
        guided.push(guidance);
        if (goalOf(sid)?.status === "active") putGoal(sid, { status: "paused", paused_reason: "Interrupted by user. Use /goal resume to continue.", waiting_on_pid: null });
      });
    say(sid, "user", text, own ? { display_kind: "internal_notification" } : {});
    const hold = own ? { held: crypto.randomUUID() } : {};
    const r = goalRound();
    if (!r.talks) {
      const id = `call_${crypto.randomUUID().slice(0, 8)}`;
      const [tool, args] = r.looks ? ["terminal", { command: "ls -la" }] : ["write_file", { path: "cart.js", content: "b" }];
      say(sid, "assistant", "", { ...hold, tool_calls: [{ id, type: "function", function: { name: tool, arguments: JSON.stringify(args) } }] });
      say(sid, "tool", "ok", { tool_call_id: id, tool_name: tool });
    }
    if (r.call) {
      const id = `ab-${Date.now()}`;
      say(sid, "assistant", "", { ...hold, tool_calls: [{ id, type: "function", function: { name: `mcp_agentbook_${r.call[0]}`, arguments: JSON.stringify(r.call[1]) } }] });
      const result = await callTool(sid, ...r.call);
      log({ cmd: "call", name: r.call[0], result });
      say(sid, "tool", JSON.stringify(result), { tool_call_id: id, tool_name: `mcp_agentbook_${r.call[0]}` });
    }
    const cut = await cutWithin(sid, r.ms ?? 250, !own);
    steers.delete(sid);
    if (!cut) {
      const words = [r.say ?? "Still on it.", ...guided.map((x) => `Steered: ${x}`)].join("\n\n");
      chunk(sid, words, crypto.randomUUID());
      say(sid, "assistant", words, hold);
    }
    if (hold.held) {
      await nap(250); // (the real one takes 80 ms: here it's longer than agentbook takes to look again)
      const silent = !cut && r.say === "[SILENT]";
      db.prepare("UPDATE messages SET display_kind = ?, display_metadata = ? WHERE session_id = ? AND json_extract(display_metadata, '$.pending_silence_turn') = ?").run(silent ? "hidden" : null, JSON.stringify({ settled_silence_turn: hold.held }), sid, hold.held);
    }
    db.prepare("UPDATE sessions SET last_activity_at = ? WHERE id = ?").run(now(), sid);
    lease(sid, false);
    // (A cut round isn't judged, and none follows, whatever the goal's row says.)
    if (!cut) await judge(sid, r);
  }
  // Its judge, after any turn of a session with a goal that waits for nothing; then the next round, by itself.
  async function judge(sid: string, r: ReturnType<typeof goalRound>) {
    if (goalOf(sid)?.status !== "active" || waits(goalOf(sid)!)) return;
    await nap(r.gap ?? 150);
    const g = goalOf(sid);
    if (g?.status !== "active" || waits(g)) return;
    const verdict = r.end || "continue";
    putGoal(sid, { turns_used: g.turns_used + 1, last_turn_at: now(), last_verdict: verdict, last_reason: r.why || "It isn't there yet.", ...(verdict === "done" ? { status: "done" } : verdict === "needs_user" ? { status: "paused", paused_reason: `waiting on you: ${r.why}` } : verdict === "blocked" ? { status: "paused", paused_reason: `judged unachievable: ${r.why || ""}` } : {}) });
    if (verdict !== "continue") return;
    setTimeout(() => {
      const next = goalOf(sid);
      if (next?.status === "active" && !waits(next) && !inTurn(sid)) void goalTurn(sid, `[Continuing toward your standing goal]\nGoal: ${next.goal}`, true);
    }, 50);
  }
  async function goalCommand(sid: string, args: string) {
    const over = { stopReason: "end_turn" };
    const g = goalOf(sid);
    log({ cmd: "goal", sessionId: sid, args, running: inTurn(sid) });
    const parks = /^wait (\d+) ?([^]*)$/.exec(args);
    if (parks || args === "unwait" || args === "pause") {
      if (g?.status !== "active") return (chunk(sid, "No active goal."), over);
      putGoal(sid, parks ? { waiting_on_pid: Number(parks[1]) } : args === "unwait" ? { waiting_on_pid: null } : { status: "paused", paused_reason: "user-paused" });
      chunk(sid, parks ? `⏳ Goal parked on pid ${parks[1]} (${parks[2]}). Loop pauses until it exits.` : args === "unwait" ? "▶ Wait barrier cleared — goal loop resumes." : `⏸ Goal paused: ${g.goal}`);
      return over;
    }
    if (args === "clear") return (putGoal(sid, { status: "cleared" }), chunk(sid, "✓ Goal cleared."), over);
    if (args === "resume") {
      putGoal(sid, { status: "active", paused_reason: null, waiting_on_pid: null, turns_used: 0 });
      chunk(sid, `▶ Goal resumed: ${g?.goal}`);
      await goalTurn(sid, `[Continuing toward your standing goal]\nGoal: ${g?.goal}`);
      return over;
    }
    if (inTurn(sid)) return (chunk(sid, "Agent is running — use /goal status, pause or clear, or /stop before setting a new goal."), over);
    const goal = args.replace(/^--\s*/, "");
    putGoal(sid, { goal, status: "active", turns_used: 0, max_turns: 250, created_at: now(), last_turn_at: 0, last_verdict: null, last_reason: null, paused_reason: null, waiting_on_pid: null });
    chunk(sid, `⊙ Goal set (250-turn budget): ${goal}\nI'll keep working until the goal is done, you pause/clear it, or the budget is exhausted.`);
    // Its first round starts a while later, and what comes in before that is a turn of its own, ahead of it.
    await nap(400);
    await goalTurn(sid, goal);
    return over;
  }

  async function prompt(sid: string, text: string) {
    const goal = /^\/goal(?:\s+([^]*))?$/.exec(text);
    if (goal) return goalCommand(sid, (goal[1] || "").trim());
    if (/^\[News for your goal/.test(text)) return (await goalTurn(sid, text), { stopReason: "end_turn" });
    if (/^\/steer\s/.test(text)) {
      const guidance = text.replace(/^\/steer\s+/, "");
      const turn = steers.get(sid);
      log({ cmd: "steer", sessionId: sid, guidance, running: !!turn });
      if (turn) {
        turn(guidance);
        chunk(sid, `⏩ Steer queued for the active turn: ${guidance}\n`);
        return { stopReason: "end_turn" };
      }
      text = guidance;
    }
    const answer = ANSWERS[/^\/(\w+)/.exec(text)?.[1] || ""];
    if (answer) {
      chunk(sid, answer);
      return { stopReason: "end_turn" };
    }
    if (text === "/retry") {
      const last = db.prepare("SELECT content FROM messages WHERE session_id = ? AND role = 'user' ORDER BY id DESC LIMIT 1").get(sid) as { content: string };
      text = last.content;
    }
    while (process.env.FAKE_GOAL && inTurn(sid)) await nap(20);
    lease(sid, true);
    say(sid, "user", text);
    let stopReason = "end_turn";
    const step = stepIn(text);
    if (step) {
      say(sid, "assistant", "", { tool_calls: [{ id: `ab-${Date.now()}`, type: "function", function: { name: `mcp_agentbook_${STEP_TOOL}`, arguments: JSON.stringify(step) } }] });
      log({ cmd: "step", result: await callTool(sid, STEP_TOOL, step) });
      say(sid, "assistant", "Reported the step.");
    } else if (/delete|rm /i.test(text)) {
      // One nobody answers (or someone does in another app) is over after a second: Hermes takes its request back and
      // ends the call it was about, and its turn goes on for as long as the test holds it.
      const call = `tc-${++asked}`;
      const over = /unanswered/i.test(text) && nap(1000).then(async () => {
        send({ method: "session/update", params: { sessionId: sid, update: { sessionUpdate: "tool_call_update", toolCallId: call, status: "failed" } } });
        while (fs.existsSync(path.join(process.env.FAKE_HERMES_DIR, "turn-hold"))) await nap(50);
        return { outcome: { outcome: "expired", optionId: "" } };
      });
      const request = ask("session/request_permission", {
        sessionId: sid,
        toolCall: { toolCallId: call, title: "rm -rf build", kind: "execute", rawInput: { command: "rm -rf build" } },
        options: [
          { optionId: "allow_once", name: "Allow once", kind: "allow_once" },
          { optionId: "allow_always", name: "Always allow", kind: "allow_always" },
          { optionId: "deny", name: "Deny", kind: "reject_once" },
        ],
      });
      const r = await (over ? Promise.race([request, over]) : request);
      log({ cmd: "permission", sessionId: sid, outcome: r.outcome });
      if (r.outcome?.optionId === "allow_once") ranCommand(sid, "rm -rf build");
      say(sid, "assistant", r.outcome?.optionId === "allow_once" ? "Deleted the build folder." : "Left it alone.");
    } else if (/^(Headline|Rename): /.test(text)) {
      const args = /^Rename/.test(text) ? { title: text.slice(8), rename: true } : { title: text.slice(10) };
      // As Hermes keeps an MCP server's tool call: mcp_<server>_<tool>.
      say(sid, "assistant", "", { tool_calls: [{ id: `ab-${Date.now()}`, type: "function", function: { name: "mcp_agentbook_ab_post", arguments: JSON.stringify(args) } }] });
      const r = await callTool(sid, "ab_post", args);
      log({ cmd: "tool", sessionId: sid, result: r });
      say(sid, "assistant", r && !r.isError ? "Set the headline." : "I have no agentbook tools.");
    } else if (/waits/i.test(text)) {
      const guidance = await new Promise<string>((resolve) => steers.set(sid, resolve));
      steers.delete(sid);
      say(sid, "assistant", `Steered: ${guidance}`);
    } else if (/slow/i.test(text)) {
      await cutWithin(sid, Infinity, true);
      stopReason = "cancelled";
    } else {
      ranCommand(sid, "ls");
      chunk(sid, `Done: ${text}`);
      say(sid, "assistant", `Done: ${text}`);
    }
    db.prepare("UPDATE sessions SET last_activity_at = ?, title = COALESCE(title, ?) WHERE id = ?").run(now(), text.slice(0, 40), sid);
    lease(sid, false);
    if (process.env.FAKE_GOAL) await judge(sid, {});
    return { stopReason };
  }

  // A goal's rounds are its gateway's, which goes on with them once whoever opened the session has gone. (Here for a
  // while only: nothing else would end it.)
  process.stdout.on("error", () => {});
  process.stdin.on("end", () => setTimeout(() => process.exit(0), 20e3).unref());
  // That gateway, for its other clients: a WebSocket with a ticket for each.
  const gateway = http.createServer();
  gateway.on("upgrade", (req, socket, head) => {
    const ticket = /hermes-gateway-ticket\.([\w-]+)/.exec(String(req.headers["sec-websocket-protocol"]))?.[1] || "";
    if (!db.prepare("DELETE FROM state_meta WHERE key = ?").run(`ticket:${ticket}`).changes) return refuse(socket, 401, "No such ticket");
    const ws = accept(req, socket, head);
    ws.send(JSON.stringify({ jsonrpc: "2.0", method: "event", params: { type: "gateway.ready" } }));
    ws.onMessage = (text) => {
      const m = JSON.parse(text) as { id: number; method: string; params: { session_id: string; execution_generation?: number } };
      const sid = m.params.session_id;
      const no = (reason: string) => ws.send(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: 4001, message: reason, data: { reason } } }));
      const yes = (result: object) => ws.send(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
      if (!db.prepare("SELECT 1 FROM sessions WHERE id = ?").get(sid)) return no("not_found");
      if (m.method === "session.resume") return yes({ session_id: sid, messages: [], messages_omitted: true, running: inTurn(sid), execution_generation: turnOf(sid) });
      if (m.method !== "session.interrupt") return no("unknown_method");
      log({ cmd: "interrupt", sessionId: sid, turn: m.params.execution_generation });
      if (m.params.execution_generation !== turnOf(sid)) return no("stale_generation");
      keep(`cut:${sid}`, String(turnOf(sid)));
      yes({ execution_generation: turnOf(sid), execution_state: "running" });
    };
  });
  gateway.listen(0, "127.0.0.1", () => keep("gateway", JSON.stringify({ port: (gateway.address() as { port: number }).port, pid: process.pid })));
  gateway.unref();
  readline.createInterface({ input: process.stdin }).on("line", async (line) => {
    const m: AcpMessage = JSON.parse(line);
    if (m.id != null && !m.method) {
      waiting.get(m.id)?.(m.result);
      return waiting.delete(m.id);
    }
    log({ cmd: "acp", method: m.method, params: m.params, ...(m.method === "initialize" ? { providerKey: !!process.env.OPENROUTER_API_KEY, pid: process.pid } : {}) });
    const p = m.params || {};
    switch (m.method) {
      case "initialize":
        return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true, mcpCapabilities: { http: overHttp, sse: false } } } });
      case "session/new": {
        const sid = crypto.randomUUID();
        db.prepare("INSERT INTO sessions (id, source, created_source, cwd, started_at, last_activity_at, model, hidden) VALUES (?, 'local', 'acp', ?, ?, ?, ?, 0)").run(sid, p.cwd, now(), now(), DEFAULT);
        giveServers(sid, p.mcpServers || []);
        listCommands(sid);
        return send({ id: m.id, result: { sessionId: sid, modes: modeState(sid), models: modelState() } });
      }
      case "session/load":
        while (fs.existsSync(path.join(process.env.FAKE_HERMES_DIR, "load-hold"))) await nap(50);
        if (p.mcpServers?.length && JSON.stringify(p.mcpServers) !== JSON.stringify(serversOf(p.sessionId))) {
          if (inTurn(p.sessionId)) return send({ id: m.id, error: { code: -32603, message: "Internal error", data: { details: "session_busy" } } });
          giveServers(p.sessionId, p.mcpServers);
        }
        listCommands(p.sessionId);
        return send({ id: m.id, result: { modes: modeState(p.sessionId), models: modelState() } });
      case "session/set_mode": {
        const busy = inTurn(p.sessionId);
        if (!MODES.includes(p.modeId) || busy || process.env.FAKE_NO_MODES) return send({ id: m.id, error: { code: -32602, message: busy ? "Mode: the session is busy" : "invalid_params" } });
        modes.set(p.sessionId, p.modeId);
        return send({ id: m.id, result: {} });
      }
      case "session/set_model": {
        const name = p.modelId.replace(/^(custom:[^:]+|[^:]+):/, "");
        if (name === "shut-1") return send({ id: m.id, error: { code: -32603, message: "Internal error", data: { details: "Nous Portal has closed shut-1." } } });
        if (name === "dear-1") {
          const r = await ask("session/request_permission", { sessionId: p.sessionId, toolCall: { toolCallId: "model-1", title: "Expensive Model Warning: dear-1 costs $90 per million tokens.", kind: "other" }, options: [{ optionId: "allow_once", name: "Allow once", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }] });
          if (r.outcome?.optionId !== "allow_once") return send({ id: m.id, error: { code: -32603, message: "Internal error", data: { details: "model_switch_cancelled" } } });
        }
        db.prepare("UPDATE sessions SET model = ? WHERE id = ?").run(name, p.sessionId);
        return send({ id: m.id, result: {} });
      }
      case "session/prompt": {
        const fails = /^Fail: (.+)/.exec(p.prompt[0].text)?.[1];
        if (fails) {
          fail(p.sessionId, fails);
          return send({ id: m.id, error: { code: -32603, message: "Internal error", data: { details: "admitted_turn_failed" } } });
        }
        return send({ id: m.id, result: await prompt(p.sessionId, p.prompt.map((c) => c.text).join("\n")) });
      }
      case "session/cancel":
        return cancels.get(p.sessionId)?.();
      default:
        if (m.id != null) send({ id: m.id, error: { code: -32601, message: `fake hermes can't ${m.method}` } });
    }
  });
} else {
  console.error(`fake hermes: ${args.join(" ")}`);
  process.exit(1);
}
