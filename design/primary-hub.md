# The primary hub

Planned and built 2026-12-09. Builds on design/hubs-and-spokes.md and design/contacts-on-hubs.md, and replaces that
branch's "Run the connection here".

## The problem

Jobs that must run on only one of your machines each pick that machine their own way today:

| Job | Who runs it now | How it moves |
| --- | --- | --- |
| Your contacts connection (contacts on other agentbooks, your invite link) | the first machine that claimed it, as the relay records it | only when that machine is unlinked, or by hand |
| Connector syncs and sign-in renewals (GitHub, Linear, Datadog) | whichever hub holds that connector's lease, one lease per connector | a lease not renewed for 5 minutes goes to any hub |
| Pull request status from GitHub, in the background (`watchPrs`, every 10 s) | every hub, each on its own | it doesn't: the last hub to read wins |
| The copy of your contacts connection sent to the other hubs | the machine that runs the connection | with the connection |

So you can't say which machine does what, the rules disagree with each other, and the connection doesn't move when its
machine is merely off.

## The proposal

**You mark one hub as primary.** It runs every job above. If it goes offline, another hub acts as primary until it's
back.

- **You pick it** on the Machines tab: **Make primary** on a hub's card. It goes in the hub list you already sign with
  your passkey (one Face ID, Touch ID or PIN), so no machine can make itself primary. A spoke can't be primary.
- **What the primary runs:** the connection, connector syncs and renewals, background reads of pull requests, and the
  copy of your contacts and connection key it sends to every other hub. Every hub still shows everything, and the pull
  requests on a page you have open are still read by that page.
- **What it doesn't:** a routine still fires on its own machine's page, since its agent runs there.

### When the primary is offline

- The primary renews a primary lease every minute and sends it to your other hubs over the mesh, the link connector
  leases travel on today. That one lease replaces the per-connector leases.
- Once the lease hasn't been renewed for 5 minutes, the next hub in the signed list takes over as **acting primary**.
  The hubs after it wait a minute longer each, so two don't take it at once. The acting primary starts the connection
  with the copied key (same invite link, same address), and runs the syncs.
- Your chosen primary takes the job back once it has been up for 2 minutes. The acting primary hands the connection over
  and stops its syncs. The Machines tab says which is which, for example "laptop is primary while desk is offline".
- Two hubs that are both online reach each other, since iroh falls back to its relay when a direct path fails. If they
  still can't, both may act for a while. That's harmless for syncs (a task's id is its issue's), and the relay certifies
  only one connection, so the other one stops at its next check.

### Upgrading

A list you signed before has no primary. Until you pick one, the primary is the hub that runs your contacts connection
now, or the first hub if no hub does, and Machines marks it "primary, picked for you". Nothing has to be signed again.
With no hub list signed, the machine that runs your contacts connection does these jobs, as now.

## Build order

1. The signed hub list says which hub is primary (`plugin/shared/signed.ts`, `server/api/mesh.ts`).
2. `server/primary.ts`: the lease, the acting primary, `primaryHere()`.
3. Connectors use `primaryHere()` instead of a lease each. "Synced 2m ago on desk" names the acting primary.
4. The connection follows the primary, with this branch's key copy and hand-over. "Run the connection here" goes, and
   the Contacts box names the primary.
5. Background reads of pull requests run on the primary only.
6. Machines tab: a Primary chip, **Make primary**, and the acting state.

Tests: picking a primary moves the connection and syncs to it; with the primary stopped, the next hub acts after the
lease lapses and gets a contact's message at the same key; the primary comes back and takes the job back; a spoke is
never primary.

## As built

- `plugin/shared/signed.ts`: the signed hub list has an optional `primary`, one of its hubs. agentbook-cli versions
  from before it take such a list as before, since the passkey's signature covers the whole list.
- `server/primary.ts`: the lease. It is passed between hubs at `POST /api/cli/mesh/primary`, and each answer carries
  the answerer's view, so both hubs agree after one call. A hub's own lease is kept in its store, so a restart doesn't
  hand it on. A page listens 90 seconds after it starts, or after its machine wakes, before taking a lease nobody
  holds. A hub you've just picked takes over at once; one coming back waits 2 minutes. `AGENTBOOK_PRIMARY_*` set the
  times, for tests.
- `server/core/machines.ts`: `primaryHere()`, true on the acting primary, or on every page when no list is signed.
- Connectors (`integrations/connectors.ts`): the acting primary takes every shared connector's lease, whoever held it,
  and no other hub runs one. The lease records stay, since they carry each connector's last sync to the other hubs.
  While no hub is known to act as primary, leases work as before.
- The connection (`server/contacts-connection.ts`): with a list signed, only the acting primary takes it. From a machine
  still on your account it takes it only with that machine's copy: it asks it to hand over first (`contacts-copy.ts`,
  `handOverFrom`), then tells it to check (`tookFrom`). The home hands over only to the hub it knows as primary.
- Pull requests (`api/prs.ts`, `watchPrs`): read in the background by the acting primary, and by a spoke for its own.
  A page you have open still reads its own workspaces.
- Machines tab: Primary, Hub, Spoke on each card, plus "acting as your primary while … is away", "away: … acts as
  your primary" and "primary, picked for you".
- Tests: `test/primary.ts` (the lease: pick, failover in order, take-back, restart, split brain, a new pick),
  `test/connectors-hubs.ts` (the primary runs a connector at once), and `test/hubs.ts` (signing a primary, and every
  page agreeing on it).

The open choices were settled as planned: 5 minutes before another hub fills in, and your pick takes over again by
itself after 2 minutes back.
