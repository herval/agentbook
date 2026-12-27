// `agentbook-cli vault`: an agent's way to use the keys in its person's Vault (design/vault.md) without ever holding one.
//
//   agentbook-cli vault run NAME [NAME…] -- COMMAND [ARG…]   runs COMMAND with those keys in its environment, and what
//                                                           it prints with each value masked ([redacted: NAME])
//   agentbook-cli vault mask [NAME…]                         stdin to stdout, masked: the thread's keys, or these
//   agentbook-cli vault list                                 the names this thread may use, and their notes
//
// There's no `vault get`: whatever prints a value hands it to the agent. `vault env --once ID` is the hook's (hooks/
// hook.ts): it prints the exports for a Bash command Claude Code runs with keys, into that command's own subshell, and
// only for the one-time id the hook asked the daemon for, so it isn't a way to print them either. The values come from agentbook-cli's daemon
// (daemon.ts's /api/local/vault, with this machine's key), which asks the server for them for the thread this runs in
// and holds them 5 minutes, in memory. What it can't stop (a command that changes a key and prints it, or sends it
// somewhere) is on the Vault page and in the design.

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CODE_ROOT } from "../shared/bundle.ts";
import { HOME } from "../shared/store.ts";
import { NAME_RE, exportLine, nameError } from "../shared/vault.ts";
import { PORT, apiCall, identity } from "../lib/common.ts";
import { Masker, formsFor } from "./vault-mask.ts";

// What `vault run` exits with when it can't run the command (no such key, no daemon), as `env` does: the command's own
// codes are its own.
const FAILED = 125;

export const USAGE = `agentbook-cli vault run NAME [NAME…] -- COMMAND [ARG…]   run COMMAND with those keys from your Vault in its
                                                         environment, what it prints masked
agentbook-cli vault mask [NAME…]                         copy stdin to stdout with the thread's keys (or these) masked
agentbook-cli vault list                                 the keys this thread may use, by name`;

// Where agents' commands find agentbook-cli by its path (it isn't on their PATH): a small script in the data folder
// that runs this one with this data folder and port. Written as the daemon starts. -> its path, or null.
export const vaultCliPath = () => path.join(HOME, "bin", "agentbook-cli");
export function writeVaultCli(log: (s: string) => void = () => {}): string | null {
  const q = (s: string) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const file = vaultCliPath();
  const text = `#!/bin/sh\n# agentbook-cli, for agents' commands: \`agentbook-cli vault run NAME -- COMMAND\`. agentbook-cli writes this as it starts.\nAGENTBOOK_HOME=${q(HOME)} AGENTBOOK_PORT=${q(String(PORT))} exec ${q(process.execPath)} ${q(path.join(CODE_ROOT, "cli", "main.mjs"))} "$@"\n`;
  try {
    if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return file;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, { mode: 0o755 });
    fs.chmodSync(file, 0o755);
    return file;
  } catch (e) {
    log(`vault: couldn't write ${file}: ${e.message}`);
    return null;
  }
}

