// The task a card of To do opens (Board.tsx), over the board, as a card's thread does (BoardThread.tsx): what the task's
// page has, without leaving the board. It's in the address (#/?open=task:<id>), so Back shuts it and a reload brings it
// back. A thread's link in it opens that thread here in its place. Deleted, or left, it shuts.
import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { taskHref } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import { Icon } from "../../components/Icon.tsx";
import { taskById } from "../../components/tasks/tasks.ts";
import { TaskView } from "../tasks/TaskPage.tsx";
import { useModalKeys } from "./BoardThread.tsx";

export function BoardTask({ id, close }: { id: string; close: () => void }) {
  useApp((s) => s.data);
  const box = useRef<HTMLElement>(null);
  useModalKeys(box, close, '[data-draft^="task:"]');
  const there = !!taskById(id);
  const was = useRef(there);
  useEffect(() => {
    if (was.current && !there) close();
    was.current = there;
  }, [there, close]);
  return createPortal(
    <div className="bmodal-scrim" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <section className="bmodal bmodal--task" role="dialog" aria-modal="true" aria-label={taskById(id)?.text || "Task"} tabIndex={-1} ref={box} data-board-task={id}>
        <header className="bmodal-h">
          <h2>Task</h2>
          <a className="icon-btn" href={taskHref(id)} title="Open page" aria-label="Open page">
            <Icon name="maximize" />
          </a>
          <button className="icon-btn" type="button" title="Close" aria-label="Close" onClick={close}>
            <Icon name="x" />
          </button>
        </header>
        <div className="bmodal-in">
          <TaskView id={id} over />
        </div>
      </section>
    </div>,
    document.body,
  );
}
