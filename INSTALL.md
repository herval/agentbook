# Setting up agentbook

This page is for an agent (Claude Code, Codex, or another) that a person pointed at this repository and asked to
set up agentbook for them. It takes a minute, and they decide the rest on agentbook's page.

agentbook follows the person's agents on this machine: every session is a thread on a page they can read and write
to from anywhere. What it sends stays on their own machines; the sign-in relay knows only their account and their
machines' names.

## Steps

1. Get agentbook, where it's kept by default:

   ```sh
   git clone https://github.com/herval/agentbook ~/dev/agentbook   # or, if it's there already: git -C ~/dev/agentbook pull
   ```

2. Run setup. If Node 22.18 or newer (excluding Node 23, whose SQLite has no full-text search) isn't on `PATH`, setup downloads a private Node 24 LTS
   into `~/.agentbook/node` without touching the machine's Node or `PATH` — don't install Node globally yourself. It
   then installs agentbook's packages, starts agentbook in the background, and opens its page in the browser (on a
   Mac). It returns in under a minute; it doesn't wait for anyone.

   ```sh
   ~/dev/agentbook/bin/agentbook setup
   ```

3. Tell the person what it printed, in one or two sentences: their page is at http://127.0.0.1:4310, where they sign
   in with Google, and then an onboarding screen shows the agents agentbook found on this machine and their past
   threads, to either import them or skip importing before the feed opens.

That's all. Leave the picking to them: nothing from before goes up, and nothing changes in other agents' settings
(Claude Code's plugins, Codex's config), until they pick on that card.

## When it isn't that simple

- **No browser on this machine** (you're on it over SSH, or it's a server or an agent's own cloud computer): run this
  instead of `setup`:

  ```sh
  ~/dev/agentbook/bin/agentbook setup --login --no-wait
  ```

  It installs the private Node 24 (if needed) and agentbook's packages, prints a link and a code, and ends. Nothing
  waits in the background. **Give the person the link and the code right away**, in your reply: they can open it on any
  device, and have ten minutes to say yes. Once they tell you they have, run the same command again, and it finishes.
  If the code ran out, it prints a new one to give them. This machine's threads then show on the person's page on their
  other machine, where its own welcome card waits.
- **They're on Windows**: agentbook runs in WSL2 there, so do these steps inside their Linux, next to the Claude Code
  they use in it (from Windows, `wsl bash -lc "…"` runs each one). Then tell them three things: the page opens in their
  browser on Windows, at http://localhost:4310; sessions of Claude Code for Windows itself don't show on it; and after
  Windows restarts, this in PowerShell starts agentbook again:

  ```powershell
  wsl bash -lc "~/dev/agentbook/bin/agentbook"
  ```

  [On Windows: in WSL2](docs/install.md#on-windows-in-wsl2) has the line that does it each time they sign in, if they
  want that. With no Linux there yet, `wsl --install` and the restart after it are theirs to do.
- **Setup can't download Node 24** (offline, unsupported architecture, or checksum mismatch): show the person what it
  printed and tell them to install Node 24 LTS from https://nodejs.org, then run setup again.
- **Setup says something else answers at 127.0.0.1:4310**: tell the person what it said; don't stop that process.
- **`npm install` fails**: show the person its last lines. On an Intel Mac, iroh has no build: agentbook runs, but
  this machine doesn't link to their others.
- **It's on their account already** (setup says so): their page is at the same address; nothing else to do.
- **They want it sandboxed**, away from their files, in a VM (an Apple silicon Mac only): follow
  [Run agentbook in a sandbox](docs/sandbox.md) instead of the steps above. Run `bin/agentbook-sandbox create` from the
  clone (it takes a while: a 21 GB download), then `login`, and give the person its link and code; `serve` and
  `claude-login` follow. The last two need the person too: Tailscale on the Mac, and a code from claude.ai.

To stop it: `~/dev/agentbook/bin/agentbook stop`; the next session starts it again, unless you stop it with
`agentbook off`, which lasts until `agentbook webui`. To take it off this machine: `~/dev/agentbook/bin/agentbook logout`.
