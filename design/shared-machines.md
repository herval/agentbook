# Shared machines

A proposal, 2026-12-15. Nothing here is built. Decided that day: agents never get `sudo` on a managed machine, and
everyone's threads work straight in the shared folder. It stands on what there is for boat (plugin/cli/seats.ts,
plugin/cli/seat-helper.ts), on how an exe.dev or Fly.io machine joins your account (server/exe-setup.ts), and on contacts
(design/contacts-on-hubs.md).

## The proposal

**Every cloud machine agentbook makes is managed: you and each person you add get a private space on it, and there's one
shared folder.** You invite a contact from the machine's People card. They accept, and the machine is in their own
agentbook, with their own agents and logins. They never sign in to yours.

A space is a Linux user, with:

- a home folder only they can open, with their Claude and Codex logins, their git setup and whatever they keep there;
- an agentbook-cli of their own, signed in to their own account;
- their own threads, which nobody else on the machine sees unless they share one, as with any thread.

The shared folder is `/work`. Repos are cloned there and threads start there. Everyone on the machine can read and change
everything in it.

A container on your own machine can be one of these later. It needs the same root step, and something to keep each
person's agentbook-cli running where there's no systemd.

## What private means here

| Who | Can they open your private space? |
| --- | --- |
| A guest | No. The home is closed to them and they have no root. |
| A guest, through something they left in `/work` | **Yes, once your agent runs it**, and your agents work there. A hook in a project's `.claude/settings.json` or a script in its `package.json` runs as you. |
| The owner, looking at a guest's | **Yes.** It's the owner's VM, so they can always become root on it, including from the provider's own console. |

So a space keeps people from looking, not from a teammate who means harm. A shared machine is for people you'd give commit
access to, and a guest has to know that the owner could read their files and use their Claude login there. The invite
says so before they accept. For anyone else, a machine each is the answer.

What a guest's seat gives the owner of the rest of the guest's agentbook is small, because the seat is always a spoke:
a spoke gets none of their Vault's keys and none of their other machines' threads (docs/vault.md, design/hubs-and-spokes.md).
A seat can't be made a hub.

## The People card

The card is the sharing one that groups, pages and tasks have (web/components/people/Sharing.tsx): who's on it, the open
invites with Cancel, and Invite by username or a contact's chip. Its heading goes, as the tab says People already.

- **Inviting says what they'd see first**, as it does for a group with private threads in it: "@sam will see and can change
  everything in `/work`: shop, landing-page." Then your passkey.
- **Taking someone off says what goes**: "@maria's files and logins on shop-exe are deleted. What's in `/work` stays."
- **The guest** gets the invite on Needs you and at the top of their Machines, with one line, "@oscar can open your files and
  logins here", and Accept or Decline.

## How someone joins

1. You invite a contact from the People card, signed with your passkey.
2. The invite goes to their agentbook over the connection, as one to a group does (`ask`,
   plugin/shared/contacts-connection/wire.ts).
3. They accept. Your hub gives the signed invite to root's helper on the machine, which checks the signature, makes their
   Linux user, and starts the ordinary `agentbook login` as them. That prints a code, as it does when a machine is made.
4. The code's link goes back to them over the connection, and they say yes on the relay's page with their own account.
5. The helper compares the account in the new certificate with the contact you invited. If it's someone else's, the login
   is deleted. (The certificate carries the account: `acct`, plugin/shared/relay-verify.ts.)
6. The machine is in their Machines.

A code lasts ten minutes, and starts only once they accept. The helper refuses an add signed more than a day ago
(`OLDEST_MS`, plugin/cli/seat-helper.ts), which is too short for an invite: one should last a week. Your hub has to be on
when they accept.

Taking someone off logs their space out of their account, ends what they have running, and deletes their Linux user and
home. What they put in `/work` stays.

This replaces today's way for boat, where the person joins by signing in to the owner's page. Only the page's own
person can sign in now (server/api/signin.ts), so nobody can finish it.

## Root

**No agent on a managed machine has `sudo`**, the owner's included, whether or not anyone else is on it. Boat machines work
like that already. On exe.dev and Fly.io agents run as the VM's login user today, who has `sudo`: with a guest there, a
script of theirs in `/work` that your agent ran would have the whole machine, every guest's home included.

So the owner gets a space like anyone's from the day a machine is made, and the VM's login user runs no agents. Sharing it
later moves nothing.

What it costs you is that an agent can't `apt install` a package or start Docker by itself. What installs into a home still
works (npm, uv, pipx, cargo, go), as on boat. For the rest, the owner opens a terminal as the machine's admin from its page,
with their passkey.

agentbook's own code moves to a folder only root can change (`/usr/lib/agentbook`, as on boat), because everyone's
agentbook-cli runs it. Updating it goes through the helper, signed by the owner.

## The shared folder

As on boat: every repo is cloned into `/work`, in a group everyone on the machine is in, and threads start there. Each
person's git is set to keep files the group's and to run no repo's hooks (`joinWork`, plugin/cli/seats.ts).

Two threads in one checkout can change the same file under each other, whoever they belong to. A worktree for a thread
avoids that, as on any machine.

