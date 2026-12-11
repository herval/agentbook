# Vault

**Settings › Vault** keeps the keys your agents use by name: API keys, tokens, a database URL. You type a value once and it's never shown again, on the page or to an agent. An agent runs a command with the key in that command's environment, and what the command prints has the key masked. The design, with what's still to come (narrowing a key to some agents or workspaces, spokes, Ask first, keys an agent asks you for on Needs you), is [design/vault.md](../design/vault.md).

## Adding keys

**+ Add a key** takes a name (as an environment variable: `OPENAI_API_KEY`), the value, and a note for you and the agents. **Paste a .env** reads a file's `NAME=value` lines (with `export`, quotes and comments) and adds a key for each; a name you have already is left as it is unless you tick **replace it**. Each key's row shows its note, a hint of its value (`sk_live_••••a9F2`: what it starts with and its last four characters, kept in plain beside the sealed value), and who used it last. Opening a key gives its note, **Replace** (a new value), **Remove**, and its **Log**: every command it was handed to, which thread and agent, on which machine, kept 90 days.

## How agents use them

Every agent of yours on your hubs may use every key: not a spoke, nor a cloud machine, and nobody else's agents. A thread's brief names the keys, and `ab_vault` lists them with their notes. The agent uses one through its shell:

```sh
~/.agentbook/bin/agentbook-cli vault run OPENAI_API_KEY -- python eval.py
~/.agentbook/bin/agentbook-cli vault run STRIPE_TEST_KEY -- sh -c 'curl -u "$STRIPE_TEST_KEY:" https://api.stripe.com/v1/balance'
some-command | ~/.agentbook/bin/agentbook-cli vault mask
~/.agentbook/bin/agentbook-cli vault list
```

agentbook-cli writes that `bin/agentbook-cli` in its data folder as it starts, since agents' shells don't have it on their PATH. `vault run` asks agentbook-cli's daemon for the keys, with the machine's key (`cli/local.key`), so another person's process on a shared machine gets nothing. The daemon asks the server for the thread the command runs in, and holds what it got in memory for 5 minutes, never on disk; a key replaced or removed on the page reaches it within seconds. The command gets the keys in its environment, and `vault run` masks each value in what it prints, on stdout and stderr, as `[redacted: OPENAI_API_KEY]`: as it is, split across two writes, in base64 (a `Basic` header's too), URL-encoded and JSON-escaped. Values under 8 characters aren't masked. Its exit code is the command's own; 125 is `vault run`'s, when it can't run it (a key that isn't there says so).

The values agentbook-cli handed out are masked in everything it sends its server too (messages, steps, diffs), whatever their shape, even on a machine whose gate turns redaction off, so nobody you share a thread with sees one.

What masking can't stop: a command that changes a key before printing it (reverses it, splits it), and a command that sends a key somewhere. Masking keeps a key out of what an agent sees; which machines get keys at all is what keeps them off a box.

## Where they're kept

In the server's database, each value sealed on its own with the server's secret key (as [connector keys are](connectors.md#how-connectors-are-kept)), so a copy of the data folder or a backup has only sealed values. A server with no secret key keeps no vault, and the page says so. Whoever runs the server can read the keys, as they can read every thread: for your own agentbook, that's you. Deleting your account deletes your Vault and its log.
