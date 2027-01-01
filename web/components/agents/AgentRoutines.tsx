// An agent's routines: what it does on a schedule. An OpenClaw agent's are its cron jobs, Claude's are its routines on
// claude.ai and the loops its threads run (/loop), Codex's are the ChatGPT app's automations; and any agent's are also
// agentbook's routines it runs. The Flows tab and About card list them, and each has a page
// with its runs.
import { Fragment, useState } from "react";
import { fromNow, routineWhen } from "../../lib/agents.ts";
import { agentHref } from "../../lib/route.ts";
import type { AgentCron, CronJobs } from "../../lib/types.ts";
import { Icon } from "../Icon.tsx";
import { RoutineRow } from "../RoutineRow.tsx";
import { ranOnce, routineLink } from "../routines/routines.ts";
import type { AgentRow } from "./types.ts";

// The order its routines go in: running, waiting for your OK, failing, then what's on by its next run, then what's
// paused and one-offs that ran, the latest first.
const rank = (r: AgentCron) => (r.running ? 0 : r.waiting ? 1 : r.enabled && r.status === "error" ? 2 : r.enabled ? 3 : ranOnce(r) ? 5 : 4);
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0); // not localeCompare, which puts "~" before digits
const byRank = (x: AgentCron, y: AgentCron) => rank(x) - rank(y) || (x.enabled ? cmp(x.next || "~", y.next || "~") : cmp(y.last || "", x.last || ""));
// Its dot: running, waiting for your OK, paused, how its last run went (a skipped one isn't green), or not run yet.
const dotOf = (r: AgentCron) => (r.running ? "run" : r.waiting ? "wait" : !r.enabled ? "off" : r.status === "error" ? "error" : r.status === "ok" || (!r.status && r.group === "loop") ? "ok" : "none");

// `ours`: agentbook's routines it runs (agentbookRoutinesOf).
export function RoutinesCard({ agent: a, routines, ours }: { agent: AgentRow; routines: CronJobs | null; ours: AgentCron[] }) {
  const list = [...(routines?.routines || []).filter((r) => !r.builtin), ...ours].filter((r) => !ranOnce(r));
  const shown = [...list].sort(byRank).slice(0, 4);
  return (
    <section className="card box">
      <h3>
        Flows <a href={agentHref(a.id, "routines")}>See all</a>
      </h3>
      {shown.length ? (
        <ul className="rt-mini">
          {shown.map((r) => (
            <li key={`${r.group || ""}:${r.id}`}>
              <a href={routineLink(a.id, r)}>
                <span className={`rt-dot rt-dot--${dotOf(r)}`} />
                <span>
                  <b title={r.name}>{r.name}</b>
                  <small>{r.waiting ? "Needs your OK" : r.enabled ? routineWhen(r) : "Paused"}</small>
                </span>
              </a>
            </li>
          ))}
        </ul>
      ) : (
        a.routines?.next && <p className="muted">Next run {fromNow(a.routines.next)}.</p>
      )}
      {list.length > shown.length && <p className="muted rt-more">and {list.length - shown.length} more</p>}
    </section>
  );
}

// Its Flows tab: in groups (OpenClaw's cron jobs, loops in threads, Claude's routines on claude.ai, Codex's
// automations, and agentbook's it runs), each in order (byRank); one-offs that ran, and OpenClaw's own upkeep, folded
// under them.
export function RoutinesTab({ agent: a, routines, ours }: { agent: AgentRow; routines: CronJobs | null; ours: AgentCron[] }) {
  const [upkeepOpen, setUpkeep] = useState(false);
  const [doneOpen, setDone] = useState(false);
  const id = a.id;
  const list = routines?.routines && [...routines.routines, ...ours];
  const upkeep = (list || []).filter((r) => r.builtin);
  const done = (list || []).filter((r) => !r.builtin && ranOnce(r)).sort(byRank);
  const groups = [
    [null, a.kind === "openclaw" ? "OpenClaw" : "Scheduled"],
    ["loop", "Loops"],
    ["cowork", "Claude Desktop"],
    ["cloud", "claude.ai"],
    ["codex", "Codex"],
    ["agentbook", "agentbook"],
  ] as const;
  const sections = groups.map(([group, title]) => {
    const rows = (list || []).filter((r) =>
      !r.builtin && !ranOnce(r) && (r.place?.cowork ? "cowork" : r.group || null) === group,
    ).sort(byRank);
    if (!rows.length) return null;
    return (
      <Fragment key={group || "own"}>
        <p className="sec-h">{title} <span className="muted">{rows.length}</span></p>
        <ul className="skills">
          {rows.map((r) => <RoutineRow key={r.id} agent={id} routine={r} />)}
        </ul>
      </Fragment>
    );
  });
  const error = routines?.error ? (
    <p className="muted rt-err">
      <Icon name="cloud" />
      Couldn't load flows. {routines.error}
    </p>
  ) : null;
  const any = sections.some(Boolean) || done.length > 0;
  return (
    <div>
      <section className="card box">
        <h3>Flows</h3>
        {!list ? (
          <p className="muted">Loading…</p>
        ) : (
          <>
            {error}
            {any ? sections : !error && <p className="muted">No flows yet.</p>}
          </>
        )}
        {done.length > 0 && (
          <>
            <button className="rt-upkeep" type="button" aria-expanded={doneOpen} onClick={() => setDone(!doneOpen)}>
              <Icon name="caret" />
              One-offs that ran<span className="muted">{done.length}</span>
            </button>
            {doneOpen && (
              <ul className="skills">
                {done.map((r) => (
                  <RoutineRow key={r.id} agent={id} routine={r} />
                ))}
              </ul>
            )}
          </>
        )}
        {upkeep.length > 0 && (
          <>
            <button className="rt-upkeep" type="button" aria-expanded={upkeepOpen} onClick={() => setUpkeep(!upkeepOpen)}>
              <Icon name="caret" />
              OpenClaw's own upkeep<span className="muted">{upkeep.length}</span>
            </button>
            {upkeepOpen && (
              <ul className="skills">
                {upkeep.map((r) => (
                  <RoutineRow key={r.id} agent={id} routine={r} />
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </div>
  );
}
