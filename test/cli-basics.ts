#!/usr/bin/env node
// What agentbook-cli has to manage alone, as a plugin from the repo: its launcher doesn't need bin/agentbook or
// server/, help and --version work with no daemon and no login, and its files say what's true about it.
// Run: node test/cli-basics.ts

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { testPort } from "./harness-ports.ts";

const TEST = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(TEST, "..");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-cli-basics-")));
const PORT = testPort(6510, 40);

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const json = (f) => JSON.parse(fs.readFileSync(path.join(REPO, f), "utf8"));

// A fake claude that writes down what it was started with.
const bin = path.join(BASE, "bin");
const CALLS = path.join(BASE, "claude.log");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "claude"), `#!/bin/sh\nprintf '%s\\n' "channel=$AGENTBOOK_CHANNEL plugin_dir=$AGENTBOOK_PLUGIN_DIR $*" >> "${CALLS}"\n`, { mode: 0o755 });
const lastCall = () => fs.readFileSync(CALLS, "utf8").trim().split("\n").at(-1);

// What ships, with nothing else around it: no bin/agentbook, no server/.
const SHIP = path.join(BASE, "ship");
fs.mkdirSync(path.join(SHIP, "bin"), { recursive: true });
fs.cpSync(path.join(REPO, "plugin"), path.join(SHIP, "plugin"), { recursive: true });
fs.copyFileSync(path.join(REPO, "bin", "agentbook-cli"), path.join(SHIP, "bin", "agentbook-cli"));

const USER = path.join(BASE, "person");
const DATA = path.join(USER, ".agentbook");
fs.mkdirSync(USER);
// Its page's port too: agentbook stop ends what's on that one, which without this is this machine's own agentbook.
const env = { PATH: `${bin}:${process.env.PATH}`, HOME: USER, AGENTBOOK_HOME: DATA, AGENTBOOK_PORT: String(PORT), AGENTBOOK_SERVER_PORT: String(PORT + 1), CLAUDE_CONFIG_DIR: path.join(USER, ".claude") };
const run = (file, ...args) => spawnSync(file, args, { env, encoding: "utf8", timeout: 30000 });
const CLI = path.join(SHIP, "bin", "agentbook-cli");
const OLD = path.join(REPO, "bin", "agentbook");
const HAS_OLD = fs.existsSync(OLD);

