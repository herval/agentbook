import { Fragment } from "react";
import type { Pipeline, PipelineAutomation, PipelineSchedule } from "../../../plugin/shared/pipelines.ts";
import { dayTime } from "../../lib/format.ts";
import { Icon } from "../Icon.tsx";
import { href, type Location } from "./data.ts";
import { title } from "./diagram.ts";
import { useCommand, useTeam } from "./Run.tsx";
import { whenText } from "./when.ts";

type On = Record<string, PipelineSchedule>;
type Props = { loc: Location; refresh: () => void };

// What starts the workflow by itself, beside its map: each of the repository's
// schedules, which its owner turns on for the checkout the page is on.
export function Schedules({ pipeline, schedules = {}, ...props }: Props & { pipeline: Pipeline; schedules?: On }) {
  const { automations = [], path, revision } = pipeline;
  const gone = Object.fromEntries(Object.entries(schedules).filter(([id]) => !automations.some((a) => a.id === id)));
  return <div className="pipe-info">
    <h3>Start</h3>
    {automations.map((a) => <Schedule key={a.id} {...props} pipeline={pipeline} automation={a} schedule={schedules[a.id]} named={automations.length > 1} />)}
    <Gone {...props} source={{ path, revision }} schedules={gone} />
  </div>;
}

// Those still on that the newest commit hasn't got: a commit can bring one back, so its owner turns it off.
export function Gone({ loc, source, schedules, refresh }: Props & { source: { path: string; revision: string }; schedules: On }) {
  const { send, busy, error } = useCommand(loc);
  return <>{Object.entries(schedules).map(([id, s]) => <section key={id} className="pipe-schedule">
    <Turn words={whenText(s.crons)} on busy={busy} turn={async () => {
      if (await send({ action: "unschedule", id, agent: Object.values(s.agents)[0], version: 0, ...source })) refresh();
    }} />
    <div className="pipe-error">Not in the newest commit.</div>
    {error && <div role="alert" className="pipe-error">{error}</div>}
  </section>)}</>;
}

function Turn({ words, on, busy, turn }: { words: string; on: boolean; busy: boolean; turn: () => Promise<void> }) {
  return <label className="switch switch--flush pipe-switch">
    <b>{words}</b>
    <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={() => void turn()} />
    <span className="track" aria-hidden="true" />
  </label>;
}

function Schedule({ loc, pipeline: p, automation: a, schedule: s, named, refresh }: Props & { pipeline: Pipeline; automation: PipelineAutomation; schedule?: PipelineSchedule; named: boolean }) {
  const { send, busy, error } = useCommand(loc);
  const { team, called, missing, args, reads, picks } = useTeam(loc, p);
  const words = whenText(a.crons);
  const runs = !p.problems.length && !p.needs.length && !a.needs.length;
  async function turn() {
    const change = s ? { action: "unschedule", agent: Object.values(s.agents)[0] } : { action: "schedule", ...args };
    if (await send({ ...change, id: a.id, version: 0, path: p.path, revision: p.revision })) refresh();
  }
  const nameOf = (id: string) => loc.source.agents.find((x) => x.id === id)?.name || id;
  return <section className="pipe-schedule">
    {named && <h4>{a.name || title(a.id)}</h4>}
    {runs || s ? <Turn words={words} on={!!s} busy={busy || (!s && !!missing)} turn={turn} /> : <b>{words}</b>}
    {a.needs.length > 0 && <div className="pipe-group">{a.needs.map((n) => <span className="chip" key={n}>{n}</span>)}</div>}
    {error && <div role="alert" className="pipe-error">{error}</div>}
    {s?.last?.error && <div className="pipe-error">Didn't start {dayTime(s.last.at)}. {s.last.error}</div>}
    {s?.last?.skipped && <div>Skipped {dayTime(s.last.at)}. The run before was still open.</div>}
    {s?.last?.run && (s.last.error || s.last.skipped) && <a className="btn btn--line btn--sm" href={href(loc, { run: s.last.run })}><Icon name="history" />View run</a>}
    {s ? runs && <dl className="pipe-pairs">
      <dt>Next run</dt><dd>{dayTime(s.next)}</dd>
      {team.map((w) => w.agents.length > 1 && s.agents[w.id] && <Fragment key={w.id}><dt>{called(w.id)}</dt><dd>{nameOf(s.agents[w.id])}</dd></Fragment>)}
    </dl> : runs && !missing && <>
      {picks}
      <div className="pipe-caution">Starts the newest commit unattended. {reads}</div>
    </>}
    {a.input && <div><h4>Input</h4><div className="pipe-text">{a.input}</div></div>}
    <code>{a.file}</code>
  </section>;
}
