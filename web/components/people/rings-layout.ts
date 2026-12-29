// Where the thread map draws each thread (Rings.tsx): an island for each project, its oldest thread in the middle and
// the newest at its edge, a circle for each, larger with more steps, with its subagents and the threads it started
// around it. No page in here, so test/rings.ts can run it.

import type { RingsQ } from "../../../plugin/shared/api.ts";

export interface Circle {
  x: number;
  y: number;
  r: number;
}
// `x`, `y`: the middle of its top edge, which its name goes over. `room`: how wide the name may be.
export interface Island {
  x: number;
  y: number;
  w: number;
  h: number;
  room: number;
}
export interface RingsLayout {
  w: number;
  h: number;
  // A circle's radius is `k` times the square root of its steps, and no less than `least`.
  k: number;
  least: number;
  threads: Circle[];
  subs: Circle[][];
  islands: Island[];
}

export const NAME = 26; // the line over an island, its name and how many threads
const LETTER = 7.8; // how wide one of its letters is, about
const BESIDE = 19; // and what's around those
const CELL = 0.8; // the grid the circles are set on, in px
const FILL = 0.71; // how much of an island its circles cover, about
const EDGE = 2.5; // an island's shape: 2 is an ellipse, more is nearer a box
const BOX = 3.38; // the area of that shape, when it's 2 wide and 2 high
const BAND = 22; // how far in from an island's edge a circle may still fill a gap, in px
const MOST = 1.35; // the largest a circle gets, where there are few: this times the square root of its steps
const LARGE = 2; // the same where it has a window's height to fill
const OVER = 1.05; // how much higher it comes out than planned, at times

// A thread to set down, or a subagent, and around it those it started. `need`: the room for all of them, as a radius.
interface Family extends Circle {
  need: number;
  around: Family[];
}
const sizeOf = (steps: number, k: number, least: number): number => Math.max(least, k * Math.sqrt(steps));
const circle = (r: number): Family => ({ x: 0, y: 0, r, need: r, around: [] });

/* ---------- one island ---------- */

