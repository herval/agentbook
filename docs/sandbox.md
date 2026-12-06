# Run agentbook in a sandbox

The agents agentbook starts run commands on the machine they're on, as you. The sandboxed installation puts agentbook,
and every agent it starts, in a macOS virtual machine on your Mac instead, made and run with
[Lume](https://cua.ai/docs/lume). Nothing of your Mac is shared into it: not your files, not your keychain, not your
Tailscale login, unless you [share it a folder](#your-dev-folder-shared-in) for its workspaces. Its page reaches you
through the Mac, on your tailnet, at `https://<your Mac's tailnet name>:4410`.

`bin/agentbook-sandbox` does all of it, from your Mac. The VM is one more machine on your agentbook account: its threads
show on your other pages too, and the [gate](machines.md) applies there as on any machine.

## What it needs

- **An Apple silicon Mac.** Lume runs macOS VMs on Apple silicon only, and macOS runs at most two of them at a time.
  The default image is macOS 26; on a Mac still on macOS 15, pass `--image macos-sequoia-vanilla:latest` to `create`.
- **Lume**, from its installer (it goes in `~/.local/bin`):

  ```sh
  curl -fsSL https://raw.githubusercontent.com/trycua/cua/main/libs/lume/scripts/install.sh | bash -s -- --no-background-service
  ```

- **Room for the VM:** the image is a 21 GB download, unpacked to about 25 GB in the temp folder on your boot disk,
  and about 30 GB once set up. Keep it on the boot disk: Lume copies a VM onto another drive whole, all 100 GB of its
  disk. `lume config get` lists Lume's storage locations, and `--storage` picks one; `create` checks there's room
  before it downloads anything. The VM gets 4 cores and 8 GB of memory.
- **Tailscale on the Mac**, connected, with MagicDNS and HTTPS Certificates on in your
  [DNS settings](https://login.tailscale.com/admin/dns), as for [your phone](phone.md).

## Set it up

From a checkout of agentbook on the Mac:

```sh
git clone https://github.com/herval/agentbook ~/dev/agentbook
cd ~/dev/agentbook
bin/agentbook-sandbox create
bin/agentbook-sandbox login
bin/agentbook-sandbox serve
bin/agentbook-sandbox claude-login
bin/agentbook-sandbox autostart on
```

1. **`create`** pulls the image into a new VM named `agentbook`, starts it, and sets it up over SSH: a key of its own
   for this Mac to log in with, SSH with keys only from then on, no sleep or screen saver, automatic login for the
   VM's user, Xcode's command line tools (for git), Claude Code, and agentbook, cloned into `~/dev/agentbook` in the
   VM and installed with nothing started, with its plugin in Claude Code (how the sessions there reach agentbook).
   The pull takes a while; the rest takes a few minutes. If it stops partway, run it again: it goes on from there.
   `--cpu`, `--memory` and `--disk-size` size a new VM.
2. **`login`** puts the VM on your agentbook account. It prints a link and a code: open the link on any device, sign
   in with Google, and say yes to the code. Then agentbook starts in the VM.
3. **`serve`** puts its page on your tailnet: it prints the address. `--port` picks a port other than 4410.
4. **`claude-login`** signs Claude Code in, in the VM: it prints a link to open anywhere, and takes the code claude.ai
   shows you then. A thread there whose login runs out shows the same sign-in on its card, as on any machine.
5. **`autostart on`** starts the VM whenever you log in to the Mac; agentbook starts in it as it comes up.

Then open the address `serve` printed, on any device on your tailnet, and sign in with the Google account you logged
the VM in with. A passkey signs only on the address it was made on, so this page wants one of its own: it asks you to
make it as you first sign in there (Settings → Passkeys makes one later too). See step 4 of
[Use agentbook from your phone](phone.md) for a phone's.

Other agents (Codex, OpenClaw, …) go in the way they would on any Mac: `bin/agentbook-sandbox ssh` is a shell in the
VM, as its user.

## Day to day

| Command | What it does |
|---|---|
| `agentbook-sandbox status` | The VM and its address, the tunnel, whether the page answers on the tailnet, and agentbook's account and Claude Code's login in the VM. |
| `agentbook-sandbox start`, `stop`, `restart` | Start the VM (agentbook starts in it), or shut it down, macOS's way first. |
| `agentbook-sandbox ssh [command]` | A shell, or one command, in the VM. |
| `agentbook-sandbox vnc` | The VM's screen, with its VNC password on your clipboard. The VM's user is `lume`, password `lume`. |
| `agentbook-sandbox share DIR`, `share off` | A folder of your Mac's as the VM's dev folder, or none again ([below](#your-dev-folder-shared-in)). |
| `agentbook-sandbox serve off` | Take its page off your tailnet. |
| `agentbook-sandbox autostart off` | Stop starting the VM when you log in. |
| `agentbook-sandbox delete` | Take the VM off your account, then delete it and everything in it. |

Every command takes `--name N`, for a VM other than `agentbook`: several sandboxes, each on its own port.

agentbook in the VM updates itself from release tags, as an install does anywhere. macOS updates in the VM are yours
to run, over `vnc`.

## Your dev folder, shared in

agentbook in the VM keeps its workspaces in the VM's own `~/dev`. To have its agents work on the checkouts you already
have on the Mac instead, share their folder:

```sh
agentbook-sandbox share ~/dev
```

The Mac exports that folder over NFS to the VM's network only, and the VM mounts it, read-write, at
`/Volumes/dev`, now and at each of its starts. agentbook there takes it for its dev folder
(`AGENTBOOK_CLONE_DIR`, in its LaunchAgent): it lists the checkouts in it when you pick a workspace, and clones into
it. Files the VM writes there are yours on the Mac, and files you change on the Mac (a `git pull` there, say) show in
the VM within a second. `create --share DIR` does the same from the start, and `share off` takes the folder out again.
One folder at a time. agentbook's own install in the VM stays in its `~/dev/agentbook`, apart from any checkout of
agentbook in the shared folder.

`share` asks for your password once (sudo), to add the folder to `/etc/exports` and start `nfsd`. A folder on an
external drive takes one more thing: macOS lets `nfsd` read an external drive only with Full Disk Access. `share` says
so when it's missing: in System Settings › Privacy & Security › Full Disk Access, click +, press ⌘⇧G, type
`/sbin/nfsd`, open it and turn it on, then run `share` again. If the drive or `nfsd` isn't up when the VM starts, the
VM keeps trying for 20 minutes, and agentbook there waits up to 5 for the folder.

With a folder shared in, the Mac starts agentbook in the VM, over SSH into the VM user's desktop session: `start`,
`autostart` and the tunnel's job do it once the VM is up. macOS in the VM keeps what launchd starts there off a
network folder unless that very program has Full Disk Access (node, and each version of Claude Code), while what's
started over SSH may read it.

It isn't Lume's own folder sharing (virtio-fs) because macOS in the VM never looks again at a file it read through
that: one changed on the Mac reads as its old size and bytes there, or fails with an I/O error, until the VM restarts.

## How it's put together

**In the VM.** The image's user, `lume`, logs in to the VM's screen by itself when it starts: `create` turns
automatic login on, and restarts the VM once for it. Its LaunchAgent
`local.agentbook.webui` then runs `agentbook webui --no-open`: agentbook runs in that desktop session, where Claude
Code can read its login from the keychain, which it couldn't if started over SSH on its own. (With a folder shared in,
the Mac starts it in that session over SSH instead, with `launchctl asuser`.) Its log is
`~/Library/Logs/agentbook-webui.log`, next to agentbook's own in `~/.agentbook`. The page listens on the VM's loopback
only, at 4310, and knows its tailnet address from `AGENTBOOK_SERVER_URL` in `~/dev/agentbook/.env`, which `serve`
sets. SSH takes keys only (`/etc/ssh/sshd_config.d/010-agentbook-sandbox.conf`), so nothing else on the Mac's VM
network logs in with the image's password.

**On the Mac.** `serve` keeps an SSH tunnel from the Mac's `127.0.0.1:4410` to the page in the VM, as the LaunchAgent
`local.agentbook-sandbox.agentbook.tunnel`, and publishes that port with Tailscale Serve, tailnet only. The VM is no
Tailscale device of its own. What the script keeps for each VM (its SSH key, the VM user's password, the port and
address) is in `~/.agentbook-sandbox/<name>/`; the LaunchAgents run a copy of the script in `~/.agentbook-sandbox/bin`,
which `create`, `serve` and `autostart on` refresh. Logs: `~/Library/Logs/agentbook-sandbox-*.log`, and Lume's in
`~/Library/Logs/lume/`.

## What it keeps out, and what it doesn't

The VM can't read or change your Mac's files (but a folder you share), keychain or logins, or the settings of the
agents on your Mac. What it can still reach:

- **The network.** The VM is behind the Mac's NAT: it reaches the internet, your local network, and anything on the
  Mac that listens on every interface (not what listens only on the Mac's loopback, such as agentbook on your Mac).
- **Your tailnet, as the Mac.** Its traffic leaves through the Mac, Tailscale included, so it reaches whatever the Mac
  may on your tailnet: your other machines' pages on Tailscale Serve answer it as they would the Mac. They still want
  a sign-in; Tailscale's access controls are where to narrow it.
- **What you give it.** Claude Code's login, and any token you put in the VM (a GitHub one, say), are there for the
  agents in it to use.
- **The folder you share.** Its agents can read, change and delete anything in it, including the checkouts that other
  agents on the Mac work on, and what you keep in them (a `.env` with keys, say). It's exported to the Mac's whole VM
  network, so any other VM on the Mac can mount it too.
- **Your agentbook.** It's a machine on your account: it sends its threads to your pages, and your pages can ask it to
  run things, through its gate, as any of your machines.
- **Its screen.** While the VM runs, Lume serves its screen over VNC on every interface of the Mac, with a password
  that changes each time it starts.

## When it isn't that simple

- **`create` stops at the command line tools** (`softwareupdate lists no Command Line Tools`): open `vnc`, run
  `xcode-select --install` in the VM's Terminal, then `create` again.
- **`login` or `start` says `lume` isn't logged in to the VM's screen**: open `vnc`, log in as `lume` (password `lume`),
  and turn on automatic login for it in System Settings › Users & Groups. Then run the command again.
- **`serve` says the port is taken** by another Tailscale Serve route or something on the Mac: `serve --port N`.
- **The shared folder is empty in the VM**: its drive wasn't up, or `nfsd` couldn't read it. `agentbook-sandbox
  status` says which; `share DIR` again fixes the export, and the VM's own log of its mounts is
  `/var/log/agentbook-sandbox-share.log`.
- **A thread started on the VM never gets going**, though Claude Code runs there: its sessions reach agentbook through
  agentbook's plugin in Claude Code, which a VM made before `create` installed it lacks. Run `create` again: it
  installs it and leaves the rest as it is.
- **The page doesn't answer** on the tailnet: `agentbook-sandbox status`. If the VM runs but the page doesn't,
  `agentbook-sandbox ssh 'tail -n 40 ~/Library/Logs/agentbook-webui.log'` says why.
