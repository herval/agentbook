// The Tasks card in the feed's right column (and a workspace's page, `own`). A feed narrowed to workspaces shows
// their tasks, and the ones that aren't in any; narrowed to pages, the ones on them, or from their threads, as Tasks
// does; a workspace's page (`own`), just its own. The feed's leaves out what a thread with a goal booked and starts itself:
// that's under Coming up, beside this.
import { useEffect, useRef } from "react";
import { useDraft } from "../lib/hooks.ts";
import { connectorsHref, NO_SCOPE, scopeHref, useRoute } from "../lib/route.ts";
import { useApp } from "../lib/store.ts";
import type { TaskRow } from "../lib/types.ts";
import { dropBoxPicks } from "./bar/compose.ts";
import { Icon } from "./Icon.tsx";
import { BrandMark, closeForm, goConnect, taskConnectorsOf } from "./tasks/connectors.tsx";
import { putIn, startPicks, useTaskChips } from "./tasks/picks.tsx";
import { TaskRowItem } from "./tasks/TaskRow.tsx";
import { SharedTaskItem } from "./tasks/SharedTask.tsx";
import { addTask, doneTasks, inHand, oneOf, openTasks, pageById, SCOPED, setUi, taskGroups, tasksLens, taskSays, theirTasks, useTasksUi } from "./tasks/tasks.ts";
import { NewCount } from "./people/SharedAsk.tsx";
import { sharedAsks } from "../lib/shared.ts";

const TASKS_SHOWN = 8;

// The box for a new task opens from the + and sits on top of the list. It stays while it holds something you
// haven't added. On a feed picked to a workspace, the task starts out as that workspace's; picked to a page, it
// goes on that page, and to a group, in that group, so it stays in view. Esc, or Enter with nothing in it, closes
// it; a click away from it, empty, does too.
export function TaskAdd({ page, ws, agent, group }: { page: { id: string } | null; ws: string | null; agent: string | null; group: string | null }) {
  const [text, setText] = useDraft("task-new");
  const picks = useTaskChips("task-new", startPicks({ agent, ws, where: page?.id || (group ? `group:${group}` : "") }), { holdsFocus: true });
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const away = (e: MouseEvent) => {
      // By the click's path: a row picked in its menus is off the page by now. The dialog a workspace is added in is
      // over the page, and still the box's.
      const here = e.composedPath().some((x) => x instanceof Element && x.matches(".task-add, [data-task-new], .modal--add"));
      if (!useTasksUi.getState().taskNew || input.current?.value || here) return;
      setUi({ taskNew: false });
    };
    document.addEventListener("click", away);
    return () => document.removeEventListener("click", away);
  }, []);
  const submit = async () => {
    const t = text.trim();
    if (!t) {
      setUi({ taskNew: false });
      return input.current?.blur();
    }
    // On a feed narrowed to a page and a group, it's in both, unless you put it somewhere.
    await addTask("task-new", { text: t, ...(picks?.placed ? putIn(picks.now.where) : { page: page?.id || null, group }), ...taskSays(picks?.now || {}) });
  };
  return (
    <form className="task-add" onSubmit={(e) => (e.preventDefault(), void submit())}>
      <span className="tick-box" aria-hidden="true" />
      <input
        ref={input}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          setText("");
          setUi({ taskNew: false });
          e.currentTarget.blur();
        }}
        placeholder="New task"
        maxLength={500}
        aria-label="New task"
        autoComplete="off"
      />
      <div className="task-for">{picks?.chips}</div>
    </form>
  );
}

// Inline quick-add + connector buttons shown in the unfiltered Feed rail when there are no open tasks.
function TasksRailEmpty({ ws, agent, hasLinear, hasGithub }: { ws: string | null; agent: string | null; hasLinear: boolean; hasGithub: boolean }) {
  const [text, setText] = useDraft("task-new");
  const submit = async () => {
    const t = text.trim();
    if (!t) return;
    await addTask("task-new", { text: t, page: null, group: null, workspace: ws || null, agent: agent || null });
  };
  const showConnect = !hasLinear || !hasGithub;
  return (
    <div className="tasks-rail-empty">
      <form className="tasks-rail-add" onSubmit={(e) => (e.preventDefault(), void submit())}>
        <span className="tick-box" aria-hidden="true" />
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            setText("");
            e.currentTarget.blur();
          }}
          placeholder="Add a task for you or an agent…"
          maxLength={500}
          aria-label="New task"
          autoComplete="off"
        />
      </form>
      {showConnect ? (
        <>
          <div className="tasks-rail-sep">or sync issues</div>
          <div className={`tasks-rail-pills${!hasLinear && !hasGithub ? "" : " tasks-rail-pills--one"}`}>
            {!hasLinear ? (
              <button className="tasks-rail-pill" type="button" onClick={() => goConnect("linear")}>
                <BrandMark kind="linear" />
                Linear
              </button>
            ) : null}
            {!hasGithub ? (
              <button className="tasks-rail-pill" type="button" onClick={() => goConnect("github")}>
                <BrandMark kind="github" />
                GitHub
              </button>
            ) : null}
          </div>
          <div className="tasks-rail-foot">
            <span>Closes on tick</span>
            <a href={connectorsHref()} onClick={() => closeForm()}>
              All connectors →
            </a>
          </div>
        </>
      ) : (
        <div className="tasks-rail-foot">
          <span>All caught up</span>
          <a href={connectorsHref()} onClick={() => closeForm()}>
            Connectors →
          </a>
        </div>
      )}
    </div>
  );
}

