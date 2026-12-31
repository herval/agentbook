// Two changes of one doc, put together (design/typing-together.md): `base` is the text both started from, `a` and `b`
// what each made of it. The server does it when a save, or an agent's write, started from an older version than the doc
// has now, and when two of your machines changed a doc apart (notes-hubs.ts); the page, when the doc changed while you
// were typing in it.
//
// A doc is a list of blocks (notes-md.ts). Each block of `base` is paired with what it became on each side (the same, its
// words changed, split in two, joined with the next, moved, or gone), and then they're put together a block at a time:
// - Different blocks, or different words of one: both changes.
// - The same words: `b`'s stay, and `a`'s are handed back (`clashes`), for who asked to keep beside them.
// - Taken out by one, changed by the other: the changed one stays. Moved by one, changed by the other: both.
// - Something added by each at the same place: both, `b`'s first.
// So no words either of them wrote are lost, and none are there twice. What neither changed stays as it's written.

import { joinBlocks, joinParts, parseBlocks, partsOf as read } from "./notes-md.ts";
import type { Block, Part as Written } from "./notes-md.ts";

// A change of the same words: the block as it stays (`kept`, from `b`), as it would have been (`other`, from `a`), and
// where the kept one ends in the text.
export interface Clash {
  kept: string;
  other: string;
  end: number;
}
export interface Merged {
  text: string;
  clashes: Clash[];
  // The blocks in which both changed something, as the text has them.
  met: string[];
}
// A block as its text has it. What's compared is its markdown on its own as this app writes it (`k`), so one that's written
// otherwise ("* " for a list, another number) is the same; `w` is that as it's written. A mark for each item it's in comes
// first in both.
interface Part extends Written {
  k: string;
  w: string;
}
const DEEP = "\v";
const partOf = (p: Written): Part => {
  const deep = DEEP.repeat(p.b.depth || 0);
  const k = deep + joinBlocks([{ ...p.b, depth: 0, start: 1 }]).trimEnd();
  return { ...p, k, w: p.src ? deep + p.src.map((l) => l.replace(/^[ \t]+/, (x) => " ".repeat(Math.max(0, x.length - p.at!)))).join("\n") : k };
};
const partsOf = (md: string): Part[] => {
  const all = read(md).map(partOf);
  all.forEach((p, i) => (p.prev = all[i - 1]));
  return all;
};
// Blocks from what's compared.
function parse(k: string): Part[] {
  const deep: number[] = [];
  const text = k.split("\n").map((l, i) => l.replace(/^\v+/, (x) => ((deep[i] = x.length), ""))).join("\n");
  return read(text).map((p) => partOf({ ...p, b: { ...p.b, ...(p.b.depth || deep[p.line!] ? { depth: (deep[p.line!] || 0) + (p.b.depth || 0) } : {}) } }));
}

/* ---------- what changed between two lists ---------- */

