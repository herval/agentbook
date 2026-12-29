// The threads a person's agents started in a range, by project, for the thread map to draw (web/components/people/
// Rings.tsx): of the same reading as the numbers on Settings › Stats (stats.ts), so as many as "Threads started" says.

import type { RingsQ, RingThread, StatsRange } from "../plugin/shared/api.ts";
import { RUNTIMES, isRuntimeId } from "../plugin/shared/runtimes.ts";
import { barOf, binsOf, clockIn, dayOf } from "./stats.ts";
import type { StatThread } from "./stats.ts";

export const COLORS = 7; // agents with a colour of their own: the rest share one
const PROJECTS = 7; // projects by their names, each with a fiftieth of the threads or more: the rest are one more
const LEAST = 0.02;
const SUBS = 60; // subagents of one thread, its latest
const TITLE = 90;

const count = <T>(list: T[], key: (x: T) => string): Map<string, number> => {
  const n = new Map<string, number>();
  for (const x of list) n.set(key(x), (n.get(key(x)) || 0) + 1);
  return n;
};
// The most first; of two as many, the one that was there first.
const ranked = (n: Map<string, number>): string[] => [...n].sort((a, b) => b[1] - a[1]).map(([k]) => k);

const agentOf = (t: StatThread): string => t.agent?.id || "";
// A checkout named by all of its repo's address, as `github.com-Acme-ledger` or `github.com/acme/ledger`, is in the
// project of that repo's name, when there is one.
const ADDRESS = /^(git[a-z]*|bitbucket|codeberg)\.[a-z0-9.-]+[-/]/i;
function projectsIn(threads: StatThread[]): (t: StatThread) => string {
  const nameOf = (t: StatThread): string => t.workspaces[0] || t.repo || "";
  const names = [...new Set(threads.map(nameOf))].filter((x) => x && !ADDRESS.test(x)).sort((a, b) => b.length - a.length);
  const at = new Map<string, string>();
  return (t) => {
    const name = nameOf(t);
    if (!ADDRESS.test(name)) return name;
    if (!at.has(name)) at.set(name, names.find((x) => /[-/]/.test(name.at(-x.length - 1)) && name.toLowerCase().endsWith(x.toLowerCase())) || name);
    return at.get(name);
  };
}
// Who makes what an agent runs in, or that thing's own name.
const makerOf = (kind: string | undefined): string => (isRuntimeId(kind) ? RUNTIMES[kind].maker || RUNTIMES[kind].name : "");

export function ringsOf(threads: StatThread[], range: StatsRange, tz: string, now = Date.now()): RingsQ {
  const local = clockIn(tz);
  const today = dayOf(local(now));
  const all = threads.map((t) => ({ t, day: dayOf(local(t.started)) })).filter((x) => x.day <= today).sort((a, b) => a.t.started - b.t.started || (a.t.id < b.t.id ? -1 : 1));
  const start = range === "all" ? (all[0]?.day ?? today) : today - Number(range) + 1;
  const shown = all.filter((x) => x.day >= start);
  const { by, bins } = binsOf(start, today);

  // An agent's colour is its place among all of them in all time, so another range doesn't change it.
  const colors = new Map(ranked(count(all.filter((x) => x.t.agent), (x) => agentOf(x.t))).slice(0, COLORS).map((id, i) => [id, i]));
  const inAgent = count(shown, (x) => agentOf(x.t));
  const inMaker = count(shown, (x) => makerOf(x.t.agent?.kind));
  const agent = new Map(shown.map((x) => [agentOf(x.t), x.t.agent]));
  const of = (id: string): string => makerOf(agent.get(id).kind);
  const more = [...inAgent.keys()].filter((id) => !colors.has(id));
  const one = more.length === 1 && agent.get(more[0]) ? more : []; // one left over is named rather than called the rest
  const byMaker = (a: string, b: string): number => inMaker.get(of(b)) - inMaker.get(of(a)) || (of(a) < of(b) ? -1 : of(a) > of(b) ? 1 : 0);
  const named = [...ranked(inAgent).filter((id) => colors.has(id)).sort(byMaker), ...one];
  const agents: RingsQ["agents"] = named.map((id) => ({ id, name: agent.get(id).name, of: of(id), color: colors.get(id) ?? null }));
  if (more.length > one.length) agents.push({ id: null, name: "", of: "", color: null, rest: more.length });

  const projectOf = projectsIn(threads);
  const perProject = count(shown, (x) => projectOf(x.t));
  const inProject = ranked(perProject);
  const large = inProject.filter((p, i) => i < PROJECTS && perProject.get(p) >= shown.length * LEAST);
  const known = inProject.length > large.length + 1 ? large : inProject; // one left over is named rather than called the rest
  const projects: RingsQ["projects"] = known.map((name) => ({ name }));
  if (inProject.length > known.length) projects.push({ name: "", rest: inProject.length - known.length });

  const place = new Map(shown.map((x, i) => [x.t.id, i]));
  const last = (list: { length: number }, i: number): number => (i < 0 ? list.length - 1 : i);
  return {
    range,
    by,
    bars: bins.map((b) => barOf(b, today)),
    agents,
    projects,
    threads: shown.map(({ t, day }): RingThread => {
      const from = place.get(t.from || "");
      const talks = [...t.talks].flatMap(([id, n]): [number, number][] => (place.has(id) && id !== t.id ? [[place.get(id), n]] : []));
      const [a, p] = [named.indexOf(agentOf(t)), known.indexOf(projectOf(t))];
      return {
        id: t.id,
        title: t.title.slice(0, TITLE),
        agent: last(agents, a),
        project: last(projects, p),
        bar: bins.findIndex(([, next]) => day < next),
        at: t.started,
        steps: t.steps,
        ...(a < 0 && t.agent ? { who: t.agent.name } : {}),
        ...(p < 0 && projectOf(t) ? { where: projectOf(t) } : {}),
        ...(from !== undefined && t.from !== t.id ? { from } : {}),
        ...(talks.length ? { talks } : {}),
        ...(t.subs.length ? { subs: t.subs.slice(-SUBS).map((s) => ({ title: s.title, ms: s.at && s.done >= s.at ? s.done - s.at : null })) } : {}),
      };
    }),
  };
}
