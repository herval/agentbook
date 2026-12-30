// The Feed's right column's Coming up (the old page's comingUp), what happens without you, the soonest first: questions
// that go with their default answer at a time, unless you answer first; then the tasks a thread booked for a day and starts
// by itself (tasks.ts's inHand), which the Tasks card beside this leaves out.
import { dayWords } from "../../../plugin/shared/days.ts";
import { agentName, threadLabelled } from "../../lib/agents.ts";
import { clock } from "../../lib/format.ts";
import { scopeHref, taskHref, threadHref } from "../../lib/route.ts";
import { useApp, useThreadRow } from "../../lib/store.ts";
import type { Question, TaskRow } from "../../lib/types.ts";
import { Avatar } from "../../components/Avatar.tsx";
import { inHand } from "../../components/tasks/tasks.ts";

// One of them: its thread's agent and name, what it goes with, and when.
function ComingRow({ q }: { q: Question }) {
  const s = useThreadRow(q.post);
  return (
    <div className="need">
      <Avatar agent={s?.agent || "claude"} size="av--sm" />
      <p>
        <a href={threadHref(q.post)}>
          <b>{threadLabelled(s) || "A thread"}</b>
        </a>{" "}
        goes with “{q.default}” unless you answer
      </p>
      <p className="muted">{clock(q.until)}</p>
    </div>
  );
}

function BookedRow({ t }: { t: TaskRow }) {
  const s = useThreadRow(t.lead);
  return (
    <div className="need">
      <Avatar agent={t.agent || s?.agent || "claude"} size="av--sm" />
      <p>
        <a href={taskHref(t)}>
          <b>{t.text}</b>
        </a>
      </p>
      <p className="muted">
        {dayWords(t.day!)}
        {t.agent ? ` · ${agentName(t.agent)}` : ""}
      </p>
    </div>
  );
}

// The card, when something is coming up.
const BOOKED_SHOWN = 5;
export function ComingUp() {
  const questions = useApp((s) => s.data?.questions);
  const tasks = useApp((s) => s.data?.tasks) as TaskRow[] | undefined;
  const qs = (questions || []).filter((q) => !q.answered && q.until && q.default).sort((a, b) => a.until.localeCompare(b.until));
  const booked = (tasks || []).filter((t) => t.day && inHand(t)).sort((a, b) => a.day!.localeCompare(b.day!) || a.rank - b.rank);
  if (!qs.length && !booked.length) return null;
  return (
    <section className="card rail-card">
      <h3 className="rail-h">Coming up</h3>
      {qs.map((q) => (
        <ComingRow q={q} key={q.id} />
      ))}
      {booked.slice(0, BOOKED_SHOWN).map((t) => (
        <BookedRow t={t} key={t.id} />
      ))}
      {booked.length > BOOKED_SHOWN ? (
        <div className="tasks-foot">
          <a href={scopeHref("tasks")}>and {booked.length - BOOKED_SHOWN} more</a>
        </div>
      ) : null}
    </section>
  );
}
