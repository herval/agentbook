// An Agent Client Protocol client (agentclientprotocol.com): JSON-RPC over a child's stdio, for runtimes that ship an
// ACP server (Hermes's `hermes acp`, dsh's `dsh --profile acp`, Antigravity's `agy acp`, Grok's `grok agent stdio`,
// and any generic ACP harness). It starts the server once it's needed, initializes it, gives the sessions it opens
// agentbook's tools, turns its permission requests into asks on their threads and their answers back into its options,
// and optionally serves ACP client `fs/*` and `terminal/*` capabilities.

import { spawn } from "node:child_process";
import type { ChildProcess, ChildProcessWithoutNullStreams } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { CODE_ROOT } from "../../../shared/bundle.ts";
import { createRpc } from "./rpc.ts";
import type { Rpc, RpcMessage } from "./rpc.ts";
import type { AnswerEvent, PermissionEvent } from "../../../shared/types.ts";
import type { RuntimeContext } from "../runtime.ts";

const BRIDGE = path.join(CODE_ROOT, "mcp", "http-bridge.ts");
const MAX_READ_BYTES = 2 * 1024 * 1024;
const MAX_TERM_OUTPUT = 1024 * 1024;
const DEFAULT_TERM_OUTPUT = 256 * 1024;

// An ACP server is agentbook's child, so a turn running when agentbook stops stops with it, and so do the background
// tasks it left. What a turn a restart cut off is picked up with, and what a thread whose background tasks it cut off
// is told: it won't hear when they end now.
export const CARRY_ON = "agentbook: agentbook restarted and cut your last turn off partway, so carry on where you left off.";
export const tasksCut = (titles: string[]) => {
  const one = titles.length === 1;
  return `agentbook: agentbook restarted while ${one ? "a background task" : "background tasks"} you left running ${one ? "was" : "were"} still going (${titles.map((t) => `\`${t}\``).join(", ")}), so you won't hear when ${one ? "it ends" : "they end"}. Check how far ${one ? "it" : "they"} got, then carry on.`;
};

// What an ACP server says it can do, as it answers initialize: whether it takes MCP servers over HTTP, loads or
// resumes sessions, and more.
export interface AcpCaps {
  loadSession?: boolean;
  mcpCapabilities?: { http?: boolean; sse?: boolean };
  sessionCapabilities?: { resume?: unknown; close?: unknown; list?: unknown };
  promptCapabilities?: { image?: boolean; embeddedContext?: boolean };
  [more: string]: unknown;
}
export interface AcpInit {
  protocolVersion?: number;
  agentInfo?: { name?: string; title?: string; version?: string };
  agentCapabilities?: AcpCaps;
  authMethods?: { id?: string; name?: string; description?: string; type?: string }[];
  _meta?: Record<string, unknown>;
}

// A permission option, as ACP gives them: allow_once, allow_always, reject_once, reject_always.
export interface AcpOption {
  kind?: string;
  optionId?: string;
  name?: string;
}

export interface AcpReadFileParams {
  sessionId?: string;
  path: string;
  line?: number;
  limit?: number;
}
export interface AcpWriteFileParams {
  sessionId?: string;
  path: string;
  content: string;
}
export interface AcpTerminalCreateParams {
  sessionId?: string;
  command: string;
  args?: string[];
  cwd?: string;
  env?: { name: string; value: string }[];
  outputByteLimit?: number;
}

interface ManagedTerminal {
  id: string;
  sessionId?: string;
  child: ChildProcess;
  buf: Buffer;
  limit: number;
  truncated: boolean;
  exited: boolean;
  exitCode: number | null;
  signal: string | null;
  done: Promise<{ exitCode: number | null; signal: string | null }>;
  killTimer?: ReturnType<typeof setTimeout>;
}

// The server, running: calls to it, whether it takes agentbook's tools by address (`http`), what else it said it can
// do (and all it answered initialize with: Grok's models and slash commands ride in its `_meta`), and the sessions
// open in it.
export interface AcpServer {
  child: ChildProcessWithoutNullStreams;
  rpc: Rpc;
  http: boolean;
  caps: AcpCaps;
  init: AcpInit;
  open: Set<string>;
  ready: Promise<AcpServer>;
  authenticate(methodId: string): Promise<unknown>;
  killTerminals(sessionId?: string): void;
}

