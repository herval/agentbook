#!/usr/bin/env node
// agentbook for Mac's versions of agentbook (plugin/cli/runtime.ts, plugin/lib/mac-runtime.ts): each in a folder of
// its own under the runtime folder, as the app copies them in, and `runtime use` run from one makes it the one that
// runs. Nothing running: it starts. Another running: it takes that one's place. One that doesn't start: the one before
// comes back, and that version isn't tried again: with nothing running, the last one that works starts in its place.
// And what runs from one isn't updated from GitHub, and Claude Code's marketplace for the plugin is the version in use,
// whichever that is.
// Run: node test/mac-runtime.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildBundle } from "../build.ts";
import { freePort } from "./harness.ts";
import type { Json } from "./harness-types.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-mac-runtime-")));
const RUNTIMES = path.join(BASE, "runtime");
const BUILT = path.join(BASE, "built");
const CLI_PORT = await freePort(6900, 40);
const PAGE_PORT = await freePort(6950, 40);
const USER = path.join(BASE, "person");
fs.mkdirSync(USER, { recursive: true });
const env = { PATH: process.env.PATH, HOME: USER, LANG: "en_US.UTF-8", CLAUDE_CONFIG_DIR: path.join(USER, ".claude"), AGENTBOOK_HOME: path.join(USER, "agentbook-data"), AGENTBOOK_RUNTIMES: RUNTIMES, AGENTBOOK_PORT: String(CLI_PORT), AGENTBOOK_SERVER_PORT: String(PAGE_PORT), AGENTBOOK_MACHINE: "laptop", AGENTBOOK_CLAUDE: "/usr/bin/false", AGENTBOOK_CODEX: "0", AGENTBOOK_OPENCLAW: "0", AGENTBOOK_HERMES: "0", AGENTBOOK_DSH: "0", AGENTBOOK_NOTIFY: "0", AGENTBOOK_DESKTOP_DIRS: "", AGENTBOOK_RUNTIME_UP_MS: "8000" };

let failures = 0;
const check = (cond: unknown, label: string): void => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const health = () =>
  fetch(`http://127.0.0.1:${CLI_PORT}/api/health`, { signal: AbortSignal.timeout(3000) })
    .then((r) => r.json() as Promise<Json>)
    .catch(() => null);
const real = (p: string) => fs.realpathSync(p);
const link = (name: string) => {
  try {
    return fs.readlinkSync(path.join(RUNTIMES, name));
  } catch {
    return null;
  }
};

// A version, as the app copies one in: runtime.json, and the marketplace with the built plugin in it.
function version(name: string, v: string, { broken = false } = {}) {
  const dir = path.join(RUNTIMES, name);
  fs.mkdirSync(path.join(dir, "agentbook", ".claude-plugin"), { recursive: true });
  fs.cpSync(path.join(REPO, ".claude-plugin", "marketplace.json"), path.join(dir, "agentbook", ".claude-plugin", "marketplace.json"));
  fs.cpSync(BUILT, path.join(dir, "agentbook", "plugin"), { recursive: true });
  fs.writeFileSync(path.join(dir, "runtime.json"), JSON.stringify({ name, version: v }));
  // Its code says the version in its own plugin.json, which here is this checkout's.
  const manifest = path.join(dir, "agentbook", "plugin", ".claude-plugin", "plugin.json");
  fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest, "utf8")), version: v }));
  // One whose agentbook-cli doesn't come up: its daemon's launcher ends at once (`runtime use` runs from the bundle).
  if (broken) fs.writeFileSync(path.join(dir, "agentbook", "plugin", "cli", "main.mjs"), "process.exit(3);\n");
  return path.join(dir, "agentbook", "plugin");
}
const state = () => JSON.parse(fs.readFileSync(path.join(RUNTIMES, "state.json"), "utf8"));
const stop = async () => {
  const h = await health();
  if (h?.pid) process.kill(h.pid, "SIGTERM");
  for (let i = 0; i < 100 && (await health()); i++) await sleep(100);
  return !(await health());
};
const use = (root: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [path.join(root, "agentbook.mjs"), "runtime", "use", "--json", ...args], { env, encoding: "utf8", timeout: 120e3 });
  let out: Json = null;
  try {
    out = JSON.parse(r.stdout.trim().split("\n").pop() || "null");
  } catch {}
  return { status: r.status, out, text: `${r.stdout}${r.stderr}`.trim() };
};
// Asked again for up to 20 seconds: one just started can be slow to answer on a busy machine (CI).
const runsFrom = async (root: string) => {
  for (const until = Date.now() + 20e3; ; await sleep(500)) {
    const h = await health();
    if (h?.root && real(h.root) === real(root)) return true;
    if (Date.now() > until) return false;
  }
};

