// agentbook as one of Hermes's channels, like Telegram: a plugin of Hermes's (plugin/hermes/agentbook), installed from
// the machine's page into this Hermes home's plugins/ folder, which its gateway loads. None of Hermes's files change.
//
// - The gateway dials a socket here, in agentbook's own folder, and both ends prove they have the key the install wrote
//   beside the plugin (link.json) before either takes anything. The messages are in the plugin's adapter.py.
// - What a chat's thread shows still comes from Hermes's database (hermes.ts). Over the socket go what you write, Stop,
//   Allow/Deny and answers, and back come turns, questions, agentbook's tools' calls (its files too), and what Hermes
//   says that its database hasn't (what a slash command printed, a notice, a job's result).
// - The plugin's copy is written again when this agentbook's differs (its code, or its tools), and Hermes told.

import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import readline from "node:readline";
import { PLUGIN_ROOT } from "../../../lib/common.ts";
import { CLI_HOME } from "../../../shared/store.ts";
import { agentDataHome, bindAgentCallback } from "../../agent-context.ts";
import type { ChannelState } from "../../../shared/runtimes.ts";
import type { RuntimeContext } from "../runtime.ts";
import type { HermesModel } from "./models.ts";

const SOURCE = () => path.join(PLUGIN_ROOT, "hermes", "agentbook");
const CODE = ["plugin.yaml", "__init__.py", "adapter.py"];
const LINK = "link.json";
const TOOLS = "tools.json";
const TAKE_MS = 15e3;
// How long the gateway may be gone (it restarts, or agentbook just did) before a thread says it is.
const GONE_MS = Number(process.env.AGENTBOOK_HERMES_GONE_MS) || 30e3;

// What the gateway asks on a chat: Allow/Deny of a command, a question, or whether a slash command goes on.
export interface ChannelAsk {
  chat: string;
  kind: "approve" | "question" | "confirm";
  session: string;
  request?: string;
  command?: string;
  choices?: string[];
  why?: string;
  ask?: string;
  confirm?: string;
  question?: string;
}
export interface ChannelPost {
  chat: string;
  id: string;
  text: string;
  job?: string | null;
  // Said on its own after a turn, about itself (its self-improvement review's note): not a message.
  aside?: boolean;
}
export interface ToolAnswer {
  text: string;
  error?: boolean;
}
interface Handlers {
  linked(): void;
  turn(chat: string, on: boolean): void;
  post(p: ChannelPost): void;
  ask(a: ChannelAsk): void;
  call(chat: string, tool: string, args: Record<string, unknown>, cwd: string | null): Promise<ToolAnswer>;
  commands(lines: string[]): void;
  models(list: HermesModel[], starts: { model: string; provider: string } | null): void;
}
interface Options {
  home: () => string;
  bin: () => string;
  args: () => string[];
  env: () => NodeJS.ProcessEnv;
  ctx: () => RuntimeContext;
  on: Handlers;
}

const prove = (token: string, who: string, nonce: string) => crypto.createHmac("sha256", token).update(`${who}:${nonce}`).digest("hex");
const same = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const readJson = (file: string) => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const read = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};
const write = (file: string, text: string, mode = 0o644) => {
  fs.writeFileSync(`${file}.tmp`, text, { mode });
  fs.renameSync(`${file}.tmp`, file);
};
// A socket's path has a limit of its own, about 100 bytes: one too long goes in /tmp, named for the path it had.
function socketPath() {
  const own = path.join(agentDataHome(CLI_HOME), "hermes.sock");
  return Buffer.byteLength(own) < 100 ? own : path.join("/tmp", `agentbook-${crypto.createHash("sha256").update(own).digest("hex").slice(0, 16)}.sock`);
}

