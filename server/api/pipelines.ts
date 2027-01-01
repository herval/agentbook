// Pipelines, for the person whose they are: the ones kept here (plugin/shared/saved-pipelines.ts), the ones their
// repositories have to import, and what their machines run. The list, a pipeline and its versions are read from this
// page's own database. A machine is asked only for what's in a repository, and for the runs it has.
import { folderId, sha256 } from "../../plugin/shared/hash.ts";
import { uuidv7 } from "../../plugin/shared/ids.ts";
import { decisionFor, reasonsFor } from "../../plugin/shared/flow-values.ts";
import { fault, pipelineOf, readDraft, readPipeline } from "../../plugin/shared/pipeline-draft.ts";
import type { Draft, PipelineAsk } from "../../plugin/shared/pipeline-draft.ts";
import { PIPELINE_AGENT, PIPELINE_KINDS, harnessOf, mergeRuns, rowOf, workerOf, needsFlows, localStep, firstStage } from "../../plugin/shared/pipelines.ts";
import type { FoundPipeline, Pipeline, PipelineCatalog, PipelineCheckout, PipelineFile, PipelineLast, PipelineList, PipelineOn, PipelineRow, PipelineRun, PipelineRunAt, PipelineRuns, PipelineRunsPage, PipelineSummary, PipelineToImport, PipelineWhole, PipelinesFound } from "../../plugin/shared/pipelines.ts";
import { isNewer, liveOf, versionsOf } from "../../plugin/shared/saved-pipelines.ts";
import type { PipelineOrigin, SavedPipeline } from "../../plugin/shared/saved-pipelines.ts";
import { canonical } from "../../plugin/shared/signed.ts";
import type { Workspace } from "../../plugin/shared/types.ts";
import { readOf, steer } from "../core/commands.ts";
import { postOr404 } from "../core/follows.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req, Res, Viewer } from "../core/http.ts";
import { firesHere, flowsBlocked, machineName, machineNamed, ownMachine } from "../core/machines.ts";
import { agentRef, allPosts, deviceFor, ownerOf } from "../core/refs.ts";
import { commit, relay, state } from "../core/state.ts";
import { apis } from "../core/services.ts";
import type { Answer } from "../core/types.ts";
import type { Device } from "../relay.ts";
import { unarchiveThread } from "./archive.ts";
import { codeOf, removePipeline, sameWorkspaces, workspacesByCode, wsFolders } from "./workspaces.ts";

/* ---------- whose, and where ---------- */

// Only the person who owns a workspace can inspect prompts or send work, not an agent asking as them.
const asking = (req: Viewer) => (req.user && !req.user.as ? req.user.id : null);
function workspace(req: Viewer, res: Res, id: string | null | undefined): Workspace | null {
  const w = state.workspaces[id || ""];
  if (w && w.owner === asking(req)) return w;
  fail(res, 404, "No such workspace.");
  return null;
}
function pipeline(req: Viewer, res: Res, id: string): SavedPipeline | null {
  const p = state.pipelines[id];
  if (p && p.owner === asking(req) && state.workspaces[p.workspace] && liveOf(state, p)) return p;
  fail(res, 404, "No such pipeline.");
  return null;
}
// Where workspaces that are the same one are: their folders. Resolved from the workspace, never from a request's absolute
// path.
export function machineSource(D: Device): PipelineCheckout {
  const agents = Object.values(D.store.state.agents)
    .filter((a) => !a.gone && !a.hidden && PIPELINE_KINDS.includes(a.kind))
    .map((a) => ({ id: a.id, name: a.name, harness: harnessOf({ ...a, acp: relay.infoOf(D)[`agent:${a.id}`]?.acp }), page: relay.idOf(D, a.id) }));
  return { machine: D.name, folder: "", root: "", online: relay.online(D), flows: relay.knows(D, "post.pipeline", "flows"), agents };
}
export function checkouts(req: Viewer, all: Workspace[], includeFormer = true) {
  const choices: { D: Device; source: PipelineCheckout }[] = [];
  function add(D: Device, root: string) {
    if (!D || !root || choices.some((c) => c.D === D && c.source.root === root)) return;
    const older = !relay.knows(D, "post.pipeline", "definition");
    const folder = relay.infoOf(D).folders?.folders?.find((f) => f.root === root);
    const git = !!(folder?.remote || folder?.branch);
    choices.push({ D, source: { ...machineSource(D), folder: folderId(root), root, git, ...(older ? { older } : {}) } });
  }
  for (const x of all) {
    for (const { D, f } of wsFolders(x)) if (D === deviceFor(req, D.name)) add(D, f.root);
    for (const f of x.folders || []) add(deviceFor(req, f.machine), f.path);
  }
  // A folder that left the workspace with one of its pipelines' schedules still on: there it's turned off.
  if (includeFormer) for (const D of relay.devices.values()) for (const s of relay.infoOf(D).pipelines?.schedules || []) if (all.some((x) => x.id === state.pipelines[s.pipeline]?.workspace) && D === deviceFor(req, D.name)) add(D, s.root);
  return choices.sort((a, b) => Number(b.source.online) - Number(a.source.online));
}
function checkout(req: Viewer, res: Res, w: Workspace, { machine, folder }: { machine?: unknown; folder?: unknown }) {
  const at = checkouts(req, sameWorkspaces(w)).find(({ source: s }) => s.machine === machine && s.folder === folder);
  if (!at) fail(res, 404, "No matching checkout.");
  return at;
}

