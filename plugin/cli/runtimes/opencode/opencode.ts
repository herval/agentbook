// OpenCode (opencode.ai's coding agent, the `opencode` command), run through its Agent Client Protocol server
// (`opencode acp`, kit/acp.ts) as a child.
//
// - OpenCode is a profile ("opencode"), and each session agentbook starts with it is a thread. Sessions started in
//   OpenCode's own app, or from before agentbook followed it, stay off until stage 2 reads its own store.
// - What it sends over ACP while a turn runs is the thread's steps: what it says, the tools it calls and how they
//   went. Its reply is what it said after its last tool call. Writing on a thread sends a prompt; OpenCode takes one
//   prompt at a time, so what you write while a turn runs waits for it to end (holds), and Stop cancels the turn.
// - Its permission requests are Allow/Deny on the thread, with the command or file it's about to touch.
// - A session comes back after a restart by its id, loaded again with agentbook's tools; what OpenCode replays as it
//   loads is folded into its steps when agentbook has none (a restart's), and skipped when it already shows them.
// - Its sessions have agentbook's tools (ab_post, ab_ask…), at its /api/mcp address: OpenCode takes MCP servers over
//   HTTP (it says so as it answers initialize).
// - The ACP server doesn't say its session's title, models, modes or slash commands here yet: those, and its sessions
//   from before, are stage 2. Nothing claims them: RUNTIMES.opencode's caps leave models, commands, forks and history
//   off, and what isn't implemented refuses in words rather than inventing it.
//
// Its global config is ~/.config/opencode/opencode.json (and its credentials are its own, under ~/.local/share); none
// of that is read. The installer (cli/runtime-install.ts) puts its binary where the official script does,
// ~/.opencode/bin/opencode.

import os from "node:os";
import path from "node:path";
import type { AnswerEvent, PermissionEvent } from "../../../shared/types.ts";
import { RUNTIMES } from "../../../shared/runtimes.ts";
import { createAcp } from "../kit/acp.ts";
import type { AcpServer } from "../kit/acp.ts";
import { onPath, startFolder } from "../kit/spawn.ts";
import { addSay, addTool, blank, liveOf, short, summaryOf, toolDone } from "../kit/steps.ts";
import type { DriverDigest, Step } from "../kit/steps.ts";
import type { Runtime, RuntimeContext, StartRequest } from "../runtime.ts";

const AGENT = "opencode";
const NAME = "OpenCode";
const PROC = "opencode";
// Its Allow/Deny asks' keys start with this (kit/acp.ts).
const ASKS = "oc";
const MISSING = "OpenCode isn't installed here (the opencode command). Install it from Settings → Agents.";
const NO_RESUME = "OpenCode didn't offer session/load or session/resume, so it can't pick this thread up again after agentbook restarts.";

// The opencode command: AGENTBOOK_OPENCODE_BIN, else opencode on PATH, else where its installer puts it, for an
// agentbook whose PATH hasn't ~/.opencode/bin (one launchd started).
const opencodeBin = () =>
  onPath(process.env.AGENTBOOK_OPENCODE_BIN || "opencode") ||
  (process.env.AGENTBOOK_OPENCODE_BIN ? null : onPath(path.join(os.homedir(), ".opencode", "bin", "opencode")));

// What OpenCode's ACP server answers (the fields read here).
interface AcpResult {
  sessionId?: string;
  stopReason?: string;
  usage?: { totalTokens?: number };
}
// What's known of a thread's session: its steps, its reply so far (and the message it's from), whether it works, the
// tool calls it made, and whether what came is its replay as it loads.
interface Conv {
  digest: DriverDigest;
  busy: boolean;
  reply: string;
  segment: Step | null;
  calls: Map<string, Record<string, any>>;
  replay: "fold" | "skip" | null;
  replayed: string | null;
  // The message id the reply so far belongs to, as OpenCode numbers them.
  replyOf: string | null;
}

// A tool call's output, as ACP gives it: content blocks, text within.
const outputOf = (u: Record<string, any>) =>
  (Array.isArray(u.content) ? u.content : [])
    .map((x) => (x?.content?.type === "text" ? x.content.text : x?.type === "text" ? x.text : typeof x?.content === "string" ? x.content : ""))
    .filter(Boolean)
    .join("\n")
    .trim();

