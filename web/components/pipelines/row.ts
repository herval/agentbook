// A pipeline as a row of faces: where each step and approval goes (placed), how each stands in a run (standing), and the
// lines between them (drawn). The same row is on a run's feed card, on its thread and in the editor (Row.tsx).
import type { CourseVisit, PipelineCourse } from "../../../plugin/shared/pipelines.ts";

// What a row needs of a pipeline: a run has it on its thread (PipelineCourse), and one being edited has it too.
export type Line = {
  start: string;
  stages: { stage: string; name: string; agent?: string | null; kind?: "code" | "approval" | "decide"; gates: string[]; to: { stage: string; when?: string }[] }[];
};
// A face: a step's agent, or the person at one of its approvals (`gate`: which of them). `c`: its column, from 0; `l`: its
// line, 0 for the main one.
export type Stop = { key: string; stage: string; gate?: number; name: string; agent?: string | null; c: number; l: number };
// What joins two: along a line, or down or up to another. `over`: over the top, back to an earlier step or past some.
export type Join = { key: string; from: string; to: string; when: string[]; over: boolean };
export type Plan = { stops: Stop[]; joins: Join[]; cols: number };
type Step = Line["stages"][number];

export const stopKey = (stage: string, gate?: number) => (gate == null ? stage : `${stage}/${gate}`);
const joinKey = (from: string, to: string) => `${from}>${to}`;
// The last face of a step: its last approval's, or its own.
const lastKey = (s: Step) => stopKey(s.stage, s.kind !== "approval" && s.gates.length ? s.gates.length - 1 : undefined);

// Each step one column after the longest way there, its approvals right after it. The longest way through is the main
// line, and what else there is goes under it, on a line that's free for as long as its own lines run.
export function placed({ start, stages }: Line): Plan {
  const by = new Map(stages.map((s, i) => [s.stage, { s, i, wide: s.kind === "approval" ? 1 : 1 + s.gates.length }]));
  const next = (id: string) => [...new Set(by.get(id).s.to.map((e) => e.stage))].filter((x) => by.has(x));
  const reach = new Map<string, Set<string>>();
  for (const id of by.keys()) {
    const seen = new Set(next(id));
    for (const x of seen) for (const y of next(x)) seen.add(y);
    reach.set(id, seen);
  }
  // The way back in a loop is the one that goes to an earlier step of the file, or to the step itself.
  const back = (a: string, b: string) => by.get(b).i <= by.get(a).i && reach.get(b).has(a);
  const on = new Map([...by.keys()].map((id) => [id, next(id).filter((x) => !back(id, x))]));
  const into = new Map([...by.keys()].map((id) => [id, [...by.keys()].filter((x) => on.get(x).includes(id))]));

  const live = by.has(start) ? new Set([start, ...reach.get(start)]) : new Set<string>();
  const cols = new Map<string, number>();
  const col = (id: string): number => {
    if (!cols.has(id)) cols.set(id, Math.max(0, ...into.get(id).filter((x) => live.has(x)).map((x) => col(x) + by.get(x).wide)));
    return cols.get(id);
  };
  const end = (id: string) => cols.get(id) + by.get(id).wide;
  for (const id of live) col(id);
  // One nothing leads to, as in a file that's half written, goes after the rest.
  for (const id of by.keys()) if (!live.has(id)) cols.set(id, Math.max(0, ...[...cols.keys()].map(end)));

  const tails = new Map<string, number>();
  const tail = (id: string): number => {
    if (!tails.has(id)) tails.set(id, by.get(id).wide + Math.max(0, ...on.get(id).map(tail)));
    return tails.get(id);
  };
  const lines = new Map<string, number>();
  for (let id = by.has(start) ? start : ""; id; id = on.get(id).reduce((best, x) => (!best || tail(x) > tail(best) ? x : best), "")) lines.set(id, 0);
  for (const id of by.keys()) if (!live.has(id)) lines.set(id, 0);
  const taken: [number, number][][] = [];
  for (const id of [...live].filter((x) => !lines.has(x)).sort((a, b) => cols.get(a) - cols.get(b) || by.get(a).i - by.get(b).i)) {
    const from = Math.min(cols.get(id), ...into.get(id).filter((x) => live.has(x)).map(end));
    const to = Math.max(end(id), ...on.get(id).filter((x) => lines.get(x) === 0).map((x) => cols.get(x)));
    let l = 1;
    while (taken[l]?.some(([a, b]) => from < b && a < to)) l++;
    (taken[l] ||= []).push([from, to]);
    lines.set(id, l);
  }

  const stops: Stop[] = [];
  const joins: Join[] = [];
  for (const s of stages) {
    const [c, l] = [cols.get(s.stage), lines.get(s.stage)];
    stops.push({ key: s.stage, stage: s.stage, name: s.name, agent: s.agent, ...(s.kind === "approval" ? { gate: 0 } : {}), c, l });
    if (s.kind !== "approval") s.gates.forEach((name, gate) => {
      stops.push({ key: stopKey(s.stage, gate), stage: s.stage, gate, name, c: c + gate + 1, l });
      const from = stopKey(s.stage, gate ? gate - 1 : undefined);
      joins.push({ key: joinKey(from, stopKey(s.stage, gate)), from, to: stopKey(s.stage, gate), when: [], over: false });
    });
    for (const to of next(s.stage)) {
      const from = lastKey(s);
      joins.push({
        key: joinKey(from, to), from, to, when: s.to.filter((e) => e.stage === to && e.when).map((e) => e.when),
        over: back(s.stage, to) || (!l && !lines.get(to) && cols.get(to) !== end(s.stage)),
      });
    }
  }
  stops.sort((a, b) => a.c - b.c || a.l - b.l);
  return { stops, joins, cols: Math.max(0, ...stops.map((s) => s.c + 1)) };
}

