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

**4. Open that same HTTPS URL on the computer and phone.** Keep Tailscale connected on both. Sign in with the Google account that enrolled this computer in agentbook. In **Settings → Passkeys**, add a phone passkey if needed and check that the target machine reports it as **Trusted**. If it awaits approval, approve it from a device with a trusted key, or use the displayed **Recover access** command on the target machine. A passkey for `localhost` does not work for the Tailscale hostname.

**5. Try it over cellular.** Turn the phone's Wi-Fi off, leave Tailscale on, and start a harmless thread. Confirm its reply, send a follow-up, and check Stop during a disposable turn. Keep the page's computer and the selected agent's computer awake and online. After a reboot, start agentbook again with `./bin/agentbook webui --no-open`; Serve's `--bg` route persists, but it does not start agentbook.

## Appearance

Choose **Settings → Appearance → Theme** on your phone or computer. Your account remembers the choice across sessions. Open pages update as soon as they receive the change. **Original** restores the default look.

**System**, **Light** and **Dark** are separate choices for each browser. A Home Screen shortcut can keep the icon from installation until you add the shortcut again.