export function createOpenCode(): Runtime {
  let ctx: RuntimeContext = null;
  const enabled = process.env.AGENTBOOK_OPENCODE !== "0";
  let lastError: string | null = null;
  // Whether the server said it can take a session again by its id; a thread it can't is blocked in words.
  let noResume = false;
  const posts = new Map<string, Conv>();

  const post = (id: string) => ctx.state.sessions[id];
  const conv = (id: string): Conv => {
    if (!posts.has(id)) posts.set(id, { digest: blank(), busy: false, reply: "", segment: null, calls: new Map(), replay: null, replayed: null, replyOf: null });
    return posts.get(id);
  };
  const changed = (id: string, save = false) => ctx.emit({ e: "changed", thread: id, ...(save ? { save } : {}) });
  const failed = (id: string, why: string) => ctx.emit({ e: "failed", thread: id, why });
  const say = (id: string, text: string) => ctx.emit({ e: "message", thread: id, from: "agent", via: "dash", text });

  const acp = createAcp({
    name: NAME,
    prefix: ASKS,
    command: opencodeBin,
    args: ["acp"],
    missing: MISSING,
    // Its errors say what kind they are first ("Internal error: <what went wrong>").
    errorText: (m) => (m || "OpenCode refused").replace(/^(Internal error|Invalid params): /, ""),
    onUpdate: (p) => onUpdate(p as { sessionId?: string; update?: Record<string, any> }),
    onPermission: (p, key) => askPermission(p, key),
    onReady: (a) => {
      lastError = null;
      noResume = !a.caps.loadSession && !a.caps.sessionCapabilities?.resume;
    },
    onExit: (why) => {
      lastError = why;
    },
  });

  // The server, started once a thread needs it. Why it didn't start, once it was there to try, is its row's "Last
  // time".
  async function startAcp() {
    if (!enabled) throw new Error("OpenCode is off on this machine.");
    try {
      return await acp.start();
    } catch (e) {
      lastError = e.message;
      throw e;
    }
  }

  // What OpenCode says while a turn runs, on the thread's steps, and as it replays a session it loads.
  function onUpdate({ sessionId: id, update: u }: { sessionId?: string; update?: Record<string, any> }) {
    if (!id || !u || !posts.has(id)) return;
    const c = conv(id);
    if (c.replay === "skip") return;
    const replaying = c.replay === "fold";
    const d = c.digest;
    const at = new Date().toISOString();
    switch (u.sessionUpdate) {
      case "user_message_chunk":
        // Only a replay says a person's message: a live prompt isn't sent back. A turn begins with it.
        if (!replaying || c.replayed === "user") return;
        c.replayed = "user";
        c.segment = null;
        c.reply = "";
        d.turn++;
        return;
      case "agent_message_chunk": {
        const text = u.content?.type === "text" ? String(u.content.text || "") : "";
        if (!text || (replaying && !text.trim())) return;
        c.replayed = "agent";
        if (!replaying) c.reply = c.replyOf === u.messageId && c.reply ? `${c.reply}${text}` : text;
        c.replyOf = u.messageId || null;
        if (c.segment) c.segment.text = `${c.segment.text || ""}${text}`;
        else {
          addSay(d, { id: `${PROC}-${d.turn}-${d.steps.length}`, at, text });
          c.segment = d.steps.at(-1) || null;
        }
        changed(id);
        return;
      }
      case "tool_call": {
        c.replayed = "tool";
        c.segment = null;
        if (!replaying) c.reply = "";
        c.calls.set(String(u.toolCallId), { ...u, args: u.rawInput });
        addTool(d, { id: String(u.toolCallId), at, name: String(u.name || u.title || "Tool"), args: u.rawInput, cwd: post(id)?.cwd });
        if (u.status === "completed" || u.status === "failed") done(id, u, at);
        changed(id);
        return;
      }
      case "tool_call_update": {
        // Its first update names a call better (a title with the path): kept for its Allow/Deny.
        const was = c.calls.get(String(u.toolCallId)) || {};
        c.calls.set(String(u.toolCallId), { ...was, ...u, args: { ...was.args, ...u.rawInput } });
        if (u.status !== "completed" && u.status !== "failed") return;
        done(id, u, at);
        changed(id);
        return;
      }
      case "plan":
        d.plan = (Array.isArray(u.entries) ? u.entries : []).map((e) => ({ text: String(e?.content ?? e?.text ?? ""), now: String(e?.content ?? e?.text ?? ""), status: e?.status }));
        changed(id);
        return;
      case "usage_update":
        if (Number.isFinite(u.used)) {
          d.context = u.used;
          changed(id);
        }
        return;
      case "session_info_update":
        // Its title, when it says one; its retry notices ride in `_meta` and are stage 2.
        if (typeof u.title === "string" && u.title.trim()) {
          d.ai_title = short(u.title, 120);
          changed(id);
        }
        return;
      // config_option_update, current_mode_update and available_commands_update are stage 2: models, modes and
      // commands aren't claimed by its caps yet.
      default:
        return;
    }
  }

  function done(id: string, u: Record<string, any>, at: string) {
    const out = outputOf(u);
    toolDone(conv(id).digest, String(u.toolCallId), { at, error: u.status === "failed" ? out || "Failed" : null, output: out });
  }

  // OpenCode asks before a tool runs: Allow/Deny on the thread, with the command or file the call was. Not a
  // thread's: it's cancelled (kit/acp.ts).
  function askPermission(p: { sessionId?: string; toolCall?: Record<string, any> }, key: string) {
    const id = p.sessionId;
    if (!id || !post(id)) return null;
    const tc = { ...conv(id).calls.get(String(p.toolCall?.toolCallId)), ...p.toolCall };
    const raw = tc.rawInput && typeof tc.rawInput === "object" ? tc.rawInput : {};
    const kind = String(tc.kind || "");
    const name = String(tc.name || "");
    const shell = kind === "execute" || /^(bash|pwsh|shell|exec|terminal)$/i.test(name);
    ctx.emit({
      e: "ask",
      thread: id,
      kind: "permission",
      request_id: key,
      title: "Allow this?",
      tool_name: shell ? "Terminal" : String(tc.title || name || NAME),
      detail: String(tc.title || `${NAME} wants to go ahead with this.`),
      preview: String(raw.command ?? raw.file_path ?? raw.path ?? raw.url ?? ""),
    });
    return id;
  }

  // The ACP server, with the thread's session open in it: loaded again by its id, with agentbook's tools, when it
  // isn't (after a restart, or after OpenCode stopped). What a load replays becomes its steps when agentbook has none.
  async function ready(id: string) {
    const a = await startAcp();
    if (a.open.has(id)) return a;
    const c = conv(id);
    const cwd = startFolder(post(id)?.cwd || os.homedir());
    const params = () => ({ sessionId: id, cwd, mcpServers: acp.equip(ctx, a, `${PROC}:${id}`, cwd) });
    c.replay = c.digest.steps.length ? "skip" : "fold";
    c.replayed = null;
    c.segment = null;
    try {
      if (a.caps.loadSession) await a.rpc.call("session/load", params(), 0);
      else if (a.caps.sessionCapabilities?.resume) await a.rpc.call("session/resume", params(), 0);
      else throw new Error(NO_RESUME);
      a.open.add(id);
    } finally {
      c.replay = null;
      c.replayed = null;
      c.segment = null;
    }
    changed(id);
    return a;
  }

  // A prompt as a turn: the thread works until OpenCode answers it, then says the turn's reply (what it said after
  // its last tool call).
  function turn(a: AcpServer, id: string, text: string) {
    const c = conv(id);
    const began = Date.now();
    c.busy = true;
    c.reply = "";
    c.replyOf = null;
    c.segment = null;
    c.digest.turn++;
    ctx.emit({ e: "turn.start", thread: id });
    a.rpc
      .call<AcpResult>("session/prompt", { sessionId: id, prompt: [{ type: "text", text }] }, 0)
      .then((r) => {
        if (c.reply.trim()) say(id, c.reply);
        else if (r?.stopReason && !["end_turn", "cancelled"].includes(r.stopReason)) failed(id, `${r.stopReason.replace(/_/g, " ")}.`);
        if (Number.isFinite(r?.usage?.totalTokens) && r.usage.totalTokens > 0) c.digest.context = r.usage.totalTokens;
      })
      .catch((e) => failed(id, e.message))
      .finally(() => {
        c.digest.worked += Date.now() - began;
        c.reply = "";
        c.replyOf = null;
        c.segment = null;
        c.busy = false;
        changed(id, true);
        ctx.emit({ e: "turn.end", thread: id });
      });
  }

  async function start({ cwd, prompt, shown = prompt, lid }: StartRequest) {
    // Without the command, say so before looking at the folder: that's the thing to install.
    if (!opencodeBin()) throw new Error(MISSING);
    startFolder(cwd);
    const a = await startAcp();
    // Its thread doesn't exist until OpenCode names the session: the tools write to the launch's until then.
    const r = await a.rpc.call<AcpResult>("session/new", { cwd, mcpServers: acp.equip(ctx, a, `launch:${lid}`, cwd) });
    const id = String(r?.sessionId || "");
    if (!id) throw new Error("OpenCode didn't say which session it made.");
    a.open.add(id);
    ctx.emit({ e: "thread", thread: id, agent: AGENT, agent_name: NAME, cwd, host: os.hostname().split(".")[0], launch: lid, started: new Date().toISOString(), prompt: short(prompt, 2000) });
    ctx.emit({ e: "message", thread: id, from: "human", via: "dash", text: shown, resume: lid });
    ctx.echo(id, prompt);
    turn(a, id, prompt);
    return { id };
  }

  async function send(id: string, text: string) {
    const a = await ready(id);
    turn(a, id, text);
  }

  async function interrupt(id: string) {
    if (!conv(id).busy) throw new Error(`${NAME} isn't working on this thread.`);
    acp.cancel(id);
  }

  // What was held for a thread while it worked goes once it's free.
  const flush = () => {
    for (const s of Object.values(ctx.state.sessions)) if (s.agent === AGENT && ctx.pending(s.id).length && !conv(s.id).busy) ctx.deliver(s.id);
  };

  return {
    id: AGENT,
    info: RUNTIMES.opencode,
    voice: NAME,
    echoes: "text",
    owns: (id) => id === AGENT && ctx?.state.agents[id]?.kind === AGENT,
    connect(c) {
      ctx = c;
      if (!enabled) return;
      if (opencodeBin() && !ctx.state.agents[AGENT]) ctx.emit({ e: "agent", agent: AGENT, name: NAME, kind: AGENT });
      // Allow/Deny asks from the OpenCode that stopped with agentbook: nothing can answer them now.
      for (const q of ctx.state.questions)
        if (!q.answered && q.request_id?.startsWith(`${ASKS}-`) && ctx.state.sessions[q.post]?.agent === AGENT) ctx.emit({ e: "fact", op: { t: "question.answer", qid: q.id, value: null, by: "gone" } });
      // A turn that ran when agentbook stopped ended with it: its ACP server was agentbook's child.
      for (const s of Object.values(ctx.state.sessions)) if (s.agent === AGENT && s.busy) ctx.emit({ e: "turn.end", thread: s.id });
      flush();
    },
    online: flush,
    providerChanged: async () => {
      await acp.reset();
      lastError = null;
    },
    health: () => ({ enabled, installed: !!opencodeBin(), connected: !!acp.current(), error: lastError }),
    // Its row on Add agents: found once the opencode command is here.
    row: () => {
      const here = !!opencodeBin();
      return {
        ok: enabled && here,
        status: !enabled ? "Off" : here ? "Ready" : "Not found",
        detail: !enabled ? "AGENTBOOK_OPENCODE=0 leaves it off." : !here ? MISSING : `Threads you start here run through OpenCode's ACP server, with the providers you've signed in to on this machine.${lastError ? ` Last time: ${lastError}` : ""}`,
      };
    },
    start,
    send,
    holds: (id) => conv(id).busy,
    answer: (id: string, e: PermissionEvent | AnswerEvent) => acp.answer(e),
    interrupt,
    read: async (id) => conv(id).digest,
    live: (s) => liveOf(posts.get(s.id)?.digest),
    summary: (s) => summaryOf(posts.get(s.id)?.digest, s),
    working: (id) => !!posts.get(id)?.busy,
    blocked: (s) => (!enabled ? "OpenCode is off on this machine." : !opencodeBin() ? MISSING : noResume && post(s.id) ? NO_RESUME : null),
    resumeCommand: () => null, // its ACP process has the session open; a terminal opencode on it too would be two writers
  };
}
