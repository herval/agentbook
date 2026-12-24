# Use agentbook from your phone

In the beta, your phone reaches agentbook's page over Tailscale. Each person uses their own Tailscale network.

Install [Tailscale](https://tailscale.com/download) on the computer and phone, and connect both to your own tailnet. This uses **Tailscale Serve** for private HTTPS access. The computer needs a full agentbook installation; the CLI-only release cannot serve the page.

**1. Start the page locally.** From the full checkout's root:

```sh
./bin/agentbook webui
```

Finish first-run Google sign-in and machine approval at `http://127.0.0.1:4310` on the computer before setting up remote access.

**2. Serve it over HTTPS.** Enable MagicDNS and HTTPS Certificates in your [Tailscale DNS settings](https://login.tailscale.com/admin/dns); `serve` can also print a link to enable them. Inspect existing routes first:

```sh
tailscale serve status
```

If port 8443 is unused, add agentbook there. If another app uses it, choose a different port throughout these instructions.

```sh
tailscale serve --bg --https=8443 http://127.0.0.1:4310
tailscale serve status
```

Copy the exact HTTPS URL printed, including `:8443`. The route should say **tailnet only** or **Available within your tailnet** and point to `http://127.0.0.1:4310`. Use Serve, with no Funnel or router port forwarding. On a Mac without `tailscale` on PATH, use `/Applications/Tailscale.app/Contents/MacOS/Tailscale` instead.

**3. Set agentbook's address.** In the checkout's `.env`, set or replace these entries without removing other settings. Replace the example URL with the one Serve printed:

```dotenv
AGENTBOOK_SERVER_HOST=127.0.0.1
AGENTBOOK_SERVER_URL=https://your-computer.your-tailnet.ts.net:8443
```

Once running agent work has finished, restart to load the settings:

```sh
./bin/agentbook stop
./bin/agentbook webui --no-open
```

**4. Open that same HTTPS URL on the computer and phone.** Keep Tailscale connected on both. Sign in with the Google account that enrolled this computer in agentbook. In **Settings → Passkeys**, add a phone passkey if needed and check that the target machine reports it as **Trusted**. A passkey you have already signs the new one in, on the page and on your machines. If it needs approval, approve it from a device with a passkey you have, or use the displayed **Recover access** command on the machine it names. A passkey for `localhost` does not work for the Tailscale hostname.

**5. Try it over cellular.** Turn the phone's Wi-Fi off, leave Tailscale on, and start a harmless thread. Confirm its reply, send a follow-up, and check Stop during a disposable turn. Keep the page's computer and the selected agent's computer awake and online. After a reboot, start agentbook again with `./bin/agentbook webui --no-open`; Serve's `--bg` route persists, but it does not start agentbook.

## Appearance

**Cutout** is the default until you choose a theme. Choose **Settings → Appearance → Theme** on your phone or computer. Your account remembers the choice across sessions, including **Original**. Open pages update as soon as they receive the change.

**System**, **Light** and **Dark** are separate choices for each browser. A Home Screen shortcut can keep the icon from installation until you add the shortcut again.

## The iPhone app

The page works in Safari as it is. The app (the `agentbook-ios` repo) adds what a web page can't do on a phone: notifications with Allow, Deny and Reply on the lock screen, Face ID in place of a browser's passkey, and agentbook in the share sheet. It shows this same page, from your hub, so it needs Tailscale on as Safari does, and updates when your hub does.

**Add the phone.** On the computer, at the HTTPS URL above, open **Settings → Phones → Add phone**, and scan the code with the app. The same number shows on both; press **Add** on the computer. Your passkey signs the phone's key in, on the page and on each of your machines. A machine that's off takes the key once you approve it under **Passkeys**.

**Connect Chrome.** In the [Chrome side panel](chrome.md#connect-chrome), enter the phone’s HTTPS hub address and choose **Use phone**. On the paired iPhone, go to **Settings → Browsers → Scan code**. Check that both screens show the same six digits, tap **Approve** and confirm with Face ID or the passcode. Choose the account in Chrome. Each code lasts five minutes. To remove a profile, open **Browsers**, choose the profile and tap **Disconnect**.

**Signing.** The phone makes a key in its Secure Enclave, used with Face ID or the passcode. One Face ID signs commands for 12 hours, as in a browser; a routine's OK and a change of keys ask each time.

**Notifications.** What an agent asks, a thread that stopped on you, and the bell's news. Answer from the notification while the 12 hours last; after that its buttons open the app. Seen to anywhere, one goes off the phone. While you're at a browser, a notification waits 30 seconds, and doesn't come if you answered there. They're sealed between your hub and your phone: agentbook-relay and Apple pass them on and can't read them. They come from the hub you paired with, so not while that one is off.

**The icon** is your theme's, and follows when you pick another, here or on the computer (the next time the app is open). iOS puts up an alert of its own each time.

**Signing out.** The app signs in again by itself, with Face ID, when its sign-in runs out. Signed out in **Settings → Signing out**, it stays out, and gets no notifications, until you press **Sign in**.

**Remove** (Settings → Phones) signs the phone out at once, and takes its key off your machines. It works from the phone itself too. **Everywhere else** (Settings → Signing out) removes every phone and Mac with the app but the one you press it on, with one signature for all their keys. A phone that's removed has to be added again.
