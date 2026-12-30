// The Tasks page's box for a new task, on top of the list and the board alike: the feed's composer, for a task, and
// N gets you there. Its first line is the task's title, the rest its body (Shift+Enter for a new line). Under it, the
// composer's chips (picks.tsx): who it's for and how that one starts, in which workspace, and where it's put (your
// Tasks, a page of yours, or a group). Add task (or Enter) puts it on top of your list, and the box is ready for the
// next, with the same picks. On Tasks narrowed to a page or a group it starts out going there, and to a workspace or an
// agent, as theirs.
import { useState } from "react";
import { getDraft } from "../../lib/hooks.ts";
import type { Scope } from "../../lib/types.ts";
import { MsgBox } from "../MsgBox.tsx";
import { putIn, startPicks, useTaskChips } from "./picks.tsx";
import { addTask, groupById, oneOf, pageById, taskGroups, taskSays } from "./tasks.ts";

// The new task's box. `scope`: what the bar narrows Tasks to.
export function TaskComposer({ scope }: { scope: Scope }) {
  const [sending, setSending] = useState(false);
  const page = pageById(oneOf(scope, "page"))?.id;
  const group = taskGroups().find((g) => g.id === oneOf(scope, "group"))?.id;
  const picks = useTaskChips("task-compose", startPicks({ agent: oneOf(scope, "agent"), ws: oneOf(scope, "workspace"), where: page || (group ? `group:${group}` : "") }));
  const at = putIn(picks?.now.where);
  // Its first line is the task's title, the rest its body (the server splits them). It goes on top, and the box is
  // empty for the next one, with the same picks but its day. If it didn't go, what was in it comes back.
  const send = async (raw: string) => {
    const text = (raw ?? getDraft("task-compose")).trim();
    if (!text || sending) return;
    setSending(true);
    try {
      await addTask("task-compose", { text, ...at, ...taskSays(picks?.now || {}) });
    } finally {
      setSending(false);
    }
  };
  const into = pageById(at.page)?.title ? `on ${pageById(at.page).title}` : groupById(at.group) ? `in ${groupById(at.group).name}` : "";
  return (
    <section className="card compose compose--task-new">
      <form onSubmit={(e) => (e.preventDefault(), void send(getDraft("task-compose")))}>
        <div className="compose-row">
          <div className="text-box">
            <MsgBox presets onPreset={picks?.onPreset} draft="task-compose" placeholder={into ? `What needs doing ${into}?` : "What needs doing? The first line is the title…"} label="Task" onSend={(t) => void send(t)} />
          </div>
        </div>
        <div className="compose-bar">
          <div className="compose-opts">{picks?.chips}</div>
          <button className="btn btn--dark" type="submit" disabled={sending}>
            Add task
          </button>
        </div>
      </form>
    </section>
  );
}
