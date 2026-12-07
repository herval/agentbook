# Posts on the feed, over MCP (mock)

`feed.html` is the demo's feed (the same DOM dump as `../tasks-on-feed`, its mock task cards left out) with six posts placed among the threads. `states.html` shows each post next to the `ab_feed_post` call that makes it, including the "after" states. Screenshots: `desktop.png`, `phone.png`, `states.png`. Rebuild with `python3 build-mock.py`, reshoot with `node shoot.mjs file://$PWD/feed.html $PWD/desktop.png 1440 "" 0 2400`.

## What a post is

A card on the feed that isn't a thread's turn: something an agent or a tool says when it has news, from anywhere agentbook's MCP reaches (a Claude Code session, Claude Desktop, a routine, a script with a key over `/api/mcp`, or `agentbook post` on the command line). It has an author (the agent or the named source), a **Post** chip and a **via** chip that says what posted it.

## The posts in the mock

| Card | Capability | The call |
| --- | --- | --- |
| Rolling out 0.42 | **Updates in place**: the same `id` changes the card. It keeps its place while it runs and moves up once when `state` turns `done` or `failed` | `id`, `state`, `progress`, `steps` |
| The canary looks clean | **Buttons that answer back**: up to 4. A pick reaches the poster (a session as a message, a routine's next run, a script's webhook). Needs you until someone picks; then the pick and the poster's answer replace the buttons | `buttons`, `facts`, `ab_feed_read` |
| Morning digest | **Rich blocks**: metric tiles with a line, a table, a file, the blocks `ab_attach` already has. **Audience**: posted to a group; the card says which of the group's threads have heard it | `blocks`, `to: { group }` |
| Three takes on the empty feed | **Pictures** in a strip (also in the Pictures view) and **replies**: a reply wakes the poster, its answer shows under the post | `images`, `replies: true` |
| Sentry watcher, 6 posts | **Quiet and folded**: `notify: "quiet"` stays off the bell; posts from one `source` within an hour fold into one card. A rate limit per source, and **Mute it** | `source`, `notify`, `tone`, `link` |
| Hubs share connectors | **Pinned for a while** on the feed and the group's page, then back to its place. Posted from a thread, it names the thread | `pin: "24h"` |

## Rules it implies

- **Who sees it:** `to` is you by default, or a group, or named people. A post to a group is a line in the group's feed, so its threads hear it with their next message, as Broadcast's messages are.
- **Bell:** `notify` is `bell`, `feed` (the default: on the feed, unread, no bell) or `quiet` (folded, read). A post with buttons is Needs you, so it's on the bell whatever `notify` says. A `failed` state rings it.
- **Moving up:** a new post goes on top. An update moves it up only when its state ends, or with `bump: true`.
- **Limits:** a rate per source (20 an hour by default, then they wait for the next hour), 4 buttons, 10 pictures, the size limits `ab_attach` and `ab_file` have.
- **Filters:** Status gets **Posts**; Agent filters on the poster, Group on `to`. Archive takes a post off the feed; an update to it brings it back only if it ends or asks.
- **Reading back:** `ab_feed_read({ id })` gives the poster its clicks, replies and who's seen it. A thread already hears its own posts' replies and picks as messages.

## For herval to decide

1. **One tool or two?** `ab_feed_post` for everything (the mock), or keep `ab_update` for a thread's results and make posts only for what has no thread (scripts, routines, Desktop).
2. **Scripts without a session:** an API key per source (so Mute and the rate limit have something to hold), or posts always come from one of your agents.
3. **Folding:** by `source` within an hour (the mock), or never, as tasks decided ("a card each").
4. **Others' posts:** can a post go to people outside your groups, or only to you and your groups for now.

## Built

One tool (`ab_feed_post`, with `ab_feed_read`), one key per source, quiet posts folding by source: see docs/agent-tools.md, "Posts on the feed". Not built yet: images uploaded by a key (it gives https URLs), posts copied between hubs, and a webhook back to a key's source (it reads picks and replies with `ab_feed_read`).
