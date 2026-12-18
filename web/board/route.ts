// Where an arrow goes on a board. It's kept as the two things it joins (plugin/shared/board.ts), so its path is worked out
// each time: out of the middle of one side and into the middle of another, in right angles, round the shapes in its way.
// One straight line when the sides are close, or as its own bends or bow say.

import type { ArrowEl, Side } from "../../plugin/shared/board.ts";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Point = [x: number, y: number];
export interface Path {
  points: Point[]; // each corner, first to last
  curve: [Point, Point] | null; // its handles, when it's bent in one curve
  label: Point;
  // The sides it leaves and enters by; "" at a place with nothing there.
  sides: [Side | "", Side | ""];
}
export type At = { box: Rect } | { point: Point };
const OUT: Record<Side, Point> = { top: [0, -1], right: [1, 0], bottom: [0, 1], left: [-1, 0] };
const STUB = 20; // how far it goes before its first turn
const CLOSE = 44;
const GAP = 12; // how far from what it goes round
export const middle = (r: Rect): Point => [r.x + r.w / 2, r.y + r.h / 2];
export const sideOf = (r: Rect, s: Side): Point => (s === "top" ? [r.x + r.w / 2, r.y] : s === "bottom" ? [r.x + r.w / 2, r.y + r.h] : s === "left" ? [r.x, r.y + r.h / 2] : [r.x + r.w, r.y + r.h / 2]);
const rectOf = (a: At): Rect => ("box" in a ? a.box : { x: a.point[0], y: a.point[1], w: 0, h: 0 });
const far = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const facing: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" };

// The side of `a` that looks at `b`.
export function looking(a: Rect, b: Rect): Side {
  const across = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
  const down = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
  const [ax, ay] = middle(a);
  const [bx, by] = middle(b);
  return across >= down ? (bx >= ax ? "right" : "left") : by >= ay ? "bottom" : "top";
}
// Where a line from inside a box to somewhere leaves the box.
export function leaves(r: Rect, to: Point): Point {
  const [cx, cy] = middle(r);
  const [dx, dy] = [to[0] - cx, to[1] - cy];
  if (!dx && !dy) return [cx, cy];
  const k = Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity);
  return k >= 1 ? to : [cx + dx * k, cy + dy * k];
}

// `round`: the shapes it goes round (inWay). `busy`: the sides of its two ends where another arrow goes the other way.
export function route(a: Pick<ArrowEl, "fromSide" | "toSide" | "bends" | "bow" | "bowAt">, from: At, to: At, round: Rect[] = [], busy: [Side[], Side[]] = [[], []]): Path {
  const [A, B] = [rectOf(from), rectOf(to)];
  if (a.bends) {
    const p = bent(a.bends, A, B);
    if (p) return p;
  }
  if (a.bow != null) {
    const at = (end: At, side: Side | "", r: Rect, other: Rect) => ("point" in end ? end.point : side ? sideOf(r, side) : leaves(r, middle(other)));
    const [p, q] = [at(from, a.fromSide, A, B), at(to, a.toSide, B, A)];
    const sides: Path["sides"] = ["box" in from ? a.fromSide || looking(A, B) : "", "box" in to ? a.toSide || looking(B, A) : ""];
    if (Math.abs(a.bow) < 0.005) return { points: [p, q], curve: null, label: between(p, q, 0.5), sides };
    const d = far(p, q);
    const n: Point = d ? [-(q[1] - p[1]) / d, (q[0] - p[0]) / d] : [0, 0];
    const top = between(p, q, a.bowAt);
    const peak: Point = [top[0] + n[0] * a.bow * d, top[1] + n[1] * a.bow * d];
    // A curve whose middle is at its peak.
    const c: Point = [2 * peak[0] - (p[0] + q[0]) / 2, 2 * peak[1] - (p[1] + q[1]) / 2];
    return { points: [p, q], curve: [between(p, c, 2 / 3), between(q, c, 2 / 3)], label: peak, sides };
  }
  const want = [a.fromSide || ("box" in from ? looking(A, B) : ""), a.toSide || ("box" in to ? looking(B, A) : "")] as Path["sides"];
  // Close, and looking at each other: one line.
  if (want[0] && want[1] && facing[want[0]] === want[1]) {
    const [p, q] = [sideOf(A, want[0]), sideOf(B, want[1])];
    const [dx, dy] = OUT[want[0]];
    const ahead = (q[0] - p[0]) * dx + (q[1] - p[1]) * dy;
    if (ahead >= 0 && ahead < CLOSE) return { points: [p, q], curve: null, label: between(p, q, 0.5), sides: want };
  }
  const p = angled(a, from, to, want, round, busy);
  return { points: p.points, curve: null, label: halfway(p.points), sides: p.sides };
}
const between = (p: Point, q: Point, t: number): Point => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
// The middle of its longest leg that's near its middle: where its label goes.
export function halfway(points: Point[]): Point {
  let best: Point = points[0];
  let most = -1;
  const whole = points.slice(1).reduce((n, p, i) => n + far(points[i], p), 0);
  let at = 0;
  points.slice(1).forEach((q, i) => {
    const d = far(points[i], q);
    const off = Math.abs(at + d / 2 - whole / 2);
    at += d;
    if (d - off * 0.6 <= most) return;
    most = d - off * 0.6;
    best = between(points[i], q, 0.5);
  });
  return best;
}

