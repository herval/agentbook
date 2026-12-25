// The MCP servers on Connectors that are programs (plugin/shared/mcp-local.ts), run here for this machine's threads: Browser
// MCP, which works in this machine's Chrome. agentbook's server says yes to a call and names one of them by its id; which
// package, which version and what runs is this code's own.
//
// The package is installed the first time a thread calls it, by npm, in a folder of its own under agentbook-cli's, without
// running any package's install scripts. Each thread has its own copy running (two threads' tabs aren't mixed), in the
// thread's folder, and it's stopped once it hasn't been called for a while. It ends with agentbook-cli too: its stdin closes.

import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mcpClient } from "../shared/mcp-client.ts";
import type { McpAnswer, McpClient, McpError, McpFetch } from "../shared/mcp-client.ts";
import { LOCAL_CALL_MS } from "../shared/mcp-local.ts";
import type { LocalMcp } from "../shared/mcp-local.ts";
import { onPath } from "./runtimes/kit/spawn.ts";

const IDLE_MS = 10 * 60e3;
const INSTALL_MS = 100e3;
const LINE_MAX = 64 * 1048576; // the most a program may say at once

// What a program is started with of this one's environment: agentbook-cli's own has keys in it, and it's not agentbook's code.
const PASSED = /^(PATH|HOME|USER|LOGNAME|SHELL|TMPDIR|LANG|LC_\w+|TZ|DISPLAY|WAYLAND_DISPLAY|XDG_\w+|https?_proxy|no_proxy|all_proxy|NODE_EXTRA_CA_CERTS|npm_config_\w+|BROWSER_MCP_\w+)$/i;
const passed = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([k]) => PASSED.test(k)));

// What went wrong before the program had the call: it didn't run, so the yes it had still holds.
const unsent = (message: string) => Object.assign(new Error(message), { unsent: true });

// A child's stdin and stdout as the client's requests (mcp-client.ts): each a line of JSON, answered by the line with its id.
function overStdio(name: string, child: ChildProcess): McpFetch {
  const waiting = new Map<number | string, { yes: (line: string) => void; no: (e: Error) => void }>();
  let ended: Error | null = null;
  const end = (why: string) => {
    ended ||= new Error(why);
    for (const w of waiting.values()) w.no(ended);
    waiting.clear();
  };
  let parts: string[] = [];
  let size = 0;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (d: string) => {
    const lines = d.split("\n");
    for (const [i, l] of lines.entries()) {
      size += l.length;
      if (size > LINE_MAX) {
        end(`${name} answered with over ${LINE_MAX / 1048576} MB.`);
        return void child.kill();
      }
      parts.push(l);
      if (i === lines.length - 1) break;
      const line = parts.join("");
      parts = [];
      size = 0;
      let id: number | string | undefined;
      try {
        const m = JSON.parse(line);
        // (One with a method is a request or a notice of the program's own: agentbook offers it nothing to ask for.)
        if (m && typeof m === "object" && m.method === undefined) id = m.id;
      } catch {}
      waiting.get(id)?.yes(line);
      waiting.delete(id);
    }
  });
  child.stdin.on("error", () => {});
  child.on("error", (e) => end(`${name} didn't start: ${e.message}`));
  child.on("exit", (code, signal) => end(`${name} stopped (${signal || `exit ${code}`}).`));
  return (_url, init) =>
    new Promise((resolve, reject) => {
      if (ended) return reject(ended);
      const { id } = JSON.parse(init.body) as { id?: number };
      const answer = (status: number, body: string) => resolve({ status, headers: { get: (h) => (h.toLowerCase() === "content-type" ? "application/json" : null) }, body: (async function* () { yield Buffer.from(body); })() });
      if (id !== undefined) {
        const late = () => {
          waiting.delete(id);
          reject(init.signal.reason);
        };
        init.signal.addEventListener("abort", late, { once: true });
        const done = <T,>(then: (x: T) => void) => (x: T) => (init.signal.removeEventListener("abort", late), then(x));
        waiting.set(id, { yes: done((line: string) => answer(200, line)), no: done(reject) });
      }
      child.stdin.write(`${init.body}\n`);
      if (id === undefined) answer(202, "");
    });
}

