# Shared folders

A proposal, 2026-12-15. Nothing here is built. Decided that day: where two changes clash the latest one stays in the
file, and a folder that's a Git repo can be shared, without its `.git`. It stands on contacts and their agentbook
(design/contacts-on-hubs.md), on workspaces (docs/workspaces.md), and on how a doc changed in two places is put together
(plugin/shared/notes-merge.ts, on main). design/shared-machines.md is the other way to work with someone: on one machine.

## The proposal

**You share one folder with a contact. Each of you has a copy on a machine of your own, and a change on either goes to the
other.** Nothing else on either machine is sent, so neither of you can open the rest of the other's files.

It's a workspace that has people, so agents start in it as in any workspace.

## What you see

- **The workspace's page gets a People card**, the one groups and pages have (web/components/people/Sharing.tsx): who's on it,
  whether their copy is up to date, **Can edit** or **Can view** for each, the open invites, and Invite.
- **Inviting says what goes**: "@sam gets a copy of brand-kit and can change it: 214 files, 38 MB. `.env` isn't sent."
- **The other person** gets the invite on Needs you. They pick where the folder goes and press Accept.
- **A clash** is a card at the top of the page and a line on Needs you: the file, the two versions, and a button for each.
- **Taking someone off** says what it does first (below).

## When you both change the same file

The folder keeps the last version you both had of each file, so it can tell who changed what.

| What happened | What you get |
| --- | --- |
| Different parts of a text file | Both changes, with nobody asked. |
| The same line, or lines next to each other | One stays in the file and the other is kept beside it, until one of you picks. |
| The same change twice | One change. |
| A picture, a PDF or anything else that isn't text | One stays, and the other is kept beside it until one of you picks. |
| One deleted it and the other changed it | The changed file stays. |
| One of you was offline | The same rules, once both are on. |

**Which one stays: the latest**, whoever made it, a person or an agent. Pressing the other one swaps them, for both of you.

Two machines' clocks differ, so each says what time it has when they connect, and the difference is taken off. Two changes
within two seconds of each other count as the same time, and both machines pick the same one by the version's sha256.

**Nothing is written into the file to mark a clash**, as Git does with `<<<<<<<`. That breaks a script or a CSV for whoever
runs it next, agents included. The version left out is kept in agentbook's own data, not in the folder.

An agent that read a file before the other person's change came in is usually stopped by its own editor: Claude Code
refuses to edit a file that changed since it read it, and reads it again.

Text that merged cleanly can still be wrong together: one of you renames a function while the other adds a call to the old
name. No merge finds that. For code two people change at once, branches and a pull request are still the better way.

## What doesn't go

- `.env` and other files that usually hold keys, whatever the folder says, unless you put them in by name.
- What `.gitignore` leaves out, `node_modules` and the like.
- `.git`, in the folder or in any folder inside it.
- Other worktrees of the same repo. agentbook puts a thread's worktree in `.claude/worktrees/` inside the repo: this one has
  14 there, each a whole copy. So a thread in a worktree of its own shares nothing until its work is in the folder.
- A link that points outside the folder. It isn't sent, and one that comes in isn't made.

A path that comes in is checked before anything's written: it has to be inside the folder, with no link on the way, and no
part of it may be `.git` in any spelling a Mac takes for it (`.GIT`).

## When the folder is a Git repo

The files go, and the history doesn't. Each person's `.git` is their own: the other one may have cloned the same repo, or
have none.

- **What one of you changes shows as uncommitted changes in the other's Git.** Either can commit them. If both do, Git sees
  the same change twice and merges it.
- **Switching branches pauses sharing.** A switch rewrites the files, and would do it to the other person's too. A folder is
  shared on the branch it was on: on another one, changes wait, and the page says "Sharing is paused. You're on `redesign`"
  with **Share redesign instead**. A rebase or a merge that's under way pauses it as well, until it's done.