// Its own bends: legs that take turns across and down, each middle one placed from the middle of what it's nearer to.
function bent(bends: ["h" | "v", ...number[]], A: Rect, B: Rect): Path | null {
  const [first, ...at] = bends as [string, ...number[]];
  const [a, b] = [middle(A), middle(B)];
  const early = Math.ceil(at.length / 2);
  const points: Point[] = [a];
  let down = first === "v";
  at.forEach((n, i) => {
    const of = i < early ? a : b;
    const last = points.at(-1)!;
    points.push(down ? [last[0], of[1] + n] : [of[0] + n, last[1]]);
    down = !down;
  });
  const last = points.at(-1)!;
  points.push(down ? [last[0], b[1]] : [b[0], last[1]]);
  if (far(points.at(-1)!, b) > 0.5) points.push(b);
  const cut = clip(clip(points, A).reverse(), B).reverse();
  if (cut.length < 2) return null;
  const side = (r: Rect, p: Point): Side | "" => (!r.w ? "" : Math.abs(p[0] - r.x) < 1 ? "left" : Math.abs(p[0] - r.x - r.w) < 1 ? "right" : Math.abs(p[1] - r.y) < 1 ? "top" : "bottom");
  return { points: tidy(cut), curve: null, label: halfway(cut), sides: [side(A, cut[0]), side(B, cut.at(-1)!)] };
}
// A path that starts in a box, from where it leaves the box.
function clip(points: Point[], r: Rect): Point[] {
  if (!r.w || !r.h) return points;
  const inside = ([x, y]: Point) => x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
  const i = points.findIndex((p) => !inside(p));
  if (i < 1) return points;
  const [p, q] = [points[i - 1], points[i]];
  const x = q[0] > r.x + r.w ? r.x + r.w : q[0] < r.x ? r.x : q[0];
  const y = q[1] > r.y + r.h ? r.y + r.h : q[1] < r.y ? r.y : q[1];
  return [p[0] === q[0] ? [p[0], y] : [x, p[1]], ...points.slice(i)];
}
// Corners only: nothing in the middle of a straight leg.
function tidy(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const [a, b] = [out.at(-2), out.at(-1)];
    if (b && far(b, p) < 0.01) continue;
    if (a && b && ((Math.abs(a[0] - b[0]) < 0.01 && Math.abs(b[0] - p[0]) < 0.01) || (Math.abs(a[1] - b[1]) < 0.01 && Math.abs(b[1] - p[1]) < 0.01))) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

// The shortest path with the fewest turns, on the lines that run beside everything near: past the two ends, between them,
// and round each shape in the way. Through one only when there's no way round.
const TURN = 60;
const THROUGH = 6; // a leg through a shape counts as this many times as long
const BESIDE = 2; // and one right beside a shape, as this many
const OTHER_SIDE = 50; // another side than the one that looks at the other end: worth it to save a turn
const BUSY = 70; // a side where another arrow goes the other way
const NEAR = 24; // shapes looked at, at most
const ROUND = 80;
// Those near enough to two ends to be in the way.
export function inWay(from: At, to: At, round: Rect[]): Rect[] {
  const [A, B] = [rectOf(from), rectOf(to)];
  const [l, t, r, b] = [Math.min(A.x, B.x) - ROUND, Math.min(A.y, B.y) - ROUND, Math.max(A.x + A.w, B.x + B.w) + ROUND, Math.max(A.y + A.h, B.y + B.h) + ROUND];
  const near = round.filter((o) => o.x < r && o.x + o.w > l && o.y < b && o.y + o.h > t);
  const off = (o: Rect) => far(middle(o), middle(A)) + far(middle(o), middle(B));
  return near.length > NEAR ? near.sort((p, q) => off(p) - off(q)).slice(0, NEAR) : near;
}
function angled(a: Pick<ArrowEl, "fromSide" | "toSide">, from: At, to: At, want: Path["sides"], round: Rect[], busy: [Side[], Side[]]): { points: Point[]; sides: Path["sides"] } {
  const [A, B] = [rectOf(from), rectOf(to)];
  // An end that's in a shape, or over one, doesn't go round that.
  const hit = (o: Rect, p: Rect) => o.x < p.x + p.w && o.x + o.w > p.x && o.y < p.y + p.h && o.y + o.h > p.y;
  const walls = round.filter((o) => !hit(o, A.w ? A : { ...A, w: 1, h: 1 }) && !hit(o, B.w ? B : { ...B, w: 1, h: 1 }));
  const own = [...("box" in from ? [A] : []), ...("box" in to ? [B] : [])];
  // Room beside an end, less when the two are close.
  const apart = Math.max(Math.max(A.x, B.x) - Math.min(A.x + A.w, B.x + B.w), Math.max(A.y, B.y) - Math.min(A.y + A.h, B.y + B.h));
  const stub = apart > 0 ? Math.min(STUB, apart / 2) : STUB;
  type Start = { p: Point; out: Point; way: "h" | "v" | ""; cost: number; side: Side | "" };
  const starts = (end: At, r: Rect, said: Side | "", wish: Side | "", not: Side[]): Start[] => {
    if ("point" in end) return [{ p: end.point, out: end.point, way: "", cost: 0, side: "" }];
    return (said ? [said] : (["top", "right", "bottom", "left"] as const)).map((s): Start => {
      const p = sideOf(r, s);
      return { p, out: [p[0] + OUT[s][0] * stub, p[1] + OUT[s][1] * stub], way: OUT[s][0] ? "h" : "v", cost: (s === wish ? 0 : OTHER_SIDE) + (not.includes(s) ? BUSY : 0), side: s };
    });
  };
  const [S, T] = [starts(from, A, a.fromSide, want[0], busy[0]), starts(to, B, a.toSide, want[1], busy[1])];
  const line = (v: number[]) => [...new Set(v.map((x) => Math.round(x * 10) / 10))].sort((p, q) => p - q);
  // Of two ways as long, the one whose turns are in the middle: the others count as a little longer.
  const mid = (p: number, pw: number, q: number, qw: number) => (p + pw <= q ? [(p + pw + q) / 2] : q + qw <= p ? [(q + qw + p) / 2] : []);
  const xs = line([...S, ...T].map((s) => s.out[0]).concat(mid(A.x, A.w, B.x, B.w), own.flatMap((o) => [o.x - STUB, o.x + o.w + STUB]), walls.flatMap((o) => [o.x - GAP, o.x + o.w + GAP])));
  const ys = line([...S, ...T].map((s) => s.out[1]).concat(mid(A.y, A.h, B.y, B.h), own.flatMap((o) => [o.y - STUB, o.y + o.h + STUB]), walls.flatMap((o) => [o.y - GAP, o.y + o.h + GAP])));
  const [midX, midY] = [new Set(line(mid(A.x, A.w, B.x, B.w))), new Set(line(mid(A.y, A.h, B.y, B.h)))];
  const ix = new Map(xs.map((x, i) => [x, i]));
  const iy = new Map(ys.map((y, i) => [y, i]));
  const at = (p: Point) => [ix.get(Math.round(p[0] * 10) / 10)!, iy.get(Math.round(p[1] * 10) / 10)!];
  // How much of a leg is in a shape, counted as longer.
  const cost = (x1: number, y1: number, x2: number, y2: number): number => {
    let n = (Math.abs(x1 - x2) + Math.abs(y1 - y2)) * ((x1 === x2 ? midX.has(x1) : midY.has(y1)) ? 1 : 1.02);
    for (const [list, times] of [[walls, THROUGH], [own, THROUGH * 3]] as const)
      for (const o of list) {
        const inX = Math.min(Math.max(x1, x2), o.x + o.w - 1) - Math.max(Math.min(x1, x2), o.x + 1);
        const inY = Math.min(Math.max(y1, y2), o.y + o.h - 1) - Math.max(Math.min(y1, y2), o.y + 1);
        if (inX >= 0 && inY >= 0) n += (inX + inY) * times + 30;
        else if (list === walls) {
          const nearX = Math.min(Math.max(x1, x2), o.x + o.w + GAP - 1) - Math.max(Math.min(x1, x2), o.x - GAP + 1);
          const nearY = Math.min(Math.max(y1, y2), o.y + o.h + GAP - 1) - Math.max(Math.min(y1, y2), o.y - GAP + 1);
          if (nearX >= 0 && nearY >= 0) n += (nearX + nearY) * (BESIDE - 1);
        }
      }
    return n;
  };
  // Every crossing of those lines, reached across and reached down: the cheapest way to each.
  const W = xs.length;
  const size = W * ys.length * 2;
  const best = new Float64Array(size).fill(Infinity);
  const back = new Int32Array(size).fill(-1);
  const done = new Uint8Array(size);
  const heap: [number, number][] = [];
  const push = (c: number, k: number) => {
    heap.push([c, k]);
    let i = heap.length - 1;
    while (i && heap[(i - 1) >> 1][0] > heap[i][0]) {
      [heap[i], heap[(i - 1) >> 1]] = [heap[(i - 1) >> 1], heap[i]];
      i = (i - 1) >> 1;
    }
  };
  const pop = (): [number, number] => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const m = l + 1 < heap.length && heap[l + 1][0] < heap[l][0] ? l + 1 : l;
        if (m >= heap.length || heap[m][0] >= heap[i][0]) break;
        [heap[i], heap[m]] = [heap[m], heap[i]];
        i = m;
      }
    }
    return top;
  };
  const began = new Map<number, Start>();
  for (const s of S)
    for (const d of s.way ? [s.way === "h" ? 0 : 1] : [0, 1]) {
      const [i, j] = at(s.out);
      const k = (j * W + i) * 2 + d;
      if (s.cost >= best[k]) continue;
      best[k] = s.cost;
      began.set(k, s);
      push(s.cost, k);
    }
  const ends = new Map<number, Start>();
  for (const t of T) ends.set(at(t.out)[1] * W + at(t.out)[0], t);
  let found: { k: number; t: Start; cost: number } | null = null;
  while (heap.length) {
    const [c, k] = pop();
    if (done[k]) continue;
    done[k] = 1;
    if (found && c >= found.cost) break;
    const d = k & 1;
    const cell = k >> 1;
    const [i, j] = [cell % W, Math.floor(cell / W)];
    const t = ends.get(cell);
    if (t) {
      const all = c + t.cost + (t.way && (t.way === "h" ? 0 : 1) !== d ? TURN : 0);
      if (!found || all < found.cost) found = { k, t, cost: all };
    }
    for (const [ni, nj, nd] of [[i - 1, j, 0], [i + 1, j, 0], [i, j - 1, 1], [i, j + 1, 1]]) {
      if (ni < 0 || nj < 0 || ni >= W || nj >= ys.length) continue;
      const nk = (nj * W + ni) * 2 + nd;
      if (done[nk]) continue;
      const nc = c + cost(xs[i], ys[j], xs[ni], ys[nj]) + (nd === d ? 0 : TURN);
      if (nc >= best[nk]) continue;
      best[nk] = nc;
      back[nk] = k;
      push(nc, nk);
    }
  }
  if (!found) return { points: [S[0].p, T[0].p], sides: want };
  const points: Point[] = [];
  let k = found.k;
  for (; ; k = back[k]) {
    points.unshift([xs[(k >> 1) % W], ys[Math.floor((k >> 1) / W)]]);
    if (back[k] < 0) break;
  }
  const s = began.get(k)!;
  return { points: tidy([s.p, ...points, found.t.p]), sides: [s.side, found.t.side] };
}

