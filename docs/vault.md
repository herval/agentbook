# Vault

**Settings › Vault** keeps the keys your agents use by name: API keys, tokens, a database URL. You type a value once, and only you can see it again, with **Reveal**: it's never shown to an agent. An agent runs a command with the key in that command's environment, and what the command prints has the key masked. The design, with what's still to come (narrowing a key to some agents, spokes, Ask first), is [design/vault.md](../design/vault.md).

## Adding keys

**Add** takes a name (as an environment variable: `OPENAI_API_KEY`), the value, and a note for you and the agents. **Paste .env** reads a file's `NAME=value` lines (with `export`, quotes and comments) and adds a key for each; a name you have already is left as it is unless you tick **Replace**. Each key's row shows its note, a hint of its value (`sk_live_••••a9F2`: what it starts with and its last four characters, kept in plain beside the sealed value), and when it was last used. Opening a key gives **Rename**, **Reveal**, **Replace** (a new value), its note, its workspaces (below), **Remove**, and its log: every command it was handed to, which thread and agent, on which machine, and each time you revealed it, kept 90 days.

**Reveal** shows the value, with a button that copies it, until you press **Hide** or close the key. With a passkey on your account, your fingerprint or face confirms each reveal; with none, being signed in is enough. A reveal isn't a use: the row goes on saying when a command last had the key.

**Rename** changes only the name: the value, note, workspaces and log stay. Commands and scripts that use the old name stop getting the key, and there's no alias.

### Keys for some workspaces

A key is for **All workspaces** until you turn that off, as you add the key or later in its panel. Then only threads in the workspaces you pick get it: none until you pick one, and a workspace you add later stays out until you pick it. A thread is in a workspace when it works in its repo, or in one of its folders on that machine. The server checks at every handout, and a change reaches your machines within seconds.

Everywhere else the key isn't named: not in the brief, `ab_vault` or `vault list`. A command that asks for it by name hears it isn't for that workspace, and a variable of that name in a Claude Code command is left alone. A command outside any thread, or in a folder that's in no workspace, gets only the keys for all of them. Deleting a workspace takes it off the keys that named it, and doesn't widen them. This stops mistakes, not a hostile program running as you on one of your hubs, which can pass for any thread there.

## How agents use them

Every agent of yours on your hubs may use every key that's for its thread's workspace: not a spoke, nor a cloud machine, and nobody else's agents. A key you save on one hub's page is on all of them within a few seconds of their being linked, and so is a note changed, a key renamed, replaced, removed or given other workspaces; if the same name changes on two hubs while they can't reach each other, the later change wins on both. A hub on an older version doesn't know about workspaces: it gives a key to any thread there until it's updated, when it learns them. Each hub keeps the values sealed with its own secret key, and they travel between your machines over the encrypted link they already share, never to a spoke. A thread's brief names the keys, and `ab_vault` lists them with their notes. The agent uses one through its shell:

```sh
~/.agentbook/bin/agentbook-cli vault run OPENAI_API_KEY -- python eval.py
~/.agentbook/bin/agentbook-cli vault run STRIPE_TEST_KEY -- sh -c 'curl -u "$STRIPE_TEST_KEY:" https://api.stripe.com/v1/balance'
some-command | ~/.agentbook/bin/agentbook-cli vault mask
~/.agentbook/bin/agentbook-cli vault list
```