try {
  fs.cpSync(path.join(REPO, "plugin"), BUILT, { recursive: true, filter: (p) => path.basename(p) !== "agentbook.mjs" });
  await buildBundle({ out: path.join(BUILT, "agentbook.mjs") });
  const v1 = version("0.6.0-a", "0.6.0");
  const v2 = version("0.6.0-b", "0.6.0");

  const first = use(v1);
  check(first.status === 0 && first.out?.state === "started" && (await runsFrom(v1)), `with nothing running, the first version starts (${first.text.slice(-300)})`);
  check(link("current") === "0.6.0-a" && !link("previous"), "and is the current one");
  const again = use(v1);
  check(again.out?.state === "running", "run again from the same one, nothing changes");

  const second = use(v2);
  check(second.status === 0 && second.out?.state === "switched" && (await runsFrom(v2)), `the next version takes the running one's place (${second.text.slice(-300)})`);
  check(link("current") === "0.6.0-b" && link("previous") === "0.6.0-a", "and is current, the one before it previous");
  check(!!(await health())?.page, "serving the page, as the one before did");

  const v3 = version("0.6.1-c", "0.6.1", { broken: true });
  const bad = use(v3);
  check(bad.status !== 0 && /won't be tried again/.test(bad.text) && (await runsFrom(v2)), `one that doesn't start leaves the one before running (${bad.text.slice(-300)})`);
  check(!!state().bad?.["0.6.1-c"] && link("current") === "0.6.0-b", "is marked bad, and isn't current");
  check(use(v3).out?.state === "bad", "and isn't tried again unless asked");

  const back = use(v1);
  check(back.out?.state === "switched" && (await runsFrom(v1)) && link("current") === "0.6.0-a" && link("previous") === "0.6.0-b", "going back to the one before is the same switch");
  check(!fs.existsSync(path.join(RUNTIMES, "0.6.1-c")), "and a bad one is taken away");
  version("0.6.1-c", "0.6.1", { broken: true });
  check(use(path.join(RUNTIMES, "0.6.1-c", "agentbook", "plugin")).out?.state === "bad", "copied in again, it's still bad");

  const status = spawnSync(process.execPath, [path.join(v1, "agentbook.mjs"), "runtime", "status", "--json"], { env, encoding: "utf8" });
  const s = JSON.parse(status.stdout || "{}");
  check(s.running?.runtime === "0.6.0-a" && s.versions?.length === 3 && s.versions.find((x: Json) => x.current)?.name === "0.6.0-a" && s.versions.find((x: Json) => x.previous)?.name === "0.6.0-b" && s.versions.find((x: Json) => x.bad)?.name === "0.6.1-c", `status says which runs (${status.stdout.trim().slice(0, 300)})`);

  const upd = spawnSync(process.execPath, [path.join(v1, "agentbook.mjs"), "update"], { env, encoding: "utf8" });
  check(/(agentbook for Mac|the agentbook app) updates agentbook here/.test(upd.stdout + upd.stderr), `GitHub doesn't update a version the app carries (${(upd.stdout + upd.stderr).trim().slice(0, 200)})`);

  // In this process: Claude Code's marketplace for the plugin is `current`, not the folder of the version now.
  process.env.AGENTBOOK_RUNTIMES = RUNTIMES;
  process.env.CLAUDE_CONFIG_DIR = path.join(USER, ".claude");
  const { claudePluginSteps } = await import("../plugin/cli/claude-plugin.ts");
  const steps = claudePluginSteps(path.dirname(v1));
  check(steps[0]?.join(" ") === `plugin marketplace add ${path.join(RUNTIMES, "current", "agentbook")}`, `Claude Code gets the plugin from the version in use (${JSON.stringify(steps[0])})`);

  // The Mac restarted: nothing runs, and the version the app carries is still the bad one (0.6.1-c, copied in above).
  check(use(v3).out?.instead === "0.6.0", "a bad one says which version runs in its place");
  check(await stop(), "(the running one stopped)");
  const nodeRan = path.join(BASE, "node-ran");
  fs.mkdirSync(path.join(RUNTIMES, "0.6.0-a", "node", "bin"), { recursive: true });
  fs.writeFileSync(path.join(RUNTIMES, "0.6.0-a", "node", "bin", "node"), `#!/bin/sh\necho "$1" >> "${nodeRan}"\nexec "${process.execPath}" "$@"\n`, { mode: 0o755 });
  const after = use(v3);
  check(after.status === 0 && after.out?.state === "bad" && after.out.version === "0.6.1" && after.out.instead === "0.6.0" && (await runsFrom(v1)), `with nothing running, a bad one starts the one in use, and says so (${after.text.slice(-300)})`);
  check(link("current") === "0.6.0-a" && link("previous") === "0.6.0-b" && !!state().bad?.["0.6.1-c"], "which stays the one in use, and the bad one bad");
  check(fs.existsSync(nodeRan) && fs.readFileSync(nodeRan, "utf8").trim() === path.join(v1, "agentbook.mjs"), "with that version's own Node: the bad one's goes with its folder");

  // The folder of the one in use is gone.
  check(await stop(), "(stopped again)");
  fs.rmSync(path.join(RUNTIMES, "0.6.0-a"), { recursive: true });
  version("0.6.1-c", "0.6.1", { broken: true });
  const gone = use(v3);
  check(gone.status === 0 && gone.out?.state === "bad" && gone.out.instead === "0.6.0" && (await runsFrom(v2)), `with the one in use gone, the one before starts (${gone.text.slice(-300)})`);
  check(link("current") === "0.6.0-b" && !link("previous"), "and is the one in use, with none before it");
  check(fs.existsSync(path.join(RUNTIMES, "current", "agentbook", ".claude-plugin", "marketplace.json")), "so Claude Code's marketplace is there again");

  // The one in use is bad too, and the one before isn't.
  check(await stop(), "(stopped again)");
  version("0.6.0-a", "0.6.0");
  version("0.6.1-c", "0.6.1", { broken: true });
  fs.rmSync(path.join(RUNTIMES, "previous"), { force: true });
  fs.symlinkSync("0.6.0-a", path.join(RUNTIMES, "previous"));
  const markBad = (name: string) => {
    const s = state();
    fs.writeFileSync(path.join(RUNTIMES, "state.json"), JSON.stringify({ ...s, bad: { ...s.bad, [name]: { why: "didn't answer", at: new Date().toISOString() } } }));
  };
  markBad("0.6.0-b");
  const other = use(v3);
  check(other.out?.state === "bad" && other.out.instead === "0.6.0" && (await runsFrom(v1)) && link("current") === "0.6.0-a" && !link("previous"), `with the one in use bad too, the one before starts (${other.text.slice(-300)})`);

  // A new one the app brings while nothing runs, and it doesn't start.
  check(await stop(), "(stopped again)");
  const v4 = version("0.6.2-d", "0.6.2", { broken: true });
  const fresh = use(v4);
  check(fresh.status !== 0 && /0\.6\.0 is running, and 0\.6\.2 won't be tried again/.test(fresh.text) && (await runsFrom(v1)), `with nothing running, a new one that doesn't start gives way to the one before (${fresh.text.slice(-300)})`);
  check(!!state().bad?.["0.6.2-d"] && link("current") === "0.6.0-a", "and is marked bad, the one before still in use");
  // The one before doesn't start either (the port's taken, the disk is full): not the new one's doing.
  check(await stop(), "(stopped again)");
  const main1 = path.join(v1, "cli", "main.mjs");
  const works = fs.readFileSync(main1);
  fs.writeFileSync(main1, "process.exit(3);\n");
  const v5 = version("0.6.3-e", "0.6.3", { broken: true });
  const neither = use(v5);
  check(neither.status !== 0 && /Neither agentbook 0\.6\.3 nor 0\.6\.0 starts here/.test(neither.text) && !state().bad?.["0.6.3-e"], `when neither starts, the new one isn't blamed, so it's tried again (${neither.text.slice(-300)})`);
  fs.writeFileSync(main1, works);
  fs.rmSync(path.join(RUNTIMES, "0.6.3-e"), { recursive: true, force: true });

  // None that works.
  check(await stop(), "(stopped again)");
  version("0.6.1-c", "0.6.1", { broken: true });
  markBad("0.6.0-a");
  const none = use(v3);
  check(none.status === 0 && none.out?.state === "bad" && !none.out.instead && !(await health()) && link("current") === "0.6.0-a", `with every version bad, none starts (${none.text.slice(-300)})`);
} catch (e) {
  check(false, `test crashed: ${e.stack || e}`);
} finally {
  await stop();
  fs.rmSync(BASE, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