/* ---------- as it's drawn ---------- */

const num = (v: number): string => String(Math.round(v * 10) / 10);
// Its line, its corners rounded, stopping short of each head by `trim`.
export function lineOf(p: Path, trim: [number, number] = [0, 0], r = 10): string {
  const pts = p.points.map((x): Point => [...x]);
  const short = (i: number, j: number, by: number) => {
    const d = far(pts[i], pts[j]);
    if (by && d > by) pts[i] = between(pts[i], pts[j], by / d);
  };
  const last = pts.length - 1;
  if (p.curve) {
    const pull = (end: Point, to: Point, by: number): Point => (by && far(end, to) > by ? between(end, to, by / far(end, to)) : end);
    const [a, b] = [pull(pts[0], p.curve[0], trim[0]), pull(pts[last], p.curve[1], trim[1])];
    return `M${num(a[0])} ${num(a[1])}C${p.curve.map((c) => `${num(c[0])} ${num(c[1])}`).join(" ")} ${num(b[0])} ${num(b[1])}`;
  }
  short(0, 1, trim[0]);
  short(last, last - 1, trim[1]);
  let d = `M${num(pts[0][0])} ${num(pts[0][1])}`;
  for (let i = 1; i < last; i++) {
    const c = Math.min(r, far(pts[i - 1], pts[i]) / 2, far(pts[i], pts[i + 1]) / 2);
    const [a, b] = [between(pts[i], pts[i - 1], c / (far(pts[i], pts[i - 1]) || 1)), between(pts[i], pts[i + 1], c / (far(pts[i], pts[i + 1]) || 1))];
    d += `L${num(a[0])} ${num(a[1])}Q${num(pts[i][0])} ${num(pts[i][1])} ${num(b[0])} ${num(b[1])}`;
  }
  return `${d}L${num(pts[last][0])} ${num(pts[last][1])}`;
}
// Where each end points: the way its head goes.
export function pointing(p: Path): [Point, Point] {
  const dir = (a: Point, b: Point): Point => {
    const d = far(a, b) || 1;
    return [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
  };
  const n = p.points.length;
  return p.curve ? [dir(p.curve[0], p.points[0]), dir(p.curve[1], p.points[n - 1])] : [dir(p.points[1], p.points[0]), dir(p.points[n - 2], p.points[n - 1])];
}
// How far a place is from its line.
export function offLine(p: Path, at: Point): number {
  return offPoints(p.curve
    ? Array.from({ length: 25 }, (_, i): Point => {
        const t = i / 24;
        const [a, b, c, d] = [p.points[0], ...p.curve!, p.points[1]];
        const k = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
        return [k[0] * a[0] + k[1] * b[0] + k[2] * c[0] + k[3] * d[0], k[0] * a[1] + k[1] * b[1] + k[2] * c[1] + k[3] * d[1]];
      })
    : p.points, at);
}
export function offPoints(pts: readonly Point[], [x, y]: Point): number {
  let best = pts.length === 1 ? Math.hypot(x - pts[0][0], y - pts[0][1]) : Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1], pts[i]];
    const l = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
    const t = l ? Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / l)) : 0;
    best = Math.min(best, Math.hypot(x - a[0] - t * (b[0] - a[0]), y - a[1] - t * (b[1] - a[1])));
  }
  return best;
}