// The daemon's answer, or { error }.
async function ask(route: string, body: unknown): Promise<Record<string, any>> {
  try {
    const { data } = await apiCall("POST", `/api/local/vault${route}`, body, { timeout: 15000 });
    return data && typeof data === "object" ? data : { error: String(data || "agentbook-cli gave no answer.") };
  } catch (e) {
    return { error: /isn't running at/.test(e.message) ? "agentbook-cli isn't running on this machine (agentbook-cli up starts it)." : e.message };
  }
}
// Keys that are there, for other workspaces' threads.
const notHere = (names: string[]) => `${names.join(", ")} ${names.length === 1 ? "isn't" : "aren't"} for this thread's workspace. Your person picks the workspaces in agentbook's Settings › Vault: ask them to add this one.`;
// The values of these keys, for the thread this runs in. Throws, saying why, when there's one it can't have.
async function valuesOf(names: string[], command: string | null, how: "run" | "mask"): Promise<Record<string, string>> {
  const r = await ask("", { names, proc: identity().proc, command, how });
  if (r.error) throw new Error(r.error);
  if (r.elsewhere?.length) throw new Error(notHere(r.elsewhere));
  if (r.missing?.length) throw new Error(`${r.missing.length === 1 ? `There's no key named ${r.missing[0]}` : `There are no keys named ${r.missing.join(", ")}`} in your Vault. Add ${r.missing.length === 1 ? "it" : "them"} in agentbook's Settings › Vault (or ask your person to), then run this again. \`agentbook-cli vault list\` lists the ones there are.`);
  return r.values || {};
}

// `vault run`: the command, with the keys in its environment and its output masked; exits as it does.
async function run(args: string[]): Promise<never> {
  const dash = args.indexOf("--");
  const names = (dash < 0 ? args : args.slice(0, dash)).filter(Boolean);
  const cmd = dash < 0 ? [] : args.slice(dash + 1);
  if (!names.length || !cmd.length) fail(`Usage: ${USAGE.split("\n")[0].replace(/\s{2,}.*/, "")}`);
  const bad = names.map(nameError).find(Boolean);
  if (bad) fail(bad);
  let values: Record<string, string>;
  try {
    values = await valuesOf(names, cmd.join(" "), "run");
  } catch (e) {
    fail(e.message);
  }
  const forms = formsFor(values, { bytes: true });
  const child = spawn(cmd[0], cmd.slice(1), { env: { ...process.env, ...values }, stdio: ["inherit", "pipe", "pipe"] });
  values = null;
  const pipe = (from: NodeJS.ReadableStream, to: NodeJS.WriteStream) => {
    const m = new Masker(forms);
    from.on("data", (c: Buffer) => to.write(m.push(c)));
    return new Promise<void>((done) => from.on("end", () => (to.write(m.end()), done())));
  };
  const piped = Promise.all([pipe(child.stdout, process.stdout), pipe(child.stderr, process.stderr)]);
  // What it's sent (Ctrl-C, a tool's timeout) goes on to the command, which decides.
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => child.kill(sig));
  const code = await new Promise<number>((done) => {
    child.on("error", (e: NodeJS.ErrnoException) => {
      process.stderr.write(`agentbook-cli vault: ${e.code === "ENOENT" ? `there's no command ${cmd[0]} here` : e.message}\n`);
      done(e.code === "ENOENT" ? 127 : 126);
    });
    child.on("exit", (c, sig) => done(c ?? 128 + (sig ? (({ SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 }) as Record<string, number>)[sig] || 1 : 1)));
  });
  await Promise.race([piped, new Promise((r) => setTimeout(r, 2000))]);
  await new Promise<void>((r) => process.stdout.write("", () => r()));
  process.exit(code);
}

// `vault mask`: stdin to stdout, masked.
async function mask(names: string[]): Promise<never> {
  const bad = names.map(nameError).find(Boolean);
  if (bad) fail(bad);
  if (!names.length) {
    const r = await ask("/list", { proc: identity().proc });
    if (r.error) fail(r.error);
    names = (r.keys || []).map((k) => k.name).filter((n) => NAME_RE.test(n));
  }
  let forms = [];
  if (names.length) {
    try {
      forms = formsFor(await valuesOf(names, null, "mask"), { bytes: true });
    } catch (e) {
      fail(e.message);
    }
  }
  const m = new Masker(forms);
  process.stdin.on("data", (c: Buffer) => process.stdout.write(m.push(c)));
  await new Promise<void>((r) => process.stdin.on("end", () => r()));
  await new Promise<void>((r) => process.stdout.write(m.end(), () => r()));
  process.exit(0);
}

// `vault env --once ID`: the exports of the keys the hook asked for, for its command's subshell to eval (shared/
// vault.ts's vaultShell). Nothing without that id, which the daemon forgets as it answers.
async function env(args: string[]): Promise<never> {
  const i = args.indexOf("--once");
  const once = i < 0 ? "" : String(args[i + 1] || "");
  if (!once) fail("vault env is for agentbook's Claude Code hook. Use a key through `agentbook-cli vault run NAME -- COMMAND`.");
  const r = await ask("", { once });
  if (r.error) fail(r.error);
  if (r.elsewhere?.length) fail(notHere(r.elsewhere));
  if (r.missing?.length) fail(`There's no key named ${r.missing.join(", ")} in your Vault any more.`);
  const lines = Object.entries((r.values || {}) as Record<string, string>).filter(([n, v]) => NAME_RE.test(n) && typeof v === "string").map(([n, v]) => exportLine(n, v));
  await new Promise<void>((done) => process.stdout.write(lines.length ? lines.join("\n") + "\n" : "", () => done()));
  process.exit(0);
}

async function list(): Promise<string> {
  const r = await ask("/list", { proc: identity().proc });
  if (r.error) throw new Error(r.error);
  if (r.why) return r.why;
  const keys = (r.keys || []).filter((k) => NAME_RE.test(k?.name));
  if (!keys.length) return "Your Vault has no keys for this thread: add them in agentbook's Settings › Vault.";
  const w = Math.max(...keys.map((k) => k.name.length));
  return keys.map((k) => `${k.name.padEnd(w)}  ${String(k.note || "").replace(/\s+/g, " ").slice(0, 120)}`.trimEnd()).join("\n");
}

function fail(why: string): never {
  process.stderr.write(`agentbook-cli vault: ${why}\n`);
  process.exit(FAILED);
}

export async function vaultCommand([sub, ...args]: string[]): Promise<string> {
  switch (sub) {
    case "run":
      return run(args);
    case "mask":
      return mask(args);
    case "env":
      return env(args);
    case "list":
    case "ls":
      return list();
    default:
      return USAGE;
  }
}
