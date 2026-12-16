# Fly.io Sprites machines

Built 2026-12-15, the day it was proposed. agentbook ran on a real Sprite that day: **The trial** says what it showed.
The rest of what's said of Sprites is from Fly's docs and its API description (version 2026-12-01). It stands on the cloud
machines there were (server/cloud.ts, server/api/cloud-machines.ts) and on how an exe.dev machine joins your account
(server/exe-setup.ts).

## The proposal

**Fly.io Sprites becomes the third place In the cloud can make a machine, beside boat and exe.dev.** A Sprite is a
Linux VM with a disk of its own, which Fly keeps for as long as the Sprite exists. You connect your Fly.io account
once, pick a repo and a size, and say yes to a code. The machine is then like any other of yours. It sleeps when it's
idle and wakes when you send it something.

Two things set it apart from boat:

- **There's no plan to buy.** Fly bills the CPU and memory used, by the second, and only the disk of a machine that's
  asleep.
- **A sleeping machine keeps its memory.** What an agent left running (a dev server, a watcher, a shell) carries on
  where it was, however long it slept. On boat that usually works within 10 minutes of a stop, and after that a wake is
  like a reboot.

### When you'd pick it

| | boat | exe.dev | Sprites |
| --- | --- | --- | --- |
| To start | $20 a month, with $20 of hours in it | $15 a month for 2 vCPU and 4 GB, $35 for 4 and 8, shared by all your VMs | nothing a month |
| 4 vCPU and 8 GB, an hour | $0.036, used or not | in the $35 | about $0.10 for a typical agent, $0.33 at full use |
| That size for 88 hours in a month | in the $20 | in the $35 | about $9 |
| That size on all month | about $26 | in the $35 | about $72 |
| Idle | stops itself | stays on | sleeps |
| A stopped disk is kept | 14 days at least | for good | for good, at $0.02 a GB a month |
| Where | Europe | 10 regions | Virginia only |
| 16 vCPU and 32 GB | on the $250 plan | $155 a month | on any plan |

"A typical agent" is half a CPU, 3 GB of memory and 20 GB of disk in use. The trial came out close: one Claude Code turn
on a small repo averaged a quarter of a CPU and 2.3 GB, and cost $0.11 an hour with the storage requests it made.

**Below about 200 hours a month Sprites costs less than boat's $20 plan. Above that, or if you have that plan already,
boat costs less**: an hour on boat is about a third of the price. So Sprites is for someone who'd rather not start with
a subscription, who wants what's running kept through a sleep, or who is nearer Virginia than Europe. It isn't a
replacement for boat.

## What you see

### Connect

**Add machine** on your Machines tab lists Fly.io under **Cloud Sandbox**, beside exe.dev and boat, and **Connectors** has
it with the rest. Connect asks for a Sprites token, with where it's from: the Fly.io dashboard, your organization,
Sprites. It has to have full access (only such a token can set a spend limit), so it reaches every Sprite in its
organization: the docs say to use an organization just for this.

Under it, with the defaults picked:

- size of a new machine: default, small, large
- an idle machine sleeps after: 15 minutes, 5, 30, 60
- a new machine costs at most: 25 dollars a month, 10, 50, 100

An organization whose new Sprites are still made on Sprites 1 is told to press **Turn on Sprites 2** on Fly's page, when a
machine is made. The two versions have different APIs, and agentbook speaks only the newer one.

### Make one

A token it takes goes straight on to **New machine on Fly.io**, in the same box: a repo, a size with what it costs at most,
and a name. You confirm with your passkey. **New machine** on the connector's card opens the same form.

| Size | At most | Costs an hour, at most |
| --- | --- | --- |
| small | 2 vCPU, 4 GB | $0.16 |
| default | 4 vCPU, 8 GB | $0.33 |
| large | 8 vCPU, 16 GB | $0.66 |

Disk in use adds $0.0007 a GB an hour while it's awake. Nothing over 16 GB is offered: Fly can't keep the memory of a
bigger one when it sleeps, and bills all of it, used or not.

The page shows it setting up, then **Say yes to CODE**, as on exe.dev, and once you do it's On. The repo is cloned as it
sets itself up, before it's signed in to anything, so it has to be a public one, as on exe.dev. Once it's On, git there
signs in to GitHub as you, and a private repo can be added as a workspace.

### Its page

The machine's **Sprite** tab has:

- when it sleeps, or that it's busy
- what it cost this month, by Fly's own count, and the most it may, which is changed there: "$6.40 this month, up to $25 a
  month"
- how to get a shell: `fly sprites console -s <name>`
- Delete, which deletes the Sprite and its disk for good, and takes the machine off your account

