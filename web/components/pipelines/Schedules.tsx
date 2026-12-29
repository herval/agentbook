// What starts a pipeline by itself: each of the repository's schedules, which its owner turns on for the checkout the page
// is on.
import type { Pipeline, PipelineSchedule } from "../../../plugin/shared/pipelines.ts";
import { dayTime } from "../../lib/format.ts";
import { Icon } from "../Icon.tsx";
import { href, useCommand, type Location } from "./data.ts";
import { title } from "./diagram.ts";
import { FullAccess, type Ready } from "./RunDialog.tsx";
import { whenText } from "./when.ts";

type On = Record<string, PipelineSchedule>;
type Source = { path: string; revision: string };
type Props = { loc: Location; source: Source; refresh: () => void };

const Switch = ({ label, on, off = false, turn }: { label: string; on: boolean; off?: boolean; turn: () => void }) => (
  <label className="switch switch--flush pipe-switch">
    <b>{label}</b>
    <input type="checkbox" role="switch" checked={on} disabled={off} onChange={turn} />
    <span className="track" aria-hidden="true" />
  </label>
);

// One the newest commit has, turned on or off at once, with when it next starts and how that went the last time. `who`:
// who does the steps, none where it can't start.
export function Turn({ loc, source: { path, revision }, refresh, id, schedule: s, label, who }: Props & { id: string; schedule?: PipelineSchedule; label: string; who: Ready["who"] | null }) {
  const { send, busy, error } = useCommand(loc);
  const turn = async () => {
    const change = s ? { action: "unschedule", agent: Object.values(s.agents)[0] } : { action: "schedule", ...who };
    if (await send({ ...change, id, version: 0, path, revision })) refresh();
  };
  const last = s?.last;
  return (
    <>
      <Switch label={label} on={!!s} off={busy || (!s && !who)} turn={() => void turn()} />
      {error && <div role="alert" className="pipe-error">{error}</div>}
      {last?.error && <div className="pipe-error">Didn't start {dayTime(last.at)}. {last.error}</div>}
      {last?.skipped && <div>Skipped {dayTime(last.at)}. The run before was still open.</div>}
      {last?.run && (last.error || last.skipped) && (
        <a className="btn btn--line btn--sm" href={href(loc, { run: last.run })}>
          <Icon name="history" />
          View run
        </a>
      )}
      {s && who && <div>Next {dayTime(s.next)}</div>}
    </>
  );
}

// Those still on that the newest commit hasn't got: a commit can bring one back, so its owner turns it off.
export function Gone({ loc, source, schedules, refresh }: Props & { schedules: On }) {
  const { send, busy, error } = useCommand(loc);
  return (
    <>
      {Object.entries(schedules).map(([id, s]) => (
        <section key={id} className="pipe-schedule">
          <Switch label={whenText(s.crons)} on off={busy} turn={async () => {
            if (await send({ action: "unschedule", id, agent: Object.values(s.agents)[0], version: 0, ...source })) refresh();
          }} />
          <div className="pipe-error">Not in the newest commit.</div>
          {error && <div role="alert" className="pipe-error">{error}</div>}
        </section>
      ))}
    </>
  );
}

// All of them, beside the map of a pipeline that can't be changed here. `ready`: none where it can't run either.
export function Schedules({ pipeline: { automations = [] }, schedules = {}, ready, ...props }: Props & { pipeline: Pipeline; schedules?: On; ready: Ready | null }) {
  const gone = Object.fromEntries(Object.entries(schedules).filter(([id]) => !automations.some((a) => a.id === id)));
  return (
    <div className="pipe-info">
      <h3>Start</h3>
      {automations.map((a) => {
        const words = whenText(a.crons);
        return (
          <section key={a.id} className="pipe-schedule">
            {automations.length > 1 && <h4>{a.name || title(a.id)}</h4>}
            {(ready && !a.needs.length) || schedules[a.id] ? <Turn {...props} id={a.id} schedule={schedules[a.id]} label={words} who={ready && !ready.missing && !a.needs.length ? ready.who : null} /> : <b>{words}</b>}
            {a.needs.length > 0 && <div className="pipe-group">{a.needs.map((n) => <span className="chip" key={n}>{n}</span>)}</div>}
            {a.input && (
              <div>
                <h4>Input</h4>
                <div className="pipe-text">{a.input}</div>
              </div>
            )}
            <code>{a.file}</code>
          </section>
        );
      })}
      {ready && automations.length > 0 && <FullAccess steps={ready.full} />}
      <Gone {...props} schedules={gone} />
    </div>
  );
}
