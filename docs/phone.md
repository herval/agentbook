# Use agentbook from your phone

In the beta, your phone reaches agentbook's page over Tailscale, which lets in only the devices on your own tailnet. Each person uses their own Tailscale network.

This works in versions after 0.8.1. On 0.8.1 or earlier, [set the address by hand](#set-the-address-by-hand).

**1. Install [Tailscale](https://tailscale.com/download)** on the computer and the phone, and sign in to both with the same account. The computer needs agentbook's page, from [agentbook for Mac](mac.md) or a full checkout (`./bin/agentbook webui`). The CLI-only release has no page.

**2. Open the address.** On the computer, in agentbook's page, go to **Settings → Phones** and press **Add**. agentbook opens an address for phones on your tailnet and shows a QR code of the address. The first time takes up to a minute, while Tailscale gets the certificate. If your tailnet doesn't allow this yet, the dialog says why and has a button to the page in Tailscale where you do; the dialog goes on when you come back.

**3. Scan the code** with the phone's camera, with Tailscale on, and sign in with the account you use on the computer. With one computer, that's all.

**4. With more than one computer, make a passkey on the phone**, in **Settings → Passkeys**. Your other machines take only what you sign with a passkey, and a passkey works only at the address it was made at: one for `localhost` doesn't work here. The new one says **Needs approval** until a passkey your machines take signs it in. Approve it on the computer, in **Settings → Passkeys** in agentbook for Mac or in the browser you use there. With neither, run the **Recover access** command shown there, on the machine it names.

**5. Try it over cellular.** Turn the phone's Wi-Fi off, leave Tailscale on, and start a harmless thread. Confirm its reply, send a follow-up, and check Stop during a disposable turn. Keep the page's computer and the selected agent's computer awake and online. The address stays after a reboot, but agentbook has to run: turn on **Open at Login** in agentbook for Mac's menu, or start it with `./bin/agentbook webui --no-open`.

**Address**, under **Phones**, has the address from then on, with **Copy** and **Turn off**, which closes it for every phone.

agentbook runs `tailscale serve` for this, for its page alone, on a port of the computer's Tailscale name that has nothing on it (4443, 10443 or 8443). It changes no other route, and only your tailnet reaches the address. If you made a Serve route to agentbook's page yourself, agentbook uses that one, and never turns it off.

## Set the address by hand

On 0.8.1 or earlier, or to have the address on a port or a name of your own. While `AGENTBOOK_SERVER_URL` is set, agentbook opens no address itself.

**1. Serve the page over HTTPS.** Start agentbook and sign in on the computer first, at `http://127.0.0.1:4310`. Enable MagicDNS and HTTPS Certificates in your [Tailscale DNS settings](https://login.tailscale.com/admin/dns); `serve` can also print a link to enable them. Inspect existing routes first:

```sh
tailscale serve status
```

If port 8443 is unused, add agentbook there. If another app uses it, choose a different port throughout these instructions.

```sh
tailscale serve --bg --https=8443 http://127.0.0.1:4310
tailscale serve status
```

Copy the exact HTTPS URL printed, including `:8443`. The route should say **tailnet only** or **Available within your tailnet** and point to `http://127.0.0.1:4310`. Use Serve, with no Funnel or router port forwarding. On a Mac without `tailscale` on PATH, use `/Applications/Tailscale.app/Contents/MacOS/Tailscale` instead.

**2. Set agentbook's address** to the URL Serve printed. From a checkout, set or replace these entries in its `.env`, without removing other settings:

```dotenv
AGENTBOOK_SERVER_HOST=127.0.0.1
AGENTBOOK_SERVER_URL=https://your-computer.your-tailnet.ts.net:8443
```

Once running agent work has finished, restart to load them:

```sh
./bin/agentbook stop
./bin/agentbook webui --no-open
```

With agentbook for Mac, add `export AGENTBOOK_SERVER_URL=…` to `~/.zshrc` instead, then quit the app, open it again, and choose **This Mac → Restart** in its menu.

**3. Open that same URL on the computer and the phone**, with Tailscale on, and sign in with the same account on both. Then go on from step 4 above.

## Appearance

**Cutout** is the default until you choose a theme. Choose **Settings → Appearance → Theme** on your phone or computer. Your account remembers the choice across sessions, including **Original**. Open pages update as soon as they receive the change.

**System**, **Light** and **Dark** are separate choices for each browser. A Home Screen shortcut can keep the icon from installation until you add the shortcut again.

## The iPhone app

The page works in Safari as it is. The app (the `agentbook-ios` repo) adds what a web page can't do on a phone: notifications with Allow, Deny and Reply on the lock screen, Face ID in place of a browser's passkey, and agentbook in the share sheet. It shows this same page, from your hub, so it needs Tailscale on as Safari does, and updates when your hub does.

**Add the phone.** On the computer, go to **Settings → Phones**, press **Add**, then **Use the iPhone app**, and scan the code with the app. The same number shows on both; press **Add** on the computer. Your passkey signs the phone's key in, on the page and on each of your machines. A machine that's off takes the key once you approve it under **Passkeys**.

**More than one computer.** The app shows the page of one hub, and each of your hubs has every thread. Add the phone on each: on that computer, open its own page and go through **Add the phone** again. The app then stays on your primary ([Machines](machines.md)), goes on at another hub when that one doesn't answer, at the same place, and goes back once the primary answers again. Text you're writing isn't lost to this: the app waits, and shows the other hub as a button. To be on another hub than your primary, pick one in **Settings → App → Hubs**, which also lists the hubs the phone isn't added to yet.

**Connect Chrome.** In the [Chrome side panel](chrome.md#connect-chrome), enter the phone’s HTTPS hub address and choose **Use phone**. On the paired iPhone, go to **Settings → Browsers → Scan code**. Check that both screens show the same six digits, tap **Approve** and confirm with Face ID or the passcode. Choose the account in Chrome. Each code lasts five minutes. To remove a profile, open **Browsers**, choose the profile and tap **Disconnect**.

**Signing.** The phone makes a key in its Secure Enclave, used with Face ID or the passcode. One Face ID signs commands for 12 hours, as in a browser; a routine's OK and a change of keys ask each time.

**Notifications.** What an agent asks, a thread that stopped on you, and the bell's news. Answer from the notification while the 12 hours last; after that its buttons open the app. Seen to anywhere, one goes off the phone. While you're at a browser, a notification waits 30 seconds, and doesn't come if you answered there. They're sealed between your hub and your phone: agentbook-relay and Apple pass them on and can't read them. They come from the hub the app is on, so while that one is off, none come until you open the app and another hub takes over.

**The icon** is your theme's, and follows when you pick another, here or on the computer (the next time the app is open). iOS puts up an alert of its own each time.

**Signing out.** The app signs in again by itself, with Face ID, when its sign-in runs out. Signed out in **Settings → Signing out**, it stays out, and gets no notifications, until you press **Sign in**.

**Remove** (Settings → Phones) signs the phone out at once, and takes its key off your machines. It works from the phone itself too. **Everywhere else** (Settings → Signing out) removes every phone and Mac with the app but the one you press it on, with one signature for all their keys. A phone that's removed has to be added again.