// Its families set down in order, each as near the middle as there's room. `a`, `b`: half the size it should come to.
function settle(families: Family[], a: number, b: number, gap: number): void {
  const widest = Math.max(0, ...families.map((f) => f.need)) + gap;
  for (let more = 1.3; !setIn(families, a, b, gap, Math.max(a * more, widest + 2), Math.max(b * more, widest + 2)); ) more *= 1.3;
}
// On a grid of how far each point is from the nearest circle, which goes `across` and `down` from the middle. False
// when that had no room for them.
function setIn(families: Family[], a: number, b: number, gap: number, across: number, down: number): boolean {
  const [cx, cy] = [Math.ceil(across / CELL), Math.ceil(down / CELL)];
  const [w, h] = [2 * cx + 1, 2 * cy + 1];
  // The points from the middle out, on the island's own shape, by how far out they are: 1 at the edge it should come to.
  const RINGS = 6000;
  const [xs, ys] = [Float64Array.from({ length: w }, (_, i) => ((Math.abs(i - cx) * CELL) / a) ** EDGE), Float64Array.from({ length: h }, (_, j) => ((Math.abs(j - cy) * CELL) / b) ** EDGE)];
  const scale = (RINGS - 1) / Math.sqrt(xs[0] + ys[0]);
  const starts = new Uint32Array(RINGS + 1);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) starts[((Math.sqrt(xs[i] + ys[j]) * scale) | 0) + 1]++;
  for (let s = 0; s < RINGS; s++) starts[s + 1] += starts[s];
  const order = new Uint32Array(w * h);
  const next = starts.slice();
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) order[next[(Math.sqrt(xs[i] + ys[j]) * scale) | 0]++] = j * w + i;

  const clear = new Float32Array(w * h).fill(Infinity);
  let full = 0;
  const fits = (c: number, r: number): boolean => {
    if (clear[c] < r + gap) return false;
    const [i, j, n] = [c % w, (c / w) | 0, r / CELL];
    return i >= n && j >= n && i + n < w && j + n < h;
  };
  // `reach`: no circle still to come needs to know of this one from further than that.
  const put = (f: Family, c: number, reach: number): void => {
    const [i, j, n] = [c % w, (c / w) | 0, Math.ceil((f.r + reach) / CELL)];
    f.x = (i - cx) * CELL;
    f.y = (j - cy) * CELL;
    full += Math.PI * (f.r + gap / 2) ** 2;
    for (let y = Math.max(0, j - n); y <= Math.min(h - 1, j + n); y++)
      for (let x = Math.max(0, i - n); x <= Math.min(w - 1, i + n); x++) {
        const d = Math.sqrt((x - i) * (x - i) + (y - j) * (y - j)) * CELL - f.r;
        if (d < clear[y * w + x]) clear[y * w + x] = d;
      }
  };
  // The nearest to the middle, but in no gap far inside, so the middle stays the oldest.
  const inward = (r: number): number => {
    const edge = Math.max(0, Math.sqrt(full / (FILL * BOX * a * b)) - BAND / Math.max(a, b));
    let o = starts[Math.min(RINGS - 1, (Math.sqrt(edge ** EDGE) * scale) | 0)];
    while (o < order.length && !fits(order[o], r)) o++;
    return o < order.length ? order[o] : -1;
  };
  // The nearest to the one that started it.
  const beside = (c: number, from: number, r: number): number => {
    const [i, j] = [c % w, (c / w) | 0];
    const all = points();
    for (let p = all.from[Math.min(REACH, Math.ceil(from / CELL))]; p < all.x.length; p++) {
      const [x, y] = [i + all.x[p], j + all.y[p]];
      if (x >= 0 && y >= 0 && x < w && y < h && fits(y * w + x, r)) return y * w + x;
    }
    return -1;
  };
  const surround = (f: Family, c: number, reach: number): boolean =>
    f.around.every((g) => {
      const near = beside(c, f.r + g.need + gap, g.need);
      const at = near < 0 ? inward(g.need) : near;
      if (at < 0) return false;
      put(g, at, reach);
      return surround(g, at, reach);
    });
  const reaches = new Float64Array(families.length);
  for (let i = families.length - 1; i >= 0; i--) reaches[i] = Math.max(families[i].need + gap, reaches[i + 1] || 0);
  return families.every((f, i) => {
    const at = inward(f.need);
    if (at < 0) return false;
    put(f, at, reaches[i]);
    return surround(f, at, reaches[i]);
  });
}
// The points around one, the nearest first, and where those a distance away begin.
const REACH = 140;
let near: { x: Int16Array; y: Int16Array; from: Uint32Array } | null = null;
function points() {
  if (near) return near;
  const list: [number, number, number][] = [];
  for (let y = -REACH; y <= REACH; y++) for (let x = -REACH; x <= REACH; x++) if (x * x + y * y <= REACH * REACH) list.push([x, y, x * x + y * y]);
  list.sort((p, q) => p[2] - q[2]);
  const from = new Uint32Array(REACH + 1);
  for (let d = 0, p = 0; d <= REACH; d++) {
    while (p < list.length - 1 && list[p][2] < d * d) p++;
    from[d] = p;
  }
  return (near = { x: Int16Array.from(list, (p) => p[0]), y: Int16Array.from(list, (p) => p[1]), from });
}

/* ---------- the islands beside each other ---------- */

// Boxes of these areas filling one `w` wide, each as near a square as it gets, in strips off its longer side. `lean`:
// how much longer than wide what's left is before a strip goes across it.
interface Strip {
  down: boolean; // one under another, the strip at the left of what's after it; else side by side, over it
  boxes: { i: number; w: number; h: number }[];
}
const bySize = (areas: number[]): number[] => areas.map((_, i) => i).sort((i, j) => areas[j] - areas[i]);
function strips(areas: number[], w: number, lean: number): Strip[] {
  const out: Strip[] = [];
  const order = bySize(areas);
  let [left, high] = [w, areas.reduce((x, y) => x + y, 0) / w];
  for (let at = 0; at < order.length; ) {
    const down = left * lean > high;
    const side = down ? high : left;
    let [n, sum, worst] = [0, 0, Infinity];
    while (at + n < order.length) {
      const all = sum + areas[order[at + n]];
      const thick = all / side;
      const of = order.slice(at, at + n + 1).map((i) => areas[i] / thick / thick);
      const now = Math.max(...of.map((x) => Math.max(x, 1 / x)));
      if (now > worst) break;
      [n, sum, worst] = [n + 1, all, now];
    }
    const thick = sum / side;
    out.push({ down, boxes: order.slice(at, at + n).map((i) => ({ i, w: down ? thick : areas[i] / thick, h: down ? areas[i] / thick : thick })) });
    if (down) left -= thick;
    else high -= thick;
    at += n;
  }
  return out;
}
// Or one after another in as many rows as that takes, which leaves room for the names of small ones.
interface Size {
  w: number;
  h: number;
}
function rows(sizes: Size[], w: number): Strip[] {
  const out: Strip[] = [];
  let left = 0;
  for (const i of bySize(sizes.map((o) => o.w * o.h))) {
    if (sizes[i].w > left) {
      out.push({ down: false, boxes: [] });
      left = w;
    }
    out.at(-1).boxes.push({ i, ...sizes[i] });
    left -= sizes[i].w;
  }
  return out;
}
// How wide and high those come out with islands of these sizes in them.
const thickOf = (down: boolean, own: Size[]): number => Math.max(...own.map((o) => (down ? o.w : o.h)));
const longOf = (down: boolean, own: Size[]): number => own.reduce((sum, o) => sum + (down ? o.h : o.w), 0);
function measure(all: Strip[], outer: (i: number) => Size, apart: number): Size {
  return all.reduceRight<Size | null>((rest, { down, boxes }) => {
    const own = boxes.map((b) => outer(b.i));
    const [thick, long] = [thickOf(down, own), longOf(down, own) + apart * (own.length - 1)];
    if (!rest) return down ? { w: thick, h: long } : { w: long, h: thick };
    return down ? { w: thick + apart + rest.w, h: Math.max(long, rest.h) } : { w: Math.max(long, rest.w), h: thick + apart + rest.h };
  }, null);
}

