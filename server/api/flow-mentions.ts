// A mention is an explicit, human-initiated run. No scanning sent messages,
// agent output, shared comments or pasted @ text for executable commands.
import type { FlowMention, FlowScope } from "../../plugin/shared/api.ts";
import { checkedValue } from "../../plugin/shared/flow-values.ts";
import { sha256 } from "../../plugin/shared/hash.ts";
import { isUuid } from "../../plugin/shared/ids.ts";
import { agentForStep, firstStage, localStep, needsFlows, PIPELINE_AGENT, rowOf, type Pipeline, type PipelineCheckout } from "../../plugin/shared/pipelines.ts";
import { linkedTo, versionOf } from "../../plugin/shared/routines.ts";
import { threadCapsOf } from "../../plugin/shared/runtimes.ts";
import { liveOf } from "../../plugin/shared/saved-pipelines.ts";
import { canonical, digestOf } from "../../plugin/shared/signed.ts";
import type { Routine, RoutineCode } from "../../plugin/shared/types.ts";
import { needsKeys, signedOr428 } from "../core/commands.ts";
import { fail, ok, readBody, route, type Viewer } from "../core/http.ts";
import { firesHere, machineName } from "../core/machines.ts";
import { agentRef, isOwner, postRef } from "../core/refs.ts";
import { apis } from "../core/services.ts";
import { relay, state, store } from "../core/state.ts";
import type { SignedBody } from "../core/types.ts";
import type { Device } from "../relay.ts";
import type { RunRecord } from "../routines.ts";
import { pageOwner, threadPages } from "./pages.ts";
import { checkouts, machineSource, pipelineAction } from "./pipelines.ts";
import { mentionPlan, routineOwner, routineRoot, routineTarget, routines } from "./routines.ts";
import { talkOf } from "./talks.ts";
import { workspacesByCode } from "./workspaces.ts";

type Choice = {
  row: FlowMention; D: Device;
  routine?: { r: Routine; c: RoutineCode };
  saved?: { workspace: string; folder: string; pipeline: string; use: string; agent: string; picks: Record<string, string> };
};

// Folders supplied by the composer only narrow the list. No request path
// ever becomes a working directory. A reply uses the thread on record.
function scopeOf(req: Viewer, query: URLSearchParams): FlowScope | null {
  const uid = req.user?.id;
  if (!uid || req.user.as) return null;
  const thread = query.get("thread"), page = query.get("page"), note = query.get("note");
  if (thread) {
    const talk = talkOf(thread);
    if (talk) return talk.owner === uid && !talk.archived ? { thread, workspace: talk.workspace || undefined } : null;
    const post = postRef(thread);
    if (!post || !isOwner(req, post.D) || post.s.off || post.s.archived || post.s.hidden) return null;
    return { thread: post.id, machine: post.D.name, folder: post.s.root || post.s.cwd || undefined, page: threadPages()[post.id] || undefined };
  }
  if (page) {
    const p = state.pages[page];
    return p && !p.archived && pageOwner(p) === uid ? { page } : null;
  }
  if (note) {
    const n = state.notes[note];
    return n && !n.archived && n.owner === uid ? { note } : null;
  }
  const workspace = query.get("workspace") || undefined;
  if (workspace && state.workspaces[workspace]?.owner !== uid) return null;
  return { workspace, machine: query.get("machine") || undefined, folder: query.get("folder") || undefined };
}

function graphPicks(p: Pipeline, source: PipelineCheckout, picked: Record<string, string>, fixed: boolean) {
  const picks: Record<string, string> = {};
  for (const s of p.graph.stages) {
    if (localStep(s)) picks[s.id] = PIPELINE_AGENT;
    else {
      const worker = p.team.find((w) => w.id === s.worker);
      const a = worker && agentForStep(source, worker.harness, picked[s.id]);
      if (!a || (fixed && picked[s.id] !== a.id)) return null;
      picks[s.id] = a.id;
    }
  }
  return picks;
}