// A module outside a workspace can still be drafted in a private Plan
// thread, or list the machine's configured connectors. It has no checkout.
function editorTarget(req: Viewer, res: Res, id: string, at: { machine?: unknown; folder?: unknown }, allowBare: boolean) {
  if (allowBare && id === "flow-scripts" && !at.folder) {
    const D = deviceFor(req, str(at.machine, 200));
    if (D && D.name === at.machine && asking(req) && asking(req) === ownerOf(D)?.id && relay.knows(D, "post.pipeline", "flows"))
      return { D, source: machineSource(D) };
    fail(res, 404, "Choose a connected machine.");
    return;
  }
  const w = workspace(req, res, id);
  return w && checkout(req, res, w, at);
}

// Resolve user-facing checkout choices exactly once on the authoritative page.
// A Code-only chain can use the machine home without a workspace or model.
export function flowOf(req: Viewer, raw: unknown, name: string, was?: Pipeline, proposingFrom?: Device) {
  // The only agent caller supplies a checkout resolved from the existing flow
  // or the authenticated thread, never a machine named by the model.
  const uid = proposingFrom && req.user?.as ? req.user.id : asking(req);
  const x = raw as { draft: unknown; machine: string; folder: string; workspace: string };
  const d = readDraft(x.draft);
  d.name = name;
  if (d.schedules.length) throw Error("A flow has one trigger. Remove the extra schedules.");
  const problem = fault(d);
  if (problem) throw Error(problem.text);
  const definition = pipelineOf(d, was || null);
  const gid = x.workspace && state.workspaces[x.workspace];
  if (x.workspace && (!gid || gid.owner !== uid)) throw Error("Choose a workspace you own.");
  const target = gid ? checkouts(req, sameWorkspaces(gid)).find((c) => c.source.machine === x.machine && c.source.folder === x.folder) : undefined;
  if (gid && !target) throw Error("Choose a checkout of the workspace.");
  const D = target?.D || deviceFor(req, x.machine);
  if (!D || (proposingFrom && D !== proposingFrom) || D.name !== x.machine || ownerOf(D)?.id !== uid) throw Error("Choose a machine you own.");
  if (!relay.online(D)) throw Error(`${D.name} is offline.`);
  if (!relay.knows(D, "post.pipeline", "claim")) throw Error(`Update agentbook-cli on ${D.name}.`);
  if (!target && d.steps.some((s) => !localStep(s) || s.worktree)) throw Error("Choose a workspace for the agent or worktree.");
  if (d.steps.some((s) => s.decide)) {
    const choices = apis.deciders(uid, gid ? [gid.id, gid.name] : []);
    if (d.steps.some((s) => s.decide && !choices.some((x) => x.id === s.decide.connector))) throw Error("Choose an enabled Decide connector for the workspace.");
  }
  // An empty root is the same as a standalone Code routine. The machine
  // resolves the default directory only for the script, never a shared checkout.
  const root = target?.source.root || "";
  const picks = Object.fromEntries(d.steps.map((s) => {
    if (localStep(s)) return [s.id, PIPELINE_AGENT];
    const a = target.source.agents.find((a) => a.harness === s.harness && (!s.agent || s.agent === a.id));
    if (!a) throw Error(`Choose an agent for ${s.name} on ${D.name}.`);
    return [s.id, a.id];
  }));
  return { definition, machine: D.name, root, workspace: gid?.id || "flows", picks };
}

/* ---------- the ones kept here ---------- */

