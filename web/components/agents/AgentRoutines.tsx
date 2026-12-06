// An agent's routines: what it does on a schedule. An OpenClaw agent's are its cron jobs, Claude's are its routines on
// claude.ai and the loops its threads run (/loop), Codex's are the ChatGPT app's automations; and any agent's are also
// agentbook's routines it runs. Its profile lists them (its Routines tab, and a card on its About), and each has a page
// with its runs.
import { Fragment, useState } from "react";
import type { ReactNode } from "react";
import { agentName, fromNow, routineWhen } from "../../lib/agents.ts";
import { agentHref } from "../../lib/route.ts";
import type { AgentCron, CronJobs } from "../../lib/types.ts";
import { isRuntimeId, type RuntimeId } from "../../../plugin/shared/runtimes.ts";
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
        Routines <a href={agentHref(a.id, "routines")}>See all</a>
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

// Its Routines tab: in groups (OpenClaw's cron jobs, loops in threads, Claude's routines on claude.ai, Codex's
// automations, and agentbook's it runs), each in order (byRank); one-offs that ran, and OpenClaw's own upkeep, folded
// under them.
export function RoutinesTab({ agent: a, routines, ours }: { agent: AgentRow; routines: CronJobs | null; ours: AgentCron[] }) {
  const [upkeepOpen, setUpkeep] = useState(false);
  const [doneOpen, setDone] = useState(false);
  const id = a.id;
  const list = routines?.routines && [...routines.routines, ...ours];
  const upkeep = (list || []).filter((r) => r.builtin);
  const done = (list || []).filter((r) => !r.builtin && ranOnce(r)).sort(byRank);
  const name = agentName(id);
  // What its routines are, and how one is made, are its runtime's own scheduler's (claude.ai's routines, the ChatGPT
  // app's automations, OpenClaw's cron jobs), so these words go by which runtime it is (shared/runtimes.ts).
  const rt: RuntimeId | null = isRuntimeId(a.kind) ? a.kind : null;
  const groups: [string | null, ReactNode, ReactNode?][] = [
    [null, `What ${name} does on a schedule. Each routine's page has its runs.`],
    [
      "loop",
      "Loops",
      rt === "codex" ? (
        "Prompts the ChatGPT app sends into one thread again and again."
      ) : (
        <>
          Prompts its threads run again and again (<code>/loop</code>), each in its thread, while that thread is awake.
        </>
      ),
    ],
    ["cloud", "On claude.ai", "What Claude runs on a schedule on claude.ai: in Claude Code on the web, or in the Claude app. Each routine's page has its runs."],
    ["codex", "Automations", "What the ChatGPT app's Codex runs on a schedule, while the app is open. Each one's page has its runs."],
    ["agentbook", "On agentbook", `What agentbook asks ${name} to do on a schedule, each run a thread of its own. Each routine's page has its runs and versions.`],
  ];
  const sections = (list || []).length
    ? groups.map(([g, h, note]) => {
        const rows = list.filter((r) => !r.builtin && !ranOnce(r) && (r.group || null) === g).sort(byRank);
        if (!rows.length) return null;
        return (
          <Fragment key={g || "own"}>
            {note !== undefined ? (
              <>
                <p className="sec-h">
                  {h} <span className="muted">{rows.length}</span>
                </p>
                <p className="muted skills-note">{note}</p>
              </>
            ) : (
              <p className="muted skills-note">{h}</p>
            )}
            <ul className="skills">
              {rows.map((r) => (
                <RoutineRow key={r.id} agent={id} routine={r} />
              ))}
            </ul>
          </Fragment>
        );
      })
    : [];
  const none =
    {
      openclaw: (
        <>
          No routines yet. Ask {name} for one in a thread (“every weekday at 8, send me…”), or add one with <code>openclaw cron add</code>.
        </>
      ),
      "claude-code": (
        <>
          No routines yet. Ask {name} for one in a thread: <code>/schedule</code> makes one on claude.ai (“every weekday at 8, review…”), and <code>/loop</code> keeps a thread at something (“/loop 10m check the deploy”).
        </>
      ),
      codex: "No automations yet. Make one in the ChatGPT app's Codex, under Automations.",
    }[rt] || "No routines yet.";
  const error = routines?.error ? (
    <p className="muted rt-err">
      <Icon name="cloud" />
      Couldn't read its routines on claude.ai: {routines.error}
    </p>
  ) : null;
  const any = sections.some(Boolean) || done.length > 0;
  return (
    <div>
      <section className="card box">
        <h3>Routines</h3>
        {!list ? (
          <p className="muted">Loading…</p>
        ) : (
          <>
            {error}
            {any ? sections : <p className="muted">{none}</p>}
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
