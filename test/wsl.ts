#!/usr/bin/env node
// agentbook in Linux on Windows (plugin/cli/wsl.ts): Windows' folders on PATH aren't looked in for an agent's program,
// and Windows is asked to keep Linux up for as long as agentbook runs. With a stand-in for wsl.exe, so it runs
// anywhere. What only the real one shows (a closed terminal window) was tried on a Windows machine.
// Run: node test/wsl.ts

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { onPath } from "../plugin/cli/runtimes/kit/spawn.ts";
import { drivesIn, keepUp, windowsFolder } from "../plugin/cli/wsl.ts";
import { spawnAgentbook, testPort } from "./harness.ts";

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-wsl-"));
let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const until = async <T>(fn: () => T, ms = 8000): Promise<T> => {
  const end = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 50));
  }
};
const runs = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// ---------- Windows' folders ----------
const WSL2 = `none /mnt/wsl tmpfs rw,relatime 0 0
drivers /usr/lib/wsl/drivers 9p ro,nosuid,nodev,noatime,aname=drivers;fmask=222;dmask=222,cache=5,access=client,msize=65536,trans=fd,rfd=8,wfd=8 0 0
/dev/sdd / ext4 rw,relatime,discard,errors=remount-ro,data=ordered 0 0
C:\\134 /mnt/c 9p rw,noatime,aname=drvfs;path=C:\\;uid=1000;gid=1000;symlinkroot=/mnt/,cache=5,access=client,msize=65536,trans=fd,rfd=5,wfd=5 0 0
D:\\134 /mnt/d 9p rw,noatime,aname=drvfs;path=D:\\;uid=1000;gid=1000;symlinkroot=/mnt/,cache=5,access=client,msize=65536,trans=fd,rfd=5,wfd=5 0 0
\\134\\134nas\\134team\\040files /mnt/team\\040files 9p rw,noatime,aname=drvfs;path=UNC\\nas\\team,cache=5 0 0`;
check(drivesIn(WSL2).join(", ") === "/mnt/c, /mnt/d, /mnt/team files", `Windows' drives are found in WSL2 (${drivesIn(WSL2).join(", ")})`);
check(drivesIn("drvfsa /mnt/c virtiofs rw,noatime 0 0").join() === "/mnt/c" && drivesIn("C: /mnt/c drvfs rw,noatime,uid=1000,gid=1000,case=off 0 0").join() === "/mnt/c", "over virtiofs, and in WSL1");
const LINUX = "/dev/nvme0n1p2 / ext4 rw,relatime 0 0\nserver:/export /mnt/team nfs4 rw,relatime 0 0\nhostshare /mnt/c 9p rw,trans=virtio 0 0";
check(drivesIn(LINUX).length === 0, `and nothing on another Linux is one (${drivesIn(LINUX).join(", ")})`);
check(windowsFolder("/mnt/c/Users/ada/AppData/Roaming/npm", ["/mnt/c"]) && windowsFolder("/mnt/c", ["/mnt/c"]) && !windowsFolder("/mnt/cache/bin", ["/mnt/c"]) && !windowsFolder("/usr/bin", ["/mnt/c"]), "a folder in one is Windows', one beside it isn't");

const bin = path.join(HOME, "linux", "bin");
const npm = path.join(HOME, "c", "Users", "ada", "npm");
for (const [dir, names] of [[bin, ["claude"]], [npm, ["claude", "codex"]]] as const) {
  fs.mkdirSync(dir, { recursive: true });
  for (const n of names) fs.writeFileSync(path.join(dir, n), "#!/bin/sh\n", { mode: 0o755 });
}
const was = process.env.PATH;
process.env.PATH = [npm, bin].join(path.delimiter);
const c = (dir: string) => windowsFolder(dir, [path.join(HOME, "c")]);
check(onPath("codex", c) === null && onPath("codex") === path.join(npm, "codex"), "a Codex that only Windows has isn't one installed here");
check(onPath("claude", c) === path.join(bin, "claude"), "and Linux's own Claude Code is found, behind Windows' on PATH");
process.env.PATH = was;

