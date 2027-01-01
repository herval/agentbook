// Page routines, run: a routine's code is a child process on this machine, under Node's permission model, that
// reaches only the MCP tools and commands its reach names (plugin/shared/routines.ts says what a routine is).

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createMcp } from "./mcp-client.ts";
import { toolData } from "./toon.ts";
import { allowNetFlags } from "../lib/node-flags.ts";
import { reachFrom, reachText, TIMEOUT_MAX_MS, TIMEOUT_MS } from "../shared/routines.ts";
import { CODE_ROOT } from "../shared/bundle.ts";

export * from "../shared/routines.ts";

// Its own file even in the bundle: Node's permission model lets the run read only it and the routine.
const RUNNER = fs.realpathSync(path.join(CODE_ROOT, "cli", "routine-runner.ts"));
const str = (v, max) => (v == null ? "" : String(v).slice(0, max));

/* ---------- running them ---------- */

const hash = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 16);

// A run of a routine's code: its routine (`rid`), its code and reach, what it kept from its last run (`memo`, and
// `last`, what it returned), and its page's widgets. `root`: the folder its MCP servers are read for, and its
// commands run in.
export interface ExecuteArgs {
  input?: unknown;
  signal?: AbortSignal;
  toolRoot?: string | null;
  rid?: string;
  code: string;
  reach: unknown;
  memo?: Record<string, unknown> | null;
  last?: unknown;
  timeout?: number;
  widgets?: unknown;
  root?: string | null;
  filters?: Record<string, unknown> | null;
  ranges?: Record<string, unknown> | null;
  params?: Record<string, unknown> | null;
  live?: boolean;
  // A watcher's run: what started and stopped matching (data from the source, never instructions).
  event?: Record<string, unknown> | null;
}
// What the runner sends (routine-runner.ts): how it ended ("done", "fail"), or a request to answer by its id
// ("tool": an MCP tool, "sh": a command).
type FromRunner =
  | { type: "done"; out: unknown; memo: Record<string, unknown>; log: string }
  | { type: "fail"; error: string; log: string }
  | { type: "tool"; id: number; server: string; tool: string; args: unknown }
  | { type: "sh"; id: number; command: string; args?: string[]; timeout?: number };
// How a run ended, as the runner's messages (or its process) said.
interface Ended {
  ok: boolean;
  out?: unknown;
  memo?: Record<string, unknown>;
  log?: string;
  error?: string;
}

