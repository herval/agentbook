// WIP: work on a branch that isn't on its project's main branch yet. A project's WIP is each branch a post
// worked on, and each worktree in the project's own folder (where Claude Code makes them), or the folder itself
// on a branch: worktrees other tools keep elsewhere (Conductor's, a /tmp checkout) are someone else's to track,
// unless a post works there. What's on one comes from git, not from what the agents recorded: its commits not on main (by what they change, so a commit cherry-picked onto main counts
// as there), how far main moved since it branched, what isn't committed in its worktree, and which files
// changed both there and on main.

import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { inRepo } from "../lib/common.ts";
import { capped, parseUnified, sizeOf, wholeFile } from "./changes.ts";
import type { Dirty, Standing } from "../shared/storage/wip.ts";

const git = (cwd: string, args: string[], timeout = 15000) =>
  new Promise<string>((resolve, reject) => {
    if (!inRepo(cwd)) return reject(new Error(`${cwd} isn't a git checkout.`));
    execFile("git", ["-C", cwd, ...args], { encoding: "utf8", timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      // `cut`: it was stopped (past `timeout`), so it said nothing either way.
      if (err) reject(Object.assign(new Error(String(stderr || err.message).trim().split("\n").at(-1)), { cut: !!(err.killed || err.signal) }));
      else resolve(stdout.replace(/\s+$/, ""));
    });
  });
const lines = (s) => (s ? s.split("\n") : []);

// What the list below asks git, at most 5 at a time, every project's together: a start asked about every branch and
// worktree there is at once (162 and 99 on one machine), and the page didn't answer for minutes. The quick ones go
// first, so a project whose main moved doesn't hold up the others' lists, and worktrees nobody works in last, one at a
// time: each `git status` there reads the whole tree, and on a machine short of memory two at once stop the page.
const AT_ONCE = 5;
const CHECK_MS = 60e3; // one check of a branch against main, in a big repo on a busy machine
type Line = (() => void)[];
const quick: Line = [];
const slow: Line = [];
const idle: Line = [];
let running = 0;
let idling = false;
function next() {
  while (running < AT_ONCE) {
    const go = quick.shift() || slow.shift() || (!idling && idle.shift());
    if (!go) return;
    running++;
    go();
  }
}
const inTurn = (line: Line, cwd: string, args: string[], timeout?: number) =>
  new Promise<string>((resolve, reject) => {
    line.push(() => {
      if (line === idle) idling = true;
      void git(cwd, args, timeout)
        .then(resolve, reject)
        .finally(() => {
          if (line === idle) idling = false;
          running--;
          next();
        });
    });
    next();
  });
const real = (p) => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};

// Where a worktree is, from its project's folder (".claude/worktrees/x"), when it's inside it.
function placeIn(root, wt) {
  if (!wt) return null;
  const rel = path.relative(real(root), real(wt));
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel : null;
}

// The same WIP on every machine has its own id: a project's branch on one machine.
export const wipId = (machine, root, branch) => crypto.createHash("sha1").update(`${machine}\0${root}\0${branch}`).digest("hex").slice(0, 12);