// ---------- keeping Linux up ----------
// Runs what it's given, as wsl.exe does in Linux, and keeps what that was. The loop it leaves says its pid.
const EXE = path.join(HOME, "wsl.exe");
const SAID = path.join(HOME, "said");
fs.writeFileSync(EXE, `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > "${SAID}"\nwhile [ "$1" != --exec ]; do shift; done\nshift\nexec "$@"\n`, { mode: 0o755 });
const loops = () => fs.existsSync(SAID);
process.env.AGENTBOOK_WSL_EXE = EXE;
process.env.WSL_DISTRO_NAME = "Ubuntu-24.04";
const lines: string[] = [];
const log = (l: string) => lines.push(l);
const agentbook = spawn("sleep", ["60"], { stdio: "ignore" });
keepUp({ log, pid: agentbook.pid, everyMs: 200, stays: [0.2] });
await until(() => lines.length);
const said = fs.readFileSync(SAID, "utf8").trim().split("\n");
check(said.slice(0, 5).join(" ") === `-d Ubuntu-24.04 -u ${os.userInfo().username} --exec` && lines.join() === "wsl: Windows keeps this Linux up while agentbook runs", `Windows runs a command in this same Linux, as the same person (${said.slice(0, 5).join(" ")}; ${lines.join()})`);
const loopOf = () => {
  const ps = spawnPs();
  return ps.find((p) => p.args.includes(`kill -0 ${agentbook.pid}`))?.pid || null;
};
const loop = await until(loopOf);
check(loop && loop !== agentbook.pid, "the command ended, and what it left behind runs");
check(!/["$\\]/.test(said.at(-1) || "\\"), "with nothing in it that Windows' command line would change");
process.kill(loop || 0, "SIGHUP");
await new Promise((r) => setTimeout(r, 700));
check(runs(loop || 0), "it stays on when its terminal goes");
agentbook.kill("SIGKILL");
check(await until(() => !runs(loop || 0)), "and ends once agentbook has, however agentbook ended");

// As WSL did with a command that ended at once: the loop goes with it. The second time here, the command stayed longer.
const other = spawn("sleep", ["60"], { stdio: "ignore" });
const TRIES = path.join(HOME, "tries");
fs.writeFileSync(EXE, `#!/bin/sh\nwhile [ "$1" != --exec ]; do shift; done\nshift\necho "$3" | sed 's/.* & //' >> "${TRIES}"\ncase "$3" in *"sleep 0.1") exit 0;; esac\nexec "$@"\n`, { mode: 0o755 });
lines.length = 0;
keepUp({ log, pid: other.pid, everyMs: 200, stays: [0.1, 0.3] });
await until(() => lines.length);
check(fs.readFileSync(TRIES, "utf8") === "sleep 0.1\nsleep 0.3\n" && /keeps this Linux up/.test(lines.join()), `one whose loop is gone is run again, staying longer (${fs.readFileSync(TRIES, "utf8").trim().split("\n").join(", ")}; ${lines.join()})`);
// As when the window it ran under closed first: wsl.exe never ends here. It's stopped, and the next one works.
const third = spawn("sleep", ["60"], { stdio: "ignore" });
const HUNG = path.join(HOME, "hung");
fs.writeFileSync(EXE, `#!/bin/sh\nif [ ! -e "${HUNG}" ]; then echo $$ > "${HUNG}"; exec sleep 60; fi\nwhile [ "$1" != --exec ]; do shift; done\nshift\nexec "$@"\n`, { mode: 0o755 });
lines.length = 0;
keepUp({ log, pid: third.pid, everyMs: 200, stays: [0.1, 0.1], startMs: 500 });
await until(() => lines.length);
check(/keeps this Linux up/.test(lines.join()) && !runs(Number(fs.readFileSync(HUNG, "utf8"))), `one that never ends is stopped, and run again (${lines.join()})`);
for (const p of [other, third]) p.kill("SIGKILL");

lines.length = 0;
fs.writeFileSync(EXE, "#!/bin/sh\nexit 3\n", { mode: 0o755 });
keepUp({ log });
await until(() => lines.length);
check(/won't keep this Linux up for agentbook \(wsl\.exe ended with 3\)/.test(lines.join()), `one that fails each time is said in the log (${lines.join()})`);
// A Windows program where Linux can't run one: Node throws, or the C library has sh try. agentbook starts all the same.
fs.writeFileSync(EXE, Buffer.from("4d5a900003000000", "hex"), { mode: 0o755 });
lines.length = 0;
keepUp({ log, stays: [0.1] });
await until(() => lines.length);
check(/won't keep this Linux up/.test(lines.join()), `so is a Linux that can't run Windows' programs (${lines.join()})`);
lines.length = 0;
delete process.env.WSL_DISTRO_NAME;
keepUp({ log });
check(/WSL_DISTRO_NAME/.test(lines.join()), "as is a Linux whose name isn't known: Windows would start another one");
fs.rmSync(SAID, { force: true });
process.env.AGENTBOOK_WSL_EXE = "0";
process.env.WSL_DISTRO_NAME = "Ubuntu-24.04";
lines.length = 0;
keepUp({ log });
await new Promise((r) => setTimeout(r, 300));
check(!loops() && !lines.length, "turned off (AGENTBOOK_WSL_EXE=0), Windows isn't asked");

// ---------- agentbook itself ----------
fs.writeFileSync(EXE, `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > "${SAID}"\n`, { mode: 0o755 });
const env = { ...process.env, AGENTBOOK_HOME: path.join(HOME, "home"), AGENTBOOK_PORT: String(testPort(4700)), AGENTBOOK_WSL_EXE: EXE, WSL_DISTRO_NAME: "Ubuntu-24.04", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", CLAUDE_CONFIG_DIR: path.join(HOME, "claude") };
const server = spawnAgentbook({ env });
check(await until(loops, 30e3), "agentbook asks as it starts");
server.kill("SIGTERM");
await new Promise((r) => server.once("exit", r));

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);

function spawnPs(): { pid: number; args: string }[] {
  // -ww: whole lines, for the loop's own words.
  const out = spawnSync("ps", ["-axww", "-o", "pid=,args="], { encoding: "utf8" }).stdout || "";
  return out.split("\n").map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map((m) => ({ pid: Number(m[1]), args: m[2] })).filter((p) => p.pid !== process.pid && !p.args.includes("wsl.exe"));
}
