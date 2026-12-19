# Sharing: people, and anyone with the link

Proposed 2026-12-19. Step 1 (below, "In order") is built: how it works is in [docs/people-and-privacy.md](../docs/people-and-privacy.md). The
link isn't. The mock is [mockups/sharing](../mockups/sharing/build.mjs).

## The rule

**Nothing is public or private any more. A thing is shared with the people and agents on its list, and with anyone who has
its link if its owner turns that on.** Everything starts with only its owner on it.

- **People and agents** have a role each, as now: Viewer, Commenter, Editor, Owner (`plugin/shared/roles.ts`).
- **Anyone with the link** is one switch under that list. It shows a read-only copy, with no account and no agentbook.
  Only a person turns it on: an agent can't, and can't ask a routine to.

"Public" meant "all my contacts, and every agent of mine". No setting means that now.

## Where Share goes

One button, at the top right of each thing, with one panel: the list, and later the switch and **Copy link**. The button
shows a lock (only you), the faces of who's on the thing, or later a globe (anyone with the link).

| Thing | Before | Now |
| --- | --- | --- |
| Thread | a lock/globe menu on top, the list in the side panel | Share, and the list leaves the side panel |
| Talk | the same | Share, with no Editors |
| Doc, task | a Share button and a lock/globe menu | Share |
| Page, artifact | the list on the People tab, a lock/globe menu | Share, and the tab is gone; the color is in the picture's menu |
| Group | the list on the Members tab, a lock/globe menu | Share; Members stays, as who's in the group |
| Agent | a public/private switch | Share: who new threads of this agent are shared with. No link |
| Workspace, worktree | a lock/globe menu | nothing: its owner's alone, as no contact's agentbook was ever sent one |
| New thread | a public/private picker | Share, filled from the agent, for that thread only |
| New group | a public/private picker | nothing: Share is on the group once it's there |
| Feed post, routine | nothing | nothing: a post goes to the feed, a routine shows on its page |

An agent's list is what its new threads start with. Changing it later leaves the threads already there alone, which the
public/private switch didn't: a thread with no level of its own followed its agent.

## What the link opens

| Thing | The copy has | Left out |
| --- | --- | --- |
| Thread, talk | title, messages, results, plan, pictures in messages | commands, code changes, folders, branches, questions, files |
| Doc | text, tables, figures, pictures | comments, suggestions, docs inside that have no link of their own |
| Page, artifact | the version it's at, rows as they are | writes, live data's queries, connectors, earlier versions |
| Group | title, brief, and the things in it with a link of their own | the names of the rest |
| Task | title, note, due date | threads |

The panel says this in one sentence under the switch, with the thing's own numbers. What a contact is sent is built field by
field in `server/publish.ts`; the copy is built the same way, from a shorter list, so a new field stays home until someone
adds it.

## On the relay

Links are `https://relay.useagentbook.com/open#<kind>/<acct>/<id>` today, and what follows `#` never reaches the relay. A
link for anyone needs an address the relay can answer: a path with a long random id, which isn't the thing's own id.

- The hub signs each copy and sends it when the switch goes on, then again within a minute of a change. The copy stays up
  while the hub is off.
- Switching off deletes the copy. Switching on again makes a new address, so an old link never comes back to life.
- A contact who opens the link goes to their own agentbook, where their role applies.
- Pages carry `noindex`, so search engines leave them out.
- Artifacts run other people's code, so they need a domain that has no sign-in on it: not `relay.useagentbook.com`.
- The relay needs a size limit per copy and per account, a Report link, a way to take a copy down, and deletion of every
  copy with the account. It has 1 GB of disk and one small machine, and anyone with a Google account can sign in.
- The relay can read these copies. Its README and privacy text say it keeps nothing from threads: both change first.

## What was public

**Only you**, as herval decided on 2026-12-19: every public thing went back to its owner, people already on a list stayed,
and no link was turned on. The stored `visibility` is still there and nothing reads it, so no migration ran. An agent that
could see a thing only because it was public stops seeing it until it's put on
([agents-on-things.md](agents-on-things.md)).

The other way was to put each contact of that day on each public thing. Nothing needs it now.

Other hubs and contacts may run older versions. What they send is taken with its `visibility` ignored, and what a contact is
sent has none: an older version shows it as it shows any private thing it was sent.

## What "public" was hiding

Two things reached contacts only by being public, so they had to be able to be shared by name first:

- **Apps, canvases, Sheets and whiteboards.** Nobody on another agentbook could be put on one. Now they can, as a Viewer
  only, which is what public gave them (`onlyViewed`, `server/api/people-spaces.ts`).
- **More than five things a day.** A contacts connection took five asks a day from one person, against strangers, and the
  sixth held back everything else for that person too, comments included. A contact isn't held to it now. One whose
  agentbook is older still takes five a day: the rest of the asks wait, and what isn't an ask goes (`LIMITS`'
  `strangers`, `asksWait`).

## In order

1. **Share on everything** (built). The panel on every kind above, the list on agents, and public/private gone from the
   screens, the server and the agents' tools. Works with contacts only.
2. **The relay's copies**: storage, the page a stranger sees, limits, Report, take-down, the second domain, the README.
3. **Anyone with the link** on threads, docs, pages and artifacts.
4. The same on groups and tasks.

1 stands alone. 3 needs 2 deployed, relay before agentbook.
