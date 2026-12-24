#!/usr/bin/env node
// How the WIP list works out where each branch stands against main: git is asked at most 5 things at a time, every
// project's together; what it said is kept in storage.db, so a restart asks nothing again; when main moves only its
// new commits are read; and a check that's cut off never reads as "landed". The same for what a worktree hasn't
// committed: kept over a restart, and read one at a time where nobody works. Run: node test/wip-standing.ts

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Storage } from "../plugin/shared/storage.ts";
import { WipTables } from "../plugin/shared/storage/wip.ts";

let failures = 0;
const check = (ok: unknown, what: string, more: unknown = ""): void => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok ? "" : `  ${JSON.stringify(more)}`}`);
  if (!ok) failures++;
};

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "agentbook-wip-standing-")));
const realGit = spawnSync("which", ["git"], { encoding: "utf8" }).stdout.trim();
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync(realGit, ["-C", cwd, ...args], { encoding: "utf8", env });
  if (r.status) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
};

// A git of ours first on the PATH: it writes down what it's asked and when, takes a little while over it, and is
// stopped halfway through a check when CUT is there.
const LOG = path.join(HOME, "asked");
const CUT = path.join(HOME, "cut");
fs.mkdirSync(path.join(HOME, "bin"));
fs.writeFileSync(
  path.join(HOME, "bin", "git"),
  `#!/bin/sh
