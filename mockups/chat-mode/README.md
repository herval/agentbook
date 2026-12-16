# Chat mode (mock)

**Replaced** (2026-12-16) by [chat-threads](../chat-threads/): herval found a channel of thread summaries confusing, and nothing like chat. What's below is how it was.

**Built** (2026-12-15) as Chat in the feed's Show as menu: `web/views/feed/Chat.tsx`, its logic in `web/lib/chat.ts`; [docs/threads.md](../../docs/threads.md#the-feed-as-a-chat) says how it works. Where the mock asked, it went with its defaults: the reply leads, sorted by last reply, agentbook's colours. It differs from the mock in seven things: a message's name is its thread's title, with the bird after it, and the thread box under it has only its length, branch and files (with the title down there, herval couldn't tell which was which); there's no bar of machines down the edge (herval took it out once it was built; your agents' panel has them by machine); a channel is the feed's own filters, so the top bar says it and the composer follows it; opening a channel doesn't mark it all read, a message is read once it's been on screen a moment; only the first of a thread's questions shows on its message; the open thread is plain words, with no cards (herval found those and their folds confusing in a chat), so a subagent and a guest are a line each there, and the replies its agent suggests are a row over its box; and an agent you bring in or a side thread shows on its host's message only while it wants something, works, or has spoken since you last wrote.

The feed as a Discord: each thread is one message in a channel. `index.html` is a page of its own (`chat.css`, `chat.js`, `data.js`), not a dump of the demo: its threads are the demo's, shortened. Open it in a browser; nothing is sent anywhere. Screenshots: `desktop.png`, `discord.png` (Discord's colours), `phone.png`. Reshoot with `node ../feed-posts/shoot.mjs file://$PWD/index.html $PWD/desktop.png 1440 "" 0 900`.

The dark strip on top is the mock's own. It flips three things: agentbook's or Discord's colours, who leads a message (the agent's reply, or your ask), and the order (last reply, or start).

## What is what

| In Discord | Here |
| --- | --- |
| Servers (the rail) | Your machines, and Home for all of them; picking one narrows everything to it |
| Text channels | Workspaces with their folder icon (no #), then groups with their emoji. On top, all threads and needs you |
| Threads under a channel | The ones working now, with a green pulse |
| Direct messages | Agents with no workspace (OpenClaw's) |
| A message | A thread: its bird as the name, its agent as the tag, its latest reply as the text |
| The reply line over a message | What you asked |
| The thread box under a message | The thread's title, how many messages it has, its branch; opens it beside the chat |
| Nothing: Discord has none | Subagents. They're never a message of their own: while they run, a line each under their agent's message (square faces, where threads' are round), then one line saying they finished. In the thread, a card each, which opens to its words and steps, with Stop and a way to ask its agent about it, as in the app today. A channel's thread row counts the ones running |
| Someone you @ into a thread | An agent you bring in (a guest). A thread of its own, so it has a bird, a round face and its agent's tag. Under its host's message, a line with the last thing it said; in the thread, a box with its words and its own reply box, never mixed with its host's (decided 2026-12-05 for the app). When it asks you something, its host's message turns yellow with its question. `@` in a thread's box lists who's in it, then who you can bring in |
| An @mention (yellow) | A thread that needs you, with its question and buttons; channels and machines count them |
| An embed | A pull request, with its checks |
| "is typing…" | Who is working in this channel |
| The New line | Where you left off in the channel |
| The member list | Agents by machine, and what each is doing |

The box at the foot starts a thread in the channel you're in. `@` picks who answers, as does the agent button; in a direct message it's always that agent.

## What it asked herval

1. **Who leads a message:** the agent's latest reply with your ask over it (the mock's default), or your ask with the reply in its thread box.
2. **Order:** by last reply, so what's new is at the bottom (the default), or by start, so a message never moves.
3. **Colours:** agentbook's (the default) or Discord's.
4. **The rail:** machines (the mock), or the app's sections (Feed, Tasks, Pages, Notes). With the rail as machines, the sections need a menu.
5. **Where it lives:** a seventh view in the feed's Show as menu, filling the window as the Workbench does, or the app's home.

## Not in the mock

Plans, diffs, files, the terminal and previews: an open thread would link to its own page for those, as it does today. Pages, tasks and people's posts aren't messages here. Archived threads, and loading older messages as you scroll up.
