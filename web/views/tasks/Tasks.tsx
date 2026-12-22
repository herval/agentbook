// #/tasks: your list, or a board of it, as the filter bar narrows them. A status picked (in the bar, or in the
// address) shows the list, at that status: the board is all of them, side by side, and takes the right column's
// room.
import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { useDismiss, usePref } from "../../lib/hooks.ts";
import { connectorsHref, go, NO_SCOPE, scopeHref, useRoute } from "../../lib/route.ts";
import { useApp } from "../../lib/store.ts";
import type { Scope } from "../../lib/types.ts";
import { Icon } from "../../components/Icon.tsx";
import { ScopeBar } from "../../components/ScopeBar.tsx";
import { Shell } from "../../components/Shell.tsx";
import { TasksBoard } from "../../components/tasks/Board.tsx";
import { ComingUp } from "../../components/tasks/ComingUp.tsx";
import { BrandMark, closeForm, goConnect, taskConnectorsOf } from "../../components/tasks/connectors.tsx";
import { ConnectorsCard } from "../../components/tasks/ConnectorsCard.tsx";
import { TaskComposer } from "../../components/tasks/TaskComposer.tsx";
import { TaskLine } from "../../components/tasks/TaskRow.tsx";
import { SharedTaskLine } from "../../components/tasks/SharedTask.tsx";
import { doneTasks, forgetTicked, inScope, openTasks, scopeSet, setUi, tasksLens, theirTasks, useTasksUi } from "../../components/tasks/tasks.ts";
import { SharedAsks } from "../../components/people/SharedAsk.tsx";
import { sharedAsks } from "../../lib/shared.ts";