// The schedules that are on, by their pipeline, as each machine said last. And the newest run of each, from its thread.
function going(uid: string) {
  const on = new Map<string, PipelineOn[]>(), last = new Map<string, { started: string; run: PipelineLast }>();
  for (const D of relay.devices.values()) {
    if (ownerOf(D)?.id !== uid) continue;
    for (const { pipeline, root, ...s } of relay.infoOf(D).pipelines?.schedules || []) on.set(pipeline, [...(on.get(pipeline) || []), { ...s, machine: D.name, folder: folderId(root) }]);
  }
  for (const { D, s, id } of allPosts()) {
    const { pipeline, run, status, folder } = s.pipeline || {};
    if (!pipeline || ownerOf(D)?.id !== uid || last.get(pipeline)?.started >= s.started) continue;
    last.set(pipeline, { started: s.started, run: { id: run, thread: id, status, updated: s.updated, machine: D.name, folder } });
  }
  return { on, last };
}
// `w`: the workspace that stands for its own.
function row(p: SavedPipeline, w: Workspace, { on, last }: ReturnType<typeof going>): PipelineRow {
  const { id, v, definition } = liveOf(state, p);
  const newest = last.get(p.id);
  return {
    id: p.id, workspace: w.id, name: definition.name, v, live: id, feed: p.feed !== false, ...(p.path ? { path: p.path } : {}), ...rowOf(definition),
    ...(p.generation ? { generation: p.generation, archived: !!p.archived, away: !firesHere(p) } : {}),
    ...(p.picks ? { picks: Object.fromEntries(Object.entries(p.picks).map(([m, agents]) => [machineName(m) || m, agents])) } : {}),
    on: on.get(p.id) || [], ...(newest ? { last: newest.run } : {}),
  };
}
function whole(req: Viewer, p: SavedPipeline): PipelineWhole {
  const all = sameWorkspaces(state.workspaces[p.workspace]);
  const [w] = all;
  return { pipeline: { ...row(p, w, going(p.owner)), definition: liveOf(state, p).definition, versions: versionsOf(state, p.id).length }, workspace: { id: w.id, name: w.name }, checkouts: checkouts(req, all).map((c) => c.source) };
}
// Those of workspaces that are the same one, whichever of them each was made in.
const keptIn = (all: Workspace[]) => Object.values(state.pipelines).filter((p) => all.some((w) => w.id === p.workspace && w.owner === p.owner) && liveOf(state, p));

route("GET", "/api/pipelines", (req, res, { query }) => {
  const uid = asking(req);
  const now = going(uid);
  const list: PipelineList = { workspaces: [], pipelines: [] };
  if (uid && query.has("flows") && flowsBlocked()) list.blocked = flowsBlocked();
  if (uid && query.has("flows")) list.machines = [...relay.devices.values()].filter((D) => ownerOf(D)?.id === uid).map(machineSource);
  for (const all of uid ? workspacesByCode(uid).values() : []) {
    const at = checkouts(req, all).map((c) => c.source);
    list.workspaces.push(...all.map((w) => ({ id: w.id, name: w.name, same: all[0].id, checkouts: at })));
    list.pipelines.push(...keptIn(all).filter((p) => !p.archived || query.has("flows")).map((p) => row(p, all[0], now)));
  }
  list.pipelines.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  if (uid && query.has("flows")) {
    const choices = apis.deciders(uid, []);
    for (const m of list.machines) m.deciders = choices;
    for (const w of list.workspaces) {
      const available = apis.deciders(uid, [w.id, w.name]);
      for (const source of w.checkouts) source.deciders = available;
    }
  }
  ok(res, list);
});
route("GET", "/api/pipelines/:id", (req, res, { params }) => {
  const p = pipeline(req, res, params.id);
  if (p) ok(res, whole(req, p));
});
route("POST", "/api/pipelines/:id/feed", async (req, res, { params }) => {
  const { on } = await readBody<{ on?: boolean }>(req);
  const p = pipeline(req, res, params.id);
  if (!p) return;
  if (p.generation && !firesHere(p)) return fail(res, 409, "Change visibility on the page that owns the flow.");
  if (typeof on !== "boolean") return fail(res, 400, "Choose on or off.");
  if (on !== (p.feed !== false)) commit({ t: "pipeline.save", pid: p.id, owner: p.owner, workspace: p.workspace, feed: on });
  ok(res);
});
route("GET", "/api/pipelines/:id/versions", (req, res, { params }) => {
  const p = pipeline(req, res, params.id);
  if (p) ok(res, { live: p.live, versions: versionsOf(state, p.id).reverse() });
});