export function createChannel({ home, bin, args, env, ctx, on }: Options) {
  const socket = socketPath();
  const dir = () => path.join(home(), "plugins", "agentbook");
  const log = (text: string) => ctx()?.log(`hermes channel: ${text}`);
  let server: net.Server | null = null;
  let line: net.Socket | null = null; // the gateway's
  let gone = Date.now(); // since when it's been without one
  let doing: "installing" | "removing" | null = null;
  let error: string | null = null;
  const taking = new Map<string, () => void>(); // messages the gateway hasn't said it has

  // The key of the install that's this agentbook's; another's (a second agentbook on this machine) isn't.
  const link = (): { socket: string; token: string } | null => {
    const kept = readJson(path.join(dir(), LINK));
    return kept?.socket === socket && typeof kept.token === "string" ? kept : null;
  };
  const installed = () => !!link();
  const connected = () => !!line;
  const away = () => !line && Date.now() - gone > GONE_MS;
  // Without a gateway from now on: what shows says so once that has lasted.
  function left() {
    gone = Date.now();
    setTimeout(bindAgentCallback(() => away() && on.linked()), GONE_MS + 50).unref();
  }

  /* ---------- the socket ---------- */

  function listen() {
    if (server) return;
    fs.mkdirSync(path.dirname(socket), { recursive: true });
    // One left by an agentbook-cli that was killed.
    try {
      if (fs.lstatSync(socket).isSocket()) fs.unlinkSync(socket);
    } catch {}
    server = net.createServer(bindAgentCallback((s: net.Socket) => take(s)));
    server.on("error", (e) => {
      log(`couldn't listen: ${e.message}`);
      server = null;
    });
    server.listen(socket, () => {
      try {
        fs.chmodSync(socket, 0o600);
      } catch {}
    });
    server.unref();
  }
  function stop() {
    line?.destroy();
    server?.close();
    server = null;
  }
  const say = (s: net.Socket, t: string, what: Record<string, unknown>) => void s.write(`${JSON.stringify({ t, ...what })}\n`);

  function take(s: net.Socket) {
    let known = false;
    let once = false;
    const impatient = setTimeout(() => !known && s.destroy(), 10e3);
    s.on("error", () => {});
    s.on("close", bindAgentCallback(() => {
      clearTimeout(impatient);
      if (line !== s) return;
      line = null;
      left();
      log("the gateway is gone");
      on.linked();
    }));
    readline.createInterface({ input: s }).on("line", bindAgentCallback((raw: string) => {
      let m: Record<string, any>;
      try {
        m = JSON.parse(raw);
      } catch {
        return void s.destroy();
      }
      if (!known) {
        const token = link()?.token;
        if (m.t !== "hello" || !token || !same(String(m.proof), prove(token, "hermes", String(m.nonce)))) return void s.destroy();
        known = true;
        once = !!m.once;
        say(s, "ready", { proof: prove(token, "agentbook", String(m.nonce)) });
        if (once) return;
        const old = line;
        line = s;
        old?.destroy();
        log("the gateway is connected");
        return on.linked();
      }
      try {
        hear(s, m);
      } catch (e) {
        log(`${m.t}: ${e.message}`);
      }
    }));
  }
  function hear(s: net.Socket, m: Record<string, any>) {
    if (m.t === "took") return taking.get(m.id)?.();
    if (m.t === "turn") return on.turn(String(m.chat), !!m.on);
    if (m.t === "post") return on.post({ chat: String(m.chat), id: String(m.id), text: String(m.text ?? ""), job: m.job || null, aside: !!m.aside });
    if (m.t === "ask") return on.ask(m as unknown as ChannelAsk);
    if (m.t === "commands") return on.commands(Array.isArray(m.lines) ? m.lines.map(String) : []);
    if (m.t === "models") {
      const list = (Array.isArray(m.list) ? m.list : []).map((x) => ({ model: String(x?.model || ""), provider: String(x?.provider || ""), by: String(x?.by || "") }));
      return on.models(list, m.model ? { model: String(m.model), provider: String(m.provider || "") } : null);
    }
    if (m.t !== "call") return;
    void on.call(String(m.chat), String(m.tool), m.args || {}, m.cwd || null)
      .catch((e): ToolAnswer => ({ text: e.message, error: true }))
      .then((r) => say(s, "done", { call: m.call, ...r }));
  }
  function tell(t: string, what: Record<string, unknown>) {
    if (!line) throw new Error("its gateway isn't connected");
    say(line, t, what);
  }
  // A message for a chat, once the gateway says it has it. `quiet`: what Hermes answers to it isn't said.
  function send(chat: string, text: string, { quiet = false } = {}) {
    const id = crypto.randomUUID();
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => (taking.delete(id), reject(new Error("its gateway didn't take the message"))), TAKE_MS);
      taking.set(id, () => (clearTimeout(timer), taking.delete(id), resolve()));
      try {
        tell("say", { chat, id, text, quiet });
      } catch (e) {
        clearTimeout(timer);
        taking.delete(id);
        reject(e);
      }
    });
  }

  /* ---------- the plugin ---------- */

  const hermes = (...what: string[]) =>
    new Promise<void>((resolve, reject) =>
      execFile(bin(), [...what, ...args()], { env: env(), timeout: 120e3, maxBuffer: 8 << 20 }, (e: (Error & { code?: unknown }) | null, stdout, stderr) => {
        if (!e) return resolve();
        const why = e.code === "ENOENT" ? "the hermes command isn't here" : `${stderr}\n${stdout}`.trim().split("\n").at(-1).trim() || e.message;
        reject(new Error(`hermes ${what.slice(0, 2).join(" ")}: ${why}`));
      }));

  // agentbook's tools as its chats get them, and what to know of agentbook.
  async function tools() {
    const ask = async (method: string) => (await ctx().mcpCall({ jsonrpc: "2.0", id: 1, method, params: {} }, { proc: "hermes:hello" }))?.result;
    const [init, list] = await Promise.all([ask("initialize"), ask("tools/list")]);
    return JSON.stringify({ instructions: init?.instructions || "", tools: (list?.tools || []).map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
  }
  // The plugin's files as they are here now, over the copy there: whether any differed.
  async function copy(token: string) {
    const files: [string, string, number?][] = [...CODE.map((f): [string, string] => [f, fs.readFileSync(path.join(SOURCE(), f), "utf8")]), [TOOLS, await tools()], [LINK, JSON.stringify({ socket, token }), 0o600]];
    fs.mkdirSync(dir(), { recursive: true });
    let differed = false;
    for (const [name, text, mode] of files) {
      const to = path.join(dir(), name);
      if (read(to) === text) continue;
      write(to, text, mode);
      differed = true;
    }
    return differed;
  }
  // Hermes told of the plugin: its gateway, if it runs, takes it up then and there.
  async function enable() {
    await hermes("plugins", "enable", "agentbook", "--no-allow-tool-override");
    await hermes("config", "set", "platforms.agentbook.enabled", "true");
  }
  // One at a time, and the row says how it went.
  function job(what: "installing" | "removing", fn: () => Promise<void>) {
    if (doing) return;
    doing = what;
    error = null;
    ctx().emit({ e: "changed" });
    void fn()
      .catch((e) => {
        error = e.message;
        log(`${what}: ${e.message}`);
      })
      .finally(() => {
        doing = null;
        ctx().emit({ e: "changed" });
      });
  }
  // agentbook's files out of Hermes, and nothing else that's in the folder.
  function clear() {
    for (const f of [LINK, TOOLS, ...CODE]) fs.rmSync(path.join(dir(), f), { force: true });
    fs.rmSync(path.join(dir(), "__pycache__"), { recursive: true, force: true });
    if (!fs.readdirSync(dir()).length) fs.rmdirSync(dir());
  }
  const install = () =>
    job("installing", async () => {
      const had = link();
      await copy(had?.token || crypto.randomBytes(32).toString("hex"));
      listen();
      left();
      try {
        await enable();
      } catch (e) {
        // Refused: as if never installed, so Install can be pressed again.
        if (!had) {
          await hermes("plugins", "disable", "agentbook").catch(() => {});
          stop();
          clear();
        }
        throw e;
      }
      for (const until = Date.now() + 20e3; !line && Date.now() < until; ) await new Promise((r) => setTimeout(r, 250));
    });
  // The channel off, then the plugin, then its files, of which only agentbook's go.
  const remove = () =>
    job("removing", async () => {
      if (!installed()) return;
      await hermes("config", "set", "platforms.agentbook.enabled", "false");
      await hermes("plugins", "disable", "agentbook");
      stop();
      clear();
    });

  return {
    // As agentbook starts: the socket, when the plugin's in, and the plugin's copy brought up to date.
    begin() {
      const kept = link();
      if (!kept) return;
      listen();
      left();
      copy(kept.token)
        .then((differed) => differed && enable())
        .catch((e) => log(`couldn't update the plugin: ${e.message}`));
    },
    connected,
    installed,
    // Gone long enough to say so, rather than wait for it.
    away,
    // Whether a thread can start in its gateway: one that just left is coming back, as when Hermes or agentbook restarts.
    up: () => installed() && !away(),
    state: (): ChannelState => ({ state: doing || (!installed() ? "off" : line ? "on" : "waiting"), error }),
    install,
    remove,
    send,
    approve: (session: string, request: string, choice: "once" | "always" | "deny") => tell("approve", { session, request, choice }),
    answer: (ask: string, text: string | null) => tell("answer", { ask, text }),
    confirm: (chat: string, session: string, confirm: string, choice: "once" | "always" | "cancel") => tell("confirm", { chat, session, confirm, choice }),
  };
}