// Words, the spaces between them, and each other character on its own.
const toks = (s: string): string[] => s.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) || [];
const isWord = (t: string) => /[\p{L}\p{N}_]/u.test(t);
// [from, to) of `a` replaced by `put`.
interface Hunk {
  from: number;
  to: number;
  put: string[];
}
const CELLS = 4e6; // past this many pairs to compare, all of what changed is one hunk
export function hunks(a: string[], b: string[]): Hunk[] {
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) ea--, eb--;
  const n = ea - s;
  const m = eb - s;
  if (!n && !m) return [];
  if (n * m > CELLS) return [{ from: s, to: ea, put: b.slice(s, eb) }];
  // The longest run of what both have, from each pair of places on.
  const w = m + 1;
  const run = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) run[i * w + j] = a[s + i] === b[s + j] ? run[(i + 1) * w + j + 1] + 1 : Math.max(run[(i + 1) * w + j], run[i * w + j + 1]);
  const out: Hunk[] = [];
  let cur: Hunk | null = null;
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && a[s + i] === b[s + j]) {
      cur = null;
      i++;
      j++;
      continue;
    }
    if (!cur) out.push((cur = { from: s + i, to: s + i, put: [] }));
    if (j < m && (i >= n || run[i * w + j + 1] >= run[(i + 1) * w + j])) cur.put.push(b[s + j++]);
    else cur.to = s + ++i;
  }
  return out;
}
// The same for words: changes with next to nothing left between them are one, so a sentence written again isn't taken
// for a few words here and there.
function wordHunks(a: string[], b: string[]): Hunk[] {
  const size = (h: Hunk) => Math.max(h.put.filter(isWord).length, a.slice(h.from, h.to).filter(isWord).length);
  const out: Hunk[] = [];
  for (const h of hunks(a, b)) {
    const last = out[out.length - 1];
    const between = last ? a.slice(last.to, h.from) : [];
    const words = between.filter(isWord).length;
    if (last && (last.to > last.from || h.to > h.from) && (!words || words < Math.max(size(last), size(h)) / 2)) {
      last.put.push(...between, ...h.put);
      last.to = h.to;
    } else out.push({ ...h, put: [...h.put] });
  }
  return out;
}
const added = (h: Hunk) => h.from === h.to;
// Two sides' changes of one list, both in it; null when they're of the same things.
function both(base: string[], x: Hunk[], y: Hunk[]): string[] | null {
  const all: Hunk[] = [...y];
  for (const h of x) {
    if (y.some((o) => o.from === h.from && o.to === h.to && o.put.join("\n") === h.put.join("\n"))) continue;
    if (y.some((o) => (h.from < o.to && o.from < h.to) || (h.from === o.from && h.to === o.to && !added(h)))) return null;
    const there = y.find((o) => added(o) && added(h) && o.from === h.from);
    const space = there && isWord(there.put[there.put.length - 1] || "") && isWord(h.put[0] || "") ? [" "] : [];
    // Put in after the other's, which go in later at the same place.
    all.unshift({ ...h, put: [...space, ...h.put] });
  }
  // From the end, so no place moves; at one place, what's taken out before what's put in.
  const order = all.map((h, i) => ({ h, i })).sort((p, q) => q.h.from - p.h.from || q.h.to - p.h.to || p.i - q.i);
  const out = [...base];
  for (const { h } of order) out.splice(h.from, h.to - h.from, ...h.put);
  return out;
}

/* ---------- one block, changed by both ---------- */

// Marks left open, as characters that show.
const open = (md: string) => (md.replace(/`[^`\n]+`|\*\*(?=\S)[^\n]+?\*\*|~~[^\n]+?~~|__(?=\S)[^\n]+?__/g, "").match(/\*\*|~~|__|`/g) || []).length;
function words(base: string, a: string, b: string): string | null {
  const t = toks(base);
  const out = both(t, wordHunks(t, toks(a)), wordHunks(t, toks(b)))?.join("");
  if (out == null) return null;
  // It has to be as many blocks as the side that split it has, of a kind one of them made it, with no mark left open.
  const [p, pa, pb] = [out, a, b].map((x) => parse(x).map((z) => z.b));
  const few = Math.max(pa.length, pb.length);
  if (!p.length || (p.length !== few && !(pa.length === 2 && pb.length === 2 && p.length === 3))) return null;
  if (p[0].t !== pa[0]?.t && p[0].t !== pb[0]?.t) return null;
  if (p[0].t !== "code" && open(out) > Math.max(open(a), open(b))) return null;
  if (p[0].t === "table" && new Set(out.split("\n").filter((l) => /^\s*\|/.test(l)).map((l) => l.split(/(?<!\\)\|/).length)).size > 1) return null;
  return out;
}
// A table or code: its lines as a doc's blocks are, each line by its words.
function lines(base: string, a: string, b: string): string | null {
  const kind = parse(base)[0]?.b.t;
  if ((kind !== "table" && kind !== "code") || [a, b].some((x) => parse(x)[0]?.b.t !== kind)) return null;
  const line = (k: string): Part => ({ b: { t: "line" }, k, w: k });
  const asParts = (s: string): Part[] => s.split("\n").map(line);
  const word = (o: string, p: string, q: string) => {
    const t = toks(o);
    return both(t, wordHunks(t, toks(p)), wordHunks(t, toks(q)))?.join("") ?? null;
  };
  const r = together(asParts(base), asParts(a), asParts(b), word, (k) => [line(k)]);
  const md = r.out.map((x) => x.k).join("\n");
  const got = parse(md);
  return !r.clashes.length && got.length === 1 && got[0].b.t === kind && (kind !== "table" || new Set(r.out.filter((x) => /^\s*\|/.test(x.k)).map((x) => x.k.split(/(?<!\\)\|/).length)).size === 1) ? md : null;
}

