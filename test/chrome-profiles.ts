#!/usr/bin/env node
// The last look in a short-lived CLI, Chrome startup failures and recovery after a kill.
// Run: node test/chrome-profiles.ts. Everything (including the sweep) runs under a scratch directory.
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openChrome, sweepChromeProfiles } from "../plugin/cli/chrome-profile.ts";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-profile-check-"));
const before = { ...process.env };
const realSocket = globalThis.WebSocket;
const rm = fs.promises.rm;
const kill = process.kill;
const children: ChildProcess[] = [];
const opts = { detached: true, stdio: "ignore" } as const;
const launch = (code: string) => {
  const child = spawn(process.execPath, ["-e", code], opts);
  children.push(child);
  return child;
};
const prefix = "agentbook-look-";
const empty = () => assert.deepEqual(fs.readdirSync(tmp), []);
const port = (dir: string) => fs.writeFileSync(path.join(dir, "DevToolsActivePort"), "9222\n/fake");
try {
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = tmp;
  delete process.env.AGENTBOOK_TEST_KEEP_TMP;

  // A real CLI caller with no timer, server, harness exit handler or other work to keep the event loop alive.
  // The Node executable exits immediately on Chrome's unknown arguments, before writing DevToolsActivePort.
  const script = `
    import { lookAt } from ${JSON.stringify(new URL("../plugin/cli/artifact-look.ts", import.meta.url).href)};
    import assert from "node:assert/strict";
    await assert.rejects(lookAt("about:blank", []), /Chrome exited before startup/);
  `;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", env: { ...process.env, AGENTBOOK_CHROME: process.execPath }, timeout: 15e3 });
  assert.equal(run.status, 0, run.stderr);
  empty();
  console.log("PASS  the last preview profile is gone when the CLI exits");

  await assert.rejects(openChrome(prefix, () => { throw new Error("no launch"); }, 500), /no launch/);
  await assert.rejects(openChrome(prefix, () => spawn(path.join(tmp, "missing"), [], opts), 1000), /ENOENT/);
  await assert.rejects(openChrome(prefix, () => launch("setInterval(() => {}, 1000)"), 200), /didn't start/);
  empty();
  console.log("PASS  synchronous launch errors, missing executables and startup timeouts remove their profiles");

  // Use a real process with a stand-in DevTools socket. A browser can write a last file on the way out.
  let fail = true;
  globalThis.WebSocket = class extends EventTarget {
    constructor() {
      super();
      queueMicrotask(() => this.dispatchEvent(new Event(fail ? "error" : "open")));
    }
    close() {}
  } as unknown as typeof WebSocket;
  await assert.rejects(openChrome("agentbook-page-chrome-", (dir) => {
    port(dir);
    return launch("setInterval(() => {}, 1000)");
  }, 1000), /Couldn't reach Chrome/);
  empty();

  fail = false;
  let profile: string;
  let browser: ChildProcess;
  const { close } = await openChrome("agentbook-page-chrome-", (dir) => {
    profile = dir;
    browser = launch([
      'const fs = require("node:fs")',
      'process.on("SIGTERM", () => setTimeout(() => { fs.writeFileSync(' + JSON.stringify(path.join(dir, "last")) + ', ""); process.exit(0); }, 100))',
      'fs.writeFileSync(' + JSON.stringify(path.join(dir, "DevToolsActivePort")) + ', "9222\\n/fake")',
      'setInterval(() => {}, 1000)',
    ].join(";\n"));
    return browser;
  }, 5000);
  let attempts = 0;
  let exited = false;
  // Model a Unix helper that survives its leader for the first two group probes. All signals still go to the
  // real browser process group, and the third probe checks the actual group.
  let helpers = process.platform === "win32" ? 0 : 2;
  process.kill = (pid, signal) => {
    if (pid === -browser.pid! && signal === 0 && helpers > 0) {
      helpers--;
      return true;
    }
    return kill(pid, signal);
  };
  fs.promises.rm = async (p, options) => {
    if (p === profile) {
      if (!attempts) exited = !helpers && (browser.exitCode !== null || browser.signalCode !== null);
      if (++attempts < 3) throw Object.assign(new Error("busy"), { code: "EBUSY" });
    }
    return rm(p, options);
  };
  await Promise.all([close(), close()]);
  process.kill = kill;
  fs.promises.rm = rm;
  assert.equal(attempts, 3);
  assert.ok(exited);
  if (process.platform !== "win32") assert.equal(browser.exitCode, 0);
  empty();
  console.log("PASS  connection failure, browser and helper exit before removal, concurrent close and transient removal errors");

  if (process.platform !== "win32") {
    let stubborn: ChildProcess;
    const chrome = await openChrome(prefix, (dir) => {
      stubborn = launch(`
        process.on("SIGTERM", () => {});
        require("node:fs").writeFileSync(${JSON.stringify(path.join(dir, "DevToolsActivePort"))}, "9222\\n/fake");
        setInterval(() => {}, 1000);
      `);
      return stubborn;
    }, 5000);
    await chrome.close();
    assert.equal(stubborn.signalCode, "SIGKILL");
    empty();
    console.log("PASS  a browser ignoring SIGTERM is stopped before removal");
  }

  // Only stale, identified profiles with no remaining owner or browser are disposable.
  const dead = browser.pid!;
  const make = (name: string, owner = dead, child = dead, mark = true) => {
    const dir = fs.mkdtempSync(path.join(tmp, "agentbook-" + name + "-" + owner + "-"));
    if (mark) fs.writeFileSync(path.join(dir, ".agentbook-chrome"), owner + " " + child);
    return dir;
  };
  const abandoned = make("look");
  const abandonedTest = make("page-chrome");
  const protectedDirs = [make("look", process.pid), make("look", dead, process.pid), make("look", dead, dead, false), make("temp")];
  const badMarker = make("look");
  fs.writeFileSync(path.join(badMarker, ".agentbook-chrome"), "unreadable");
  protectedDirs.push(badMarker);
  if (process.platform !== "win32") {
    for (const lock of [os.hostname() + "-" + process.pid, "other-host-1", "unknown"]) {
      const dir = make("look");
      fs.symlinkSync(lock, path.join(dir, "SingletonLock"));
      protectedDirs.push(dir);
    }
    fs.symlinkSync(protectedDirs[3], path.join(tmp, "agentbook-look-" + dead + "-abcdef"));
  }
  await sweepChromeProfiles(tmp);
  assert.ok(fs.existsSync(abandoned) && fs.existsSync(abandonedTest));
  process.env.AGENTBOOK_TEST_KEEP_TMP = "1";
  let saved: string;
  await assert.rejects(openChrome(prefix, (dir) => {
    saved = dir;
    return launch("process.exit(1)");
  }, 5000), /Chrome exited before startup/);
  delete process.env.AGENTBOOK_TEST_KEEP_TMP;
  assert.ok(!fs.existsSync(path.join(saved, ".agentbook-chrome")));
  protectedDirs.push(saved);
  await sweepChromeProfiles(tmp, Date.now() + 3 * 86400e3);
  assert.ok(!fs.existsSync(abandoned) && !fs.existsSync(abandonedTest));
  for (const dir of protectedDirs) assert.ok(fs.existsSync(dir), dir);
  console.log("PASS  recovery skips fresh, live, unmarked, locked and unrelated directories");
} finally {
  process.kill = kill;
  fs.promises.rm = rm;
  globalThis.WebSocket = realSocket;
  for (const child of children) if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  for (const key of ["TMPDIR", "TEMP", "TMP", "AGENTBOOK_TEST_KEEP_TMP"]) {
    if (before[key] === undefined) delete process.env[key];
    else process.env[key] = before[key];
  }
  fs.rmSync(tmp, { force: true, recursive: true, maxRetries: 3 });
}
