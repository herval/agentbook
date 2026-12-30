// A lead's plan (plugin/shared/goals.ts), on the question whose OK lets it go: what each step is for, and who takes it,
// a new thread with that agent or a thread that's there.
import { agentOf, threadRow } from "../../lib/store.ts";
import type { Question } from "../../lib/types.ts";
import { Avatar } from "../Avatar.tsx";
import { threadName } from "../../lib/agents.ts";

export const PlanSteps = ({ steps }: { steps: NonNullable<Question["goal_steps"]> }) => (
  <ol className="ask-steps">
    {steps.map((s) => {
      const t = s.post ? threadRow(s.post) : null;
      return (
        <li key={s.n} value={s.n}>
          <b>{s.title}</b>
          <span>
            <Avatar agent={s.agent} size="av--xs" />
            {s.post ? `Message ${t ? threadName(t) : "a thread"}` : agentOf(s.agent).name}
          </span>
        </li>
      );
    })}
  </ol>
);