/* ---------- which block became which ---------- */

// How much of two blocks is the same words: 0 to 1.
function alike(x: string, y: string): number {
  const tx = toks(x).filter((t) => t.trim());
  const ty = toks(y).filter((t) => t.trim());
  const have = new Map<string, number>();
  for (const t of tx) have.set(t, (have.get(t) || 0) + 1);
  let n = 0;
  for (const t of ty) {
    const c = have.get(t) || 0;
    if (c) n++, have.set(t, c - 1);
  }
  return tx.length + ty.length ? (2 * n) / (tx.length + ty.length) : 1;
}
interface Paired {
  // Which block of the side each block of `base` became (-1: it's gone), and which of them are two now.
  to: number[];
  two: Set<number>;
  // The side's new blocks, by the block of `base` they come after (-1: before the first).
  after: Map<number, number[]>;
  // Blocks of `base` that are somewhere else now, with the same words.
  moved: Map<number, number>;
}
function pair(base: Part[], side: Part[]): Paired {
  const to = new Array<number>(base.length).fill(-1);
  let s = 0;
  while (s < base.length && s < side.length && base[s].k === side[s].k) to[s] = s++;
  let eb = base.length;
  let es = side.length;
  while (eb > s && es > s && base[eb - 1].k === side[es - 1].k) to[--eb] = --es;
  const n = eb - s;
  const m = es - s;
  if (n && m && n * m <= CELLS) {
    // The pairs, in order, that keep the most: the same block counts for two, one like it for how much.
    const w = m + 1;
    const best = new Float64Array((n + 1) * w);
    const like = new Float64Array(n * m);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--) {
        const [x, y] = [base[s + i], side[s + j]];
        const v = x.k === y.k ? 2 : n * m > 4e4 ? 0 : ((q) => (q > 0.4 ? q : 0))(alike(x.k, y.k));
        like[i * m + j] = v;
        best[i * w + j] = Math.max(best[(i + 1) * w + j], best[i * w + j + 1], v ? v + best[(i + 1) * w + j + 1] : 0);
      }
    for (let i = 0, j = 0; i < n && j < m; ) {
      const v = like[i * m + j];
      if (v && best[i * w + j] === v + best[(i + 1) * w + j + 1]) to[s + i++] = s + j++;
      else if (best[i * w + j] === best[(i + 1) * w + j]) i++;
      else j++;
    }
    // One block for one, between two that stayed: it was written again.
    for (let i = s; i < eb; i++) {
      if (to[i] >= 0) continue;
      const p = i ? to[i - 1] : -1;
      const q = i + 1 < base.length ? to[i + 1] : side.length;
      if ((i === 0 || p >= 0) && q >= 0 && q - p === 2) to[i] = p + 1;
    }
  }
  // Split in two (Enter in the middle of it): the two are what it became.
  const two = new Set<number>();
  const used = new Set(to);
  let lo = -1;
  for (let i = 0; i < base.length; i++) {
    lo = Math.max(lo, i ? to[i - 1] : -1);
    if (to[i] >= 0 && side[to[i]].k === base[i].k) continue;
    const hi = to.slice(i + 1).find((v) => v >= 0) ?? side.length;
    for (let j = lo + 1; j + 1 < hi; j++) {
      if ((used.has(j) && j !== to[i]) || (used.has(j + 1) && j + 1 !== to[i])) continue;
      const of = alike(base[i].k, `${side[j].k} ${side[j + 1].k}`);
      if (of <= 0.85 || of <= Math.max(alike(base[i].k, side[j].k), alike(base[i].k, side[j + 1].k))) continue;
      used.delete(to[i]);
      to[i] = j;
      two.add(i);
      used.add(j).add(j + 1);
      break;
    }
  }
  const from = new Map(to.map((j, i) => [j, i]));
  for (const i of two) from.set(to[i] + 1, i);
  const after = new Map<number, number[]>();
  let last = -1;
  side.forEach((_, j) => {
    if (from.has(j)) last = from.get(j)!;
    else after.set(last, [...(after.get(last) || []), j]);
  });
  // Moved out of the list it was in, one is no deeper than where it is now.
  const moved = new Map<number, number>();
  const spare = [...after.values()].flat();
  const flat = (p: Part) => p.k.replace(/^\v+/, "");
  to.forEach((j, i) => {
    if (j >= 0 || base[i].k.length <= 12) return;
    const free = spare.filter((x) => flat(side[x]) === flat(base[i]) && ![...moved.values()].includes(x));
    const at = free.find((x) => side[x].k === base[i].k) ?? free[0];
    if (at !== undefined) moved.set(i, at);
  });
  return { to, two, after, moved };
}
// Two blocks of `base` one side joined into one: one block for all three, so what the other did to either goes with it.
const WORDY = new Set(["p", "quote", "callout", "ul", "ol", "todo", "h1", "h2", "h3", "h4", "h5", "h6"]);
function joined(base: Part[], a: Part[], b: Part[]): [Part[], Part[], Part[]] {
  const one = (x: Part, y: Part): Part => partOf({ b: { ...x.b, md: `${x.b.md || ""} ${y.b.md || ""}`.trim() }, gap: x.gap, prev: x.prev });
  for (const [side, other, flip] of [[a, b, false], [b, a, true]] as const) {
    const p = pair(base, side);
    const q = pair(base, other);
    for (let i = 0; i + 1 < base.length; i++) {
      const [j, gone] = p.to[i] >= 0 ? [p.to[i], p.to[i + 1]] : [p.to[i + 1], p.to[i]];
      const [u, v] = [q.to[i], q.to[i + 1]];
      if (j < 0 || gone >= 0 || u < 0 || v !== u + 1 || q.two.has(i) || q.two.has(i + 1) || p.moved.size) continue;
      if (![base[i], base[i + 1], side[j], other[u], other[v]].every((x) => WORDY.has(x.b.t))) continue;
      const whole = one(base[i], base[i + 1]);
      const of = alike(side[j].k, whole.k);
      if (of <= 0.85 || of <= Math.max(alike(side[j].k, base[i].k), alike(side[j].k, base[i + 1].k))) continue;
      const base2 = [...base.slice(0, i), whole, ...base.slice(i + 2)];
      const other2 = [...other.slice(0, u), one(other[u], other[v]), ...other.slice(v + 1)];
      return flip ? joined(base2, other2, side) : joined(base2, side, other2);
    }
  }
  return [base, a, b];
}