// `was`: the version the edit began from, as `draft` has it now. `picks`: which agent has a step, by the name of each
// machine where that's said, then the step's id. `over`: save it though another version is in use since.
type Saving = { draft?: unknown; was?: string; picks?: Record<string, Record<string, unknown>>; over?: boolean; workspace?: string; flows?: boolean; feed?: boolean; adopt?: boolean; generation?: number };
function changedFlow(p: SavedPipeline | null, generation: number | undefined, restoring = false) {
  if (p && !firesHere(p)) return "Apply on the page that owns the flow.";
  if (p?.archived && !restoring) return "Restore the flow before editing.";
  if (p?.generation && p.generation !== generation) return "The saved flow changed. Reload before applying.";
  const behind = flowsBlocked();
  if (behind) return `Update agentbook on ${behind} before applying.`;
}
function save(req: Req, res: Res, w: Workspace, p: SavedPipeline | null, b: Saving) {
  const live = p && liveOf(state, p);
  const from = p && (versionsOf(state, p.id).find((v) => v.id === b.was) || live).definition;
  let draft: Draft, definition: Pipeline;
  try {
    draft = readDraft(b.draft);
    const wrong = fault(draft, { told: (worker) => from?.team.find((x) => x.id === worker)?.instructions ?? draft.instructions ?? "" });
    if (wrong) throw Error(wrong.text);
    definition = pipelineOf(draft, from);
  } catch (e) {
    return fail(res, 400, e.message);
  }
  if (draft.steps.some((s) => s.decide || s.script?.dashboard)) return fail(res, 400, "Use a page flow for Decide or dashboard steps.");
  const changed = !live || canonical(definition) !== canonical(live.definition);
  // Preserve a checkout's scheduler, ids and picks in place. The first
  // Flows edit freezes the old version map. Old clients retain read access.
  const upgrading = !!(b.adopt || needsFlows(definition) || p?.generation);
  if (upgrading) {
    if (b.flows !== true) return fail(res, 409, "Open Flows to edit the current version.");
    const why = changedFlow(p, b.generation);
    if (why) return fail(res, 409, why);
    if (p && live.id !== b.was) return fail(res, 409, `v${live.v} changed ${live.definition.name}. Reopen the flow.`);
    const targets = new Set(going(w.owner).on.get(p?.id)?.map((s) => s.machine));
    const behind = checkouts(req, sameWorkspaces(w)).find(({ source }) => targets.has(source.machine) && !source.flows);
    if (behind) return fail(res, 409, `Update agentbook-cli on ${behind.D.name}.`);
  }
  if (needsFlows(live?.definition) && b.flows !== true) return fail(res, 409, "Reload Flows before editing Code, approvals or worktrees.");
  if (live && live.id !== b.was && (needsFlows(live.definition) || needsFlows(definition))) return fail(res, 409, `v${live.v} changed ${live.definition.name}. Reopen the flow.`);
  if (changed && live && live.id !== b.was && !b.over) return fail(res, 409, `v${live.v} changed ${live.definition.name}.`, { stale: live.v });
  const picks: SavedPipeline["picks"] = {};
  const here = new Set(checkouts(req, sameWorkspaces(w)).map(({ D }) => D.name));
  for (const [name, by] of Object.entries(b.picks || {})) {
    if (!here.has(name)) continue;
    const machine = machineNamed(name) || name;
    const agents = Object.fromEntries(draft.steps.flatMap((s) => (by?.[s.id] ? [[s.id, str(by[s.id], 200)]] : [])));
    if (canonical(agents) !== canonical(p?.picks?.[machine] || {})) picks[machine] = agents;
  }
  const picked = Object.keys(picks).length > 0;
  const pid = p?.id || uuidv7();
  const adopt = upgrading && !p?.generation;
  if (changed || picked || adopt) commit({ t: "pipeline.save", pid, owner: w.owner, workspace: w.id,
    ...(adopt ? { adopt: { home: ownMachine() } } : {}),
    ...(!p && typeof b.feed === "boolean" ? { feed: b.feed } : {}), ...(changed ? { version: { id: uuidv7(), definition } } : {}), ...(picked ? { picks } : {}) });
  ok(res, whole(req, state.pipelines[pid]));
}
route("POST", "/api/pipelines", async (req, res) => {
  const b = await readBody<Saving>(req);
  const w = workspace(req, res, b?.workspace);
  if (w) save(req, res, w, null, b);
});
route("POST", "/api/pipelines/:id", async (req, res, { params }) => {
  const b = await readBody<Saving>(req) || {};
  const p = pipeline(req, res, params.id);
  if (p) save(req, res, state.workspaces[p.workspace], p, b);
});
route("POST", "/api/pipelines/:id/use", async (req, res, { params }) => {
  const { version, generation } = await readBody<{ version?: string; generation?: number }>(req);
  const p = pipeline(req, res, params.id);
  if (!p) return;
  const why = p.generation && changedFlow(p, generation);
  if (why) return fail(res, 409, why);
  if (!versionsOf(state, p.id).some((v) => v.id === version)) return fail(res, 404, "No such version.");
  commit({ t: "pipeline.use", pid: p.id, version });
  ok(res, whole(req, p));
});
route("POST", "/api/pipelines/:id/archive", async (req, res, { params }) => {
  const { archived, generation } = await readBody<{ archived: boolean; generation: number }>(req) || {};
  const p = pipeline(req, res, params.id);
  if (!p) return;
  if (!p.generation || typeof archived !== "boolean") return fail(res, 400, "Choose a saved flow.");
  const why = changedFlow(p, generation, !archived);
  if (why) return fail(res, 409, why);
  const scheduled = going(p.owner).on.get(p.id)?.[0];
  if (archived && scheduled) return fail(res, 409, `Turn off the schedule on ${scheduled.machine} before archiving.`);
  if (!!p.archived !== archived) commit({ t: "pipeline.save", pid: p.id, owner: p.owner, workspace: p.workspace, archived });
  ok(res, whole(req, p));
});
route("POST", "/api/pipelines/:id/delete", (req, res, { params }) => {
  const p = pipeline(req, res, params.id);
  if (!p) return;
  if (p.generation) return fail(res, 409, "Archive the flow to keep the run history.");
  removePipeline(p);
  ok(res);
});