// A project's main branch: the one origin's HEAD names, else main or master. Null when it has none of them.
export async function mainOf(root: string): Promise<string | null> {
  const has = (b) => git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${b}`], 3000).then(() => true, () => false);
  const origin = await git(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], 3000).catch(() => "");
  const named = origin.replace(/^origin\//, "");
  for (const b of [named, "main", "master"]) if (b && (await has(b))) return b;
  return null;
}
// The branch work lands on: that one, else the one the project's folder is on.
async function baseOf(root) {
  const main = await mainOf(root);
  if (main) return main;
  const here = await git(root, ["rev-parse", "--abbrev-ref", "HEAD"], 3000).catch(() => "");
  return here && here !== "HEAD" ? here : null;
}

// A project's branches, each with the worktree it's checked out in (null: none, or one that's gone).
async function heads(root) {
  const out = await git(root, ["for-each-ref", "--format=%(refname:short)%09%(objectname)%09%(worktreepath)%09%(committerdate:iso-strict)%09%(subject)", "refs/heads"], 5000);
  return lines(out).map((l) => {
    const [branch, sha, wt, at, ...subject] = l.split("\t");
    return { branch, sha, worktree: wt && fs.existsSync(wt) ? wt : null, at: at || null, subject: subject.join("\t") };
  });
}

// How many files a worktree has changed and not committed. `git status` lists untracked files across the whole tree
// (about 2 CPU-seconds in a 62k-file monorepo, for each of its dozens of worktrees), and a worktree nobody works in
// doesn't change on its own, so it's read on every scan only while a session works in it (`live`), once more when
// that stops, and otherwise every half hour, with what it had said until then. `were`: what each said last.
const DIRTY_IDLE_MS = 30 * 60e3;
const dirtyReads = new Map<string, Promise<number>>(); // the idle ones asked for and not read yet, by worktree
async function dirtyIn(root, wt, live, were: Map<string, Dirty>, kept: WipKept): Promise<number> {
  if (!wt) return 0;
  const key = real(wt);
  const was = were.get(key);
  // One that's cut off says what it said before.
  const read = async (line: Line) => {
    const n = await inTurn(line, wt, ["status", "--porcelain", "--untracked-files=normal"], CHECK_MS).then((out) => lines(out).length, () => was?.n ?? 0);
    kept.keepDirty(root, key, { n, live, at: Date.now() });
    return n;
  };
  if (live || was?.live) return read(quick);
  if (was && Date.now() - was.at < DIRTY_IDLE_MS) return was.n;
  if (!dirtyReads.has(key)) dirtyReads.set(key, read(idle).finally(() => dirtyReads.delete(key)));
  return was ? was.n : dirtyReads.get(key);
}
// Whether a folder (a working session's) is the worktree or inside it.
const within = (wt, dirs) => {
  const w = real(wt);
  return dirs.some((d) => d === w || d.startsWith(w + path.sep));
};
// A branch's commits since it left `base`, each marked as landed when `base` has the same change.
async function cherry(root, base, branch) {
  return lines(await git(root, ["cherry", base, branch], 8000).catch(() => "")).map((l) => ({ sha: l.slice(2), landed: l[0] === "-" }));
}

// Whether a branch moved since it was made, from its reflog (newest first, so its last line is where it was
// made). A branch that landed by fast-forward has no commit `git cherry` sees anymore, like one that never had
// any: this tells them apart. A reflog that doesn't go back to its making (its oldest lines expired) moved at
// least once; with none at all, it can't say (null).
async function moved(root, h) {
  const log = lines(await inTurn(quick, root, ["reflog", "show", "--format=%H %gs", `refs/heads/${h.branch}`], 15000).catch(unlessCut));
  const first = log.at(-1);
  if (!first) return null;
  return first.slice(41).startsWith("branch: Created") ? first.slice(0, 40) !== h.sha : true;
}

// Where a branch left main: the last commit they share, with its time and subject (null when they share none).
async function forkOf(root, base, sha) {
  const mb = await inTurn(quick, root, ["merge-base", base, sha], 15000).catch(unlessCut);
  if (!mb) return null;
  const [at, when, ...subject] = (await inTurn(quick, root, ["log", "-1", "--format=%H%x09%cI%x09%s", mb], 15000)).split("\t");
  return { sha: at, at: when, subject: subject.join("\t") };
}
// Git saying no is an answer (they share no commit); git cut off isn't.
const unlessCut = (e) => {
  if (e.cut) throw e;
  return "";
};

// Where what git said last is kept (shared/storage/wip.ts): how each branch of a project stood, and how much each of
// its worktrees hadn't committed.
export interface WipKept {
  standings(root: string): Map<string, Standing>;
  keepStanding(root: string, branch: string, standing: Standing): void;
  forgetStanding(root: string, branch: string): void;
  dirty(root: string): Map<string, Dirty>;
  keepDirty(root: string, worktree: string, dirty: Dirty): void;
  forgetDirty(root: string, worktree: string): void;
}
// With no database: in memory.
function inMemory(): WipKept {
  const at = { standings: new Map<string, Map<string, Standing>>(), dirty: new Map<string, Map<string, Dirty>>() };
  const of = <T>(all: Map<string, Map<string, T>>, root: string) => all.get(root) || all.set(root, new Map()).get(root);
  return {
    standings: (root) => new Map(of(at.standings, root)),
    keepStanding: (root, branch, s) => void of(at.standings, root).set(branch, s),
    forgetStanding: (root, branch) => void of(at.standings, root).delete(branch),
    dirty: (root) => new Map(of(at.dirty, root)),
    keepDirty: (root, wt, d) => void of(at.dirty, root).set(wt, d),
    forgetDirty: (root, wt) => void of(at.dirty, root).delete(wt),
  };
}
const MEMORY = inMemory();

// A branch's commits that aren't on main as they are, each marked as landed when main has the same change. `git
// cherry` reads every commit on both sides since they parted (seconds, 8,000 commits behind), so when only main moved
// (`was`, and `onward`: main still has the commit it was on then) just main's new ones are read.
async function commitsOf(root, base, h, was: Standing | undefined, onward): Promise<Standing["commits"]> {
  if (was?.sha === h.sha && (await onward(was.base))) {
    const had = landedIn(was);
    const out = await inTurn(slow, root, ["rev-list", "--reverse", "--no-merges", "--right-only", "--cherry-mark", `${base}...${h.sha}`, `^${was.base}`], CHECK_MS);
    return lines(out).map((l) => ({ sha: l.slice(1), landed: l[0] === "=" || had.has(l.slice(1)) }));
  }
  return lines(await inTurn(slow, root, ["cherry", base, h.sha], CHECK_MS)).map((l) => ({ sha: l.slice(2), landed: l[0] === "-" }));
}
const landedIn = (was: Standing | undefined) => new Set((was?.commits || []).filter((c) => c.landed).map((c) => c.sha));

// The kept one, unless the branch or main moved since. When git fails or is cut off, nothing is kept: every commit
// main doesn't have counts as not landed, but those known to be, and git is asked again a few minutes later. Read as
// "no commits", a branch with work on it said it had landed. Null when git can't even list them (a branch just
// deleted).
const AGAIN_MS = 5 * 60e3;
const failed = new Map<string, { at: number; standing: Standing }>(); // "root, branch" -> what's said until then
async function standingOf(root, base, h, was: Standing | undefined, onward, kept: WipKept): Promise<Standing | null> {
  const same = (s: Standing | undefined) => s?.base === base && s.sha === h.sha;
  if (same(was)) return was;
  const key = `${root}\0${h.branch}`;
  const last = failed.get(key);
  if (last && same(last.standing) && Date.now() - last.at < AGAIN_MS) return last.standing;
  let whole = true;
  const or = <T>(v: T) => (): T => ((whole = false), v);
  const [commits, behind, went, fork] = await Promise.all([
    commitsOf(root, base, h, was, onward).catch(or(null)),
    inTurn(quick, root, ["rev-list", "--count", `${h.sha}..${base}`], 15000).then(Number).catch(or(was?.behind ?? 0)),
    moved(root, h).catch(or(was?.moved ?? null)),
    forkOf(root, base, h.sha).catch(or(was?.fork ?? null)),
  ]);
  const standing: Standing = { base, sha: h.sha, commits, behind, moved: went, fork };
  if (whole) {
    failed.delete(key);
    kept.keepStanding(root, h.branch, standing);
    return standing;
  }
  if (!commits) {
    const had = landedIn(was);
    const ahead = await inTurn(quick, root, ["rev-list", "--reverse", "--no-merges", `${base}..${h.sha}`], 15000).catch(() => null);
    if (ahead === null) return null;
    standing.commits = lines(ahead).map((sha) => ({ sha, landed: had.has(sha) }));
  }
  failed.set(key, { at: Date.now(), standing });
  return standing;
}

// A project's WIP, summed up for the sidebar: the branches in `branches` (posts worked on them), and the ones
// checked out in the project's folder or a worktree inside it, except the main one. Null when the folder isn't
// a git checkout. `working`: the folders sessions are working in now, whose worktrees are read fresh (dirtyIn). `kept`:
// where what git said is kept, so only what moved since is asked again.
export async function listWip(root, branches = new Set(), machine = "", working = [], kept: WipKept = MEMORY) {
  const busy = working.map(real);
  const base = await baseOf(root).catch(() => null);
  if (!base) return null;
  const all = await heads(root).catch(() => null);
  if (!all) return null;
  const tip = all.find((h) => h.branch === base);
  if (!tip) return null;
  // main's latest commit, which a timeline of its WIP starts from
  const baseHead = { sha: tip.sha, at: tip.at, subject: tip.subject };
  const ours = (wt) => !!wt && (real(wt) === real(root) || !!placeIn(root, wt));
  const picked = all.filter((h) => h.branch !== base && (ours(h.worktree) || branches.has(h.branch)));
  const stood = kept.standings(root);
  for (const b of stood.keys()) if (!all.some((h) => h.branch === b)) kept.forgetStanding(root, b);
  const dirtied = kept.dirty(root);
  const trees = new Set(all.map((h) => h.worktree && real(h.worktree)));
  for (const wt of dirtied.keys()) if (!trees.has(wt)) kept.forgetDirty(root, wt);
  // Whether main only went forward from a commit it was on: asked once for all the branches kept with it.
  const asked = new Map<string, Promise<boolean>>();
  const onward = (sha: string) => {
    if (!asked.has(sha)) asked.set(sha, inTurn(quick, root, ["merge-base", "--is-ancestor", sha, tip.sha], 15000).then(() => true, () => false));
    return asked.get(sha);
  };
  const out = await Promise.all(
    picked.map(async (h) => {
      const [standing, dirty] = await Promise.all([standingOf(root, tip.sha, h, stood.get(h.branch), onward, kept), dirtyIn(root, h.worktree, !!h.worktree && within(h.worktree, busy), dirtied, kept)]);
      if (!standing) return null;
      const { commits, behind, moved, fork } = standing;
      // `worked`: it had commits of its own, landed or not, so with nothing left to land it's merged, not
      // a branch nothing happened on yet. `fork`: the commit it left main at.
      return { id: wipId(machine, root, h.branch), root, branch: h.branch, sha: h.sha, base, base_head: baseHead, worktree: h.worktree, place: placeIn(root, h.worktree), here: !!h.worktree && real(h.worktree) === real(root), ahead: commits.filter((c) => !c.landed).length, commits: commits.length, worked: commits.length > 0 || !!moved, behind, fork, dirty, subject: h.subject, at: h.at };
    }),
  );
  return out.filter(Boolean);
}

// `git diff --numstat` and `--name-status` together: each file with its lines added and removed, and whether
// it's new or deleted. A binary file has no line counts.
async function changed(cwd, range) {
  const [nums, names] = await Promise.all([git(cwd, ["diff", "--no-renames", "--numstat", ...range], 15000), git(cwd, ["diff", "--no-renames", "--name-status", ...range], 15000)]);
  const kind = new Map(lines(names).map((l) => [l.slice(l.indexOf("\t") + 1), l[0]]));
  return lines(nums).map((l) => {
    const [a, d, ...p] = l.split("\t");
    const file = p.join("\t");
    const k = kind.get(file);
    return { path: file, add: a === "-" ? null : Number(a), del: d === "-" ? null : Number(d), kind: k === "A" ? "create" : k === "D" ? "delete" : "edit", binary: a === "-" };
  });
}
// Files a worktree has that git doesn't track yet, each counted as all added.
async function untracked(wt) {
  const list = lines(await git(wt, ["ls-files", "--others", "--exclude-standard"], 8000).catch(() => ""));
  return list.slice(0, 500).map((p) => {
    let add = null;
    try {
      const buf = fs.readFileSync(path.join(wt, p));
      if (buf.length <= 2 * 1024 * 1024 && !buf.subarray(0, 8000).includes(0)) add = wholeFile(buf.toString("utf8"))[0]?.lines.length || 0;
    } catch {}
    return { path: p, add, del: add == null ? null : 0, kind: "create", binary: add == null, untracked: true };
  });
}

const worktreeOf = async (root, branch) => (await heads(root)).find((h) => h.branch === branch);

// One WIP in full, for its page: its commits (landed or not), main's commits since it branched with the
// files they share with it, and its changes: committed since it branched, and not committed in its worktree.
export async function wipDetail(root, branch, machine = "") {
  const base = await baseOf(root);
  if (!base) throw Object.assign(new Error(`${path.basename(root)} has no main branch to compare with.`), { status: 404 });
  const head = await worktreeOf(root, branch);
  if (!head) throw Object.assign(new Error(`${path.basename(root)} has no branch ${branch}.`), { status: 404 });
  const mb = await git(root, ["merge-base", base, branch], 8000).catch(() => null);
  const marks = new Map((await cherry(root, base, branch)).map((c) => [c.sha, c.landed]));
  const log = mb ? await git(root, ["log", "--max-count=100", "--format=%H%x1f%h%x1f%cI%x1f%s", `${mb}..${branch}`], 8000) : "";
  const commits = lines(log).map((l) => {
    const [sha, short, at, subject] = l.split("\x1f");
    return { sha, short, at, subject, landed: !!marks.get(sha) };
  });
  const mainLog = mb ? await git(root, ["log", "--max-count=50", "--name-only", "--format=%x1e%h%x1f%cI%x1f%s", `${mb}..${base}`], 8000) : "";
  const main = mainLog
    .split("\x1e")
    .filter((x) => x.trim())
    // `overlap`: the files it changed that the branch changed too, in place of all of them.
    .map((chunk): { short: string; at: string; subject: string; files?: string[]; overlap?: string[] } => {
      const [first, ...files] = chunk.split("\n");
      const [short, at, subject] = first.split("\x1f");
      return { short, at, subject, files: files.filter(Boolean) };
    });
  const behind = mb ? Number(await git(root, ["rev-list", "--count", `${branch}..${base}`], 8000).catch(() => 0)) : 0;
  const committed = mb ? await changed(root, [mb, branch]).catch(() => []) : [];
  const wt = head.worktree;
  const uncommitted = wt ? [...(await changed(wt, ["HEAD"]).catch(() => [])), ...(await untracked(wt))] : [];
  const onMain = new Set(main.flatMap((c) => c.files));
  const mine = new Set([...committed, ...uncommitted].map((f) => f.path));
  for (const c of main) c.overlap = c.files.filter((f) => mine.has(f));
  for (const c of main) delete c.files;
  for (const f of [...committed, ...uncommitted]) f.on_main = onMain.has(f.path);
  return {
    id: wipId(machine, root, branch),
    root,
    branch,
    base,
    merge_base: mb ? mb.slice(0, 7) : null,
    worktree: wt,
    place: placeIn(root, wt),
    here: !!wt && real(wt) === real(root),
    subject: head.subject,
    at: head.at,
    ahead: commits.filter((c) => !c.landed).length,
    behind,
    dirty: uncommitted.length,
    commits,
    main,
    overlap: [...mine].filter((f) => onMain.has(f)),
    committed,
    uncommitted,
  };
}

// One file's change in a WIP: what its commits changed since it branched, or what isn't committed in its
// worktree (a file git doesn't track yet, whole).
export async function wipDiff(root, branch, file, scope) {
  if (!file || path.isAbsolute(file) || file.split(/[\\/]/).includes("..")) throw Object.assign(new Error("That isn't a file in this project."), { status: 400 });
  const base = await baseOf(root);
  const head = await worktreeOf(root, branch);
  if (!base || !head) throw Object.assign(new Error(`${path.basename(root)} has no branch ${branch}.`), { status: 404 });
  let text;
  if (scope === "uncommitted") {
    const wt = head.worktree;
    if (!wt) throw Object.assign(new Error(`${branch} isn't checked out anywhere, so nothing on it is uncommitted.`), { status: 404 });
    const tracked = await git(wt, ["ls-files", "--error-unmatch", "--", file], 5000).then(() => true, () => false);
    if (!tracked) {
      const full = real(path.join(wt, file));
      if (!full.startsWith(real(wt) + path.sep)) throw Object.assign(new Error("That isn't a file in this project."), { status: 400 });
      const buf = fs.readFileSync(full);
      if (buf.subarray(0, 8000).includes(0)) return { path: file, kind: "create", binary: true, hunks: [] };
      return { path: file, kind: "create", ...capped(wholeFile(buf.toString("utf8"))) };
    }
    text = await git(wt, ["diff", "--no-renames", "HEAD", "--", file]);
  } else {
    const mb = await git(root, ["merge-base", base, branch], 8000);
    text = await git(root, ["diff", "--no-renames", mb, branch, "--", file]);
  }
  const f = parseUnified(text)[0];
  if (!f) return { path: file, kind: "edit", hunks: [] };
  if (/^Binary files /m.test(text)) return { path: file, kind: f.kind, binary: true, hunks: [] };
  return { path: file, kind: f.kind, ...capped(f.hunks), ...sizeOf(f.hunks) };
}

// Clean up a WIP once everything on it is on main: remove its worktree (git refuses one with changes) and
// delete its branch. Refuses while anything on it isn't on main, or the project's own folder is on it.
export async function cleanUp(root, branch) {
  const d = await wipDetail(root, branch);
  if (d.here) throw Object.assign(new Error(`${path.basename(root)}'s own folder is on ${branch}.`), { status: 409 });
  if (d.ahead) throw Object.assign(new Error(`${d.ahead} commit${d.ahead === 1 ? " isn't" : "s aren't"} on ${d.base} yet.`), { status: 409 });
  if (d.dirty) throw Object.assign(new Error(`${d.dirty} file${d.dirty === 1 ? " isn't" : "s aren't"} committed.`), { status: 409 });
  if (d.worktree) await git(root, ["worktree", "remove", d.worktree], 30000);
  // Every commit on it is on main by what it changes, so deleting it loses nothing, even when git can't tell
  // by ancestry (a cherry-picked commit).
  await git(root, ["branch", "-D", branch], 8000);
  return { removed: d.worktree, branch };
}

// Discard a WIP: remove its worktree with whatever isn't committed there, and delete its branch with whatever
// isn't on main. Refuses when the project's own folder is on it, or (given `sha`) it moved off the commit that was
// shown. Its last commit, `sha`, git keeps a while (`git branch <name> <sha>` brings it back) though nothing
// names it anymore.
export async function discard(root, branch, sha = null) {
  const head = await worktreeOf(root, branch);
  if (!head) throw Object.assign(new Error(`${path.basename(root)} has no branch ${branch}.`), { status: 404 });
  if (sha && head.sha !== sha) throw Object.assign(new Error(`${branch} moved since: look again before discarding it.`), { status: 409 });
  if (head.worktree && real(head.worktree) === real(root)) throw Object.assign(new Error(`${path.basename(root)}'s own folder is on ${branch}.`), { status: 409 });
  if (head.worktree) await git(root, ["worktree", "remove", "--force", head.worktree], 30000);
  await git(root, ["branch", "-D", branch], 8000);
  return { removed: head.worktree, branch, sha: head.sha };
}
