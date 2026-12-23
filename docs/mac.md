# agentbook for Mac

agentbook for Mac is a menu bar app that carries agentbook and keeps it running. It shows what waits on you, notifies you as the iPhone app does, opens agentbook's page in a window, and sends a message to a thread from anywhere with ⌃⌥⌘A. It updates itself, and the agentbook in it.

The app is in [mac/](../mac/). It's Swift, built with XcodeGen, and shares AgentbookKit with the iPhone app (`agentbook-ios/Packages/AgentbookKit`). It needs Apple silicon, because iroh has no Intel build for macOS.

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
- `runtime/current` and `runtime/previous` are links to the two latest versions. Older versions that ran are removed.

`agentbook-cli update` says "agentbook for Mac updates agentbook here" for agentbook run this way. `agentbook-cli runtime status` lists the versions.

If agentbook is already running from a checkout (a git work tree with `bin/agentbook`) when the app starts, the app keeps it and runs `bin/agentbook` from there. **Settings → Run from Checkout** shows this and changes it. The app honours `AGENTBOOK_ROOT`, `AGENTBOOK_RUNTIMES` and `AGENTBOOK_PORT`, as agentbook-cli does, and reads PATH from your login shell.

## Pairing

The app pairs with a hub the way a phone does, with platform `macos`. In the page's People → Settings, **Add this Mac** shows in a browser on a Mac. The page at `127.0.0.1` sends you to `localhost` first, because passkeys don't work at an IP address. Use the address you use agentbook at: a passkey signs only at the address it was made at, and your other machines take only what's signed there. **Add this Mac** opens `agentbook://pair#…`, the app claims the code with a key in the Secure Enclave, both show the same number, and you press Add on the page.

The app's window opens at launch (not when macOS opens it as you log in, once it's paired) and from the Dock icon. Paired, it shows the hub's page. Before that, it shows the page this Mac serves, signed out, in a web view that keeps nothing. That page opens at `AGENTBOOK_SERVER_URL` when it's an https address (a tailnet's, say), where your passkeys are, and at `localhost` otherwise. agentbook-cli says which in `address` and `page` in its `/api/health`. If the address doesn't answer, the window says it's out of reach. Google's sign-in and passkeys don't work in a web view, so its **Sign in with Google**, and **Add This Mac** in the menu, open the page in a sign-in sheet on the window (`ASWebAuthenticationSession`, `AddMac.swift`) at `#/add-mac/<hash>` (`web/views/auth/AddMac.tsx`). The sheet signs in with Google by itself when it needs to, then makes the pairing with the hash of a secret only the app has. The app collects the link with that secret (`POST /api/auth/phone/link`), so nothing opens, and claims the code as above, with its number in a small window in the corner of the app's window. After Add, the sheet closes on `agentbook://added`, and the window shows the hub's page. `node test/add-mac-ui.ts` covers the sheet's page.

The hub treats a paired Mac as a phone with two differences. A Mac is told at once: the hub doesn't hold its notifications while you're at a browser. And using the Mac app counts as being at the desk, so your phone waits while you use it. `GET /api/phones/waiting` is the menu's list.

## Window and tabs

Each tab is the hub's page in a web view of its own ([PageTab.swift](../mac/App/Sources/PageTab.swift)), and [PageWindow.swift](../mac/App/Sources/PageWindow.swift) shows the one in front. A new one opens with ⌘T, the + beside the tabs, a ⌘-click on a link (behind the one in front), ⌘↵ in ⌘K, or a link that asks for a window. The page's title names the tab. With two or more, the page draws them in a row of its top bar ([MacTabs.tsx](../web/components/MacTabs.tsx)); the app tells every tab's page what's open. A hub older than that shows no tabs, though ⌃⇥ still goes through them.

The page's top bar is the window's title bar: the app sets `data-mac-bar` on the page, whose top bar then leaves room for the window's buttons, and a script the app adds tells it when a press on the bar is to move the window.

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
- The relay: `com.useagentbook.mac` in its push topics, so it passes the Mac's notifications to Apple.

## Test

`node test/mac-runtime.ts` covers taking over, going back, pruning, and the refusals in `update`. `node test/phones.ts` covers a Mac's pairing and notifications.

To try the app without touching the agentbook you use, point it at a scratch folder and ports. `AGENTBOOK_MAC_MENU` makes a Debug build write its menu, and what its window shows, to a file every 2 seconds. Leave out `AGENTBOOK_HOME`, which a session agentbook runs has: with it, the scratch agentbook is your account's, and takes the place of the one you use.

```sh
env -u AGENTBOOK_HOME -u AGENTBOOK_LAUNCH_ID AGENTBOOK_ROOT=/tmp/ab AGENTBOOK_PORT=6931 AGENTBOOK_SERVER_PORT=6961 \
  CLAUDE_CONFIG_DIR=/tmp/ab/claude AGENTBOOK_MAC_MENU=/tmp/ab/menu.txt dist/mac/agentbook.app/Contents/MacOS/agentbook
```