/* ---------- the ones in a repository ---------- */

// What a checkout's newest commit has, read again after a minute, or at once for whoever is there to import one.
const LOOK_MS = 60e3;
type Looked = { catalog?: PipelineCatalog; error?: string };
const looks = new Map<string, { at: number; got: Promise<Looked> }>();
function look({ D, source: { root } }: ReturnType<typeof checkouts>[number], workspace: string, again: boolean): Promise<Looked> {
  const key = `${D.id}\0${root}`;
  const had = looks.get(key);
  if (had && !again && Date.now() - had.at < LOOK_MS) return had.got;
  const got = relay.read(D, "read.pipelines", { root, workspace, view: "catalog" }).then((r): Looked => {
    const error = r.error || (r.data as Answer).error;
    return error ? { error: String(error) } : { catalog: r.data as PipelineCatalog };
  });
  looks.set(key, { at: Date.now(), got });
  return got;
}
route("GET", "/api/workspaces/:id/pipelines/found", async (req, res, { params, query }) => {
  const w = workspace(req, res, params.id);
  if (!w) return;
  const all = sameWorkspaces(w);
  const here = checkouts(req, all).filter((c) => c.source.online);
  const read = await Promise.all(here.map((c) => look(c, w.id, query.get("again") === "1")));
  const kept = keptIn(all);
  // One for each path, from the checkout that has the newest. One whose Git can't say when that changed has no say where
  // another's can.
  const found = new Map<string, PipelineToImport & FoundPipeline>();
  const since = (p: FoundPipeline) => (p.at ? `${p.about ? 1 : 2} ${p.at}` : "");
  read.forEach(({ catalog }, i) => {
    const { machine, folder } = here[i].source;
    for (const p of catalog?.pipelines || []) {
      const other = found.get(p.path);
      if (other && !(since(p) > since(other))) continue;
      const mine = kept.find((x) => x.path === p.path);
      found.set(p.path, { ...p, machine, folder, ...(catalog.branch ? { branch: catalog.branch } : {}), ...(mine ? { id: mine.id, generation: mine.generation } : {}), ...(mine && isNewer(versionsOf(state, mine.id), p) ? { newer: true as const } : {}) });
    }
  });
  const answer: PipelinesFound = {
    found: [...found.values()].sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path)).map(({ at, about, ...p }) => ({ ...p, ...(at && !about ? { at } : {}) })),
    unread: read.flatMap(({ error }, i) => (error ? [{ machine: here[i].source.machine, root: here[i].source.root, error }] : [])),
  };
  ok(res, answer);
});
// One of them as it is now: a pipeline of its own here, or the next version of the one that was imported from that path.
// Its id says which it is, so the same one imported on two of your machines' pages is one.
route("POST", "/api/workspaces/:id/pipelines/import", async (req, res, { params }) => {
  const w = workspace(req, res, params.id);
  if (!w) return;
  const b = await readBody<{ machine?: string; folder?: string; path?: string; generation?: number }>(req);
  const at = checkout(req, res, w, b || {});
  if (!at) return;
  const path = str(b.path, 1200);
  const r = await relay.read(at.D, "read.pipelines", { root: at.source.root, workspace: w.id, view: "definition", path });
  const said = r.data as (Answer & { definition?: unknown; from?: PipelineOrigin }) | undefined;
  if (r.error || said?.error) return fail(res, r.status || 409, r.error || String(said.error));
  let definition: Pipeline;
  try {
    definition = readPipeline(said.definition);
  } catch (e) {
    return fail(res, 409, e.message);
  }
  const { commit: sha, at: when, digest, subject, branch } = said.from || {};
  const from = sha && when && digest ? { commit: str(sha, 64), at: str(when, 40), digest: str(digest, 80), ...(subject ? { subject: str(subject, 200) } : {}), ...(branch ? { branch: str(branch, 200) } : {}) } : null;
  const mine = keptIn(sameWorkspaces(w)).find((p) => p.path === path);
  if (state.workspaces[w.id] !== w) return fail(res, 409, "The workspace changed during import.");
  const why = mine?.generation && changedFlow(mine, b.generation);
  if (why) return fail(res, 409, why);
  if (definition.graph.stages.some((s) => s.decide || s.script?.dashboard)) return fail(res, 409, "Use a page flow for Decide or dashboard steps.");
  const had = mine && versionsOf(state, mine.id).findLast((v) => (from ? v.from?.digest === from.digest : canonical(v.definition) === canonical(definition)));
  const pid = mine?.id || sha256([w.owner, codeOf(w), path].join("\0")).slice(0, 32);
  if (!had) commit({ t: "pipeline.save", pid, owner: w.owner, workspace: mine?.workspace || w.id, path, version: { id: uuidv7(), definition, ...(from ? { from } : {}) } });
  else if (had.id !== mine.live) commit({ t: "pipeline.use", pid, version: had.id });
  ok(res, whole(req, state.pipelines[pid]));
});

