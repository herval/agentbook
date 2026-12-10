# Release notes

## v0.4.1

Highlights:

- Every hub keeps the whole picture: workspaces, group links, what you set on threads and agents, thread files (up to 2 GB), profiles and pictures, connectors, feed posts and contacts now go page to page, so an archive or a picture set on one hub shows on all.
- One hub is your primary: it runs your door, connector syncs and pull request reads, and the others leave them to it.
- Security: the audit's critical, high and medium findings are closed, among them ACP tool and session checks, spoke isolation, signed post modes, Host checks and key replay.
- Agents: an MCP tab on an agent's page lists its MCP servers for every runtime; agents and anything with a key can post on the feed over MCP; messages route between agents, their subagents and agents a person names; an agent that lacks an account or connector drafts a handover whose button brings another of your agents into the thread.
- Threads: Steps, Where the time went, Files and Tasks move to the side column, and a thread shows as live or Needs you while a thread under it works or waits.
- Groups hold pages and notes, Notes is a Broadcast (it asks once more past 10 threads), and the sidebar shows what agents are working on under their rows.
- A clone can follow main a commit at a time (`agentbook-cli update main`); releases stay the default.
- agentbook refuses Node 23, whose SQLite lacks FTS5, and starts its page on Node 24 instead.

Changes:

