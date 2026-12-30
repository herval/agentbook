// What starts a pipeline by itself: its schedules, which its owner turns on for a checkout. The machine there keeps the
// version they signed as they did, and starts that one, until they sign another.
import type { PipelineWhole } from "../../../plugin/shared/pipelines.ts";
import { post } from "../../lib/api.ts";
import { dayTime } from "../../lib/format.ts";
import { toast } from "../../lib/toast.ts";
import { Icon } from "../Icon.tsx";
import { address, cantRun, endpoint, href, isAt, located, runId, useCommand, type Location } from "./data.ts";
import { readyRow } from "./RunDialog.tsx";
import { whenText } from "./when.ts";

export type Kept = PipelineWhole["pipeline"];
// The ones that can be on: the version in use has them, and they ask for nothing that isn't here.
const able = (p: Kept) => (p.definition.automations || []).filter((a) => !a.needs.length).map((a) => a.id);
// These on at a place from now on, and the rest off: started as the version in use has them, by who does the steps there.
const turned = (p: Kept, loc: Location, on: string[]) => ({ action: "schedule", pipeline: p.id, use: p.live, on, ...(on.length ? readyRow(p, loc).who : {}) });

type Props = { p: Kept; loc: Location; id: string; refresh: () => void };
// One of them at a place, turned on or off at once, with when it starts next and how that went the last time.
export function Turn({ p, loc, id, refresh }: Props) {
  const { send, busy, error } = useCommand(loc);
  const here = p.on.filter((s) => isAt(loc, s));
  const s = here.find((x) => x.automation === id);
  const others = here.filter((x) => x !== s).map((x) => x.automation);
  const has = able(p);
  const signs = async (fields: object) => {
    if (await send(fields)) refresh();
  };
  // Off, the others stay as they were signed. On, all of them go by the version in use.
  const turn = () => signs(s ? { action: "schedule", pipeline: p.id, use: p.live, on: others } : turned(p, loc, [...others.filter((x) => has.includes(x)), id]));
  const why = cantRun(loc) || (s ? "" : readyRow(p, loc).missing);
  const last = s?.last;
  return (
    <>
      <label className="switch switch--flush pipe-switch">
        <b>Runs on {loc.place}</b>
        <input type="checkbox" role="switch" checked={!!s} disabled={busy || !!why} onChange={() => void turn()} />
        <span className="track" aria-hidden="true" />
      </label>
      {(error || why) && <div role={error ? "alert" : undefined} className="pipe-error">{error || why}</div>}
      {last?.error && <div className="pipe-error">Didn't start {dayTime(last.at)}. {last.error}</div>}
      {last?.skipped && <div>Skipped {dayTime(last.at)}. The run before was still open.</div>}
      {last?.run && (last.error || last.skipped) && (
        <a className="btn btn--line btn--sm" href={href(loc, { run: last.run })}>
          <Icon name="history" />
          View run
        </a>
      )}
      {s && <div>Next {dayTime(s.next)}{s.v !== p.v && `, on v${s.v}`}</div>}
      {s && s.v !== p.v && has.includes(id) && (
        <button type="button" className="btn btn--line btn--sm" disabled={busy || !!cantRun(loc)} onClick={() => void signs(turned(p, loc, [...others.filter((x) => has.includes(x)), id]))}>
          Use v{p.v}
        </button>
      )}
    </>
  );
}
// At the place that's picked, and wherever else it's on.
export function Turns({ places, ...props }: Props & { places: Location[] }) {
  const { p, loc, id } = props;
  const others = places.filter((l) => !isAt(l, loc.source) && p.on.some((s) => s.automation === id && isAt(l, s)));
  return [loc, ...others].map((l) => <Turn key={l.place} {...props} loc={l} />);
}

// Those still on that the version in use hasn't got: a machine that was off as that was saved starts them.
export function Gone({ p, places, refresh }: { p: Kept; places: Location[]; refresh: () => void }) {
  const has = (p.definition.automations || []).map((a) => a.id);
  return p.on.filter((s) => !has.includes(s.automation)).map((s) => {
    const loc = places.find((l) => isAt(l, s));
    return loc && (
      <section key={`${loc.place} ${s.automation}`} className="pw-starts">
        <b>{whenText(s.crons)}</b>
        <div className="pipe-error">Not in v{p.v}.</div>
        <Turn p={p} loc={loc} id={s.automation} refresh={refresh} />
      </section>
    );
  });
}

// Another version is in use, or other agents do the steps on `machines`: each place that has a schedule on gets that,
// signed. `on`: the ones to turn on at `loc` besides. Where one doesn't, a toast says why.
type Since = { loc?: Location; on?: string[]; machines?: string[] };
export async function follow({ pipeline: p, workspace, checkouts }: PipelineWhole, { loc, on = [], machines = [] }: Since = {}) {
  const has = able(p);
  let failed = "";
  for (const at of located(workspace, checkouts)) {
    const here = !!loc && isAt(at, loc.source);
    const had = p.on.filter((s) => isAt(at, s));
    if (!here && !machines.includes(at.source.machine) && had.every((s) => s.v === p.v)) continue;
    const next = [...new Set([...had.map((s) => s.automation), ...(here ? on : [])])].filter((id) => has.includes(id));
    if (!had.length && !next.length) continue;
    const why = cantRun(at) || (next.length ? readyRow(p, at).missing : "");
    const r = why ? null : await post(endpoint(at.workspace), { ...address(at), id: runId(), version: 0, ...turned(p, at, next) }, { quiet: true });
    if (!r?.ok) failed ||= `${had.length ? `The schedule on ${at.place} still starts v${had[0].v}` : `The schedule isn't on at ${at.place}`}: ${why || r.data.error}`;
  }
  if (failed) toast(failed);
}
