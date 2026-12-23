# Workspaces, worktrees and pull requests

## Workspaces keep sessions together

A workspace is a repo or a folder, listed in the sidebar. A repo's checkouts are found on every machine by their git remote, and a machine without one clones it when you start a session there.

A thread of yours working in a folder that isn't a workspace says so on its folder's chip: click it, and Add it as a workspace adds it (a clone of a repo, as that repo), and you stay on the thread, whose chip then goes to it.

## The main branch stays up to date

In a workspace whose checkouts have a git remote, each machine brings their main branch (the one origin's HEAD names, else `main` or `master`) up to date with the remote's every 15 minutes, so a new worktree starts from what's there now. **Keep main branch up to date** in the workspace's Settings turns that off, for its checkouts on every machine; it's on unless you turn it off.

It only moves forward (`git merge --ff-only`), and never over your work:

- A main with commits the remote doesn't have stays where it is. If the remote has new ones too, Settings says so.
- Where main is checked out, its files move with it, uncommitted changes to other files kept. When a changed file, or one git doesn't track, is in the way, nothing moves, and Settings names the file.
- While an agent is working in that checkout, it waits, and the machine's log (`~/.agentbook/cli/cli.log`) names the thread. One in a worktree doesn't hold it up.
- It uses the machine's own git sign-in and never asks for one. A fetch that fails is tried again after 15 minutes, then 30, then every hour, and Settings says why it failed.
- The repo's hooks don't run (a `post-merge` that installs packages, say).

Your other branches aren't touched. It's done on the machine, in `plugin/cli/main-branch.ts`.

## Worktrees: what's open on each branch

Every branch a thread worked on, and every worktree in the project's folder, has a page of its own (`#/worktrees/<id>`): in the sidebar, each workspace lists its active ones under it (work left, and a pull request open or a branch changed in the last day), and its Show all opens Worktrees (`#/worktrees`) narrowed to that workspace, as a list or as a timeline (each project's main branch down the middle, each worktree off the commit it left it at), and its workspace's Worktrees tab lists its own, with what needs you, what's live, what's idle and what's done, and each is one click from its threads' branch chips. It says which task it's in, if any (a task can hold many of them: see [Tasks](tasks.md#a-task-that-ships)). Its threads are beside it, the ones that need you first, and it says what isn't on main yet (commits, and files not committed), how far main moved under it and which files changed on both, every thread that worked on it, what happened there in order, and its changes from git, each file opening to its diff. From there, write to its thread or start one on it, ask it to open a pull request (in a repo on GitHub), rebase from main or land, and clean it up (its worktree and branch) once nothing on it is left to land.

## A branch with a pull request is that pull request

In a repo on GitHub, a branch's worktree page shows its pull request once it has one, read from GitHub as you (with your GitHub connector), and so do your pull requests whose branch none of your machines has: the open ones you opened, the ones your threads opened or linked, and the ones merged or closed this week (folded away). A branch keeps its pull request after it's merged or closed, until something's committed on it again (then it's new work, a branch of its own) or you clean it up from the pull request's page. Each one's page has what GitHub has on it, and what its branch has on your machines that GitHub doesn't (files not committed, another commit than the one pushed): whether it can merge (conflicts, behind, blocked, ready), its checks with the failing ones first, its review and who it waits on, its unresolved review threads with what was said, its description, labels, commits, comments and reviews in order with its threads, and the files it changes, each opening to its diff. From there, write to its thread or start one, or have one fix its checks, address its review, rebase from its base, or merge it. Each of its review threads, reviews and comments can be answered right there, on GitHub as you (a thread resolved too, with Undo), or told to its agent: what you write about that one goes to the thread working on it, with what was said there and how to answer it on GitHub, or starts one. So can each file it changes, and each file a branch changes. Answering on GitHub needs a GitHub connector that may write: a personal access token with the repo scope, or agentbook's GitHub App with Pull requests: Read and write (an app made before asks only to read: its owner changes that on GitHub).

## How WIP is read

**WIP** comes from git, not from what agents record, so edits made from the shell count too. For each project sessions ran in, agentbook reads every 20 seconds (and whenever you open a worktree's page) its branches other than main (the one origin's HEAD names, else `main` or `master`) that a thread worked on, or that are checked out in the project's folder or a worktree inside it (where `claude --worktree` puts them). Worktrees other tools keep elsewhere, like Conductor's workspaces, aren't listed unless a thread works in one. A commit counts as on main when main has the same change (`git cherry`), so one that was cherry-picked or rebased onto main counts as landed. What git says is kept in agentbook's database, so a restart doesn't ask about every branch again: a branch is checked again when it or main moves (when only main moved, against its new commits alone), and a worktree's uncommitted files are read on every look while a thread works in it, and every half hour otherwise. At most 5 of these run at a time on a machine, and while git can't finish a check, the branch's commits count as not on main. Clean up runs `git worktree remove` (which refuses a worktree with changes) and deletes the branch, and only once nothing on it is left to land and no thread is working on it.

## How pull requests are read

**A branch's pull request** comes from GitHub's API, read on the server as the workspace's person, with their GitHub connection (Connectors) and nothing else: agentbook needs no `gh`, and uses no sign-in of the machine's, not even its owner's. "Yours" means what that account opened, plus the newest pull request of each branch your machines have, whoever opened it (`server/integrations/pulls.ts`). Nobody reads GitHub as anyone else: someone who hasn't connected GitHub sees their workspace's branches until they do, and what each person reads (a pull request's diff included) is kept apart, since GitHub says what each may see. A thread's pull requests are read on the server as the thread's owner, with their GitHub connection there, which never leaves the server. Until there's one, they're plain links. A repo's list is read every 90 seconds, every 20 while one of its pull requests is open on a page, and again when a thread links one it didn't have. When GitHub can't be read, the sidebar says why under the workspace and keeps what it had.