export function TasksCard({ own = null }: { own?: string | null }) {
  const data = useApp((s) => s.data);
  useApp((s) => s.rows);
  const route = useRoute();
  const ui = useTasksUi();
  const [draft] = useDraft("task-new");
  const scoped = !!SCOPED[route.name];
  const scope = scoped ? route.scope || NO_SCOPE : NO_SCOPE;
  const ws = own ? [own] : scope.workspace;
  const pages = own ? [] : scope.page;
  const groups = own ? [] : scope.group;
  const inWs = (t: TaskRow) => !ws.length || (!own && !t.workspace) || ws.includes(t.workspace);
  const onPages = (t: TaskRow) => (!pages.length || tasksLens.of.page(t).some((p) => pages.includes(p))) && (!groups.length || tasksLens.of.group(t).some((x) => groups.includes(x)));
  const shown = (t: TaskRow) => inWs(t) && onPages(t);
  const all = own ? `#/tasks?workspace=${encodeURIComponent(own)}` : scopeHref("tasks");
  const mine = openTasks();
  const rows = mine.filter((t) => shown(t) && (own || !inHand(t)));
  // The ones of contacts you're on, after yours.
  const theirs = own ? [] : theirTasks("todo", scope);
  const elsewhere = own ? 0 : mine.filter((t) => !t.done && !shown(t)).length;
  const today = doneTasks().filter((t) => new Date(t.done_at).toDateString() === new Date().toDateString() && (!own || inWs(t)) && onPages(t));
  const away = groups.length ? (ws.length || pages.length ? "elsewhere" : "not in this group") : !pages.length ? "in other workspaces" : ws.length ? "elsewhere" : pages.length > 1 ? "not on these pages" : "not on this page";
  const adding = ui.taskNew || !!draft;
  // A new one goes where the feed is narrowed to: its page, its group, its workspace (or this workspace's own).
  const addPage = scoped && oneOf(scope, "page") ? pageById(oneOf(scope, "page")) : null;
  const addGroup = taskGroups().find((g) => scoped && g.id === oneOf(scope, "group"))?.id || null;
  const addWs = route.name === "workspace" ? route.id : scoped ? oneOf(scope, "workspace") : null;
  const addAgent = scoped ? oneOf(scope, "agent") : null;
  const unfilteredEmpty = !rows.length && !theirs.length && !own && !groups.length && !pages.length && !elsewhere;
  const activeConns = taskConnectorsOf(data?.connectors);
  const hasLinear = activeConns.some((c) => c.kind === "linear");
  const hasGithub = activeConns.some((c) => c.kind === "github");
  // The + opens the box for a new task, or closes it when it's empty.
  const plus = () => {
    const was = adding;
    const on = !(was && !draft);
    if (on && !was) dropBoxPicks("task-new");
    setUi({ taskNew: on });
  };
  return (
    <section className="card rail-card tasks" id="tasks">
      <h3 className="rail-h">
        <a className="rail-t" href={all}>
          Tasks
          <NewCount n={own ? 0 : sharedAsks(data, "tasks").length} />
        </a>
        <span className="rail-acts">
          <a href={all}>See all</a>
          {unfilteredEmpty && !ui.taskNew ? null : (
            <button className="icon-btn" type="button" data-task-new aria-label="New task" title="New task" onClick={plus}>
              <Icon name="plus" />
            </button>
          )}
        </span>
      </h3>
      {unfilteredEmpty && !ui.taskNew ? (
        <TasksRailEmpty ws={addWs} agent={addAgent} hasLinear={hasLinear} hasGithub={hasGithub} />
      ) : (
        <>
          {adding ? <TaskAdd page={addPage} ws={addWs} agent={addAgent} group={addGroup} /> : null}
          {rows.length || theirs.length ? (
            <ul className="task-list">
              {rows.slice(0, TASKS_SHOWN).map((t) => (
                <TaskRowItem key={t.id} t={t} chip={ws.length !== 1} short on={pages.length === 1 ? pages[0] : null} />
              ))}
              {theirs.slice(0, Math.max(0, TASKS_SHOWN - rows.length)).map((x) => (
                <SharedTaskItem key={`${x.by}/${x.id}`} x={x} />
              ))}
            </ul>
          ) : adding ? null : (
            <p className="muted rail-empty">{own ? "No tasks in it." : groups.length ? "No tasks in this group." : pages.length ? `No tasks on ${pages.length > 1 ? "these pages" : "this page"}.` : "Nothing on your list."}</p>
          )}
        </>
      )}
      {rows.length + theirs.length > TASKS_SHOWN || elsewhere || today.length ? (
        <div className="tasks-foot">
          {rows.length + theirs.length > TASKS_SHOWN ? <a href={all}>and {rows.length + theirs.length - TASKS_SHOWN} more</a> : null}
          {elsewhere ? (
            <a href={scopeHref("tasks", NO_SCOPE)}>
              {elsewhere} {away}
            </a>
          ) : null}
          {today.length ? (
            <button type="button" aria-expanded={ui.tasksDone} onClick={() => setUi({ tasksDone: !ui.tasksDone })}>
              {today.length} done today
            </button>
          ) : null}
        </div>
      ) : null}
      {ui.tasksDone && today.length ? (
        <ul className="task-list task-list--done">
          {today.map((t) => (
            <TaskRowItem key={t.id} t={t} short list={false} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