/* ---------- running one ---------- */

// A run with its threads and files as the page knows them.
const shown = <T extends { post?: string; files?: PipelineFile[] }>(D: Device, r: T) => ({
  ...r, ...(r.post ? { post: relay.idOf(D, r.post) } : {}), ...(r.files ? { files: r.files.map((f) => ({ ...f, id: relay.idOf(D, f.id) })) } : {}),
});
const shownRun = <T extends PipelineSummary & Partial<PipelineRun>>(D: Device, r: T) => ({
  ...shown(D, r), ...(r.thread ? { thread: relay.idOf(D, r.thread) } : {}), ...(r.visits ? { visits: r.visits.map((v) => shown(D, v)) } : {}),
});

// A machine's runs, all of them or those in `workspace`: one request, however many folders it has, which are asked at the
// same time. Each folder is asked once, for every run there. An older agentbook-cli has those of one workspace at a time.
route("GET", "/api/pipeline-runs", async (req, res, { query }) => {
  const uid = asking(req);
  const machine = query.get("machine"), only = query.get("workspace");
  if (uid && machine && !only && query.has("history")) {
    const D = deviceFor(req, machine);
    if (!D || ownerOf(D)?.id !== uid) return fail(res, 404, "No matching machine.");
    if (!relay.online(D)) return fail(res, 409, `${machine} is offline.`);
    if (query.has("storage")) {
      if (!relay.knows(D, "read.pipelines", "storage")) return fail(res, 409, `Update agentbook-cli on ${machine}.`);
      const r = await relay.read(D, "read.pipelines", { root: "", workspace: "flows", view: "history", history: true, storage: true });
      const x = r.data as { bytes?: number };
      if (r.error || !Number.isFinite(x?.bytes)) return fail(res, 409, "Storage unavailable.");
      return ok(res, { bytes: x.bytes });
    }
    if (relay.knows(D, "read.pipelines", "history")) {
      const fields = Object.fromEntries(["before", "filter", "id"].flatMap((k) => query.get(k) ? [[k, query.get(k)]] : []));
      const r = await relay.read(D, "read.pipelines", { root: "", workspace: "flows", view: "history", history: true, ...fields });
      const x = (r.error ? r : r.data) as Partial<PipelineRuns> & Answer & { gaps?: number; run?: PipelineRun };
      if (x?.error || !(x?.run || x?.runs)) return fail(res, x?.status || 409, x?.error || "Machine history unavailable.");
      if (x.run) return ok(res, { run: shownRun(D, x.run) });
      return ok(res, { runs: x.runs.map((s) => ({ ...shownRun(D, s), machine })), next: x.next,
        unread: x.gaps ? [{ machine, root: "", error: `${x.gaps} inaccessible ${x.gaps === 1 ? "folder" : "folders"}.` }] : [] });
    }
    if (query.has("id")) return fail(res, 409, `Update agentbook-cli on ${machine}.`);
  }
  const here = (uid ? [...workspacesByCode(uid).values()] : [])
    .filter((all) => !only || all.some((w) => w.id === only))
    .flatMap((all) => checkouts(req, all).filter(({ source: s }) => s.online && s.machine === machine).flatMap((c) => (c.source.older ? all : all.slice(0, 1)).map((w) => ({ ...c, w }))))
    .filter(({ source: s }, i, every) => s.older || every.findIndex((x) => x.source.root === s.root) === i);
  const page = Object.fromEntries(["before", "filter"].flatMap((k) => (query.get(k) ? [[k, query.get(k)]] : [])));
  const read = await Promise.all(here.map(({ D, source: { root }, w }) => relay.read(D, "read.pipelines", { root, workspace: w.id, view: "runs", ...page })));
  const unread: PipelineRuns["unread"] = [];
  const pages = read.map((r, i): PipelineRunsPage<PipelineRunAt> => {
    const { D, source: { machine, folder, root }, w } = here[i];
    const { runs = [], next, error } = (r.error ? r : r.data) as Answer & Partial<PipelineRunsPage>;
    if (error) unread.push({ machine, root, error: String(error) });
    return { runs: runs.map((x) => ({ ...shownRun(D, x), workspace: w.id, machine, folder })), next };
  });
  const answer: PipelineRuns = { ...mergeRuns(pages), unread };
  ok(res, answer);
});

