// Claude Code sessions agentbook starts and steers. They run in the background under Claude Code's own
// supervisor (`claude --bg`): the same sessions `claude agents` lists, with no terminal of their own.
// `claude attach <id>` opens one in a terminal whenever you want to watch it or type to it.
//
// What Claude Code gives a background session, and how agentbook uses it:
// - start:  claude "<prompt>" --bg                    → "backgrounded · <id>"
// - list:   claude agents --json --all                → id, sessionId, kind, state, status, pid…
// - stop:   claude stop <id>                          ends its process (it sleeps); its conversation is kept
// - interrupt: claude attach <id>, then Esc           cancels its turn, as Esc does in its terminal
// - side:   claude "<message>" --resume <session> --fork-session --bg  a new session with its conversation so far
// - wake:   claude "<message>" --resume <session> --bg  continues a stopped session under the same id,
//           with the message as its next prompt. A session that's still running would be copied instead,
//           so an idle one is stopped first. A session keeps the options it started with, so passing them
//           again would start a copy too.
//
// Where a session works is picked when it's posted: in the folder, or in a worktree agentbook makes. Left
// alone, Claude Code has a background session move into a worktree of its own before its first edit
// (`worktree.bgIsolation`), so each one starts with `--settings` saying to work where it is. The session keeps
// it with its other options, so it still holds when it's woken.
//
// Channels don't reach background sessions, so they run without one: what you send waits for the end of
// the session's turn (the Stop hook hands it over), and an idle session is woken with it.
//
// A reply reaches the page once Claude Code has written all of it to the transcript: only `claude -p` gives the words
// as they come, and why agentbook doesn't run sessions that way yet is in design/claude-streaming.md.
//
// Models: a new session starts with `--model <model>` (and `--effort <level>`). A background session keeps the options it started
// with in its saved state (~/.claude/jobs/<id>/state.json, "respawnFlags"), and wakes with them, so to switch
// its model agentbook changes the saved `--model` while it's stopped, then wakes it. (`/model` as the wake
// prompt stops at a confirmation nobody can answer in the background.) Its effort (`--effort`) and permission mode
// (`--permission-mode`, which Claude Code rewrites there itself when the mode changes) switch the same way.

import { agentDirectory, agentEnvironment, currentAgentConfig } from "../agent-context.ts";
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLI_HOME } from "../../shared/store.ts";
import { trustFolder } from "../claude-trust.ts";
import { isPluginDir, pluginCopy } from "../plugin-copy.ts";
import { cleanEnv as cleanEnvOf, PERMISSION_MODES, PLUGIN_ROOT } from "../../lib/common.ts";
import type { Mode } from "../../shared/runtimes.ts";
import { runCommand } from "../runtime-update.ts";

export const claudeBin = () => process.env.AGENTBOOK_CLAUDE || "claude";
// Node says ENOENT both when there's no `claude` and when the folder it's run in is gone (a worktree removed since the
// thread started), and EACCES both for a `claude` it can't run and a folder it can't open (another person's, on a shared
// machine, where agentbook-cli runs as each person). So the folder is looked at before the install is blamed.
export { folderTrouble, goneOrMissing } from "../runtimes/kit/spawn.ts";
import { folderTrouble, goneOrMissing } from "../runtimes/kit/spawn.ts";
const configDir = () => agentDirectory("claude-code");

// What you can pick: Claude Code's aliases for the latest of each model. `default` is your settings' model.
// Each takes every effort level (`--effort`); `effort` is the one it starts on: your settings' level for that
// model (`modelSettings`, keyed by full model id), else your settings' level.
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
// Claude Code's settings.json, as far as the models go.
interface ClaudeSettings {
  model?: string;
  effortLevel?: string;
  modelSettings?: Record<string, { effortLevel?: string }>;
}
export function claudeModels() {
  let settings: ClaudeSettings = {};
  try {
    settings = JSON.parse(fs.readFileSync(path.join(configDir(), "settings.json"), "utf8")) || {};
  } catch {}
  const level = (v) => (EFFORTS.includes(v) ? v : null);
  const effortOf = (alias) => {
    const key = Object.keys(settings.modelSettings || {}).filter((k) => k === alias || k.includes(`-${alias}-`)).sort().at(-1);
    return level(key && settings.modelSettings[key]?.effortLevel) || level(settings.effortLevel);
  };
  const preferred = settings.model || null;
  const list = ["fable", "opus", "sonnet", "haiku"].map((id) => ({ id, name: id[0].toUpperCase() + id.slice(1), efforts: EFFORTS, effort: effortOf(id) }));
  return { list, default: preferred, efforts: EFFORTS, effort: preferred ? effortOf(preferred) : level(settings.effortLevel) };
}

// The release channel Claude Code follows (`autoUpdatesChannel` in its settings): "stable", about a week behind and
// skipping releases with regressions, or "latest", as `claude update` takes it.
export function claudeChannel(): "stable" | "latest" {
  try {
    return JSON.parse(fs.readFileSync(path.join(configDir(), "settings.json"), "utf8"))?.autoUpdatesChannel === "stable" ? "stable" : "latest";
  } catch {
    return "latest";
  }
}

