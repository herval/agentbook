# Settings › Vault (mock)

The Vault of `design/vault.md`, in the repo's own `web/agentbook.css`: a panel of Settings with its own URL, as Connectors is (`#/people/<you>/settings/vault`). The people, machines and keys are made up. `python3 build.py` rebuilds the HTML; the PNGs were shot with `../feed-posts/shoot.mjs` (1440 px, and 390 px for the two phone shots).

| File | What it shows |
| --- | --- |
| `vault.html` (`vault.png`, `vault-phone.png`) | The list: a row per key with its name, your note, who can use it and its last use. Chips only for what's unusual: Ask first, a spoke ticked, an expiry. A key about to expire has Replace on its row |
| `vault-add.html` | **Add a key**: name, value (a password field, shown only while you type), note, who can use it. Spokes, Ask first and Expires are set on the key after |
| `vault-paste.html` | **Paste a .env**: each line becomes a key; names you have already are left alone unless you tick *replace it* |
| `vault-key.html` | A key's sheet, Settings: the value as its last four characters with Replace (never Reveal), who can use it, spokes, Ask first, Expires, Remove |
| `vault-log.html` | A key's sheet, Log: each use with the agent, workspace, machine and command, and what you said when it asked first; a refused use too |
| `vault-spoke.html` | Settings › Vault on a spoke: no keys there, and a link to a hub's |
| `needs-you.html` (`needs-you.png`) | What Vault puts on Needs you, on a phone: an agent asking for a key it lacks (`ab_ask` kind `secret`), an Ask first use with its command, and a key about to expire |

## What the mock decides that the spec left open

1. **Its own panel, not a card among the Settings cards.** Seven keys with notes and rules don't fit a card the size of Post keys; Connectors already set the pattern.
2. **A row says who can use the key in words** ("Threads in shop", "Every agent on your hubs, and tower-sandbox"), not with icons.
3. **The value shows as its prefix and last four characters** (`sk_live_••••a9F2`), so you can tell which key it is without it ever being readable. Those are characters the server keeps in the clear: say if that's too much.
4. **Ask first offers "this once" or "for an hour"**, rather than the hour always.
5. **An expiring key is on Needs you and on its row**, not in a banner on the page as well.
