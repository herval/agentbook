# agentbook for Mac

agentbook for Mac is a menu bar app that carries agentbook and keeps it running. It shows what waits on you, notifies you as the iPhone app does, opens agentbook's page in a window, and sends a message to a thread from anywhere with ⌃⌥⌘A. Its page can be any of your machines' ([The server](#the-server)). It updates itself, and the agentbook in it.

The app is in [mac/](../mac/). It's Swift, built with XcodeGen, and shares AgentbookKit with the iPhone app (`agentbook-ios/Packages/AgentbookKit`). It needs macOS 15 or later, and Apple silicon, because iroh has no Intel build for macOS.

## Install

[Download the app](https://useagentbook.com/mac), or take the `.dmg` from the [latest release](https://github.com/herval/agentbook/releases/latest). Open it, drag agentbook to Applications and open it from there. Choose **Sign in** in its window, then pick which agents it follows and how far back their past comes in.

If agentbook already runs from a clone on this Mac, the app keeps that one running ([How the app runs agentbook](#how-the-app-runs-agentbook)).

## Build

```sh
brew install xcodegen
make mac OPEN=1
```

`make mac` makes `dist/mac/agentbook.app`, signed to run on this Mac only. Set `AGENTBOOK_KIT` when the kit isn't at `~/dev/agentbook-ios/Packages/AgentbookKit`. `make mac-runtime` makes only the agentbook the app carries, in `dist/mac/runtime`: Node 24 from nodejs.org (checked against its SHASUMS256), the one-file build, the plugin, and iroh. That's about 150 MB.

The menu bar icon is your theme's mark, in one color, and the Dock icon (while a window is open) is the iPhone app's icon for the theme, in a Mac icon's rounded square; both change with the theme. `make mac-icons` draws them again after a theme's drawing changes or a theme is added: the menu bar's from `web/themes/tabs`, or `web/themes/art` where the tab mark is in pixels, and the Dock's from `web/themes/art` on the theme's tile. Original's Dock icon comes from the iPhone app's checkout (`AGENTBOOK_IOS`, `~/dev/agentbook-ios`).

This build has no team signature, so Apple sends it no notifications. Instead, the app looks at the hub's list every 15 seconds and posts the notifications itself. Everything else works as in a release.

## How the app runs agentbook

At launch, the app copies the agentbook it carries into `~/.agentbook/runtime/<version>-<commit>/` and runs `agentbook-cli runtime use` from there ([plugin/cli/runtime.ts](../plugin/cli/runtime.ts)):

- If nothing is running, it starts agentbook-cli and the page, and points Claude Code's agentbook plugin at `runtime/current/agentbook`.
- If another version is running, it waits until no agent is mid-turn, stops that version, copies the database, and starts its own. If the new version doesn't answer within a minute, it goes back to the one before, restores the database, and marks the new version bad in `runtime/state.json`, so it isn't tried again.
- If the version the app carries is bad and nothing is running (after the Mac restarts, say), it starts the last good one: `runtime/current`, else `runtime/previous`. A new version that doesn't start with nothing running gives way the same way, and is marked bad, unless the last good one doesn't start either.
- `runtime/current` and `runtime/previous` are links to the two latest versions. Older versions that ran are removed.

While a new version waits for agents, or after one failed, the app uses the version that runs: its page is in the window, and you can add this Mac there. A version that waits isn't tried in the middle of that, because only the running server knows of the pairing.

`agentbook-cli runtime status` lists the versions.

### Alpha releases

agentbook run this way follows `main`: each commit pushed there, rather than the numbered releases. That's on unless you turn **Alpha releases** off under the Mac in **Settings › Updates**, which your passkey signs, or run `agentbook-cli update releases` there (`update main` turns it on).

- GitHub's machines build each push to `main` ([alpha.yml](../.github/workflows/alpha.yml), [scripts/alpha.ts](../scripts/alpha.ts)) and put the build on one prerelease, `alpha`: `alpha.json` names the newest commit, and a 15 MB archive has agentbook without Node and iroh. It goes out before CI has finished, once its types are checked and `test/alpha.ts` has updated to it. Its tag stays at the commit it was first made for: `git fetch --tags`, which `make release` runs, fails on a tag that moved.
- The running agentbook asks for `alpha.json` every 10 minutes ([plugin/cli/alpha.ts](../plugin/cli/alpha.ts)). It checks the archive's SHA-256, puts the version in `~/.agentbook/runtime/<version>-<commit>/` with the Node and iroh that are there already, tries it once, and switches to it as above: when no agent is mid-turn, and back again if it doesn't start. A commit that didn't start isn't tried again.
- Which of two commits is newer goes by `build` in `runtime.json`, the number of commits on `main`. At launch the app keeps the alpha release in use, unless the version it carries is newer.
- A commit that needs another version of iroh waits for the app's next release: the app's Node loads only what's signed with it. The same goes for the app itself, its menu and its windows, which only a release changes.
- Turned off, agentbook stays at the commit it runs until the app carries a newer version. It never goes back to older code, which might not read the database.

An app built from changes you haven't committed (`make mac`) carries a version with no build number. It follows nothing, and `agentbook-cli update` says "agentbook for Mac updates agentbook here".

If agentbook is already running from a checkout (a git work tree with `bin/agentbook`) when the app starts, the app keeps it and runs `bin/agentbook` from there.

**This Mac** in the menu shows what runs here, and changes it: the agentbook the app carries (**Bundled agentbook**), a checkout (**Checkout…**, which with one picked shows while you hold ⌥), or none (**Off**). Off is `agentbook-cli off`: it stops agentbook and leaves a file, `cli/off`, in agentbook's folder. While that's there, neither an agent's hook nor the app opening starts agentbook again, and this Mac's agents aren't followed. Starting it yourself takes the file away: another choice in **This Mac**, this Mac in **Server**, or `agentbook webui`.

What you pick wins over a new version that waits for agents, which the app tries again every 30 seconds. After **Off**, the app doesn't try again until you start agentbook in the app. **Restart** restarts the version that runs, and the new one goes on waiting. If the new version is taking over at that moment, your choice follows as soon as that's done.

The app honours `AGENTBOOK_ROOT`, `AGENTBOOK_RUNTIMES` and `AGENTBOOK_PORT`, as agentbook-cli does, and reads PATH from your login shell.

## The server

**Server**, in the menu bar's menu and in the app's own, picks whose page the window shows: any of your machines that has one. It's apart from what runs on this Mac: with another machine's page in the window, this Mac's agentbook goes on following its agents and sending their threads there.

The list is your machines as this Mac's agentbook knows them (`agentbook-cli machines --json`, [machines.ts](../plugin/cli/machines.ts)), your primary first, then any other hub the Mac is paired with ([Servers.swift](../mac/App/Sources/Servers.swift)). A machine is in it once its page has an https address, where a passkey can sign (this Mac's can be at `localhost`); a spoke says **Own threads only**. The app asks for the list as the menu opens, and keeps it in its defaults (`machines`) for when agentbook is off here.

The first time you pick a server, its page opens in the sign-in sheet and adds this Mac, with a key and a sign-in of its own ([Pairing](#pairing)). From then on it's one click. Your hubs have the same threads, so from one to another each tab stays where it was: the one in front loads at once, the others as you go to them. To a page with other threads, one tab goes, on the feed. Notifications come from the server in use. One still up from the server before opens and is answered there, unless both have the same threads: then at the one in use. **Sign Out** takes the Mac's key for the server in use off this Mac, and the next one you're signed in to is used; the server lists the Mac until you remove it there.

If the server doesn't answer, a page on screen stays, and says it's reconnecting. A tab with nothing to show says why, with a button that uses another server: one you're signed in to, else this Mac's. It loads by itself once the server answers, which the app asks every 15 seconds. This Mac's own page is at `localhost` even when its other address doesn't answer, so the app goes on there ([Pairing](#pairing)).

## Pairing

The app pairs with a hub the way a phone does, with platform `macos`. In the page's People → Settings, **Add this Mac** shows in a browser on a Mac. The page at `127.0.0.1` sends you to `localhost` first, because passkeys don't work at an IP address. Use the address you use agentbook at: a passkey signs only at the address it was made at. **Add this Mac** opens `agentbook://pair#…`, the app claims the code with a key in the Secure Enclave, both show the same number, and you press Add on the page.

The app's window opens at launch (not when macOS opens it as you log in, once it's paired) and from the Dock icon. Paired, it shows the hub's page. Before that, it lists the servers to pick from. With only this Mac's, it shows that page, signed out, in a web view that keeps nothing. This Mac's page opens at `AGENTBOOK_SERVER_URL` when it's an https address (a tailnet's, say), where your passkeys are, and at `localhost` otherwise. agentbook-cli says which in `address` and `page` in its `/api/health`, and names the address it opened for [your phone](phone.md) in `phone`. Signing in through the relay and passkeys don't work in a web view, so **Sign in** there, and any server you pick, opens the page in a sign-in sheet on the window (`ASWebAuthenticationSession`, `AddMac.swift`) at `#/add-mac/<hash>` (`web/views/auth/AddMac.tsx`). The sheet signs in by itself when it needs to, then makes the pairing with the hash of a secret only the app has. The app collects the link with that secret (`POST /api/auth/phone/link`), so nothing opens, takes only one for the page it opened, and claims the code as above, with its number in a small window in the corner of the app's window. After Add, the sheet closes on `agentbook://added`, and the window shows the hub's page. `node test/add-mac-ui.ts` covers the sheet's page. On a Mac that's on nobody's account yet, that page is the first run's (`plugin/cli/first-run.ts`): its **Sign in** opens the relay's page in your browser, and once you add the Mac there, agentbook starts again on your account, the page loads again, and the sheet opens by itself (`node test/first-run-ui.ts`).

The Mac's key signs at the address the app has the page at, and your other machines take what's signed at each address of a page. So a Mac paired at `localhost` stays there, which works with Tailscale off. A machine with agentbook 0.8.2 or earlier takes what's signed at one address of a page only. While none of your machines takes what's signed at `localhost`, the app moves to the page's https address by itself (`move` in [Model.swift](../mac/App/Sources/Model.swift)), keeping its key and its sign-in:

- to `AGENTBOOK_SERVER_URL`, once this Mac's agentbook has one;
- to the address for your phone, once one of your machines takes what's signed there.

When that address doesn't answer (Tailscale is off, say), the app goes back to `localhost`: the second time it asks, or at once with no page on screen. It returns to the address once that answers. A move loads each tab again where it was, so the app first asks the page whether that would lose something (`agentbookBusy` in [main.tsx](../web/main.tsx)): words or files you haven't sent, or an open dialog.

A machine that doesn't take the Mac's key yet is named when something doesn't go, with **Approve in browser**: that opens the key's panel in your default browser, where another of your passkeys approves it.

The hub treats a paired Mac as a phone with two differences. A Mac is told at once: the hub doesn't hold its notifications while you're at a browser. And using the Mac app counts as being at the desk, so your phone waits while you use it. `GET /api/phones/waiting` is the menu's list.

## Window and tabs

Each tab is the hub's page in a web view of its own ([PageTab.swift](../mac/App/Sources/PageTab.swift)), and [PageWindow.swift](../mac/App/Sources/PageWindow.swift) shows the one in front. A new one opens with ⌘T, the + beside the tabs, a ⌘-click on a link (behind the one in front), ⌘↵ in ⌘K, or a link that asks for a window. The page's title names the tab. With two or more, the page draws them in a row above its top bar ([MacTabs.tsx](../web/components/MacTabs.tsx)); the app tells every tab's page what's open. ⌘⇧] and ⌘⇧[ go to the next and the previous one, as ⌃⇥ and ⌃⇧⇥ do, ⌘1 to ⌘8 to that one, and ⌘9 to the last. ⌘⇧T opens the last closed one again where it was; a window knows the last 20. Drag a tab to move it along the row. A right-click on one opens a menu, which duplicates that tab, closes the others, or opens one of the last 5 closed. A hub older than that shows no tabs, though the keys still go through them.

Each tab has its own mode (Cards, Board, Chat and the others), and its own status, scope and sort on the feed ([tab-prefs.ts](../web/lib/tab-prefs.ts)). A new tab starts with those of the one in front, and a duplicate with those of its original. The page says them with `tabs`, as text only the page reads, and the app keeps them with the tab, for ⌘⇧T and the next launch. An app from before that loses them when it quits: its tabs then open with what was last picked in any of them.

What the row looks like and does is the page's, so changing it takes no new build of the app. The app does what the page asks with `tabs` ([shell.ts](../web/lib/shell.ts)): list the tabs and the closed ones with the address of each, open one at an address and a place in the row, and pick, move, close or reopen one. The page also gets every key before the menu does, so it can take a shortcut over with `preventDefault`. The app keeps its own all the same: the page gets no key while it loads, nor while the keyboard is in a frame, such as an artifact's. An app from before `move` leaves `at` out of its tabs, and the page then lets you drag none and has no menu for them.

Any other address opens outside the app: a web page in the browser, a link such as `zoommtg:` in the app it's for. A frame in the page (an HTML file, an artifact, the preview of a dev server) opens only web pages and mail, and only when you click or press a key.

A new tab's page takes a moment to load, and a web view is blank until then. So the tab before it stays on screen, under a row that already shows the new one in front, until the new page has drawn its top bar (4 seconds after it loads at the latest).

⌘N starts a thread in the tab in front: the app tells the page in an `agentbook-new-thread` event, and a hub older than that gets another window instead. ⇧⌘N opens another window, on the feed, with tabs of its own.

Hold ⌘ and the page shows what the keys go to ([HoldKeys.tsx](../web/components/HoldKeys.tsx)): the tabs, New thread, and the first nine threads on screen, which ⌥⌘1 to ⌥⌘9 open. The threads are the list of the mode you're in: Cards, Pictures and the Inbox have none, so no keys for threads. An app from before ⌘N started threads shows no key on New thread.

⌘F finds words on the page ([FindBar.tsx](../web/components/FindBar.tsx)), since a web view has no find of its own: ↵ or ⌘G goes to the next place, ⇧↵ or ⇧⌘G to the one before, and Esc closes the bar. Over a dialog it looks in the dialog. It opens a long message or card that folds a place away, but doesn't look inside a frame, such as an artifact's. The bar is the page's, so an older app has it too; **Edit › Find** sends the page an `agentbook-find` event, which also works while the keyboard is in a frame.

A notification, the menu bar and the Dock open the page in the window you used last. A closed window's tabs go with it, except the last window's: that one opens again as you left it.

The windows open when the app quits come back the next time it opens, each where it was and with its tabs; opened as you log in, the app brings them back with the first window you open. They're kept in the app's defaults (`windows`) as they change, so a crash loses none, and only for the hub in use. The tab in front of each loads at once, the others as you go to them. A window in full screen comes back as a window.

The top of the page is the window's title bar: the app sets `data-mac-bar` on the page, whose top bar, or row of tabs when there is one, then leaves room for the window's buttons, and a script the app adds tells it when a press there is to move the window. The buttons are in the middle of whichever it is (`toolbarStyle` in PageWindow.swift), so the row's height, `--tabs` in [agentbook.css](../web/agentbook.css), goes with it.

A web view copies, pastes and undoes only through a menu, so [MainMenu.swift](../mac/App/Sources/MainMenu.swift) has them.

## Release

`make release` releases the app with each version of agentbook ([Cutting a release](development.md#cutting-a-release)): it builds and notarizes the app before the tag, and publishes the GitHub release with the app's files in it. To only build it, which uploads nothing:

```sh
agentbook-cli vault run APPLE_NOTARY_KEY APPLE_NOTARY_KEY_ID APPLE_NOTARY_ISSUER -- make mac-release
```

Run either in Terminal on the Mac whose Keychain has the certificate and the Sparkle key, not over ssh: the Keychain is locked there. Both first try the certificate, the profiles, the Sparkle key and the notary key, and stop before the build if one doesn't work.

This builds from a clean tree. It signs everything with the team's Developer ID, from the inside out: Node (with [node.entitlements](../mac/node.entitlements)), iroh, Sparkle's helpers and framework, the notification extension, then the app. Then it notarizes, staples, and makes `agentbook-<version>.dmg` to install, `agentbook-<version>-<build>.zip` for Sparkle, and `appcast.xml`. If Apple refuses to notarize something, the build stops and prints Apple's log, which names each file and what's wrong with it. The app looks for updates in the latest GitHub release (`SUFeedURL`). `make mac-release PUBLISH=1` uploads the files to the release `v<version>`, in place of any it has. The build number is the commit count on `main`, and Sparkle uses it to compare versions.

`make mac-release` needs these, set once:

- Apple: the App IDs `com.useagentbook.mac` and `com.useagentbook.mac.notifications` with Push Notifications, a Developer ID Application certificate in the Keychain, and a Developer ID provisioning profile for each App ID. The profiles are named `agentbook Mac` and `agentbook Mac notifications`; for other names, set `AGENTBOOK_MAC_PROFILE` and `AGENTBOOK_MAC_EXTENSION_PROFILE`.
- Notarizing: an App Store Connect API key (a Team key), in the Vault as `APPLE_NOTARY_KEY` (the .p8 file's text), `APPLE_NOTARY_KEY_ID` and `APPLE_NOTARY_ISSUER`. The Vault takes no name that starts with `AGENTBOOK_`. Its box is one line, which takes the .p8's line breaks out; `make mac-release` puts them back.
- Sparkle: the EdDSA key that Sparkle's `generate_keys` keeps in the Keychain (`dist/mac/DerivedData/SourcePackages/artifacts/sparkle/Sparkle/bin`, after `make mac`). Its public half, which `generate_keys -p` prints, is `SPARKLE_KEY` in [mac.ts](../scripts/mac.ts) (`AGENTBOOK_SPARKLE_KEY` for another). Keep a copy of the private half: `generate_keys -x <file>` writes it to a file, and `generate_keys -f <file>` puts it in another Mac's Keychain.
- Sparkle's version: [project.yml](../mac/project.yml) names one, because macOS asks for the Mac's password the first time each new build of `generate_appcast` reads that key, and a release waits at that dialog. After raising the version, run `make mac`, then this in Terminal on the Mac that releases, and choose Always Allow. It ends by saying it found no archives, which is fine:

  ```sh
  dist/mac/DerivedData/SourcePackages/artifacts/sparkle/Sparkle/bin/generate_appcast "$(mktemp -d)"
  ```
- The relay: `com.useagentbook.mac` in its push topics, so it passes the Mac's notifications to Apple.

## Test

`node test/mac-runtime.ts` covers taking over, going back, starting the last good version in place of a bad one, pruning, and the refusals in `update`. `node test/alpha.ts` covers alpha releases: taking one, the ones that aren't taken, and turning them off and on. `node test/phones.ts` covers a Mac's pairing and notifications. `node test/mac-tabs-ui.ts` covers the row of tabs, dragging one, its menu and each tab's own mode and filters, `node test/hold-keys-ui.ts` the keys that show while ⌘ is held, and `node test/find-ui.ts` ⌘F, in a real browser. `node test/hubs.ts` covers the list of servers, and `node test/no-page.ts` turning agentbook off. `node test/page-address.ts` covers the address for phones, with a stand-in for Tailscale, `node test/phone-address-ui.ts` its dialog, and `node test/page-moves.ts` what your other machines take once a page has moved.

To try the app without touching the agentbook you use, point it at a scratch folder and ports. `AGENTBOOK_MAC_MENU` makes a Debug build write its menu, and what each window shows, to a file every 2 seconds. Leave out `AGENTBOOK_HOME`, which a session agentbook runs has: with it, the scratch agentbook is your account's, and takes the place of the one you use. `AGENTBOOK_TAILSCALE` names a command that isn't there: without that, **Add** under Phones opens a real address on your tailnet.

```sh
env -u AGENTBOOK_HOME -u AGENTBOOK_LAUNCH_ID AGENTBOOK_ROOT=/tmp/ab AGENTBOOK_PORT=6931 AGENTBOOK_SERVER_PORT=6961 \
  AGENTBOOK_TAILSCALE=/tmp/ab/no-tailscale CLAUDE_CONFIG_DIR=/tmp/ab/claude AGENTBOOK_MAC_MENU=/tmp/ab/menu.txt \
  dist/mac/agentbook.app/Contents/MacOS/agentbook
```