function choices(req: Viewer, scope: FlowScope): Choice[] {
  const uid = req.user.id;
  const result: Choice[] = [];
  const owners = workspacesByCode(uid);
  const places = [...owners.values()].filter((all) => !scope.workspace || all.some((w) => w.id === scope.workspace))
    .flatMap((all) => checkouts(req, all, false).map(({ D, source }) => ({ D, source, all, w: all[0] })))
    .filter(({ D, source }) => (!scope.machine || D.name === scope.machine) && (!scope.folder || scope.folder === source.root));
  const label = (D: Device, root: string) => {
    const at = places.find((x) => x.D === D && x.source.root === root);
    if (!at) return root?.split("/").at(-1) || "";
    return places.some((x) => x !== at && x.D === D && x.w === at.w) ? at.w.name + " · " + root : at.w.name;
  };
  const fits = (D: Device, graph?: Pipeline, code = false) => {
    if (!D || !isOwner(req, D) || !relay.online(D) || needsKeys(D) || (scope.machine && D.name !== scope.machine)) return false;
    const off = relay.infoOf(D).machine?.gate?.off || [];
    if ((!code && off.includes("post")) || ((code || graph?.graph.stages.some((s) => s.script)) && off.includes("routine"))) return false;
    return true;
  };
  function row(id: string, revision: unknown, name: string, D: Device, root: string, graph?: Pipeline, routine?: Routine, full?: boolean): FlowMention {
    const key = digestOf([uid, scope, id, revision, name, D.id, root]);
    const steps = graph && rowOf(graph);
    // An editable reference gives a new agent the conversation. A script
    // or a structured $run binding must receive the exact typed input.
    const first = graph && firstStage(graph);
    const script = !graph && routine?.kind === "code";
    const context = scope.thread && !script && !routine?.thread &&
      (!first || (!localStep(first) && !graph.graph.stages.some((s) => s.inputKey && (s === first || s.inputFrom === "$run"))));
    return { id, key, name, ...(context && { fromThread: scope.thread }), machine: D.name, place: label(D, root), steps: steps?.steps.length || 1,
      full: full || steps?.steps.some((s) => s.mode === "full"), asks: steps?.asks,
      code: script || (graph && graph.graph.stages.every((s) => !!s.script)) };
  }
  for (const r of Object.values(state.routines)) {
    if (r.archived || !r.live_v || r.schedule.kind === "live" || r.schedule.kind === "watch" || routineOwner(r) !== uid || !firesHere(r)) continue;
    if (r.thread && r.thread !== scope.thread) continue;
    if (r.page && (r.page !== scope.page || !state.pages[r.page] || state.pages[r.page].archived)) continue;
    if (scope.note && !linkedTo(state, r, "note", scope.note)) continue;
    if (scope.page && !scope.thread && !linkedTo(state, r, "page", scope.page)) continue;
    const c = versionOf(state, r.id, r.live_v);
    if (!c?.ok || (!c.flow && (routines.running.has(r.id) || routines.busy(r)))) continue;
    const D = routineTarget(r, c);
    const code = !c.flow && r.kind === "code";
    const graph = c.flow?.definition;
    if (!fits(D, graph, code)) continue;
    const root = c.flow?.root || c.root || (code && routineRoot(r.page, r, D)) || "";
    if (root && scope.folder && root !== scope.folder) continue;
    if (root && scope.workspace && !places.some((x) => x.D === D && x.source.root === root)) continue;
    if (scope.thread && !scope.workspace && !scope.folder && root && !linkedTo(state, r, "thread", scope.thread)) continue;
    if (c.flow) {
      if (D.name !== c.flow.machine || !relay.knows(D, "post.pipeline", "own") || !D.takes) continue;
      if (!graphPicks(graph, machineSource(D), c.flow.picks, true)) continue;
      const w = state.workspaces[c.flow.workspace];
      if (root && (w?.owner !== uid || !places.some((x) => x.D === D && x.source.root === root && x.all.includes(w)))) continue;
      if (graph.graph.stages.some((s) => s.decide && !apis.deciders(uid, w ? [w.id, w.name] : []).some((d) => d.id === s.decide.connector))) continue;
    } else if (code) {
      if (!relay.knows(D, "page_routine.run", "input") || !D.takes) continue;
    } else if (r.thread) {
      const p = postRef(r.thread);
      if (!p || p.D !== D || !relay.knows(D, "post.deliver", "own") || (p.s.state === "done" && (!p.s.session_id || !threadCapsOf(p.s).resumes))) continue;
    } else {
      const a = agentRef(c.agent || r.agent || "");
      if (!a || a.D !== D || !relay.knows(D, "post.start", "own") || relay.startError(D, "post.start", { agent: a.local })) continue;
      if (["worktree", "mode", "effort", "model"].some((k) => c[k] && !relay.knows(D, "post.start", k))) continue;
    }
    result.push({ D, routine: { r, c }, row: row("rt:" + r.id, [r.live_v, r.generation, r.updated], r.name, D, root, graph, r, c.mode === "full") });
  }
  if (!scope.note && (!scope.page || scope.thread) && (!scope.thread || scope.folder || scope.workspace)) {
    for (const { D, source, all, w } of places) {
      if (source.older || !relay.knows(D, "post.pipeline", "own") || !D.takes) continue;
      for (const p of Object.values(state.pipelines)) {
        if (p.archived || p.owner !== uid || !all.includes(state.workspaces[p.workspace])) continue;
        const version = liveOf(state, p);
        const graph = version?.definition;
        if (!graph || !fits(D, graph) || ((p.generation || needsFlows(graph)) && !source.flows) || graph.graph.stages.some((s) => s.decide)) continue;
        const picked = Object.entries(p.picks || {}).find(([m]) => (machineName(m) || m) === D.name)?.[1] || {};
        const picks = graphPicks(graph, source, picked, false);
        if (!picks) continue;
        const saved = { workspace: w.id, folder: source.folder, pipeline: p.id, use: version.id, agent: picks[firstStage(graph).id], picks };
        result.push({ D, saved, row: row("pipeline:" + p.id, saved, graph.name, D, source.root, graph) });
      }
    }
  }
  return result.sort((a, b) => a.row.name.localeCompare(b.row.name) || a.row.machine.localeCompare(b.row.machine));
}