/* ---------- all of it ---------- */

// `of`: which block of `base` it is.
type Out = Part & { clash?: string; met?: boolean; of?: number };
function together(base: Part[], a: Part[], b: Part[], word: (o: string, p: string, q: string) => string | null, parse: (k: string) => Part[]) {
  const x = pair(base, a);
  const y = pair(base, b);
  const out: Out[] = [];
  const clashes: string[] = [];
  const at = (p: Paired, side: Part[], i: number): Part[] | null => (p.to[i] < 0 ? null : p.two.has(i) ? [side[p.to[i]], side[p.to[i] + 1]] : [side[p.to[i]]]);
  const key = (p: Part[]) => p.map((z) => z.k).join("\n\n");
  const wrote = (p: Part[]) => p.map((z) => z.w).join("\n\n");
  // A block both still have, as each has it; a list that begins there begins at the number one of them gave it.
  const meet = (i: number, p: Part[], q: Part[]): Out[] =>
    met(i, p, q).map((z, j) => {
      const start = (p[j]?.b.start === base[i].b.start ? q : p)[j]?.b.start;
      return z.b.t !== "ol" || z.b.start === start ? z : { ...z, b: { ...z.b, start } };
    });
  const met = (i: number, p: Part[], q: Part[]): Out[] => {
    const [o, w] = [base[i].k, base[i].w];
    const [kp, kq] = [key(p), key(q)];
    const [wp, wq] = [wrote(p), wrote(q)];
    // The same words: as whoever wrote them otherwise has them.
    if (kp === kq) return wp === w ? q : p;
    if (kq === o) return p;
    if (kp === o) return q;
    const m = word(w, wp, wq) ?? word(o, kp, kq);
    if (m != null) {
      // Each stands where it stood on the side that has as many.
      const from = p.length > q.length ? p : q;
      const both = m !== wp && m !== wq && m !== kp && m !== kq;
      return parse(m).map((z, j) => ({ ...z, gap: from[j]?.gap, prev: from[j]?.prev, met: both }));
    }
    clashes.push(kp);
    // What stays has its words on one line, where a suggestion can be put on them.
    const flat = (z: Part): Part => (WORDY.has(z.b.t) && z.src && z.src.length > 1 ? partOf({ b: z.b, gap: z.gap, prev: z.prev }) : z);
    return q.map((z, j) => (j === q.length - 1 ? { ...flat(z), clash: kp, met: true } : flat(z)));
  };
  const now = (i: number, all: Out[]): Out[] => all.map((z) => ({ ...z, of: i }));
  const wasAt = (p: Paired, j: number) => [...p.moved].find(([, to]) => to === j)?.[0] ?? -1;
  // What each added after block `g`, `b`'s first; one that moved there has what the other did to its words.
  const put = (g: number) => {
    const theirs = (y.after.get(g) || []).flatMap((j) => {
      const i = wasAt(y, j);
      return i < 0 || x.moved.has(i) ? [b[j]] : now(i, meet(i, at(x, a, i) || [b[j]], [b[j]]));
    });
    const mine = (x.after.get(g) || []).flatMap((j) => {
      const i = wasAt(x, j);
      return i < 0 ? [a[j]] : y.moved.has(i) ? [] : now(i, meet(i, [a[j]], at(y, b, i) || [a[j]]));
    });
    out.push(...theirs, ...mine.filter((z) => !theirs.some((t) => t.k === z.k)));
  };
  put(-1);
  base.forEach((o, i) => {
    if (!x.moved.has(i) && !y.moved.has(i)) {
      const [p, q] = [at(x, a, i), at(y, b, i)];
      if (p && q) out.push(...now(i, meet(i, p, q)));
      else if (p && key(p) !== o.k) out.push(...now(i, p));
      else if (q && key(q) !== o.k) out.push(...now(i, q));
    }
    put(i);
  });
  // Under what the one it was under became, one stands as it stood.
  const was = new Map<Written, number>(base.map((z, i) => [z, i]));
  for (const [p, side] of [[x, a], [y, b]] as const) p.to.forEach((j, i) => j >= 0 && (was.set(side[j], i), p.two.has(i) && was.set(side[j + 1], i)));
  out.forEach((z, i) => {
    const over = z.prev && was.get(z.prev);
    if (i && over !== undefined && over === out[i - 1].of) z.prev = out[i - 1];
  });
  return { out, clashes };
}
export function mergeText(base: string, a: string, b: string): Merged {
  const [o, p, q] = joined(partsOf(base), partsOf(a), partsOf(b));
  const { out } = together(o, p, q, (k, x, y) => lines(k, x, y) ?? words(k, x, y), parse);
  const { text, at } = joinParts(out, true);
  const has = (i: number) => text.slice(...at[i]);
  const clashes = out.flatMap((x, i) => (x.clash === undefined ? [] : [{ kept: has(i), other: signed(x.clash.replace(/\v/g, ""), has(i)), end: at[i][1] }]));
  return { text: `${text.replace(/\s+$/, "")}\n`, clashes, met: out.flatMap((x, i) => (x.met ? [has(i)] : [])) };
}
// An item with the sign another has, when both are of one kind of list: "3." for "1.", "*" for "-".
const LEADS = /^\s*([-*+]|\d{1,9}[.)])(?=\s)/;
function signed(md: string, as: string): string {
  const [x, y] = [LEADS.exec(md)?.[1], LEADS.exec(as)?.[1]];
  return x && y && /^\d/.test(x) === /^\d/.test(y) ? md.replace(x, y) : md;
}

