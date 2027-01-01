import { useEffect } from "react";
import type { OpenFlowRun } from "../../../plugin/shared/api.ts";
import { flowResultHref, jobHref, threadHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { loadAgentRoutines, routineRows, useRoutineUi } from "../../components/routines/routines.ts";

export const runKey = (x: OpenFlowRun) => [x.source, x.machine || "", x.flow, x.id].join("/");
export const definitionKey = (x: OpenFlowRun) => x.source === "provider" ? x.flow : `${x.source === "pipeline" ? "pipeline" : "rt"}:${x.flow}`;
export function openHref(x: OpenFlowRun) {
  if (x.post) return threadHref(x.post);
  if (x.source === "provider") return jobHref(x.agent, x.item);
  return flowResultHref(x.flow, x.id);
}

export function useOpenFlows() {
  const native = useApp((s) => s.data?.flow_runs);
  const agents = useApp((s) => s.data?.agents);
  const ext = useRoutineUi((s) => s.ext);
  const signature = (agents || []).filter((a) => a.mine !== false && a.routines?.n)
    .map((a) => `${a.id}/${a.routines.running || 0}/${a.routines.last || ""}/${a.offline || ""}`).join(" ");
  useEffect(() => {
    if (signature && ((agents || []).some((a) => a.mine !== false && a.routines?.running) || ext)) void loadAgentRoutines();
  }, [signature]);
  const rows = [...(native || [])];
  for (const x of routineRows([], ext)) {
    const a = agents?.find((a) => a.id === x.actor && a.mine !== false);
    if (!x.job?.running || !a || a.offline || !a.routines?.running || x.job.group === "loop") continue;
    rows.push({ source: "provider", flow: x.key, name: x.name, id: x.job.occurrence || x.job.running, at: x.job.running, item: x.job.id, agent: x.actor, machine: a.machine });
  }
  return rows.filter((x) => !x.offline).sort((a, b) => Number(!!b.needs) - Number(!!a.needs) || b.at.localeCompare(a.at));
}
