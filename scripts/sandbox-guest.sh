#!/bin/bash
# agentbook-sandbox's half inside the VM. bin/agentbook-sandbox copies it in and runs it over SSH, as the VM's user
# (the image's `lume`); nobody runs it by hand. Each command does what's left to do, so running one again is safe.
#
#   setup      keep the VM awake, take SSH keys only, install Xcode's command line tools (git), Claude Code, and
#              agentbook: a clone in ~/dev/agentbook, set up with nothing started, and its plugin in Claude Code
#              (claude-plugin, which does only that). Then the LaunchAgent that starts
#              agentbook's page when the VM's user logs in to its screen. The VM user's password comes on stdin's
#              first line, for sudo, never as an argument.
#   start      start agentbook in the VM's desktop session, through that LaunchAgent: started over SSH instead, it
#              couldn't read Claude Code's login in the keychain. With a dev folder on NFS, in that session from
#              this SSH one instead (start_over_ssh), the VM user's password on stdin. Does nothing to one that's
#              running. restart, url and clones start it too, and take the password the same way.
#   restart    stop agentbook, then start it as above (after its .env changed).
#   url URL    the page's address on the tailnet, as AGENTBOOK_SERVER_URL in the clone's .env, then restart.
#              `url off` takes it out.
#   clones DIR agentbook's dev folder, where it lists checkouts and clones (AGENTBOOK_CLONE_DIR): DIR, a folder of
#              the Mac's shared into the VM (agentbook-sandbox share), then restart. `clones off`: ~/dev again.
#   mount PATH DIR   the Mac's PATH, which it exports over NFS, mounted on DIR now and at each start of the VM, by a
#              LaunchDaemon. The VM user's password comes on stdin. `unmount DIR` undoes it.
#   lume-share exit 0 when a folder of the Mac's is in Lume's own sharing (virtio-fs), from before NFS: a restart
#              without it takes it out.
#   share-seen DIR   exit 0 when DIR, shared in from the Mac, is there to read.
#   signed-in  exit 0 when this VM is on an agentbook account.
#   status     one line each: the account, the page, Claude Code's login, the address.
set -uo pipefail

DIR="${AGENTBOOK_DIR:-$HOME/dev/agentbook}"
REPO="${AGENTBOOK_REPO:-https://github.com/herval/agentbook}"
LABEL=local.agentbook.webui
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/agentbook-webui.log"
PAGE="http://127.0.0.1:${AGENTBOOK_SERVER_PORT:-4310}"
# Over SSH, PATH has only the system's folders.
PATH="$HOME/.local/bin:${PATH:-/usr/bin:/bin:/usr/sbin:/sbin}:/opt/homebrew/bin:/usr/local/bin"
export PATH

say() { echo "  $*"; }
die() { echo "in the VM: $*" >&2; exit 1; }
[ "$(uname -s)" = Darwin ] || die "this is for a macOS VM (this is $(uname -s))."

SUDO_PW=""
as_root() { printf '%s\n' "$SUDO_PW" | sudo -S -p '' "$@"; }