If it reaches its limit, Fly stops it until the month ends. The page says so ("Fly stopped it: it reached its $25 limit
for December. It can start again on January 1.") and offers to raise the limit. What you send meanwhile waits.

## How it works

### Set up

1. Create the Sprite **without starting it**, named as the machine, with its size, `auto_idle: "suspend"` and no public
   address.
2. Set its spend limit. If that fails, delete it and say why: nothing runs without a limit.
3. Start it, hold it awake for an hour, and start exe.dev's setup script on it, whole: Node, agentbook's newest
   release, sign in, and the systemd unit that keeps agentbook-cli running. Fly's base image is Ubuntu 26.04 with
   systemd, sudo, Node, git, gh, ripgrep, uv, Claude Code and Codex on it already.
4. Follow the script's log for the code, as `settleOnExe` does.

### Sleep

**The machine holds itself awake, and sleeps by letting go.** Fly puts a Sprite to sleep 30 seconds after the last
thing that counts as activity: a command run through its API, a connection coming in, or a hold. Programs running on it
don't count, and Fly lists no connection going out as activity, which is all agentbook-cli has. Left alone, Fly would
suspend a machine in the middle of a turn.

So agentbook-cli, which already knows whether stopping would cut something off (`machineBusy`), takes holds with
`sprite-env keep-awake`, a command every Sprite has:

- While it's busy, it holds for an hour, the most Fly allows, and renews every 20 minutes.
- When it turns idle, it replaces that with a hold of the idle minutes. If nothing happens, the Sprite sleeps when that
  runs out.

This needs no token on the machine and no hub: a busy machine stays up while your hub is off. If agentbook-cli dies and
can't start again, the last hold runs out within the hour, so a broken machine can't stay on and bill you.

boat's way (the hub moves a deadline, `stopIn`) doesn't fit: a hold lasts an hour at most, so a hub that's off for an
hour would let a busy machine sleep.

### Wake

As for boat: something is held for a machine that's off, and the hub asks its provider to start it
(`POST /v1/sprites/{name}/start`). Fly says it takes about a second from warm, and a few seconds from suspended or
cold. Processes carry on, possibly with a new IP address, and the connections they had are gone. So agentbook-cli has to
notice it slept and make its connections again at once (plugin/shared/slept.ts: the wall clock jumps, and the one its
timers run on doesn't). It binds its iroh endpoint again, since the connection to the relay died too. Without that it
waited for the old ones to time out, 16 and 20 seconds in the trial; with it, its two hubs were back within 3.

If Fly can't bring the memory back, it boots from the disk instead. Then it's like a boat machine after a stop: systemd
starts agentbook-cli, and its threads are picked up as after any restart. That took 7 seconds from the call to both hubs.

| Fly says | agentbook reads it as |
| --- | --- |
| `running` | on |
| `warm`, `suspended`, `cold` | asleep, can be woken |
| `cold`, with the reason `spend_limit` | stopped by its limit, can't be woken |
| `error` | failed, with Fly's message |
| `deleting`, or 404 | gone |
| 429 | not yet: asked again when Fly says |

### Looking after it

`tend` needs nothing new: Fly lists every Sprite, asleep or not, and keeps the disk for good, so there's no `keepDays`
and no waking just to keep it.

## What changes in the code

| Where | What |
| --- | --- |
| `server/integrations/connectors/sprites.ts` (new) | Fly's API with plain `fetch`: create, limit, start, hold, run a command, read a file, list, delete. The version header on every request. Fly's errors in our words. |
| `server/integrations/connectors/machines.ts` | Each provider's record says what it can do: `setup` (its machines install agentbook and sign in by themselves), `holds`, `spend` and `setLimit`. |
| `server/exe-setup.ts` | The same script for both, told where it runs. |
| `server/api/cloud-machines.ts` | `makeBySetup` and `settleBySetup`, for exe.dev and Fly.io alike. `POST /api/machines/:name/cloud/limit`. |
| `server/cloud.ts` | A machine stopped by its limit isn't started, and says why. |
| `server/api/archive.ts` (`machinePrefs`) | Tells a machine that holds itself its idle minutes. |
| `plugin/cli/hold.ts` (new) | Takes and renews holds, on any machine that has `sprite-env`. |
| `plugin/shared/slept.ts` (new), `plugin/shared/iroh.ts` | Notices a sleep, and binds the endpoint again. Any Linux machine that was suspended gets this too. A Mac's clocks don't show a sleep this way, so nothing changes there. |
| `web/lib/images.ts` (`CLOUDS`) | What the page says of each provider, in one place. |
| `web/components/machines/` | `SetupForm` and `MadeBySetup` for both, and the cost line with its limit. |
| `test/sprites-machines.ts`, `test/sprites-ui.ts`, `test/fake-sprites.ts` (new) | Against a stand-in server, at `AGENTBOOK_SPRITES_API_URL`. |

No new package is needed: it's a REST API.

About 30 places across the server and the page asked "is it exe.dev?" and took everything else for boat. They go by the
provider's record now.

## What it costs to trust

- **The token** can do anything to every Sprite in its organization: read a disk, run commands, and raise a limit. That's
  why the card asks for an organization of its own. It stays on the hub, sealed as other connector keys are.
- **The Sprite's address.** Each one has a web address for what listens on its port 8080. It's private by default (only
  your organization can open it) and agentbook never makes it public.
- **The disk and the saved memory** are Fly's to keep. They hold the machine's agentbook key and Claude Code's login.
- **Sprites 2 is new.** Its API version is dated December 1, Fly says it isn't covered by its SOC 2 report or its EU data
  terms yet, and it runs only in Virginia.

## Not in the first version

- **agentbook's images, and sharing a machine with people.** What they need most, systemd and sudo, is there. But their
  scripts are written for boat's account and folders, and haven't been tried on a Sprite.
- **Secrets on its page.** Vault refuses cloud machines today (design/vault.md, step 3).
- **Going back to a checkpoint.** Fly can snapshot a Sprite's disk and go back to it. It would suit "undo what the agent
  did to this machine", as a feature of its own.
- **Copies of a machine.** Fly can fork one from a checkpoint, but a copy would have the same agentbook key, so each
  would have to sign in afresh.
- **Waking from another hub.** A connector that runs machines stays on the hub you set it up on, as for boat and exe.dev.

## The trial

On 2026-12-15, agentbook v0.5.0 on one Sprite of 4 vCPU and 8 GB, capped at $1 before it first started, and then with the
hold and the reconnect from this branch put on it. Fly counted 4 cents for all of it.

| Question | What it showed |
| --- | --- |
| Does agentbook connect out? | Yes. UDP gets out, and it was linked to both hubs over iroh within 3 seconds of signing in. Both went through the relay when looked at, not directly. |
| Does exe.dev's setup script run as it is? | Yes, unchanged. It took 11 seconds to reach the sign-in. |
| Does a hold work from inside, with no token? | Yes, and a shorter hold replaces a longer one. |
| Does it sleep by itself? | Yes, about 35 seconds after its hold was released. |
| Does what was running carry on? | Yes. A loop writing the time each second stopped for 67 seconds and went on, and agentbook-cli kept its process. |
| How long does a wake take? | 2 seconds for the Sprite, then 16 and 20 until agentbook reached its hubs. With the reconnect, both were back within 3, in three sleeps. From cold, 7 in all. |
| Does agentbook-cli hold it, and let go? | Yes. With nothing running it held for its 15 minutes, and Fly suspended it within 38 seconds of their running out. Just after a wake Fly's command isn't there for a moment, so a hold that fails is tried again within a second: it was back about 3 seconds after each wake. |
| Does Claude Code work there? | Yes: one turn added an option to a public package with its tests, ran `npm install` and the whole suite, and passed, in 3 minutes. |
| What does that cost on Fly? | Half a cent for the 3 minutes: $0.11 an hour. |
| What does it cost idle? | $0.055 an hour, over five minutes: memory is nearly all of it, at 1.9 GB with agentbook-cli and Codex there. That is more than boat charges for a busy machine of that size, so the idle minutes matter. Fly's figures are low for about five minutes, until they settle. |
| Does restarting agentbook-cli leave a turn running? | Not tried. The unit is exe.dev's, with `KillMode=process`. |

**Not tried on a real Sprite**: making one from agentbook's own page, and a thread started from the page holding it awake.
Both are tested against the stand-in, the second with a real agentbook-cli.

## Sources

- Sprites 2, its limits and prices: docs.fly.io/sprites/sprites-2/overview
- Custom images, systemd, states: docs.fly.io/sprites/sprites-2/getting-started
- What keeps one awake: docs.fly.io/sprites/sprites-2/troubleshooting
- Spend limits: docs.fly.io/sprites/sprites-2/spend-limits
- The API: api.sprites.dev/openapi.json?version=2026-12-01
- boat: boat.dev/pricing, docs.boat.dev
- exe.dev: exe.dev/docs/billing/personal, exe.dev/docs/regions

How the costs were worked out: a CPU-hour is $0.0385, a GB-hour of memory $0.021875, and a GB of disk in use $0.000683
an hour awake. Typical: 0.5 × 0.0385 + 3 × 0.021875 + 20 × 0.000683 = $0.0985 an hour, so 88 hours are $8.67 and 730
are $71.93, with $0.40 a month for the 20 GB at rest. At full use, 4 vCPU and 8 GB: 4 × 0.0385 + 8 × 0.021875 = $0.329.
boat: 730 × $0.036 = $26.28, of which the $20 plan pays $20. $20 ÷ $0.0985 = 203 hours.
