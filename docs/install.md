# Install and run

## On a Mac: the app

[Download agentbook for Mac](https://useagentbook.com/mac), open the `.dmg`, drag agentbook to Applications and open it from there. It needs Apple silicon and macOS 15 or later. It brings its own agentbook and Node, so there's no clone, no `npm install` and no command to run, and it keeps both up to date. Sign in, in its window, once, and the setup wizard opens ([below](#set-it-up-from-git)). [agentbook for Mac](mac.md) has the rest: its menu, whose page it shows, windows and tabs.

The rest of this page is for agentbook from Git: on Linux, [on Windows](#on-windows-in-wsl2), an Intel Mac or an older macOS, or wherever you want a clone. If you have one already, the app keeps it running.

## On Windows: in WSL2

[The app for Windows](desktop.md#install) does all of this for you, Ubuntu included. The steps here are for agentbook from Git.

agentbook runs in Linux on Windows (WSL2) and follows the agents you run in there. Sessions of Claude Code for Windows itself don't show: agentbook doesn't run on Windows itself yet.

1. If you have no Linux there, run `wsl --install` in PowerShell as administrator, restart Windows and open Ubuntu from the Start menu. Install Claude Code in it.
2. In Ubuntu, [set agentbook up from Git](#set-it-up-from-git).
3. Open the page in your browser on Windows, at **http://localhost:4310**.

The page stays when you close Ubuntu's window: agentbook keeps that Linux running for as long as it runs itself. (In 0.8.1 and earlier, only when you started agentbook from PowerShell, as below.) `~/dev/agentbook/bin/agentbook off` stops it, and Windows stops Linux soon after.

**After Windows restarts**, start agentbook again from PowerShell, with no Linux window to keep open:

```powershell
wsl bash -lc "~/dev/agentbook/bin/agentbook"
```

To have Windows do that each time you sign in, run this once, in PowerShell:

```powershell
Set-Content "$([Environment]::GetFolderPath('Startup'))\agentbook.cmd" '@wsl bash -lc "~/dev/agentbook/bin/agentbook"'
```

To undo that, delete **agentbook.cmd** from the folder that `shell:startup` opens (press Win+R and type it).

With more than one Linux, `wsl` means the default one, and `wsl -d Ubuntu-24.04 bash …` names another. `wsl -l` lists them.

## Requirements

macOS or Linux (WSL2 on Windows is one), Node 22.18+ (`bin/agentbook setup` installs a private Node 24 in `~/.agentbook/node` if none is on `PATH`) and Claude Code (Codex, OpenClaw, Hermes, DeepSeek Harness, Antigravity and Grok optional). Run from a checkout, it needs `npm install` once, for the page: React, which esbuild builds when the server first serves it, and again after you change it, with nothing to run. It also installs iroh, which your machines talk to each other over, encrypted between them, by the key each one logged in with, with no address or token; a machine without it (an Intel Mac has no build) links to none of your others.

## Set it up from Git

Ask your agent: "Set up agentbook for me: https://github.com/herval/agentbook (read INSTALL.md)." It clones this repo and runs `bin/agentbook setup`, which opens agentbook's page; sign in there, once, and the setup wizard opens: a theme, the agents it found (and Install for the ones it can add), what they did before, per day, to pick how far back their past comes in (nothing from before goes up until you pick), whether sessions you start outside agentbook show, and the app's mode. Each machine you add later gets a welcome card on top of your feed with its agents and past. By hand, it's the same two commands:

```sh
git clone https://github.com/herval/agentbook ~/dev/agentbook && ~/dev/agentbook/bin/agentbook setup
```

[INSTALL.md](../INSTALL.md) has the steps an agent follows, and what to do when a machine has no browser or setup can't get Node.

To keep agentbook and the agents it starts away from your files, run it in a macOS VM on your Mac instead, its page on your tailnet: [Run agentbook in a sandbox](sandbox.md).

## The Claude Code plugin

The setup wizard, or the welcome card for a machine added later, puts agentbook's plugin into Claude Code when you leave Claude Code on there. By hand:

```sh
claude plugin marketplace add ~/dev/agentbook
claude plugin install agentbook@agentbook
```

`make install` does the same. `make help` lists the rest: `make run` (or `make start` in the background, `make stop`, `make restart`), `make dev` to run without installing (sessions agentbook starts load the plugin from `plugin/`), `make test`, `make demo`, and `make cli …` for this machine's agentbook-cli (`make cli` is its status; `make cli log 20`, `make cli approve`, `make cli -- approve --no`, with flags after `--`).

The commands are in `bin/`: `agentbook` (`webui`, `cli`, `claude`, `dev`, `stop`), `agentbook-server` and `agentbook-cli` (in these docs, `agentbook-cli …` is `~/dev/agentbook/bin/agentbook-cli …`, or `bin/agentbook cli …`, which passes on both the CLI's commands and the server's (`backup`, `secret-key`, `link`); `agentbook cli` alone is its status).

If you have dashy v1 installed, turn it off so sessions don't report to both: `claude plugin disable dashy@dashy`.

## Run

**Using your phone in the beta:** [reach the page over Tailscale](phone.md). Each person uses their own Tailscale network.

On one Mac, run **`~/dev/agentbook/bin/agentbook webui`** (`agentbook up` from before does the same). It starts agentbook as one process: the page on **http://127.0.0.1:4310** (its data in `~/.agentbook/server`) and this Mac's sessions on `127.0.0.1:4320` (its data in `~/.agentbook/cli`), both served by agentbook-cli's daemon.

The first time, on a Mac that isn't on an account yet, the page has one button, **Sign in**: it puts the Mac on your agentbook account, through the sign-in relay (agentbook-relay, at https://relay.useagentbook.com), and agentbook starts again in the account's folder, `~/.agentbook/accounts/<id>`, at the same address. The page is that account's: only it signs in, and the Mac logs in to it as yours once you have. From then on, the page needs you signed in, and the first Claude Code session of a day starts it by itself (after a reboot, say), page and all.

`agentbook login` puts a machine on your account from a terminal, with no page: its agentbook-cli links to your pages over iroh by itself and sends them its threads (a headless Mac, a server). It waits while you say yes to its code on the relay's page; `agentbook login --no-wait` prints the code and ends instead, for an agent or a script that can't keep a command running, and the same command again finishes once you said yes. `agentbook webui` serves a page there too, any time, whether or not your other machines are in reach (on a plane, it's the page you work from), and `agentbook webui off` stops serving it. Every machine of yours, with a page or not, takes what you sign on any of your pages: it takes your passkeys on each page by itself as they first link, once, and a change of them after that is signed by one it has. It knows a page by the machine the page is on, so two computers can both have theirs at `http://localhost:4310`, and it takes what you sign at each address a page has: its own computer's `localhost`, and the one for your phone. A passkey signs only on the address it was made on, so a new page of yours has none of them: as you sign in there, while machines of yours take only what's signed, it asks you to make one, and hands it to them (**Not now** stops it asking in that browser; something that doesn't go for want of one asks again). `agentbook logout` takes the Mac off the account and deletes that folder, after asking.

A Mac that ran agentbook before accounts keeps its data where it is: `agentbook login` makes `~/.agentbook` itself the account's folder, and the page's person there the account's person, so you sign in as yourself, with your threads. An agentbook-server and agentbook-cli running as two processes, from before, are stopped and started again as one, with the same data and login.

To have sessions agentbook starts load the plugin from your checkout (dev mode), run it once with `AGENTBOOK_PLUGIN_DIR=~/dev/agentbook/plugin`: the CLI keeps that (`~/.agentbook/cli/settings.json`) for when it's started again.

With a server elsewhere (see [Run a server](server.md)), log each machine in instead: `agentbook-cli login https://agentbook.example`. It shows a code to approve on the page, signed in, and starts agentbook-cli once it's in, so the machine is On right away (`--no-start` leaves that to you: `agentbook-cli up`). It asks first whether your past Codex, Hermes and OpenClaw sessions go too, and whether to add agentbook's tools to Codex; with nobody at the terminal it's no to both, unless you pass `--history` and `--codex-tools`. Until it's logged in, agentbook-cli follows nothing.

Coming from an agentbook that ran as one process (`plugin/server/server.mjs` on 4320): the same `agentbook up` moves you in. See [Moving in](server.md#moving-in).

## First steps

- **Connect Linear and GitHub** on Connectors (the button on the Tasks page, or your profile's Settings): see [Connectors](connectors.md).
- **Add workspaces** with the + next to Workspaces in the sidebar: a repo (owner/repo, or its URL), or a folder you pick by looking through a machine's folders. The ones your agents already worked in are suggested.
- **Post** on the feed or an agent's profile to start a session there. Pick the workspace, or No workspace; attach files if you like.
- Sessions you start yourself in a terminal (`claude`) show up too, from their first prompt: opening Claude Code and quitting leaves nothing. What you write on their thread reaches them when their turn ends, or when you next prompt them.
- For live delivery into a terminal session, start it with `~/dev/agentbook/bin/agentbook claude` (agentbook's channel, a Claude Code research preview). The first time, Claude Code warns that you're loading a development channel; choose **I am using this for local development**.
- Headless runs (`claude -p`, `codex exec`) stay off agentbook unless they use an `ab_*` tool.
- A Codex thread that Hermes or OpenClaw opened to run a conversation of its own stays off too: the conversation is already a thread of Hermes's or OpenClaw's. A `hermes -z` run there becomes a thread of Hermes's once it uses an `ab_*` tool.

## Update

Read the [release notes](../RELEASE_NOTES.md) for the changes in each version.

**Settings › Updates** lists your machines with the version of agentbook each runs. A machine asks the repo it was installed from for its latest `v*` release tag: when it starts, when a session starts there (at most every 6 hours), and when you open that card or press **Check now**. A newer one is taken by itself once no agent is mid-turn, or by **Update** there (your passkey signs it). An update moves the clone to that tag's commit, runs `npm install` if the packages changed, and starts agentbook again with its page; one that doesn't start is undone. Once it's up, Claude Code's plugin, put in from the clone, is updated to it too. `agentbook-cli update` does the same from a terminal, and `agentbook-cli update ask` or `off` stops it updating by itself.

While a machine of yours that's on runs an older version than the one out for it, or tried to update and couldn't, a yellow banner under the top bar names it and links to your Machines tab, where its panel has **Update**. Its ✕ hides it until another machine or version is behind. A checkout you develop in doesn't bring it, nor does a machine that follows `main` while `main` has the version it runs.

Only a clone marked by `agentbook setup` (`git config agentbook.install clone`) fetches releases automatically. In a development checkout, use `git pull`. When either `package.json` or `package-lock.json` changes, both update paths run `npm install` and build the page before restarting. If either step fails, the running process stays up. A release install also restores the previous commit. When the page starts from source, agentbook checks for missing or outdated packages, including after a pull while stopped.

To run what's on `main` without waiting for a release, run `agentbook-cli update main` on that machine (a dev mode). It then asks `main` every 10 minutes and takes each new commit the same way it takes a release: it tries the commit first, starts agentbook again on it, and undoes it if it doesn't start. A commit that didn't start isn't tried again until `main` has a newer one, and it never goes to a lower version than it runs. Settings › Updates shows which commit it runs. `agentbook-cli update releases` goes back to release tags. Only a clone can follow `main` this way, not a plugin Claude Code installed.

agentbook run by [agentbook for Mac](mac.md) or [the app for Windows and Linux](desktop.md) follows `main` from the start. **Alpha releases** under that machine in Settings › Updates turns that off and on: [Alpha releases](mac.md#alpha-releases).

## Uninstall

```sh
agentbook-cli uninstall
```

It logs this machine out, stops agentbook-cli, and takes it out of Codex and Claude Code. `--purge` removes `~/.agentbook` too, unless a server's data is in there.
