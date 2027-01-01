// A branch is a label, not a worktree's identity. Pin the base before admitting a
// run and remember both the linked checkout and Git's private entry for that tree.
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { prepare, repoKey } from "../git.ts";
import type { FlowTree } from "../../shared/pipelines.ts";

const exec = promisify(execFile);
const git = async (root: string, ...args: string[]) => (await exec("git", ["-C", root, ...args], { timeout: 30000, maxBuffer: 1024 * 1024 })).stdout.trim();
export async function pinHead(root: string, head?: string, repo?: string) {
  if (head && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head)) throw Error("Invalid commit.");
  if (repo) {
    const remote = await git(root, "remote", "get-url", "origin").catch(() => "");
    if (!head || repoKey(remote)?.toLowerCase() !== "github.com/" + repo.toLowerCase()) throw Error(`Choose a checkout of ${repo} for the watched change.`);
  }
  const verify = () => git(root, "rev-parse", "--verify", (head || "HEAD") + "^{commit}");
  const commit = await verify().catch(async () => {
    if (!fs.existsSync(root)) throw Error("The flow’s folder is missing. Restore the folder to retry.");
    if (head) try {
      // Only fetch the event object from the checkout's own remote. A later
      // branch tip, tags, hooks and submodule URLs are never inputs here.
      await git(root, "-c", "core.hooksPath=/dev/null", "fetch", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "origin", head);
      return await verify();
    } catch {}
    throw Error(head ? "The watched commit is unavailable. Fetch the change before retrying." : "Choose a Git checkout with a commit for the worktree.");
  });
  if (head && commit !== head) throw Error("The requested commit changed.");
  return commit;
}
const inode = (p: string) => {
  const st = fs.statSync(p, { bigint: true });
  return `${st.dev}/${st.ino}/${st.birthtimeNs}`;
};

