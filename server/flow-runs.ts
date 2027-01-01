// Project from authorized rows before feed muting, independent of history paging and the worker process list.
import type { OpenFlowRun, Thread } from "../plugin/shared/api.ts";
import type { RoutineRun, Session } from "../plugin/shared/types.ts";
import type { PipelineCourse } from "../plugin/shared/pipelines.ts";

type FlowThread = Thread & { routine?: { id: string }; routine_in?: { id: string } };
type View = {
  sessions: FlowThread[];
  routines?: { id: string; kind: string; name: string; thread?: string; running: boolean; runs_as?: string }[];
  machines: { name: string; online: boolean; mine: boolean }[];
};
type Previous = (rid: string, field: "post" | "lid", value: string) => RoutineRun | null;
export function openFlowRuns(v: View, runs: RoutineRun[], session: (id: string) => Session | undefined, previous?: Previous) {
  const active: OpenFlowRun[] = [];
  const allowed = new Map((v.routines || []).map((r) => [r.id, r]));
  const offline = new Set(v.machines.filter((m) => m.mine && !m.online).map((m) => m.name));
  const posts = new Map<string, FlowThread>();
  const starts = new Map<string, FlowThread>();
  for (const s of v.sessions) {
    if (s.mine === false || s.archived || s.hidden) continue;
    const graph = s.pipeline as PipelineCourse;
    if (graph) {
      if (graph.status !== "waiting" && graph.status !== "running") continue;
      const c = graph.run ? graph : session(s.id)?.pipeline;
      if (!c?.run) continue;
      const current = c.visits?.at(-1);
      const n = c.stages?.findIndex((s) => s.stage === c.stage) ?? -1;
      const kind = c.stages?.[n]?.kind;
      const own = c.pipeline?.startsWith("routine:");
      active.push({ source: own ? "routine" : "pipeline", flow: own ? c.pipeline.slice(8) : c.pipeline || c.path || "", id: c.run, post: s.id, at: s.started, name: c.name,
        ...(kind ? { kind } : { agent: current?.agent || s.agent }), needs: c.status === "waiting" || s.effective === "needs", machine: s.machine, offline: offline.has(s.machine),
        ...(n >= 0 && c.stages.length > 1 && { step: { name: c.stages[n].name, n: n + 1, of: c.stages.length, ...(current?.post && { post: current.post }) } }) });
      continue;
    }
    if (s.effective !== "needs" && s.effective !== "working" && s.effective !== "waiting") continue;
    posts.set(s.id, s);
    if (s.launch) starts.set(s.launch, s);
  }

  function add(x: RoutineRun) {
    const r = allowed.get(x.routine);
    if (!r || x.skipped || x.unknown) return;
    if (x.pending && r.kind === "code" && r.running && !("steps" in r && r.steps)) {
      active.push({ source: "routine", flow: r.id, id: x.id, at: x.at, name: r.name });
      return;
    }
    const s = (x.lid && starts.get(x.lid)) || (x.post && posts.get(x.post));
    if (!s || !(x.ok || x.stopped)) return;
    const turn = session(s.id);
    // Only the turn this delivery started. Later messages in a continuing thread don't restart a flow.
    if (!turn || turn.wrote > x.at || turn.turn_over >= x.at || (x.post && (!turn.turn_started || turn.turn_started < x.at))) return;
    active.push({ source: "routine", flow: r.id, id: x.id, at: x.at, name: r.name, post: s.id, agent: s.agent,
      needs: s.effective === "needs", machine: s.machine, offline: offline.has(s.machine), item: x.item?.key });
    posts.delete(s.id);
    starts.delete(s.launch);
  }
  for (let i = runs.length - 1; i >= 0; i--) add(runs[i]);
  // A thread may still need an answer after hundreds of later starts.
  // Don't read history for unrelated sessions or for someone else's flow.
  if (previous) for (const s of posts.values()) {
    const rid = s.routine_in?.id || s.routine?.id;
    if (!rid || !allowed.has(rid)) continue;
    const x = s.routine_in ? previous(rid, "post", s.id) : s.launch && previous(rid, "lid", s.launch);
    if (x) add(x);
  }
  return active.sort((a, b) => Number(b.needs) - Number(a.needs) || b.at.localeCompare(a.at));
}
