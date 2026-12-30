# agentbook for Windows and Linux

One app for both: agentbook's page in a window, what waits on you in the tray, and notifications. It carries agentbook and keeps it running, as [agentbook for Mac](mac.md) does. On Windows, agentbook runs inside WSL 2, and the app installs Ubuntu there if you have no Linux yet.

The app is in [desktop/](../desktop/). It's Rust, on [Tauri](https://tauri.app), so its window is the system's own web view: WebView2 on Windows, WebKitGTK on Linux. It needs Windows 10 or 11 that runs WSL 2, which takes virtualization turned on in the PC's firmware (BIOS), or a Linux with glibc 2.35 and WebKitGTK 4.1 (Ubuntu 22.04, Debian 12, Fedora 38 and later). It comes for Intel and AMD (x64) and for ARM.

## Install

Take the installer for your system from the [latest release](https://github.com/herval/agentbook/releases/latest) that has them (0.9.0 is the first), and open it:

- **Windows:** `agentbook-<version>-windows-x64.exe`, or `-windows-arm64.exe` for an ARM PC. The installer isn't signed, so Windows warns about it: **More info**, then **Run anyway**. Where [Smart App Control](https://support.microsoft.com/topic/what-is-smart-app-control-285ea03d-fa88-4d56-882e-6698afdb7003) is on, Windows blocks it, with no way past that but turning Smart App Control off.
- **Ubuntu and Debian:** `agentbook-<version>-linux-x64.deb`, with `sudo apt install ./agentbook-<version>-linux-x64.deb`.
- **Fedora:** the `.rpm`, with `sudo dnf install ./agentbook-<version>-linux-x64.rpm`.
- **Other Linuxes:** the `.AppImage`, which installs nothing: make it executable and run it.

agentbook itself updates to `main`'s newest commit while **Alpha releases** is on in **Settings › Updates**, as it is unless you turn it off: [Alpha releases](mac.md#alpha-releases). The app around it, its window and its tray, doesn't look for new versions yet. To update that, install a newer release's file over the one you have.

## What you see

The first time, the app starts agentbook and has one button, **Sign in**:

1. Your browser opens, and you sign in there. The browser and the app show the same code; if they do, add the machine.
2. The browser opens agentbook's page, which shows the PC's name and a number. The app shows the same number. Press **Add**.

From then on the window has the page, signed in. Signing in through the relay and passkeys don't work in an app's web view, so the browser does that part, and the PC gets a key of its own, as a phone does ([Pairing](mac.md#pairing)).

On Windows with no Linux, **Install Ubuntu** comes first. Ubuntu asks for a name and a password in a window of its own, and whether to send Canonical reports; the app goes on once it has the answers. A Linux that's still on WSL 1 has **Move to WSL 2** instead. Both also get WSL 2, or bring an old one up to date. Windows then asks for an administrator, and for a restart if WSL 2 was off, after which the app opens by itself and goes on.

Now and then WSL locks a Linux up, and nothing gets through to it any more, from the app or from a terminal. Where that happens as Ubuntu's setup ends, the app restarts Ubuntu by itself. At any other time it has **Restart Ubuntu**, which ends what runs there and starts agentbook again.

Closing the window leaves the app in the tray. Its menu has what waits on you, with the answers to a question, then:

- **Server**: whose page the window shows, of your machines that have one.
- **This PC**: agentbook here: its version, **Restart**, **Turn off** and **Turn on**, its log and, with more than one Linux in WSL 2, which one it runs in.
- **Open at login**, on from your first sign-in until you turn it off. Nothing else starts agentbook after Windows or Linux restarts.
- **Quit**, which leaves agentbook running.

On Linux, a click on the icon opens the menu. GNOME shows no tray icons without an extension (Ubuntu brings one): there, closing the window quits the app.

Sending a message or starting a thread is a command for your machine to run, and has to be signed with the PC's key. The app asks who you are first, with Windows Hello, or your Windows password where Hello isn't set up, and on Linux with your password (polkit). The AppImage installs nothing, so the first time it also asks for an administrator's password, to give polkit [the file](../desktop/linux/com.useagentbook.desktop.policy) that says what to ask. Allowed for up to 12 hours, a key in the app's memory signs in the meantime, as in a browser.

Ctrl F finds words on the page: on Linux with [agentbook's own bar](mac.md#window-and-tabs), on Windows with the web view's.

Only agents that run where agentbook runs show up: on Windows, those inside that Linux. Sessions of Claude Code for Windows itself don't.

To remove the app, **Turn off** agentbook in the menu first, or agentbook goes on until the PC restarts. Then uninstall the app in Windows' settings, or with `sudo apt remove agentbook` or `sudo dnf remove agentbook`. Your threads stay in `~/.agentbook`, in that Linux on Windows.

## Build

On the system the app is for, with Node 22.18 or later and [Rust](https://rustup.rs). On Windows also Visual Studio's C++ build tools; on Linux:

```sh
sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev patchelf rpm build-essential
```

Then `make desktop` (`node scripts/desktop.ts` on Windows) puts the installers in `dist/desktop`: an `.exe` on Windows; a `.deb`, an `.rpm` and an `.AppImage` on Linux.

The agentbook in the app is Linux's on both, so Windows can't make it. Make it on Linux, in WSL 2 or on a Mac with `make desktop-runtime PLATFORM=linux-x64` (`linux-arm64` for an ARM PC), and copy `runtime-linux-x64.tar.gz` and `runtime-linux-x64.json` into `dist/desktop` on the Windows PC. Or let GitHub's machines do all of it: `gh workflow run desktop.yml`.

`make desktop-icons` draws the icons again after a theme's drawing changes.

## How the app runs agentbook

At launch the app unpacks the agentbook it carries into `~/.agentbook/runtime/<version>-<commit>/` and runs `agentbook-cli runtime use` from there, which takes over from the version that runs when no agent is mid-turn, and goes back if the new one doesn't start: [How the app runs agentbook](mac.md#how-the-app-runs-agentbook), on a Mac, is the same. So are alpha releases: the app keeps the one in use unless the version it carries is newer. On Windows those folders are in the home folder of the Linux it uses, and every command goes there through `wsl.exe`. agentbook itself keeps that Linux from stopping while it runs ([wsl.ts](../plugin/cli/wsl.ts)).

agentbook gets the environment of your login shell ([run.mjs](../desktop/runtime/run.mjs)), so it finds the agents you have. If agentbook already runs from a checkout, the app leaves that one alone and starts it from there. After **Turn off**, or `agentbook off` in a terminal, the app doesn't start it until you do.

The app keeps its own data in `%APPDATA%\com.useagentbook.desktop` or `~/.local/share/com.useagentbook.desktop`: `servers.json` has the machines you're signed in to, with this PC's keys. On Windows those are encrypted for your account; on Linux only you can read the file.

It honours `AGENTBOOK_PORT`, and what it starts honours the rest of [agentbook's settings](configuration.md), from your login shell. For a setting only the app has, on Windows, name it in `WSLENV` too.

## How it's put together

| In [desktop/src](../desktop/src) | |
| --- | --- |
| `main.rs` | what starts, and what each button and menu item does |
| `model.rs` | what the app knows, and which of its screens follows from that |
| `agentbook.rs`, `place.rs`, `wsl.rs` | the agentbook on this PC, where it runs, and getting a Linux on Windows |
| `signin.rs` | signing in, in the browser |
| `page.rs` | the window, and what the page asks of it: [shell.ts](../web/lib/shell.ts), as on an iPhone or a Mac |
| `keys.rs`, `verify.rs` | the PC's key, and asking who you are before it signs |
| `tray.rs`, `notify.rs` | the tray and notifications |
| `hub.rs`, `saved.rs`, `update.rs` | the server's API, what the app keeps, new versions |

The window is one web view, which has either the app's own screens ([desktop/ui](../desktop/ui)) or a server's page. Only that page, at that server's address, can ask the app for anything, not a frame in it nor another site. Any other address opens in your browser.

An app built with `AGENTBOOK_UPDATE_KEY` (the public half of a [Tauri signing key](https://tauri.app/plugin/updater/)) looks for `latest.json` in the newest GitHub release every 6 hours and offers the update in its menu. One built without it doesn't look, and the releases' are built without it so far.

## Test

`cargo test` in `desktop/` covers the app's logic. [desktop/test/try.ts](../desktop/test/try.ts) runs the installed app on a machine that never had agentbook, from the first screen to questions answered in the menu, on the page and on a notification, with a picture of each step. The sign-in service and the agents in it are made up. The **Desktop app** workflow does that on GitHub's machines:

- Linux: the `.deb` and the AppImage; the `.rpm` only installs, on Fedora.
- Windows: with WSL there, with none, and with one as old as Windows 10's, once with no Linux and once with one on WSL 1. Every Ubuntu but that last one is locked up on purpose at the end, and the one where no WSL was also as its setup ends.
- ARM: Linux until agentbook runs. Windows only until the app wants WSL 2, which those machines can't run.

`gh workflow run desktop.yml -f run=<number>` tries the installers of an earlier run, without making new ones.

To look at the app by hand without a tray to click, `AGENTBOOK_APP_LOOK` names a folder where the app writes `state.json` twice a second, with its screen and its menu, and where a file named `do` with an item's id presses that item. With `AGENTBOOK_APP_BROWSER=0` no browser opens.
