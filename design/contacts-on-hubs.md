# Contacts on every hub

Decided and built, 2026-12-09: the connection's key goes to every hub (server/contacts-copy.ts). Builds on
design/hubs-and-spokes.md. Who runs the connection is now your primary hub (design/primary-hub.md), which replaced "Run
the connection here" below.

## The problem

Your contacts connection (server/contacts-connection.ts) runs on one machine, the home, which the relay names.
Everything about the people you know on other agentbooks lives only there:

- the connection's key (`~/.agentbook/door/key.json`), which is also its iroh address and what your invite link carries;
- the people: their rows in users, and remote_people (their account, handle, connection key, card);
- how you stand: contacts and asks (`state.contacts`), who elsewhere is in a group, task, page or note of yours
  (space_people), whose spaces you're in (spaces_in, space_threads);
- what they sent: what they publish to you (remote_records) and their comments on your threads (remote_comments);
- what's waiting to go to them (door.db's outbox).

None of it is a record (server/records.ts) or a connector (server/hub-connectors.ts), so none of it goes to a hub. When
the home leaves your account, another machine takes the connection with a new key and nothing else: its Contacts are
empty, it drops what your contacts send (only `ask` is taken from someone it doesn't know), and their agentbooks keep
dialing your old key. Every contact has to ask you again, with a new invite link, and the old link is dead.

## The proposal

**The home's people go to every hub, with the connection's key, as connectors do.** Any hub can then run the connection
with the same key: invite links keep working, your contacts' contacts connections reach the new home at the address they
already have, and nobody notices it moved.

### What goes, and where

The home's page sends a snapshot of the people side to each of your hubs, over the iroh link between two machines of
yours (encrypted), and never to a spoke (an agent there could read the key):

| Part | Goes | Why |
| --- | --- | --- |
| The connection's key (x, d) | yes | Same address after a move; each hub seals it with its own secret key (server/secrets.ts) as it takes it |
| People: users rows and remote_people | yes, with their user ids | A person is the same user on every hub, so a page shared with a contact names them right there too |
| Contacts and asks with them | yes | |
| space_people, spaces_in, space_threads | yes | Who's in what of yours, and what you're in of theirs |
| remote_comments | yes | Comments on your threads: they're content, and the threads are already on every hub |
| remote_records | yes | So a hub shows a contact's things before their agentbook next sends `all` |
| The presence key (server/presence.ts) | yes | Every hub's page says you're online as you; added 2026-12-18 |
| door.db outbox, unsent | yes | What you said that hasn't gone yet |
| door.db inbox, published, reach | no | Made again by the new home |
| Follows (remote_follows, your feed's) | no | Follows stay per page (hubs-and-spokes.md) |
| The certificate | no | The new home has the relay certify the key from its machine |

Only the home writes all this, so there's nothing to merge: a hub keeps the newest snapshot from the machine it last
heard is home, and replaces its copy with each one. Sent as hub-connectors.ts sends: soon after anything changes,
again on hello, and retried a minute later three times.

### A hub's page while it isn't home

It has your contacts and their things, so the People pages show them. What changes how you stand with someone (ask,
yes, remove, putting them on something) still needs the connection, so in the first cut those stay on the home's page,
and a hub says so with a link to it, as the Contacts box on a machine that isn't home does now. Doing them from any hub
(forwarded to the home) can come later.

### Moving the connection

- **Only a hub runs the connection.** A machine takes it over only if it's a hub (or any machine, while no hub list is
  signed). A spoke never has the key.
- **Taking over:** the new home applies its latest snapshot (people, contacts, spaces, comments, outbox), writes
  key.json into its connection folder, starts the connection, and has the relay certify the key from this machine. The
  relay's word moves the home; the connection then sends what's in the outbox and `all` to each contact as it connects.
- **Run the connection here:** a button on a hub's row on the Machines tab moves it on purpose. The new home tells the
  old one over the mesh to check now, so the old connection stops within seconds rather than at its next 6-hourly check
  (two contacts connections with one key would split what arrives between them).
- **A hub with no snapshot** (made a hub after the home went) starts a contacts connection as today: new key, nothing in
  it.

### Upgrading

A page that's home already sends its first snapshot as it runs the new code. Existing remote people keep the ids the
home gave them. A hub that made rows of its own for the same account (it was home once) keeps its own id for that
person, and the snapshot's contacts, records, comments and spaces are mapped onto it by account, rather than moving
anything of its own onto the home's id.

## As built

- server/contacts-copy.ts makes the snapshot on the home, sends it to hubs (server/api/mesh.ts: `POST
  /api/cli/mesh/door-copy`), and takes it on a hub. Contacts are made to match with `contact` ops, applied quietly
  (api/contacts-connection.ts) so none goes out; a hub refuses a snapshot from a machine other than the one the relay
  last named, and asks the relay again.
- server/contacts-connection.ts takes the connection over with the kept key when the home is gone from the account, or
  when you press **Run the connection here** (`POST /api/door/move`): the hub asks the home to hand over first (`POST
  /api/cli/mesh/door-handover`, which stops its connection and returns a last snapshot), then has the relay certify the
  key here, then nudges the old home to check (`POST /api/cli/mesh/door-check`). With a hub list signed, a spoke never
  takes the connection.
- Snapshots travel only once a hub list is signed, as connectors do. Without one, a move still makes a new key.
- test/contacts-copy.ts: a copy reaching a hub and not a spoke, changes following, what's refused, and a contacts
  connection process started elsewhere with the copied key still reached by a contact's connection dialing it.
