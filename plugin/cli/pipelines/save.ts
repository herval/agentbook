// Save an edited workflow as one commit of its own files, on the branch its
// checkout has. The commit is made first and read back the way every workflow
// is, so one that couldn't run never gets to the branch. Whatever else is
// staged or changed in the checkout stays as it is. Nothing is pushed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { canEdit } from "../../shared/pipeline-draft.ts";
import type { Draft } from "../../shared/pipeline-draft.ts";
import type { Pipeline } from "../../shared/pipelines.ts";
import { checkout, git } from "./discover.ts";
import { edited, type Changes } from "./edit.ts";

type Edit = {
  draft: Draft;
  // The workflow, and what it was read from as the edit began (Pipeline.digest). Neither for a new one.
  path: string;
  digest: string;
  // Whose edit it is, for a checkout where Git doesn't know.
  by: string;
  // Whether a folder that isn't in the checkout is taken all the same.
  used: (path: string) => boolean;
  // The last look at what's about to be on the branch: throws to keep it off.
  check: (definition: Pipeline, on: string[]) => void;
};
// `was`: before the edit. `on`: the schedules in it to turn on.
export type Saved = { revision: string; branch: string; definition: Pipeline; was?: Pipeline; on: string[] };

const line = async (root: string, args: string[], more?: Parameters<typeof git>[2]) => (await git(root, args, more)).toString().replace(/\n$/, "");
const temp = () => fs.promises.mkdtemp(path.join(os.tmpdir(), "agentbook-save-"));

// A new workflow's folder says what it was called at first. It keeps that name.
function folder(name: string, taken: (at: string) => boolean) {
  const slug = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").slice(0, 60).replace(/-+$/, "") || "pipeline";
  for (let n = 1; ; n++) {
    const at = `.agents/pipelines/${n > 1 ? `${slug}-${n}` : slug}`;
    if (!taken(at)) return at;
  }
}