signed_in() {
  [ -f "$HOME/.agentbook/machine.json" ] && return 0
  local f
  for f in "$HOME"/.agentbook/accounts/*/machine.json; do [ -f "$f" ] && return 0; done
  return 1
}
page_up() { curl -fsS -m 3 -o /dev/null "$PAGE/api/health" 2>/dev/null; }
# Up as the page a machine not on an account yet shows: what agentbook started as before agentbook login, which
# doesn't start it again by itself.
first_run_page() { curl -fsS -m 3 "$PAGE/api/health" 2>/dev/null | grep -q '"firstRun": *true'; }
# Up, and signed in if this machine is.
page_ready() { page_up && ! { signed_in && first_run_page; }; }

keep_awake() {
  as_root pmset -a sleep 0 displaysleep 0 disksleep 0 >/dev/null 2>&1 || say "couldn't turn sleep off (pmset)"
  defaults -currentHost write com.apple.screensaver idleTime -int 0
  say "never sleeps, no screen saver"
}

# The VM's name as a computer, which agentbook takes for its own.
computer_name() {
  local n="$1"
  [ -n "$n" ] || return 0
  if [ "$(scutil --get LocalHostName 2>/dev/null)" != "$n" ]; then
    as_root scutil --set ComputerName "$n" && as_root scutil --set LocalHostName "$n" && as_root scutil --set HostName "$n" || die "couldn't name the VM $n (scutil)"
  fi
  say "named $n"
}

on_screen() { [ "$(stat -f %Su /dev/console 2>/dev/null)" = "$(id -un)" ]; }

# The password as /etc/kcpassword keeps it for automatic login: XORed with macOS's key, padded with zeros to a
# multiple of 12 bytes.
kcpassword() {
  local LC_ALL=C key=(125 137 82 35 210 188 221 234 163 185 31) pw="$1" n i c len
  n=${#pw}; len=$(( (n / 12 + 1) * 12 ))
  for ((i = 0; i < len; i++)); do
    c=0; [ "$i" -lt "$n" ] && c=$(printf '%d' "'${pw:i:1}")
    printf "\\$(printf '%03o' $(( c ^ key[i % 11] )))"
  done
}

# agentbook runs in the desktop session, where Claude Code reads its login from the keychain: so this user logs in to
# the VM's screen by itself at each start. Prebuilt images don't all do that (macos-tahoe-vanilla doesn't).
# What System Settings writes for it; sysadminctl -autologin fails over SSH on macOS 26 (SACSetAutoLoginPassword
# error:22).
auto_login() {
  local me tmp; me="$(id -un)"
  if [ "$(defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser 2>/dev/null)" != "$me" ] || [ ! -f /etc/kcpassword ]; then
    [ "$(fdesetup isactive 2>/dev/null)" = true ] && die "FileVault is on in the VM, and macOS logs nobody in by itself then: turn it off (agentbook-sandbox vnc, System Settings › Privacy & Security), then run agentbook-sandbox create again."
    tmp="$(mktemp)"
    kcpassword "$SUDO_PW" > "$tmp"
    as_root install -m 600 -o root -g wheel "$tmp" /etc/kcpassword || { rm -f "$tmp"; die "couldn't write /etc/kcpassword"; }
    rm -f "$tmp"
    as_root defaults write /Library/Preferences/com.apple.loginwindow autoLoginUser -string "$me" || die "couldn't turn automatic login on for $me"
  fi
  if on_screen; then say "$me logs in to the VM's screen by itself"; else say "$me logs in to the VM's screen by itself, from its next start"; fi
}

# Keys only: anything else on this Mac's VM network (another VM) could otherwise log in with the image's
# well-known password. Only once this user has a key, which bin/agentbook-sandbox has just logged in with.
keys_only() {
  local conf=/etc/ssh/sshd_config.d/010-agentbook-sandbox.conf
  [ -s "$HOME/.ssh/authorized_keys" ] || die "no key in ~/.ssh/authorized_keys: not turning SSH passwords off."
  if [ ! -f "$conf" ]; then
    # Through a file: as_root's stdin is the password, so a command run with it can't read anything else there.
    local tmp; tmp="$(mktemp)"
    printf '%s\n' "# agentbook-sandbox: SSH with keys only (scripts/sandbox-guest.sh)" "PasswordAuthentication no" "KbdInteractiveAuthentication no" > "$tmp"
    as_root install -m 644 -o root -g wheel "$tmp" "$conf" || { rm -f "$tmp"; die "couldn't write $conf"; }
    rm -f "$tmp"
  fi
  # A config sshd can't read would keep everyone out: take it out again.
  as_root sshd -t >/dev/null 2>&1 || { as_root rm -f "$conf"; die "sshd wouldn't take $conf, so it's out again"; }
  if as_root sshd -T 2>/dev/null | grep -qi '^passwordauthentication no'; then say "SSH takes keys only"; else say "SSH may still take passwords: check $conf"; fi
}

# What Homebrew's installer does: the placeholder file makes softwareupdate list the tools.
command_line_tools() {
  # Not /usr/bin/git: that's a stub that's there without the tools too.
  local tools; tools="$(xcode-select -p 2>/dev/null)"
  if [ -n "$tools" ] && [ -x "$tools/usr/bin/git" ]; then
    say "Xcode command line tools: there"
    return 0
  fi
  say "installing Xcode's command line tools (git), a few minutes…"
  local placeholder=/tmp/.com.apple.dt.CommandLineTools.installondemand.in-progress label
  as_root touch "$placeholder"
  label="$(softwareupdate -l 2>/dev/null | grep -B 1 -E 'Command Line Tools' | awk -F'*' '/^ *\*/ {print $2}' | sed -e 's/^ *Label: //' -e 's/^ *//' | sort -V | tail -n1)"
  if [ -z "$label" ]; then
    as_root rm -f "$placeholder"
    die "softwareupdate lists no Command Line Tools. Install them in the VM (agentbook-sandbox vnc, then xcode-select --install) and run agentbook-sandbox create again."
  fi
  as_root softwareupdate -i "$label" >/dev/null || { as_root rm -f "$placeholder"; die "softwareupdate couldn't install $label"; }
  as_root xcode-select --switch /Library/Developer/CommandLineTools
  as_root rm -f "$placeholder"
  /usr/bin/git --version >/dev/null 2>&1 || die "git still doesn't run after installing $label"
  say "Xcode command line tools: $label"
}

