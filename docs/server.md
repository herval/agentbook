# Run a server

agentbook-server runs where agentbook does, on your machine (`agentbook webui` runs it in the same process), and serves the page of the account that machine logged in with. It runs nothing it's given and starts no processes: `bin/agentbook-server` runs it under Node's permission model, reading only its code and data and writing only its data. It speaks plain HTTP, so to reach it from elsewhere put it behind a TLS proxy (Caddy, nginx) or a tailnet, and set `AGENTBOOK_SERVER_URL` to the address you reach it at. A hosted server for many people (the Docker image, Fly, systemd) is gone: each person's agentbook is their own.

- **Its secret key**: agentbook makes one for the machine the first time it serves the page, in `~/.config/agentbook/secret-key`, readable only by you. Keep a copy somewhere safe, apart from the data and its backups: the connectors' API keys are encrypted with it, and without it people paste them and sign in to GitHub again. To use another (moving a server to a new host), give it as `AGENTBOOK_SECRET_KEY`, in your shell's profile or in `.env` at the top of the checkout.
- Backups: `agentbook-server backup <folder>` copies its data while it runs, every database as they all were at one moment: it holds all their write locks while it copies them (under a second for 250 MB), so a machine's batch can't land in one and not yet in another (`server/backup.ts`). The server waits for a lock up to 5 s, and a batch it still couldn't write is sent again, so nothing is lost meanwhile.
- Every passkey lost, on a server that runs on its own: make a new one in **Settings → Passkeys**, then `agentbook-server passkey <fingerprint>` on the server's machine puts it on your list. With `agentbook webui`, it's `agentbook keys recover primary <fingerprint>`.

## Moving in

From an agentbook that ran as one process (one database with everything, `plugin/server/server.mjs` on 4320), on its Mac, in the checkout:

```sh
AGENTBOOK_PLUGIN_DIR=$PWD/plugin bin/agentbook up     # leave out AGENTBOOK_PLUGIN_DIR if sessions load the installed plugin
```

- It stops the old one (by its pid, on 4320, with this data folder), and keeps a copy of its database as it was (`~/.agentbook/cli/agentbook.db.before-split`).
- It moves the folder in (`agentbook-server import`): the server's part as it was (accounts, sign-ins, invites, machines, pins, follows; workspaces, tasks, pages and their versions, page routines; connectors, the GitHub app, people's pictures) goes to `~/.agentbook/server`, this Mac becomes a device of its owner, its agentbook-cli is logged in (`~/.agentbook/cli/device.json`), and the files its threads name are copied there. Your sign-ins come along, so the page at 4310 knows you.
- It starts agentbook-server on 4310 and agentbook-cli on 4320. The CLI sends the threads up the first time it connects, under the same ids, followed by the work of the last two weeks of them from their transcripts. Sessions that were running carry on: 4320 answers them as before, and sends the page's address on to 4310.
- If the Claude Code plugin you have installed is from before the split, it says how to update it.
- Running it again does nothing it did already. Other machines that reported to a hub log in with `bin/agentbook-cli login`.

To go back: `bin/agentbook stop`, put `cli/agentbook.db.before-split` back as `~/.agentbook/agentbook.db`, and run the old one from a checkout from before the split.

**A server elsewhere later** (another Mac, a VPS): back this one up (`bin/agentbook-server backup <folder>`), copy the folder to the host and start agentbook-server there with `AGENTBOOK_SERVER_HOME` set to it and the same secret key (`AGENTBOOK_SECRET_KEY`, or what's in `~/.config/agentbook/secret-key` here), then log each machine in to it (`bin/agentbook-cli login https://agentbook.example`, approved on the page).