// With the ways its person sent a run back, which the pipeline itself doesn't have.
export function withBacks(c: PipelineCourse, plan: Plan): Plan {
  const joins = new Map(plan.joins.map((j) => [j.key, j]));
  for (const v of c.visits) v.decisions.forEach(({ to }, i) => {
    const from = c.stages.find((s) => s.stage === v.stage)?.kind === "approval" ? v.stage : stopKey(v.stage, i);
    if (to && !joins.has(joinKey(from, to))) joins.set(joinKey(from, to), { key: joinKey(from, to), from, to, when: [], over: true });
  });
  return { ...plan, joins: [...joins.values()] };
}

// How a face stands in a run: still to come, at work, waiting for its person, failed, stopped, done, or done and coming up
// again since the run went back to a step before it. `n`: how often it had its turn.
export type Stands = { k: "next" | "now" | "needs" | "bad" | "off" | "done" | "again"; n: number };
export function standing(c: PipelineCourse, { stops }: Pick<Plan, "stops">): Map<string, Stands> {
  const col = new Map(stops.map((s) => [s.key, s.c]));
  const at = c.visits.length - 1;
  const now = c.visits[at];
  return new Map(stops.map(({ key, stage, gate }) => {
    const mine = (v: CourseVisit) => v.stage === stage && (gate == null || v.decisions.length > gate);
    const n = c.visits.filter(mine).length;
    const last = c.visits.findLastIndex((v) => v.stage === stage);
    const v = c.visits[last];
    const here = last === at && c.status !== "succeeded";
    // Nothing comes up again once the run is through.
    let k: Stands["k"] = !n ? "next" : c.status === "succeeded" ? "done" : "again";
    if (here && gate === undefined && !v.reported && v.edge == null) k = c.status === "running" ? "now" : c.status === "failed" ? "bad" : "off";
    else if (here && gate === now.decisions.length && now.reported) k = c.status === "waiting" ? "needs" : "off";
    else if (v && mine(v) && gate != null && v.decisions[gate].rejected) k = "bad";
    else if (v && mine(v) && !c.visits.slice(last + 1).some((x) => col.get(x.stage) <= col.get(stage))) k = "done";
    return [key, { k, n }];
  }));
}

// The lines a run took, and the one it's on.
export function ways(c: PipelineCourse): { taken: Set<string>; live: string } {
  const steps = new Map(c.stages.map((s) => [s.stage, s]));
  const taken = new Set<string>();
  let came = joinKey("", c.visits[0]?.stage || c.start);
  taken.add(came);
  for (const v of c.visits) {
    const s = steps.get(v.stage);
    if (!s) continue;
    if (s.kind !== "approval" && v.reported && s.gates.length) taken.add(joinKey(v.stage, stopKey(v.stage, 0)));
    v.decisions.forEach((d, i) => {
      if (d.to) taken.add((came = joinKey(s.kind === "approval" ? v.stage : stopKey(v.stage, i), d.to)));
      else if (!d.rejected && i + 1 < s.gates.length) taken.add(joinKey(stopKey(v.stage, i), stopKey(v.stage, i + 1)));
    });
    const to = v.edge == null ? "" : s.to[v.edge]?.stage;
    if (to && steps.has(to)) taken.add((came = joinKey(lastKey(s), to)));
  }
  return { taken, live: c.status === "running" ? came : "" };
}

