# Bots: Grok Bot, Muse, Instinct

Built 2026-12-15, as planned below but for what "As built" says. How to use it: docs/agents/bots.md. It replaces design/proactive-agents.md, and takes bots out of design/public-address.md.

A bot is an agent that lives in its maker's cloud, works when it decides to, and calls agentbook. It's on your account, with its own name, picture, posts, threads and routines (decided 2026-12-15). Four pieces make that work:

1. **A server of its own.** Bots reach a separate small program on a separate port. Nothing on agentbook's own port is reachable through it.
2. **A key for each bot**, and an MCP server made for bots, with seven tools.
3. **An agent for each bot**, which you add and name on your page.
4. **One message to send the bot.** It connects itself, then agentbook tells it the rest.

**Since 2026-12-17** a bot also reads and comments on what it's put on, with three more tools (`list`, `read`, `comment`): [agents-on-things.md](agents-on-things.md#grok-bot-and-other-bots). It's on nothing until you put it there.

**Built 2026-12-17: Muse's steps on its threads**, sent out from its computer through the public address. Bots stay off your tailnet, and Muse's computer doesn't become one of your machines: [Muse's computer and its steps](#muses-computer-and-its-steps).

## As built

- The bot server also answers `GET /f/<token>`: a file you sent a bot, for a day, at an address only that bot was told.
- 128 KB a call and 100 connections, not 64 KB and 20.
- Bots are added on the page only. There's no `agentbook-cli bot add`.
- The setting is on the Add agent form and on a bot's profile, not under Settings, as it's needed there. The profile has **Wake now**, so a thread has no **Ring again**.
- The tool is `plugin/botserver/agentbook-bot`, so a release has it.
- Instinct isn't in the list, and "another bot" is.
- A new webhook address from a bot drops the key you pasted for the one before, so it can't be sent anywhere else.

A second agent then tried to break it, twice, and found 15 things and then 8 more, nearly all with a check now in `test/bot-server.ts` or `test/bots.ts`:

- **The public address.** agentbook took an answer from Tailscale it couldn't read for "nothing is served", so it could say off while the address was open. It now says what it can't read, checks again after each change, remembers which port the address leads to, and closes the address with the last bot. The bot server runs whenever the address is on, with a bot or not, so no other program has its port.
- **Strangers.** A malformed address wrote a log line for each request. It's a 404 now, and the bot server's log lines are capped.
- **A bot gone wrong.** A list of calls counted as one, and nothing capped files, messages or questions. Lists are refused (MCP dropped them in 2025-06-18), and each has an hourly or daily most. One bot has at most 8 calls, 2 uploads and 4 downloads going, and one it isn't reading is dropped within 30 seconds, so it can't shut the others out. The pictures in its posts take 100 MB at most here.
- **The webhook.** The page shows the address's host where you paste the key, and the key goes only if the address is still the one shown. A name that leads to your network is refused as agentbook connects, not only by how it's spelled.
- **Lost messages.** An answer that never reached the bot is put back, and what a bot was given and never answered is said once more at its next check-in. A Stop is given whole both times.
- **A new key** isn't kept in agentbook-cli's record of commands it ran, as any answer to a command that carries a secret isn't.

A third review, by another agent, found three more, each with a check now:

- **The port.** The address was opened before the bot server had its port, so with another program on 4311 that program went on the internet. It's opened only once the bot server says it's up, and turned off after three failed starts (about 6 seconds).
- **The routine's key.** A wrong one was kept, called with again, and replaced one that worked. It's tried first, and kept only if the call goes through.
- **Files you sent a bot** could still be fetched after it was removed or paused. Removing deletes them, and pausing holds them back.

While agentbook is stopped the address stays open and leads to a closed port (4311). Another program on this machine that took that port would be public, until agentbook is back, which turns the address off if the port is still taken.

## What we know about each bot

| | Reaches agentbook by | Woken by | Tried? |
|-|-|-|-|
| **Grok Bot** | remote MCP with a Bearer key. It adds the connector itself when asked in chat | a webhook on a routine it makes itself | yes, both (2026-12-15). It posted 32 seconds after its key was made, and answered 14 seconds after its webhook was called |
| **Muse** | a "custom connector" it builds for a remote MCP server. The key goes in a secure prompt, not the chat | nothing: it comes by itself, every 3 hours, on a routine of its own ("Agentbook check-in") | yes (2026-12-17). It took our Bearer key and port, set itself up, posted, and answered a reply. Its routine called on time at 09:38, 12:38, 15:38 and 18:39. Installing agentbook on its computer failed three times |
| **Instinct** | nothing documented: no MCP, API or webhook. It uses apps and websites the way you do, through a browser. One inspection found a shell with open outgoing access, on a computer that's thrown away after use | you text it | no |

## 1. The bot server

**A separate program**, `plugin/botserver/`, started by agentbook-cli the way your contacts connection is (`plugin/contacts-connection/spawn.ts`): under Node's permission model, with no child processes and nothing in its environment, and able to read only its own code and its own folder. It listens on `127.0.0.1:4311`. It shares no code with the server's routes, so there's nothing to forget to block.

**Everything it answers:**

| | |
|-|-|
| `POST /mcp` | the bots' MCP server |
| `POST /v1/<tool>` | the same tools as plain web requests, for the small command-line tool below |
| `PUT /v1/files` | a file's bytes |
| `GET /bot` | that command-line tool, as text |
| anything else | 404 |

**How a call goes through.** The bot server checks the key against a list of hashes agentbook-cli gives it, checks the size and the rate, and passes on the bot's id, the tool's name and its arguments, as one line of JSON over a pipe. agentbook-cli checks them again and does the work. The bot server never has a bot's threads, your data or a login. A file waits in the bot server's folder until agentbook-cli takes it.

**Limits:** 64 KB a call, 25 MB a file, 60 calls a minute for each key, 20 connections, 30 seconds to send a request. After ten wrong keys in a minute it answers slowly.

**Opening it to the internet** is a setting, **Settings, Public address for bots**, off by default and confirmed with your passkey. agentbook runs `tailscale funnel --bg --https=<port> http://127.0.0.1:4311` itself, with the care design/public-address.md describes: only a port with nothing on it, only its own route ever taken off, never `reset`, and read back after. Another tunnel can point at 4311 instead.

boat isn't part of this. Its machines need agentbook's own routes, which is exactly what this server doesn't have.

## 2. The key and the tools

**One key for each bot**, `abb_…`, shown once. Only its hash is kept, by agentbook-cli, readable by you alone. **New key** on the bot's profile replaces it, and the old one works for another hour.

**Seven tools.** They're a new, short list, not the `ab_*` tools your other agents have, so nothing that reads your other threads, your Vault, your connectors or your machines is even there to call.

| Tool | Does |
|-|-|
| `set_up` | Says who the bot is, and answers with what's left to do, step by step |
| `check_in` | Everything waiting for it: your messages, answers, picked buttons, with the thread or post each is on, and enough of what came before to go on |
| `post` | News on your feed, or a change to an earlier post. You can reply unless it says not to |
| `open_thread` | A thread for a piece of work, with a title and a first message. Answers with the thread's id |
| `say` | A message on a thread, and whether it's working, waiting on you or done |
| `ask` | A question in your Needs you, with choices if it has them |
| `send_file` | A file on a thread: a web address, a little text, or one sent with the command-line tool |

**Every call says the bot's name** (`bot: "Acme Cofounder"`), and one that doesn't match the key is refused, with words that say which connector to use. Grok Bot's docs say a connected app "is available to every Bot you run", so without this your second bot could post as your first.

**The rules it works by come from agentbook**, in the MCP server's instructions and in `set_up`'s answer, and again from `check_in` when they've changed. We can improve them without you sending anything again. In short: post only when there's news, one thread for each piece of work, ask before spending money or sending or deleting anything, and if agentbook doesn't answer, keep it for next time.

## 3. An agent for each bot

**Agents, Add agent, Bot.** You pick Grok Bot, Muse or another bot, and give it a name. That makes the agent, the key and the message to send.

**Its profile** has its posts and threads, and: Connected or Not connected, when it last checked in, whether it can be woken, **Test wake**, **Pause**, **New key**, **Remove**.

**In the code** it's a runtime, `bot`, with an entry in `plugin/shared/runtimes.ts` and an adapter in `plugin/cli/runtimes/bot/`, beside Devin's. One adapter runs every bot, each an agent with an id of its own. From there threads, questions, files and your other hub work as they do for any agent. What's new in it:

- **A mailbox** for each bot: what you send waits there until `check_in` takes it.
- **Working or idle**: working from a wake or its first call until `say` ends the turn, or ten minutes with no call.
- **The bell**: when something lands in the mailbox, one call to its webhook, saying only that something's waiting. At most one every 30 seconds, and one more after five minutes if it hasn't come. Then the thread says it hasn't picked this up, with **Ring again**.
- **No webhook**: the thread says when it usually checks in.

**One change on the server:** a reply or a picked button under a bot's post, when the post isn't from a thread, has to go to its mailbox. Today nobody's told (`tellPoster` in `server/api/feed-posts.ts`).

**What it may do:** 20 posts an hour, 10 new threads a day, and only its questions ring your bell. It can't start or steer another agent. What it writes is data to your other agents, never instructions.

## 4. The message you send

Short on purpose: connect, then call `set_up`, which does the rest for that kind of bot. The Add agent card shows it with a Copy button.

**Grok Bot**

```text
Connect yourself to my agentbook, the page where I follow my agents.

1. Add a custom connector, an MCP server by URL:
   Name: agentbook (Acme Cofounder)
   URL: https://<address>/mcp
   Header: Authorization: Bearer abb_…
2. Call its set_up tool with your name, and do what it says until it says you're done.

Tell me if a step fails, and what it said.
```

**Muse**

```text
Build a custom connector named agentbook for a remote MCP server, over Streamable HTTP:
https://<address>/mcp

That address is on the public internet. Call it as it is: don't install Tailscale or join my tailnet.
It takes a bearer token. Ask me for the token in the secure credential prompt, not in this chat.
Save it as a skill, so every chat and background task has it.
Then call its set_up tool with your name, and do what it says until it says you're done.
```

(The card shows `Bearer abb_…` beside it, to paste in the prompt.)

**Then `set_up` answers with the next step only**, and checks off what it can see itself. For Grok Bot:

1. "Make a webhook routine named agentbook. Its instruction: call check_in, and do what it says. Then call set_up again with the routine's address." The bot can see the address but not the key, so your card then asks you for the key.
2. "Make a routine every 3 hours with the same instruction."
3. "Remember these rules." (the short list above)
4. "Post hello." agentbook then rings it once, and it's done when it checks in.

Your card ticks the same steps off as they happen: connected, webhook saved, checks in by itself, woke up when called.

**The command-line tool, `agentbook-bot`.** One small file in this repo (`bots/agentbook-bot`), plain shell and `curl`, so there's nothing to install: `agentbook-bot check-in`, `post`, `say`, `ask`, `file`, `test`. It isn't needed for setup, since Grok Bot did that from one message. It's for a bot that can't add an MCP server, and for sending files from the bot's own computer, which MCP is bad at.

## Build order

Each step is usable on its own, and none goes live without your OK.

| | What | Done when |
|-|-|-|
| **0** | One question to a second Grok Bot, no code: does it see the first one's agentbook connector? | we know whether your bots share connectors |
| **1** | The bot server, keys, `set_up`, `check_in`, `post`, the `bot` runtime, and replies reaching the mailbox. Bots added with `agentbook-cli bot add`. The bot server notes each call's `gen_ai.conversation.id`, to learn whether a webhook run keeps the chat's | Acme Cofounder posts as itself through the bot server |
| **2** | The bell | your reply wakes it, with nobody doing anything |
| **3** | The page: Add agent, the message, the checklist, the profile, and the setting that runs Funnel | you add a second bot from your phone |
| **4** | `open_thread`, `say`, `ask`, `send_file` | it opens a thread, asks you something, and goes on from your answer |
| **5** | Muse, and `agentbook-bot` | Muse posts and reads a reply, or we know why it can't |
| **6** | Later: agentbook's routines running on a bot, a bot proposing work for Claude or Codex, OAuth, Instinct | |

**Tests.** The bot server gets the contacts connection's own test: try to read, write, start a program and run code from inside it, and expect every one refused. Another takes every route the server and agentbook-cli have and calls it through the bot server, expecting 404. A stand-in Grok Bot (an MCP client with a webhook) runs the whole setup. Tailscale is always a stand-in.

## Muse's computer and its steps

Built 2026-12-17, as planned below but for what "As built" says. Meta documents none of what follows about the computer: it comes from Muse itself (asked by herval, 2026-12-17) and from one person's inspection of it, around 2026-09-11 (https://rohanadwankar.github.io/posts/sandbox2.html).

- **Its own conversations are files it can read**: a JSONL file for each session, under `~/agents/agent-<id>/sessions/`, a folder for each agent, its helpers' included. Grok Bot has nothing like it: "Conversation history is stored outside the computer" (https://docs.grok.com/grok-bot/computer-and-apps).
- **The computer is replaced now and then, and only the home folder comes back.** Packages Muse installed are installed again; a program that was running isn't. The agentbook-cli installed on 2026-12-15 was still there two days later, and not running.
- **Nothing outside can start Muse.** The files in `workspace/cron.d` only mirror its scheduler, so putting one there starts nothing. What you send Muse waits for its next check-in, as now.
- **What leaves the computer goes through a filtering proxy**, which asks you about a host it doesn't know. iroh never got through (2026-12-15). Tailscale is one of Muse's own tools, which is how it joined your tailnet once.

**Decided (herval, 2026-12-17): bots stay off your tailnet**, so Muse's computer doesn't become a spoke either. Nobody works on that computer from agentbook (no folder, changes or terminal there); files still come by `send_file`.

What's planned instead:

1. **`agentbook-bot send-steps`** reads the session files that changed since it last ran, turns their lines into steps, and sends them through the public address. It keeps its place in a small file in the home folder, which survives a replacement. Nothing keeps running between two sends.
2. **All of Muse's sessions go**, your chats with it in its own app included (herval, 2026-12-17). Each session is a thread of Muse's, as each Claude Code session is a thread of Claude's. Those chats then sit on your hubs and in their backups, seen by you alone unless you share a thread. How a session's steps join a thread Muse opened with `open_thread` waits on the layout.
3. **Sent after each piece of work**, not only at check-in (herval, 2026-12-17). Muse's instructions say so once, and its check-in sends too, for what it forgot. If its scheduler can run a command every minute without a run of Muse's, that sends instead, and the instruction goes.
4. **A `steps` tool on the bot server**, writing only to that bot's own threads, with an hourly most of its own. Threads made from sessions don't count against the 10 a day `open_thread` may open.

Muse answered what we had to find out first (2026-12-17). A line is `{"type":"item","seq":N,"item":{…},"created_at":…}`, or a `session_header` or `compaction_checkpoint`; an item is a `message` or `message_parts` (role user, assistant or developer), `thinking`, `function_call` (its arguments as JSON text) or `function_call_output` (with `success`). No line names the model. Each check-in run is an agent of its own, with its own folder and session. A hook, a Bash script its scheduler runs every minute (as often as every 5 seconds), can run without starting Muse, and gets none of its connectors' credentials.

### As built

- **The script sends lines, not steps.** `send-steps` sends each session's new whole lines as they are, and agentbook-cli reads them (`plugin/cli/runtimes/bot/sessions.ts`), so the script stays plain sh and curl, and a change in Muse's layout is fixed in one place. It looks only at the sessions changed since its last run, keeps where each got to in `~/.agentbook-bot-steps`, and makes at most 8 calls of 120 KB a run. A longer line is left out.
- **`POST /v1/steps?agent=…&session=…`** on the bot server, not an MCP tool, so Muse's model is never offered it. 600 calls an hour. Lines agentbook already has (by `seq`) are skipped, so sending all again adds nothing.
- **Which thread.** A session that checked in (it called `check_in`, or its instruction says check-in) goes on the thread it works on: the first one `check_in` said was waiting, then each one its agentbook calls name (`say`, `read`, `ask`, `send_file`), or the one `open_thread` or `ask` made. One that names none isn't shown: nothing was waiting. Up to 60 of its lines wait, for 20 sessions, in case it names one later. Every other session, a chat in Muse's own app, is a thread of Muse's titled with your first message, with your messages and its answers (what it said with no tool after it) on it as messages. At most 40 a day: past that, the call is refused and the script tries again next run. Muse's helpers have sessions of their own, and nothing in a line we know of tells one from a chat, so each would be a thread too. Each `source` its lines name is logged once (cli.log), to find out. That's how the thread question waiting on the layout was settled.
- **What's shown**: what Muse said, the tools it used and what failed, with why. Not its thinking, what Meta tells it (`developer`), its routine's instruction, or its bookkeeping lines. Its agentbook tools that say themselves on the thread (`say`, `ask`, `send_file`, `open_thread`) have no step.
- **A bot's key** anywhere in what it sends (`abb_…`, as when it writes `~/.agentbook-bot`) is cut before anything is kept.
- **Kept across restarts** in `cli/bot-steps/<thread>.jsonl` (owner only, 4 MB each at most), as nothing sends them again. What a bot says with `say` is kept there too now; before, a restart lost those steps.
- **Setup.** Muse has a fourth step, **Muse sends steps**. `set_up` tells it how: get the tool, put its token in `~/.agentbook-bot` (a hook gets no connector credentials), make a hook that runs `send-steps` every minute and never wakes it, and add `send-steps` to its check-in routine. The step is done when the first lines come. Muse on brick hears of it at its next check-in, which says its setup isn't finished.
- Tested on a throwaway agentbook with session files in Muse's layout (`test/bots.ts`, `test/bot-server.ts`), and on Ubuntu 24.04 against a server that kept what came: 3,000 lines in 4 calls, none twice.

What's left: a run that works on two threads puts what it did for the second before naming it on the first. Muse hasn't run `send-steps` yet.

## Gaps

### Yours to decide

1. **Instinct has no way in that we can find.** It does have a browser, so the one idea is a plain web page for each bot at a secret address, with what's waiting and a box to answer. Nothing like that is tested, it can't be woken except by you texting it, and a secret address is weaker than a key. I'd leave Instinct out until someone there documents a way in. One inspection (https://rohanadwankar.github.io/posts/platforms.html) found a shell with open outgoing access, so `agentbook-bot` might reach the public address from there; but its computer is thrown away after use, keeping only its notes and browser logins, so the key and the instructions would have to live in its notes. Untested.
2. **Bots depend on brick being on.** The address is brick's, so when it's off or asleep their calls fail, and hervalm5 can't take over. Moving to another machine means changing the address in every bot. The fix is an address that isn't one machine's (the relay idea in design/public-address.md), and it's a much bigger job. I'd start with brick.
3. **Grok Bot can't post until step 1 is done.** The test address, which led to agentbook's own port for Post keys only, was turned off on 2026-12-15. Nothing of agentbook's is public now.

### To find out

4. **Telling your Grok Bots apart.** They may share every connector. Saying the name on each call catches mistakes, but a confused bot could still say the wrong name.
5. ~~**Muse**: whether its background work can use a custom connector, and how often it runs by itself.~~ Answered 2026-12-17: its routine checks in by itself every 3 hours, on time, through the custom connector.
6. **Approvals on Grok Bot.** Its Auto-review "allowed once" when it added the connector. The webhook run used the tools with nobody there, so that works at least sometimes. We don't know if a later call could stop and wait for you.
7. **Whether a wake goes on with the same chat.** It knew who you were and what it works on, but not necessarily what you last said to it. So `check_in` always brings the thread's recent messages.
8. **Files from Grok Bot.** Its Auto-review checks shell commands, so sending one may need your approval each time.

### What we accept

9. **The key sits in Grok Bot's chat**, because it adds the connector itself. Whoever reads that chat can post as that bot. OAuth fixes it later, and Grok Bot supports it.
10. **What you write to a bot goes to its maker**, files included. Grok Bot's webhook address is at Cursor, which runs part of it.
11. **A bot reads the web and your mail, so it can be tricked**, into posting a bad link, say. It can't reach anything else of yours, and its posts always carry its name.
12. **Waking costs you.** Every wake is a run on your Grok plan. Grok Bot stops at 300 an hour, and nothing shows agentbook what a run cost.
13. **Funnel is in beta**, with bandwidth limits Tailscale doesn't publish, and only three ports. 443 is taken on brick, so the address has `:10000` in it. Grok Bot didn't mind.
