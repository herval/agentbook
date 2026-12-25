// agentbook in Linux on Windows (WSL), and the two things that are different there.
//
// Windows' own folders are on PATH, after Linux's: 73 of them on GitHub's Windows machine. A look into one goes out to
// Windows and takes 2.6 ms, so a program that isn't installed took 0.2 s to miss, with the page and every hook waiting
// meanwhile: a session's first hook ran out of its 5 s, and its thread said idle while it worked. What's in them is
// for Windows, too: npm's `codex` there was taken for a Codex installed here. So onPath (runtimes/kit/spawn.ts) passes
// them by.
//
// WSL2 stops Linux, and agentbook in it, 15 s after the last Windows program attached to it ends. Closing a terminal
// window ends that window's, and with it goes what kept Linux up for all that was started there. A command that ends by
// itself is another matter: Windows keeps a program of its own (wslhost.exe, in no window) for as long as something
// that command left behind runs. So agentbook, as it starts, has Windows run one that leaves a loop behind, which ends
// once agentbook has (keepUp). It's each start's own, since agentbook starts again by itself too: for an update, or
// from the next session's hook.
//
// That command stays a moment first: when one ends at once, WSL kills what it left (10 of 10 times on GitHub's Windows
// machine, and none of 30 from half a second on). A slower PC may need longer, so agentbook looks whether the loop is
// there, and tries again with more time when it isn't. It tries again too when the command never ends: Windows doesn't
// say so when the window it ran under closed first (agentbook started by a .cmd as its person signs in to Windows), and
// what waits for it here would keep Linux up with agentbook off.

import { type ChildProcess, execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const WSL = process.platform === "linux" && /microsoft/i.test(os.release());
const WSL2 = WSL && /WSL2/i.test(os.release());

// Where Windows' drives are in this Linux (/mnt/c), from what /proc/mounts says: `C:\` as a 9p or drvfs folder, or, once
// WSL is set to virtiofs, `drvfs` or `drvfsa` (an administrator's).
export function drivesIn(mounts: string): string[] {
  const out: string[] = [];
  for (const line of mounts.split("\n")) {
    const [from, at, type, options = ""] = line.split(" ").map((x) => x.replace(/\\([0-7]{3})/g, (_, n) => String.fromCharCode(parseInt(n, 8))));
    if (at && (type === "drvfs" || /^([A-Za-z]:|drvfsa?$)/.test(from) || /(^|,)aname=drvfs([;,]|$)/.test(options))) out.push(at);
  }
  return out;
}
let drives: string[] | null = null;
function windowsDrives(): string[] {
  if (drives) return drives;
  try {
    drives = WSL ? drivesIn(fs.readFileSync("/proc/mounts", "utf8")) : [];
  } catch {
    drives = [];
  }
  return drives;
}

// Whether a folder is one of Windows'.
export const windowsFolder = (dir: string, at = windowsDrives()): boolean => at.some((d) => dir === d || dir.startsWith(d.endsWith("/") ? d : `${d}/`));

// Windows' wsl.exe: AGENTBOOK_WSL_EXE (a test's, or 0 for none), else where Windows has it, in WSL2.
function wslExe(): string | null {
  const named = process.env.AGENTBOOK_WSL_EXE;
  if (named) return named === "0" ? null : named;
  return (WSL2 && windowsDrives().map((d) => path.join(d, "Windows", "System32", "wsl.exe")).find((p) => fs.existsSync(p))) || null;
}
// Whether this Linux runs Windows' programs: WSL tells the kernel how, unless that's turned off in wsl.conf. Without it
// the C library would have /bin/sh read wsl.exe as a script.
function runsWindows(): boolean {
  try {
    return fs.readdirSync("/proc/sys/fs/binfmt_misc").some((n) => n.startsWith("WSLInterop"));
  } catch {
    return true;
  }
}

// Linux stays up while the process `pid` runs, whatever window it was started from. `everyMs`: how often the loop looks.
// `stays`: how long the command stays after the loop begins, in seconds, at each try, and `startMs`, how long it may
// take to begin. Nothing to do outside WSL2.
export function keepUp({ log = () => {}, pid = process.pid, everyMs = 5000, stays = [2, 5, 15], startMs = 15e3 }: { log?: (line: string) => void; pid?: number; everyMs?: number; stays?: number[]; startMs?: number } = {}): void {
  const exe = wslExe();
  if (!exe) return;
  const failed = (why: string) => log(`wsl: Windows won't keep this Linux up for agentbook (${why}), so both stop once the terminal it was started in is closed`);
  const distro = process.env.WSL_DISTRO_NAME;
  if (!distro) return failed("WSL_DISTRO_NAME isn't set, so it can't be told which Linux");
  if (WSL2 && !runsWindows()) return failed("this Linux runs no Windows programs: interop is off in /etc/wsl.conf");
  const look = `while kill -0 ${pid};`;
  const attempt = (n: number) => {
    const again = (why: string) => (n + 1 < stays.length ? attempt(n + 1) : failed(why));
    // No quotes, dollar signs or backslashes in it: it goes through Windows' command line and back.
    const command = `cd /; { trap : HUP; ${look} do sleep ${everyMs / 1000}; done; } </dev/null >/dev/null 2>&1 & sleep ${stays[n]}`;
    let child: ChildProcess;
    try {
      child = spawn(exe, ["-d", distro, "-u", os.userInfo().username, "--exec", "/bin/sh", "-c", command], { detached: true, stdio: "ignore", timeout: stays[n] * 1000 + startMs, killSignal: "SIGKILL" });
    } catch (e) {
      return failed(e.message);
    }
    child.on("error", (e) => failed(e.message));
    child.on("exit", (code, signal) => {
      if (code !== 0) return again(signal ? "wsl.exe didn't end" : `wsl.exe ended with ${code}`);
      execFile("ps", ["-axww", "-o", "args="], { maxBuffer: 32 << 20 }, (_, out) => {
        if (!String(out).includes(look)) return again("nothing it starts there stays");
        log("wsl: Windows keeps this Linux up while agentbook runs");
      });
    });
    child.unref();
  };
  attempt(0);
}
