#!/usr/bin/env node
// The sandboxed installation (bin/agentbook-sandbox, docs/sandbox.md), against fake lume, ssh, tailscale and launchctl
// that write down what they're asked: the VM is pulled once, into the storage asked for, and started with nothing of
// the Mac shared in; the VM user's password reaches the guest's setup on stdin; serve refuses a port another route
// has, then makes the tunnel's launchd job and the Serve route and tells the VM its address; the tunnel forwards the
// page on the VM's loopback; share starts the VM again with one folder of the Mac's in it, for agentbook there to
// keep its workspaces in, and autostart's job runs a shell launchd lets read it; delete asks first, takes the VM off
// the account, and removes everything it made.
// macOS only (plutil reads Lume's JSON). Run: node test/sandbox.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "darwin") {
  console.log("SKIP  agentbook-sandbox runs on macOS only");
  process.exit(0);
}

const TEST = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.resolve(TEST, "..", "bin", "agentbook-sandbox");
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-sandbox-"));
const STATE = path.join(HOME, "fake");
const BIN = path.join(HOME, "bin");
const ROOT = path.join(HOME, ".agentbook-sandbox");
fs.mkdirSync(STATE);
fs.mkdirSync(BIN);

const fake = (name: string, body: string) => fs.writeFileSync(path.join(BIN, name), `#!/bin/bash\nS="$FAKE_STATE"\n${body}\n`, { mode: 0o755 });
fake("uname", `case "$1" in -s) echo Darwin ;; -m) echo arm64 ;; *) /usr/bin/uname "$@" ;; esac`);
fake("nc", "exit 0");
fake("scutil", `[ "$1 $2" = "--get LocalHostName" ] && echo "Test-Mac"`);
// The page in the VM answers once launchd has started it there.
// It answers as the first-run page while "$S/first-run" is there.
fake("curl", `echo "curl $*" >> "$S/log"; case "$*" in *4310/api/health*) [ -f "$S/loaded-local.agentbook.webui" ] || exit 7; [ -f "$S/first-run" ] && echo '{"ok":true,"firstRun":true}' || echo '{"ok":true}'; exit 0 ;; esac; exit 0`);
fake("lsof", "exit 1");
// Two drives: Lume's storage location "ext" ($HOME/ext) is on one, the temp folder on the other, each with the free
// space its file says.
fake("df", `p="\${@: -1}"; case "$p" in "$HOME/ext"*) f="$(cat "$S/free-ext")" ;; *) f="$(cat "$S/free-tmp")" ;; esac; echo "Filesystem 1024-blocks Used Available Capacity Mounted"; echo "/dev/x 999999999 1 $((f * 1048576)) 1% /x"`);
fake("stat", `p="\${@: -1}"; case "$p" in "$HOME/ext"*) echo 2 ;; *) echo 1 ;; esac`);
fake(
  "lume",
  `echo "lume $*" >> "$S/log"
cmd="$1"; shift
case "$cmd" in
  get) [ -f "$S/vm" ] || { echo "Virtual machine not found" >&2; exit 1; }
       st="$(cat "$S/vm")"; ip=null; [ "$st" = running ] && ip='"192.168.64.9"'
       printf '[\\n  {\\n    "name" : "%s",\\n    "status" : "%s",\\n    "ipAddress" : %s,\\n    "vncUrl" : "vnc:\\\\/\\\\/:pw-x@127.0.0.1:5901"\\n  }\\n]\\n' "$1" "$st" "$ip" ;;
  pull) echo stopped > "$S/vm" ;;
  run) echo running > "$S/vm"; [ -f "$S/auto-login" ] && touch "$S/on-screen"
       rm -f "$S/shared"; while [ $# -gt 0 ]; do [ "$1" = --shared-dir ] && echo "$2" > "$S/shared"; shift; done ;;
  stop) echo stopped > "$S/vm" ;;
  delete) rm -f "$S/vm" ;;
  ssh) touch "$S/key-in" ;;
  config) printf 'Default VM storage: ext (%s)\n\nConfigured VM storage locations:\n  - ext: %s (default)\n  - home: ~/.lume\n' "$HOME/ext" "$HOME/ext" ;;
esac
exit 0`,
);
// The remote command is ssh's last argument. The guest script's commands answer as a VM would.
fake(
  "ssh",
  `echo "ssh $*" >> "$S/log"
cmd="\${@: -1}"
case "$cmd" in
  # As ssh does, it reads its stdin unless it's told -n.
  true) case " $* " in *" -n "*) ;; *) cat > /dev/null ;; esac; [ -f "$S/key-in" ] && exit 0 || exit 255 ;;
  "cat > ~/copied") cat > "$S/copied"; exit 0 ;;
  "cat > ~/.agentbook-sandbox-guest.sh"*) cat > "$S/guest.sh"; exit 0 ;;
  "bash ~/.agentbook-sandbox-guest.sh "*)
    sub="\${cmd#bash ~/.agentbook-sandbox-guest.sh }"
    echo "$sub" >> "$S/guest-calls"
    case "$sub" in
      setup*) IFS= read -r pw; echo "$pw" > "$S/setup-password"; touch "$S/auto-login" ;;
      on-screen) [ -f "$S/on-screen" ]; exit $? ;;
      signed-in) [ -f "$S/signed-in" ]; exit $? ;;
      share-seen*) [ -f "$S/shared" ]; exit $? ;;
      status) echo "account: on your agentbook" ;;
    esac
    exit 0 ;;
  "sudo -S -p '' shutdown -h now") echo stopped > "$S/vm"; rm -f "$S/on-screen"; exit 0 ;;
esac
exit 0`,
);
fake(
  "tailscale",
  `echo "tailscale $*" >> "$S/log"
case "$1 $2" in
  "status --json") echo '{"Self":{"DNSName":"mac.example.ts.net."}}' ;;
  "serve status") printf '{\\n  "TCP": {\\n    "8443": {\\n      "HTTPS": true\\n    }\\n  },\\n  "Web": {\\n    "mac.example.ts.net:8443": {\\n      "Handlers": {\\n        "/": {\\n          "Proxy": "http://127.0.0.1:8765"\\n        }\\n      }\\n    }\\n  }\\n}\\n' ;;
esac
exit 0`,
);
fake(
  "launchctl",
  `echo "launchctl $*" >> "$S/log"
case "$1" in
  bootstrap) touch "$S/loaded-$(basename "$3" .plist)"
    # A job that only checks whether its shell may read a folder: the shells in "$S/reads" may.
    case "$3" in *.probe.plist)
      sh="$(plutil -extract ProgramArguments.0 raw -o - "$3")"; out="$(plutil -extract StandardOutPath raw -o - "$3")"
      grep -qxF "$sh" "$S/reads" 2>/dev/null && echo yes > "$out" || echo no > "$out" ;;
    esac ;;
  bootout) [ -f "$S/loaded-\${2##*/}" ] || exit 3; rm -f "$S/loaded-\${2##*/}" ;;
  print) [ -f "$S/loaded-\${2##*/}" ]; exit $? ;;
esac
exit 0`,
);