- Use made-up names in tests, mockups, screenshots and docs ([865f8123](https://github.com/herval/agentbook/commit/865f81235abc3373cc8ab6022af17c46c5edca0f))
- Keep a guest card's bubbles inside the card on a phone ([773c5f99](https://github.com/herval/agentbook/commit/773c5f9948692a023cac01b6454be68d76d963fc))
- Subthreads never get a feed card of their own ([a1cfc768](https://github.com/herval/agentbook/commit/a1cfc76851954ef95ca4ed876e4f002ae80a8780))
- Mockup: a thread's Steps, Where the time went and Files in its side column ([61c10a72](https://github.com/herval/agentbook/commit/61c10a728607e80e6feec223b2673005001957b7))
- A thread's Steps, Where the time went, Files and Tasks move to its side column ([2750056c](https://github.com/herval/agentbook/commit/2750056c640c80a7cb02cb0a4b66dd7c15c9e214))
- Keep a list of hubs that comes before a machine can take it ([1b13639d](https://github.com/herval/agentbook/commit/1b13639d8cb9fcf70ac3efec9d179d7ff4c996f0))
- An agent's Routines list has agentbook's routines it runs, and OpenClaw's right ([6ca5d693](https://github.com/herval/agentbook/commit/6ca5d6933a678ab4b9042fdba28a0a684f10a2a7))
- By a machine's name, mean the device that isn't gone ([00ef7d4c](https://github.com/herval/agentbook/commit/00ef7d4cec08705728e2936a17511bd157f73933))
- Give each screen its own scroll place, so a thread's scroll doesn't carry into the Feed ([da507433](https://github.com/herval/agentbook/commit/da507433fac3b9a387c25ca598b979a0cd54772b))
- Hand a page's machine only a list of hubs newer than its own ([631e9c2f](https://github.com/herval/agentbook/commit/631e9c2f2aeea3d2e98e2b725ed8b8aaa6f107e6))
- Forget an unlinked machine's page passkeys, spoke or not ([2897ad8a](https://github.com/herval/agentbook/commit/2897ad8a33addcacc5e123ea1a57ce06cd51e54c))
- Stop the machine's info and log upkeep from blocking the page for seconds ([a18371f8](https://github.com/herval/agentbook/commit/a18371f82f7bf74ff4ba0b845c043296a9031336))
- Keep a read's answer behind the ops waiting to go up ([72606397](https://github.com/herval/agentbook/commit/72606397a170f7fe408cbf1923560dda0c38fc56))
- Dismiss a machine's "Brought in" card on the machine, so it's gone from every page ([1e9bfd58](https://github.com/herval/agentbook/commit/1e9bfd58eb1d0bb6a9747c5cf91345443cb94b05))
- Send workspaces page to page, so another machine's page lists them for its agents ([6e62ed7c](https://github.com/herval/agentbook/commit/6e62ed7c07198c39fbe9c6ac4a2ba5d35f06dd85))
- Send group links, your own threads and subthreads page to page, by each page's ids ([7db2eb93](https://github.com/herval/agentbook/commit/7db2eb937a7f1d7c6088882aa57f3d46cc36b556))
- Tell a group what a thread did from one page, now that every hub keeps its threads ([e73ab21f](https://github.com/herval/agentbook/commit/e73ab21fe99926201d938a3450270125ee394ada))
- Let a clone follow main a commit at a time, so a machine runs what was just pushed ([9b878ad6](https://github.com/herval/agentbook/commit/9b878ad6c5588eb6e7615a0841328a7f81a4e0f7))
- Use made-up names in an OpenClaw comment ([d6762a00](https://github.com/herval/agentbook/commit/d6762a00ba1259a34761c105a90c7685a867c7b5))
- Close the audit's critical findings: ACP tool and session checks, signed post.mode, spoke isolation ([90eb2d89](https://github.com/herval/agentbook/commit/90eb2d89abbdc6950971b6a9e67e236c67777eb3))
- Close the audit's medium findings: steering files, git sign-in, peek ranges, search and skill leaks, key replay, IPv6 ([9a3b6898](https://github.com/herval/agentbook/commit/9a3b689889ab7a9e6732c08bdf3926fc6f585105))
- Send what you set on threads and agents page to page, so an archive on one hub shows on all ([61dfc79f](https://github.com/herval/agentbook/commit/61dfc79f112291adccc98506f6c49b9a59e30d98))
- Hand a page's machine one list of hubs at a time, so two machines linking at once don't make it refuse one ([c804b8e8](https://github.com/herval/agentbook/commit/c804b8e8af3ed1c7e1afa1c5282b0aa89b0d5e18))
- Send your name, bio and picture to every page of yours, so a picture set on one shows on all ([f07387fb](https://github.com/herval/agentbook/commit/f07387fb70b259165a4f78b366c63fc6ebf809a4))
- Let agents in a shared thread ping each other with no setting to turn on ([36993dcf](https://github.com/herval/agentbook/commit/36993dcf76fd73bbfc7621508b20e68529c3761d))
- Show a thread as live while a thread under it works ([34cd6969](https://github.com/herval/agentbook/commit/34cd69696b63e0bc33d0e5c559f82adcbc91b547))
- Send the picture and bio you or an agent gave it to every hub, so an agent looks the same on every page ([24d52567](https://github.com/herval/agentbook/commit/24d5256776609fe64bad8afcd64ad5dc9f2f1fa9))
- Show a thread as Needs you while a thread under it needs you ([e76e39ca](https://github.com/herval/agentbook/commit/e76e39cad8f10345957c27e6647e5bd559cb3c9b))
- Close the audit's high-severity findings: unprivileged /work builds, local.key everywhere, routine.ok scope, Host checks ([bb6f1db5](https://github.com/herval/agentbook/commit/bb6f1db5b0877862bda848e3f9dcc7798949030b))
- Send every thread file to every hub, up to 2 GB, so a hub keeps it whatever happens to its machine ([9b493774](https://github.com/herval/agentbook/commit/9b4937747a94b259e87a8e188adf3aa0188dceda))
- Let any hub's agents start a thread on a page, and keep a page's agents on their own machine on every hub ([7773feb6](https://github.com/herval/agentbook/commit/7773feb6457b15675a270e8c0c91e816bce38380))
- Let agents put a thread in a group and archive their own threads ([b480ba70](https://github.com/herval/agentbook/commit/b480ba706c2c374bd030f254cef6ca793544f5e4))
- Count a woken session as idle from its wake, not its last turn ([1de65931](https://github.com/herval/agentbook/commit/1de659314282f6066f119baed5eab5a402f96ed1))
- Put pages and notes in groups, make Notes a Broadcast, and list every thread's pull requests and tasks ([94bc8661](https://github.com/herval/agentbook/commit/94bc86614fe4228d6918fe0085bf3d2204c415f0))
- Ask once more before a Broadcast to more than 10 threads ([6f1e1de8](https://github.com/herval/agentbook/commit/6f1e1de8be5a7ce81b78968e300f81896633be2d))
- Fetch a command's files from the page that sent it, and let a start that didn't start go again ([90241ef3](https://github.com/herval/agentbook/commit/90241ef34bd90d3aaa3c170528e7077e38a1badd))
- Show where a pull request stands on every hub, and say which connector to set up where one is missing ([d2d35e6e](https://github.com/herval/agentbook/commit/d2d35e6ec56e7c93440d219df9e90ca55d09c4a2))
- Share connectors with every hub, and run each one's syncs on one hub ([0add7b82](https://github.com/herval/agentbook/commit/0add7b821d60cbf98c368fe7c91cbda634869417))
- Run a test on its own from a session as all.ts runs it, without that session's variables ([5ec1d189](https://github.com/herval/agentbook/commit/5ec1d189410566f7e82530338df4b4f6004e88ea))
- Show the groups, pages, dashboards and notes agents are working on under their rows in the sidebar ([5a62ce58](https://github.com/herval/agentbook/commit/5a62ce58082b73118b0aef07ecb294eda506b32f))
- Mock up posts that agents and tools put on the feed over MCP ([1763f3e3](https://github.com/herval/agentbook/commit/1763f3e31f9d4befe0731d2e584579511da07742))
- Let agents and anything with a key post on the feed over MCP ([bf5ce514](https://github.com/herval/agentbook/commit/bf5ce514069d07267ef74fd2a7b81486077dd0e8))
- Send posts on the feed and their keys to every hub ([9d39dd9c](https://github.com/herval/agentbook/commit/9d39dd9c4022f407f65afc7f9604910f41b49dc3))
- Start a machine's iroh endpoint again when it stops on its own ([b7612722](https://github.com/herval/agentbook/commit/b761272252c519b321f67720a2fef6611f45689d))
- Refuse Node 23, whose SQLite has no FTS5, so agentbook's page starts on Node 24 instead ([61809104](https://github.com/herval/agentbook/commit/61809104ae5b8e223a96b60c5e51ece8f5469101))
- Ask a guest to check with the person before it commits, stashes or resets in another agent's folder ([10df95e0](https://github.com/herval/agentbook/commit/10df95e02abf2e3ef263b23dd2c92bc04be72614))
- Give pages, groups and notes the same face as people and agents, pictures included ([6f072bd6](https://github.com/herval/agentbook/commit/6f072bd67cc4b839b0c27d33bfa14c9ef71241d4))
- Ask for the passkey when a routine's change is saved from its form, and again when it's saved as it was ([80d0b8cc](https://github.com/herval/agentbook/commit/80d0b8ccfffbaef6e170ee4132bacbc629aca3fd))
- Reconnect the page's live stream when the check before it is never answered ([091edf0b](https://github.com/herval/agentbook/commit/091edf0bf2e60b32b2cf58f36a23e17994975fe5))
- Send a machine's files from before hubs to its hubs, once its own copy is gone ([6d0fd519](https://github.com/herval/agentbook/commit/6d0fd5190bbcf5304d7603f598f32c6634c2e5c4))
- Drop a machine's copy of a file its agent made once its page and every hub have it ([55b16cba](https://github.com/herval/agentbook/commit/55b16cba4e844672d536696644064e97fcac22a2))
- Show an agent's MCP servers on its page, in an MCP tab beside Skills ([5c2f9976](https://github.com/herval/agentbook/commit/5c2f99769cbf380ce456aa33676f9a530de4cea2))
- List every runtime's MCP servers the same way, not only Claude Code's ([bd6f1d9a](https://github.com/herval/agentbook/commit/bd6f1d9a55050b0bc5527c50eb9ef42494d364c0))
- List an agent's MCP servers when agentbook starts, not only as a turn starts ([4b66612e](https://github.com/herval/agentbook/commit/4b66612ef14cc49e708e98218e0e222b530984f5))
- Route messages between agents, their subagents, and agents a person names ([94f25edc](https://github.com/herval/agentbook/commit/94f25edc53ccb2ed65bfec1616ca5a39c1b85af8))
- Find an agent a person named on another of their pages ([7a82a5b4](https://github.com/herval/agentbook/commit/7a82a5b483489dab797d55c0a9d8eb17c2467487))
- Keep a sleeping session's subagents on its page after agentbook restarts ([9d36e261](https://github.com/herval/agentbook/commit/9d36e2616ca8a54e28cab3187fac79acabb9cd59))
- Hand work to another of your agents with one click ([7b66db77](https://github.com/herval/agentbook/commit/7b66db77ed940b75ee338039106b9ac0bca84453))
- Stop tinting unread rows in the compact feed ([ba1b562d](https://github.com/herval/agentbook/commit/ba1b562d041b30e4787b6c2f5674b61ae8b9cb2c))
- List only the threads that are going in ab\_show ([89a57dc6](https://github.com/herval/agentbook/commit/89a57dc6c1dc699a32166b47a6d1d7cd62c2aaa0))
- Keep the task card's failed-launch rule beside its other thread rules ([610e8680](https://github.com/herval/agentbook/commit/610e8680db6933877be29cece17c3ca7e785caf7))
- Keep a logged-out machine's agents off the sidebar, and stop clipping machine names ([8ece4b2f](https://github.com/herval/agentbook/commit/8ece4b2f9ba2c7e9355e74a2f2694f0de6130d2f))
- Plan how contacts from other agentbooks reach every hub ([3da6f64d](https://github.com/herval/agentbook/commit/3da6f64d861f5a0f80a7f36a3c2523c41e09d1d0))
- Copy your door and contacts elsewhere to every hub ([b1b8c1eb](https://github.com/herval/agentbook/commit/b1b8c1ebb101b957128b4c04cff5d542de767d5c))
- Plan one primary hub that runs the door, syncs and pull request reads ([426e08a7](https://github.com/herval/agentbook/commit/426e08a75399b281777460fe900666a5e252c1d0))
- Take OpenClaw agents deleted from their gateway off agentbook's lists ([554397ae](https://github.com/herval/agentbook/commit/554397ae3ac188611232a9d9fd4e948ce331a920))
- Keep the web app from crashing when a card's guest shows: a thread's file count isn't its files ([41133aba](https://github.com/herval/agentbook/commit/41133abaf51d9d10fae7636f6b7eb6a4f49ac5fb))
- Let the backup test clean up the unreadable lost+found it makes: chmod it first ([6836560d](https://github.com/herval/agentbook/commit/6836560de551b7f2207044a84c59518472532f4e))
- Keep tests from depending on whether the checkout they run from is an install ([78eaae50](https://github.com/herval/agentbook/commit/78eaae50cee7735f5eb60ef7435ebf446851cd74))
- Make one hub your primary: it runs your door, syncs and pull request reads ([0fe53e23](https://github.com/herval/agentbook/commit/0fe53e236fb3f9e9e180ae0356ba0b144cb977fe))
- Say once that a machine acts as your primary ([b84819e6](https://github.com/herval/agentbook/commit/b84819e6deeea6a1970aa5930c61b21ac577b995))
- Send your door's copy again to a page that refused it only once something changes ([980a3c88](https://github.com/herval/agentbook/commit/980a3c88098c7a9dc16ac0e2f6336e6445d9abb2))
- Don't start the door again on a machine that just handed it to your primary ([b0a39cda](https://github.com/herval/agentbook/commit/b0a39cdaad33fba79dd3c0fedf3dcc333dc25f0b))
- Expect the Primary option on a machine's card in the hubs UI test ([ccb0db2d](https://github.com/herval/agentbook/commit/ccb0db2d72a7c4a0a8b32cf82dffdfdc822576c5))

Merge commits

[666a212b](https://github.com/herval/agentbook/commit/666a212b46343391269475b26ac3ec0a5120bec3), [200d4aaf](https://github.com/herval/agentbook/commit/200d4aaf03c00e1c55fa08173599a5589511794a), [31b01e40](https://github.com/herval/agentbook/commit/31b01e40b336028e3790b9f691fbbc183e148186), [51f3c1f4](https://github.com/herval/agentbook/commit/51f3c1f4588e76bb9dd75259a49831a0b0dc9d1d), [8660aa0d](https://github.com/herval/agentbook/commit/8660aa0ddefab75285175f74a75bce82688284b0), [ef7e284d](https://github.com/herval/agentbook/commit/ef7e284d2b9c0b75f8e15af28c3eb8f27a85ea95), [eaceed33](https://github.com/herval/agentbook/commit/eaceed33d7f6f48818626fc01f5cc58241508708), [dd087c5c](https://github.com/herval/agentbook/commit/dd087c5ceb49020a3303193402de99d1efcd39b4), [9657bdef](https://github.com/herval/agentbook/commit/9657bdef72950536f1f1a892d93b50f7f7866b7b), [ffdca648](https://github.com/herval/agentbook/commit/ffdca648e79165165e80a307b66b51ff905eb034), [4ff7565d](https://github.com/herval/agentbook/commit/4ff7565d1b92600f3e8dbc0f4f4e94dcfa1f1f7f), [339f225d](https://github.com/herval/agentbook/commit/339f225d9f0dfaec55db7a70d6e8b5ab0aad4f2c), [289e50aa](https://github.com/herval/agentbook/commit/289e50aa67ead2e610e26172c9b9e8b73f82ae44)

## v0.4.0

Highlights:

- Hubs and spokes: each machine is a hub, which keeps every machine's threads and work, or a spoke, which keeps only its own. Roles are signed with your passkey, and nothing changes until you sign a list of hubs.
- The Machines tab is a card per machine: its role, agents, workspaces and threads, why it isn't syncing (with Retry), what waits for it, and its Access and Activity in a sheet. A machine you unlink leaves your Machines, Agents and Workspaces tabs.
- A sandboxed installation: `agentbook-sandbox` runs agentbook in a macOS VM, with its page on your tailnet and a folder of your Mac's shared in as its dev folder.
- A faster page with thousands of threads: the sidebar's JSON drops from 937 KB to 50 KB, live pushes are halved, only what changed is redrawn, and the terminal loads only when one may show.
- Thread pages keep Thinking, Diffs and Raw output in their actions row, and guests get a card of their own in the conversation.
- Phones: text follows the phone's text size, Enter makes a new line there (a computer still sends with it), and menus open above the keyboard.

Changes:

- Give guests a card in the conversation, and a name while they start ([b1de7bd2](https://github.com/herval/agentbook/commit/b1de7bd29573f59220a22f3e48b78a3634949a9e))
- Put a thread page's Thinking, Diffs and Raw output switches in its actions' row ([d11e027a](https://github.com/herval/agentbook/commit/d11e027af3c9aabf5d210e7a3adb1814cca8f907))
- Make Thinking, Diffs and Raw output buttons that stay pressed while on ([b36353ec](https://github.com/herval/agentbook/commit/b36353ecb0c95b690cdb3336b4eecc785a576b49))
- Name an agent's replies by its thread's whole name, bird too ([001399e3](https://github.com/herval/agentbook/commit/001399e369150c7158f0f7ebfc0857c3d34d84e6))
- Show what a step names by name, and the picture it saw on its row ([2fdf1c4d](https://github.com/herval/agentbook/commit/2fdf1c4d7fcffef295b7eb3c0d3519e555ff5bfc))
- Make the Workbench look like a desktop agent app, with Assets, Terminal and Preview panes ([510f6d2f](https://github.com/herval/agentbook/commit/510f6d2f69c7799ee8b61b8015fd9c9fc828b0c9))
- Show a queued message's Send now and Remove on a phone ([114f6a62](https://github.com/herval/agentbook/commit/114f6a62a32dd6ac450172779a926cb851305926))
- Keep an answered question as it was asked, with your pick marked ([6f134dfa](https://github.com/herval/agentbook/commit/6f134dfa52e0d4043e292bfc540868d287c1d716))
- Center a thread page's action row, and drop "N hidden" from its toggles ([f69c6cd6](https://github.com/herval/agentbook/commit/f69c6cd629953ab563d66a4182fd719e07f9589a))
- Keep a thread page's action row on one line on a phone, its buttons as icons ([47420799](https://github.com/herval/agentbook/commit/474207998d04140523ef9507bcccdf0bc0e40b27))
- Space a thread page's action buttons out across the row's width ([8ce6c21c](https://github.com/herval/agentbook/commit/8ce6c21cba04df849be59502e7f6a8dccec9da1b))
- Keep Pin, Hide and Archive's words on a phone, only the toggles as icons ([e31b95dc](https://github.com/herval/agentbook/commit/e31b95dcaadf4f37738b67d22dacecb98ccc9a1f))
- Put a line between a thread page's actions and its toggles ([242ef064](https://github.com/herval/agentbook/commit/242ef064a89c081f8e64402f4c37a9262fc2d178))
- Keep a thread started on a workspace's page there, not off to the Workbench ([23fe0088](https://github.com/herval/agentbook/commit/23fe008876462dc9f9aeb5d7c952a0b66d84f0fa))
- Put the Workbench's Thinking, Diffs and Raw output in its thread's top bar ([24b05622](https://github.com/herval/agentbook/commit/24b05622ad686b89ffef56b4cb5b4f001c64fd5a))
- Add Archive to the Workbench thread's top bar ([8d98fc88](https://github.com/herval/agentbook/commit/8d98fc88335f9cf481b9d5b6611d7addd4e79cff))
- Give the Workbench a plain About: no cards, fit to its pane ([8c27c1c5](https://github.com/herval/agentbook/commit/8c27c1c50dd4a3b654103d6ee50fb737ea9aabb1))
- Trim the Workbench's About to what its bar and tabs don't show ([47a7438f](https://github.com/herval/agentbook/commit/47a7438fe8f33ceb0673e1a5a48fa0d612bbf4ea))
- Archive a thread from the Workbench's rail ([a506f06b](https://github.com/herval/agentbook/commit/a506f06b4d5ad838bdaa163854df636983915de2))
- Fit the Workbench to narrower windows and phones, its panes as drawers ([3783432c](https://github.com/herval/agentbook/commit/3783432c55e0c6ab381ab4462ba533318678ae25))
- Share one archive check between the Workbench's top bar and its rail ([061b4d83](https://github.com/herval/agentbook/commit/061b4d8321d3245b0783418a6e553a4713210664))
- Don't show a start as failed once Trust started it, or once it's archived ([41775214](https://github.com/herval/agentbook/commit/41775214905b360c3e414cb5d4bd61ccce0fe4c7))
- Open the feed's sheet from a page's threads on a phone ([38ac3ffd](https://github.com/herval/agentbook/commit/38ac3ffd783c716b984d635657e04eaf7f631ab2))
- Split the README into docs/, with a short front page ([e4ad72bb](https://github.com/herval/agentbook/commit/e4ad72bb35c961834a1cca16036e7b01bf2a8f99))
- Keep a picture comment's box on screen while typing with a phone's keyboard up ([3d64b613](https://github.com/herval/agentbook/commit/3d64b613fb6c4730f66b6ca2e72bc128787186a7))
- Open the composer's menus above a phone's keyboard, where they belong ([a0e9d769](https://github.com/herval/agentbook/commit/a0e9d769536247e64163a4beafda4aeb86be0a32))
- Show the Workbench's files and diffs whole: boxes back, lines wrapped, no fade ([d3c6c773](https://github.com/herval/agentbook/commit/d3c6c7737a7f34150352d5cb85cd2d624a59bdf2))
- List the Workbench rail's done threads instead of folding them under "N done" ([063b89ac](https://github.com/herval/agentbook/commit/063b89ac6fdee04a8e694723066b6b6b41ead7a4))
- Fold the Workbench's diffs at 12 lines again, with Show all and no fade ([eac0389f](https://github.com/herval/agentbook/commit/eac0389f64bfb4d2e2e049c12746635abadb65d6))
- Show a guest's files in the thread it's in, not "Sent a file" ([46ab9e1d](https://github.com/herval/agentbook/commit/46ab9e1dd428a25f865234aa1831562e6cf435b7))
- Let a thread page's lone action fill its row on a phone, as Unarchive does ([1470da0c](https://github.com/herval/agentbook/commit/1470da0c3d1c52ed65b2681e3228e3ac0a7a0473))
- Make Enter a new line in reply and post boxes, and ⌘Enter send ([e8bc488f](https://github.com/herval/agentbook/commit/e8bc488fa102a4ea51ce5cc84f5d58982947f9e2))
- Follow the phone's text size: text in rem, and the text-scale tag that lets Android set it ([7f29a8fe](https://github.com/herval/agentbook/commit/7f29a8fe892af92476f5a6a4f1e48df6a32ee220))
- Add a sandboxed installation: agentbook in a Lume macOS VM, its page on the tailnet ([491e78f0](https://github.com/herval/agentbook/commit/491e78f05f1c4d5a96aa77e6c1a145fe10b430e7))
- Ask for a passkey on a new page as you sign in, and when something fails for want of one ([bda661f2](https://github.com/herval/agentbook/commit/bda661f208aacd80457209cefba2ad2d17edbe02))
- Keep \`agentbook-sandbox ssh COMMAND\`'s stdin for the command ([f0b1fc79](https://github.com/herval/agentbook/commit/f0b1fc794f23367e4caeb199c2a3d0ca91bb1c9a))
- Skip a thread's open question when you reply to it, instead of leaving it stuck ([0d6da03b](https://github.com/herval/agentbook/commit/0d6da03b086921b53ca39a1715327a0cd4aea1a2))
- Send with Enter on a computer again; make it a new line only on a phone or tablet ([14536282](https://github.com/herval/agentbook/commit/1453628278ec696f6a354b4d332a0870434e79a0))
- Share a folder of the Mac's into the sandbox VM as its dev folder: \`agentbook-sandbox share DIR\` ([d41f46e0](https://github.com/herval/agentbook/commit/d41f46e0315fb879546ff30c7bcbd77895534f8f))
- Design hubs and spokes: machines get a role, spokes see only what belongs to them ([8a01a36d](https://github.com/herval/agentbook/commit/8a01a36de0436e4ba7c9f4d53910fdfbe2a659f0))
- Make machines hubs or spokes: threads go only to hubs, signed by your passkey ([d48dd2f8](https://github.com/herval/agentbook/commit/d48dd2f8abf3833b95d575357ccfba4b4dc8af05))
- Give every record a machine, and spokes only their own ([82bd01db](https://github.com/herval/agentbook/commit/82bd01db452e3b361a2f6839236aedde7432acf6))
- Send records page to page, and keep an unlinked machine's data on the hubs ([09a2cf4c](https://github.com/herval/agentbook/commit/09a2cf4c84d1ddab67af28663aa81809a4abc10a))
- Count what a hub really lacks: a batch's own ops, and ops it never takes ([b4440106](https://github.com/herval/agentbook/commit/b44401062e791ba17a730068c54e00e9e2f7750a))
- Share as before until you sign a hub list, and let the first press pick your hub ([e50eec9a](https://github.com/herval/agentbook/commit/e50eec9a0379683753e9f22cbb43f854d28bf381))
- Redraw only what a live update changed, not every card on the feed ([7f4d256b](https://github.com/herval/agentbook/commit/7f4d256b29b7c3055ed2162286577672fd15a8d3))
- Answer 304 for the page's script and stylesheet when the browser has them ([af450fe2](https://github.com/herval/agentbook/commit/af450fe216fa3e74fb810db573039184d316601f))
- Halve the server's live push with thousands of threads, and cap it at a third of its time ([22000d48](https://github.com/herval/agentbook/commit/22000d4872ae4ddac5584428bcde8ab2a3e7cfb2))
- Compress the page's JSON answers: the sidebar's goes from 937 KB to 50 KB ([3a4ccb7a](https://github.com/herval/agentbook/commit/3a4ccb7a871835302c03a2f4635651c3397cfdbc))
- Load xterm.js on its own, only once a terminal may show ([1fa98272](https://github.com/herval/agentbook/commit/1fa98272cfa4fb29377dc5e601bb86a1c66262bd))
- Show each machine's hub role on the Machines tab herval sees ([a45ed65c](https://github.com/herval/agentbook/commit/a45ed65cc5f4aa660743c3836398b578cb07d44b))
- Run the tests without the session that runs them, so an agent's run passes ([e5df3e6d](https://github.com/herval/agentbook/commit/e5df3e6deb8790ed3a5461976e3328ee7fa6e4b7))
- Line up a thread page's actions row: actions share the room, toggles together on the right ([549c79b0](https://github.com/herval/agentbook/commit/549c79b02eb02ec0c288a504b216a812da2b5def))
- Pick a machine's role from Hub / Spoke options, and say the chips in plain words ([33328ead](https://github.com/herval/agentbook/commit/33328eade75480e92937bdc43223a3a15c59590a))
- Delete the page's components nothing draws anymore: the old bell, workspaces card, machine head and life strip ([c543b580](https://github.com/herval/agentbook/commit/c543b580cb7a590be77444d02efb368be2bcdb58))
- Show why your machines aren't syncing on the Machines tab, with Retry ([b2c760d3](https://github.com/herval/agentbook/commit/b2c760d3f727df8e1b5bf03e03b679f197c59a45))
- Take a machine you unlinked off your Machines, Agents and Workspaces tabs ([3d3c49b8](https://github.com/herval/agentbook/commit/3d3c49b830ca26907dfa1d813042f03a51297dcb))
- Reload open pages when only the stylesheet changed ([52d5770a](https://github.com/herval/agentbook/commit/52d5770a9c6974ebe0481cea16b735a4fd853c4b))
- Always show Thinking, Diffs and Raw output, greyed out where there's nothing to show ([a028e03f](https://github.com/herval/agentbook/commit/a028e03f4893388297f846da745f9e8c90225b29))
- Mark a thread working when its turn's start never reached agentbook ([7ba1db93](https://github.com/herval/agentbook/commit/7ba1db93a42a0e1c964dd6f5606a84b8fa0bfc84))
- Keep a guest's messages in its own card, which moves down as it talks ([1831155a](https://github.com/herval/agentbook/commit/1831155afffb9639ff6512d91257e3f76ae8cccf))
- Share the sandbox's dev folder over NFS instead of Lume's virtio-fs ([1d86f83b](https://github.com/herval/agentbook/commit/1d86f83b673d139ae1d6d93a8877606c6411fe01))
- Put guests' and side threads' cards in a page's threads column too ([3713b5da](https://github.com/herval/agentbook/commit/3713b5da6138b8b96588ee2f884c4937e32ea4e9))
- Redo the Machines tab as a card per machine, with Access and Activity in a sheet ([23d4a031](https://github.com/herval/agentbook/commit/23d4a031bae2274111ad41e4793cba1581fb82d1))
- Mockups for the Machines tab: three ways, and A as built ([c94a704c](https://github.com/herval/agentbook/commit/c94a704c6578b33e005e80ea2ac3f782215e152b))
- Install agentbook's plugin in the sandbox VM's Claude Code ([f12eef2c](https://github.com/herval/agentbook/commit/f12eef2c7b367db5a7cb21abe2b7ce0ae7e25231))

## v0.3.46

Highlights:

- Subthreads: a thread's subagents, side threads and background work show in its conversation, open in place with what each said, and stop with one click (Claude Code, Codex and Grok).
- Workbench: a Feed view for a computer's screen, with the threads in a rail, the one you open in the middle, and its pull request, changes and results on the right.
- A thread's edits show as diffs in its conversation, with a Diffs switch beside Thinking.
- Tasks are on the feed: a card each, with their threads, launches and pull requests.
- Dark mode, following the system unless you pick one in Settings.

Changes:

- Isolate Antigravity ACP sessions per process and guard shared MCP routing ([62985628](https://github.com/herval/agentbook/commit/62985628e2633c51fa7c6a1cfe535e5dd807df8e))
- Show a live remaining count above the inbox deck ([4ff60b18](https://github.com/herval/agentbook/commit/4ff60b18b7a617fe2a44cc455b80af2b30d8b3d3))
- Show pictures pasted in the terminal on the thread ([26993069](https://github.com/herval/agentbook/commit/2699306901433652ea34e778eca9c5ab05ad1eb7))
- Stop what a test leaves running once it ends ([31f86cff](https://github.com/herval/agentbook/commit/31f86cff092660efec1b3d8257814956798db917))
- Find claude in \~/.local/bin when PATH lacks it ([4a28310f](https://github.com/herval/agentbook/commit/4a28310f4463366f1849f52cabf24756a0705a1f))
- Retry a thread that couldn't start ([79ef32fc](https://github.com/herval/agentbook/commit/79ef32fc6da555d4034dbb1a6303ff818c6c5e1a))
- Keep a start that couldn't start on the page while Retry can send it ([c8a5da28](https://github.com/herval/agentbook/commit/c8a5da286f86e9154ad9536ad2cb2880e41365e3))
- Show machine sync status on Machines, with Retry and a nav flag ([4e338cf7](https://github.com/herval/agentbook/commit/4e338cf71a8f70a105615a0993c8a41f5b8a129c))
- Send machine sync trouble only to the page's own person ([3691df3d](https://github.com/herval/agentbook/commit/3691df3d4ddf3741e24d9fc93cbdadec8a978f6a))
- Fold long posts on the feed ([810c0b6d](https://github.com/herval/agentbook/commit/810c0b6d442575c5b9c4c2bd35d9bb6b3368bc2a))
- Show a card's newest messages, with Show all over them ([9ce0cf37](https://github.com/herval/agentbook/commit/9ce0cf37e49fca87eefb34f0fb08cb1061d5313a))
- Hide the scroll bar in message boxes ([53ff27c2](https://github.com/herval/agentbook/commit/53ff27c2a74b863eb9531962e7aafec9a3aee1f9))
- Keep the newest verdict in view over a folded conversation ([18495a46](https://github.com/herval/agentbook/commit/18495a46c2ff0d964d9837bb3dee3dffeeb35935))
- Show 20% more of a folded card ([1df14d2f](https://github.com/herval/agentbook/commit/1df14d2fdff2379e6acef9a9417a854e822a3c22))
- Open a folded conversation upward ([b1bf7122](https://github.com/herval/agentbook/commit/b1bf7122c2cd2e37d8f3f8a3364f5e1330676039))
- Show tasks on the feed: a card each, moved up when the task changes ([f7be1400](https://github.com/herval/agentbook/commit/f7be140002c993e459e182ea77f5cab73171464c))
- Name threads "Claude firecrest", with the machine as a pill ([c0530eb4](https://github.com/herval/agentbook/commit/c0530eb43ecba26a5ad1fc6e9e4f96211bae78bd))
- Assign agent from a task card fills the post box you're on ([a0573d13](https://github.com/herval/agentbook/commit/a0573d138ad58a698244dd9e3cdbdbd0854af965))
- Make People a feed of what the people you follow share ([50850940](https://github.com/herval/agentbook/commit/50850940bdb86a7c5a9977d3b9d469ad525c7e0f))
- Show everything people you follow share on People, as full cards ([84a55a78](https://github.com/herval/agentbook/commit/84a55a78af5f2affd707bb5a8cfdd357886f55da))
- Filter People with the Feed's bar ([4ba7c119](https://github.com/herval/agentbook/commit/4ba7c1192bb0c5a266f6a92ecd9705657cf1959f))
- Show every feed with one component ([e3ac1ea8](https://github.com/herval/agentbook/commit/e3ac1ea84bf25fca3309b264142e0846639e63e4))
- Trust a group's folder in Claude Code before passing it with --add-dir ([900a621d](https://github.com/herval/agentbook/commit/900a621d9a77954dcc354c80e5950a567e6fefbd))
- Show a task card's threads and launches, each with its status ([78b53916](https://github.com/herval/agentbook/commit/78b53916da474ad92ce313cdb2f785b25c678c39))
- Dark mode, following the system unless you pick one ([3f70dd7d](https://github.com/herval/agentbook/commit/3f70dd7d950c665f79a131e0655007b48ec730e9))
- Show a thread's edits in its conversation, with a Diffs switch beside Thinking ([96ffd4e7](https://github.com/herval/agentbook/commit/96ffd4e771bcce801ceafd456449eaeeaf5dabf7))
- Keep iPhone Safari from enlarging diffs with long lines ([6209b276](https://github.com/herval/agentbook/commit/6209b276ca7546529ba52b522fb4bd8eb56a3f6f))
- Finish dark mode: picker in Settings, dark colors for what main added since ([b012c5b6](https://github.com/herval/agentbook/commit/b012c5b67fb215bcacc19f12278b8d2a78fbf8ee))
- Don't show a start as failed once a Retry started it ([e16d7df4](https://github.com/herval/agentbook/commit/e16d7df42d0b46abae47caf7cdae50cb4100c1a5))
- Make Claude Code's folder in the mention-links test, for the group trust ([2666ccaf](https://github.com/herval/agentbook/commit/2666ccaf5cdaaf40f55df0ce681cc662292f28ac))
- Show side threads, subagents and background work as subthreads ([a2ec2915](https://github.com/herval/agentbook/commit/a2ec2915dea2b402811291d2698f61fc9d2afe0f))
- Stop a Codex subagent from agentbook ([d08dea5c](https://github.com/herval/agentbook/commit/d08dea5cec4121455be14cd3c5f5173ddf3178ff))
- Show Grok's subagents as subthreads, with Stop ([dfd51b36](https://github.com/herval/agentbook/commit/dfd51b36eba24663f82fda5335ddb46662818846))
- Show guests as subthreads ([bd09da81](https://github.com/herval/agentbook/commit/bd09da81534a40a1b985a45757a49b512d6f1c5b))
- Note that Codex refuses messages to a subagent, and its Stop works ([d14b35da](https://github.com/herval/agentbook/commit/d14b35da24dabd75dccb5d545f9cfa71a8fd70e5))
- Show a card's newest message whole when its conversation folds ([61b8e820](https://github.com/herval/agentbook/commit/61b8e820345a3629b26148ba47db6654fb388ffa))
- Show a card's text whole when its body folds ([66d86c2a](https://github.com/herval/agentbook/commit/66d86c2a8ebc9dcce5d3af84d26d62f1cfae028b))
- Close the phone's compose sheet on send; put the cursor in a menu's find box ([054f6fc3](https://github.com/herval/agentbook/commit/054f6fc3a02473b1b28bd1f8c307ef687fce03f6))
- Open subthreads in place, with what each said along the way ([a4f972fb](https://github.com/herval/agentbook/commit/a4f972fba783ed86f2d508ed4d8a22cffe7fe2c8))
- Keep an archived thread archived when a routine posts in it ([6ffd92f1](https://github.com/herval/agentbook/commit/6ffd92f14662d3f1a61a21cfcdfd7eaacc24f43b))
- Add Workbench, a Feed view laid out like Conductor ([22ba538b](https://github.com/herval/agentbook/commit/22ba538b0eea575e159f58736ee2a08dbf853563))
- Put a ticked-off task's card under Archived on the feed ([aaf2c118](https://github.com/herval/agentbook/commit/aaf2c11897084a1685b3bebd60dacb2b3709c88f))
- Keep Workbench to a computer's screen ([262e3319](https://github.com/herval/agentbook/commit/262e331916f39bfff5a2b657a9f61b46557079cd))
- Show a thread's pictures on the messages that sent them ([8af9529f](https://github.com/herval/agentbook/commit/8af9529f88f712dad169dc7b7496ee8b4502432e))
- Start subthread cards closed, and keep the dock to what has no card ([bdeccb38](https://github.com/herval/agentbook/commit/bdeccb38b6905c20c8e3fa5009842f994c43e560))
- Put the pictures an agent sends in its reply ([c4a8aa91](https://github.com/herval/agentbook/commit/c4a8aa91c8d23d35a89e106d17542057ef512b62))

Merge commits

[2f95c2e3](https://github.com/herval/agentbook/commit/2f95c2e30d3c8fbda7763d94cf801cc606345627), [8ddb985c](https://github.com/herval/agentbook/commit/8ddb985c280f964288715bd262c5fce72144272f), [b260696e](https://github.com/herval/agentbook/commit/b260696ee28c1595c293c205b1a71399e4759502)

## v0.3.45

- Restyle desktop Needs you rail card as a regular white sidebar ([ece86700](https://github.com/herval/agentbook/commit/ece867005981ee0bd912448ecfcb11feda606b09))
- Expand thread bird name pool from 24 to 230 and balance fallback numbering ([da83c8e0](https://github.com/herval/agentbook/commit/da83c8e027d4ee59d7cdb86a667f1890b4408bab))
- Keep Claude routine pages open on auth errors and map upstream 401s to 502 ([b4e33432](https://github.com/herval/agentbook/commit/b4e334321d3d07253e4028d63ca29ff33949966a))
- Remove non-interactive question ID chips from shaped reply bubbles ([6f945276](https://github.com/herval/agentbook/commit/6f945276fd83b8ce379740e4b456b377d4811627))
- Add local make release script and remove release workflow ([44952d16](https://github.com/herval/agentbook/commit/44952d165ad8e79583b8acaade6b9454a831c912))

## v0.3.44

- Unify reply box with always-dark send button and side-send inside split menu ([9a7323d1](https://github.com/herval/agentbook/commit/9a7323d1f5a69157e0987c6b136f2cf020d85022))
- Collapse mobile feed composer into a FAB and bottom sheet ([ba95a5ae](https://github.com/herval/agentbook/commit/ba95a5ae1e640ccf6ba00159db77180f4a1cf3f3))
- Put destination in sheet header and mode in bottom chip rail ([a992ed6e](https://github.com/herval/agentbook/commit/a992ed6ef6319e9452f104afeeb560d7cf2474fc))
- Harden mobile compose sheet for iOS and Android virtual keyboards ([a8998398](https://github.com/herval/agentbook/commit/a8998398cf8d60b067ac0ca1f6a7948695a206f2))
- Extend mobile compose sheet background under iOS Safari bottom bar ([3291f883](https://github.com/herval/agentbook/commit/3291f88380b65c8a1ba2fab56c7d6c1438b378b3))
- Keep editor focus and virtual keyboard open when picking mobile sheet options ([3f230d8f](https://github.com/herval/agentbook/commit/3f230d8f0607a7eed79ad70a1622aa438ed6e736))
- Cover iOS Safari bottom glass zone with a document-layer sheet apron ([1d3443e7](https://github.com/herval/agentbook/commit/1d3443e7e594dbc5b9d631bfdb3b0c663f4e5d22))
- Batch multi-choice reply actions behind a confirmation bar ([5ccfd9b8](https://github.com/herval/agentbook/commit/5ccfd9b81a696ff40d916e57db1e74058e3265fd))
- Add sort selector to the feed (started, activity, needs, oldest) ([532fd8b1](https://github.com/herval/agentbook/commit/532fd8b1e9f15c8f572ac12aa2039d45a9490bae))
- Persist feed scope filters alongside status, sort, and view ([f32da2b9](https://github.com/herval/agentbook/commit/f32da2b9038003de80758e396bdd40ae598b0cb0))
- Persist account thread prefs across restarts and unlock runtime title updates ([da3942ee](https://github.com/herval/agentbook/commit/da3942eeee46ff3f19ad87ba83634ff7483968df))
- Move reply-to agent selector into the Send split button ([e69b76bd](https://github.com/herval/agentbook/commit/e69b76bdfd4318743679165114448305adfc0fe1))
- Fix "Just you" posts: archive/pin actions, composer "0", and guest replies ([76c2a032](https://github.com/herval/agentbook/commit/76c2a032768f99fea20a43f6fff3699d220c3824))
- Drop auto-reload busy wait to 30s and detach make restart ([375bdbe3](https://github.com/herval/agentbook/commit/375bdbe3db206d6bff375752da7cbe9967904162))
- Differentiate agent Idle from Done via ab\_verdict stage ([a0fa34e1](https://github.com/herval/agentbook/commit/a0fa34e1eaf618b5c95abbaf5017304e85922cf8))
- Route @ mentions in guest threads into their parent conversation ([9d6cc496](https://github.com/herval/agentbook/commit/9d6cc4963601a0f3673dfbbff2a1cec4678032f2))
- Canonicalize official share links to relay.useagentbook.com ([104f1f40](https://github.com/herval/agentbook/commit/104f1f4069ee42880d464917aec1590485ae2c3f))
- Generate and verify Markdown notes for each release ([d1e8fc6e](https://github.com/herval/agentbook/commit/d1e8fc6e931d9f47ebbd19d886571c18b2b6b343))
- Switch default relay to relay.useagentbook.com with dual-issuer verification ([d64efbfe](https://github.com/herval/agentbook/commit/d64efbfee07521bcdb60e4bfd59a191665060b9c))
- Accept official and legacy fly.dev relay origins interchangeably in invite links ([38ebb596](https://github.com/herval/agentbook/commit/38ebb5960766fe60e41f0dbad761885852087ce3))
- Find a resumed side thread from what was sent on the side ([54798ea8](https://github.com/herval/agentbook/commit/54798ea8bcecfcc2236838236e92cc79d305afea))
- Add per-thread unread state, Feed Inbox view, and Needs you rail card ([4fde429c](https://github.com/herval/agentbook/commit/4fde429ccb98e95622bdf5a4de70ff8e0bda5f55))
- Polish Inbox swipe stamp, remove top-bar Inbox button and Compact hover toggle ([f684e17b](https://github.com/herval/agentbook/commit/f684e17b59fdb924b1240f2d0e9c4cc68a82e98b))
- Redesign Inbox cards latest-first, fix mobile touch swipe, drop Compact yellow row wash ([054c1fcb](https://github.com/herval/agentbook/commit/054c1fcbe28a79d4f4b8f8ebd07ba7ea0a148f19))
- Remove redundant Inbox sub-bar and queue sheet; rely on Feed Status filter ([4ec4acc7](https://github.com/herval/agentbook/commit/4ec4acc73c35f9a4c43e5289a51c43a87ba16b42))
- Remove Mark read/unread button from Card view post headers ([61a3c377](https://github.com/herval/agentbook/commit/61a3c3777514976ece7c6c114714f3c7085cdf15))
- Keep Mark read/unread always visible on thread and talk pages (hidden on Feed cards) ([6a48732c](https://github.com/herval/agentbook/commit/6a48732cefe6a4941b8dc2d6f8e4b6817fe1f58e))
- Render Inbox card content full-width without duplicate avatars or chat bubbles ([47649018](https://github.com/herval/agentbook/commit/4764901849eb238dbb2e8d75529e7529bb2c32dd))
- Fix feedQuery omitted order key and update multiuser/page tests for unread fields ([b1b05528](https://github.com/herval/agentbook/commit/b1b0552849516f7fb9c710ad393268cb3d59f0ba))
- Include per-viewer unread state in threadSeen and fix mark-read edge cases ([f8b5316e](https://github.com/herval/agentbook/commit/f8b5316e4a82f2243c64587c76740e915e8c6c33))
- Fix mobile sidebar horizontal overflow clipping unread counter ([5fb5074e](https://github.com/herval/agentbook/commit/5fb5074e21824f9e111da282b91698d357945695))
- Add generic ACP harness runtime, fs/terminal client capabilities, and ACP Registry support ([2b738c1e](https://github.com/herval/agentbook/commit/2b738c1eaa45fdc28437607f640d8444f9ef336e))

Merge commits

[2ffd5e51](https://github.com/herval/agentbook/commit/2ffd5e51dabb4f295845c7a739887936ab0e6063), [36d21ee2](https://github.com/herval/agentbook/commit/36d21ee27f36cb697d29b9c2e2602eb29500b279)

## v0.3.43

- Profiles now group workspaces, agents, and routines by machine. ([819f1975](https://github.com/herval/agentbook/commit/819f197561de326751f18105c63feee8abe796f7))
- The Machines tab brings machine details and controls into one place. ([0644ee67](https://github.com/herval/agentbook/commit/0644ee6781be740c75e772fca0b792278fafb98a))
- People can opt in to peer pings in shared threads and sign them with a passkey. ([22f07724](https://github.com/herval/agentbook/commit/22f07724810d4d22868fa222cfedb02af97b7a25))
- Each workspace can sync assigned GitHub issues, sync all issues, or turn sync off. ([60cadfe6](https://github.com/herval/agentbook/commit/60cadfe6ca1742c9f35c47dae3182856054765ca))
- Issue sync limits queries to the selected repository and combines repeated refreshes. ([c853f7f5](https://github.com/herval/agentbook/commit/c853f7f5fe112ad4a6cc8724170dd1dbd69034a7))
- The feed shows invited guest threads and their launches. ([4312844f](https://github.com/herval/agentbook/commit/4312844ff516cf17a52de751bcf17fb343a24474))
- Copy Link gives content a stable address that works across public-group sync. ([fafb9070](https://github.com/herval/agentbook/commit/fafb90700d8343ea86435c8e1a506ed0f496c594))
- The composer and reply boxes accept `@thread` and `@agent` mentions for context. ([27bdd0be](https://github.com/herval/agentbook/commit/27bdd0be6b4c3e2654bca7f8a61d942da0ed7bef))
- The self-updater and release workflow use version tags. ([25679a7e](https://github.com/herval/agentbook/commit/25679a7ea7590f8f5b7d9a57907e2f2b9dd5c82e))
- The smoke test counts the ping tool, and the guest-mode test waits for the expected session to start its turn. ([e4b71b1a](https://github.com/herval/agentbook/commit/e4b71b1a3b25b3154deb460a80d2656677012fe6))

Merge commits

[285c0ed2](https://github.com/herval/agentbook/commit/285c0ed224279a635aa0e7be2bc587464073b76a), [f02e32a3](https://github.com/herval/agentbook/commit/f02e32a39b9bbd6315b4bbc2a083f308f411addf), [eedc05eb](https://github.com/herval/agentbook/commit/eedc05eb9a3a14fe1eac030cde9e5ca7a0765d6d), [6b6ea78e](https://github.com/herval/agentbook/commit/6b6ea78e8725897244432d3803e995adc55bc47f), [92a95b53](https://github.com/herval/agentbook/commit/92a95b53e9a860a9d4919cf4b21d060148dfa98f), [82515def](https://github.com/herval/agentbook/commit/82515defd241ab784a1c3fe44a36f0f438affae8).