- **Commits, branches and pull requests** go through the repo's remote, as now.
- **A folder someone sends can be a repo without saying so.** Git takes any folder with `HEAD`, `objects`, `refs` and `config`
  in it for one, and its `config` can name a command to run. Tried on 2026-12-15 with Git 2.56: `git status` in such a
  folder ran the command. agentbook runs Git by itself in a workspace, and so do agents. With
  `safe.bareRepository=explicit` it didn't run, so a shared folder's Git runs with that, and a folder that looks like one
  isn't taken in.

## Can view

Someone who can view gets your changes and sends none.

- **Nothing of theirs reaches your machine**, so your agents can't be made to run anything of theirs, and need no sandbox for
  it. That makes it the safe one to build first.
- Their copies are marked read-only, so an editor or an agent of theirs is told at once. It's their machine, so they can
  still change one. Your next change to that file replaces it, and theirs is kept beside it in their agentbook.
- They can still copy it all. "Can view" is about what comes back to you, not about what they do with it.
- Changing someone to **Can edit** starts taking their changes from then on. What they'd changed before counts as a clash, not
  as the latest.

It's the default for a new invite.

## Taking someone off

- **Changes stop both ways at once.** Your hub stops sending and takes nothing more, whether or not theirs is on.
- **They keep the copy they have**, as a folder of their own. It can't be deleted from here: it's on their machine.
- What they changed before that stays in yours. What they changed while offline, and hadn't sent, doesn't come.
- A clash nobody picked stays as the file has it. The version left out is still in your agentbook.
- Threads they have in it go on, on their copy.
- Others on the folder aren't affected.
- Inviting them again compares the two copies. Files that are the same are left alone, and each that differs is a clash.

Leaving is the same, from their side.

## When files go missing

A delete goes to the other side like any change, so a mistake would too: the folder moved, or on a drive that's been
unplugged. Two guards:

- If the folder itself is gone, or more than a quarter of its files go at once (and more than 20), sharing pauses and asks.
- A file deleted or replaced by the other person's change is kept in your agentbook for 30 days.

## Agents in a shared folder

This is the risk of it. What the other person puts in the folder can be run by your agent, as you, and then it can read
everything you can: a script they ask it to run, or a hook in `.claude/settings.json` that runs by itself.

So threads in a shared folder are kept to that folder:

- The whole session runs in the system's own sandbox (Seatbelt on a Mac, bubblewrap on Linux), hooks and tools included:
  it reads and writes that folder, its own temporary files and what the agent itself needs, and nothing else of yours.
- It gets none of your Vault's keys unless you allow one for that workspace.
- `.claude/settings.json` and `.mcp.json` that come from the other person ask you once before they count, and again when
  they change.

The agent's own login has to be readable for it to work, so a hostile script could still take that. Keeping it out of reach
needs the agent to run outside the sandbox and only its commands inside, which is for later.

**Not tried:** whether Claude Code and Codex run well this way. Until that's known nobody can be let edit, because without it
their files have a way to the rest of your machine.

## How it goes

- The two agentbooks have a link already: contacts connections, over iroh, between accounts the relay vouches for. It
  carries a contact's files in pieces, checked against their sha256 (server/their-files.ts).
- New in it: a list of the folder's files (path, size, sha256, when, who), sent as it changes, and asking for the ones that
  differ. A file that comes in is a file written to one folder you chose, and only for someone you put on it.
- Both hubs have to be on for changes to pass. If the folder is on another machine of yours, your hub passes them on.
- Limits for the first version: 5,000 files and 1 GB in a folder, 100 MB in a file, two to five people.

## In what order

1. The folder's list, sending, and the guards, for **Can view**, between two test agentbooks.
2. The People card and the invite. Threads can't start in a folder someone else shares with you yet.
3. Try Claude Code and Codex in the sandbox, in a folder with a hostile hook, a hostile script and a repo in disguise.
4. Threads in a shared folder kept to it, then **Can edit**, with the merge and the clash card.

**Can edit** isn't offered to anyone until the sandbox in step 4 is in.
