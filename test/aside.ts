#!/usr/bin/env node
// Short programs started from a process of their own (plugin/cli/aside.ts): each answers as it does started from here
// (how it ended, what it said, why it couldn't start, stopped for taking too long or saying too much); one with a group
// of its own leaves nothing behind; that process killed is started again, and what it was at is said to have been
// stopped, not done twice; one that can't start leaves programs to start from here; and it goes when agentbook does,
// and never keeps it.
// Run: node test/aside.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { asideOn, asidePid, runAside, runHere } from "../plugin/cli/aside.ts";
import type { AsideError, AsideOpts } from "../plugin/cli/aside.ts";

let failed = 0;
const check = (ok: boolean, name: string, more = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !more ? "" : `\n      ${more}`}`);
  if (!ok) failed++;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(what: () => T | null, ms: number): Promise<T | null> => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(30)) {
    const got = what();
    if (got) return got;
  }
  return null;
};

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-aside-")));
const NODE = process.execPath;
type Said = { err: AsideError | null; out: string; bad: string };
const ran = (how: typeof runHere, file: string, args: string[], opts: AsideOpts = {}) => new Promise<Said>((r) => how(file, args, opts, (err, out, bad) => r({ err, out, bad })));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const brief = ({ err, out, bad }: Said) => JSON.stringify({ err: err && { code: err.code ?? null, killed: !!err.killed, signal: err.signal ?? null, message: err.message }, out, bad });

/* ---------- until the daemon wants it ---------- */
check((await ran(runAside, "echo", ["hi"])).out === "hi\n" && asidePid() === null, "nothing asked for it: a program starts from here");

/* ---------- the same answers ---------- */
asideOn();
const cases: [string, string, string[], AsideOpts][] = [
  ["one that ends well", "echo", ["héllo"], {}],
  ["in its folder", "pwd", [], { cwd: dir }],
  ["with its environment", "/bin/sh", ["-c", "echo $ASIDE"], { env: { ASIDE: "yes", PATH: process.env.PATH } }],
  ["one that fails", "/bin/sh", ["-c", "echo out; echo why >&2; exit 3"], {}],
  ["one that isn't there", "agentbook-no-such-program", ["x"], {}],
  ["in a folder that isn't there", "echo", ["x"], { cwd: path.join(dir, "gone") }],
  ["one that says too much", NODE, ["-e", "process.stdout.write('x'.repeat(5000))"], { maxBuffer: 1000 }],
  ["one that takes too long", "sleep", ["20"], { timeout: 300 }],
];
for (const group of [false, true])
  for (const [name, file, args, opts] of cases) {
    const [here, aside] = await Promise.all([ran(runHere, file, args, { ...opts, group }), ran(runAside, file, args, { ...opts, group })]);
    check(brief(here) === brief(aside), `${name}${group ? ", in a group of its own" : ""}: as from here`, `${brief(here)}\n${brief(aside)}`);
  }
check(asidePid() !== null, "(it was up)");
const big = await ran(runAside, NODE, ["-e", "process.stdout.write('é'.repeat(3e6))"], { maxBuffer: 32 << 20 });
check(big.out.length === 3e6 && !big.out.includes("\uFFFD"), "6 MB comes back whole", `${big.out.length}`);
const many = await Promise.all(Array.from({ length: 40 }, (_, i) => ran(runAside, "echo", [String(i)])));
check(many.every((m, i) => m.out === `${i}\n`), "40 at once: each its own answer");

/* ---------- a group leaves nothing behind ---------- */
const kid = path.join(dir, "kid");
const holds = `sleep 30 & echo $! > ${kid}; exit 0`; // it ends, and what it started still has its output
const late = await ran(runAside, "/bin/sh", ["-c", holds], { timeout: 700, group: true });
const left = Number(fs.readFileSync(kid, "utf8"));
check(!!late.err?.killed && !!(await until(() => !alive(left) || null, 3000)), "what it started, still holding its output, goes with it", brief(late));

/* ---------- it's killed ---------- */
const was = asidePid();
const cut = ran(runAside, "/bin/sh", ["-c", `echo x >> ${path.join(dir, "times")}; sleep 2`]);
await until(() => fs.existsSync(path.join(dir, "times")) || null, 5000);
process.kill(was, "SIGKILL");
const said = await cut;
check(!!said.err?.killed && /stopped/.test(said.err.message), "killed, what it was at is said to have been stopped", brief(said));
await sleep(200);
check(fs.readFileSync(path.join(dir, "times"), "utf8") === "x\n", "and isn't done twice");
check((await ran(runAside, "echo", ["again"])).out === "again\n" && asidePid() !== null && asidePid() !== was, "the next one starts another");

/* ---------- agentbook goes, with and without something running ---------- */
const aside = JSON.stringify(path.resolve("plugin/cli/aside.ts"));
const alone = (code: string) => spawnSync(NODE, ["--no-warnings", "--input-type=module", "-e", `import { asideOn, asidePid, runAside } from ${aside}; asideOn(); ${code}`], { encoding: "utf8", timeout: 20e3 });
const quit = alone(`runAside("echo", ["hi"], {}, (e, out) => console.log(out.trim(), asidePid()));`);
const [hi, pid] = quit.stdout.trim().split(" ");
check(hi === "hi" && quit.status === 0 && !!(await until(() => !alive(Number(pid)) || null, 5000)), "with nothing left to run, agentbook ends, and it does", JSON.stringify(quit.stdout + quit.stderr));
const killed = alone(`runAside("sleep", ["5"], {}, () => {}); setTimeout(() => { console.log(asidePid()); process.kill(process.pid, "SIGKILL"); }, 500);`);
check(killed.signal === "SIGKILL" && !!(await until(() => !alive(Number(killed.stdout)) || null, 5000)), "agentbook killed: it goes too", killed.stdout);

/* ---------- it can't start ---------- */
const none = alone(`process.execPath = "/no/such/node"; runAside("echo", ["hi"], {}, (e, out) => console.log(out.trim(), asidePid()));`);
check(none.stdout.trim() === "hi null", "with no Node to start it with, the program starts from here", none.stdout + none.stderr);

fs.rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