## What a guest costs the owner

Their agents run on their own Claude or Codex login, so the owner pays only for the machine. Prices as of 2026-12-15:

| | 40 hours of a guest's work in a month | Left awake all month |
| --- | --- | --- |
| exe.dev | nothing more: the plan is flat | the same |
| boat | $1.44, inside the $20 plan's hours | about $26, $20 of it in the plan |
| Fly.io | about $4.40 | about $72, or the machine's spend limit ($25 unless you change it) |

That's for hours the machine would otherwise have slept. While the owner is working on it too, boat costs nothing more, and
Fly.io only the processor and memory the guest adds, about 2 to 3 cents an hour.

Memory is what runs out first. On the trial, agentbook and Codex sitting there took 1.9 GB and a Claude turn 2.3 GB, so two
people at work need more than exe.dev's $15 plan has (4 GB for all your VMs). The next one is $35.

On exe.dev a guest's agents could also spend the owner's LLM credits through the `llm` integration, which is one reason to
close it to them (below).

## What each provider needs

Checked on the trial Sprite on 2026-12-15, or read in exe.dev's docs the same day. Nothing has been tried with a second
person yet.

### Fly.io

- **The Sprite's control socket is open to every user on it.** `/.sprite/api.sock` is `srw-rw-rw- root`. Through it
  `sprite-env` makes services, restores checkpoints and schedules commands. Fly's own examples have a service call `sudo`,
  so a guest could very likely use one to become root. Each seat's unit has to hide it (`InaccessiblePaths=/.sprite`), and
  the keep-awake hold (plugin/cli/hold.ts), which uses the same socket, has to go through the helper.
- The socket is made again at each start, so changing its permissions once isn't enough.
- It has systemd and `useradd`, which seats need. The owner's home is closed to others already.

### exe.dev

- **Integrations answer to anyone on the VM.** The default `llm` one spends the owner's exe.dev allowance, a GitHub one
  opens the owner's private repos, and the default `reflection` one tells the owner's email address. Guests' units have to
  be kept off `*.int.exe.xyz`. How (a systemd address rule, or a firewall rule for each user) depends on how those names
  resolve there, which has to be tried.
- **exe.dev's own agent, Shelley, runs on port 9999 of every VM.** Its docs don't say whether it asks who's calling from
  inside the VM. Until that's known, a machine turns it off as it's shared.
- It never sleeps, so a guest's message always reaches it.

### boat

- Seats, `/work` and the helper are there. What changes is how a guest joins.
- A guest's seat would link to their agentbook over iroh, as exe.dev machines do. Whether that gets out of a boat sandbox
  hasn't been tried.

### Everywhere

- The unit hides other people's processes and `/tmp` (`ProtectProc=invisible`, `PrivateTmp=yes`).
- A dev server on localhost can be opened by everyone on the machine. The page says so.
- Processor, memory and disk are shared. Each person gets an equal share of the processor when it's busy.

## Waking one that sleeps

boat and Fly.io machines sleep, and only the owner's agentbook has the key that wakes them. So a guest's agentbook has to ask
the owner's, over the connection.

Today no message between contacts connections makes anything happen (plugin/shared/contacts-connection/wire.ts says so,
on purpose). This would be the first: "wake the machine I'm on", taken only from someone on that machine, and only to
wake it. If the owner's hub is off, the machine stays asleep.

Every hour a guest keeps it awake is on the owner's bill. The spend limit on a Sprite still holds.

exe.dev machines need none of this, which is why they go first.

## In what order

1. **Try it on the trial Sprite and one exe.dev VM**: two spaces, and a script that tries to get from one to the other
   through each of the holes above. If one can't be closed, that provider isn't shared.
2. **Managed exe.dev machines**: your own space from the start, root's helper, `/work`.
3. **Guests**: the People card, the invite over the connection, and the check of who said yes.
4. **Fly.io, then boat**: the same, with waking over the connection.

## What has to change in the code

- `server/exe-setup.ts`: agentbook in `/usr/lib/agentbook`, then `seat claim`, in place of running as the login user. `claim`
  takes the owner's passkeys from a file today, along with a login made by the page; here the login is the relay's code.
- `plugin/cli/seat-helper.ts`: a request that makes a seat and starts its login, answering with the code; the check of who
  said yes; a hold for a Sprite; a terminal as the admin. `recordBox` reads a seat's passkeys from
  `~/.agentbook/cli`, but a login through the relay now keeps them in `~/.agentbook/accounts/<id>/cli`.
- `plugin/cli/seats.ts`: what the unit hides.
- `plugin/shared/contacts-connection/wire.ts`: an invite to a machine, and the message that carries the code's link to
  whoever accepted it.
- `server/api/machines.ts`: people are contacts, not usernames on this page. `/api/boxes/:id/join` goes.
- `web/components/people/Sharing.tsx` and `web/components/machines/Machine.tsx`: the People card, for a machine.
- `web/components/bar/invites.tsx` and `web/components/people/MachinesTab.tsx`: the guest's invite.
- Machines made before this stay as they are. They can't be shared until they're made again.
