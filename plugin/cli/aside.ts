// Short programs (git, ps, lsof, `claude agents`), started from a small process of their own rather than from this
// one. Starting a program stops whoever starts it until the system has it going: some 5 ms on a quiet machine, 50 and
// more on one that agents keep busy, and agentbook looks at every project's branches, over and over. In the process
// that also serves the page, that was the page not answering, a second or two at a time.
//
// runAside() is execFile's: the same arguments, error and output. asideOn() is the daemon's, which lives long enough to
// want it: until then, and wherever that process can't be started (its Node was updated away, this file's neighbor isn't
// there), programs start from here as they always did. What doesn't end by itself, or outlives agentbook (a session, a
// terminal), never comes this way.

import { execFile, fork, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import path from "node:path";
import { CODE_ROOT } from "../shared/bundle.ts";

export interface AsideOpts {
  cwd?: string;
  // Nothing said: this process's.
  env?: NodeJS.ProcessEnv;
  timeout?: number;
  maxBuffer?: number;
  // In a process group of its own, all of which goes when it takes too long or says too much, and which it isn't done
  // before: a helper of its can hold on to its output after it ended.
  group?: boolean;
}
// As execFile's: `code` its exit code, or why it couldn't start ("ENOENT"); `killed`, when agentbook stopped it.
export type AsideError = Error & { code?: string | number | null; killed?: boolean; signal?: string | null };
export type AsideDone = (err: AsideError | null, stdout: string, stderr: string) => void;
// What goes to that process, and what comes back.
export type AsideAsk = { id: number; file: string; args: string[]; opts: AsideOpts };
export type AsideAnswer = { id: number; err: { message: string; code?: string | number | null; killed?: boolean; signal?: string | null } | null; stdout: string; stderr: string };

const OUT_MAX = 1024 * 1024;

// Run one, from whichever process this is called in.
export function runHere(file: string, args: string[], opts: AsideOpts, done: AsideDone): void {
  if (opts.group) return runGroup(file, args, opts, done);
  const { group, ...rest } = opts;
  try {
    execFile(file, args, { maxBuffer: OUT_MAX, ...rest, encoding: "utf8" }, (err, stdout, stderr) => done(err as AsideError | null, stdout, stderr));
  } catch (e) {
    // What spawn throws rather than says: an argument with a null byte in it, too many files open.
    done(e as AsideError, "", "");
  }
}
function runGroup(file: string, args: string[], { cwd, env, timeout = 0, maxBuffer = OUT_MAX }: AsideOpts, done: AsideDone): void {
  const start = () => spawn(file, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let child: ReturnType<typeof start>;
  try {
    child = start();
  } catch (e) {
    return done(e as AsideError, "", "");
  }
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  const said = (b: Buffer[]) => Buffer.concat(b).toString("utf8");
  let bytes = 0;
  let over = false;
  const end = (e: AsideError | null) => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    done(e, said(out), said(err));
  };
  const stop = (message: string, code: string | null = null) => {
    if (over) return;
    try {
      if (child.pid > 1) process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
    child.stdout.destroy();
    child.stderr.destroy();
    end(Object.assign(new Error(message), { killed: true, code }));
  };
  const timer = timeout ? setTimeout(() => stop(`${file} didn't finish in ${timeout / 1000} seconds`), timeout) : undefined;
  const collect = (into: Buffer[]) => (b: Buffer) => {
    bytes += b.length;
    if (bytes > maxBuffer) return stop(`${file} said more than ${maxBuffer} bytes`, "ERR_CHILD_PROCESS_STDIO_MAXBUFFER");
    into.push(b);
  };
  child.stdout.on("data", collect(out));
  child.stderr.on("data", collect(err));
  child.on("error", (e) => end(e as AsideError));
  child.on("close", (code, signal) => end(code === 0 ? null : Object.assign(new Error(`Command failed: ${[file, ...args].join(" ")}\n${said(err)}`), { code, signal, killed: false })));
}

/* ---------- the process they start from ---------- */

let on = false;
let helper: ChildProcess | null = null;
let failedAt = 0; // when it last couldn't be started, or went as soon as it was
let nextId = 1;
const asked = new Map<number, { done: AsideDone; ask: AsideAsk }>();
const AGAIN_MS = 60e3;

export function asideOn(): void {
  on = true;
}
// Whether one is up, and its pid (a test's to ask).
export const asidePid = (): number | null => helper?.pid ?? null;

function started(): ChildProcess | null {
  if (helper) return helper;
  if (!on || Date.now() - failedAt < AGAIN_MS) return null;
  let child: ChildProcess;
  try {
    // Its own file even in the bundle, as a routine's runner is (routines.ts).
    child = fork(path.join(CODE_ROOT, "cli", "aside-runner.ts"), [], { serialization: "advanced", execArgv: ["--no-warnings"], stdio: ["ignore", "ignore", "ignore", "ipc"] });
  } catch {
    failedAt = Date.now();
    return null;
  }
  helper = child;
  let up = false;
  child.on("message", (m: AsideAnswer) => {
    up = true;
    const a = asked.get(m.id);
    if (!asked.delete(m.id)) return;
    rest();
    a.done(m.err && Object.assign(new Error(m.err.message), m.err), m.stdout, m.stderr);
  });
  const gone = () => {
    if (helper !== child) return;
    helper = null;
    if (!up) failedAt = Date.now();
    const left = [...asked.values()];
    asked.clear();
    // Never up: nothing it was asked ran, so it runs from here. Else each may have, or be running still, and what git
    // was halfway through isn't to be done twice: it's one that was stopped, as when it takes too long.
    for (const { done, ask } of left) up ? done(Object.assign(new Error(`${ask.file} stopped with agentbook's helper process`), { killed: true, code: null }), "", "") : runHere(ask.file, ask.args, ask.opts, done);
  };
  child.on("error", gone);
  child.on("exit", gone);
  child.on("disconnect", gone);
  return child;
}
// It keeps this process going only while it's asked something, as a program started from here would.
function rest(): void {
  if (asked.size || !helper) return;
  helper.unref();
  helper.channel?.unref();
}

export function runAside(file: string, args: string[], opts: AsideOpts, done: AsideDone): void {
  const child = started();
  if (!child?.connected) return runHere(file, args, opts, done);
  const ask: AsideAsk = { id: nextId++, file, args, opts: { ...opts, env: { ...(opts.env || process.env) } } };
  asked.set(ask.id, { done, ask });
  child.ref();
  child.channel?.ref();
  child.send(ask, (e) => {
    // It went before it heard: `gone` answers for it, unless that came first.
    if (!e || !asked.delete(ask.id)) return;
    rest();
    runHere(file, args, opts, done);
  });
}