// How long each step was at work, all its turns together, in the order they first had one, up to `now` for one that's still
// going. Not the time its person took to answer.
export function spent(c: PipelineCourse, now = Date.now()): { stage: string; ms: number }[] {
  const by = new Map<string, number>();
  for (const v of c.visits) by.set(v.stage, (by.get(v.stage) || 0) + Math.max(0, (v.reported || v.finished ? Date.parse(v.reported || v.finished) : now) - Date.parse(v.started)));
  return [...by].map(([stage, ms]) => ({ stage, ms }));
}
export const total = (c: PipelineCourse, now = Date.now()) => spent(c, now).reduce((n, x) => n + x.ms, 0);

// What's under a row on a run's thread is one face's: a step's own thread, by that thread's id, as any subthread's tab is;
// or one with no thread, by its key: an approval, a step still to come, or one starting on another agent than before.
const PLAIN = "step:";
export const stepPost = (c: PipelineCourse, key: string) => c.visits.findLast((v) => v.stage === key)?.post;
export function tabOf(c: PipelineCourse, key: string): string {
  return stepPost(c, key) || `${PLAIN}${key}`;
}
export function keyAt(c: PipelineCourse, tab: string | null | undefined): string {
  if (!tab) return "";
  const key = tab.startsWith(PLAIN) ? tab.slice(PLAIN.length) : c.visits.findLast((v) => v.post === tab)?.stage || "";
  return c.stages.some((s) => s.stage === key || s.gates.some((_, i) => stopKey(s.stage, i) === key)) ? key : "";
}

// The sizes a row comes in, in pixels: a column's least and most width, a face, the room over it, over that for a line over
// the top and for each more, how far under the main line the next one is, and the room for the words under a face.
export const SIZES = {
  card: { min: 56, max: 126, av: 32, top: 14, loop: 18, more: 7, lane: 72, foot: 40 },
  stuck: { min: 42, max: 64, av: 28, top: 10, loop: 0, more: 0, lane: 40, foot: 10 },
  thread: { min: 74, max: 126, av: 40, top: 14, loop: 26, more: 9, lane: 90, foot: 58 },
  edit: { min: 122, max: 172, av: 48, top: 18, loop: 40, more: 26, lane: 132, foot: 82 },
};
export type Size = keyof typeof SIZES;
// `add`: where the editor puts one more on it, but on a way over the top, whose ends are where they are. `says`: where it
// says when it's taken, on one that leaves the row, and how wide that can be.
export type Wire = { key: string; d: string; tip?: string; over: boolean; add?: { x: number; y: number }; says?: { x: number; y: number; wide: number } };
export type Drawing = { w: number; av: number; wide: number; high: number; x: (c: number) => number; y: (l: number) => number; wires: Wire[] };