// The slash commands a background session can run from agentbook: Claude Code's own
// list, as it gives it to its SDK (`initialize`), asked of a `claude -p` in the session's folder, on agentbook's
// plugin and the folders it has. That one calls no model, keeps no transcript, runs no hooks and starts no MCP
// server, and ends once it answers (under a second). Kept per folder until what the list comes from changes: the
// skills and commands folders, the plugins installed, the settings. [{ name, hint, description, from, plugin?, takes }]
// - from: "built-in", "skill" (yours), "project" (the folder's), "plugin" (with `plugin`, its name).
// - takes: "" (nothing), "opt" (it may take something), "req" (it needs something).
// Left out (`off`, each with why, for when you type one): what only shows in a terminal, what opens a panel a
// background session can't show, and what agentbook does another way.
const NOT_HERE = {
  clear: "would end this thread and start another: start a new thread instead",
  resume: "picks a conversation in a panel only a terminal shows: each conversation is a thread here",
  exit: "would end the session: Stop, or archive the thread",
  usage: "opens a panel only its terminal shows",
  "usage-credits": "opens a panel only its terminal shows",
  "extra-usage": "opens a panel only its terminal shows",
  status: "opens a panel only its terminal shows",
  permissions: "opens a panel only its terminal shows",
  login: "signs in in a panel only a terminal shows",
  logout: "signs out of Claude Code on this machine",
  memory: "opens an editor only its terminal shows",
  hooks: "opens a panel only its terminal shows",
  plugin: "opens a panel only its terminal shows",
  agents: "opens a panel only its terminal shows",
  "add-dir": "picks a folder in a panel only its terminal shows",
  "install-github-app": "sets up in a panel only a terminal shows",
  import: "opens a panel only its terminal shows",
  doctor: "checks the install in its terminal",
  color: "colors its terminal's prompt bar",
  focus: "changes what its terminal shows",
  theme: "changes its terminal's colors",
  "reload-plugins": "reloads plugins in its terminal",
  heapdump: "writes a file for debugging Claude Code itself",
  "__remote-workflow": "is Claude Code's own",
  "workflow-launch-exec": "is Claude Code's own",
};
// Bare, these open a picker nobody can answer in the background: they need what they take.
const NEEDS = new Set(["model", "effort", "advisor", "goal", "mcp", "config", "output-style", "fast", "autocompact", "design"]);
// Learned on this machine: commands that opened a panel anyway (`learnCommand`), bare or with what they took.
const LEARNED = () => path.join(CLI_HOME, "commands.json");
// command -> "panel" (it opened one, whatever it took) or "bare" (it opened one when it took nothing).
const learned = (): Record<string, "panel" | "bare"> => {
  try {
    return JSON.parse(fs.readFileSync(LEARNED(), "utf8")) || {};
  } catch {
    return {};
  }
};
export function learnCommand(name: string, { bare }: { bare?: boolean }) {
  const all = learned();
  if (all[name] === "panel" || (bare && all[name] === "bare")) return;
  all[name] = bare ? "bare" : "panel";
  fs.mkdirSync(path.dirname(LEARNED()), { recursive: true });
  fs.writeFileSync(LEARNED(), JSON.stringify(all, null, 2));
}
// A slash command as Claude Code lists it (`initialize`).
interface ClaudeCommand {
  name?: string;
  description?: string;
  builtin?: boolean;
  aliases?: string[];
  argumentHint?: string;
}
const listedCommands = new Map<string, { sig: string; at: number; list: ClaudeCommand[] }>(); // key -> { sig, at, list }
const COMMANDS_MAX_MS = 30 * 60e3;
// What the list comes from, changed when any of it changes.
function commandSources(cwd: string) {
  const conf = configDir();
  const plugin = process.env.AGENTBOOK_PLUGIN_DIR;
  const paths = [
    path.join(conf, "commands"),
    path.join(conf, "skills"),
    path.join(conf, "settings.json"),
    path.join(conf, "plugins", "installed_plugins.json"),
    path.join(cwd, ".claude", "commands"),
    path.join(cwd, ".claude", "skills"),
    path.join(cwd, ".claude", "settings.json"),
    ...(plugin ? [path.join(plugin, "skills"), path.join(plugin, ".claude-plugin", "plugin.json")] : []),
  ];
  return paths
    .map((p) => {
      try {
        return fs.statSync(p).mtimeMs;
      } catch {
        return 0;
      }
    })
    .join(",");
}
function askCommands({ cwd, dirs = [] }: { cwd: string; dirs?: string[] }) {
  const plugin = process.env.AGENTBOOK_PLUGIN_DIR;
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--strict-mcp-config", "--settings", JSON.stringify({ disableAllHooks: true }), ...(plugin ? ["--plugin-dir", plugin] : []), ...dirArgs(dirs)];
  return new Promise<ClaudeCommand[]>((resolve, reject) => {
    const child = spawn(claudeBin(), args, { cwd, env: cleanEnv(), stdio: ["pipe", "pipe", "pipe"] });
    let buf = "";
    let err = "";
    let done = false;
    const finish = (e: Error | null, list?: ClaudeCommand[]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      if (e) reject(e);
      else resolve(list);
    };
    const timer = setTimeout(() => finish(new Error("Claude Code didn't list its commands in time.")), 20000);
    child.stdout.on("data", (d) => {
      buf += d.toString("utf8");
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m;
        try {
          m = JSON.parse(line);
        } catch {
          continue;
        }
        if (m.type !== "control_response") continue;
        const r = m.response || {};
        if (r.subtype === "error") return finish(new Error(r.error || "Claude Code wouldn't list its commands."));
        finish(null, Array.isArray(r.response?.commands) ? r.response.commands : []);
      }
    });
    child.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
    child.stdin.on("error", () => {});
    child.on("error", (e: NodeJS.ErrnoException) => finish(e.code === "ENOENT" ? goneOrMissing(cwd, "Claude Code isn't installed here (no `claude` command).") : e.code === "EACCES" ? goneOrMissing(cwd, `Claude Code can't be run here: ${e.message}`) : e));
    child.on("exit", () => finish(new Error(reason(err) || "Claude Code ended before listing its commands.")));
    child.stdin.write(JSON.stringify({ type: "control_request", request_id: "agentbook-commands", request: { subtype: "initialize" } }) + "\n");
  });
}
// One of Claude Code's rows as the page shows it: where it's from, said by a chip, not in its description.
function commandOf(c: ClaudeCommand, known: Record<string, string>) {
  const name = String(c.name || "");
  let description = String(c.description || "").trim();
  let from = c.builtin ? "built-in" : "skill";
  let plugin = null;
  let shown = name;
  if (name.includes(":")) {
    from = "plugin";
    plugin = name.split(":")[0];
    description = description.replace(new RegExp(`^\\(${plugin.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)\\s*`), "");
    // Its short name, when that's how it's known (`frontend-design` for `frontend-design:frontend-design`).
    const alias = (c.aliases || []).find((a) => !a.includes(":"));
    if (alias) shown = alias;
  }
  const tag = /\s*\((project|user|claude\.ai sync|dynamic workflow)\)$/.exec(description);
  if (tag) {
    if (tag[1] === "project") from = "project";
    description = description.slice(0, tag.index);
  }
  const hint = String(c.argumentHint || "").trim();
  // `[name]` may be left out, and so may what says it's optional (/compact's `<optional custom summarization instructions>`).
  let takes = !hint ? "" : hint.startsWith("[") || /^<optional\b/i.test(hint) ? "opt" : "req";
  if ((NEEDS.has(name) || known[name] === "bare") && from === "built-in") takes = "req";
  return { name: shown, hint, description, from, ...(plugin ? { plugin } : {}), takes };
}
export async function claudeCommands({ cwd, dirs = [] }: { cwd: string; dirs?: string[] }) {
  const key = JSON.stringify([configDir(), cwd, dirs, process.env.AGENTBOOK_PLUGIN_DIR || ""]);
  const sig = commandSources(cwd);
  const have = listedCommands.get(key);
  let raw = have && have.sig === sig && Date.now() - have.at < COMMANDS_MAX_MS ? have.list : null;
  if (!raw) {
    raw = await askCommands({ cwd, dirs });
    listedCommands.set(key, { sig, at: Date.now(), list: raw });
  }
  const known = learned();
  const off = (n) => NOT_HERE[n] || (known[n] === "panel" ? "opened a panel only its terminal shows" : null);
  const list = raw.filter((c) => c?.name && !off(c.name)).map((c) => commandOf(c, known));
  const names = new Set(raw.map((c) => c?.name));
  return { list, off: [...names].filter(off).map((name) => ({ name, why: off(name) })) };
}