claude_code() {
  if [ -x "$HOME/.local/bin/claude" ]; then say "Claude Code: there"; return 0; fi
  say "installing Claude Code…"
  curl -fsSL https://claude.ai/install.sh | bash >/dev/null || die "Claude Code's installer failed"
  [ -x "$HOME/.local/bin/claude" ] || die "Claude Code's installer ran, but there's no ~/.local/bin/claude"
  say "Claude Code: $("$HOME/.local/bin/claude" --version 2>/dev/null | head -1)"
}

install_agentbook() {
  if [ -d "$DIR/.git" ]; then
    say "agentbook: $DIR is there (it updates itself from release tags)"
  else
    mkdir -p "$(dirname "$DIR")"
    git clone --quiet "$REPO" "$DIR" || die "couldn't clone $REPO"
    say "agentbook: cloned $REPO into $DIR"
  fi
  "$DIR/bin/agentbook" setup --no-start | sed 's/^/  /' || die "agentbook setup failed"
}

# Claude Code's sessions tell agentbook of themselves through agentbook's plugin (its hooks): without it they run,
# and agentbook never hears of them, so no thread started there gets going. From this clone, as its marketplace, as
# the welcome card's Claude Code row does.
claude_plugin() {
  local claude="$HOME/.local/bin/claude" plugins="$HOME/.claude/plugins"
  if grep -qs '"agentbook@agentbook"' "$plugins/installed_plugins.json"; then say "agentbook's plugin in Claude Code: there"; return 0; fi
  grep -qs '"agentbook"' "$plugins/known_marketplaces.json" || "$claude" plugin marketplace add "$DIR" >/dev/null ||
    die "Claude Code couldn't add $DIR as a plugin marketplace"
  "$claude" plugin install agentbook@agentbook >/dev/null || die "Claude Code couldn't install agentbook's plugin"
  say "agentbook's plugin in Claude Code: installed"
}

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
# The dev folder the LaunchAgent gives agentbook, if any (set_clones).
plist_clones() { [ -f "$PLIST" ] && plutil -extract EnvironmentVariables.AGENTBOOK_CLONE_DIR raw -o - "$PLIST" 2>/dev/null; }

# The LaunchAgent, with CLONES (default: the dev folder it gives agentbook now) as AGENTBOOK_CLONE_DIR. With one,
# launchd doesn't start agentbook at login (start_over_ssh says why): the plist only keeps its environment.
launch_agent() {
  local clones="${1-$(plist_clones)}" more="" at_load="<true/>"
  if [ -n "$clones" ]; then
    more="<key>AGENTBOOK_CLONE_DIR</key><string>$(xml "$clones")</string>"
    at_load="<false/>"
  fi
  mkdir -p "$(dirname "$PLIST")" "$(dirname "$LOG")"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <!-- agentbook's page and this VM's sessions, started when its user logs in to its screen (agentbook-sandbox) -->
    <key>Label</key><string>$LABEL</string>
    <key>ProgramArguments</key>
    <array><string>$(xml "$DIR/bin/agentbook")</string><string>webui</string><string>--no-open</string></array>
    <key>EnvironmentVariables</key>
    <dict><key>PATH</key><string>$PATH</string>$more</dict>
    <key>RunAtLoad</key>$at_load
    <!-- agentbook webui starts agentbook in the background and returns: launchd leaves that running -->
    <key>AbandonProcessGroup</key><true/>
    <key>StandardOutPath</key><string>$LOG</string>
    <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
EOF
  if [ -n "$clones" ]; then say "LaunchAgent $LABEL: keeps agentbook's environment; the Mac starts it, over SSH"
  else say "LaunchAgent $LABEL: starts agentbook when $(id -un) logs in"; fi
}

