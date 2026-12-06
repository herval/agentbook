#!/usr/bin/env node
// The sandboxed installation (bin/agentbook-sandbox, docs/sandbox.md), against fake lume, ssh, tailscale and launchctl
// that write down what they're asked: the VM is pulled once, into the storage asked for, and started with nothing of
// the Mac shared in; the VM user's password reaches the guest's setup on stdin; serve refuses a port another route
// has, then makes the tunnel's launchd job and the Serve route and tells the VM its address; the tunnel forwards the
// page on the VM's loopback; share exports one folder of the Mac's over NFS (sudo only for what isn't so already,
// and not without nfsd's Full Disk Access) and has the VM mount it, for agentbook there to keep its workspaces in;
// the guest mounts it at each start with a LaunchDaemon, and agentbook waits for it; delete asks first, takes the VM
// off the account, and removes everything it made.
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
// sudo runs what it's given, as this user: install's owner flags dropped, as only root may give files away.
fake(
  "sudo",
  `echo "sudo $*" >> "$S/log"
while [ "\${1#-}" != "$1" ]; do [ "$1" = -p ] && shift; shift; done
if [ "$1" = install ]; then a=(); while [ $# -gt 0 ]; do case "$1" in -o|-g) shift 2 ;; *) a+=("$1"); shift ;; esac; done; set -- "\${a[@]}"; fi
"$@"`,
);
// nfsd can't read anything while "$S/nfsd-blind" is there: no Full Disk Access. It exits 1 then, as macOS's does,
// and serves nothing of what it reads from the exports file.
fake(
  "nfsd",
  `echo "nfsd $*" >> "$S/log"
case "$1" in
  status) [ -f "$S/nfsd-running" ] && echo "nfsd is running (pid 1, 8 threads)" || echo "nfsd is not running" ;;
  start|restart|update) touch "$S/nfsd-running"
    if [ -f "$S/nfsd-blind" ]; then : > "$S/served"; else grep -v '^#' "$AGENTBOOK_SANDBOX_EXPORTS" | awk '{print $1 "  192.168.64.0"}' > "$S/served"; fi ;;
  checkexports) [ -f "$S/nfsd-blind" ] && { echo 'exports:2: sandbox_check failed. nfsd has no read access to "x"'; exit 1; } ;;
esac
exit 0`,
);
fake("showmount", `echo "Exports list on $2:"; cat "$S/served" 2>/dev/null; exit 0`);
// What's mounted in the guest, as mount lists it; its LaunchDaemon mounts the Mac's folder when it's loaded.
fake("mount", `cat "$S/mounts" 2>/dev/null; exit 0`);
fake("umount", `echo "umount $*" >> "$S/log"; grep -vF " on $1 (" "$S/mounts" > "$S/mounts.new"; mv "$S/mounts.new" "$S/mounts"`);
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
  run) echo running > "$S/vm"; [ -f "$S/auto-login" ] && touch "$S/on-screen"; rm -f "$S/lume-share" ;;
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
      share-seen*) [ -f "$S/mounted" ]; exit $? ;;
      lume-share) [ -f "$S/lume-share" ]; exit $? ;;
      mount*) IFS= read -r pw; echo "$pw" > "$S/mount-password"; touch "$S/mounted" ;;
      unmount*) IFS= read -r pw; rm -f "$S/mounted" ;;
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
  # In the user's desktop session, from SSH: agentbook webui starts the page.
  asuser) touch "$S/loaded-local.agentbook.webui" ;;
  bootstrap) touch "$S/loaded-$(basename "$3" .plist)"
    case "$3" in
      # A job that only checks whether its program may read a folder: run, as launchd would.
      *.probe.plist) p="$3"; a() { plutil -extract "ProgramArguments.$1" raw -o - "$p"; }
        "$(a 0)" "$(a 1)" "$(a 2)" "$(a 3)" > "$(plutil -extract StandardOutPath raw -o - "$p")" ;;
    esac
    case "$3" in *local.agentbook-sandbox.share.plist)
      from="$(plutil -extract ProgramArguments.3 raw -o - "$3")"; dir="$(plutil -extract ProgramArguments.4 raw -o - "$3")"
      echo "192.168.64.1:$from on $dir (nfs, nodev, nosuid)" >> "$S/mounts" ;;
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
const EXPORTS = path.join(HOME, "exports");
const env = { ...process.env, TMPDIR: path.join(HOME, "tmp"), HOME, PATH: `${BIN}:${process.env.PATH}`, FAKE_STATE: STATE, AGENTBOOK_SANDBOX_HOME: ROOT, AGENTBOOK_SANDBOX_EXPORTS: EXPORTS, LUME: "", TAILSCALE: "" };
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