// `high`: how high it should come to, where a window has room beside it for all of it. Without, as high as it takes for
// circles that are easy to tell apart.
export function layoutRings(q: Pick<RingsQ, "threads" | "projects">, width: number, high = 0): RingsLayout {
  const phone = width < 520;
  const [gap, apart, floor] = phone ? [1, 14, 1.3] : [1.4, 22, 1.7];
  const count = q.projects.map((_, p) => q.threads.filter((t) => t.project === p).length);
  // Room for its name, up to a point: a longer one is cut short.
  const nameWide = q.projects.map((x, p) => Math.min(phone ? 138 : 160, ((x.rest ? 7 : x.name.length || 12) + String(count[p]).length) * LETTER + BESIDE));

  // All of it is made as wide as there's room for, but for the names, which stay as large as they are: `names` is how
  // much smaller the rest gets.
  const outerOf = (size: Size[], names: number) => (i: number) => ({ w: Math.max(size[i].w, nameWide[i] / names), h: size[i].h + NAME / names });
  const fit = (boxes: Strip[], size: Size[]) => {
    const wide = (names: number) => measure(boxes, outerOf(size, names), apart).w * names;
    let [names, top] = wide(1) <= width ? [1, 1] : [0.5, 1];
    for (let i = 0; i < 16 && names < top; i++) wide((names + top) / 2) <= width ? (names = (names + top) / 2) : (top = (names + top) / 2);
    const outer = outerOf(size, names);
    const whole = measure(boxes, outer, apart);
    return { names, outer, whole, s: Math.min(1, width / whole.w) };
  };

  // What each island's circles take, by how large those are.
  const least = floor + gap / 2;
  const needOf = (k: number): number[] => {
    const sum = q.projects.map(() => 0);
    for (const t of q.threads) sum[t.project] += (sizeOf(t.steps, k, floor) + gap / 2) ** 2 + (t.subs?.length || 0) * least ** 2;
    return sum.map((n) => (n * Math.PI) / FILL);
  };
  // Each island's shape comes from a box with room for it and its name, and the space around both. Of a few ways to
  // set those beside each other, the one that leaves the circles the largest without coming to much more than `most` high.
  const planOf = (need: number[], most: number) => {
    const across = need.map((n) => 2 * Math.sqrt(n / BOX));
    const inStrips = (lean: number): Strip[] => {
      let boxes: Strip[] = [];
      let areas = need;
      for (let i = 0; i < 5; i++) {
        boxes = strips(areas, width + apart, lean);
        const next = need.slice();
        for (const b of boxes.flatMap((s) => s.boxes)) next[b.i] = Math.max(need[b.i] * (4 / BOX) + b.w * (NAME + apart) + Math.max(0, b.h - NAME - apart) * apart, (nameWide[b.i] + apart) * b.h);
        areas = next;
      }
      return boxes;
    };
    const plans = [...[1, 0.7, 1.4, 0.45, 2.2].map(inStrips), rows(across.map((d, i) => ({ w: Math.max(d, nameWide[i]) + apart, h: d + NAME + apart })), width + apart)].map((boxes) => {
      const half: { a: number; b: number }[] = [];
      for (const { i, w, h } of boxes.flatMap((s) => s.boxes)) {
        const shape = Math.min(2.2, Math.max(0.5, (w - apart) / Math.max(1, h - NAME - apart)));
        const b = Math.sqrt(need[i] / BOX / shape);
        half[i] = { a: b * shape, b };
      }
      const { s, whole } = fit(boxes, half.map(({ a, b }) => ({ w: 2 * a, h: 2 * b })));
      return { boxes, half, h: whole.h * s, good: s / Math.max(1, (whole.h * s) / most) };
    });
    return plans.reduce((best, p) => (p.good > best.good + 0.02 ? p : best));
  };

  // As large as they get without coming to more than that; or as fit in this much room.
  const room = width * width * (phone ? 1.75 : 0.8);
  const tooLarge = (k: number): boolean => (high ? planOf(needOf(k), high).h * OVER > high : needOf(k).reduce((x, y) => x + y, 0) > room);
  let [k, top] = [0, high ? LARGE : MOST];
  for (let i = 0; i < (high ? 9 : 24); i++) tooLarge((k + top) / 2) ? (top = (k + top) / 2) : (k = (k + top) / 2);
  const { boxes, half } = planOf(needOf(k), high || (1.25 * room) / width);

  const threads = q.threads.map((t) => circle(sizeOf(t.steps, k, floor)));
  const kept = q.threads.map((t) => (t.subs || []).map(() => circle(floor)));
  const islands: Family[][] = q.projects.map(() => []);
  q.threads.forEach((t, i) => {
    threads[i].around.push(...kept[i]);
    // Started by one of the same project, before it: beside that one.
    if (t.from !== undefined && t.from < i && q.threads[t.from].project === t.project) threads[t.from].around.push(threads[i]);
    else islands[t.project].push(threads[i]);
  });
  for (const f of [...threads].reverse()) f.need = Math.sqrt(f.r ** 2 + f.around.reduce((sum, g) => sum + (g.need + gap / 2) ** 2, 0) / 0.66);
  const size: (Size & { x: number; y: number })[] = islands.map((list, i) => {
    settle(list, half[i].a, half[i].b, gap);
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    const take = (all: Family[]): void =>
      all.forEach(({ x, y, r, around }) => {
        [x0, x1, y0, y1] = [Math.min(x0, x - r), Math.max(x1, x + r), Math.min(y0, y - r), Math.max(y1, y + r)];
        take(around);
      });
    take(list);
    return { w: x1 - x0, h: y1 - y0, x: x0, y: y0 };
  });

  // Beside each other as they came out, which is about the size of their boxes.
  const { names, outer, whole, s } = fit(boxes, size);
  const found: Island[] = [];
  // In the room there is, what's left over shared out between them.
  const set = (at: number, x: number, y: number, w: number, h: number): void => {
    if (at === boxes.length) return;
    const { down, boxes: list } = boxes[at];
    const own = list.map((b) => outer(b.i));
    const [used, thick] = [longOf(down, own), thickOf(down, own)];
    const long = down ? h : w;
    const between = list.length > 1 ? Math.min(apart * 3, (long - used) / (list.length - 1)) : 0;
    let along = (long - used - between * (list.length - 1)) / 2;
    list.forEach(({ i }, n) => {
      const o = own[n];
      const [ox, oy] = down ? [x + (thick - o.w) / 2, y + along] : [x + along, y + (thick - o.h) / 2];
      along += (down ? o.h : o.w) + between;
      const [dx, dy] = [ox + (o.w - size[i].w) / 2 - size[i].x, oy + NAME / names - size[i].y];
      const move = (all: Family[]) => all.forEach((f) => ((f.x = (f.x + dx) * s), (f.y = (f.y + dy) * s), (f.r *= s), move(f.around)));
      move(islands[i]);
      found[i] = { x: (ox + o.w / 2) * s, y: (oy + NAME / names) * s, w: size[i].w * s, h: size[i].h * s, room: o.w * s };
    });
    if (down) set(at + 1, x + thick + apart, y, w - thick - apart, h);
    else set(at + 1, x, y + thick + apart, w, h - thick - apart);
  };
  set(0, Math.max(0, (width - whole.w) / 2), 0, whole.w, whole.h);
  const plain = ({ x, y, r }: Family): Circle => ({ x, y, r });
  return { w: width, h: whole.h * s, k: k * s, least: floor * s, threads: threads.map(plain), subs: kept.map((list) => list.map(plain)), islands: found };
}