export interface AcpOpts {
  // Who it is, for what it says: "Hermes", "dsh".
  name: string;
  // Its permission asks' keys start with this: "hm", "ds".
  prefix: string;
  // The command and its arguments, or null when it isn't installed (`missing` says so).
  command(): string | null;
  args: string[] | (() => string[]);
  env?: NodeJS.ProcessEnv | (() => NodeJS.ProcessEnv);
  cwd?: string;
  missing: string;
  // Opt-in client capabilities advertised during initialize (fs/* and terminal/*).
  clientCaps?: { fs?: boolean; terminal?: boolean };
  // Resolves a session's working directory for relative fs/* and terminal/* requests.
  sessionCwd?(sessionId: string): string | null | undefined;
  // Custom handlers for client capabilities when the runtime wants to gate or record them.
  onReadFile?(params: AcpReadFileParams): Promise<{ content: string }> | { content: string };
  onWriteFile?(params: AcpWriteFileParams): Promise<Record<string, unknown>> | Record<string, unknown>;
  onTerminalCreate?(params: AcpTerminalCreateParams): Promise<{ allow: boolean; reason?: string; cwd?: string } | void> | { allow: boolean; reason?: string; cwd?: string } | void;
  // How its errors read: their prefixes, to drop ("Internal error: <what went wrong>"), or what their data says.
  errorText?(message: string, data?: unknown): string;
  // A session/update notification.
  onUpdate?(params: Record<string, unknown>): void;
  // Another notification, one of its own (Grok's `_x.ai/session/update`).
  onNotice?(method: string, params: Record<string, unknown>): void;
  // A session/request_permission request: its session, the tool call it's about, its options. Return the thread it's
  // on to ask there, or null to cancel it.
  onPermission?(params: { sessionId?: string; toolCall?: Record<string, unknown>; options?: AcpOption[] }, key: string): unknown;
  // One it asked on a thread is over there with no answer from here: the call it was about ended.
  onAskClosed?(key: string): void;
  // It started (ready) or stopped (with why).
  onReady?(a: AcpServer): void;
  onExit?(why: string): void;
}

// A call known only by its title and _meta, which the model's words can fill in (a command that echoes
// "agentbook ab_post"), is one of agentbook's only when its kind is an MCP tool's ("other", or none): else a command,
// an edit or a fetch would go ahead unasked, and off the steps.
export const byTitleOnly = (u: Record<string, any> | null | undefined): boolean =>
  (!u?.kind || u.kind === "other") && !(Array.isArray(u?.content) && u.content.some((x: any) => x?.type === "diff"));

export function resolveAcpPath(filePath: string, base?: string | null): string {
  if (!filePath || typeof filePath !== "string") throw Object.assign(new Error("Missing file path."), { code: -32602 });
  return path.isAbsolute(filePath) ? path.resolve(filePath) : path.resolve(base || process.cwd(), filePath);
}

export function readTextFile(params: AcpReadFileParams, base?: string | null): { content: string } {
  const target = resolveAcpPath(params.path, base);
  const st = fs.statSync(target);
  if (!st.isFile()) throw Object.assign(new Error(`${target} is not a file.`), { code: -32000 });
  if (st.size > MAX_READ_BYTES) throw Object.assign(new Error(`${target} exceeds ${MAX_READ_BYTES} bytes.`), { code: -32000 });
  const raw = fs.readFileSync(target, "utf8");
  if (params.line == null && params.limit == null) return { content: raw };
  const lines = raw.split("\n");
  const start = Math.max(0, (Number(params.line) || 1) - 1);
  const end = params.limit != null && Number(params.limit) > 0 ? start + Number(params.limit) : lines.length;
  return { content: lines.slice(start, end).join("\n") };
}

export function writeTextFile(params: AcpWriteFileParams, base?: string | null): Record<string, unknown> {
  const target = resolveAcpPath(params.path, base);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, String(params.content ?? ""), "utf8");
  fs.renameSync(tmp, target);
  return {};
}