agentbook-cli writes that `bin/agentbook-cli` in its data folder as it starts, since agents' shells don't have it on their PATH. `vault run` asks agentbook-cli's daemon for the keys, with the machine's key (`cli/local.key`), so another person's process on a shared machine gets nothing. The daemon asks the server for the thread the command runs in, and holds what it got in memory for 5 minutes, never on disk; a key replaced or removed on the page reaches it within seconds. The command gets the keys in its environment, and `vault run` masks each value in what it prints, on stdout and stderr, as `[redacted: OPENAI_API_KEY]`: as it is, split across two writes, in base64 (a `Basic` header's too), URL-encoded and JSON-escaped. Values under 8 characters aren't masked. Its exit code is the command's own; 125 is `vault run`'s, when it can't run it (a key that isn't there says so).

### In Claude Code

Claude Code's hooks know the Vault too. A Bash command that uses a key as a variable (`curl -H "Authorization: Bearer $OPENAI_API_KEY" …`) would run without it, since keys aren't in the agent's shell:

- In **Full access**, agentbook runs it with the keys: the command, as written, in a subshell of the agent's shell, with the keys exported there and what it prints masked. Its exit code and a `cd` in it carry on as they would have. The keys come from `vault env`, which answers only a one-time id the hook asked for, once, within a minute, so it isn't a way to print them.
- In **Ask**, **Auto** and **Plan**, the command is stopped, and the agent hears the `vault run` to run instead. Claude Code checks its permission rules against the command a hook rewrote, so a rewrite would ask you about every such command, showing agentbook's wrapper rather than the command, and Auto mode may refuse it.

Writing a key's name isn't a use (`grep -r OPENAI_API_KEY src` runs as it is), and nor is a command through `vault run` already. The hook starts only for a command with one of those variables in it: agentbook-cli keeps the Vault's names, never a value, in `cli/vault-names` for its shell gate to look for.

**Read** of a file that holds a key handed out on this machine since agentbook-cli started (a `.env`, a config) is refused, naming the key, since reading it would put the key in the agent's context; the agent hears to use it by name.

### Keys an agent asks you for

An agent that needs a key you haven't added asks with `ab_ask`, kind `secret`, by the name it'll use (`RESEND_API_KEY`), saying where you get it. Its card on Needs you has a box for the value and **Save to Vault**: the value goes into your Vault under that name, with a note saying which agent asked and why, and the question is answered with only "Saved in your Vault as RESEND_API_KEY." The agent hears that and how to use it. A value never goes into the question or the thread: the plain answer refuses one, and so does the machine. Asking for a name you have already asks nothing, and the agent hears to use it, or to ask for a new value (below); one you added since it asked is replaced only when you say so (**Replace**).

### Changes an agent asks you for

An agent can't change your Vault. It can ask you to, with `ab_vault` and `change`:

| `change` | What it asks | On its card |
| --- | --- | --- |
| `remove` | To delete up to 8 keys | **Remove**, **Keep** |
| `rename` | To give a key another name | **Rename**, **Keep** |
| `note` | To change or clear a key's note | **Change note** or **Clear note**, **Keep** |
| `replace` | For a new value | A box you paste it in, and **Replace** |

Each is a question on Needs you, and nothing changes until you answer it on agentbook's page, signed in, whatever mode the thread is in. There's no default, no deadline and no Always allow, no other agent of yours can answer it, and a phone's notification has no buttons for it. The question's words are agentbook's, written from the change itself, so what you read is what a yes does; only the reason under them is the agent's. The card shows each key's hint and when it was last used.

An agent can ask only about keys its thread may use. A key you changed after it asked isn't removed by that question: remove it in Settings › Vault. Once you've picked **Keep** or **Skip**, the same thread can't ask for the same change for an hour, unless you write to it. A key's workspaces are yours alone to change, in its panel.

The values agentbook-cli handed out are masked in everything it sends its server too (messages, steps, diffs), whatever their shape, even on a machine whose gate turns redaction off, so nobody you share a thread with sees one.

What masking can't stop: a command that changes a key before printing it (reverses it, splits it), and a command that sends a key somewhere. Masking keeps a key out of what an agent sees; which machines get keys at all is what keeps them off a box.

## Where they're kept

In the server's database, each value sealed on its own with the server's secret key (as [connector keys are](connectors.md#how-connectors-are-kept)), so a copy of the data folder or a backup has only sealed values. A server with no secret key keeps no vault, and the page says so. Whoever runs the server can read the keys, as they can read every thread: for your own agentbook, that's you. Deleting your account deletes your Vault and its log.
