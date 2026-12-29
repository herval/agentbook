// The app for Windows and Linux runs agentbook through this: `run <agentbook-cli's words>`, or, for an agentbook that's
// a checkout, `run --at <checkout> <bin/agentbook's words>`. `run --where` starts nothing: where agentbook's log is, and
// whether someone turned agentbook off, as JSON.
//
// agentbook starts Claude Code, git and the rest from the PATH it's started with, so it's started with what its person's
// login shell has. An app opened from the desktop has little of that, and a program Windows runs through wsl.exe none.
// (On a Mac, Run.swift does the same.)

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

// The login shell's environment: a second or two at most, and this process's own when it takes longer or says nothing.
function environment() {
  const env = { ...process.env };
  const shell = [os.userInfo().shell, env.SHELL, "/bin/bash", "/bin/sh"].find((s) => s && fs.existsSync(s));
  // -i too: many set PATH in what only an interactive shell reads (~/.bashrc). What it prints besides goes nowhere.
  const mark = "agentbook-env-begins";
  const r = spawnSync(shell, ["-l", "-i", "-c", `echo ${mark}; env -0`], { env, encoding: "utf8", timeout: 5000, killSignal: "SIGKILL", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 16 << 20 });
  const said = (r.stdout || "").split(`${mark}\n`)[1] || "";
  for (const line of said.split("\0")) {
    const eq = line.indexOf("=");
    if (eq > 0 && !/\s/.test(line.slice(0, eq))) env[line.slice(0, eq)] = line.slice(eq + 1);
  }
  const home = os.homedir();
  const dirs = [...(env.PATH || "").split(":"), `${home}/.local/bin`, "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"];
  env.PATH = [...new Set(dirs.filter(Boolean))].join(":");
  // A session's own, when the app was started from one: agentbook would think it's in there.
  for (const k of Object.keys(env)) if (k === "CLAUDECODE" || k.startsWith("CLAUDE_CODE_") || k === "_" || k === "SHLVL") delete env[k];
  return env;
}

// agentbook's data folder, as plugin/shared/home.ts has it.
function home() {
  if (process.env.AGENTBOOK_HOME) return process.env.AGENTBOOK_HOME;
  const root = process.env.AGENTBOOK_ROOT || path.join(os.homedir(), ".agentbook");
  const said = (file, key) => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"))?.[key];
    } catch {
      return null;
    }
  };
  const account = said(path.join(root, "accounts", "accounts.json"), "default");
  if (typeof account !== "string" || !/^[\w-]+$/.test(account)) return root;
  return [root, path.join(root, "accounts", account)].find((dir) => said(path.join(dir, "machine.json"), "account") === account) || root;
}

const args = process.argv.slice(2);
if (args[0] === "--where") {
  const cli = path.join(home(), "cli");
  console.log(JSON.stringify({ log: path.join(cli, "cli.log"), off: !!fs.statSync(path.join(cli, "off"), { throwIfNoEntry: false })?.isFile() }));
  process.exit(0);
}
const at = args[0] === "--at" ? args.splice(0, 2)[1] : null;
const [program, words] = at ? [path.join(at, "bin", "agentbook"), args] : [process.execPath, [path.join(HERE, "agentbook", "plugin", "agentbook.mjs"), ...args]];
const child = spawn(program, words, { env: environment(), cwd: os.homedir(), stdio: "inherit" });
child.on("error", (e) => {
  console.error(e.message);
  process.exit(1);
});
child.on("exit", (code, signal) => process.exit(signal ? 1 : (code ?? 1)));