// share: a folder of the Mac's in the VM, as agentbook's dev folder there, over NFS: exported to the VM's network
// with sudo (not without nfsd's Full Disk Access), mounted by the VM, which drops Lume's own sharing from before.
{
  const autostart = () => fs.readFileSync(path.join(agents, "local.agentbook-sandbox.agentbook.autostart.plist"), "utf8");
  const exportsFile = () => fs.readFileSync(EXPORTS, "utf8");
  const nope = run("share", path.join(HOME, "nope"));
  assert.equal(nope.code, 1);
  assert.match(nope.out, /isn't a folder here/);
  assert.ok(!/^share=/m.test(settings()));
  const spaced = path.join(HOME, "a b");
  fs.mkdirSync(spaced);
  assert.match(run("share", spaced).out, /NFS can't export a folder whose path has spaces/);

  const dev = path.join(HOME, "External", "dev");
  fs.mkdirSync(dev, { recursive: true });
  const real = fs.realpathSync(dev);
  const line = `${real} -mapall=${os.userInfo().username} -network 192.168.64.0 -mask 255.255.255.0`;
  fs.writeFileSync(EXPORTS, "/Users/someone/else -ro\n");
  fs.writeFileSync(path.join(STATE, "nfsd-blind"), "");
  fs.writeFileSync(path.join(STATE, "lume-share"), "");
  const runs = lines(/^lume run/).length;
  const blind = run("share", dev);
  assert.equal(blind.code, 1);
  assert.match(blind.out, /nfsd can't read .*Full Disk Access.*\/sbin\/nfsd/);
  assert.ok(exportsFile().includes(`${line}\n`), "exported, with sudo");
  assert.ok(lines(/^nfsd restart/).length > 0, "nfsd started again, for Full Disk Access given since");
  assert.equal(lines(/^lume run/).length, runs, "the VM isn't restarted for a share nfsd can't serve");
  assert.ok(!guestCalls().some((c) => /^mount /.test(c)));

  fs.rmSync(path.join(STATE, "nfsd-blind"));
  const r = run("share", dev);
  assert.equal(r.code, 0, r.out);
  assert.match(settings(), new RegExp(`^share=${real}$`, "m"));
  assert.equal(exportsFile(), `/Users/someone/else -ro\n# agentbook-sandbox agentbook: ${real}, shared into the VM over NFS (agentbook-sandbox share)\n${line}\n`, "one export for the VM, the rest as it was");
  assert.match(r.out, /without Lume's own sharing/);
  assert.equal(lines(/^lume run/).length, runs + 1, "restarted once, without Lume's own sharing");
  assert.ok(!/shared-dir/.test(log()), "nothing shared through Lume");
  assert.deepEqual(guestCalls().slice(-3), [`mount ${real} /Volumes/dev`, "lume-share", "clones /Volumes/dev"], "mounted, then agentbook started on it by clones, not by the restart");
  assert.equal(fs.readFileSync(path.join(STATE, "mount-password"), "utf8").trim(), "lume", "the VM user's password, on stdin");
  assert.match(autostart(), /<array><string>\/bin\/sh<\/string><string>-c<\/string>/);
  assert.match(run("status").out, new RegExp(`shared: ${real} over NFS, at /Volumes/dev in the VM`));

  const sudos = lines(/^sudo /).length;
  const same = run("share", dev);
  assert.equal(same.code, 0, same.out);
  assert.equal(lines(/^sudo /).length, sudos, "exported and served already: no sudo");
  assert.equal(lines(/^lume run/).length, runs + 1, "not restarted");

  // The VM starts whether or not the folder's drive is up: it mounts the folder by itself once it's there. launchd
  // there doesn't start agentbook on it: start does, over SSH.
  assert.equal(run("stop").code, 0);
  fs.writeFileSync(path.join(STATE, "signed-in"), "");
  fs.renameSync(dev, `${dev}.away`);
  assert.equal(run("start").code, 0);
  assert.equal(lines(/^lume run/).at(-1), "lume run agentbook --detach --display none --storage ext");
  assert.deepEqual(guestCalls().slice(-2), ["signed-in", "start"]);
  fs.renameSync(`${dev}.away`, dev);

  const off = run("share", "off");
  assert.equal(off.code, 0, off.out);
  assert.ok(!/^share=/m.test(settings()));
  assert.deepEqual(guestCalls().slice(-3), ["clones off", "unmount /Volumes/dev", "lume-share"]);
  assert.equal(exportsFile(), "/Users/someone/else -ro\n", "its export out, the rest as it was");
  assert.equal(lines(/^lume run/).length, runs + 2, "not restarted to take it out");
  console.log("PASS  share exports the folder over NFS and has the VM mount it, as agentbook's dev folder there; not without nfsd's Full Disk Access");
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
  const DAEMONS = path.join(GHOME, "LaunchDaemons");
  fs.mkdirSync(DAEMONS, { recursive: true });
  fs.mkdirSync(path.join(DIR, "bin"), { recursive: true });
  fs.writeFileSync(path.join(DIR, "bin", "agentbook"), `#!/bin/bash\necho "agentbook $*" >> "$FAKE_STATE/log"\n[ "$1" = stop ] && rm -f "$FAKE_STATE/first-run" "$FAKE_STATE/loaded-local.agentbook.webui"\nexit 0\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(DIR, ".env"), "AGENTBOOK_SECRET_KEY=k\nAGENTBOOK_SERVER_URL=https://old.example\n");
  fs.mkdirSync(path.join(GHOME, "Library", "LaunchAgents"), { recursive: true });
  fs.writeFileSync(path.join(GHOME, "Library", "LaunchAgents", "local.agentbook.webui.plist"), "");
  fs.writeFileSync(path.join(STATE, "log"), "");
  const guest = (...args: string[]) => spawnSync("bash", [path.resolve(TEST, "..", "scripts", "sandbox-guest.sh"), ...args], { env: { ...env, HOME: GHOME, AGENTBOOK_DIR: DIR, AGENTBOOK_SANDBOX_DAEMONS: DAEMONS }, encoding: "utf8" });
  const dotenv = () => fs.readFileSync(path.join(DIR, ".env"), "utf8");

  // agentbook's plugin in Claude Code, from the clone: without it, sessions started there never reach agentbook.
  const plugins = path.join(GHOME, ".claude", "plugins");
  fs.mkdirSync(path.join(GHOME, ".local", "bin"), { recursive: true });
  fs.writeFileSync(path.join(GHOME, ".local", "bin", "claude"), `#!/bin/bash\necho "claude $*" >> "$FAKE_STATE/log"\nmkdir -p "${plugins}"\ncase "$*" in\n  "plugin marketplace add "*) echo '{"agentbook":{}}' > "${plugins}/known_marketplaces.json" ;;\n  "plugin install agentbook@agentbook") echo '{"plugins":{"agentbook@agentbook":[{}]}}' > "${plugins}/installed_plugins.json" ;;\nesac\n`, { mode: 0o755 });
  const plugin = guest("claude-plugin");
  assert.equal(plugin.status, 0, plugin.stderr);
  assert.deepEqual(lines(/^claude plugin/), [`claude plugin marketplace add ${DIR}`, "claude plugin install agentbook@agentbook"]);
  assert.match(guest("claude-plugin").stdout, /agentbook's plugin in Claude Code: there/);
  assert.equal(lines(/^claude plugin/).length, 2, "installed once");
  console.log("PASS  the guest installs agentbook's plugin in Claude Code, from its clone");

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

  // The Mac's folder, mounted over NFS by a LaunchDaemon, now and at each start; another one in its place unmounts
  // the first; unmount takes it out.
  const shared = path.join(GHOME, "Volumes", "dev");
  fs.mkdirSync(shared, { recursive: true });
  const daemon = path.join(DAEMONS, "local.agentbook-sandbox.share.plist");
  const arg = (file: string, key: string) => spawnSync("plutil", ["-extract", key, "raw", "-o", "-", file], { encoding: "utf8" }).stdout.trim();
  const mounts = () => (fs.existsSync(path.join(STATE, "mounts")) ? fs.readFileSync(path.join(STATE, "mounts"), "utf8") : "");
  const mounted = guest("mount", "/Volumes/External/dev", shared);
  assert.equal(mounted.status, 0, mounted.stderr);
  assert.match(mounted.stdout, /the Mac's \/Volumes\/External\/dev is on .* over NFS/);
  assert.deepEqual([arg(daemon, "ProgramArguments.0"), arg(daemon, "ProgramArguments.3"), arg(daemon, "ProgramArguments.4")], ["/bin/sh", "/Volumes/External/dev", shared]);
  assert.match(arg(daemon, "ProgramArguments.5"), /actimeo=1.*nonegnamecache/, "it looks again at what the Mac changes");
  assert.match(arg(daemon, "ProgramArguments.2"), /route -n get default.*\/sbin\/mount_nfs/, "from the VM's gateway, the Mac");
  assert.equal(mounts(), `192.168.64.1:/Volumes/External/dev on ${shared} (nfs, nodev, nosuid)\n`);
  assert.equal(guest("mount", "/Volumes/External/other", shared).status, 0);
  assert.ok(lines(/^umount /).length === 1 && mounts() === `192.168.64.1:/Volumes/External/other on ${shared} (nfs, nodev, nosuid)\n`, "the other folder in its place");
  assert.equal(guest("unmount", shared).status, 0);
  assert.ok(!fs.existsSync(daemon) && mounts() === "", "the daemon and its mount are gone");
  assert.equal(guest("mount", "/Volumes/External/dev", shared).status, 0);
  // Lume's own folder, always mounted, holds a folder of the Mac's only when the VM was started with one in it.
  const lumeShares = path.join(GHOME, "My Shared Files");
  fs.mkdirSync(path.join(lumeShares, ".lume-live-share"), { recursive: true });
  const lumeShare = () => spawnSync("bash", [path.resolve(TEST, "..", "scripts", "sandbox-guest.sh"), "lume-share"], { env: { ...env, HOME: GHOME, AGENTBOOK_SANDBOX_LUME_SHARES: lumeShares } }).status;
  assert.equal(lumeShare(), 1);
  fs.mkdirSync(path.join(lumeShares, "dev"));
  assert.equal(lumeShare(), 0);
  console.log("PASS  the guest mounts the Mac's folder over NFS with a LaunchDaemon, and takes it out again");

  // The dev folder: in the LaunchAgent's environment, which agentbook takes when it's started again. On NFS,
  // launchd doesn't start it at login: it starts in the desktop session from SSH, with the VM user's password.
  const plist = path.join(GHOME, "Library", "LaunchAgents", "local.agentbook.webui.plist");
  const withPw = (...args: string[]) => spawnSync("bash", [path.resolve(TEST, "..", "scripts", "sandbox-guest.sh"), ...args], { env: { ...env, HOME: GHOME, AGENTBOOK_DIR: DIR, AGENTBOOK_SANDBOX_DAEMONS: DAEMONS }, encoding: "utf8", input: "lume\n" });
  const clones = withPw("clones", shared);
  assert.equal(clones.status, 0, clones.stderr);
  const cloneDir = () => arg(plist, "EnvironmentVariables.AGENTBOOK_CLONE_DIR");
  assert.equal(cloneDir(), shared);
  assert.equal(arg(plist, "RunAtLoad"), "false", "launchd doesn't start it at login");
  assert.equal(lines(/^agentbook stop/).length, 3, "started again, to take it");
  assert.match(lines(/^launchctl asuser /).at(-1) ?? "", new RegExp(`^launchctl asuser ${os.userInfo().uid} sudo -u ${os.userInfo().username} env PATH=.+ AGENTBOOK_CLONE_DIR=${shared} ${DIR}/bin/agentbook webui --no-open$`), "in the user's desktop session, on the folder");
  fs.rmSync(path.join(STATE, "loaded-local.agentbook.webui"));
  const noPw = guest("start");
  assert.equal(noPw.status, 1);
  assert.match(noPw.stderr, /takes the VM user's password/);
  assert.equal(withPw("start").status, 0);
  assert.match(guest("status").stdout, new RegExp(`dev folder: ${shared}, the Mac's /Volumes/External/dev, over NFS`));
  assert.equal(guest("clones", shared).status, 0);
  assert.equal(lines(/^agentbook stop/).length, 3, "the same folder restarts nothing");
  assert.equal(guest("share-seen", shared).status, 0);
  assert.equal(guest("share-seen", path.join(GHOME, "nope")).status, 1);
  assert.equal(withPw("clones", "off").status, 0);
  assert.equal(cloneDir(), "");
  assert.equal(arg(plist, "RunAtLoad"), "true");
  assert.equal(arg(plist, "ProgramArguments.0"), path.join(DIR, "bin", "agentbook"));
  assert.match(fs.readFileSync(plist, "utf8"), /<key>PATH<\/key>/);
  assert.match(guest("status").stdout, new RegExp(`dev folder: ${GHOME}/dev`));
  console.log("PASS  the guest gives agentbook its dev folder through the LaunchAgent, restarting it only when it changes");
}