// A commit of a parent's tree with these files changed, which nothing points to yet.
async function made(root: string, parent: string, changes: Changes, subject: string, by: string) {
  const dir = await temp();
  try {
    const env = { GIT_INDEX_FILE: path.join(dir, "index") };
    const files = Object.keys(changes);
    const [prefix, had] = await Promise.all([line(root, ["rev-parse", "--show-prefix"]), git(root, ["ls-tree", "-z", parent, "--", ...files]), git(root, ["read-tree", parent], { env })]);
    const modes = new Map(had.toString().split("\0").map((row) => [row.slice(row.indexOf("\t") + 1), row.slice(0, 6)]));
    let rows = "";
    for (const [file, text] of Object.entries(changes)) {
      const oid = text == null ? "0".repeat(parent.length) : await line(root, ["hash-object", "-w", "--no-filters", "--stdin"], { input: text });
      rows += `${text == null ? "0" : modes.get(file) || "100644"} ${oid}\t${prefix}${file}\0`;
    }
    await git(root, ["update-index", "-z", "--index-info"], { env, input: rows });
    const tree = await line(root, ["write-tree", "--missing-ok"], { env });
    const known = await git(root, ["var", "GIT_COMMITTER_IDENT"]).then(() => true, () => false);
    const [name, email] = [by || "agentbook", `${by || "agentbook"}@${os.hostname()}`];
    const who = known ? {} : { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
    return await line(root, ["commit-tree", tree, "-p", parent, "-m", subject], { env: who });
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

// Hold the index as Git does while it changes it, so nothing else commits half of this. `use` puts the lock in its place
// when it says true.
async function holding(index: string, use: (lock: string) => Promise<boolean>) {
  const lock = index + ".lock";
  for (let tries = 1; ; tries++) {
    try {
      fs.closeSync(fs.openSync(lock, "wx"));
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (tries > 50) throw Error("Another Git command is running in the checkout.");
      await wait(100);
    }
  }
  const drop = () => fs.rmSync(lock, { force: true });
  process.once("exit", drop);
  let done = false;
  try {
    return done = await use(lock);
  } finally {
    process.off("exit", drop);
    if (!done) drop();
  }
}

// Move the branch to a commit made here, with its files in the checkout and in the index, and no others. False once the
// checkout has moved on from the commit's parent, or to another branch.
async function land(root: string, branch: string, parent: string, commit: string, files: string[], subject: string) {
  const [index, had] = await Promise.all([line(root, ["rev-parse", "--path-format=absolute", "--git-path", "index"]), git(root, ["ls-tree", "-z", "--name-only", parent, "--", ...files])]);
  const old = had.toString().split("\0");
  const dir = await temp();
  const env = { GIT_INDEX_FILE: path.join(dir, "index") };
  const put = (from: string) => git(root, ["restore", `--source=${from}`, "--staged", "--worktree", "--", ...files], { env });
  try {
    return await holding(index, async (lock) => {
      if (await line(root, ["rev-parse", "HEAD", "--symbolic-full-name", "HEAD"]) !== `${parent}\nrefs/heads/${branch}`) return false;
      const changed = (await git(root, ["status", "--porcelain", "-z", "--untracked-files=all", "--", ...files])).toString().split("\0")[0].slice(3);
      const busy = changed ? files.find((f) => changed.endsWith(f)) || changed : files.find((f) => !old.includes(f) && fs.existsSync(path.join(root, f)));
      if (busy) throw Error(`Uncommitted changes in ${busy}.`);
      if (fs.existsSync(index)) await fs.promises.copyFile(index, env.GIT_INDEX_FILE);
      try {
        await put(commit);
        await fs.promises.copyFile(env.GIT_INDEX_FILE, lock);
        await git(root, ["update-ref", "-m", `commit: ${subject}`, "HEAD", commit, parent]);
      } catch (e) {
        await put(parent).catch(() => {});
        throw e;
      }
      fs.renameSync(lock, index);
      return true;
    });
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

// `stale`: the commit that changed the workflow since the edit began, and nothing saved.
export async function save(root: string, { draft, path: at, digest, by, used, check }: Edit): Promise<Saved | { stale: string }> {
  for (let tries = 1; ; tries++) {
    const repo = await checkout(root);
    if (!repo.branch) throw Error("No branch is checked out.");
    const now = at ? await repo.open(at) : null;
    if (now && !canEdit(now.definition)) throw Error(now.definition.problems[0] || `Preview only · ${now.definition.needs.join(", ")}`);
    if (!now && !repo.repository) throw Error("The checkout has no GitHub origin.");
    const file = at || folder(draft.name, (dir) => repo.taken(dir) || fs.existsSync(path.join(root, dir)) || used(`${dir}/factory.yaml`)) + "/factory.yaml";
    const inside = (f: string) => path.posix.join(path.posix.dirname(file), f);
    const { changes, on } = edited(draft, now?.definition, now?.files, repo.repository);
    const files = Object.keys(changes);
    const saved = { branch: repo.branch, was: now?.definition, on };
    if (!files.length) return { ...saved, revision: repo.revision, definition: now.definition };
    if (now && now.definition.digest !== digest) return { stale: await line(root, ["log", "-1", "--format=%H", "--", ...Object.keys(now.files).map(inside)]) };
    const subject = `${now ? "Edit" : "Add"} pipeline: ${draft.name}`;
    const commit = await made(root, repo.revision, Object.fromEntries(files.map((f) => [inside(f), changes[f]])), subject, by);
    const definition = await (await checkout(root, undefined, commit)).definition(file);
    if (!canEdit(definition)) throw Error(definition.problems[0] || definition.needs.join(", "));
    check(definition, on);
    if (await land(root, repo.branch, repo.revision, commit, files.map(inside), subject)) return { ...saved, revision: commit, definition };
    if (tries === 5) throw Error("The branch keeps moving.");
  }
}