route("GET", "/api/workspaces/:id/pipelines", async (req, res, { params, query }) => {
  const view = query.get("view");
  if (!["run", "ask", "tools"].includes(view)) return fail(res, 400, "No such view.");
  const chosen = editorTarget(req, res, params.id, { machine: query.get("machine"), folder: query.get("folder") }, view !== "run");
  if (!chosen) return;
  const { D, source } = chosen;
  const args = { root: source.root, workspace: params.id, view, ...(query.get("id") ? { id: query.get("id") } : {}) };
  if (view === "tools") {
    if (!source.flows) return fail(res, 409, `Update agentbook-cli on ${D.name}.`);
    return readOf<Answer & { names?: string[] }>(res, D, "read.pipelines", args, { as: (v) => ({ names: v.names || [] }) });
  }
  await readOf<Answer & { run?: PipelineRun; ask?: PipelineAsk }>(res, D, "read.pipelines", args, {
    as: (v) => (v.ask ? { ask: shown(D, v.ask) } : { run: shownRun(D, v.run) }),
  });
});

// A run, a schedule turned on or off, a change asked of an agent, and what's decided on a run from before runs had a
// thread. "run" and "schedule" take a pipeline that's kept here, by its id, and the version the page shows (`use`): its
// machine gets that version whole, as its owner's passkey signs it.
route("POST", "/api/workspaces/:id/pipelines", async (req, res, { params }) => {
  const b = await readBody<Record<string, any>>(req) || {};
  return pipelineAction(req, res, { id: params.id }, b);
});
export async function pipelineAction(req: Req, res: Res, params: { id: string }, b: Record<string, any>, own?: string) {
  const chosen = editorTarget(req, res, params.id, b, b.action === "ask" || b.action === "stop");
  if (!chosen) return;
  const { D, source } = chosen;
  if (!source.online) return fail(res, 409, `${D.name} is offline.`);
  const starts = b.action === "run" || b.action === "schedule";
  const p = starts ? pipeline(req, res, String(b.pipeline)) : null;
  if (starts && !p) return;
  const version = p && (b.use ? versionsOf(state, p.id).find((v) => v.id === b.use) : liveOf(state, p));
  if (p && !version) return fail(res, 404, "No such version.");
  if (source.older && (starts || b.action === "ask")) return fail(res, 409, `Update agentbook-cli on ${D.name}.`);
  const on: string[] = b.action === "schedule" && Array.isArray(b.on) ? b.on.map(String) : [];
  // With nobody named to do the steps, schedules are only turned off.
  const opens = b.action === "run" || b.action === "ask" || (on.length > 0 && !!b.agent);
  if (p && !sameWorkspaces(state.workspaces[p.workspace]).some((x) => x.id === params.id)) return fail(res, 409, "The flow belongs to another workspace.");
  if (p?.archived && opens) return fail(res, 409, "Restore the flow before starting.");
  if (p?.generation && opens && !source.flows) return fail(res, 409, `Update agentbook-cli on ${D.name}.`);
  if (p?.generation && b.action === "schedule" && opens && (b.use !== p.live || !firesHere(p))) return fail(res, 409, "Sign the current version on the page that owns the flow.");
  const picks: Record<string, string> | null = starts && opens && b.picks && typeof b.picks === "object" ? b.picks : null;
  const flow = opens && needsFlows(version?.definition);
  if (flow && !source.flows) return fail(res, 409, `Update agentbook-cli on ${D.name}.`);
  const present = (id: unknown, local: boolean) => local ? id === PIPELINE_AGENT : source.agents.some((a) => a.id === id);
  if (opens && (!present(b.agent, !!version && localStep(firstStage(version.definition))) ||
      Object.entries(picks || {}).some(([stage, id]) => !present(id, localStep(version.definition.graph.stages.find((s) => s.id === stage))))))
    return fail(res, 409, `Choose an active agent on ${D.name}.`);
  const args = {
    ...(flow ? { flows: true } : {}),
    root: source.root, workspace: params.id, action: b.action, id: b.id, version: b.version, agent: b.agent || PIPELINE_AGENT,
    ...(version ? { pipeline: p.id, v: version.v, ...(opens ? { definition: version.definition } : {}), ...(p.path && b.action === "schedule" ? { path: p.path } : {}) } : b.path ? { path: b.path, revision: b.revision } : {}),
    ...(b.action === "run" ? { input: b.input || "", ...(own !== undefined && { own }) } : {}),
    ...(b.action === "schedule" ? { on } : {}),
    ...(picks ? { picks } : {}),
    ...(b.action === "approve" || b.action === "reject" ? { answer: b.answer, ...(b.edge != null ? { edge: b.edge } : {}) } : {}),
    ...(b.action === "ask" ? { draft: b.draft, input: b.input || "", ...(b.after ? { after: b.after } : {}), ...(b.zone ? { zone: b.zone } : {}) } : {}),
  };
  if (b.signed && canonical(b.signed.envelope?.args) !== canonical(args)) return fail(res, 409, "The signed pipeline action changed.");
  await steer(req, res, D, "post.pipeline", args, { wait: 60e3, done: (x) => (x?.thread ? { ...x, thread: relay.idOf(D, String(x.thread)) } : x) });
}