// The runner: a routine's code, once, as a child process under Node's permission model, reaching only the MCP
// tools and commands its reach names. What it returned comes back as it is, with its log: the server checks it
// against the page (checkRun) and writes it.
export function createRoutineRunner({ home, log = () => {} }: { home: string; log?: (line: string) => void }) {
  const mcp = createMcp();
  const dir = path.join(home, "cli", "routine-code");

  // A live run (its page is open) also gets what's picked on the page: { filters, ranges, params, live }.
  async function execute({ rid, code, reach, memo, last, input, signal, timeout, widgets = {}, root = null, toolRoot = root, filters = null, ranges = null, params = null, live = false, event = null }: ExecuteArgs) {
    signal?.throwIfAborted();
    const started = Date.now();
    fs.mkdirSync(path.join(dir, rid || "new"), { recursive: true });
    // Its real path: the permission model allows exactly the path it's given, and /tmp, /var… are symlinks.
    const file = path.join(fs.realpathSync(path.join(dir, rid || "new")), `${hash(code)}.mjs`);
    fs.writeFileSync(file, code);
    const allowed = reachFrom(reach);
    const result = await new Promise<Ended>((resolve) => {
      const env = { PATH: process.env.PATH || "/usr/bin:/bin", HOME: process.env.HOME || "", LANG: process.env.LANG || "en_US.UTF-8", TZ: process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone };
      const child = spawn(process.execPath, ["--permission", ...allowNetFlags(), "--no-warnings", `--allow-fs-read=${RUNNER}`, `--allow-fs-read=${file}`, "--max-old-space-size=256", RUNNER], { stdio: ["ignore", "ignore", "pipe", "ipc"], env, cwd: path.dirname(file) });
      let stderr = "";
      let done: Ended | null = null;
      const work = new AbortController();
      const active = new Set<Promise<unknown>>();
      const stop = () => end({ ok: false, error: "Code stopped." });
      const end = (x: Ended) => {
        if (done) return;
        done = x;
        signal?.removeEventListener("abort", stop);
        clearTimeout(timer);
        work.abort();
        try {
          child.kill("SIGKILL");
        } catch {}
        void Promise.allSettled([...active]).then(() => resolve(x));
      };
      const ms = Math.min(TIMEOUT_MAX_MS, timeout || TIMEOUT_MS);
      const timer = setTimeout(() => end({ ok: false, error: `It took longer than ${Math.round(ms / 1000)} s, so it was stopped.` }), ms);
      signal?.addEventListener("abort", stop, { once: true });
      child.stderr.on("data", (d) => (stderr = (stderr + d).slice(-4000)));
      child.on("error", (e) => end({ ok: false, error: `It couldn't start: ${e.message}` }));
      // Its last message can come in just after it exits.
      child.on("exit", (code, signal) => setTimeout(() => end({ ok: false, error: `It stopped before it returned (${signal || `exit code ${code}`}).${stderr.trim() ? `\n${stderr.trim().split("\n").slice(-6).join("\n")}` : ""}` }), 100));
      child.on("message", async (msg) => {
        if (done) return;
        const m = msg as FromRunner;
        const kind: string = m.type;
        if (m.type === "done") return end({ ok: true, out: m.out, memo: m.memo, log: m.log });
        if (m.type === "fail") return end({ ok: false, error: m.error, log: m.log });
        const reply = (value: unknown, error?: string) => !done && child.connected && child.send({ type: "reply", id: m.id, ...(error ? { error } : { value }) });
        try {
          if (m.type === "tool") {
            if (!allowed.tools.includes(`${m.server}/${m.tool}`)) throw new Error(`It may not call ${m.server}/${m.tool}: that's not in its reach (${reachText(allowed)}).`);
            const r = await mcp.call(m.server, m.tool, m.args, { root: toolRoot, signal: work.signal, timeout: Math.max(5e3, ms - (Date.now() - started)) });
            if (r.isError) throw new Error(`${m.tool}: ${r.text.slice(0, 500)}`);
            return reply({ text: r.text, data: r.structured ?? toolData(r.text) });
          }
          if (m.type === "sh") {
            const name = path.basename(m.command);
            if (!allowed.commands.includes(name) || name !== m.command) throw new Error(`It may not run ${m.command}: that's not in its reach (${reachText(allowed)}).`);
            // The same scrubbed env the routine's own child gets: a command it reaches never sees the daemon's
            // environment (AGENTBOOK_SECRET_KEY, cloud tokens, …).
            const command = runCommand(m, root, env, work.signal);
            active.add(command);
            try { return reply(await command); }
            finally { active.delete(command); }
          }
          throw new Error(`Unknown request ${kind}.`);
        } catch (e) {
          reply(null, e.message);
        }
      });
      child.send({ type: "run", file, page: widgets, memo: memo || {}, last, input, now: Date.now(), tz: env.TZ, ...(live ? { filters: filters || {}, ranges: ranges || {}, params: params || {}, live: true } : {}), ...(event ? { event } : {}) });
    });
    const ms = Date.now() - started;
    if (!result.ok) return { ok: false, ms, error: str(result.error, 2000), log: result.log || "" };
    return { ok: true, ms, log: result.log || "", out: result.out ?? null, memo: result.memo };
  }

  return { execute };
}

// Commands are in their own process group on Unix, so stopping a script also
// stops the command's subprocesses before another visit can take the folder.
function runCommand(m: Extract<FromRunner, { type: "sh" }>, cwd: string | null, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  return new Promise<{ stdout: string; stderr: string; code: number }>((resolve) => {
    signal.throwIfAborted();
    const group = process.platform !== "win32";
    const child = spawn(m.command, m.args || [], { cwd: cwd || undefined, env, detached: group, stdio: ["ignore", "pipe", "pipe"] });
    let killed = false, error = "";
    const cancel = () => {
      if (killed || !child.pid) return;
      killed = true;
      try {
        if (group) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {}
    };
    const limit = setTimeout(cancel, Math.min(120e3, Number(m.timeout) * 1000 || 30e3));
    signal.addEventListener("abort", cancel, { once: true });
    const read = (pipe: NodeJS.ReadableStream) => {
      const chunks: Buffer[] = [];
      let total = 0;
      pipe.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total <= 5 * 1024 * 1024) chunks.push(chunk);
        else cancel();
      });
      return () => Buffer.concat(chunks).toString();
    };
    const stdout = read(child.stdout), stderr = read(child.stderr);
    child.once("error", (e) => { error = e.message; });
    child.once("close", (code) => {
      clearTimeout(limit);
      signal.removeEventListener("abort", cancel);
      resolve({ stdout: stdout(), stderr: stderr() || error, code: killed || error ? 1 : code ?? 1 });
    });
  });
}
