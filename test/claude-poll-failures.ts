#!/usr/bin/env node
// A stand-in for "claude agents" and a hung Keychain helper. Real processes, a clock we can advance.
// Run: node test/claude-poll-failures.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mock } from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-poll-failures-"));
process.env.AGENTBOOK_HOME = home;
process.env.CLAUDE_CONFIG_DIR = path.join(home, "config");
process.env.AGENTBOOK_CLAUDE = path.join(home, "claude");
delete process.env.AGENTBOOK_CLAUDE_CODE;
const { createClaude } = await import("../plugin/cli/drivers/claude.ts");
const mode = (value: string) => fs.writeFileSync(path.join(home, "mode"), value);
const runs = () => fs.readFileSync(path.join(home, "runs"), "utf8").trim().split("\n").length;
const pids = path.join(home, "pids");
const alive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch { return false; }
};
const realTimer = setTimeout;
async function until(check: () => boolean) {
  for (let i = 0; i < 500; i++) {
    if (check()) return;
    await new Promise((resolve) => realTimer(resolve, 10));
  }
  assert.fail("Timed out waiting for the fake Claude process");
}

fs.writeFileSync(process.env.AGENTBOOK_CLAUDE, `#!/bin/sh
cd "$(dirname "$0")" || exit 2
if [ "$1" = --version ]; then echo "2.1.300"; exit 0; fi
test "$*" = "agents --json --all" || exit 3
echo "$$" >> runs
case "$(cat mode)" in
  hang|pipe)
    (trap '' TERM; exec sleep 30) &
    echo "$$ $!" > pids
    if [ "$(cat mode)" = hang ]; then wait; fi
    echo '[]' ;;
  fail) exit 1 ;;
  invalid) echo 'not JSON' ;;
  ok) echo '[{"sessionId":"working","kind":"interactive","pid":123}]' ;;
esac
`, { mode: 0o700 });

const log: string[] = [];
const driver = createClaude({ log: (line) => log.push(line) });
mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.now() });
try {
  mode("ok");
  assert.equal(await driver.refresh(), true);
  const listed = driver.listedAt();
  assert.equal(driver.version(), "2.1.300");
  for (const how of ["hang", "pipe"]) {
    mode(how);
    const before = runs();
    const pending = driver.refresh();
    assert.equal(driver.refresh(), pending, "concurrent requests share a single command");
    await until(() => fs.existsSync(pids) && fs.readFileSync(pids, "utf8").includes("\n"));
    const [parent, helper] = fs.readFileSync(pids, "utf8").trim().split(" ").map(Number);
    if (how === "pipe") await until(() => !alive(parent));
    assert.ok(alive(helper));
    mock.timers.tick(10_000);
    assert.equal(await pending, false);
    await until(() => !alive(parent) && !alive(helper));
    fs.unlinkSync(pids);
    assert.equal(runs(), before + 1);
    assert.match(log.at(-1), /10 seconds/);
    assert.equal(driver.listedAt(), listed);
    assert.equal(driver.info("working")?.pid, 123);
    console.log("PASS  deadline stops the helper " + (how === "hang" ? "with its parent" : "holding a pipe after its parent exits"));
    if (how === "hang") {
      mode("ok");
      assert.equal(await createClaude().refresh(), true, "another profile can still refresh");
      mock.timers.tick(9_999);
      assert.equal(await driver.refresh(), false);
      assert.equal(runs(), before + 2);
      mock.timers.tick(1);
    }
  }

  for (const seconds of [20, 40, 80, 160, 300, 300]) {
    const before = runs();
    mode(seconds === 40 ? "invalid" : "fail");
    mock.timers.tick(seconds * 1000 - 1);
    await driver.refresh();
    assert.equal(runs(), before, "no listing while backing off for " + seconds + "s");
    mock.timers.tick(1);
    await driver.refresh();
    assert.equal(runs(), before + 1);
    assert.equal(driver.listedAt(), listed);
  }
  console.log("PASS  retries double up to five minutes and preserve the last good listing");

  mode("ok");
  mock.timers.tick(300_000);
  assert.equal(await driver.refresh(), false, "same listing");
  assert.ok(driver.listedAt() > listed);
  mode("fail");
  await driver.refresh();
  assert.match(log.at(-1), /Waiting 10s/);
  const before = runs();
  mock.timers.tick(10_000);
  await driver.refresh();
  assert.equal(runs(), before + 1);
  console.log("PASS  even an unchanged successful listing resets the retry delay");
} finally {
  mock.timers.reset();
  fs.rmSync(home, { recursive: true, force: true });
}