// Change the options a stopped background session wakes with.
function saveFlags(id: string, change: (saved: string[]) => string[]) {
  const file = path.join(configDir(), "jobs", id, "state.json");
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(saved.respawnFlags)) throw new Error("Claude Code didn't save this session's options.");
  const flags = change(saved.respawnFlags);
  if (JSON.stringify(flags) === JSON.stringify(saved.respawnFlags)) return;
  saved.respawnFlags = flags;
  fs.writeFileSync(file, JSON.stringify(saved, null, 2));
}
// One option (`--model`), set to `value` in place of what it had.
function saveFlag(id: string, name: string, value: string) {
  saveFlags(id, (saved) => {
    const flags = [];
    for (let i = 0; i < saved.length; i++) {
      const f = saved[i];
      if (f === name) i++;
      else if (!String(f).startsWith(`${name}=`)) flags.push(f);
    }
    return [...flags, name, value];
  });
}
// A session in a group can write the group's folder (`dirs`), however it started: one that's woken gets it added.
const dirArgs = (dirs: string[] = []) => dirs.flatMap((d) => ["--add-dir", d]);
function saveDirs(id: string, dirs: string[]) {
  if (!dirs?.length) return;
  saveFlags(id, (saved) => [...saved, ...dirArgs(dirs.filter((d) => !saved.some((f, i) => saved[i - 1] === "--add-dir" && f === d)))]);
}
// Claude Code (since 2.1.333) won't start a background session with an --add-dir folder it doesn't trust ("Added folder
// not trusted"), and nobody ever ran `claude` in a group's folder to accept its prompt: agentbook made it. Trust keeps
// a folder's own instructions and settings out, and a group's sync never writes a hidden name or an instructions file
// there (group-files.ts), so agentbook trusts a group's folder itself, in the config the session runs on. Only those.
const GROUPS_DIR = path.join(CLI_HOME, "groups");
async function trustGroupDirs(dirs: string[], log: (line: string) => void) {
  for (const d of dirs) {
    if (path.dirname(d) !== GROUPS_DIR) continue;
    await trustFolder(d).then(
      (was) => was && log(`claude: trusted ${d} in Claude Code`),
      (e) => log(`claude: couldn't trust ${d} in Claude Code: ${e.message}`),
    );
  }
}
// A session on agentbook's plugin folder, or on a copy of it, wakes on a copy of it as it is now.
function savePlugin(id: string) {
  if (!process.env.AGENTBOOK_PLUGIN_DIR && !currentAgentConfig()) return;
  saveFlags(id, (saved) => saved.map((f, i) => (saved[i - 1] === "--plugin-dir" && isPluginDir(f) ? pluginCopy(process.env.AGENTBOOK_PLUGIN_DIR || PLUGIN_ROOT) : f)));
}

// agentbook-cli may have been started by a session's hook, with that session's variables (an older one, or by hand). A
// session it starts must not inherit them: it would think it's nested in that session, or post as it.
export const cleanEnv = (extra: NodeJS.ProcessEnv = {}) => agentEnvironment(cleanEnvOf(extra));

const plain = (s) => String(s || "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\r/g, "");
// The line worth showing from what Claude Code printed when something went wrong.
const reason = (out) =>
  plain(out)
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !/^(claude (agents|attach|logs|stop)|usage:)/i.test(l)) || "";

// Full access needs Claude Code's disclaimer accepted once, and Claude Code says to run a bare `claude
// --dangerously-skip-permissions` for that. Acceptance is kept in each Claude Code folder's own settings, so for an agent
// with a folder of its own (CLAUDE_CONFIG_DIR) the bare command accepts for another one, and this start goes on failing:
// the command names the folder.
const withFolder = (why: string) => {
  const dir = currentAgentConfig()?.configDir || process.env.CLAUDE_CONFIG_DIR;
  if (!dir) return why;
  const quoted = /^[\w@%+=:,./-]+$/.test(dir) ? dir : `'${dir.replace(/'/g, `'\\''`)}'`;
  return why.replace("`claude --dangerously-skip-permissions`", () => `\`CLAUDE_CONFIG_DIR=${quoted} claude --dangerously-skip-permissions\``);
};

interface RunOpts {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeout?: number;
}
const RUN_MS = Number(process.env.AGENTBOOK_CLAUDE_RUN_MS) || 30000;

// Whether a `claude` that hangs waits for the Mac's keychain, where its login is: it reads that with `security`, which
// hangs while a keychain prompt is open on the Mac's screen.
const onKeychain = (pid: number | undefined) =>
  new Promise<boolean>((resolve) => {
    execFile("ps", ["-axo", "ppid=,command="], { timeout: 3000, maxBuffer: 16 << 20 }, (_err, stdout) => {
      resolve(!!pid && String(stdout || "").split("\n").some((l) => Number(/^\s*(\d+)/.exec(l)?.[1]) === pid && /[\s/]security find-generic-password\s/.test(l)));
    });
  });

