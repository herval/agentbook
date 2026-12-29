#!/usr/bin/env node
// How the app for Windows and Linux runs agentbook (desktop/runtime/run and run.mjs): with the version's own Node, in
// the environment of its person's login shell, from the version's folder or a checkout. And what it says of an
// agentbook without starting one. The app itself: cargo test in desktop/, and desktop/test/try.ts.
// Run: node test/desktop-run.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-desktop-run-")));
let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const write = (file: string, text: string, mode = 0o644) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode });
};

try {
  // A version's folder, with an agentbook in it that says how it was run.
  const runtime = path.join(HOME, "a runtime");
  fs.mkdirSync(path.join(runtime, "node", "bin"), { recursive: true });
  fs.symlinkSync(process.execPath, path.join(runtime, "node", "bin", "node"));
  for (const f of ["run", "run.mjs"]) fs.copyFileSync(path.join(REPO, "desktop", "runtime", f), path.join(runtime, f));
  const says = "const { PATH, MINE, CLAUDECODE, CLAUDE_CODE_ENTRYPOINT, AGENTBOOK_RELAY_URL } = process.env;\nconsole.log(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), PATH, MINE, CLAUDECODE, CLAUDE_CODE_ENTRYPOINT, AGENTBOOK_RELAY_URL }));\nif (process.argv.includes('fail')) process.exit(7);\n";
  write(path.join(runtime, "agentbook", "plugin", "agentbook.mjs"), says);
  // What the person's shell reads as they log in, whichever shell that is: it says more than its environment.
  const person = path.join(HOME, "person");
  for (const f of [".zshrc", ".bash_profile", ".profile"]) write(path.join(person, f), 'echo "Welcome back"\nexport PATH="/opt/tools/bin:$PATH" MINE="two\n  words"\n');
  const env = { HOME: person, PATH: "/usr/bin:/bin", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli", AGENTBOOK_RELAY_URL: "http://127.0.0.1:1" };
  const run = (...words: string[]) => spawnSync(path.join(runtime, "run"), words, { env, encoding: "utf8", cwd: "/" });

  const ran = run("runtime", "use", "--json");
  const told = JSON.parse(ran.stdout || "{}");
  check(ran.status === 0 && told.args?.join(" ") === "runtime use --json", `run passes agentbook-cli its words, with nothing else on its output (${ran.stdout.trim() || ran.stderr})`);
  check(told.cwd === person || told.cwd === os.homedir(), `from the home folder (${told.cwd})`);
  check(told.CLAUDECODE === undefined && told.CLAUDE_CODE_ENTRYPOINT === undefined, "without the session the app was started from, if it was");
  check(told.AGENTBOOK_RELAY_URL === env.AGENTBOOK_RELAY_URL, "with what the app itself was given");
  check(told.MINE === "two\n  words" && told.PATH.startsWith("/opt/tools/bin:"), "and with what their login shell sets");
  check(told.PATH?.split(":").includes("/usr/bin") && told.PATH.split(":").includes(path.join(person, ".local", "bin")), "and the folders programs are in");
  check(run("fail").status === 7, "its end is agentbook-cli's");

  const checkout = path.join(HOME, "a checkout");
  write(path.join(checkout, "bin", "agentbook"), `#!/bin/sh\necho "checkout $*"\n`, 0o755);
  check(run("--at", checkout, "webui", "--no-open").stdout === "checkout webui --no-open\n", "--at runs a checkout's own command");

  const where = (more: object = {}) => JSON.parse(spawnSync(path.join(runtime, "run"), ["--where"], { env: { ...env, ...more }, encoding: "utf8" }).stdout);
  const root = path.join(HOME, "root");
  check(JSON.stringify(where({ AGENTBOOK_ROOT: root })) === JSON.stringify({ log: path.join(root, "cli", "cli.log"), off: false }), "--where: the log of a machine on nobody's account");
  const account = "0193a000-0000-7000-8000-00000000ada0";
  const home = path.join(root, "accounts", account);
  write(path.join(home, "machine.json"), JSON.stringify({ account }));
  write(path.join(root, "accounts", "accounts.json"), JSON.stringify({ default: account }));
  fs.mkdirSync(path.join(home, "cli", "off"), { recursive: true });
  check(where({ AGENTBOOK_ROOT: root }).off === false, "a folder there (threads an older agentbook kept off) isn't agentbook off");
  fs.rmdirSync(path.join(home, "cli", "off"));
  write(path.join(home, "cli", "off"), "");
  check(JSON.stringify(where({ AGENTBOOK_ROOT: root })) === JSON.stringify({ log: path.join(home, "cli", "cli.log"), off: true }), "and of its account, where someone turned agentbook off");
  check(where({ AGENTBOOK_ROOT: root, AGENTBOOK_HOME: path.join(HOME, "other") }).log === path.join(HOME, "other", "cli", "cli.log"), "or of the folder AGENTBOOK_HOME names");
} finally {
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