case "$3" in symbolic-ref|rev-parse|for-each-ref) exec "${realGit}" "$@";; esac
echo "+ $3 $4" >> "${LOG}"
sleep 0.05
if [ -e "${CUT}" ]; then case "$*" in *" cherry "*|*--cherry-mark*) echo "- $3" >> "${LOG}"; kill -TERM $$; sleep 1;; esac; fi
"${realGit}" "$@"
code=$?
echo "- $3" >> "${LOG}"
exit $code
`,
  { mode: 0o755 },
);
process.env.PATH = `${path.join(HOME, "bin")}:${process.env.PATH}`;
const { listWip } = await import("../plugin/cli/wip.ts");
const asked = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, "utf8").trim().split("\n").filter(Boolean) : []);
const checks = () => asked().filter((l) => l.startsWith("+ cherry")).length;
const steps = () => asked().filter((l) => l.startsWith("+ rev-list --reverse")).length;
const clear = () => fs.rmSync(LOG, { force: true });

// A project with `n` branches of one commit each.
function project(name: string, n: number) {
  const root = path.join(HOME, name);
  fs.mkdirSync(root);
  git(root, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(root, "app.js"), "one\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", "Start");
  for (let i = 0; i < n; i++) {
    git(root, "checkout", "-q", "-b", `b${i}`, "main");
    fs.writeFileSync(path.join(root, `f${i}.js`), `${i}\n`);
    git(root, "add", ".");
    git(root, "commit", "-qm", `Add ${i}`);
  }
  git(root, "checkout", "-q", "main");
  return root;
}
const onMain = (root: string, file: string) => {
  fs.writeFileSync(path.join(root, file), "x\n");
  git(root, "add", ".");
  git(root, "commit", "-qm", `Main has ${file}`);
};

try {
  const shop = project("shop", 8);
  const blog = project("blog", 8);
  const all = new Set(Array.from({ length: 8 }, (_, i) => `b${i}`));
  let storage = Storage.open(path.join(HOME, "data"));
  let kept = storage.use(WipTables);
  const list = async (root: string) => new Map(((await listWip(root, all, "box", [], kept)) || []).map((w) => [w.branch, w]));

  const [s] = await Promise.all([list(shop), list(blog)]);
  let now = 0;
  let most = 0;
  for (const l of asked()) most = Math.max(most, (now += l[0] === "+" ? 1 : -1));
  check(checks() === 16, "the first time, each branch of both projects is checked against main", checks());
  check(most === 5, "at most 5 at a time, both projects' together", most);
  check(s.size === 8 && s.get("b3").ahead === 1 && s.get("b3").worked, "each says what isn't on main", [...s.values()]);

  clear();
  await list(shop);
  check(asked().length === 0, "asked again with nothing moved, git isn't asked about any of them", asked());
  storage.close();
  storage = Storage.open(path.join(HOME, "data"));
  kept = storage.use(WipTables);
  const back = await list(shop);
  check(asked().length === 0 && back.get("b3").ahead === 1 && back.get("b3").fork?.subject === "Start", "nor after a restart: they're in the database", asked());

  // main gets b1's change its own way, and a commit of its own.
  git(shop, "cherry-pick", "b1");
  onMain(shop, "other.js");
  clear();
  const moved = await list(shop);
  check(checks() === 0 && steps() === 8, "when main moves, only its new commits are read", asked());
  check(moved.get("b1").ahead === 0 && moved.get("b1").commits === 1 && moved.get("b1").worked, "a branch whose change is on main now has landed", moved.get("b1"));
  check(moved.get("b2").ahead === 1 && moved.get("b2").behind === 2, "and one whose isn't hasn't, and is 2 behind", moved.get("b2"));

  onMain(shop, "third.js");
  check((await list(shop)).get("b1").ahead === 0, "it's still landed once main moves on");

  git(shop, "checkout", "-q", "b2");
  fs.writeFileSync(path.join(shop, "more.js"), "more\n");
  git(shop, "add", ".");
  git(shop, "commit", "-qm", "More");
  git(shop, "checkout", "-q", "main");
  clear();
  check((await list(shop)).get("b2").ahead === 2 && checks() === 1, "a branch that moved is checked whole, and no other", asked());

  // A check that's cut off.
  onMain(shop, "fourth.js");
  fs.writeFileSync(CUT, "");
  const cut = await list(shop);
  check(cut.get("b2").ahead === 2 && cut.get("b3").ahead === 1, "cut off, a branch with work on it still says so", [cut.get("b2"), cut.get("b3")]);
  check(cut.get("b1").ahead === 0, "and one known to have landed still has");
  fs.rmSync(CUT);
  clear();
  await list(shop);
  check(asked().length === 0, "it isn't asked again right away", asked());
  const clock = Date.now;
  Date.now = () => clock() + 6 * 60e3;
  const again = await list(shop);
  Date.now = clock;
  check(steps() === 8 && again.get("b2").ahead === 2, "it is a few minutes later", asked());
  clear();
  await list(shop);
  check(asked().length === 0, "and what it says then is kept", asked());

  fs.writeFileSync(CUT, "");
  const fresh = project("fresh", 2);
  const f = await list(fresh);
  check(f.get("b0").ahead === 1 && !kept.standings(fresh).size, "cut off the first time, its commits count as not on main, and nothing's kept", f.get("b0"));
  fs.rmSync(CUT);

  // main put back to before what was kept.
  git(blog, "cherry-pick", "b1");
  check((await list(blog)).get("b1").ahead === 0, "a branch lands in the other project");
  git(blog, "reset", "-q", "--hard", "HEAD~1");
  clear();
  check((await list(blog)).get("b1").ahead === 1 && checks() === 8, "main put back to an older commit is checked whole again: it hasn't landed anymore", asked());

  // Worktrees: what's not committed in each.
  const farm = project("farm", 0);
  for (let i = 0; i < 6; i++) git(farm, "worktree", "add", "-q", "-b", `w${i}`, path.join(farm, ".claude", "worktrees", `w${i}`));
  const wt = (i: number) => path.join(farm, ".claude", "worktrees", `w${i}`);
  fs.writeFileSync(path.join(wt(0), "new.css"), "x\n");
  const trees = async (working: string[] = []) => new Map(((await listWip(farm, new Set(), "box", working, kept)) || []).map((w) => [w.branch, w.dirty]));
  const statuses = () => asked().filter((l) => l === "+ status --porcelain").length;
  const mostOf = (what: string) => {
    let [on, top] = [0, 0];
    for (const l of asked()) if (l.slice(2).split(" ")[0] === what) top = Math.max(top, (on += l[0] === "+" ? 1 : -1));
    return top;
  };
  clear();
  const first = await trees();
  check(first.get("w0") === 1 && first.get("w1") === 0 && statuses() === 6, "each worktree says what isn't committed", [...first]);
  check(mostOf("status") === 1, "worktrees nobody works in are read one at a time", mostOf("status"));
  storage.close();
  storage = Storage.open(path.join(HOME, "data"));
  kept = storage.use(WipTables);
  clear();
  check((await trees()).get("w0") === 1 && statuses() === 0, "after a restart none is read again", asked());
  fs.writeFileSync(path.join(wt(0), "two.css"), "x\n");
  check((await trees([wt(0)])).get("w0") === 2 && statuses() === 1, "but the one a session works in, right away", asked());
  await trees();
  fs.writeFileSync(path.join(wt(1), "new.css"), "x\n");
  clear();
  Date.now = () => clock() + 31 * 60e3;
  const late = await trees();
  check(late.get("w1") === 0, "half an hour later they're read again, with what they said until then", [...late]);
  for (let i = 0; i < 100 && (statuses() < 6 || mostOf("status") > 1 || asked().filter((l) => l === "- status").length < 6); i++) await new Promise((r) => setTimeout(r, 50));
  check((await trees()).get("w1") === 1 && statuses() === 6, "and then with what's there now", asked());
  Date.now = clock;
  git(farm, "worktree", "remove", "--force", wt(5));
  await trees();
  check(kept.dirty(farm).size === 5, "one that's removed goes from the database", [...kept.dirty(farm).keys()]);

  git(shop, "branch", "-D", "b7");
  await list(shop);
  check(!kept.standings(shop).has("b7") && kept.standings(shop).size === 7, "a branch that's deleted goes from the database", [...kept.standings(shop).keys()]);
  storage.close();
} finally {
  fs.rmSync(HOME, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