function npmInstall(to: string, what: string): Promise<void> {
  const npm = onPath("npm");
  if (!npm) return Promise.reject(unsent(`${what} needs npm, which isn't on ${os.hostname().replace(/\.local$/, "")}. Install Node.js there, from nodejs.org.`));
  return new Promise((resolve, reject) => {
    const child = spawn(npm, ["install", "--prefix", to, "--ignore-scripts", "--no-audit", "--no-fund", "--save-exact", what], { cwd: to, stdio: ["ignore", "ignore", "pipe"], env: { ...passed(), NO_COLOR: "1" }, timeout: INSTALL_MS });
    let said = "";
    child.stderr.on("data", (d) => (said = (said + d).slice(-2000)));
    child.on("error", (e) => reject(unsent(`Couldn't install ${what}: ${e.message}`)));
    child.on("close", (code) => (code === 0 ? resolve() : reject(unsent(`Couldn't install ${what}: ${said.trim().split("\n").filter((l) => !/complete log|\.log$/.test(l)).at(-1) || `npm ended with ${code ?? "no answer"}`}`))));
  });
}

interface Running {
  child: ChildProcess;
  client: McpClient;
  idle: NodeJS.Timeout | null;
  busy: number;
}
// `home`: agentbook-cli's own folder. `AGENTBOOK_BROWSERMCP_MCP` (and so on) names another program for one, by its path: a build
// of your own, or the tests' stand-in.
export function createLocalMcps({ home, log }: { home: string; log: (line: string) => void }) {
  const running = new Map<string, Running>(); // by the server and the thread
  const installing = new Map<string, Promise<string>>();

  async function install(l: LocalMcp): Promise<string> {
    const dir = path.join(home, "mcp", `${l.id}-${l.version}`);
    const main = (at: string) => path.join(at, "node_modules", ...l.pkg.split("/"), l.main);
    if (fs.existsSync(main(dir))) return main(dir);
    // Made beside where it goes, so a folder there is a whole one.
    const making = `${dir}.${crypto.randomBytes(4).toString("hex")}`;
    fs.mkdirSync(making, { recursive: true, mode: 0o700 });
    try {
      await npmInstall(making, `${l.pkg}@${l.version}`);
      if (!fs.existsSync(main(making))) throw unsent(`${l.pkg}@${l.version} has no ${l.main}.`);
      fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(making, dir);
      log(`mcp: installed ${l.pkg}@${l.version}`);
      return main(dir);
    } finally {
      fs.rmSync(making, { recursive: true, force: true });
    }
  }
  function programOf(l: LocalMcp): Promise<string> {
    const own = process.env[`AGENTBOOK_${l.id.toUpperCase()}_MCP`];
    if (own) return Promise.resolve(own);
    if (!installing.has(l.id)) installing.set(l.id, install(l).finally(() => installing.delete(l.id)));
    return installing.get(l.id);
  }

  function stop(key: string, r: Running) {
    clearTimeout(r.idle);
    if (running.get(key) === r) running.delete(key);
    // Its end of the connection closed, as it expects to be told; killed if it stays.
    r.child.stdin.end();
    setTimeout(() => r.child.kill(), 6000).unref();
  }
  async function started(l: LocalMcp, key: string, cwd: string): Promise<Running> {
    const program = await programOf(l);
    const had = running.get(key);
    if (had) return had;
    const child = spawn(process.execPath, [program], { cwd, stdio: ["pipe", "pipe", "ignore"], env: passed() });
    const r: Running = { child, client: mcpClient({ name: l.name, url: `local:${l.id}`, fetch: overStdio(l.name, child) }), idle: null, busy: 0 };
    running.set(key, r);
    child.on("exit", () => running.get(key) === r && stop(key, r));
    child.on("error", () => running.get(key) === r && stop(key, r));
    return r;
  }

  return {
    // A thread's call. Throws with `unsent` when the program never had it.
    async call(l: LocalMcp, post: string, cwd: string | null, tool: string, args: Record<string, unknown>): Promise<McpAnswer> {
      const key = `${l.id} ${post}`;
      const at = Date.now();
      const r = await started(l, key, cwd && fs.existsSync(cwd) ? cwd : os.homedir());
      clearTimeout(r.idle);
      r.busy++;
      try {
        await r.client.hello().catch((e) => {
          throw unsent(e.message);
        });
        return await r.client.call(tool, args, { timeout: Math.max(LOCAL_CALL_MS - (Date.now() - at), 20e3) });
      } catch (e) {
        // One that didn't answer may still be at it: with its session gone, it isn't.
        if (e.unsent || (e as McpError).code === "timeout") stop(key, r);
        throw e;
      } finally {
        r.busy--;
        if (!r.busy && running.get(key) === r) (r.idle = setTimeout(() => stop(key, r), IDLE_MS)).unref();
      }
    },
  };
}