try {
  // ---------- Claude Code with agentbook's channel ----------
  check(!fs.existsSync(path.join(SHIP, "bin", "agentbook")) && !fs.existsSync(path.join(SHIP, "server")), "(what ships has no bin/agentbook and no server/)");
  check(run(CLI, "claude", "--resume", "a b").status === 0, "agentbook-cli claude runs with no bin/agentbook");
  check(lastCall() === "channel=1 plugin_dir= --dangerously-load-development-channels plugin:agentbook@agentbook --resume a b", `and starts Claude Code with the channel and your arguments (${lastCall()})`);
  check(run(CLI, "dev", "-c").status === 0, "agentbook-cli dev runs with no bin/agentbook");
  const dev = /^channel=1 plugin_dir=(\S+) --plugin-dir (\S+) --dangerously-load-development-channels plugin:agentbook@inline -c$/.exec(lastCall());
  check(dev?.[1] === path.join(SHIP, "plugin") && dev[2].startsWith(path.join(DATA, "cli", "plugin-copies") + path.sep), `and loads the plugin from a copy of this folder's (${lastCall()})`);
  check(fs.existsSync(path.join(dev?.[2] || "", ".claude-plugin", "plugin.json")), "which is really there");
  // A PATH without ~/.local/bin, as a command over ssh has: Node alone, in a folder of its own, so no other claude is
  // on it (this machine's real one may be beside its Node).
  const sshHome = path.join(BASE, "over-ssh");
  const nodeOnly = path.join(BASE, "node-only");
  fs.mkdirSync(path.join(sshHome, ".local", "bin"), { recursive: true });
  fs.mkdirSync(nodeOnly);
  fs.symlinkSync(process.execPath, path.join(nodeOnly, "node"));
  fs.copyFileSync(path.join(bin, "claude"), path.join(sshHome, ".local", "bin", "claude"));
  fs.chmodSync(path.join(sshHome, ".local", "bin", "claude"), 0o755);
  const thin = spawnSync(CLI, ["claude", "-p", "over ssh"], { env: { ...env, HOME: sshHome, PATH: `${nodeOnly}:/usr/bin:/bin` }, encoding: "utf8", timeout: 30000 });
  check(thin.status === 0 && lastCall().endsWith("plugin:agentbook@agentbook -p over ssh"), `with ~/.local/bin off PATH, it still finds the claude Claude Code's installer put there (${(thin.stderr || lastCall()).trim()})`);

  // Only where bin/agentbook is: this test can ship without it.
  if (HAS_OLD) {
    check(run(OLD, "claude", "-c").status === 0 && lastCall().endsWith("plugin:agentbook@agentbook -c") && lastCall().startsWith("channel=1"), "agentbook claude still works here");
    check(run(OLD, "dev").status === 0 && lastCall().includes(`plugin_dir=${path.join(REPO, "plugin")} --plugin-dir`), "and so does agentbook dev");
  }

  // ---------- help and --version ----------
  fs.rmSync(DATA, { recursive: true, force: true });
  const { version } = json("plugin/.claude-plugin/plugin.json");
  for (const a of ["--version", "-v", "version"]) {
    const r = run(CLI, a);
    check(r.status === 0 && r.stdout.trim() === `agentbook-cli ${version}` && !r.stderr, `${a} says the plugin's version (${JSON.stringify(r.stdout + r.stderr)})`);
  }
  for (const a of ["help", "--help", "-h"]) {
    const r = run(CLI, a);
    check(r.status === 0 && r.stdout.startsWith(`agentbook-cli ${version}:`) && !r.stderr, `${a} prints its help`);
  }
  if (HAS_OLD) check(run(OLD, "--version").stdout.trim() === `agentbook-cli ${version}`, "bin/agentbook passes them on");
  // Those that would do something at once, asked what they do: most took no notice of it, and went ahead.
  const calls = fs.readFileSync(CALLS, "utf8");
  const start = (file: string, ...args: string[]) =>
    new Promise<{ status: number | null; out: string }>((done) => {
      const child = spawn(file, args, { env, stdio: ["ignore", "pipe", "pipe"], timeout: 30000 });
      let out = "";
      for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (out += d));
      child.on("close", (status) => done({ status, out }));
    });
  const asked = [["update", "--help"], ["update", "-h"], ["update", "auto", "--help"], ["uninstall", "--help"], ["off", "--help"], ["down", "--help"], ["up", "--help"], ["restart", "--help"], ["webui", "--no-open", "--help"], ["logout", "--help"], ["run", "--help"], ["help", "update"]];
  const said = await Promise.all(asked.map((a) => start(CLI, ...a)));
  for (const [i, a] of asked.entries()) {
    const c = a[0] === "help" ? a[1] : a[0];
    const { status, out } = said[i];
    check(status === 0 && out.trim().split("\n").every((l) => /^ {4}/.test(l) || new RegExp(`^( {2})?agentbook-cli .*\\b${c}\\b`).test(l)), `agentbook-cli ${a.join(" ")} says what ${c} does (${JSON.stringify(out.slice(0, 90))})`);
  }
  check(/restart/.test(said[0].out) && said[0].out.includes("update main|releases") && said[0].out === said[1].out && said[0].out === said[2].out, "of update: all it takes, and that it restarts");
  if (HAS_OLD) check(/^agentbook-cli up, down, restart/.test((await start(OLD, "stop", "--help")).out.trim()), "agentbook stop --help too");
  check(fs.readFileSync(CALLS, "utf8") === calls, "and none of them ran Claude Code");
  check(!fs.existsSync(DATA), "none of them makes its data folder, or starts anything that would");
  check(!(await fetch(`http://127.0.0.1:${PORT}/api/health`).catch(() => null)), "and no daemon is running");

  const help = run(CLI, "help").stdout;
  const { asksHelp, COMMANDS, helpOn } = await import("../plugin/cli/commands.ts");
  const left = COMMANDS.filter((c) => !["connect", "local"].includes(c) && !new RegExp(`agentbook-cli (\\S*\\|)?${c}\\b|(, |\\|)(--)?${c}\\b`).test(help));
  check(!left.length, `help names each command (left out: ${left.join(", ") || "none"})`);
  const all = helpOn("");
  const whole = COMMANDS.filter((c) => helpOn(c) === all);
  check(!whole.length, `and has a part on each, for <command> --help (without: ${whole.join(", ") || "none"})`);
  check(/^ {2}agentbook-cli login .*\n(.*\n)+ {6}--no-update .*$/.test(helpOn("connect")) && !helpOn("connect").includes("logout ["), "with what's under it, and nothing of the next");
  check(asksHelp(["run", "--help"]) && !asksHelp(["run", "NAME", "--", "gh", "--help"]), "a --help after -- is for the command it runs");
  check(run(CLI, "claude", "--help").status === 0 && lastCall().endsWith("plugin:agentbook@agentbook --help"), "and agentbook-cli claude --help is Claude Code's");
  check(help.includes(path.join(DATA, "cli", "cli.log")), "and where its log is");
  check(!/\bsessions?\b/.test(help), "and doesn't call a thread a session");

  const none = run(CLI, "nope");
  check(none.status === 1 && /there's no nope command/.test(none.stderr) && none.stderr.includes("help"), "a command it doesn't have is still an error, and says what it has");

  // ---------- what its files say ----------
  const root = json("package.json");
  check(root.version === undefined || root.version === version, "the root package.json has no version to disagree with the plugin's");
  for (const f of ["plugin/openclaw/package.json", "plugin/dsh/package.json"]) {
    const p = json(f);
    check(/github\.com\/herval\/agentbook\.git$/.test(p.repository?.url || "") && !p.repository?.directory, `${f} says its repository, wherever it ends up in there`);
  }
  const security = fs.readFileSync(path.join(REPO, "plugin", "SECURITY.md"), "utf8");
  check(security.includes("https://github.com/herval/agentbook/security/advisories/new"), "SECURITY.md, beside the README, reports through GitHub");
  check(!/[\w.+-]+@[\w-]+\.\w+/.test(security), "with no email address");
  check(fs.readFileSync(path.join(REPO, "plugin", "README.md"), "utf8").includes("(SECURITY.md)"), "and the README links to it");
} finally {
  fs.rmSync(BASE, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} checks failed` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