// A run by its thread, for whoever started it: what its steps and approvals are told, which isn't on the thread, and what
// its person decides there. An agent asking for them decides nothing.
function runOf(req: Viewer, res: Res, id: string) {
  const p = postOr404(req, res, id, "own");
  const run = p?.s.pipeline;
  if (!p) return null;
  if (!run?.run || req.user?.as) return void fail(res, 404, "No such run.");
  return { ...p, run };
}
route("GET", "/api/sessions/:id/pipeline", async (req, res, { params, query }) => {
  const p = runOf(req, res, params.id);
  if (!p) return;
  const preview = query.has("saved");
  await readOf<Answer & { run: PipelineRun; saved?: { version: number } }>(res, p.D, "read.pipelines", {
    root: p.s.root, workspace: p.run.workspace, view: "run", id: p.run.run, ...(preview ? { preview } : {}),
  }, {
    as: ({ run, saved }) => preview ? { saved: saved?.version === Number(query.get("saved")) ? saved : null }
      : query.has("why") ? { why: reasonsFor(run) } : query.has("decision") ? { decision: decisionFor(run) } : {
      told: run.definition.graph.stages.map(({ id, prompt = "", gates, script }) => ({
        stage: id, text: script?.code ?? [workerOf(run, id).instructions.trim(), prompt.trim()].filter(Boolean).join("\n\n"),
        gates: gates.map((g) => g.prompt.trim()),
      })),
    },
  });
});
route("POST", "/api/sessions/:id/pipeline", async (req, res, { params }) => {
  const p = runOf(req, res, params.id);
  if (!p) return;
  const b = await readBody<Record<string, any>>(req);
  if (!["approve", "reject", "back", "retry", "change"].includes(b.action)) return fail(res, 400, "No such action.");
  if (!relay.online(p.D)) return fail(res, 409, `${p.D.name} is offline.`);
  const { run, workspace, path, revision, stage, stages } = p.run;
  // The relay drops optional fields an older machine hasn't advertised. A
  // choice must never turn into a bare approval, even across a downgrade.
  if (b.action === "approve" && b.answers != null && !relay.knows(p.D, "post.pipeline", "answers"))
    return fail(res, 409, `Update agentbook-cli on ${p.D.name}.`);
  if (b.action === "reject" && stages.find((s) => s.stage === stage)?.kind !== "approval") return fail(res, 400, "No matching approval step.");
  if (b.resolution && (b.action !== "retry" || b.version !== p.run.version || !p.run.visits.at(-1)?.saved ||
      !relay.knows(p.D, "post.pipeline", "resolution") || typeof b.resolution.base !== "string" || typeof b.resolution.digest !== "string"))
    return fail(res, 409, "Review the saved result again.");
  const how = b.action === "change" && b.how && typeof b.how === "object" ? b.how : null;
  const agent = how && agentRef(how.agent);
  if (how && agent?.D !== p.D) return fail(res, 409, `Pick an agent on ${p.D.name}.`);
  const args = {
    root: p.s.root, workspace, ...(path ? { path, revision } : {}), id: run, version: b.version, action: b.action, agent: stages.find((s) => s.stage === stage).agent,
    ...(b.action === "approve" || b.action === "reject" || b.action === "back" || (b.action === "retry" && b.answer) ? { answer: String(b.answer || "") } : {}),
    ...(b.action === "approve" && b.edge != null ? { edge: b.edge } : {}),
    ...(b.action === "approve" && b.answers != null ? { answers: b.answers } : {}),
    ...(b.action === "back" || b.action === "change" ? { to: b.to } : {}),
    ...(b.action === "retry" && b.accept === true ? { accept: true } : {}),
    ...(b.resolution ? { resolution: { base: b.resolution.base, digest: b.resolution.digest } } : {}),
    ...(how ? { how: { agent: agent.local, mode: how.mode, ...(how.model ? { model: how.model } : {}), ...(how.effort ? { effort: how.effort } : {}) } } : {}),
  };
  if (b.signed && canonical(b.signed.envelope?.args) !== canonical(args)) return fail(res, 409, "The run changed since you decided. Look again.");
  commit({ t: "thread.read", user: req.user.id, post: p.id });
  // Going on with an archived run brings it back, as writing on an archived thread does.
  await steer(req, res, p.D, "post.pipeline", args, { wait: 60e3, done: () => ({}), after: () => b.action === "retry" && p.s.archived && unarchiveThread(p) });
});
