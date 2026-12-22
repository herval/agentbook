// What a package said that agentbook has no field for, put back as an artifact goes out again (grid-package.ts,
// doc-package.ts). Three things are laid side by side: what the package said (`was`), what was kept of it as it came in
// (`kept`), and what there is now (`now`).
//
// - Nobody changed it: it goes out as the package had it.
// - Somebody did: it's what there is now, with the fields that weren't kept back in the objects they were in. One in an
//   object that's gone is gone with it.
//
// Things in a list are found by what they are, then by their name, so what moved keeps its fields and what's new gets
// none. A table's rows go by their first cell, and its cells by their column.
//
// Plain values, no Node here.

import { isObj } from "./app-rows.ts";

type Obj = Record<string, unknown>;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

export function putBack(was: unknown, kept: unknown, now: unknown): unknown {
  if (same(kept, now)) return was;
  if (isObj(was) && isObj(kept) && isObj(now)) {
    const has = (o: Obj, k: string) => Object.hasOwn(o, k);
    const of = (k: string) => (k === "rows" && isTable(was, kept, now) ? rowsBack(was, kept, now) : putBack(was[k], kept[k], now[k]));
    return Object.fromEntries([
      ...Object.keys(now).map((k) => [k, has(was, k) && has(kept, k) ? of(k) : now[k]]),
      ...Object.keys(was).filter((k) => !has(kept, k) && !has(now, k)).map((k) => [k, was[k]]),
    ]);
  }
  if (Array.isArray(was) && Array.isArray(kept) && Array.isArray(now)) {
    const from = places(kept, now);
    // Which one of the package's a kept one is: some may have been left out.
    const first = (j: number) => (was.length === kept.length ? j : nameOf(kept[j]) === undefined ? -1 : was.findIndex((x) => nameOf(x) === nameOf(kept[j])));
    return now.map((x, i) => ((j) => (j < 0 ? x : putBack(was[j], kept[from[i]], x)))(from[i] < 0 ? -1 : first(from[i])));
  }
  return now;
}

// What one in a list goes by: undefined when nothing names it.
function nameOf(v: unknown): string | undefined {
  if (Array.isArray(v)) return nameOf(v[0]);
  if (!isObj(v)) return v == null ? undefined : String(v);
  if (v.from != null && v.to != null) return JSON.stringify([v.from, v.to]);
  const name = v.id ?? v.name ?? v.title ?? v.text ?? v.x;
  return name == null || typeof name === "object" ? undefined : String(name);
}
// For each of `now`, which of `kept` it was, or -1: the same one in the same place, the same one elsewhere, one of its
// name, and in a list as long as it was, the one in its place when nothing names either.
function places(kept: unknown[], now: unknown[]): number[] {
  const at = now.map(() => -1);
  const free = new Set(kept.keys());
  const take = (i: number, j: number) => ((at[i] = j), free.delete(j));
  const by = (a: (string | undefined)[], b: (string | undefined)[]) => {
    const left = new Map<string, number[]>();
    for (const j of free) if (a[j] !== undefined) left.set(a[j]!, [...(left.get(a[j]!) || []), j]);
    b.forEach((s, i) => {
      const j = at[i] < 0 && s !== undefined ? left.get(s)?.shift() : undefined;
      if (j !== undefined) take(i, j);
    });
  };
  const [a, b] = [kept, now].map((list) => list.map((x) => JSON.stringify(x)));
  b.forEach((s, i) => s === a[i] && take(i, i));
  by(a, b);
  const [c, d] = [kept, now].map((list) => list.map(nameOf));
  by(c, d);
  if (kept.length === now.length) d.forEach((s, i) => at[i] < 0 && free.has(i) && s === undefined && c[i] === undefined && take(i, i));
  return at;
}

const isRows = (v: unknown): v is unknown[][] => Array.isArray(v) && v.every(Array.isArray);
const isTable = (was: Obj, kept: Obj, now: Obj): boolean => Array.isArray(was.rows) && isRows(kept.rows) && isRows(now.rows);
// A table's rows. A package may say one as an object, by its columns' names; it's kept as a list.
function rowsBack(was: Obj, kept: Obj, now: Obj): unknown[] {
  const names = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
  const [wasRows, keptRows, rows] = [was.rows as unknown[], kept.rows as unknown[][], now.rows as unknown[][]];
  const [had, has] = [names(kept.columns), names(now.columns)];
  const still = same(had, has);
  // A row's words for the columns, as the package has them: one may have been too long to keep.
  const called = names(was.columns).length ? names(was.columns) : had;
  // Found with their columns in the order they were in.
  const from = places(keptRows, still ? rows : rows.map((r) => had.map((c) => r[has.indexOf(c)] ?? null)));
  return rows.map((r, i) => {
    const j = from[i];
    const row = wasRows[j];
    if (j < 0 || row === undefined) return r;
    if (still && same(keptRows[j], r)) return row;
    const cells = r.map((x, k) => {
      const c = still ? k : had.indexOf(has[k]);
      const cell = c < 0 ? undefined : Array.isArray(row) ? row[c] : isObj(row) ? row[called[c]] : undefined;
      return cell === undefined ? x : putBack(cell, keptRows[j][c], x);
    });
    return isObj(row) && still ? { ...row, ...Object.fromEntries(cells.map((x, k) => [called[k], x])) } : cells;
  });
}