// A clash as a suggestion: the fewest words of the line that stayed (`find`, at `at` in the text) and what the other had
// there. Null when a suggestion can't say it: code, a table, or more than one line.
export function asSuggestion(c: Clash): { find: string; replace: string; at: number } | null {
  const kept = c.kept.trimStart();
  const [k, o] = [parseBlocks(kept), parseBlocks(c.other)];
  if (k.length !== 1 || o.length !== 1 || !WORDY.has(k[0].t) || kept.includes("\n")) return null;
  const start = c.end - kept.length;
  const [x, y] = [toks(kept), toks(c.other)];
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let e = 0;
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++;
  // Nothing of what stayed is different: the word before goes with it, so there are words to put it on.
  while (s > 0 && !x.slice(s, x.length - e).some(isWord)) s--;
  const find = x.slice(s, x.length - e).join("");
  const replace = y.slice(s, y.length - e).join("");
  const whole = (t: string) => !open(t) && (t.match(/[[\]()$]/g) || []).length % 2 === 0;
  if (find.trim() && whole(find) && whole(replace)) return { find, replace, at: start + x.slice(0, s).join("").length };
  return { find: kept, replace: c.other, at: start };
}

/* ---------- places that move with the text ---------- */

// Every place some words are in a text.
export function placesOf(text: string, find: string): number[] {
  const out: number[] = [];
  for (let at = find ? text.indexOf(find) : -1; at >= 0; at = text.indexOf(find, at + 1)) out.push(at);
  return out;
}
// Which of the places some words are at in `now` is the `nth` they were at in `was`: the one on the line that one became,
// or the nearest to it. The words may be gone (0).
export function movedNth(was: string, now: string, find: string, nth = 0): number {
  if (was === now) return nth;
  const places = placesOf(now, find);
  if (places.length < 2) return 0;
  const at = placesOf(was, find);
  const from = at[nth] ?? at[0];
  if (from === undefined) return 0;
  const row = was.slice(0, from).split("\n").length - 1;
  let to = row;
  for (const h of hunks(was.split("\n"), now.split("\n"))) {
    if (h.to <= row) to += h.put.length - (h.to - h.from);
    else if (h.from <= row) to += Math.min(h.put.length - 1, row - h.from) - (row - h.from);
  }
  const col = from - (was.lastIndexOf("\n", from - 1) + 1);
  const far = (p: number) => Math.abs(now.slice(0, p).split("\n").length - 1 - to) * 1e6 + Math.abs(p - (now.lastIndexOf("\n", p - 1) + 1) - col);
  return places.reduce((best, p, i) => (far(p) < far(places[best]) ? i : best), 0);
}
// Where a place `off` characters into `was` is in `now`.
export function movedOff(was: string, now: string, off: number): number {
  if (was === now) return off;
  const x = toks(was);
  let pos = 0;
  let to = off;
  let i = 0;
  for (const h of hunks(x, toks(now))) {
    for (; i < h.from; i++) pos += x[i].length;
    if (pos >= off) break;
    const gone = x.slice(h.from, h.to).join("").length;
    const put = h.put.join("").length;
    // Inside words that were replaced: as far in as it can be.
    to += pos + gone <= off ? put - gone : Math.min(put, off - pos) - (off - pos);
    if (pos + gone > off) break;
  }
  return Math.max(0, Math.min(now.length, to));
}