# With the dev folder on NFS, agentbook starts in the VM's desktop session (for Claude Code's login in the keychain)
# from this SSH session, not from launchd: macOS keeps what launchd starts off a network volume unless that very
# program has Full Disk Access (node and every Claude Code version, each by path), while what's started over SSH is
# let in on sshd's account, which has it. The VM user's password, for launchctl asuser, comes on stdin.
start_over_ssh() {
  local clones="$1" i
  for i in $(seq 1 300); do mounted "$clones" && break; sleep 1; done
  mounted "$clones" || die "$clones isn't mounted from the Mac (agentbook-sandbox share), so agentbook can't start on it."
  [ -n "$SUDO_PW" ] || die "starting agentbook over SSH takes the VM user's password, on stdin."
  as_root launchctl asuser "$(id -u)" sudo -u "$(id -un)" env PATH="$PATH" AGENTBOOK_CLONE_DIR="$clones" "$DIR/bin/agentbook" webui --no-open >> "$LOG" 2>&1 ||
    die "agentbook didn't start in $(id -un)'s desktop session (is $(id -un) logged in to the VM's screen?): see $LOG."
}

start() {
  [ -f "$PLIST" ] || die "no $PLIST: run agentbook-sandbox create first."
  local gui="gui/$(id -u)" i clones
  if page_ready; then say "agentbook is running: its page at $PAGE in the VM"; return 0; fi
  if page_up; then say "agentbook is up from before the login: starting it again"; "$DIR/bin/agentbook" stop >/dev/null 2>&1; fi
  launchctl bootout "$gui/$LABEL" 2>/dev/null
  clones="$(plist_clones)"
  if [ -n "$clones" ]; then
    start_over_ssh "$clones"
  elif ! launchctl bootstrap "$gui" "$PLIST" 2>/dev/null; then
    die "$(id -un) isn't logged in to the VM's screen, so agentbook can't start there. Turn automatic login on for $(id -un) (agentbook-sandbox vnc, then System Settings › Users & Groups), or log in there, then run this again."
  fi
  for i in $(seq 1 60); do page_ready && { say "agentbook is running: its page at $PAGE in the VM"; return 0; }; sleep 1; done
  die "agentbook didn't answer at $PAGE within a minute: see $LOG and ~/.agentbook/cli/cli.log in the VM."
}

restart() {
  "$DIR/bin/agentbook" stop >/dev/null 2>&1
  start
}

set_url() {
  local env="$DIR/.env" url="${1:-}"
  [ -n "$url" ] || die "usage: url URL | url off"
  touch "$env"
  if [ "$(sed -n 's/^AGENTBOOK_SERVER_URL=//p' "$env" | tail -1)" = "$url" ] || { [ "$url" = off ] && ! grep -q '^AGENTBOOK_SERVER_URL=' "$env"; }; then
    say "the page's address in $env is as it was"
    if signed_in; then start; fi
    return 0
  fi
  grep -v '^AGENTBOOK_SERVER_URL=' "$env" > "$env.tmp"
  [ "$url" = off ] || echo "AGENTBOOK_SERVER_URL=$url" >> "$env.tmp"
  mv "$env.tmp" "$env"
  [ "$url" = off ] && say "AGENTBOOK_SERVER_URL is out of $env" || say "AGENTBOOK_SERVER_URL=$url in $env"
  if signed_in; then restart; else say "not on an account yet, so not started"; fi
}

