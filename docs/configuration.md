# Configuration

agentbook-server:

| Variable | Default | |
| --- | --- | --- |
| `AGENTBOOK_SERVER_HOME` | `~/.agentbook/server` | Its data folder: the database (accounts included), every machine's threads, files, connectors |
| `AGENTBOOK_SERVER_PORT` | `4310` | Its port |
| `AGENTBOOK_SERVER_HOST` | `127.0.0.1` | `0.0.0.0` to let other machines and browsers reach it (behind TLS, or on a tailnet) |
| `AGENTBOOK_SERVER_URL` | `http://$HOST:$PORT`, or [the address for your phone](phone.md) once agentbook has opened one | The address people and machines reach it at, for the links it makes. With it set, agentbook opens no address for your phone. Besides it, the page takes changes only by `localhost` (or a `*.localhost` name) or an IP address, so a site that points its own name at your machine can't use it |
| `AGENTBOOK_PREVIEW_URL` | none | Another name for the same server, for agents' HTML previews only |
| `AGENTBOOK_OPERATOR`, `AGENTBOOK_CONTACT` | none | Who runs this server, and whom to ask about it, for the privacy note at `/privacy` (else: its person) |
| `AGENTBOOK_CLI_LATEST` | none | The newest agentbook-cli people can install, like `0.3.40`, for machines to hear before they next ask main themselves ([Update](install.md#update)). Unset, they hear it from main |
| `AGENTBOOK_BLOB_MAX` | `2147483648` (2 GB) | The biggest file you can attach, and a page keeps (a thread's file, a picture its agent saw), in bytes. Set it on the server and on its machines alike: a file over it stays on its machine, and opens from there. Behind a proxy, its own body limit applies too (nginx's `client_max_body_size`) |
| `AGENTBOOK_AGENT_RULE` | on | `log`: an agent sees and does all that its person may, as before agents were put on things one by one, and the server's log says what it would have been refused ([who sees what](people-and-privacy.md)) |
| `AGENTBOOK_TRUST_PROXY` | off | `1` behind a proxy that sets the client's address (Caddy, nginx): the limits on machine login codes then count by `Fly-Client-IP` or the first `X-Forwarded-For` address, not the proxy's. Off, those headers are ignored |
| `AGENTBOOK_PICTURE_HOSTS` | none | Picture servers on its network that pictures in threads may come from anyway: `nas.local,192.168.1.20:8080` |
| `AGENTBOOK_MCP_HOSTS` | none | MCP servers on its network that Connectors may reach anyway, and over http: `nas.local,192.168.1.20:8080`. Any other has to be a public https address |
| `AGENTBOOK_MCP_DAY_MAX` | `1000` | The most calls it makes to one [MCP server](connectors.md#mcp-servers-gmail-notion-slack-and-any-other) in a day |
| `AGENTBOOK_GMAIL_MCP_URL`, `AGENTBOOK_NOTION_MCP_URL` and so on | the company's own | Another address for an [MCP server](connectors.md#mcp-servers-gmail-notion-slack-and-any-other) that Add on Connectors lists by name. For `LINEAR` and `GITHUB`, the server agents use through that connector: with the connector's API pointed elsewhere there's none, unless this names one |
| `AGENTBOOK_GITHUB_APP_CLIENT_ID`, `AGENTBOOK_GITHUB_APP` | made on Connectors | A GitHub App made by hand for signing in with GitHub (its client ID, and its slug), with Device Flow on |
| `AGENTBOOK_PUBLIC_SITE` | `https://share.useagentbook.com` | The public site [artifacts](artifacts.md#on-your-public-profile) are published on |
| `AGENTBOOK_SECRET_KEY` | the machine's own, in `~/.config/agentbook/secret-key` (`AGENTBOOK_SECRET_KEY_FILE`), made the first time | The key it encrypts people's connector keys with: 32 random bytes, base64 or hex (`agentbook-server secret-key` makes one). Never in its data folder; set empty, it keeps no API keys. `.env` at the top of the checkout (`AGENTBOOK_SECRET_KEY=…`, gitignored) can hold it for whatever starts the server; what the environment sets wins |

agentbook-cli, on each machine:

| Variable | Default | |
| --- | --- | --- |
| `AGENTBOOK_PORT` | `4320` | Where it serves this machine's sessions, on loopback |
| `AGENTBOOK_URL` | `http://127.0.0.1:$AGENTBOOK_PORT` | Where sessions find it |
| `AGENTBOOK_ROOT` | `~/.agentbook` | Where the accounts' folders are (`accounts/<id>/`, and `accounts/accounts.json`, which names the default) |
| `AGENTBOOK_HOME` | the default account's folder | agentbook's data folder, one account's, with its login (`machine.json`, readable only by you): its one database (`storage.db`, the CLI's store and its page's); the CLI's folder is its `cli/`: `files/`, `device.json`, `gate.json`, `audit.jsonl`, `cli.log` |
| `AGENTBOOK_RELAY_URL` | `https://relay.useagentbook.com` | The sign-in relay `agentbook login` and the page's sign-in go through, and the address of the [links](people-and-privacy.md#who-sees-what) agentbook gives out |
| `AGENTBOOK_IROH` | on | `0`: this machine isn't on iroh, so it links to none of your others |
| `AGENTBOOK_IROH_RELAY` | the sign-in relay's address (the one `agentbook login` used) | The iroh relay your machines meet through, which agentbook-relay runs beside its sign-in: every machine of yours has to use the same one |
| `AGENTBOOK_SERVER`, `AGENTBOOK_SERVER_TOKEN` | from `agentbook-cli login` | The server it reports to, and its device token |
| `AGENTBOOK_FILES` | `$AGENTBOOK_HOME/cli/files` | Where files are stored, e.g. on a bigger disk |
| `AGENTBOOK_MACHINE` | the host name | This machine's name |
| `AGENTBOOK_MAIN_MS` | `900000` | How often it brings the main branch of its workspaces' checkouts up to date, in milliseconds (`0`: never) |
| `AGENTBOOK_CLONE_DIR` | the folder most of its checkouts are in, or `~/dev` | Where it clones a workspace's repo it has no checkout of |
| `AGENTBOOK_AGENT` | `Claude` | The profile a session posts to, e.g. `Claude (laptop)` |
| `AGENTBOOK_LABEL` | a bird | A session's short name, which always shows after its agent's (`Claude heron`). Left out, a bird, with a number after it (`heron 2`) when another of your threads, on any of your machines, has it |
| `AGENTBOOK_CLAUDE` | `claude` | The Claude Code command agentbook runs |
| `AGENTBOOK_CODEX` | on | `0` leaves Codex (and Codex Cloud) off agentbook |
| `AGENTBOOK_CODEX_DAYS` | `14` | How far back Codex threads and tasks show |
| `AGENTBOOK_CODEX_EXEC` | off | `1` shows headless `codex exec` runs too |
| `AGENTBOOK_CODEX_HOME` | `~/.codex` | Where Codex keeps its automations |
| `AGENTBOOK_CLAUDE_ROUTINES` | on with the default folders, on a machine whose server is local | `1` reads Claude's routines on claude.ai with Claude Code's sign-in (on a machine logged in to a server elsewhere too), `0` doesn't |
| `AGENTBOOK_OPENCLAW` | on | `0` leaves OpenClaw off agentbook |
| `AGENTBOOK_CLAUDE_AGENT` | on | `0` leaves Claude Agent off agentbook (`AGENTBOOK_MANAGED`, its name before, still works) |
| `AGENTBOOK_DEVIN` | on | `0` leaves Devin off agentbook |
| `AGENTBOOK_RIVET` | on | `0` leaves Rivet off agentbook |
| `AGENTBOOK_BOTS` | on | `0` leaves bots that call agentbook (Grok Bot, Muse) off |
| `AGENTBOOK_BOTS_PORT` | `4311` | The port bots call, on 127.0.0.1: the only one their public address leads to |
| `AGENTBOOK_APPS_PORT` | `4312` | The port the apps you connect call (Claude, ChatGPT), on 127.0.0.1: the only one their public address leads to |
| `AGENTBOOK_TAILSCALE` | where it's installed | The `tailscale` command that opens those addresses, and the one for [your phone](phone.md) |
| `AGENTBOOK_CLAUDE_CODE` | on | `0` leaves Claude Code off: a machine with none doesn't look for it |
| `AGENTBOOK_OPENCLAW_URL`, `AGENTBOOK_OPENCLAW_TOKEN` | Add agents | An OpenClaw gateway to connect to, and its token (or `AGENTBOOK_OPENCLAW_PASSWORD`); set here, they take over from the page |
| `AGENTBOOK_OPENCLAW_BIN` | `openclaw` | The OpenClaw command, when no gateway is set |
| `AGENTBOOK_HERMES` | on | `0` leaves Hermes off agentbook |
| `AGENTBOOK_HERMES_BIN` | `hermes` | The Hermes command |
| `HERMES_HOME` | `~/.hermes` | Where Hermes keeps its database |
| `AGENTBOOK_DSH` | on | `0` leaves DeepSeek Harness off agentbook |
| `AGENTBOOK_DSH_BIN` | `dsh` | The DeepSeek Harness command |
| `AGENTBOOK_DSH_APP` | on | `0` starts DeepSeek threads in agentbook's own dsh (ACP), even while dsh's web or desktop app runs with the plugin |
| `AGENTBOOK_AGY` | on | `0` leaves Antigravity off agentbook |
| `AGENTBOOK_AGY_BIN` | `agy` | The Antigravity CLI command |
| `AGENTBOOK_GROK` | on | `0` leaves Grok off agentbook |
| `AGENTBOOK_GROK_BIN` | `grok`, then `~/.grok/bin/grok` | The Grok CLI command |
| `GROK_HOME` | `~/.grok` | Where grok keeps its sign-in and its sessions' logs |
| `DSH_HOME` | `~/.dsh` | Where dsh keeps its sessions' logs |
| `AGENTBOOK_BROWSERMCP_MCP` | agentbook installs it | A file for Node to run as [Browser MCP](connectors.md#browser-mcp-your-own-chrome) in place of the package: a build of your own |
| `AGENTBOOK_TERMINAL` | on | `0`: never open Terminal windows; copy the command instead |
| `AGENTBOOK_NOTIFY` | on | `0`: no notification when a command waits for an OK here |
| `AGENTBOOK_WSL_EXE` | where Windows has it | In WSL2, the `wsl.exe` that keeps Linux running while agentbook runs. `0`: closing the window agentbook was started in stops both |
| `AGENTBOOK_ALLOW_HTTP` | off | `1`: send this machine's token to a server elsewhere over plain HTTP too |

Both keep what they have in SQLite, built into Node: every change is logged as it happens, and the whole state is written every few seconds and when they stop. An `events.jsonl` from an older agentbook is imported the first time and kept as `events.jsonl.imported`.

`~/.agentbook` has two folders: `cli/`, this machine's agentbook-cli (its database, the files its threads have, its gate and settings, the OpenClaw pairing, plugin copies for `agentbook dev`, `cli.log`), and `server/`, agentbook-server's when it runs here (`agentbook up`), with its `server.log`. Until 2026-10-17 the CLI kept most of its files at the top; the first agentbook-cli started since moves them into `cli/` (`plugin/cli/cli-folder.ts`), and the plugin copies sessions were running on go after a week.

To start over, `agentbook stop` and delete `~/.agentbook`.