export async function makeTree(root: string, id: string, commit: string): Promise<FlowTree> {
  const dir = fs.realpathSync(root);
  for (const p of [path.join(dir, ".claude"), path.join(dir, ".claude", "worktrees")]) {
    if (fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("The worktree folder is a symbolic link.");
  }
  const prepared = await prepare({ root: dir, worktree: true, prompt: "flow " + id.replace(/-/g, ""), commit });
  if (!prepared.make || !prepared.branch) throw Error("Couldn’t prepare a separate worktree.");
  const cwd = await prepared.make();
  const meta = await git(cwd, "rev-parse", "--absolute-git-dir");
  return { cwd, git: meta, branch: prepared.branch, commit, key: inode(cwd) + "/" + inode(meta) };
}

export const missingTree = (tree: FlowTree) => !fs.lstatSync(tree.cwd, { throwIfNoEntry: false });
export async function treePath(tree: FlowTree) {
  const { cwd } = tree;
  if (missingTree(tree)) throw Error("The run’s worktree was deleted. Retry creates a clean worktree.");
  try {
    if (fs.realpathSync(cwd) === cwd && await git(cwd, "rev-parse", "--absolute-git-dir") === tree.git &&
        tree.key === inode(cwd) + "/" + inode(tree.git)) return cwd;
  } catch {}
  throw Error("The run’s worktree changed. Restore the original checkout.");
}

export async function unchangedTree(tree: FlowTree) {
  const cwd = await treePath(tree);
  return await pinHead(cwd) === tree.commit &&
    await git(cwd, "symbolic-ref", "--short", "HEAD") === tree.branch &&
    !await git(cwd, "status", "--porcelain", "--ignored", "--untracked-files=all", "--ignore-submodules=none");
}

// Git checks again when removing. Never force a removal or delete a ref whose
// value has changed. Leave any trees we can no longer identify alone.
async function owned(root: string, tree: FlowTree) {
  const dir = path.join(fs.realpathSync(root), ".claude", "worktrees");
  if (path.dirname(tree.cwd) !== dir || !/^worktree-flow-[a-z0-9-]+$/.test(tree.branch) ||
      tree.branch !== "worktree-" + path.basename(tree.cwd)) return false;
  const cwd = await treePath(tree);
  const common = (p: string) => git(p, "rev-parse", "--path-format=absolute", "--git-common-dir");
  return await common(cwd) === await common(root) &&
    await git(cwd, "symbolic-ref", "--short", "HEAD") === tree.branch &&
    fs.realpathSync(path.resolve(tree.git, fs.readFileSync(path.join(tree.git, "gitdir"), "utf8").trim())) === path.join(cwd, ".git") &&
    !fs.existsSync(path.join(tree.git, "locked"));
}

export async function removeCleanTree(root: string, tree: FlowTree, idle: () => boolean = () => true) {
  if (!idle() || !await owned(root, tree)) return false;
  if (!await unchangedTree(tree)) return false;
  if (!await unchangedTree(tree) || !idle()) return false;
  await git(root, "worktree", "remove", tree.cwd);
  await git(root, "update-ref", "-d", "refs/heads/" + tree.branch, tree.commit);
  return true;
}

// The signed confirmation names a short-lived snapshot, never a path supplied
// by a client. Include ignored files, edits to an already dirty file, staged
// changes and unpublished commits. Refuse ambiguous names and nested repos.
export async function reviewTree(root: string, tree: FlowTree) {
  if (!await owned(root, tree)) throw Error("The worktree owner or branch changed.");
  const { cwd } = tree;
  const head = await pinHead(cwd);
  const commits = Number(await git(cwd, "rev-list", "--count", tree.commit + ".." + head));
  const raw = async (...args: string[]) => (await exec("git", ["-C", cwd, ...args], { timeout: 30000, maxBuffer: 32 * 1024 * 1024 })).stdout;
  const index = await raw("ls-files", "--stage", "-z");
  if (/(?:^|\0)160000 /.test(index)) throw Error("Check the submodules before removing the worktree.");
  const dirty = await raw("status", "--porcelain=v1", "--no-renames", "-z", "--ignored", "--untracked-files=all", "--ignore-submodules=none");
  const files = dirty.split("\0").filter(Boolean);
  const h = createHash("sha256").update(JSON.stringify([tree, head, index, dirty]));
  for (const row of files) {
    const rel = row.slice(3);
    if (!rel || rel.endsWith("/") || rel.includes("\uFFFD") || path.isAbsolute(rel) || rel.split("/").includes(".."))
      throw Error("Check nested folders before removing the worktree.");
    const file = path.join(cwd, rel);
    const st = fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
    if (!st && row.slice(0, 2).includes("D")) continue;
    if (!st || !(st.isFile() || st.isSymbolicLink())) throw Error("Check the files before removing the worktree.");
    h.update(JSON.stringify([st.ino, st.size, st.mtimeNs, st.ctimeNs, st.mode].map(String)));
  }
  return { head, commits, files: files.length, snapshot: h.digest("base64url") };
}

export async function discardTree(root: string, tree: FlowTree, snapshot: string, idle: () => boolean) {
  if (!idle() || !snapshot) return false;
  const current = await reviewTree(root, tree);
  if (current.snapshot !== snapshot || !idle()) return false;
  await git(root, "worktree", "remove", "--force", tree.cwd);
  // If someone moved the branch in the meantime leave the ref in place.
  await git(root, "update-ref", "-d", "refs/heads/" + tree.branch, current.head);
  return true;
}

// A folder lease covers an entire visit, including the end of a worker's turn
// after a report. Resolve symlinks and normalize subfolders in the same checkout.
export function folderKey(root: string) {
  if (!fs.existsSync(root)) return root;
  const dir = fs.realpathSync(root);
  let at = dir;
  while (path.dirname(at) !== at) {
    if (fs.existsSync(path.join(at, ".git"))) return inode(at);
    at = path.dirname(at);
  }
  return inode(dir);
}
type Holder = { run: string; settled: Promise<void> };
export function folderQueue(keyOf: (key: string) => string = folderKey) {
  const heads = new Map<string, Holder>();
  return async (root: string, run: string, waiting: (other: string) => void) => {
    const key = keyOf(root);
    const prior = heads.get(key);
    let done: () => void;
    const settled = new Promise<void>((resolve) => { done = resolve; });
    const holder = { run, settled };
    heads.set(key, holder);
    const release = () => {
      if (heads.get(key) === holder) heads.delete(key);
      done();
    };
    if (prior) {
      try { waiting(prior.run); } catch (e) { await prior.settled; release(); throw e; }
      await prior.settled;
    }
    return release;
  };
}