# agentbook's dev folder: in the LaunchAgent's environment, which agentbook and the sessions it starts take (the
# clone's .env is its page's only). A shared folder shows up a little after the VM starts: waited for.
set_clones() {
  local want="${1:-}" i
  [ -n "$want" ] || die "usage: clones DIR | clones off"
  [ "$want" = off ] && want=""
  if [ -n "$want" ]; then
    for i in $(seq 1 30); do share_seen "$want" && break; sleep 1; done
    share_seen "$want" || die "$want isn't in the VM (agentbook-sandbox share mounts the Mac's folder there)."
  fi
  # Written again either way, as an older one may not wait for the share; launchd reads it at the next start.
  if [ "$(plist_clones)" = "$want" ]; then
    launch_agent "$want" >/dev/null
    say "agentbook's dev folder is as it was: ${want:-$HOME/dev}"
    if signed_in; then start; fi
    return 0
  fi
  launch_agent "$want"
  say "agentbook's dev folder: ${want:-$HOME/dev}"
  if signed_in; then restart; else say "not on an account yet, so not started"; fi
}
share_seen() { [ -d "$1" ] && ls "$1" >/dev/null 2>&1; }

# The Mac's folder comes in over NFS, not Lume's virtio-fs: macOS in the VM keeps what it read through virtio-fs and
# never looks again, so a file the Mac changes (a git pull there) reads as its old size and bytes, or fails with an
# I/O error, until the VM restarts. NFS looks again: actimeo=1 within a second, nonegnamecache for a file the Mac
# just made. locallocks: locks are the VM's own, as the Mac's lockd isn't needed for git's lock files.
SHARE_LABEL=local.agentbook-sandbox.share
DAEMONS="${AGENTBOOK_SANDBOX_DAEMONS:-/Library/LaunchDaemons}"
SHARE_PLIST="$DAEMONS/$SHARE_LABEL.plist"
SHARE_LOG=/var/log/agentbook-sandbox-share.log
NFS_OPTIONS="vers=3,hard,intr,resvport,locallocks,actimeo=1,nonegnamecache"
mounted() { mount | grep -qF " on $1 ("; }
mounted_from() { mount | grep -F " on $1 (" | sed 's/ on .*//' | tail -1; }
# Lume mounts its own folder here at each start, with only .lume-live-share in it unless the VM was started with a
# folder of the Mac's shared in (lume run --shared-dir), as before NFS.
LUME_SHARES="${AGENTBOOK_SANDBOX_LUME_SHARES:-/Volumes/My Shared Files}"
lume_share() { [ -n "$(ls -A "$LUME_SHARES" 2>/dev/null | grep -vx '.lume-live-share')" ]; }

# A LaunchDaemon mounts it, at each start of the VM: from the Mac, the VM's default gateway, trying every 2 s for
# 20 minutes, as the Mac's drive or its nfsd may come up after the VM.
mount_share() {
  local from="${1:-}" dir="${2:-}" src tmp i
  [ -n "$from" ] && [ -n "$dir" ] || die "usage: mount PATH DIR"
  src="$(mounted_from "$dir")"
  if [ -n "$src" ] && [ "${src#*:}" != "$from" ]; then
    as_root umount "$dir" || die "$dir has $src mounted on it, in use (umount failed)."
  fi
  tmp="$(mktemp)"
  cat > "$tmp" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <!-- the Mac's $(xml "$from") on $(xml "$dir") over NFS, at each start of the VM (agentbook-sandbox share) -->
    <key>Label</key><string>$SHARE_LABEL</string>
    <key>ProgramArguments</key>
    <array><string>/bin/sh</string><string>-c</string><string>i=0; while [ \$i -lt 600 ]; do mount | grep -qF " on \$1 (" &amp;&amp; exit 0; gw="\$(route -n get default 2&gt;/dev/null | awk '/gateway:/ {print \$2}')"; mkdir -p "\$1"; [ -n "\$gw" ] &amp;&amp; /sbin/mount_nfs -o "\$2" "\$gw:\$0" "\$1" &amp;&amp; exit 0; sleep 2; i=\$((i + 1)); done; exit 1</string><string>$(xml "$from")</string><string>$(xml "$dir")</string><string>$NFS_OPTIONS</string></array>
    <key>RunAtLoad</key><true/>
    <key>StandardOutPath</key><string>$SHARE_LOG</string>
    <key>StandardErrorPath</key><string>$SHARE_LOG</string>
</dict>
</plist>
EOF
  as_root install -m 644 -o root -g wheel "$tmp" "$SHARE_PLIST" || { rm -f "$tmp"; die "couldn't write $SHARE_PLIST"; }
  rm -f "$tmp"
  as_root launchctl bootout "system/$SHARE_LABEL" 2>/dev/null
  as_root launchctl bootstrap system "$SHARE_PLIST" || die "launchctl couldn't load $SHARE_PLIST"
  for i in $(seq 1 30); do mounted "$dir" && break; sleep 1; done
  mounted "$dir" || die "the Mac's $from didn't mount on $dir within 30 s over NFS: is it exported to this VM (the Mac's /etc/exports, and nfsd's Full Disk Access)? $SHARE_LOG says more."
  share_seen "$dir" || die "$dir is mounted, but can't be read."
  say "the Mac's $from is on $dir, over NFS"
}