function run(args: string[], { cwd, env, timeout = RUN_MS }: RunOpts = {}) {
  return new Promise<string>((resolve, reject) => {
    let late = "";
    const child = execFile(claudeBin(), args, { cwd, env: env || cleanEnv(), maxBuffer: 16 << 20 }, (err, stdout, stderr) => {
      clearTimeout(timer);
      const out = plain(`${stdout}\n${stderr}`);
      if (late) return reject(new Error(late));
      if (err) {
        if (err.code === "ENOENT") return reject(goneOrMissing(cwd, "Claude Code isn't installed here (no `claude` command)."));
        if (err.code === "EACCES") return reject(goneOrMissing(cwd, `Claude Code can't be run here: ${err.message}`));
        return reject(new Error(withFolder(reason(out)) || err.message));
      }
      resolve(out);
    });
    // Stopped here rather than by execFile's own timeout: what it waits for shows only while it runs.
    const timer = setTimeout(async () => {
      const keychain = await onKeychain(child.pid);
      if (child.exitCode !== null || child.signalCode !== null) return;
      const machine = os.hostname().split(".")[0];
      late = `Claude Code didn't answer in ${Math.round(timeout / 1000)} seconds${keychain ? `: the keychain on ${machine} is stuck. Answer the keychain prompt on the screen of ${machine}, then retry.` : "."}`;
      child.kill();
    }, timeout);
    // Nothing more is coming on its input. Left open, Claude Code waits 3 seconds for a prompt piped to it, each time it
    // starts, wakes or resumes a session.
    child.stdin?.on("error", () => {});
    child.stdin?.end();
  });
}

// A prompt that starts with a dash would read as a flag.
const asArg = (prompt) => (String(prompt).startsWith("-") ? ` ${prompt}` : String(prompt));

// In dev mode (`agentbook dev`) the plugin loads from its folder rather than from the installed copy: from
// a copy of the folder as it is when the session starts, so it can edit agentbook (see plugin-copy.ts).
const pluginArgs = () => (process.env.AGENTBOOK_PLUGIN_DIR || currentAgentConfig() ? ["--plugin-dir", pluginCopy(process.env.AGENTBOOK_PLUGIN_DIR || PLUGIN_ROOT)] : []);
// agentbook's own tools, allowed up front: a background session has nobody to ask, and in auto mode its
// classifier can turn them away as writes to another system.
const toolArgs = () => ["--allowedTools", "mcp__plugin_agentbook_agentbook__*"];

// Work in the folder it was started in, rather than in a worktree of its own (see the top of this file).
const IN_PLACE = ["--settings", JSON.stringify({ worktree: { bgIsolation: "none" } })];

// Even a local listing can start Keychain helpers. execFile's timeout stops only Claude, leaving those
// helpers behind on every poll. Give each read-only check a group of its own. Commands that launch or
// resume sessions still use run(): what they start has to outlive the command.
function probe(args: string[]) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(claudeBin(), args, {
      env: cleanEnv({ CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" }),
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    const stdout: Buffer[] = [], stderr: Buffer[] = [];
    let bytes = 0;
    let stopped = false;
    const stop = (error: Error) => {
      if (stopped) return;
      stopped = true;
      if (child.pid && child.pid > 1) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      }
      child.stdout.destroy();
      child.stderr.destroy();
      reject(error);
    };
    // Keep the deadline until both pipes close: a helper can inherit one even if Claude has exited.
    const timer = setTimeout(() => stop(new Error("Claude Code didn't answer in 10 seconds.")), 10e3);
    const collect = (chunks: Buffer[]) => (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > 16 << 20) return stop(new Error("Claude Code returned more than 16 MiB."));
      chunks.push(chunk);
    };
    child.stdout.on("data", collect(stdout)).on("error", stop);
    child.stderr.on("data", collect(stderr)).on("error", stop);
    child.on("error", stop);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (stopped) return;
      const out = plain(Buffer.concat(stdout).toString());
      if (code === 0) resolve(out);
      else reject(new Error(reason(Buffer.concat(stderr).toString()) || reason(out) || `Claude Code exited ${code ?? "early"}.`));
    });
  });
}

function backgrounded(out: string) {
  const id = out.match(/backgrounded\s*·\s*(\S+)/i)?.[1];
  if (!id) throw new Error(reason(out) || "Claude Code didn't start the session.");
  // A copy: what Claude Code said of why ("note: session … is already running in the background, so this started a copy as …").
  const copy = /started a (restricted )?copy/i.test(out) ? plain(out).split("\n").find((l) => /started a (restricted )?copy/i.test(l))?.trim() || "a copy" : false;
  return { id, copy };
}

// What Claude Code saved about a background session (~/.claude/jobs/<id>/state.json).
function savedState(id: string) {
  try {
    return JSON.parse(fs.readFileSync(path.join(configDir(), "jobs", id, "state.json"), "utf8"));
  } catch {
    return null;
  }
}

// What a background session has going between its turns (a shell watching a CI run, a monitor, a subagent),
// each as Claude Code lists it ("fan"), while it counts some in flight: [{ id, kind, label, started }]. The list
// has its to-dos too, and during a turn the command the turn is on, so it's read only between turns (goingOf),
// as agentbook knows them: Claude Code's "tempo" stays "active" after a turn while a subagent works on.
function workIn(saved) {
  const f = saved?.inFlight || {};
  if (!((f.tasks || 0) + (f.queued || 0))) return [];
  return (Array.isArray(saved.fan) ? saved.fan : [])
    .filter((x) => x?.id && x.kind !== "todo" && !x.doneAt)
    .map((x) => ({ id: String(x.id), kind: String(x.kind || ""), label: String(x.label || "").slice(0, 300), started: x.startedAt ? new Date(x.startedAt).toISOString() : null }));
}

// What of that is still going. Claude Code saves the list as turns go: one cut off by a usage limit left a command there
// for days after it had failed, so the thread said it was working on it, with a Stop that found nothing to stop.
// `over` says whether the transcript has heard an id end. That's final for a command or a monitor, not for a subagent,
// which ends each time it answers and goes on when it's sent a message (SendMessage).
type Over = (id: string) => boolean;
const stillGoing = (list: WorkItem[], over: Over) => list.filter((x) => x.kind === "agent" || !over(x.id));

