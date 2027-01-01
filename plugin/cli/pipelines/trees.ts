// Worktree controls are scoped to a specific stored run, checkout and flow.
// A page can ask to review or discard by ID. Only the machine resolves paths.
import type { DiscardTree, FlowTree, KeptTree, PipelineRecord } from "../../shared/pipelines.ts";
import type { PipelineHistory } from "../../shared/storage/pipelines.ts";
import { discardTree, makeTree, missingTree, pinHead, removeCleanTree, reviewTree } from "./folders.ts";

type TreeRun = { id: string; tree: FlowTree; at: string; run?: PipelineRecord };
type Host = {
  db: () => PipelineHistory;
  idle: (id: string, tree: FlowTree) => boolean;
  show: (r: PipelineRecord) => void;
};
export function keepTrees({ db, idle, show }: Host) {
  const cleaning = new Set<string>();
  const settled = (r: PipelineRecord) => ["replaced", "succeeded", "rejected"].includes(r.status);
  const safe = (x: TreeRun) => idle(x.id, x.tree) && (!x.run || (settled(x.run) && db().get(x.id)?.version === x.run.version));
  function forget(x: TreeRun) {
    if (!x.run) return db().forgetCodeTree(x.id);
    const current = db().get(x.id);
    if (current?.tree?.key !== x.tree.key) return;
    delete current.tree;
    db().note(current);
    show(current);
  }
  async function tidy(root: string, x: TreeRun) {
    if (cleaning.has(x.id) || !safe(x)) return;
    cleaning.add(x.id);
    try {
      if (await removeCleanTree(root, x.tree, () => safe(x))) forget(x);
    } catch {
      // Anything we cannot prove to be clean stays with the run.
    } finally { cleaning.delete(x.id); }
  }
  async function code<T>(root: string, rid: string, id: string, work: (cwd: string) => Promise<T>, head?: string) {
    const tree = await makeTree(root, id, await pinHead(root, head));
    const x = { id, tree, at: new Date().toISOString() };
    db().keepCodeTree(id, root, "routine:" + rid, tree);
    cleaning.add(id);
    try { return await work(tree.cwd); }
    finally {
      cleaning.delete(id);
      await tidy(root, x);
    }
  }
  function kept(root: string, flow: string): TreeRun[] {
    if (!flow || !root) throw Error("Choose a flow and checkout.");
    const runs = db().trees(root, flow).map((id) => db().get(id)).filter((r) => r.tree && settled(r));
    const all = [...runs.map((run) => ({ id: run.id, tree: run.tree, run, at: run.started })), ...db().codeTrees(root, flow)];
    return all.filter((x) => !cleaning.has(x.id) && !missingTree(x.tree)).sort((a, b) => b.at.localeCompare(a.at));
  }
  async function list(root: string, flow: string, preview: boolean) {
    const trees: KeptTree[] = [];
    for (const x of kept(root, flow)) {
      const row: KeptTree = { id: x.id, at: x.at, branch: x.tree.branch, ...(x.run?.thread && { thread: x.run.thread }) };
      trees.push(row);
      if (!preview) continue;
      if (!safe(x)) { row.reason = "Still in use."; continue; }
      try {
        const { snapshot, commits, files } = await reviewTree(root, x.tree);
        Object.assign(row, { snapshot, commits, files });
      } catch { row.reason = "Check the branch and files."; }
    }
    return { trees };
  }
  async function discard(root: string, flow: string, selected: DiscardTree[]) {
    const matches = new Map(kept(root, flow).map((x) => [x.id, x]));
    const removed: string[] = [];
    for (const { id, branch, snapshot } of selected) {
      const x = matches.get(id);
      if (!x || cleaning.has(id) || x.tree.branch !== branch || !safe(x)) continue;
      cleaning.add(id);
      try {
        if (await discardTree(root, x.tree, snapshot, () => safe(x))) {
          forget(x);
          removed.push(id);
        }
      } catch {
        // Report a skipped tree; never fall back to deleting a path ourselves.
      } finally { cleaning.delete(id); }
    }
    return { removed };
  }
  return { tidy, list, discard, code, settled };
}
