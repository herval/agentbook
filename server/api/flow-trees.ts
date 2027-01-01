// Resolve roots from the owner's accepted versions or workspace. A different
// checkout or a historical tree cannot be reached with an arbitrary path.
import { folderId } from "../../plugin/shared/hash.ts";
import { PIPELINE_AGENT, type DiscardTree, type KeptTree } from "../../plugin/shared/pipelines.ts";
import { canonical } from "../../plugin/shared/signed.ts";
import type { Device } from "../relay.ts";
import { fail, ok, readBody, route, type Viewer } from "../core/http.ts";
import { deviceFor, ownerOf } from "../core/refs.ts";
import { relay, state } from "../core/state.ts";
import { steer } from "../core/commands.ts";
import { routineOwner } from "./routines.ts";
import { checkouts } from "./pipelines.ts";
import { sameWorkspaces } from "./workspaces.ts";

function treesOf(req: Viewer, id: string) {
  if (!req.user || req.user.as) return;
  const uid = req.user.id;
  const targets: { D: Device; workspace: string; root: string; folder: string }[] = [];
  const add = (D: Device, root: string, workspace: string) => {
    if (!D || !root || ownerOf(D)?.id !== uid || targets.some((x) => x.D === D && x.root === root)) return;
    targets.push({ D, root, workspace, folder: folderId(root) });
  };
  if (id.startsWith("routine:")) {
    const r = state.routines[id.slice(8)];
    if (!r || routineOwner(r) !== uid) return;
    for (const c of state.routine_code) {
      if (!c.ok || c.routine !== r.id || !c.target || !(c.worktree || c.flow?.definition.graph.stages.some((s) => s.worktree))) continue;
      add(deviceFor(req, c.target), c.root, c.flow?.workspace || "flows");
    }
  } else {
    const p = state.pipelines[id], w = p && state.workspaces[p.workspace];
    if (!p || p.owner !== uid || w?.owner !== uid) return;
    for (const { D, source } of checkouts(req, sameWorkspaces(w))) add(D, source.root, w.id);
  }
  return targets;
}

route("GET", "/api/flow-trees/:id", async (req, res, { params, query }) => {
  const sources = treesOf(req, params.id);
  if (!sources) return fail(res, 404, "No such flow.");
  const targets = await Promise.all(sources.map(async ({ D, root, folder, workspace }) => {
    const x = { machine: D.name, folder, trees: [] as KeptTree[] };
    if (!relay.online(D)) return { ...x, error: `${D.name} is offline.` };
    if (!relay.knows(D, "post.pipeline", "trees")) return { ...x, error: `Update agentbook-cli on ${D.name}.` };
    const reply = await relay.read(D, "read.pipelines", { root, workspace, view: "trees", id: params.id, preview: query.has("preview") });
    const result = (reply.error ? reply : reply.data) as { trees?: KeptTree[]; error?: string };
    if (result?.error || !result?.trees) return { ...x, error: result?.error || "Couldn't read worktrees." };
    x.trees = result.trees.map((r) => ({ ...r, ...(r.thread ? { thread: relay.idOf(D, r.thread) } : {}) }));
    return x;
  }));
  ok(res, { targets });
});

route("POST", "/api/flow-trees/:id", async (req, res, { params }) => {
  const body = await readBody<{ folder: string; machine: string; trees: DiscardTree[]; signed?: { envelope?: { args: unknown } } }>(req);
  const target = treesOf(req, params.id)?.find((x) => x.folder === body?.folder && x.D.name === body.machine);
  if (!target) return fail(res, 404, "No matching checkout.");
  const { D, root, workspace } = target;
  if (!relay.online(D)) return fail(res, 409, `${D.name} is offline.`);
  if (!Array.isArray(body.trees) || !body.trees.length || body.trees.length > 50 ||
      body.trees.some((t) => !t?.id || !t.branch || !t.snapshot)) return fail(res, 400, "Choose up to 50 reviewed worktrees.");
  const args = { action: "discard", pipeline: params.id, id: body.trees[0].id, agent: PIPELINE_AGENT, version: 0, root, workspace,
    trees: body.trees.map(({ id, branch, snapshot }) => ({ id, branch, snapshot })) };
  if (body.signed && canonical(body.signed.envelope?.args) !== canonical(args)) return fail(res, 409, "Review the worktrees again.");
  await steer(req, res, D, "post.pipeline", args, { wait: 90e3 });
});