// A session as `claude agents --json --all` lists it (the fields read here). `id`: its job's, under ~/.claude/jobs;
// `kind`: "background" or "interactive"; `state`: running, blocked, stopped, failed…; `status`: busy, waiting…
export interface ClaudeAgentRow {
  id: string;
  sessionId?: string;
  kind?: string;
  state?: string;
  status?: string;
  waitingFor?: string;
  pid?: number;
  name?: string;
  startedAt?: number;
}
// What a background session has going between its turns (workIn).
interface WorkItem {
  id: string;
  kind: string;
  label: string;
  started: string | null;
}
// A thread started (or woken, or forked) in the background. `lid`: the launch it's for; `label`: its thread's name;
// `dirs`: folders it can write besides its own.
interface ClaudeStartOpts {
  cwd: string;
  prompt: string;
  lid?: string;
  label?: string;
  model?: string;
  effort?: string;
  mode?: Mode;
  locked?: boolean;
  dirs?: string[];
}
// `model`, `effort`, `modePick`: what to switch it to as it wakes; `mode`: the thread's, for one that ran in a terminal.
interface ResumeOpts {
  sessionId: string;
  cwd?: string;
  prompt: string;
  lid?: string;
  label?: string;
  model?: string | null;
  effort?: string | null;
  mode?: Mode | null;
  modePick?: Mode | null;
  dirs?: string[];
}

// A thread's mode as Claude Code's permission mode. A session in the background keeps it with its other options
// (respawnFlags), so it wakes in it; one that ran in a terminal is given it again.
const modeArgs = (mode?: Mode | null) => (mode && PERMISSION_MODES[mode] ? ["--permission-mode", PERMISSION_MODES[mode]] : []);