fs.writeFileSync(path.join(STATE, "free-tmp"), "60");
fs.writeFileSync(path.join(STATE, "free-ext"), "60");
fs.mkdirSync(path.join(HOME, "tmp"));
fs.mkdirSync(path.join(HOME, "ext"));
const env = { ...process.env, TMPDIR: path.join(HOME, "tmp"), HOME, PATH: `${BIN}:${process.env.PATH}`, FAKE_STATE: STATE, AGENTBOOK_SANDBOX_HOME: ROOT, LUME: "", TAILSCALE: "" };
const run = (...args: string[]) => {
  const r = spawnSync(SCRIPT, args, { env, encoding: "utf8", input: "" });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const log = () => (fs.existsSync(path.join(STATE, "log")) ? fs.readFileSync(path.join(STATE, "log"), "utf8") : "");
const lines = (re: RegExp) => log().split("\n").filter((l) => re.test(l));
const guestCalls = () => (fs.existsSync(path.join(STATE, "guest-calls")) ? fs.readFileSync(path.join(STATE, "guest-calls"), "utf8").trim().split("\n") : []);
const settings = () => fs.readFileSync(path.join(ROOT, "agentbook", "settings"), "utf8");
const agents = path.join(HOME, "Library", "LaunchAgents");

// help, and names it won't take
{
  const h = run("help");
  assert.equal(h.code, 0);
  for (const c of ["create", "login", "serve", "claude-login", "autostart", "delete"]) assert.match(h.out, new RegExp(`agentbook-sandbox ${c}`));
  const bad = run("status", "--name", "../x");
  assert.equal(bad.code, 1);
  assert.match(bad.out, /letters, digits/);
  console.log("PASS  help lists the commands; a name with a slash is refused");
}

// create: not without room for the download, and for the disk Lume copies whole onto another drive
{
  const r = run("create", "--storage", "ext");
  assert.equal(r.code, 1);
  assert.match(r.out, /copies the VM's 100 GB disk there whole, and it has 60 GB free/);
  fs.writeFileSync(path.join(STATE, "free-ext"), "200");
  fs.writeFileSync(path.join(STATE, "free-tmp"), "12");
  const tmp = run("create", "--storage", "ext");
  assert.equal(tmp.code, 1);
  assert.match(tmp.out, /has 12 GB free: it needs 30/);
  const nowhere = run("create", "--storage", "nope");
  assert.equal(nowhere.code, 1);
  assert.match(nowhere.out, /Lume has no storage location 'nope'/);
  assert.equal(lines(/^lume pull/).length, 0, "nothing pulled");
  fs.writeFileSync(path.join(STATE, "free-tmp"), "60");
  console.log("PASS  create refuses a drive without room for the pull, before pulling");
}

// create: pulled into the storage asked for, sized, started with nothing shared, key in, guest set up
{
  const r = run("create", "--storage", "ext", "--cpu", "6", "--memory", "12GB");
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(lines(/^lume pull/), ["lume pull macos-tahoe-vanilla:latest agentbook --storage ext"]);
  assert.deepEqual(lines(/^lume set/), ["lume set agentbook --cpu 6 --memory 12GB --storage ext"]);
  // Started, then started again once setup has turned automatic login on, for lume to be on the VM's screen.
  const runs = lines(/^lume run/);
  assert.deepEqual(runs, ["lume run agentbook --detach --display none --storage ext", "lume run agentbook --detach --display none --storage ext"]);
  assert.match(r.out, /Restarting the VM, for lume to log in to its screen/);
  assert.ok(!/shared-dir/.test(log()), "nothing of the Mac is shared into the VM");
  assert.ok(fs.existsSync(path.join(ROOT, "agentbook", "key")) && fs.existsSync(path.join(ROOT, "agentbook", "key.pub")), "the VM's own key");
  assert.equal(fs.statSync(path.join(ROOT, "agentbook")).mode & 0o777, 0o700);
  assert.match(lines(/^lume ssh/)[0], /^lume ssh agentbook -u lume -p lume --storage ext mkdir -p ~\/\.ssh/);
  assert.equal(fs.readFileSync(path.join(STATE, "setup-password"), "utf8").trim(), "lume", "the password reaches setup on stdin");
  assert.ok(!lines(/^ssh /).some((l) => / lume$| -p lume/.test(l) && /setup/.test(l)), "and never as an argument");
  assert.equal(fs.readFileSync(path.join(STATE, "guest.sh"), "utf8"), fs.readFileSync(path.resolve(TEST, "..", "scripts", "sandbox-guest.sh"), "utf8"));
  assert.deepEqual(guestCalls().filter((c) => c !== "on-screen"), ["setup test-mac-sandbox"], "named after the Mac");
  assert.match(settings(), /^machine=test-mac-sandbox$/m);
  assert.match(settings(), /^storage=ext$/m);
  assert.match(settings(), new RegExp(`^lume=${BIN}/lume$`, "m"));
  assert.ok(fs.existsSync(path.join(ROOT, "bin", "agentbook-sandbox")) && fs.existsSync(path.join(ROOT, "scripts", "sandbox-guest.sh")), "the copy launchd runs");
  assert.match(r.out, /agentbook-sandbox login/);
  console.log("PASS  create pulls into its storage, starts it with nothing shared, puts its key in, sets it up, and restarts it for its login");

  const again = run("create");
  assert.equal(again.code, 0, again.out);
  assert.equal(lines(/^lume pull/).length, 1, "pulled once");
  assert.match(again.out, /there already/);
  assert.deepEqual(guestCalls().filter((c) => c !== "on-screen"), ["setup test-mac-sandbox", "setup test-mac-sandbox"]);
  assert.equal(lines(/^lume run/).length, 2, "not restarted: lume is on its screen");
  console.log("PASS  create again goes on with the VM that's there");
}

// login: agentbook's own login in the VM, under the VM's name, then agentbook started there
{
  const r = run("login");
  assert.equal(r.code, 0, r.out);
  assert.ok(lines(/^ssh /).some((l) => l.endsWith("~/dev/agentbook/bin/agentbook login --no-start --name test-mac-sandbox")), "logs in as test-mac-sandbox");
  assert.equal(guestCalls().at(-1), "start");
  console.log("PASS  login signs the VM in under its name, then starts agentbook there");
}

// serve: a taken port is refused; then the tunnel's job, the Serve route, and the page's address in the VM
{
  const taken = run("serve", "--port", "8443");
  assert.equal(taken.code, 1);
  assert.match(taken.out, /port 8443 is taken/);
  assert.equal(lines(/^tailscale serve --bg/).length, 0);

  const r = run("serve");
  assert.equal(r.code, 0, r.out);
  const plist = fs.readFileSync(path.join(agents, "local.agentbook-sandbox.agentbook.tunnel.plist"), "utf8");
  assert.match(plist, new RegExp(`<string>${ROOT}/bin/agentbook-sandbox</string><string>tunnel</string><string>--name</string><string>agentbook</string>`));
  assert.match(plist, /<key>KeepAlive<\/key><true\/>/);
  assert.ok(fs.existsSync(path.join(STATE, "loaded-local.agentbook-sandbox.agentbook.tunnel")), "the tunnel's job is loaded");
  assert.deepEqual(lines(/^tailscale serve --bg/), ["tailscale serve --bg --https=4410 http://127.0.0.1:4410"]);
  assert.ok(guestCalls().includes("url https://mac.example.ts.net:4410"), "the VM is told its address");
  assert.match(r.out, /isn't on your agentbook account yet: agentbook-sandbox login/);
  assert.match(settings(), /^url=https:\/\/mac\.example\.ts\.net:4410$/m);
  assert.match(r.out, /https:\/\/mac\.example\.ts\.net:4410/);
  console.log("PASS  serve refuses a taken port, then tunnels, serves on 4410, and tells the VM its address");
}

// tunnel: the Mac's port to the page on the VM's loopback, with the VM's key
{
  const before = lines(/^ssh /).length;
  const r = run("tunnel");
  assert.equal(r.code, 0, r.out);
  const ssh = lines(/^ssh /).slice(before);
  assert.equal(ssh.length, 1);
  assert.match(ssh[0], / -N /);
  assert.match(ssh[0], / -L 127\.0\.0\.1:4410:127\.0\.0\.1:4310 lume@192\.168\.64\.9$/);
  assert.match(ssh[0], new RegExp(`-i ${ROOT}/agentbook/key `));
  assert.match(ssh[0], /HostKeyAlias=agentbook-sandbox-agentbook/);
  console.log("PASS  tunnel forwards the Mac's 4410 to the page on the VM's loopback");
}

// autostart: a job that starts the VM from the copy, and leaves it running
{
  const r = run("autostart", "on");
  assert.equal(r.code, 0, r.out);
  const plist = fs.readFileSync(path.join(agents, "local.agentbook-sandbox.agentbook.autostart.plist"), "utf8");
  assert.match(plist, /<key>AbandonProcessGroup<\/key><true\/>/);
  assert.match(plist, new RegExp(`<string>${ROOT}/bin/agentbook-sandbox</string><string>agentbook</string>`));
  assert.match(run("status").out, /autostart: on/);
  console.log("PASS  autostart on loads a job that starts the VM from the copy");
}

// share: a folder of the Mac's in the VM, as agentbook's dev folder there. The VM starts again with it, and the job
// that starts it at login runs a shell launchd lets read it (here /bin/bash, not /bin/sh).
{
  const autostart = () => fs.readFileSync(path.join(agents, "local.agentbook-sandbox.agentbook.autostart.plist"), "utf8");
  const nope = run("share", path.join(HOME, "nope"));
  assert.equal(nope.code, 1);
  assert.match(nope.out, /isn't a folder here/);
  assert.ok(!/^share=/m.test(settings()));

  const dev = path.join(HOME, "2T", "dev");
  fs.mkdirSync(dev, { recursive: true });
  const real = fs.realpathSync(dev);
  fs.writeFileSync(path.join(STATE, "reads"), "/bin/bash\n");
  const runs = lines(/^lume run/).length;
  const r = run("share", dev);
  assert.equal(r.code, 0, r.out);
  assert.match(settings(), new RegExp(`^share=${real}$`, "m"));
  assert.match(r.out, /Restarting the VM 'agentbook', to share/);
  assert.equal(lines(/^lume run/).length, runs + 1);
  assert.equal(lines(/^lume run/).at(-1), `lume run agentbook --detach --display none --shared-dir ${real} --storage ext`);
  assert.equal(guestCalls().at(-1), "clones /Volumes/My\\ Shared\\ Files/dev", "agentbook in the VM keeps its workspaces there");
  assert.match(autostart(), /<array><string>\/bin\/bash<\/string><string>-c<\/string>/, "autostart runs a shell launchd lets read it");
  assert.ok(!fs.readdirSync(path.join(ROOT, "agentbook")).some((f) => /probe/.test(f)), "the probe's job and its output are gone");
  assert.match(run("status").out, new RegExp(`shared: ${real}, at /Volumes/My Shared Files/dev in the VM`));

  const same = run("share", dev);
  assert.equal(same.code, 0, same.out);
  assert.equal(lines(/^lume run/).length, runs + 1, "shared already: not restarted");

  fs.writeFileSync(path.join(STATE, "reads"), "");
  const denied = run("autostart", "on");
  assert.equal(denied.code, 1);
  assert.match(denied.out, /doesn't let a launchd job read .*Full Disk Access/);
  fs.writeFileSync(path.join(STATE, "reads"), "/bin/bash\n");
  assert.equal(run("autostart", "on").code, 0);

  // Its drive isn't up: the VM isn't started without it.
  assert.equal(run("stop").code, 0);
  fs.renameSync(dev, `${dev}.away`);
  const away = run("start");
  assert.equal(away.code, 1);
  assert.match(away.out, /isn't there \(is its drive connected\?\)/);
  assert.equal(lines(/^lume run/).length, runs + 1);
  fs.renameSync(`${dev}.away`, dev);
  assert.equal(run("start").code, 0);

  const off = run("share", "off");
  assert.equal(off.code, 0, off.out);
  assert.ok(!/^share=/m.test(settings()));
  assert.equal(guestCalls().at(-1), "clones off");
  assert.equal(lines(/^lume run/).at(-1), "lume run agentbook --detach --display none --storage ext", "started again with nothing shared");
  assert.match(autostart(), /<array><string>\/bin\/sh<\/string>/);
  console.log("PASS  share starts the VM with the folder in it, as agentbook's dev folder there, and autostart with a shell that may read it");
}

// ssh COMMAND: what it's given on stdin reaches the command in the VM whole (the check that the key works takes none).
{
  const bytes = "x".repeat(200000) + "\nend\n";
  const r = spawnSync(SCRIPT, ["ssh", "cat > ~/copied"], { env, encoding: "utf8", input: bytes });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(STATE, "copied"), "utf8"), bytes, "all of it");
  console.log("PASS  ssh COMMAND hands the command all of its stdin");
}

// delete: asks first; then off the account, off the tailnet, the VM and what was kept for it gone
{
  const asked = run("delete");
  assert.equal(asked.code, 1);
  assert.match(asked.out, /nothing was deleted/);
  assert.ok(fs.existsSync(path.join(STATE, "vm")));

  fs.writeFileSync(path.join(STATE, "signed-in"), "");
  const r = run("delete", "--yes");
  assert.equal(r.code, 0, r.out);
  assert.ok(lines(/^ssh /).some((l) => l.endsWith("~/dev/agentbook/bin/agentbook logout --yes")), "off the account first");
  assert.deepEqual(lines(/^tailscale serve --https/), ["tailscale serve --https=4410 off"]);
  assert.ok(lines(/^lume delete/).length === 1 && !fs.existsSync(path.join(STATE, "vm")));
  assert.ok(!fs.existsSync(path.join(ROOT, "agentbook")));
  assert.deepEqual(fs.readdirSync(agents), []);
  console.log("PASS  delete asks, then logs the VM out, unserves it, and removes the VM, its jobs and its folder");
}

// The guest half, in a stand-in home: the page's address goes in the clone's .env next to what's there, once
// (setting it again restarts nothing), and out again; it's started only on an account.
{
  const GHOME = path.join(HOME, "guest");
  const DIR = path.join(GHOME, "dev", "agentbook");
  fs.mkdirSync(path.join(DIR, "bin"), { recursive: true });
  fs.writeFileSync(path.join(DIR, "bin", "agentbook"), `#!/bin/bash\necho "agentbook $*" >> "$FAKE_STATE/log"\n[ "$1" = stop ] && rm -f "$FAKE_STATE/first-run" "$FAKE_STATE/loaded-local.agentbook.webui"\nexit 0\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(DIR, ".env"), "AGENTBOOK_SECRET_KEY=k\nAGENTBOOK_SERVER_URL=https://old.example\n");
  fs.mkdirSync(path.join(GHOME, "Library", "LaunchAgents"), { recursive: true });
  fs.writeFileSync(path.join(GHOME, "Library", "LaunchAgents", "local.agentbook.webui.plist"), "");
  fs.writeFileSync(path.join(STATE, "log"), "");
  const guest = (...args: string[]) => spawnSync("bash", [path.resolve(TEST, "..", "scripts", "sandbox-guest.sh"), ...args], { env: { ...env, HOME: GHOME, AGENTBOOK_DIR: DIR }, encoding: "utf8" });
  const dotenv = () => fs.readFileSync(path.join(DIR, ".env"), "utf8");

  assert.equal(guest("signed-in").status, 1);
  const off = guest("url", "https://mac.example.ts.net:4410");
  assert.equal(off.status, 0, off.stderr);
  assert.equal(dotenv(), "AGENTBOOK_SECRET_KEY=k\nAGENTBOOK_SERVER_URL=https://mac.example.ts.net:4410\n");
  assert.match(off.stdout, /not on an account yet, so not started/);
  assert.equal(lines(/^agentbook stop|^launchctl bootstrap/).length, 0);

  fs.mkdirSync(path.join(GHOME, ".agentbook", "accounts", "a1"), { recursive: true });
  fs.writeFileSync(path.join(GHOME, ".agentbook", "accounts", "a1", "machine.json"), "{}");
  assert.equal(guest("signed-in").status, 0);
  const same = guest("url", "https://mac.example.ts.net:4410");
  assert.equal(same.status, 0, same.stderr);
  assert.equal(lines(/^agentbook stop/).length, 0, "the same address restarts nothing");
  assert.equal(guest("url", "off").status, 0);
  assert.equal(dotenv(), "AGENTBOOK_SECRET_KEY=k\n");
  assert.equal(lines(/^agentbook stop/).length, 1, "a new address restarts it, to load it");
  // Started when it wasn't up, and again after the stop that loads the new address.
  assert.equal(lines(/^launchctl bootstrap gui\/\d+ .*local\.agentbook\.webui\.plist$/).length, 2, "in the VM's desktop session");
  console.log("PASS  the guest keeps the page's address in .env, restarting agentbook only when it changes");

  // Signed in by agentbook login while the first-run page it started as is still up: start starts it again.
  fs.writeFileSync(path.join(STATE, "first-run"), "");
  const st = guest("start");
  assert.equal(st.status, 0, st.stderr);
  assert.match(st.stdout, /up from before the login: starting it again/);
  assert.equal(lines(/^agentbook stop/).length, 2);
  assert.ok(!fs.existsSync(path.join(STATE, "first-run")));
  assert.match(guest("start").stdout, /agentbook is running/);
  assert.equal(lines(/^agentbook stop/).length, 2, "and leaves it be once it's signed in");
  console.log("PASS  start starts agentbook again when it's still on its first-run page after a login");

  // The dev folder: in the LaunchAgent's environment, which agentbook takes when it's started again.
  const plist = path.join(GHOME, "Library", "LaunchAgents", "local.agentbook.webui.plist");
  const shared = path.join(GHOME, "My Shared Files", "dev");
  fs.mkdirSync(shared, { recursive: true });
  const clones = guest("clones", shared);
  assert.equal(clones.status, 0, clones.stderr);
  const cloneDir = () => spawnSync("plutil", ["-extract", "EnvironmentVariables.AGENTBOOK_CLONE_DIR", "raw", "-o", "-", plist], { encoding: "utf8" }).stdout.trim();
  assert.equal(cloneDir(), shared);
  assert.equal(lines(/^agentbook stop/).length, 3, "started again, to take it");
  assert.match(guest("status").stdout, new RegExp(`dev folder: ${shared}, shared in from the Mac`));
  assert.equal(guest("clones", shared).status, 0);
  assert.equal(lines(/^agentbook stop/).length, 3, "the same folder restarts nothing");
  assert.equal(guest("share-seen", shared).status, 0);
  assert.equal(guest("share-seen", path.join(GHOME, "nope")).status, 1);
  assert.equal(guest("clones", "off").status, 0);
  assert.equal(cloneDir(), "");
  assert.match(fs.readFileSync(plist, "utf8"), /<key>PATH<\/key>/);
  assert.match(guest("status").stdout, new RegExp(`dev folder: ${GHOME}/dev`));
  console.log("PASS  the guest gives agentbook its dev folder through the LaunchAgent, restarting it only when it changes");
}
