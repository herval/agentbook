# The primary hub

A plan, 2026-12-09. Builds on design/hubs-and-spokes.md and design/contacts-on-hubs.md, and replaces that branch's
"Run the door here".

## The problem

Jobs that must run on only one of your machines each pick that machine their own way today:

| Job | Who runs it now | How it moves |
| --- | --- | --- |
| Your door (contacts on other agentbooks, your invite link) | the first machine that claimed it, as the relay records it | only when that machine is unlinked, or by hand |
| Connector syncs and sign-in renewals (GitHub, Linear, Datadog) | whichever hub holds that connector's lease, one lease per connector | a lease not renewed for 5 minutes goes to any hub |
| Pull request status from GitHub, in the background (`watchPrs`, every 10 s) | every hub, each on its own | it doesn't: the last hub to read wins |
| The copy of your door sent to the other hubs | the machine that runs the door | with the door |

So you can't say which machine does what, the rules disagree with each other, and the door doesn't move when its
machine is merely off.

## The proposal

**You mark one hub as primary.** It runs every job above. If it goes offline, another hub acts as primary until it's
back.

- **You pick it** on the Machines tab: **Make primary** on a hub's card. It goes in the hub list you already sign with
  your passkey (one Face ID, Touch ID or PIN), so no machine can make itself primary. A spoke can't be primary.
- **What the primary runs:** the door, connector syncs and renewals, background reads of pull requests, and the copy of
  your contacts and door key it sends to every other hub. Every hub still shows everything, and the pull requests on a
  page you have open are still read by that page.
- **What it doesn't:** a routine still fires on its own machine's page, since its agent runs there.

### When the primary is offline

- The primary renews a primary lease every minute and sends it to your other hubs over the mesh, the link connector
  leases travel on today. That one lease replaces the per-connector leases.
- Once the lease hasn't been renewed for 5 minutes, the next hub in the signed list takes over as **acting primary**.
  The hubs after it wait a minute longer each, so two don't take it at once. The acting primary starts the door with the
  copied key (same invite link, same address), and runs the syncs.
- Your chosen primary takes the job back once it has been up for 2 minutes. The acting primary hands the door over and
  stops its syncs. The Machines tab says which is which, for example "laptop is primary while desk is offline".
- Two hubs that are both online reach each other, since iroh falls back to its relay when a direct path fails. If they
  still can't, both may act for a while. That's harmless for syncs (a task's id is its issue's), and the relay certifies
  only one door, so the other door stops at its next check.

### Upgrading

A list you signed before has no primary. Until you pick one, the primary is the hub that runs your door now, or the
first hub if no hub does, and Machines marks it "primary, picked for you". Nothing has to be signed again. With no hub
list signed, the machine that runs your door does these jobs, as now.

## Build order

1. The signed hub list says which hub is primary (`plugin/shared/signed.ts`, `server/api/mesh.ts`).
2. `server/primary.ts`: the lease, the acting primary, `primaryHere()`.
3. Connectors use `primaryHere()` instead of a lease each. "Synced 2m ago on desk" names the acting primary.
4. The door follows the primary, with this branch's key copy and hand-over. "Run the door here" goes, and the Contacts
   box names the primary.
5. Background reads of pull requests run on the primary only.
6. Machines tab: a Primary chip, **Make primary**, and the acting state.

Tests: picking a primary moves the door and syncs to it; with the primary stopped, the next hub acts after the lease
lapses and gets a contact's message at the same key; the primary comes back and takes the job back; a spoke is never
primary.

## Open choices

- **The failover delay.** 5 minutes, as connector leases use now. Shorter means more flapping when a laptop sleeps.
- **Taking back.** Your pick takes the job back as soon as it's been up for 2 minutes. Alternatively, the acting
  primary keeps it until you press Make primary.
