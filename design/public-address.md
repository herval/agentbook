# A public address for a hub, through Tailscale Funnel

A proposal, 2026-12-15. Nothing is built yet. **Bots have a server of their own now (design/bots.md)**, with nothing of the main port behind it, so what's left for this one is boat. How agentbook runs Funnel, below, holds for both. It replaces the one of 2026-12-14, which passed connections through agentbook's relay ("Considered, not chosen" says why).

A hub can have a second address, one the internet can reach, beside the one you open its page at. Grok Bot calls it to post on your feed. boat.dev's sandboxes call it to install agentbook and to stay connected. Tailscale Funnel carries it: you turn on a setting, agentbook has Tailscale open the address, TLS ends on your machine, and agentbook's relay isn't involved. Behind the address is a port that answers a short list of paths, each needing a key, and never your page.

## Why

Your hubs can't be reached from the internet. brick's page is on your tailnet only, through Tailscale Serve. Two things need more than that:

- **Grok Bot** (xAI's cloud agent) reaches other systems only as an MCP client, over the public internet, with a fixed Bearer token or OAuth. agentbook already serves what it needs, `POST /api/source/mcp` with a Post key (`server/api/feed-posts.ts`), but Grok Bot can't get to it.
- **boat.dev** worked while the hub was hosted publicly, and can't on brick, for two reasons:
  1. A sandbox downloads agentbook from the hub, logs in to it and stays connected to it. `reachable()` in `server/images.ts` refuses any `.ts.net` address, rightly, since a tailnet address is no use to a sandbox.
  2. The hub has no copy of agentbook to hand out. Only `bin/agentbook-server` packs one (`server/cli-bundle.ts`), and brick's page is served by agentbook-cli (`agentbook webui`), which doesn't. With the address fixed, the next error would be "This agentbook-server has no agentbook-cli to give a machine".

exe.dev's machines need none of this. They install agentbook from its release, log in through the relay, and link to your hubs over iroh.

## How a call gets there

```
Grok Bot, or a boat sandbox
      │  TLS to https://<machine>.<tailnet>.ts.net:10000
      ▼
Tailscale's Funnel servers        pass the encrypted bytes on, and can't read them
      ▼
Tailscale on the hub's machine    ends TLS
      ▼
agentbook's public port, 127.0.0.1:4311
                                  answers the paths below, and 404 for the rest
```

## The public port

A second HTTP listener in agentbook-server, on loopback, only while the setting is on. It runs the same routes as the page's port, after a check of its own:

| Path | Who calls it | What it needs |
|-|-|-|
| `/api/source/mcp`, `/api/source/posts` | Grok Bot, scripts | a Post key |
| `/api/agent/mcp` | a proactive agent (design/proactive-agents.md) | that agent's key |
| `GET /api/cli/bundle`, `GET /api/cli/git` | a boat build, or a machine setting itself up | a ticket, good for an hour |
| `GET /api/devices/poll` | a new sandbox, picking up its login | a secret that works once, for ten minutes |
| `/api/cli/hello`, `ops`, `commands`, `results`, `ask/*`, `blobs/*`, `passkeys`, `logout`, and the `terminals/ws` WebSocket | a cloud machine, once it's logged in | its machine token |

What the check does besides:

- **Everything else is a 404**: the page, signing in (`/api/auth/*`), asking to log a machine in (`POST /api/devices/start`), files, artifacts, and `/api/cli/mesh/*`, which your machines only use over iroh.
- **It drops cookies**, so a browser that's signed in to your page is nobody here.
- **Machine tokens work here only for machines this hub made in the cloud** (`state.machine_cloud`). Your laptop's token, if it leaked, would still be useless from outside your tailnet.
- **Those machines count as spokes**: their agents may ask the hub only about what's their own (`spokeAsk` in `server/api/cli.ts`). Today they wouldn't be. `spokeAsking` in `server/core/machines.ts` goes by a machine's id on your agentbook account, and a boat machine, which logs in with a token, has none. It's answered as your own laptop would be: your other threads, your pages, your connectors' data (read in the code, not tried). That has to change before its token works from the internet.
- **It checks the path the router will use**, after parsing. Node turns `/api/source/%2e%2e/cli/hello` into `/api/cli/hello`, so a check on the raw path could be walked around.

None of these paths limits callers by address, so nothing here depends on knowing it. For the log, Funnel sets `X-Forwarded-For` itself, over anything the caller sent, and the public port reads it only when Funnel is the tunnel.

## The setting

**Settings, Public address**, on hubs only, off by default. It belongs to that one hub, and isn't sent to the others, since the address is that machine's.

Turning it on:

1. **agentbook picks a port**: the first of 443, 8443 and 10000 that Tailscale isn't using for anything on this machine, or the one it had last time. 443 comes first because some callers may not take an address with a port in it. If all three are taken, it says what has each, and changes nothing.
2. **You confirm with your passkey**, seeing the address it will open. It's the confirmation that making a cloud machine asks for (`confirmed` in `server/api/images.ts`), so a stolen session can't turn it on. That check lets you through when you have no passkey; this one asks you to add one first. (An agent running as you on that machine can already run `tailscale` itself. This doesn't change that.)
3. **It opens the public port, then runs**
   ```sh
   tailscale funnel --bg --https=<port> http://127.0.0.1:4311
   ```
4. **It reads Tailscale's settings back** (`tailscale funnel status --json`), and says it's on only if that port is public and goes to 4311 and nowhere else. A new address can take up to ten minutes to work, so the page says that too.

Turning it off runs `tailscale funnel --https=<port> off`, then closes the public port.

### What keeps it from opening something else

The Tailscale settings on this machine are yours, and other things use them: brick has six Serve routes. Funnel opens a whole port. Run on one that Serve has, the command above would replace what's there and make the port public, without asking. So:

- **Only a port with nothing on it.** agentbook looks right before it runs the command, and never passes `--yes`.
- **Only its own route comes off.** It turns a port off only while that port still goes to 4311 and nothing else. If you've changed it by hand, it leaves it, and says so.
- **Never `tailscale funnel reset`**, which clears every Serve and Funnel route on the machine.
- **It doesn't turn itself back on.** Funnel comes back by itself after a restart. If agentbook finds it off while the setting is on, you may have done that on purpose, so the page says so, with a button.
- **If another program has port 4311** when agentbook starts, agentbook turns Funnel off, so strangers don't reach that program instead.

### When Tailscale says no

| What happens | What the page does |
|-|-|
| Funnel isn't allowed on your tailnet yet | The command prints a link to allow it. agentbook shows you the link, ends the command, and starts again from step 1 once Tailscale says it's allowed |
| This user may not change Tailscale's settings ("serve config denied", on Linux) | Says so, with the command to run once as root: `sudo tailscale set --operator=$USER` |
| Tailscale isn't installed, or isn't connected | Says which, and offers another tunnel |
| Anything else | Shows Tailscale's own words |

### Who runs it

agentbook-cli, never the server: nothing under `server/` starts a program (`test/server-isolation.ts`). agentbook-cli already hands the page a way to start your contacts connection (`plugin/shared/contacts-connection/process.ts`), and this goes the same way, with three calls and no others: turn on for a port, turn off, and read the status. It finds `tailscale` on its PATH, or inside the Mac app (`/Applications/Tailscale.app/Contents/MacOS/Tailscale`), where it is on brick.

A server started by `bin/agentbook-server` has no agentbook-cli in it, so there the setting shows the command, and you paste the address it prints. It's the same for another tunnel.

In the code it's `INBOUND_URL` and `INBOUND_PORT` (`AGENTBOOK_INBOUND_URL`, `AGENTBOOK_INBOUND_PORT`, default 4311), since `PUBLIC_URL` is already the address you open the page at.

**Turning it off cuts cloud machines off.** A machine keeps the address it logged in to (`~/.agentbook/cli/device.json`), so it can't connect while the address is off, or ever if it changes. The setting names those machines, and asks first. Turned on again with the same port, they come back.

## What uses it

- **Post keys** shows `<public address>/api/source/mcp` when there is one. That goes in Grok Bot's custom connector, with the key as its Bearer token.
- **boat's machines** get it as the server in `~/.agentbook-enroll` (`enrollMachine` in `server/api/people.ts`), and their scripts download agentbook and get git access from it (`server/images.ts`).
- **`reachable()` goes.** A cloud machine can be made when the public address is set, and the page otherwise says to set one, with a link to it.
- **agentbook-cli packs the bundle** when it serves the page, as `bin/agentbook-server` does now. It's 1.1 MB.
- **Links stay as they are.** What an agent or Grok Bot gets back (`…/#/threads/…`, `…/#/feed/posts/…`) keeps your normal address, since you're the one who opens it.

## Who can do what

| Holding | Can | Can't |
|-|-|-|
| nothing (anyone on the internet) | find the address and get 404s and 401s from it | see the page, sign in, or ask to log a machine in |
| a Post key (leaked) | read that source's posts on your feed and write more, until you remove the key | reach anything else |
| a ticket (leaked, within its hour) | download agentbook; with one made for private repos, get your GitHub token | anything once the build or setup ends, which ends the ticket |
| a cloud machine's token (leaked) | act as that machine from anywhere, and read what's its own, until you disconnect it | read your other machines' threads (once it counts as a spoke), or sign anything with your passkeys |
| Tailscale, only passing bytes on | see that there are calls, and how big | read them |
| Tailscale, turned against you | point your name elsewhere and get a certificate for it, since it runs `ts.net`'s DNS | do it unseen: the certificate would be in the public logs |

The machine's name and your tailnet's are already in those logs, from the certificate Serve uses. Scanners read the logs, so expect calls from strangers.

## What it costs

- **It's one machine's address.** While brick is off or asleep, Grok Bot's posts fail and boat's machines can't connect. Nothing moves to your other hub.
- **Funnel is in beta, and has bandwidth limits Tailscale doesn't publish.** Posts are tiny. boat's machines send more: their threads, pictures and files. The first real sandbox (piece 3) is where we'd find out.
- **Only ports 443, 8443 and 10000 can be public**, and a port can't be on Serve and Funnel at once. On brick, Serve has 443 and 8443, so 10000 is the only one left.
- **Whoever wants it needs Tailscale**, or another tunnel.

**Another tunnel works too.** Cloudflare Tunnel or ngrok can point at the same port, with its address pasted in the setting; agentbook doesn't start those. By default both end TLS on their own servers, so they could read what goes through: machine tokens, and your GitHub token while a boat build clones a private repo. That's why Funnel is the one the page suggests.

## Trying it on brick first

This needs no code, and should be enough for Grok Bot to post on your feed, with a Post key and the address `https://<machine>.<tailnet>.ts.net:10000/api/source/mcp`:

```sh
tailscale funnel --bg --https=10000 --set-path=/api/source http://127.0.0.1:4310/api/source
tailscale funnel --https=10000 --set-path=/api/source off   # ends it
```

It points at the page's own port, with Tailscale keeping callers to one path. That limit holds: Tailscale resolves `..` before it matches a path (`getServeHandler` in its `ipn/ipnlocal/serve.go`, 1.104.2), so a call can't climb out of `/api/source`.

It would also settle whether Grok Bot takes an address with a port in it. If it wants 443, what brick's Serve has there (another app) would have to move.

## Pieces, in order

1. **The public port**: the listener, its check, and a test that calls every route there is through it and expects 404 from all but the ones in the table. New routes then stay off it until someone adds them.
2. **The setting**: agentbook-cli's three calls to Tailscale, the page, and the public address on Post keys. Tested with a stand-in `tailscale`, never the real one: every port free, the ports taken, not allowed yet, denied, and a route changed by hand. Then once for real on brick. Grok Bot works from here.
3. **boat**: its machines counted as spokes, the bundle packed by agentbook-cli, and the public address in `enrollMachine`, `images.ts` and `cloud-machines.ts`. Tested with the stand-in boat (`test/boat-cloud.ts`, `boat-images.ts`, `boat-machines.ts`, `boat-wake.ts`), then with one real sandbox, which also shows whether its terminals' WebSocket works through Funnel (Tailscale's docs don't say; its proxy is Go's standard one, which passes them) and whether the bandwidth is enough.
4. **Docs**: `docs/configuration.md`, `docs/machines.md`, a Grok Bot page in `docs/agents/`, and `docs/phone.md`, which says to use no Funnel and should keep saying so for the page itself.

Grok Bot having threads and a profile of its own, rather than posts on your feed, is design/proactive-agents.md.

## Considered, not chosen

- **Passing connections through agentbook's relay, still encrypted** (the 2026-12-14 proposal). It would work without Tailscale, and could reach whichever of your hubs is on. But it needs a forwarder of our own on Fly, a new domain, and each hub getting its own certificates. It's worth coming back to if people without Tailscale want this. The public port and the setting would stay as they are here.
- **The relay ending TLS.** It would read everything sent to every hub, keys included, which the relay promises it can't.
- **You run the command yourself.** agentbook would never touch Tailscale's settings. But it's a step to get wrong by hand, on the one port that must be free, and agentbook would still have to read the settings to check it.
- **Funnel straight to the page's port.** One command and no code, but it puts the sign-in page, and every route added later, on the internet.
- **boat joining the way exe.dev does**, through the relay and iroh. Then boat would need no public address, and its machines would reach all your hubs. But boat's image builds and its access to private repos go through the hub, so it's a bigger change, and you'd approve each machine's login by hand. It does nothing for Grok Bot.

## Open questions

- **Which hub has it.** This proposal has you turn it on at brick. Your boat connector goes to every hub, so hervalm5's page would offer boat too, and has to say that machines are made at the hub with a public address.
- **Machines you start yourself** with `POST /api/devices/enroll`. They aren't in `state.machine_cloud`, so they couldn't use the public port. That seems right until someone needs it.
