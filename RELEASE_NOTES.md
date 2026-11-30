# Release notes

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
