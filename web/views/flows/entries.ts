// Every flow as the Flows page lists it: agentbook's own, a workspace's, and the jobs of each agent's own scheduler, with
// who does the work, what the flow is for, when it starts, and how it stands. The list (List.tsx) and the runs of them all
// (Runs.tsx) go by these.
import { useEffect, useMemo } from "react";
import type { OpenFlowRun } from "../../../plugin/shared/api.ts";
import type { PipelineList, PipelineRow } from "../../../plugin/shared/pipelines.ts";
import type { FlowResult, RunLine } from "../../../plugin/shared/run-words.ts";
import { whyFailed } from "../../../plugin/shared/run-words.ts";
import { located, pipelineAt, placeFor, useReads } from "../../components/pipelines/data.ts";
import { doerOf } from "../../components/pipelines/who.tsx";
import { whenText } from "../../components/pipelines/when.ts";
import { useRoutineRows } from "../../components/routines/parts.tsx";
import { routineAgent, type RoutineListRow } from "../../components/routines/routines.ts";
import { threadName } from "../../lib/agents.ts";
import { agentOf, useApp } from "../../lib/store.ts";
import { definitionKey, useOpenFlows } from "./open.ts";

export type Starts = "schedule" | "watch" | "demand";
// "next": it starts again, or can be started. "new": its first version waits for your OK, so nothing ran. "never": you
// said no to that version, so nothing will.
export type Stands = "next" | "new" | "never" | "finished" | "paused" | "archived";
export type Entry = {
  key: string; name: string; href: string; when: string; starts: Starts; state: Stands; next?: string | null;
  // The dashboard, workspace or app the flow is for; `workspace`: that one's id.
  place: string; workspace?: string;
  // Who does the steps, by name, and the face of the first agent among them (none for code).
  who: string[]; face?: string; steps: number;
  active?: OpenFlowRun; row?: RoutineListRow; graph?: PipelineRow;
  res?: FlowResult;
};

// A job whose thread isn't here says only when it ran, and how that went.
function ranAt(row: RoutineListRow): FlowResult | undefined {
  const { last, job } = row;
  if (!last) return;
  const bad = last.ok ? null : whyFailed(job?.error || (last.skipped ? "" : row.r?.last?.error), agentOf(row.actor || "")?.name?.split(" ")[0]);
  const line: RunLine = { id: "", at: last.at, ...(last.skipped ? { kind: "skipped" as const, text: row.r?.last?.skipped || "Skipped" } : bad ? { kind: bad.missed ? "missed" as const : "failed" as const, text: bad.text } : { kind: "ran" as const, text: "Completed" }) };
  return { last: line, quiet: 0, runs: 1 };
}
// Once, on a day that's past: a cron with that day and month would come round again in a year.
const over = (row: RoutineListRow) => {
  const s = row.r?.every;
  if (!row.r || !row.last || row.off || (s?.kind !== "cron" && s?.kind !== "at")) return false;
  const [, , day, month] = s.kind === "cron" ? s.expr.split(" ") : [];
  return !row.next || (/^\d+$/.test(day || "") && /^\d+$/.test(month || ""));
};

// `results`: what each one's runs came to (/api/flow-results), read by the list alone.
export function useEntries(list: PipelineList | undefined, { history = false, results = false } = {}) {
  const { rows, gone, reading } = useRoutineRows(history);
  const open = useOpenFlows();
  const pages = useApp((s) => s.data?.pages);
  const { answers, refresh } = useReads<{ flows: Record<string, FlowResult> }>(results ? ["/api/flow-results"] : [], undefined, true);
  const { data, error } = answers[0] || {};
  // A run started or ended.
  const ran = JSON.stringify([rows.map((x) => [x.key, x.last?.at, x.last?.ok, x.r?.last?.error, x.running]), list?.pipelines.map((p) => [p.id, p.last?.id, p.last?.status]), open.map((x) => [x.id, x.needs])]);
  useEffect(() => {
    if (!results || !data) return;
    const t = setTimeout(refresh, 400);
    return () => clearTimeout(t);
  }, [ran]);
  const entries = useMemo(() => {
    const workspaces = list?.workspaces || [];
    const active = new Map<string, OpenFlowRun>();
    for (const x of open) if (!active.has(definitionKey(x))) active.set(definitionKey(x), x);
    const all = [...rows, ...gone].map((row): Entry => {
      const { r, job, key } = row;
      const w = r?.root ? workspaces.find((w) => w.same === w.id && w.checkouts.some((c) => c.root === r.root)) : undefined;
      const page = r?.page || row.links.find((l) => l.kind === "page")?.id;
      const code = r?.steps ? r.steps.every((s) => s.kind === "code") : r?.kind === "code";
      const agents = r?.steps ? r.steps.flatMap((s) => (s.kind === "agent" && s.agent ? [s.agent] : [])) : code ? [] : [row.actor || (r && routineAgent(r)) || ""].filter(Boolean);
      const names = agents.map((a) => threadName({ agent: a }));
      const watch = r?.every?.kind === "watch";
      return {
        key, row, name: row.name, href: row.href, when: row.when, next: row.next, active: active.get(key),
        starts: watch ? "watch" : row.manual ? "demand" : "schedule",
        state: row.archived ? "archived" : r && !r.live_v ? (row.waiting ? "new" : "never") : row.off ? "paused" : over(row) ? "finished" : "next",
        place: pages?.find((p) => p.id === page)?.title || w?.name || (job && row.tag !== names[0] ? row.tag : ""), workspace: w?.id,
        who: [...new Set(code ? ["Code"] : names)], face: agents[0], steps: r?.steps?.length || 1,
        res: (!row.archived || history) && (data?.flows?.[job ? `job:${row.actor}/${job.id}` : key] || (!active.has(key) && !row.running && ranAt(row))) || undefined,
      };
    });
    for (const p of list?.pipelines || []) {
      const key = `pipeline:${p.id}`;
      const w = workspaces.find((w) => w.id === p.workspace);
      const times = [...new Set(p.on.flatMap((s) => s.crons))];
      const loc = w && placeFor(p, located(w, w.checkouts));
      const agents = p.steps.flatMap((s) => {
        const a = loc && s.harness !== "code" && s.harness !== "approval" && doerOf(loc, { harness: s.harness, agent: p.picks?.[loc.source.machine]?.[s.stage] });
        return a ? [a.page] : [];
      });
      all.push({
        key, graph: p, name: p.name, href: pipelineAt(p.id), when: times.length ? whenText(times) : "On demand", next: p.on.map((s) => s.next).filter(Boolean).sort()[0], active: active.get(key),
        starts: times.length ? "schedule" : "demand", state: p.archived ? "archived" : "next", place: w?.name || "", workspace: p.workspace,
        who: [...new Set(agents.length ? agents.map((a) => threadName({ agent: a })) : ["Code"])], face: agents[0], steps: p.steps.length, res: data?.flows?.[key],
      });
    }
    return all;
  }, [list, data, pages, JSON.stringify([rows, gone, open])]);
  return { entries, open, reading, error, refresh, ready: !results || !!data || !!error };
}
