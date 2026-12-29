import { folderId } from "../../plugin/shared/hash.ts";
import { canonical } from "../../plugin/shared/signed.ts";
import { turnsOn } from "../../plugin/shared/pipeline-draft.ts";
import type { PipelineAsk } from "../../plugin/shared/pipeline-draft.ts";
import { ASKED, PIPELINE_KINDS, harnessOf, workerOf } from "../../plugin/shared/pipelines.ts";
import type { PipelineCatalog, PipelineCheckout, PipelineFile, PipelineRun, PipelineSummary } from "../../plugin/shared/pipelines.ts";
import type { Workspace } from "../../plugin/shared/types.ts";
import { readOf, steer } from "../core/commands.ts";
import { postOr404 } from "../core/follows.ts";
import { fail, ok, readBody, route } from "../core/http.ts";
import type { Res, Viewer } from "../core/http.ts";
import { agentRef, deviceFor } from "../core/refs.ts";
import { commit, relay, state } from "../core/state.ts";
import type { Answer } from "../core/types.ts";
import type { Device } from "../relay.ts";
import { unarchiveThread } from "./archive.ts";
import { wsFolders } from "./workspaces.ts";

// Only the person who owns the workspace can inspect prompts or send work.
// Resolve folders from the workspace, never from a request's absolute path.
function checkouts(req: Viewer, w: Workspace) {
  if (!req.user || req.user.as || !w || w.owner !== req.user.id) return null;
  const choices: { D: Device; source: PipelineCheckout }[] = [];
  function add(D: Device, root: string) {
    if (!D || !root || choices.some((c) => c.D === D && c.source.root === root)) return;
    const older = !relay.knows(D, "post.pipeline", "picks");
    const agents = Object.values(D.store.state.agents)
      .filter((a) => !a.gone && !a.hidden && (older ? ASKED : PIPELINE_KINDS).includes(a.kind))
      .map((a) => ({ id: a.id, name: a.name, harness: harnessOf({ ...a, acp: relay.infoOf(D)[`agent:${a.id}`]?.acp }), page: relay.idOf(D, a.id) }));
    choices.push({ D, source: { machine: D.name, folder: folderId(root), root, online: relay.online(D), agents, ...(older ? { older } : {}) } });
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
  // A thread and the files on it, as the page knows them.
  const threadOf = <T extends { post?: string; files?: PipelineFile[] }>(r: T) => ({
    ...r, ...(r.post ? { post: relay.idOf(D, r.post) } : {}), ...(r.files ? { files: r.files.map((f) => ({ ...f, id: relay.idOf(D, f.id) })) } : {}),
  });
  const qualify = <T extends PipelineSummary & Partial<PipelineRun>>(r: T) => ({ ...threadOf(r), ...(r.thread ? { thread: relay.idOf(D, r.thread) } : {}), ...(r.visits ? { visits: r.visits.map(threadOf) } : {}) });
  await readOf<Answer & { run?: PipelineRun; ask?: PipelineAsk; runs?: PipelineSummary[]; next?: string; pipelines?: PipelineCatalog["pipelines"] }>(res, D, "read.pipelines", args, {
    as: (v) => v.run ? { run: qualify(v.run) } : v.ask ? { ask: threadOf(v.ask) } : v.runs ? { runs: v.runs.map(qualify), next: v.next }
      : v.pipelines ? { ...v, pipelines: v.pipelines.map((p) => p.last?.thread ? { ...p, last: { ...p.last, thread: relay.idOf(D, p.last.thread) } } : p) } : v,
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
  const opens = b.action === "run" || b.action === "schedule" || b.action === "ask" || turnsOn(b.draft);
  const named = (x: unknown): Record<string, string> | null => (opens && x && typeof x === "object" ? (x as Record<string, string>) : null);
  const agents = named(b.agents), picks = named(b.picks);
  if (opens && ![b.agent, ...Object.values(agents || {}), ...Object.values(picks || {})].every((id) => source.agents.some((a) => a.id === id))) return fail(res, 409, "Choose an active agent on the selected machine.");
  const args = {
    root: source.root, workspace: params.id,
    action: b.action, id: b.id, version: b.version, agent: b.agent, path: b.path, revision: b.revision,
    ...(b.action === "run" ? { input: b.input || "" } : {}),
    ...(agents ? { agents } : {}),
    ...(picks ? { picks } : {}),
    ...(b.action === "approve" || b.action === "reject" ? { answer: b.answer, ...(b.edge != null ? { edge: b.edge } : {}) } : {}),
    ...(b.action === "save" ? { draft: b.draft, ...(b.digest ? { digest: b.digest } : {}) } : {}),
    ...(b.action === "ask" ? { draft: b.draft, input: b.input || "", ...(b.after ? { after: b.after } : {}), ...(b.zone ? { zone: b.zone } : {}) } : {}),
  };
  if (b.signed && canonical(b.signed.envelope?.args) !== canonical(args)) return fail(res, 409, "The signed pipeline action changed.");
  await steer(req, res, D, "post.pipeline", args, { wait: 60e3, done: (x) => (x?.thread ? { ...x, thread: relay.idOf(D, String(x.thread)) } : x) });
});

// A run by its thread, for whoever started it: what its steps and approvals are told, which isn't on the thread, and what
// its person decides there. An agent asking for them decides nothing.
function runOf(req: Viewer, res: Res, id: string) {
  const p = postOr404(req, res, id, "own");
  const run = p?.s.pipeline;
  if (!p) return null;
  if (!run?.run || req.user?.as) return void fail(res, 404, "No such run.");
  return { ...p, run };
}
route("GET", "/api/sessions/:id/pipeline", async (req, res, { params }) => {
  const p = runOf(req, res, params.id);
  if (!p) return;
  await readOf<Answer & { run: PipelineRun }>(res, p.D, "read.pipelines", { root: p.s.root, workspace: p.run.workspace, view: "run", id: p.run.run }, {
    as: ({ run }) => ({ told: run.definition.graph.stages.map(({ id, prompt = "", gates }) => ({ stage: id, text: [workerOf(run, id).instructions.trim(), prompt.trim()].filter(Boolean).join("\n\n"), gates: gates.map((g) => g.prompt.trim()) })) }),
  });
});
route("POST", "/api/sessions/:id/pipeline", async (req, res, { params }) => {
  const p = runOf(req, res, params.id);
  if (!p) return;
  const b = await readBody<Record<string, any>>(req);
  if (!["approve", "back", "retry", "change"].includes(b.action)) return fail(res, 400, "No such action.");
  if (!relay.online(p.D)) return fail(res, 409, `${p.D.name} is offline.`);
  const { run, workspace, path, revision, stage, stages } = p.run;
  const how = b.action === "change" && b.how && typeof b.how === "object" ? b.how : null;
  const agent = how && agentRef(how.agent);
  if (how && agent?.D !== p.D) return fail(res, 409, `Pick an agent on ${p.D.name}.`);
  const args = {
    root: p.s.root, workspace, path, revision, id: run, version: b.version, action: b.action, agent: stages.find((s) => s.stage === stage).agent,
    ...(b.action === "approve" || b.action === "back" || (b.action === "retry" && b.answer) ? { answer: String(b.answer || "") } : {}),
    ...(b.action === "approve" && b.edge != null ? { edge: b.edge } : {}),
    ...(b.action === "back" || b.action === "change" ? { to: b.to } : {}),
    ...(b.action === "retry" && b.accept === true ? { accept: true } : {}),
    ...(how ? { how: { agent: agent.local, mode: how.mode, ...(how.model ? { model: how.model } : {}), ...(how.effort ? { effort: how.effort } : {}) } } : {}),
  };
  if (b.signed && canonical(b.signed.envelope?.args) !== canonical(args)) return fail(res, 409, "The run changed since you decided. Look again.");
  commit({ t: "thread.read", user: req.user.id, post: p.id });
  // Going on with an archived run brings it back, as writing on an archived thread does.
  await steer(req, res, p.D, "post.pipeline", args, { wait: 60e3, done: () => ({}), after: () => b.action === "retry" && p.s.archived && unarchiveThread(p) });
});
