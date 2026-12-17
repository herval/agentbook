// Starting the bot server (main.ts) as a process of its own, held to its folder by Node's permission model, as your
// contacts connection is (../contacts-connection/spawn.ts): it reads its own code, and reads and writes its folder; no child processes, no
// workers, no code from strings, no native addons. Its environment has nothing of agentbook's. It stops when
// agentbook-cli does (its stdin closes).

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { allowNetFlags } from "../lib/node-flags.ts";
import { CODE_ROOT } from "../shared/bundle.ts";
import type { FromBotServer, ToBotServer } from "./wire.ts";

const HERE = path.join(CODE_ROOT, "botserver");
// agentbook-bot, the command-line tool it serves at /bot.
export const botScript = (): string => fs.readFileSync(path.join(HERE, "agentbook-bot"), "utf8");

export interface BotServer {
  pid: number | undefined;
  tell(m: ToBotServer): void;
  exited: Promise<number | null>;
  stop(): Promise<void>;
}
export function botServerArgs(dir: string): string[] {
  return ["--permission", ...allowNetFlags(), `--allow-fs-read=${dir}/*`, `--allow-fs-write=${dir}/*`, `--allow-fs-read=${HERE}/*`, "--disallow-code-generation-from-strings", "--disable-warning=SecurityWarning", "--disable-warning=ExperimentalWarning", path.join(HERE, "main.ts"), "--dir", dir];
}
// What's called from the internet may say only so much in the log, whoever's calling.
export function atMost(log: (line: string) => void, lines = 30): (line: string) => void {
  let from = 0;
  let n = 0;
  return (line) => {
    if (Date.now() - from > 60e3) {
      if (n > lines) log(`bots: ${n - lines} more lines in that minute, not kept`);
      from = Date.now();
      n = 0;
    }
    if (++n <= lines) log(line);
  };
}
export function spawnBotServer({ dir, heard, log: all }: { dir: string; heard: (m: Exclude<FromBotServer, { t: "log" }>) => void; log: (line: string) => void }): BotServer {
  const log = atMost(all);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const real = fs.realpathSync(dir);
  // Only what Node needs to run: none of agentbook's settings or secrets.
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG };
  const child = spawn(process.execPath, botServerArgs(real), { env, cwd: real, stdio: ["pipe", "pipe", "pipe"] });
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    let m: FromBotServer;
    try {
      m = JSON.parse(line);
    } catch {
      return log(`bots: ${line.slice(0, 300)}`);
    }
    if (m.t === "log") log(`bots: ${String(m.line).slice(0, 300)}`);
    else heard(m);
  });
  readline.createInterface({ input: child.stderr }).on("line", (line) => line.trim() && log(`bots: ${line.slice(0, 300)}`));
  child.stdin.on("error", () => {});
  const exited = new Promise<number | null>((r) => {
    // Once all it said is read too: why it stopped comes before that it did.
    child.on("close", (code) => r(code));
    child.on("error", (e) => (log(`bots: the bot server didn't start: ${e.message}`), r(1)));
  });
  return {
    pid: child.pid,
    tell: (m) => void (child.stdin.writable && child.stdin.write(JSON.stringify(m) + "\n")),
    exited,
    async stop() {
      if (child.exitCode !== null || child.signalCode) return;
      child.stdin.end();
      const t = setTimeout(() => child.kill("SIGKILL"), 5000);
      await exited;
      clearTimeout(t);
    },
  };
}
