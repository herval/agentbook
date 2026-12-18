// A checkout's main branch, kept up to date with its remote's: fetched, and moved forward when the remote's has
// commits it doesn't. Only ever forward (--ff-only), so nothing here loses a commit: with commits of its own the
// remote lacks, main stays where it is. Nor a file: where main is checked out, git refuses a move that would write
// over a change that isn't committed, or a file it doesn't track (an ignored one too, --no-overwrite-ignore).
// The daemon does it every 15 minutes, for the checkouts of the workspaces its server says (prefs' `main`).

import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { mainOf } from "./wip.ts";

// How it went. "none": no main branch here, or it follows no remote. "ahead": it has all the remote's does, and
// commits of its own. "busy": it's behind, and an agent is working where it's checked out, so it waits (`who`, for the
// log). "stuck": it's behind and can't move, or couldn't be fetched (`why`, for its person:
// web/components/workspaces/Workspace.tsx).
export interface MainSync {
  state: "none" | "current" | "ahead" | "moved" | "busy" | "stuck";
  branch?: string;
  // Where it moved from and to, or would once nobody works there.
  from?: string;
  to?: string;
  why?: string;
  who?: string;
}

// Nobody's there to answer git: one that needs a password, or a host's key accepted, fails instead of asking, on a
// terminal or in a window. And the repo's hooks don't run: with them kept in the repo itself (husky's), what was just
// fetched would run on its own.
async function quiet(root: string): Promise<NodeJS.ProcessEnv> {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", GCM_INTERACTIVE: "never" };
  if (!env.GIT_SSH_COMMAND) env.GIT_SSH_COMMAND = `${(await git(root, ["config", "--get", "core.sshCommand"]).catch(() => "")) || "ssh"} -o BatchMode=yes`;
  return env;
}
class GitError extends Error {
  said = "";
}
const git = (cwd: string, args: string[], { timeout = 8000, env = process.env }: { timeout?: number; env?: NodeJS.ProcessEnv } = {}) =>
  new Promise<string>((resolve, reject) => {
    execFile("git", ["-C", cwd, "-c", `core.hooksPath=${os.devNull}`, ...args], { encoding: "utf8", timeout, maxBuffer: 8 * 1024 * 1024, env: { ...env, LC_ALL: "C" } }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout.trim());
      const e = new GitError(err.killed ? `git ${args[0]} took over ${Math.round(timeout / 1000)} seconds` : err.message);
      e.said = err.killed ? "" : String(stderr || "").trim();
      reject(e);
    });
  });
const FETCH_MS = 3 * 60e3;
const MERGE_MS = 2 * 60e3;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
// Why git wouldn't, from what it said: its "fatal:" line, without a password its remote's URL has.
function saidWhy(e: GitError) {
  const lines = e.said.split("\n").filter((l) => l.trim());
  return (lines.find((l) => /^(fatal|error): /.test(l)) || lines.at(-1) || e.message).replace(/^(fatal|error): /, "").replace(/(\w+:\/\/)[^/@\s]+@/g, "$1").replace(/\.$/, "");
}
// The files in the way of a move, as git lists them (each on a line of its own, after a tab).
function inTheWay(e: GitError): string | null {
  const files = e.said.split("\n").filter((l) => l.startsWith("\t")).map((l) => l.trim());
  if (!files.length) return null;
  return `${/local changes/.test(e.said) ? "uncommitted changes" : "untracked files"} in the way: ${files[0]}${files.length > 1 ? ` and ${files.length - 1} more` : ""}`;
}

// `busy(dir)`: who's working in the checkout at `dir`, if anyone, asked just before its files would change.
export async function syncMain(root: string, busy: (dir: string) => string | null = () => null): Promise<MainSync> {
  const branch = await mainOf(root).catch(() => null);
  if (!branch) return { state: "none" };
  const config = (key: string) => git(root, ["config", "--get", key]).catch(() => "");
  // What it follows, as `git pull` there would; with nothing set, origin's of the same name.
  const remote = (await config(`branch.${branch}.remote`)) || "origin";
  if (!(await config(`remote.${remote}.url`))) return { state: "none", branch };
  const theirs = ((await config(`branch.${branch}.merge`)) || branch).replace(/^refs\/heads\//, "");
  const ref = `refs/remotes/${remote}/${theirs}`;
  const name = `${remote}/${theirs}`;
  const stuck = (why: string): MainSync => ({ state: "stuck", branch, why });

  // Only that branch, and FETCH_HEAD left alone: it's whoever fetched here last's.
  try {
    await git(root, ["fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", remote, `+refs/heads/${theirs}:${ref}`], { timeout: FETCH_MS, env: await quiet(root) });
  } catch (e) {
    return stuck(`couldn't fetch ${name}: ${saidWhy(e)}`);
  }
  try {
    const [from, dir] = (await git(root, ["for-each-ref", "--format=%(objectname)%09%(worktreepath)", `refs/heads/${branch}`])).split("\t");
    const to = await git(root, ["rev-parse", "--verify", `${ref}^{commit}`]);
    const [own, behind] = (await git(root, ["rev-list", "--left-right", "--count", `${from}...${to}`], { timeout: 30e3 })).split(/\s+/).map(Number);
    if (!behind) return { state: own ? "ahead" : "current", branch };
    if (own) return stuck(`${plural(own, "commit")} on ${branch} ${own === 1 ? "isn't" : "aren't"} on ${name}`);
    const moved: MainSync = { state: "moved", branch, from, to };
    if (dir && fs.existsSync(dir)) {
      const who = busy(dir);
      if (who) return { state: "busy", branch, from, to, who };
      await git(dir, ["-c", "merge.autoStash=false", "merge", "--quiet", "--ff-only", "--no-overwrite-ignore", to], { timeout: MERGE_MS });
    } else {
      // Checked out nowhere, so only its ref moves: as a fetch from here to here, which refuses anything but forward,
      // and a branch that was checked out since.
      await git(root, ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", ".", `${ref}:refs/heads/${branch}`]);
    }
    return moved;
  } catch (e) {
    return stuck(inTheWay(e) || saidWhy(e));
  }
}