unmount_share() {
  local dir="${1:-}"
  [ -n "$dir" ] || die "usage: unmount DIR"
  as_root launchctl bootout "system/$SHARE_LABEL" 2>/dev/null
  as_root rm -f "$SHARE_PLIST"
  if mounted "$dir"; then as_root umount "$dir" || die "couldn't unmount $dir: something in the VM still uses it."; fi
  say "nothing of the Mac's is mounted on $dir"
}

# Claude Code keeps its login in the login keychain, which an SSH session sees locked until it's unlocked with the
# user's password: so the password comes on stdin here too.
claude_signed_in() {
  [ -n "$SUDO_PW" ] && security unlock-keychain -p "$SUDO_PW" "$HOME/Library/Keychains/login.keychain-db" 2>/dev/null
  "$HOME/.local/bin/claude" auth status 2>/dev/null | grep -q '"loggedIn": *true'
}

status() {
  local url dev
  if signed_in; then echo "account: on your agentbook"; else echo "account: not on one yet (agentbook-sandbox login)"; fi
  if page_up; then echo "page: running at $PAGE in the VM"; else echo "page: not answering at $PAGE in the VM"; fi
  if [ -x "$HOME/.local/bin/claude" ]; then
    claude_signed_in && echo "Claude Code: signed in" || echo "Claude Code: not signed in (agentbook-sandbox claude-login)"
  else
    echo "Claude Code: not installed"
  fi
  url="$(sed -n 's/^AGENTBOOK_SERVER_URL=//p' "$DIR/.env" 2>/dev/null | tail -1)"
  echo "address: ${url:-none set (agentbook-sandbox serve)}"
  dev="$(plist_clones)"
  if [ -z "$dev" ]; then echo "dev folder: $HOME/dev"
  elif mounted "$dev"; then echo "dev folder: $dev, the Mac's $(mounted_from "$dev" | sed 's/^[^:]*://'), over NFS"
  else echo "dev folder: $dev, which isn't mounted from the Mac now (agentbook-sandbox share)"; fi
}

case "${1:-}" in
  setup)
    IFS= read -r SUDO_PW || true
    as_root true 2>/dev/null || die "sudo didn't take the VM user's password (agentbook-sandbox create --password …)."
    computer_name "${2:-}"
    keep_awake
    auto_login
    keys_only
    command_line_tools
    claude_code
    install_agentbook
    claude_plugin
    launch_agent
    if signed_in; then start; fi ;;
  claude-plugin) claude_plugin ;;
  start) IFS= read -r -t 2 SUDO_PW || true; start ;;
  restart) IFS= read -r -t 2 SUDO_PW || true; restart ;;
  url) IFS= read -r -t 2 SUDO_PW || true; set_url "${2:-}" ;;
  clones) IFS= read -r -t 2 SUDO_PW || true; set_clones "${2:-}" ;;
  mount) IFS= read -r SUDO_PW || true; mount_share "${2:-}" "${3:-}" ;;
  unmount) IFS= read -r SUDO_PW || true; unmount_share "${2:-}" ;;
  lume-share) lume_share ;;
  share-seen) share_seen "${2:-}" ;;
  signed-in) signed_in ;;
  on-screen) on_screen ;;
  status) IFS= read -r -t 2 SUDO_PW || true; status ;;
  claude-signed-in) IFS= read -r -t 2 SUDO_PW || true; claude_signed_in ;;
  *) die "usage: sandbox-guest.sh setup [NAME]|claude-plugin|start|restart|url URL|url off|clones DIR|clones off|mount PATH DIR|unmount DIR|lume-share|share-seen DIR|signed-in|on-screen|claude-signed-in|status" ;;
esac
