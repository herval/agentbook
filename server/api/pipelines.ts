import { sha256 } from "../../plugin/shared/hash.ts";
import { canonical } from "../../plugin/shared/signed.ts";
import type { PipelineCheckout, PipelineRun, PipelineSummary } from "../../plugin/shared/pipelines.ts";
import type { Workspace } from "../../plugin/shared/types.ts";
import { readOf, steer } from "../core/commands.ts";
import { fail, ok, readBody, route } from "../core/http.ts";
import type { Viewer } from "../core/http.ts";
import { deviceFor } from "../core/refs.ts";
import { relay, state } from "../core/state.ts";
import type { Answer } from "../core/types.ts";
import type { Device } from "../relay.ts";
import { wsFolders } from "./workspaces.ts";

// Only the person who owns the workspace can inspect prompts or send work.
// Resolve folders from the workspace, never from a request's absolute path.
function checkouts(req: Viewer, w: Workspace) {
  if (!req.user || req.user.as || !w || w.owner !== req.user.id) return null;
  const choices: { D: Device; source: PipelineCheckout }[] = [];
  function add(D: Device, root: string) {
    if (!D || !root || choices.some((c) => c.D === D && c.source.root === root)) return;
    const agents = Object.values(D.store.state.agents)
      .filter((a) => !a.gone && !a.hidden && a.kind === "codex")
      .map((a) => ({ id: a.id, name: a.name, harness: a.kind }));
    choices.push({ D, source: { machine: D.name, folder: sha256(root).slice(0, 16), root, online: relay.online(D), agents } });
  }
  for (const { D, f } of wsFolders(w)) if (D === deviceFor(req, D.name)) add(D, f.root);
  for (const f of w.folders || []) add(deviceFor(req, f.machine), f.path);
  return choices.sort((a, b) => Number(b.source.online) - Number(a.source.online));
}

route("GET", "/api/workspaces/:id/pipelines", async (req, res, { params, query }) => {
  const choices = checkouts(req, state.workspaces[params.id]);
  if (!choices) return fail(res, 404, "No such workspace.");
  const view = query.get("view");
  if (!view) return ok(res, { checkouts: choices.map((c) => c.source) });
  const chosen = choices.find(({ source: s }) => s.machine === query.get("machine") && s.folder === query.get("folder"));
  if (!chosen) return fail(res, 404, "No matching checkout.");
  const { D, source } = chosen;
  const args = { root: source.root, workspace: params.id, view };
  for (const k of ["id", "path", "revision", "before", "filter"]) if (query.get(k)) args[k] = query.get(k);
  const qualify = <T extends PipelineSummary>(r: T) => r.post ? { ...r, post: relay.idOf(D, r.post) } : r;
  await readOf<Answer & { run?: PipelineRun; runs?: PipelineSummary[]; next?: string }>(res, D, "read.pipelines", args, {
    as: (v) => v.run ? { run: qualify(v.run) } : v.runs ? { runs: v.runs.map(qualify), next: v.next } : v,
  });
});

route("POST", "/api/workspaces/:id/pipelines", async (req, res, { params }) => {
  const choices = checkouts(req, state.workspaces[params.id]);
  if (!choices) return fail(res, 404, "No such workspace.");
  const b = await readBody<Record<string, any>>(req);
  const chosen = choices.find(({ source: s }) => s.machine === b?.machine && s.folder === b?.folder);
  if (!chosen) return fail(res, 404, "No matching checkout.");
  const { D, source } = chosen;
  if (!source.online) return fail(res, 409, `${D.name} is offline.`);
  if (b.action !== "stop" && !source.agents.some((a) => a.id === b.agent)) return fail(res, 409, "Choose an active agent on the selected machine.");
  const args = {
    root: source.root, workspace: params.id,
    action: b.action, id: b.id, version: b.version, agent: b.agent, path: b.path, revision: b.revision,
    ...(b.action === "run" ? { input: b.input || "" } : {}),
    ...(b.action === "approve" || b.action === "reject" ? { answer: b.answer, ...(b.edge != null ? { edge: b.edge } : {}) } : {}),
  };
  if (b.signed && canonical(b.signed.envelope?.args) !== canonical(args)) return fail(res, 409, "The signed pipeline action changed.");
  await steer(req, res, D, "post.pipeline", args, { wait: 60e3 });
});