export function createAcp(o: AcpOpts) {
  let acp: AcpServer | null = null;
  const resetting = new WeakSet<AcpServer>();
  // Permission requests asked on threads, by their key: answered once you do.
  const asks = new Map<string, { a: AcpServer; id: RpcMessage["id"]; options: AcpOption[]; call?: unknown }>();

  function start(): Promise<AcpServer> {
    if (acp) return acp.ready;
    const cmd = o.command();
    if (!cmd) return Promise.reject(new Error(o.missing));
    const baseEnv = () => (typeof o.env === "function" ? o.env() : o.env || process.env);
    const args = typeof o.args === "function" ? o.args() : o.args;
    const child = spawn(cmd, args, { cwd: o.cwd, env: baseEnv(), stdio: ["pipe", "pipe", "pipe"] });
    let err = "";
    let alive = true;
    const terminals = new Map<string, ManagedTerminal>();

    function killTerminal(t: ManagedTerminal) {
      if (t.exited) return;
      try { t.child.kill("SIGTERM"); } catch {}
      if (!t.killTimer) {
        t.killTimer = setTimeout(() => {
          if (!t.exited) try { t.child.kill("SIGKILL"); } catch {}
        }, 2000);
        t.killTimer.unref?.();
      }
    }
    function killTerminals(sessionId?: string) {
      for (const [tid, t] of terminals) {
        if (sessionId && t.sessionId !== sessionId) continue;
        killTerminal(t);
        if (!sessionId) terminals.delete(tid);
      }
    }
    const replyAsync = (id: RpcMessage["id"], run: () => Promise<unknown> | unknown) => {
      Promise.resolve()
        .then(run)
        .then((res) => { if (alive) self.rpc.reply(id, res ?? {}); })
        .catch((e: Error & { code?: number }) => { if (alive) self.rpc.refuse(id, e?.message || "Request failed", typeof e?.code === "number" ? e.code : -32000); });
    };

    const self = {
      child,
      http: false,
      caps: {},
      init: {},
      open: new Set<string>(),
      authenticate: (methodId: string) => self.rpc.call("authenticate", { methodId }),
      killTerminals,
    } as AcpServer;

    self.rpc = createRpc({
      name: o.name,
      send: (json) => child.stdin.write(json + "\n"),
      errorText: o.errorText,
      onMessage: (m) => {
        if (m.method === "session/update") {
          const u = m.params?.update as { sessionUpdate?: string; status?: string; toolCallId?: string } | undefined;
          if (o.onAskClosed && u?.sessionUpdate === "tool_call_update" && u.toolCallId && (u.status === "failed" || u.status === "completed"))
            for (const [key, x] of asks) if (x.a === self && x.call === u.toolCallId) (asks.delete(key), o.onAskClosed(key));
          o.onUpdate?.(m.params || {});
          return true;
        }
        if (m.method === "session/request_permission") {
          const p = (m.params || {}) as Parameters<AcpOpts["onPermission"]>[0];
          const key = `${o.prefix}-${m.id}`;
          asks.set(key, { a: self, id: m.id, options: p.options || [], call: p.toolCall?.toolCallId });
          if (!o.onPermission?.(p, key)) cancel(key);
          return true;
        }
        if (m.id != null && o.clientCaps?.fs) {
          if (m.method === "fs/read_text_file") {
            const p = (m.params || {}) as unknown as AcpReadFileParams;
            replyAsync(m.id, () => (o.onReadFile ? o.onReadFile(p) : readTextFile(p, p.sessionId ? o.sessionCwd?.(p.sessionId) : null)));
            return true;
          }
          if (m.method === "fs/write_text_file") {
            const p = (m.params || {}) as unknown as AcpWriteFileParams;
            replyAsync(m.id, () => (o.onWriteFile ? o.onWriteFile(p) : writeTextFile(p, p.sessionId ? o.sessionCwd?.(p.sessionId) : null)));
            return true;
          }
        }
        if (m.id != null && o.clientCaps?.terminal) {
          if (m.method === "terminal/create") {
            const p = (m.params || {}) as unknown as AcpTerminalCreateParams;
            replyAsync(m.id, async () => {
              if (!p?.command || typeof p.command !== "string") throw Object.assign(new Error("Missing terminal command."), { code: -32602 });
              const gate = o.onTerminalCreate ? (await o.onTerminalCreate(p)) || null : null;
              if (gate && gate.allow === false) throw Object.assign(new Error(gate.reason || "Terminal command denied."), { code: -32000 });
              const cwd = gate?.cwd || p.cwd || (p.sessionId ? o.sessionCwd?.(p.sessionId) : undefined) || undefined;
              const env: NodeJS.ProcessEnv = { ...baseEnv() };
              for (const entry of Array.isArray(p.env) ? p.env : []) if (entry?.name) env[entry.name] = String(entry.value ?? "");
              const limit = Math.min(Math.max(1024, Number(p.outputByteLimit) || DEFAULT_TERM_OUTPUT), MAX_TERM_OUTPUT);
              const proc = Array.isArray(p.args)
                ? spawn(p.command, p.args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] })
                : spawn(process.platform === "win32" ? "cmd" : "/bin/sh", [process.platform === "win32" ? "/c" : "-c", p.command], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
              const tid = `term-${crypto.randomUUID()}`;
              let finish: (r: { exitCode: number | null; signal: string | null }) => void;
              const done = new Promise<{ exitCode: number | null; signal: string | null }>((resolve) => { finish = resolve; });
              const term: ManagedTerminal = { id: tid, sessionId: p.sessionId, child: proc, buf: Buffer.alloc(0), limit, truncated: false, exited: false, exitCode: null, signal: null, done };
              const append = (chunk: Buffer) => {
                const combined = term.buf.length ? Buffer.concat([term.buf, chunk]) : chunk;
                if (combined.length > term.limit) {
                  term.buf = combined.subarray(combined.length - term.limit);
                  term.truncated = true;
                } else {
                  term.buf = combined;
                }
              };
              proc.stdout?.on("data", append);
              proc.stderr?.on("data", append);
              const end = (exitCode: number | null, signal: string | null) => {
                if (term.exited) return;
                term.exited = true;
                term.exitCode = exitCode;
                term.signal = signal;
                if (term.killTimer) clearTimeout(term.killTimer);
                finish({ exitCode, signal });
              };
              proc.on("error", (e) => {
                append(Buffer.from(`${e.message}\n`));
                end(127, null);
              });
              proc.on("exit", (code, sig) => end(code, sig));
              terminals.set(tid, term);
              return { terminalId: tid };
            });
            return true;
          }
          if (m.method === "terminal/output") {
            const tid = String(m.params?.terminalId || "");
            replyAsync(m.id, () => {
              const t = terminals.get(tid);
              if (!t) throw Object.assign(new Error(`Unknown terminal ${tid}.`), { code: -32000 });
              return { output: t.buf.toString("utf8"), truncated: t.truncated, ...(t.exited ? { exitStatus: { exitCode: t.exitCode, signal: t.signal } } : {}) };
            });
            return true;
          }
          if (m.method === "terminal/wait_for_exit") {
            const tid = String(m.params?.terminalId || "");
            replyAsync(m.id, async () => {
              const t = terminals.get(tid);
              if (!t) throw Object.assign(new Error(`Unknown terminal ${tid}.`), { code: -32000 });
              return await t.done;
            });
            return true;
          }
          if (m.method === "terminal/kill") {
            const tid = String(m.params?.terminalId || "");
            replyAsync(m.id, () => {
              const t = terminals.get(tid);
              if (!t) throw Object.assign(new Error(`Unknown terminal ${tid}.`), { code: -32000 });
              killTerminal(t);
              return {};
            });
            return true;
          }
          if (m.method === "terminal/release") {
            const tid = String(m.params?.terminalId || "");
            replyAsync(m.id, () => {
              const t = terminals.get(tid);
              if (t) {
                killTerminal(t);
                terminals.delete(tid);
              }
              return {};
            });
            return true;
          }
        }
        if (m.id == null && o.onNotice) {
          o.onNotice(m.method, (m.params || {}) as Record<string, unknown>);
          return true;
        }
      },
    });
    child.stdin.on("error", () => {}); // it stopped: "exit" says so
    child.on("error", (e: NodeJS.ErrnoException) => self.rpc.fail(new Error(e.code === "ENOENT" ? o.missing : e.message)));
    child.on("exit", (code) => {
      alive = false;
      killTerminals();
      const why = err.trim().split("\n").filter(Boolean).at(-1);
      const said = `${o.name}'s ACP server stopped${why ? `: ${why.slice(0, 200)}` : code ? ` (exit ${code})` : "."}`;
      self.rpc.fail(new Error(said));
      for (const [k, x] of asks) if (x.a === self) asks.delete(k);
      if (acp === self) acp = null;
      if (!resetting.has(self)) o.onExit?.(said);
    });
    child.stderr.on("data", (d) => (err = (err + d).slice(-4000))); // its logs, for when it stops
    readline.createInterface({ input: child.stdout }).on("line", (line) => self.rpc.line(line));
    const fsOn = !!o.clientCaps?.fs;
    const termOn = !!o.clientCaps?.terminal;
    self.ready = self.rpc.call<AcpInit>("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: fsOn, writeTextFile: fsOn }, terminal: termOn }, clientInfo: { name: "agentbook", version: "2" } }, 60e3).then((r) => {
      self.init = r || {};
      self.caps = r?.agentCapabilities || {};
      self.http = !!self.caps.mcpCapabilities?.http;
      o.onReady?.(self);
      return self;
    });
    self.ready.catch(() => child.kill());
    acp = self;
    return self.ready;
  }

  // agentbook's MCP server for a session, writing to its post (`proc`), as ACP hands an agent MCP servers: by its
  // address when the server said it takes HTTP ones, else as a command, which every ACP agent runs. (A bridge reads
  // this machine's key itself, as a command line is anyone's to see.)
  function equip(ctx: Pick<RuntimeContext, "mcp">, a: AcpServer, proc: string, cwd: string) {
    const { url } = ctx.mcp(proc, cwd, { bridged: !a.http });
    const home = process.env.AGENTBOOK_HOME;
    return [a.http ? { type: "http", name: "agentbook", url, headers: [] } : { name: "agentbook", command: process.execPath, args: [BRIDGE, url], env: home ? [{ name: "AGENTBOOK_HOME", value: home }] : [] }];
  }

  // Allow/Deny on a thread, back to the server as the option it offered for it. False when it isn't one of its asks.
  function answer(e: PermissionEvent | AnswerEvent): boolean {
    if (e.type !== "permission") return false;
    const x = asks.get(e.request_id);
    if (!x) return false;
    asks.delete(e.request_id);
    const yes = e.behavior === "allow";
    const pick = x.options.find((p) => (yes ? p.kind === "allow_once" || p.optionId === "allow_once" : p.kind === "reject_once" || p.optionId === "deny")) || x.options.find((p) => (yes ? /^allow/ : /^(reject|deny)/).test(p.kind || p.optionId || ""));
    x.a.rpc.reply(x.id, { outcome: pick ? { outcome: "selected", optionId: pick.optionId } : { outcome: "cancelled" } });
    return true;
  }
  function cancel(key: string) {
    const x = asks.get(key);
    if (!x) return;
    asks.delete(key);
    x.a.rpc.reply(x.id, { outcome: { outcome: "cancelled" } });
  }

  return {
    start,
    async reset() {
      const old = acp;
      if (!old) return;
      resetting.add(old);
      acp = null;
      old.killTerminals();
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => old.child.kill("SIGKILL"), 2000);
        old.child.once("exit", () => { clearTimeout(timeout); resolve(); });
        old.child.kill();
      });
    },
    current: () => acp,
    equip,
    answer,
    // Stop a session's turn.
    cancel: (sessionId: string) => {
      acp?.killTerminals(sessionId);
      acp?.rpc.notify("session/cancel", { sessionId });
    },
    asking: (key: string) => asks.has(key),
  };
}
export type Acp = ReturnType<typeof createAcp>;
