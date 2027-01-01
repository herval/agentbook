// What a message on a run's thread is of the run (plugin/shared/pipelines.ts's runMessage): whose step handed it over, which
// time that was and where it sent the run, or what you decided. Bubble.tsx draws it by this instead of by its sender.
import type { ReactNode } from "react";
import { runPart } from "../../../plugin/shared/pipelines.ts";
import type { CourseVisit, PipelineCourse } from "../../../plugin/shared/pipelines.ts";
import { ordinal } from "../../lib/agents.ts";
import { threadPageHref } from "../../lib/route.ts";
import type { Message, Thread, ThreadDetail } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { Icon } from "../Icon.tsx";
import { openInTab } from "../thread/SubTabs.tsx";
import { doer, isRun } from "./RunRow.tsx";
import { placed } from "./row.ts";

export const nth = (n: number) => (n > 1 ? `${ordinal(n)} time` : "");
export const stepOf = (c: PipelineCourse, stage: string) => c.stages.find((s) => s.stage === stage);
// Where a visit sent the run back to: a step before it, or itself.
export function backTo(c: PipelineCourse, v: CourseVisit) {
  const to = v.edge == null ? null : stepOf(c, stepOf(c, v.stage)?.to[v.edge]?.stage);
  if (!to) return null;
  return placed(c).joins.some((j) => j.over && j.to === to.stage && j.from.split("/")[0] === v.stage) && c.stages.indexOf(to) <= c.stages.indexOf(stepOf(c, v.stage)) ? to : null;
}
// What you did at an approval, after "You".
export const decided = (c: PipelineCourse, v: CourseVisit, n: number) => {
  const { rejected, to } = v.decisions[n];
  const back = to ? stepOf(c, to) : n === v.decisions.length - 1 ? backTo(c, v) : null;
  return rejected ? "rejected" : back ? `sent back to ${back.name}` : "approved";
};

export interface RunSaid {
  face?: ReactNode;
  who?: string;
  via?: string;
  bad?: boolean;
  more?: ReactNode;
}
export function runSaid(s: Thread | ThreadDetail, m: Message): RunSaid | null {
  const p = isRun(s) ? runPart(m.id) : null;
  if (!p) return null;
  const c = s.pipeline as PipelineCourse;
  if (p.what === "input") return { via: c.automation ? "on a schedule" : "" };
  const v = c.visits[p.visit];
  const step = v && stepOf(c, v.stage);
  if (!step) return null;
  if (p.what === "again") return { via: `retried ${step.name}` };
  if (p.what === "answer") return v.decisions[p.gate] ? { via: decided(c, v, p.gate) } : null;
  const agent = v.agent ?? step.agent;
  const n = c.visits.slice(0, p.visit + 1).filter((x) => x.stage === v.stage).length;
  // Where the step itself sent it: one with an approval has that said there.
  const back = p.what === "step" && !step.gates.length ? backTo(c, v) : null;
  return {
    face: step.kind ? <span className="av av--sm flow-code"><Icon name={step.kind === "code" ? "code" : step.kind === "decide" ? "branch" : "hand"} /></span> : <Avatar agent={agent} size="av--sm" />,
    who: step.name,
    via: [!step.kind && doer(agent), n > 1 && nth(n), p.what === "failed" && "failed"].filter(Boolean).join(" · "),
    bad: p.what === "failed",
    more: (
      <>
        {back && (
          <span className="pw-back">
            <Icon name="undo" />
            Back to {back.name}
          </span>
        )}
        {v.post && (
          <a href={threadPageHref(s.id, v.post)} onClick={(e) => !e.metaKey && !e.ctrlKey && openInTab(s.id, v.post) && e.preventDefault()}>
            Open
          </a>
        )}
      </>
    ),
  };
}
