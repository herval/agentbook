# Release notes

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
