// Ephemeral Chrome for artifact previews and browser tests. Never reuse a profile. The process that created one
// waits for Chrome and then for removal: a timer left on the event loop loses the last profile of a short run.
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const DAY = 24 * 3600e3;
const OWNER = ".agentbook-chrome";
let nextSweep = 0;

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

// Chrome's helpers can still write the profile after the leader exits. Probe the group without sending a signal.
const helpersAlive = (pid: number) => process.platform !== "win32" && pid > 1 && alive(-pid);

// A killed parent can't run finally. Only reclaim our own marked profiles after two days, beyond the test harness's
// one-day failure retention. A Chrome can outlive both its parent and a test's wrapper. Leave uncertain locks alone.
export async function sweepChromeProfiles(tmp: string, now = Date.now()) {
  for (const entry of await fs.promises.readdir(tmp, { withFileTypes: true })) {
    const name = /^agentbook-(?:look|[\w.-]+-chrome)-(\d+)-[a-zA-Z0-9]{6}$/.exec(entry.name);
    if (!name || !entry.isDirectory()) continue;
    const profile = path.join(tmp, entry.name);
    try {
      const marker = path.join(profile, OWNER);
      const mark = await fs.promises.lstat(marker);
      const dir = await fs.promises.lstat(profile);
      if (!mark.isFile() || !dir.isDirectory() || mark.size > 64 || now - Math.max(dir.mtimeMs, mark.mtimeMs) < 2 * DAY) continue;
      if (process.getuid && (dir.uid !== process.getuid() || mark.uid !== dir.uid)) continue;
      const ids = /^([1-9]\d*) ([1-9]\d*)$/.exec(await fs.promises.readFile(marker, "utf8"));
      if (!ids || name[1] !== ids[1] || alive(Number(ids[1])) || alive(Number(ids[2])) || helpersAlive(Number(ids[2]))) continue;
      try {
        const lock = await fs.promises.readlink(path.join(profile, "SingletonLock"));
        const m = /^(.+)-(\d+)$/.exec(lock);
        if (!m || m[1] !== os.hostname() || alive(Number(m[2]))) continue;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") continue;
      }
      await removeProfile(profile);
    } catch {} // No marker, another sweep already got there, or we can't establish ownership.
  }
}

async function removeProfile(profile: string) {
  // Helpers may still be closing files. Retry a partially removed tree too, without hiding the original error.
  for (let attempt = 1; ; attempt++) {
    try {
      await fs.promises.rm(profile, { recursive: true, force: true });
      return;
    } catch (err) {
      if (attempt === 4) return console.warn("Chrome profile cleanup failed:", profile, err);
      await sleep(attempt * 100);
    }
  }
}

async function waitForExit(child: ChildProcess, ms: number) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      child.off("exit", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    child.once("exit", done);
  });
}

// Both launchers put Chrome in a fresh process group on Unix. In tests the group leader is the wrapper, which
// stays up until Chrome exits. Never signal a PID again after exit, or delete a profile under a running browser.
export async function openChrome(prefix: string, launch: (profile: string) => ChildProcess, timeout: number) {
  const tmp = fs.realpathSync(os.tmpdir());
  if (Date.now() >= nextSweep) {
    nextSweep = Date.now() + 3600e3;
    void sweepChromeProfiles(tmp).catch((err) => console.warn("Chrome profile scan failed:", err));
  }
  const profile = fs.mkdtempSync(path.join(tmp, `${prefix}${process.pid}-`));
  const keep = process.env.AGENTBOOK_TEST_KEEP_TMP === "1";
  let child: ChildProcess | undefined;
  let ws: WebSocket | undefined;
  let stopped: Promise<void> | undefined;
  const close = () => (stopped ??= stop());
  async function stop() {
    try {
      ws?.close();
    } catch {}
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      for (const signal of ["SIGTERM", "SIGKILL"] as const) {
        if (child.exitCode !== null || child.signalCode !== null) break;
        try {
          if (process.platform === "win32") child.kill(signal);
          else process.kill(-child.pid, signal);
        } catch {}
        await waitForExit(child, signal === "SIGTERM" ? 750 : 2000);
      }
      if (child.exitCode === null && child.signalCode === null) {
        console.warn("Chrome still running, leaving profile:", profile);
        return;
      }
    }
    if (keep) return;
    if (child?.pid) {
      for (const ms of [25, 50, 100, 200, 400, 800]) {
        if (!helpersAlive(child.pid)) break;
        await sleep(ms);
      }
      if (helpersAlive(child.pid)) {
        console.warn("Chrome helpers still running, leaving profile:", profile);
        return;
      }
    }
    await removeProfile(profile);
  }

  try {
    child = launch(profile);
    let failure: Error | undefined;
    child.once("error", (err) => (failure = err));
    if (child.pid && !keep) {
      fs.writeFileSync(path.join(profile, OWNER), `${process.pid} ${child.pid}`, { flag: "wx" });
    }
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (failure) throw failure;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("Chrome exited before startup");
      let endpoint = "";
      try {
        const [port, ep] = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n");
        if (port && ep) endpoint = `ws://127.0.0.1:${port}${ep}`;
      } catch {} // Chrome hasn't written the address yet.
      if (endpoint) {
        const socket = new WebSocket(endpoint);
        ws = socket;
        await new Promise<void>((resolve, reject) => {
          const failed = () => {
            clearTimeout(timer);
            reject(new Error("Couldn't reach Chrome."));
          };
          const timer = setTimeout(failed, Math.max(0, end - Date.now()));
          socket.addEventListener("open", () => {
            clearTimeout(timer);
            socket.removeEventListener("error", failed);
            socket.removeEventListener("close", failed);
            resolve();
          }, { once: true });
          socket.addEventListener("error", failed, { once: true });
          socket.addEventListener("close", failed, { once: true });
        });
        return { ws: socket, close };
      }
      await sleep(100);
    }
    throw new Error("Chrome didn't start.");
  } catch (err) {
    await close();
    throw err;
  }
}