route("GET", "/api/flow-mentions", (req, res, { query }) => {
  const scope = scopeOf(req, query);
  ok(res, { flows: scope ? choices(req, scope).map((x) => x.row) : [] });
});

route("POST", "/api/flow-mentions", async (req, res, { query }) => {
  const scope = scopeOf(req, query);
  if (!scope) return fail(res, 403, "Choose a flow from your own post or comment.");
  const b = await readBody<SignedBody & { id: string; key: string; request: string; input: string; own?: string }>(req);
  if (!b || typeof b.id !== "string" || typeof b.key !== "string" || typeof b.request !== "string" || !isUuid(b.request))
    return fail(res, 400, "Pick a flow again.");
  if (typeof b.input !== "string" || b.input.length > 6000) return fail(res, 400, "Enter up to 6,000 characters.");
  const input = b.input.trim();
  const own = b.own === undefined ? input : b.own;
  // Marked-up comments add quotes and indent the author's words. Preserve
  // the same distinction as an ordinary reply in the signed command.
  const plain = input.replace(/\s+/g, " ");
  if (typeof own !== "string" || own.length > 6000 || own.split(/\n\n/).some((s) => !plain.includes(s.trim().replace(/\s+/g, " "))))
    return fail(res, 400, "The draft changed. Pick the flow again.");
  try { checkedValue(input); } catch { return fail(res, 400, "Run input exceeds 8 KiB."); }
  const request = digestOf(["mention", req.user.id, b.id, b.request]);
  const id = sha256(request).slice(0, 32);
  const rid = b.id.startsWith("rt:") && b.id.slice(3);
  const prior = () => {
    if (!rid || !state.routines[rid] || routineOwner(state.routines[rid]) !== req.user.id) return null;
    const run = state.routine_runs.find((x) => x.routine === rid && x.id === id) || store.tables.runs.get(rid, id);
    return run?.request === request ? run : null;
  };
  // Recording a pending start isn't confirmation. Keep the draft on a
  // refusal or a lost reply. A replay reads the same receipt even after
  // eviction, without asking a machine to run the command twice.
  const answer = (run: RunRecord | null) => {
    if (!run) return fail(res, 409, "Flow didn’t start. Pick the flow again.");
    const link = { routine: rid, id: run.id };
    if (run.pending || run.unknown) return fail(res, 409, "Start unconfirmed. Check Runs.", link);
    if (!run.ok || run.skipped) return fail(res, 409, run.error || run.skipped || "Flow didn’t start.", { ...link, retry: true });
    return ok(res, { ...link, ...(run.post && { thread: run.post }), ...(run.lid && { lid: run.lid }) });
  };
  const sent = prior();
  if (sent) return answer(sent);
  const find = () => {
    const current = scopeOf(req, query);
    return current && choices(req, current).find((x) => x.row.key === b.key && x.row.id === b.id);
  };
  const chosen = find();
  const stale = () => fail(res, 409, "Flow unavailable or changed. Pick the flow again.");
  if (!chosen) return stale();
  const { D, saved, routine } = chosen;
  if (saved) return pipelineAction(req, res, { id: saved.workspace }, { ...saved, machine: D.name, id, version: 0, action: "run", input, signed: b.signed }, own);
  const { r, c } = routine;
  let plan: ReturnType<typeof mentionPlan>;
  try { plan = mentionPlan(r, c, D, id, { input, own }); } catch (e) { return fail(res, 409, e.message); }
  if (plan.D !== D) return stale();
  const signed = await signedOr428(req, res, D, plan.kind, plan.args, { wait: plan.wait });
  if (signed === false) return;
  const replay = prior();
  if (replay) return answer(replay);
  if (!find() || (signed && canonical(signed.envelope.args) !== canonical(plan.args))) return stale();
  const run = await routines.run(r.id, "now", undefined, { id, request, ...(c.flow && { source: digestOf({ input, own }) }) }, plan.prepare(signed));
  return answer(run);
});
