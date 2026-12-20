// Starting one of agentbook's programs that answer the internet (the bot server, ../botserver/; the app server,
// ../appserver/) as a process of its own, held to its folder by Node's permission model, as your contacts connection is
// (../contacts-connection/spawn.ts): it reads its own code and this folder's, and reads and writes its folder; no child
// processes, no workers, no code from strings, no native addons. Its environment has nothing of agentbook's. It stops
// when agentbook-cli does (its stdin closes).

import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Readable } from "node:stream";
import { allowNetFlags } from "../lib/node-flags.ts";
import { CODE_ROOT } from "../shared/bundle.ts";

export interface Apart<To> {
  pid: number | undefined;
  tell(m: To): void;
  exited: Promise<number | null>;
  stop(): Promise<void>;
}
// What Node runs it with. `code`: its folder in plugin/, with its main.ts; `reads`: the other folders of plugin/ its
// code is in.
export function apartArgs(dir: string, code: string, reads: string[] = []): string[] {
  const may = [code, "apart", ...reads].map((d) => `--allow-fs-read=${path.join(CODE_ROOT, d)}/*`);
  return ["--permission", ...allowNetFlags(), `--allow-fs-read=${dir}/*`, `--allow-fs-write=${dir}/*`, ...may, "--disallow-code-generation-from-strings", "--disable-warning=SecurityWarning", "--disable-warning=ExperimentalWarning", path.join(CODE_ROOT, code, "main.ts"), "--dir", dir];
}
// What's called from the internet may say only so much in the log, whoever's calling.
export function atMost(name: string, log: (line: string) => void, lines = 30): (line: string) => void {
  let from = 0;
  let n = 0;
  return (line) => {
    if (Date.now() - from > 60e3) {
      if (n > lines) log(`${name}: ${n - lines} more lines in that minute, not kept`);
      from = Date.now();
      n = 0;
    }
    if (++n <= lines) log(line);
  };
}
// What it says, a line at a time, up to `most` characters each: one that answers the internet isn't trusted to end its
// lines. `over`: it said a longer one, and no more is read.
function lines(from: Readable, most: number, line: (s: string) => void, over: () => void): void {
  let rest = "";
  from.setEncoding("utf8");
  from.on("data", (s: string) => {
    const all = (rest + s).split("\n");
    rest = all.pop()!;
    if (rest.length > most || all.some((x) => x.length > most)) {
      from.removeAllListeners("data");
      from.resume();
      return over();
    }
    for (const x of all) line(x);
  });
  from.on("end", () => rest && line(rest));
}
// A call is at most 128 KB, which JSON can write six times as long.
const LINE_MAX = 1024 * 1024;
// `name`: what its lines in the log begin with. What it says comes as a JSON line each, to `heard`; {t: "log"} to the log.
export function spawnApart<From extends { t: string }, To>({ name, args, dir, heard, log: all }: { name: string; args: (dir: string) => string[]; dir: string; heard: (m: From) => void; log: (line: string) => void }): Apart<To> {
  const log = atMost(name, all);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const real = fs.realpathSync(dir);
  // Only what Node needs to run: none of agentbook's settings or secrets.
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG };
  const child = spawn(process.execPath, args(real), { env, cwd: real, stdio: ["pipe", "pipe", "pipe"] });
  const tooLong = () => {
    log(`${name}: the program said a line past ${LINE_MAX} characters, so agentbook stopped the program.`);
    child.kill("SIGKILL");
  };
  lines(child.stdout, LINE_MAX, (line) => {
    let m: From | { t: "log"; line: string } | null = null;
    try {
      m = JSON.parse(line);
    } catch {}
    if (!m || typeof m !== "object" || typeof m.t !== "string") return log(`${name}: ${line.slice(0, 300)}`);
    if (m.t === "log") log(`${name}: ${String((m as { line: string }).line).slice(0, 300)}`);
    else heard(m as From);
  }, tooLong);
  lines(child.stderr, LINE_MAX, (line) => line.trim() && log(`${name}: ${line.slice(0, 300)}`), tooLong);
  child.stdin.on("error", () => {});
  const exited = new Promise<number | null>((r) => {
    // Once all it said is read too: why it stopped comes before that it did.
    child.on("close", (code) => r(code));
    child.on("error", (e) => (log(`${name}: the program didn't start: ${e.message}`), r(1)));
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
