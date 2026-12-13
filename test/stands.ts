// Where a thread's work stands, from its folder's git (plugin/cli/stands.ts): Branch, Main and Pushed, and the stops
// its agent names after them, the first one not reached with its button.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gitStands, mergeStands } from "../plugin/cli/stands.ts";

let failures = 0;
const check = (cond: unknown, label: string) => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}`);
  if (!cond) failures++;
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stands-"));
const repo = path.join(dir, "repo");
const remote = path.join(dir, "remote.git");
const git = (cwd: string, ...args: string[]) => spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" });
fs.mkdirSync(repo);
git(dir, "init", "-q", "--bare", remote);
git(repo, "init", "-q", "-b", "main");
fs.writeFileSync(path.join(repo, "a.txt"), "a\n");
git(repo, "add", "-A");
git(repo, "commit", "-qm", "a");
git(repo, "remote", "add", "origin", remote);
git(repo, "push", "-q", "origin", "main");
const names = (st: { stop: string; ok: boolean; note?: string; ref?: string }[]) => st.map((s) => `${s.stop}:${s.ok ? "ok" : s.note}`).join(" ");

check(names(await gitStands(repo)) === "Main:ok Pushed:ok", "on main, pushed: Main and Pushed both reached");
fs.writeFileSync(path.join(repo, "a.txt"), "b\n");
check(names(await gitStands(repo)) === "Main:1 file not committed", "on main with a change not committed: Main not reached yet, and no Pushed");
git(repo, "commit", "-qam", "b");
check(names(await gitStands(repo)) === "Main:ok Pushed:1 ahead of origin", "committed on main, not pushed: 1 ahead of origin");

// A worktree on its own branch.
const wt = path.join(dir, "wt");
git(repo, "worktree", "add", "-q", "-b", "feature", wt);
fs.writeFileSync(path.join(wt, "c.txt"), "c\n");
git(wt, "add", "-A");
git(wt, "commit", "-qm", "c");
const onBranch = await gitStands(wt);
check(names(onBranch) === "Branch:ok Main:1 commit not on main" && onBranch[0].ref === "feature", "a branch with a commit main lacks: Branch reached, Main not, and no Pushed past it");
git(wt, "push", "-q", "origin", "feature");
check(names(await gitStands(wt)) === "Branch:ok Pushed:ok Main:1 commit not on main", "a branch on origin, for a pull request: pushed before it's on main");
git(repo, "cherry-pick", "feature");
const landed = await gitStands(wt);
check(landed.find((s) => s.stop === "Main")?.ok === true, "its commit cherry-picked onto main counts as on main");
check(names(await gitStands(dir)) === "" && (await gitStands(null)).length === 0, "a folder that isn't a checkout, or none, has no git stops");

// Its agent's stops after git's; one named like a git stop takes its place; the first not reached gets its button.
const merged = mergeStands([{ stop: "Branch", ok: true, git: true }, { stop: "Main", ok: true, git: true }, { stop: "Pushed", ok: false, note: "5 ahead of origin", git: true }], [{ stop: "Running", ok: false, note: "needs a restart", do: { label: "Restart", says: "Restart it" } }]);
check(names(merged) === "Branch:ok Main:ok Pushed:5 ahead of origin Running:needs a restart" && merged[2].do?.label === "Push it", "git's stops, then its agent's; the first not reached, a git one, says Push it");
const own = mergeStands([{ stop: "Main", ok: false, note: "1 commit not on main", git: true }], [{ stop: "main", ok: true, ref: "abc" }, { stop: "Live", ok: false, do: { label: "Deploy", says: "Deploy it" } }]);
check(names(own) === "main:ok Live:undefined" && own[1].do?.label === "Deploy", "a stop its agent names like a git one takes its place");
check(!mergeStands([{ stop: "Main", ok: false, git: true }], [{ stop: "Main", ok: false }])[0].do, "no button its agent didn't give, on a stop it named");

fs.rmSync(dir, { recursive: true, force: true });
console.log(failures ? `\n${failures} failed` : "\nAll passed");
process.exit(failures ? 1 : 0);