export function createClaude({ log = () => {} }: { log?: (line: string) => void } = {}) {
  let sessions = new Map<string, ClaudeAgentRow>(); // Claude Code session id -> what `claude agents` says about it
  let works = new Map<string, WorkItem[]>(); // Claude Code session id -> what it has going between its turns (workIn), when it has some
  let listed = 0;
  let listAsked = 0; // when the list in hand was asked for
  let listing: Promise<boolean> | null = null;
  // Shared by every caller of this profile's refresh, including hooks between the supervisor's ticks.
  let retryAt = 0;
  let retryMs = 0;
  let version = null; // `claude --version`'s ("2.1.316"), read again every few minutes as Claude Code updates itself
  let versionAt = 0;

  // Every session the supervisor knows on this machine: running in the background, in a terminal, or
  // finished, and what the running background ones have going between turns. Coalesces concurrent calls.
  function refresh() {
    // A machine with no Claude Code to look for (AGENTBOOK_CLAUDE_CODE=0): nothing to ask, every few seconds, forever.
    if (process.env.AGENTBOOK_CLAUDE_CODE === "0") return Promise.resolve(false);
    if (listing) return listing;
    const asked = Date.now();
    if (asked < retryAt) return Promise.resolve(false);
    // A listing has no use for the network. Without this, one that starts near a token's renewal can take the login's
    // refresh lock and exit 150 ms later, which may be what loses a login (not proven).
    listing = probe(["agents", "--json", "--all"])
      .then(async (out) => {
        const list = JSON.parse(out.slice(out.indexOf("[")));
        if (!Array.isArray(list)) throw new Error("Claude Code didn't return a list.");
        const next = new Map<string, ClaudeAgentRow>();
        // A session agentbook once ran in the background and Claude Desktop (or a terminal) has open now is listed
        // twice: its stopped job and its running process. The process is where it is.
        for (const a of list) if (a.sessionId && !(running(next.get(a.sessionId)) && !running(a))) next.set(a.sessionId, a);
        const work = new Map<string, WorkItem[]>();
        for (const a of next.values()) {
          const w = a.kind === "background" && running(a) ? workIn(savedState(a.id)) : [];
          if (w.length) work.set(a.sessionId, w);
        }
        const changed = JSON.stringify([...sessions]) !== JSON.stringify([...next]) || JSON.stringify([...works]) !== JSON.stringify([...work]);
        sessions = next;
        works = work;
        listed = Date.now();
        listAsked = asked;
        retryMs = retryAt = 0;
        if (listed - versionAt > 10 * 60e3) await readVersion();
        return changed;
      })
      .catch((e) => {
        retryMs = Math.min(retryMs ? retryMs * 2 : 10e3, 5 * 60e3);
        retryAt = Date.now() + retryMs;
        log(`claude agents: ${e.message} Waiting ${retryMs / 1000}s before retrying.`);
        return false;
      })
      .finally(() => (listing = null));
    return listing;
  }

  const info = (sessionId: string | null | undefined) => (sessionId && sessions.get(sessionId)) || null;
  const background = (sessionId: string | null | undefined) => info(sessionId)?.kind === "background";
  // A session that's running has a process; a stopped one is listed without one (and as "done").
  const running = (a: ClaudeAgentRow | null | undefined) => !!a?.pid && !["stopped", "failed"].includes(a.state);

  // A session idle in a terminal or Desktop with nothing of agentbook's waiting to wake it (its Wake hook ran out, or
  // it has none), or one idle in the background whose subagents are still running (waking it the usual way restarts
  // its process, which ends them): another session's message starts a turn there, in the process it's in, so a short
  // headless run sends it one with Claude Code's own SendMessage. A session's name is its address, so one whose name
  // another running session has can't be told apart, and isn't nudged. `nudgeable` says whether it can be, from the
  // list in hand (`background`: one in the background may be); `nudge` resolves true once Claude Code says the message
  // is in that session's inbox. The receiving session holds one sent from another permission mode for its person,
  // whom a background session has none of, so the run sends it in the session's own (`mode`, Claude Code's word for
  // it). It may still refuse it.
  const nudgeable = (sessionId: string | null | undefined, { background = false } = {}) => {
    const a = info(sessionId);
    if (!a?.name || !(a.kind === "interactive" || (background && a.kind === "background")) || !running(a) || /["\\\n\r\[\]]/.test(a.name) || process.env.AGENTBOOK_NUDGE === "0") return null;
    return [...sessions.values()].filter((x) => x.name === a.name && running(x)).length === 1 ? a.name : null;
  };
  async function nudge(sessionId: string, text: string, { background = false, mode = null }: { background?: boolean; mode?: string | null } = {}) {
    const name = nudgeable(sessionId, { background });
    if (!name) return false;
    const prompt = `Call the SendMessage tool exactly once, with to: ${JSON.stringify(name)} and message: ${JSON.stringify(text)}. Call no other tool. Then answer with the one word "sent".`;
    const as = mode ? ["--permission-mode", mode, ...(mode === "bypassPermissions" ? ["--allow-dangerously-skip-permissions"] : [])] : [];
    const out = await run(["-p", prompt, "--model", "haiku", "--allowedTools", "SendMessage", ...as, "--output-format", "stream-json", "--verbose", "--no-session-persistence"], { cwd: os.homedir(), timeout: 90000 });
    // The tool's own result, not what the model says of it.
    for (const line of out.split("\n")) {
      let m = null;
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      if (m?.type !== "user" || !Array.isArray(m.message?.content)) continue;
      for (const c of m.message.content) if (c?.type === "tool_result" && !c.is_error && /"success"\s*:\s*true/.test(JSON.stringify(c.content).replace(/\\"/g, '"'))) return true;
    }
    return false;
  }

  // `locked`: without the tool that asks to leave Plan mode, which would leave the thread waiting on that question. Claude
  // Code keeps that with the session's other options, so it wakes that way.
  async function start({ cwd, prompt, lid, label, model, effort, mode, locked, dirs = [] }: ClaudeStartOpts) {
    if (!cwd || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw new Error(`No folder at ${cwd}`);
    const env = cleanEnv({ AGENTBOOK_LAUNCH_ID: lid, ...(label ? { AGENTBOOK_LABEL: label } : {}) });
    const flags = [...IN_PLACE, ...(model ? ["--model", model] : []), ...(effort ? ["--effort", effort] : []), ...modeArgs(mode), ...(locked && mode === "plan" ? ["--disallowedTools", "ExitPlanMode"] : []), ...dirArgs(dirs)];
    await trustGroupDirs(dirs, log);
    const r = backgrounded(await run([asArg(prompt), "--bg", ...pluginArgs(), ...flags, ...toolArgs()], { cwd, env }));
    refresh();
    return r;
  }

  // End a background session's process. Its conversation is kept: it sleeps until it's woken (`resume`).
  async function stop(sessionId: string) {
    const a = info(sessionId);
    if (!a) throw new Error("Claude Code doesn't list this session.");
    await run(["stop", a.id], { timeout: 15000 });
    await refresh();
  }

  // End the process of a session open in Claude Desktop, between its turns, as quitting it there would: SIGTERM, which
  // Claude Code ends the session on, then SIGKILL if it's still there 8 s later. Claude Code's own record of that
  // process (sessions/<pid>.json, what `claude agents` lists it from) has to name this session and the moment that
  // process started, so a pid used again by something else is never signalled. Resolves once it's gone and nothing
  // took the session up again within `watchMs` (Desktop starting it again at once), else throws why.
  async function endInteractive(sessionId: string, { watchMs = Number(process.env.AGENTBOOK_TAKEOVER_WATCH_MS || 3000) } = {}) {
    await refresh();
    const a = info(sessionId);
    if (a?.kind !== "interactive" || !running(a)) throw new Error("It isn't open anywhere now.");
    const pid = a.pid;
    const rec = processRecord(pid);
    if (rec?.sessionId !== sessionId || rec.kind !== "interactive" || (rec.procStart && squeeze(rec.procStart) !== processStart(pid))) throw new Error("Claude Code's record of its process doesn't match it, so agentbook leaves it alone.");
    const gone = async (ms: number) => {
      for (const until = Date.now() + ms; Date.now() < until; await new Promise((r) => setTimeout(r, 100))) if (!alive(pid)) return true;
      return !alive(pid);
    };
    process.kill(pid, "SIGTERM");
    if (!(await gone(8000))) {
      process.kill(pid, "SIGKILL");
      if (!(await gone(3000))) throw new Error("The process didn't end.");
    }
    for (const until = Date.now() + watchMs; ; await new Promise((r) => setTimeout(r, 250))) {
      await refresh();
      const b = info(sessionId);
      if (b?.kind === "interactive" && b.pid && b.pid !== pid && alive(b.pid)) throw new Error("It was started again there at once, so it stays where it is.");
      if (Date.now() >= until) return;
    }
  }

  // Cancel a background session's turn, as Esc does in its terminal: open it in a pseudo-terminal (`script`
  // runs `claude attach` in one), press Esc once its screen draws, and leave. The session stays up, waiting
  // for its next prompt. Resolves whether Claude Code said it was interrupted.
  function interrupt(sessionId: string): Promise<boolean> {
    const a = info(sessionId);
    if (!a || !running(a)) return Promise.reject(new Error("It isn't running."));
    // `script` wants a pipe for its input, not the socket Node gives a child, so `cat` hands the keys over.
    const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
    const attach = `${q(claudeBin())} attach ${q(a.id)}`;
    const cmd = process.platform === "linux" ? `cat | script -qfc ${q(attach)} /dev/null` : `cat | script -q /dev/null ${attach}`;
    return new Promise<boolean>((resolve, reject) => {
      const child = spawn("/bin/sh", ["-c", cmd], { env: cleanEnv({ TERM: "xterm-256color" }), stdio: ["pipe", "pipe", "ignore"], detached: true });
      let out = "";
      let pressed = false;
      let done = false;
      const timers: ReturnType<typeof setTimeout>[] = [];
      const finish = (err: Error | null, interrupted = false) => {
        if (done) return;
        done = true;
        timers.forEach(clearTimeout);
        try {
          process.kill(-child.pid, "SIGTERM"); // `cat` and `script`; closing the terminal detaches `claude attach`
        } catch {}
        if (err) reject(err);
        else resolve(interrupted);
      };
      const press = () => {
        if (pressed || done) return;
        pressed = true;
        child.stdin.write("\x1b");
        timers.push(setTimeout(() => finish(null, false), 4000));
      };
      child.stdout.on("data", (d) => {
        if (!out) timers.push(setTimeout(press, 800)); // its screen is drawing: it takes keys now
        out = (out + d.toString("utf8")).slice(-65536);
        if (pressed && /Interrupted/.test(plain(out))) finish(null, true);
      });
      child.stdin.on("error", () => {});
      child.on("error", (e: NodeJS.ErrnoException) => finish(e.code === "ENOENT" ? new Error("This machine has no `script` command to open the session with.") : e));
      child.on("exit", () => finish(pressed ? null : new Error(reason(out) || "Claude Code couldn't open the session."), /Interrupted/.test(plain(out))));
      timers.push(setTimeout(() => finish(new Error("Claude Code didn't open the session in time.")), 12000));
    });
  }

  // Work a background session has going on its own, outside its turn: background shells, monitors, subagents,
  // scheduled wakeups. Claude Code counts it in the session's saved state, and leaves the count there when the session
  // stops, so only a running one's says anything. `over`: what has ended (stillGoing).
  function backgroundWork(sessionId: string | null | undefined, over: Over) {
    const a = info(sessionId);
    if (!a || !running(a)) return 0;
    const saved = savedState(a.id);
    const f = saved?.inFlight || {};
    const listed = workIn(saved);
    return Math.max(0, Math.max((f.tasks || 0) + (f.queued || 0), f.kinds?.length || 0) - (listed.length - stillGoing(listed, over).length));
  }
  // The same work by name, between turns, as of the last refresh (workIn).
  const workOf = (sessionId: string | null | undefined, over: Over) => stillGoing((sessionId && works.get(sessionId)) || [], over);

  // Continue a conversation in the background with `prompt` as its next message. A background session
  // that's still running (idle between turns) is stopped first, so it continues rather than being copied.
  // What it had going keeps going: Claude Code hands its background shells to the new process, which hears
  // when they finish.
  // `model`, `effort`, `modePick`: switch to them. If that fails, it continues as it was, and `switchError` says why.
  async function resume({ sessionId, cwd, prompt, lid, label, model, effort, mode, modePick, dirs = [] }: ResumeOpts) {
    let a = info(sessionId);
    if (a?.kind === "background" && running(a)) await run(["stop", a.id], { timeout: 15000 });
    // Claude Code lists it as stopped while its process is still on its way out (for seconds, at times, and a frozen
    // one takes about 5, so one that Force stop just ended is too), and a resume meanwhile starts a copy: a
    // conversation of its own, a thread of its own, with what you sent. So it waits until that process is gone and Claude
    // Code's supervisor has let go of it (it can list none for it a moment before either, as with one put to sleep just
    // now), and Claude Code lists none for it.
    const until = Date.now() + 20e3;
    const gone = a?.kind === "background" ? leaving(a.id, sessionId) : () => true;
    while (!gone()) {
      if (Date.now() > until) throw new Error(STILL_STOPPING);
      await new Promise((r) => setTimeout(r, 25));
    }
    if (a?.kind === "background" && a.pid && a.state !== "failed") {
      for (;;) {
        await refresh();
        a = info(sessionId);
        if (!a?.pid) break;
        if (Date.now() > until) throw new Error(STILL_STOPPING);
        await new Promise((r) => setTimeout(r, 200));
      }
    }
    if (a?.kind === "interactive" && running(a)) throw new Error("It's open in a terminal. Write to it there, or wait until it ends.");
    const env = cleanEnv({ AGENTBOOK_LAUNCH_ID: lid, ...(label ? { AGENTBOOK_LABEL: label } : {}) });
    // A session the supervisor ran keeps its options; one that ran in a terminal needs the plugin passed again,
    // and to keep working where it was.
    const flags = a?.kind === "background" ? [] : [...pluginArgs(), ...IN_PLACE, ...toolArgs(), ...modeArgs(modePick || mode), ...dirArgs(dirs)];
    if (a?.kind === "background") {
      try {
        savePlugin(a.id);
        saveDirs(a.id, dirs);
      } catch (e) {
        if (e.code !== "ENOENT") log(`claude: couldn't wake ${a.id} on the plugin as it is now: ${e.message}`);
      }
    }
    let switchError = null;
    const picks = { "--model": model, "--effort": effort, ...(modePick ? { "--permission-mode": PERMISSION_MODES[modePick] } : {}) };
    if (a?.kind === "background") {
      try {
        for (const [name, value] of Object.entries(picks)) if (value) saveFlag(a.id, name, value);
      } catch (e) {
        switchError = e.code === "ENOENT" ? "Claude Code didn't save this session's options." : e.message;
        log(`claude: couldn't switch ${a.id}: ${switchError}`);
      }
    } else for (const name of ["--model", "--effort"]) if (picks[name]) flags.push(name, picks[name]);
    await trustGroupDirs(dirs, log);
    const r = backgrounded(await run([asArg(prompt), "--resume", sessionId, "--bg", ...flags], { cwd, env }));
    if (r.copy) log(`claude --resume ${sessionId} started a copy as ${r.id}: ${r.copy}`);
    refresh();
    return { ...r, switchError };
  }

  // Why a background session failed, as Claude Code saved it ("source session … not found").
  const failure = (id: string) => savedState(id)?.detail || null;

  // A background session Claude Code listed as blocked (`id`: its session id or the start of one, as a copy's is kept),
  // with why as it saved it ("Login expired") and when: { id, sessionId, detail, at }, or null. Blocked is where a
  // session with no login at all stops, before its turn starts and without running a hook.
  function blocked(id: string | null | undefined) {
    if (!id) return null;
    const a = sessions.get(id) || [...sessions.values()].find((x) => x.id === id || String(x.sessionId || "").startsWith(id));
    if (a?.kind !== "background" || a.state !== "blocked") return null;
    const saved = savedState(a.id);
    return { id: a.id, sessionId: a.sessionId || null, detail: String(saved?.detail || saved?.text || ""), at: Date.parse(saved?.updatedAt) || a.startedAt || 0 };
  }

  // A side thread: a new background session with the conversation of `sessionId` so far and `prompt` as its next
  // message (`--resume … --fork-session`). Claude Code copies the conversation into the new session's transcript as
  // it was, ids and times kept, then writes the prompt; the session it came from goes on as it was, running or not.
  // It works in the same folder, on the model, effort and permission mode the other was saved with when it runs in the
  // background (else in the thread's mode), or on what was picked for it (`model`, `effort`, `modePick`).
  async function fork({ sessionId, cwd, prompt, lid, model, effort, mode, modePick, dirs = [] }: Omit<ResumeOpts, "label">) {
    if (!cwd || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) throw folderTrouble(cwd) || new Error(`No folder at ${cwd}`);
    if (!info(sessionId)) await refresh().catch(() => {});
    const a = info(sessionId);
    const saved = a?.kind === "background" ? savedState(a.id)?.respawnFlags : null;
    const keep = (name) => {
      const i = Array.isArray(saved) ? saved.lastIndexOf(name) : -1;
      return i >= 0 && saved[i + 1] ? [name, String(saved[i + 1])] : [];
    };
    const env = cleanEnv({ AGENTBOOK_LAUNCH_ID: lid });
    const kept = modePick ? modeArgs(modePick) : keep("--permission-mode");
    // Another model without an effort picked takes its own default: the other's may be one it doesn't have.
    const flags = [...IN_PLACE, ...(model ? ["--model", model] : keep("--model")), ...(effort ? ["--effort", effort] : model ? [] : keep("--effort")), ...(kept.length ? kept : modeArgs(mode)), ...dirArgs(dirs)];
    await trustGroupDirs(dirs, log);
    const r = backgrounded(await run([asArg(prompt), "--resume", sessionId, "--fork-session", "--bg", ...pluginArgs(), ...flags, ...toolArgs()], { cwd, env }));
    refresh();
    return r;
  }

  // The background session Claude Code started in `cwd` with `prompt` since `since` (ms), by what it saved of it: its
  // id, or null. For a start whose answer was lost (agentbook-cli stopped while `claude --bg` ran).
  function startedWith({ prompt, cwd, since }: { prompt: string; cwd: string; since: number }) {
    const jobs = path.join(configDir(), "jobs");
    const real = (p) => {
      try {
        return fs.realpathSync(p);
      } catch {
        return p;
      }
    };
    const head = String(prompt).trim().slice(0, 200);
    let ids = [];
    try {
      ids = fs.readdirSync(jobs).filter((id) => fs.statSync(path.join(jobs, id)).mtimeMs >= since - 60e3);
    } catch {
      return null;
    }
    for (const id of ids) {
      const s = savedState(id);
      if (!s?.sessionId || !(Date.parse(s.createdAt) >= since - 5000) || real(s.cwd) !== real(cwd)) continue;
      if (String(s.intent || "").trim().slice(0, 200) === head) return s.sessionId;
    }
    return null;
  }
  async function readVersion() {
    versionAt = Date.now();
    version = /\d+\.\d+\.\d+\S*/.exec(await probe(["--version"]).catch(() => ""))?.[0] || version;
  }
  // `claude update`, which goes through however Claude Code was installed here; then its version, read at once. The
  // sessions running now keep the version they started on.
  async function update(output: (text: string) => void, signal: AbortSignal) {
    await runCommand(claudeBin(), ["update"], { output, signal, env: cleanEnv() });
    await readVersion();
  }
  return { refresh, info, background, running, nudgeable, nudge, start, stop, endInteractive, interrupt, backgroundWork, workOf, resume, fork, failure, blocked, startedWith, listedAt: (_sessionId?: string) => listed, listAsked: (_sessionId?: string) => listAsked, version: () => version, update };
}

// What Claude Code keeps of a session's running process, by its pid: { sessionId, kind, entrypoint, procStart… }.
function processRecord(pid: number): { sessionId?: string; kind?: string; procStart?: string } | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(configDir(), "sessions", `${pid}.json`), "utf8"));
  } catch {
    return null;
  }
}
// What a thread says when its wake gave up on the process before it.
const STILL_STOPPING = "Claude Code hadn't stopped the last process after 20 seconds. Send again.";
// Whether a background session that was stopped (`id`, as its supervisor calls it) is all gone, asked again and again:
// none of its processes runs, by the records Claude Code keeps of them (sessions/<pid>.json, gone with each), and its
// supervisor's roster (daemon/roster.json) no longer has it, the last to go. Once its processes are gone, a record left
// behind holds it a second at most, and the roster five (a supervisor that died with it still on). A pid another
// program has since started later than the record says, where the record says it as `ps` does.
function leaving(id: string, sessionId: string): () => boolean {
  const records = path.join(configDir(), "sessions");
  let files: string[] = [];
  try {
    files = fs.readdirSync(records);
  } catch {}
  const pids = files
    .map((f) => (/^\d+\.json$/.test(f) ? parseInt(f, 10) : 0))
    .filter((pid) => {
      const rec = pid && alive(pid) ? processRecord(pid) : null;
      if (rec?.sessionId !== sessionId || rec.kind !== "bg") return false;
      return !/^[A-Z][a-z]{2} /.test(rec.procStart || "") || squeeze(rec.procStart) === processStart(pid);
    });
  const held = () => {
    try {
      return id in (JSON.parse(fs.readFileSync(path.join(configDir(), "daemon", "roster.json"), "utf8")).workers || {});
    } catch {
      return false;
    }
  };
  let died = 0;
  return () => {
    if (pids.some(alive)) return false;
    died ||= Date.now();
    if (Date.now() - died < 1000 && pids.some((pid) => fs.existsSync(path.join(records, `${pid}.json`)))) return false;
    return Date.now() - died > 5000 || !held();
  };
}
const squeeze = (s: string) => String(s).replace(/\s+/g, " ").trim();
// When a process started, as `ps` says it in UTC ("Thu Nov 26 16:51:57 2026"), the way Claude Code's record keeps it.
function processStart(pid: number) {
  try {
    return squeeze(execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", env: { ...process.env, TZ: "UTC", LC_ALL: "C" }, timeout: 5000 }));
  } catch {
    return "";
  }
}
function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

// Open a terminal window running `cmd` in `cwd`. Only macOS's Terminal for now; elsewhere the page offers
// the command to copy.
export function openTerminal(cmd: string, cwd?: string) {
  if (process.platform !== "darwin" || process.env.AGENTBOOK_TERMINAL === "0") return Promise.reject(new Error(`Run this in a terminal: ${cmd}`));
  const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const script = `${cwd ? `cd ${q(cwd)} && ` : ""}${cmd}`.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return new Promise<void>((resolve, reject) =>
    execFile("osascript", ["-e", `tell application "Terminal" to do script "${script}"`, "-e", 'tell application "Terminal" to activate'], { timeout: 8000 }, (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve())),
  );
}