function focusTaskComposer() {
  const el = document.querySelector<HTMLElement>(".compose--task-new [contenteditable], .compose--task-new textarea");
  el?.focus();
  el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

// List or Board, a menu at the bar's end. The board is every status side by side, so switching drops the status
// picked; its older done ones go to the list, at Done. Picking the one it shows from the menu keeps the status.
function TasksViewMenu({ on, set, scope }: { on: string; set: (v: string) => void; scope: Scope }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useDismiss<HTMLDivElement>(open, close);
  const views = [
    ["list", "steps", "List"],
    ["board", "board", "Board"],
  ] as const;
  const [, ico, label] = views.find(([k]) => k === on) || views[0];
  const pick = (k: string) => {
    setOpen(false);
    if (k === on) return;
    set(k);
    go(scopeHref("tasks", scope, null));
  };
  return (
    <div className="fb-f fb-show" ref={ref}>
      <button className="fb-opt" type="button" aria-haspopup="menu" aria-expanded={open} aria-label={`Show as ${label}`} title={`${label}: show your tasks as a list or a board`} onClick={() => setOpen(!open)}>
        <Icon name={ico} />
      </button>
      {open ? (
        <div className="fb-menu" role="menu" aria-label="Show as">
          <div className="fb-list">
            {views.map(([k, i, l]) => (
              <button key={k} className={`fb-row fb-row--one${on === k ? " is-on" : ""}`} type="button" role="menuitemradio" aria-checked={on === k} onClick={() => pick(k)}>
                <span className="fb-mark">
                  <Icon name={i} />
                </span>
                <span className="fb-nm">{l}</span>
                <span className="fb-on">{on === k ? <Icon name="check" /> : null}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// The list: the open ones in your order, then the ones of contacts you're on, then the done ones, folded away unless the
// bar asks for them. `head`: the filters, as the card's first row.
function TasksList({ scope, f, head }: { scope: Scope; f: string; head: (empty: boolean) => ReactNode }) {
  const data = useApp((s) => s.data);
  useApp((s) => s.rows);
  const pageDone = useTasksUi((s) => s.tasksPageDone);
  useTasksUi((s) => s.justDone);
  const shown = (t) => inScope(tasksLens.of, t, scope) && tasksLens.is(t, f);
  const allOpen = openTasks();
  const allDone = doneTasks();
  const rows = f === "done" ? [] : allOpen.filter(shown);
  const done = ["all", "done"].includes(f) ? allDone.filter(shown) : [];
  const theirs = f === "done" ? [] : theirTasks(f === "with" ? f : "todo", scope);
  const theirDone = ["all", "done"].includes(f) ? theirTasks("done", scope) : [];
  const doneN = done.length + theirDone.length;
  const narrowed = f !== "all" || scopeSet(scope);
  const none = !allOpen.length && !allDone.length && !theirTasks().length;
  // Only invites so far (above this): they're enough.
  if (none && !narrowed && sharedAsks(data, "tasks").length) return null;
  const activeConns = taskConnectorsOf(data?.connectors);
  const hasLinear = activeConns.some((c) => c.kind === "linear");
  const hasGithub = activeConns.some((c) => c.kind === "github");
  const emptyPrompt =
    !hasLinear && !hasGithub
      ? "Add something above to queue work for yourself or an agent, or connect Linear and GitHub so your assigned issues sync in automatically."
      : !hasLinear || !hasGithub
        ? "Add something above to queue work for yourself or an agent, or connect another issue tracker so assigned work syncs in automatically."
        : "Add something above to queue work for yourself or an agent; synced issues from your connected tools appear here too.";
  const empty =
    narrowed && doneN ? null : narrowed ? (
      <p className="muted tasks-empty">
        No tasks match.{" "}
        <button className="link-btn" type="button" onClick={() => go(scopeHref("tasks"))}>
          Clear the filters
        </button>
      </p>
    ) : (
      <div className="tasks-empty-box">
        <div className="tasks-empty-mark">
          <Icon name="tasks" />
        </div>
        <h2>{doneN ? "All caught up" : "No tasks yet"}</h2>
        <p>{emptyPrompt}</p>
        <div className="tasks-empty-acts">
          <button className="btn btn--dark" type="button" onClick={focusTaskComposer}>
            <Icon name="plus" />
            Create a task
            <kbd className="tasks-empty-kbd">N</kbd>
          </button>
          {!hasLinear ? (
            <button className="btn btn--line" type="button" onClick={() => goConnect("linear")}>
              <BrandMark kind="linear" />
              Connect Linear
            </button>
          ) : null}
          {!hasGithub ? (
            <button className="btn btn--line" type="button" onClick={() => goConnect("github")}>
              <BrandMark kind="github" />
              Connect GitHub
            </button>
          ) : null}
          {hasLinear && hasGithub ? (
            <a className="btn btn--line" href={connectorsHref()} onClick={() => closeForm()}>
              <Icon name="plug" />
              Manage connectors
            </a>
          ) : null}
        </div>
      </div>
    );
  const doneShown = f === "done" || pageDone;
  return (
    <section className="card tasks tasks--page">
      {head(none)}
      {rows.length || theirs.length ? (
        <ul className="task-list task-list--lines">
          {rows.map((t) => (
            <TaskLine key={t.id} t={t} scope={scope} />
          ))}
          {theirs.map((x) => (
            <SharedTaskLine key={`${x.by}/${x.id}`} x={x} />
          ))}
        </ul>
      ) : (
        empty
      )}
      {f === "all" && doneN ? (
        <div className="tasks-foot">
          <button type="button" aria-expanded={pageDone} onClick={() => setUi({ tasksPageDone: !pageDone })}>
            {doneN} done
            <Icon name="down" />
          </button>
        </div>
      ) : null}
      {doneShown && doneN ? (
        <ul className="task-list task-list--lines task-list--done">
          {done.map((t) => (
            <TaskLine key={t.id} t={t} scope={scope} list={false} />
          ))}
          {theirDone.map((x) => (
            <SharedTaskLine key={`${x.by}/${x.id}`} x={x} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}

export function Tasks() {
  const route = useRoute();
  const data = useApp((s) => s.data);
  const [view, setView] = usePref("tasksView", "list");
  const scope = route.scope || NO_SCOPE;
  const f = tasksLens.keys.includes(route.status) ? route.status : "all";
  const board = view === "board" && f === "all" && !route.status;
  // What you ticked here goes to Done once you leave.
  useEffect(() => forgetTicked, []);
  // Pressing N outside a text field jumps straight to the new-task composer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.toLowerCase() !== "n") return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable]")) return;
      e.preventDefault();
      focusTaskComposer();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  const head = (bare: boolean, empty = false) => (
    <ScopeBar
      name="tasks"
      title="Tasks"
      h1
      bare={bare}
      sticky
      empty={empty}
      acts={
        <>
          <a className="icon-btn" href={connectorsHref()} onClick={() => closeForm()} title="Connectors: where tasks come in from" aria-label="Connectors">
            <Icon name="plug" />
          </a>
          <TasksViewMenu on={board ? "board" : "list"} set={setView} scope={scope} />
        </>
      }
    />
  );
  return (
    <Shell className={`shell tasks-shell${board ? " is-board" : ""}`} right={
        <>
          <ComingUp />
          <ConnectorsCard />
        </>
      }
      wideRight
    >
      <TaskComposer scope={scope} />
      <SharedAsks list={sharedAsks(data, "tasks")} />
      {board ? (
        <>
          {head(true)}
          <TasksBoard scope={scope} setView={setView} />
        </>
      ) : (
        <TasksList scope={scope} f={f} head={(empty) => head(false, empty)} />
      )}
    </Shell>
  );
}