// A plan in pixels, for a row as wide as `width`. `first`: whether a face comes before the first step, as the run's own does
// on its thread: its column is -1, and its key "". `big`: whether a face is drawn bigger, so what ends on it stops sooner.
export function drawn({ stops, joins, cols }: Plan, size: Size, width: number, { first = false, big = () => false }: { first?: boolean; big?: (key: string) => boolean } = {}): Drawing {
  const L = SIZES[size];
  const o = first ? 1 : 0;
  const n = cols + o;
  const w = Math.min(L.max, Math.max(L.min, Math.floor(width / Math.max(1, n))));
  const at = new Map(stops.map((s) => [s.key, { c: s.c, l: s.l }]));
  const start = stops.find((s) => !s.c && !s.l);
  if (first) at.set("", { c: -1, l: 0 });
  const all = [...(first && start ? [{ key: joinKey("", start.key), from: "", to: start.key, when: [], over: false }] : []), ...joins].filter((j) => at.has(j.from) && at.has(j.to) && (L.loop || !j.over));

  // Those that go over the top: all that end on one face share a height, the short ones under the long ones.
  const spans = new Map<string, { a: number; b: number; up: number }>();
  for (const j of all) if (j.over) {
    const [a, b] = [at.get(j.from).c, at.get(j.to).c].sort((x, y) => x - y);
    const span = spans.get(j.to);
    spans.set(j.to, { a: Math.min(a, span?.a ?? a), b: Math.max(b, span?.b ?? b), up: 0 });
  }
  const heights: { a: number; b: number; up: number }[] = [];
  for (const s of [...spans.values()].sort((x, y) => x.b - x.a - (y.b - y.a))) {
    while (heights.some((h) => h.up === s.up && s.a < h.b && h.a < s.b)) s.up++;
    heights.push(s);
  }
  const top = L.top + (heights.length ? L.loop + Math.max(...heights.map((h) => h.up)) * L.more : 0);
  const x = (c: number) => (c + o) * w + w / 2;
  const y = (l: number) => top + L.av / 2 + l * L.lane;
  const q = L.av / 2 + 4;
  const r = Math.max(2, Math.min(9, w / 2 - q));
  const head = (key: string) => y(0) - L.av / 2 - 4 - (big(key) ? L.av * 0.07 + 3 : 0);

  const wires = all.map((j): Wire => {
    const [a, b] = [at.get(j.from), at.get(j.to)];
    const [x1, x2, y1, y2] = [x(a.c), x(b.c), y(a.l), y(b.l)];
    if (j.over) {
      const h = L.top + (Math.max(...heights.map((s) => s.up)) - spans.get(j.to).up) * L.more;
      const way = b.c > a.c ? 1 : -1;
      const itself = a === b;
      // From the top of its face, or up beside it where another is over it; and the same where it ends.
      const from = a.l ? x1 + w / 2 : x1 + (itself ? -9 : way * 5);
      const to = b.l ? x2 - w / 2 : itself ? x2 + 9 : way > 0 ? x2 - 5 : x2 + (size === "edit" ? 5 : -2);
      const dir = to > from ? 1 : -1;
      const e1 = head(j.from), e2 = head(j.to);
      const bend = Math.min(8, e1 - h, e2 - h, Math.abs(to - from) / 2);
      const up = a.l ? `M${x1 + q} ${y1}H${from - r}Q${from} ${y1} ${from} ${y1 - r}V${h + bend}` : `M${from} ${e1}V${h + bend}`;
      const down = b.l ? `V${y2 - r}Q${to} ${y2} ${to + r} ${y2}H${x2 - q}` : `V${e2}`;
      return {
        key: j.key, over: true, says: { x: (from + to) / 2, y: h, wide: Math.max(w, Math.abs(to - from)) - 20 },
        d: `${up}Q${from} ${h} ${from + dir * bend} ${h}H${to - dir * bend}Q${to} ${h} ${to} ${h + bend}${down}`,
        tip: b.l ? `M${x2 - q - 5} ${y2 - 4}l5 4 -5 4` : `M${to - 4} ${e2 - 5}l4 5 4-5`,
      };
    }
    if (a.l === b.l) return { key: j.key, over: false, d: `M${x1 + q} ${y1}H${x2 - q}`, add: { x: (x1 + x2) / 2, y: y1 } };
    // Down right after the face it leaves, or up right before the one it joins again.
    const m = b.l ? x1 + w / 2 : x2 - w / 2;
    const s = y2 > y1 ? r : -r;
    // Both beside its lower end: the words over that, and what's added on the level part of it.
    const low = Math.max(y1, y2);
    return {
      key: j.key, over: false, d: `M${x1 + q} ${y1}H${m - r}Q${m} ${y1} ${m} ${y1 + s}V${y2 - s}Q${m} ${y2} ${m + r} ${y2}H${x2 - q}`,
      add: { x: (low === y2 ? m + x2 - q : x1 + q + m) / 2, y: low }, says: { x: m, y: low - L.av / 2 - 13, wide: w - 8 },
    };
  });
  const lanes = Math.max(0, ...stops.map((s) => s.l));
  return { w, av: L.av, wide: w * n, high: top + L.av + L.foot + lanes * L.lane, x, y, wires };
}

// What a small row has: the main line, and of the others only what the run went through.
export function brief(plan: Plan, how: Map<string, Stands>): Plan {
  const stops = plan.stops.filter((s) => !s.l || how.get(s.stage)?.n);
  const lines = [...new Set(stops.map((s) => s.l))].sort((a, b) => a - b);
  return { ...plan, stops: stops.map((s) => ({ ...s, l: lines.indexOf(s.l) })) };
}
