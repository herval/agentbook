// What a Sheet says of its cells beside what they hold: charts, colors by a rule (conditional formats) and merged cells.
// People make them in its page, where @open-relics/react's editor keeps them right, and other apps bring them. They name
// cells by addresses, which a formula doesn't (./sheet-refs.ts). So as an agent puts in, moves and takes out rows and columns
// (./sheet-edits.ts), each is said again here, to go on naming the cells it did: by the rules of the page's editor.

import { COLUMNS_MAX, address, areaOf, isObj, isSpill, letters, rangeOf, valueOf } from "./sheet.ts";
import type { Area, Cell, SheetRow, Tab } from "./sheet.ts";
import { rowsIn } from "./sheet-book.ts";
import type { Book } from "./sheet-book.ts";
import { addressed, hasIds, indexOf, kept, piecesOf, refSaid, refsIn } from "./sheet-refs.ts";
import { shownIn } from "./sheet-values.ts";

type Thing = Record<string, unknown>;
// What there is in the place of a formula's cells now, by their ids (null: what there was). `cell`: the one the formula is in.
export type Say = (formula: string, tab: string, cell?: { row: string; column: string }) => string | null;

// Something with other fields: the same one where they're what it had. undefined takes one out.
function withFields<T extends object>(one: T, fields: Thing): T {
  const its = one as Thing;
  if (Object.entries(fields).every(([k, v]) => its[k] === v)) return one;
  return Object.fromEntries(Object.entries({ ...its, ...fields }).filter(([, v]) => v !== undefined)) as T;
}
// A list with each of its things as `to` has it, null being gone: the same list where they all stay, undefined for none.
function each(list: unknown, to: (one: Thing) => Thing | null): unknown {
  if (!Array.isArray(list)) return list;
  const now = list.flatMap((one: unknown) => ((x) => (x === null ? [] : [x]))(isObj(one) ? to(one) : one));
  return now.length === list.length && now.every((x, i) => x === list[i]) ? list : now.length ? now : undefined;
}

/* ---------- merged cells ---------- */

export interface Merged {
  row: string;
  column: string;
  area: Area;
}
const many = (v: unknown): number => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 1);
const meet = (a: Area, b: Area): boolean => a.top <= b.bottom && b.top <= a.bottom && a.left <= b.right && b.left <= a.right;
// A tab's merged cells: each is its first cell's, whose row says how many rows and columns there are of it. Of two that
// overlap the page has the first one alone, so the other is only here with `all`.
export function mergedIn(book: Book, tab: string, all = false): Merged[] {
  const columns = new Map(book.shape.tabs.find((t) => t.id === tab)?.columns.map((c, x) => [c.id, x]));
  const rows = rowsIn(book, tab);
  const out: Merged[] = [];
  rows.forEach((r, y) => {
    const { merged } = r as SheetRow & { merged?: unknown };
    if (!isObj(merged)) return;
    for (const [column, size] of Object.entries(merged).sort(([a], [b]) => (columns.get(a) ?? 0) - (columns.get(b) ?? 0))) {
      const x = columns.get(column);
      if (x === undefined || !isObj(size)) continue;
      const area = { top: y, left: x, bottom: Math.min(rows.length, y + many(size.rows)) - 1, right: Math.min(columns.size, x + many(size.columns)) - 1 };
      if (all || ((area.bottom > y || area.right > x) && !out.some((m) => meet(m.area, area)))) out.push({ row: r.id, column, area });
    }
  });
  return out;
}
// Why some rows or columns can't go to a place, or null: a merged cell goes whole, and what's put inside one isn't seen.
export function apart(book: Book, tab: string, along: "rows" | "columns", from: number[], to: number): string | null {
  const moved = new Set(from);
  for (const { area } of mergedIn(book, tab)) {
    const [first, last] = along === "rows" ? [area.top, area.bottom] : [area.left, area.right];
    if (first === last) continue;
    const n = from.filter((i) => i >= first && i <= last).length;
    const said = (i: number) => (along === "rows" ? String(i + 1) : letters(i));
    const all = `${along === "rows" ? "Rows" : "Columns"} ${said(first)} to ${said(last)} share a merged cell`;
    if (n && n < last - first + 1) return `${all}: move them together.`;
    if (!moved.has(first) && to > first && to <= last) return `${all}, so nothing goes between them.`;
  }
  return null;
}
// The cells under merged ones, by "<row>/<column>", each with the address of the one that's seen there.
export function under(book: Book, tab: string): Map<string, string> {
  const out = new Map<string, string>();
  const columns = book.shape.tabs.find((t) => t.id === tab)?.columns || [];
  const rows = rowsIn(book, tab);
  for (const { area } of mergedIn(book, tab))
    for (let y = area.top; y <= area.bottom; y++)
      for (let x = area.left; x <= area.right; x++) if (y > area.top || x > area.left) out.set(`${rows[y].id}/${columns[x].id}`, address(area.top, area.left));
  return out;
}
// And why some rows can't be sorted.
export function unsortable(book: Book, tab: string, rows: Set<number>): string | null {
  const m = mergedIn(book, tab).find(({ area }) => area.bottom > area.top && Array.from({ length: area.bottom - area.top + 1 }, (_, i) => area.top + i).some((y) => rows.has(y)));
  return m ? `Rows ${m.area.top + 1} to ${m.area.bottom + 1} share a merged cell (${address(m.area.top, m.area.left)}), so they can't be sorted.` : null;
}
// Before some rows or columns are taken out: what a merged cell holds goes to the next of its own, where the first is one of
// them. Its look goes along.
export function handedOn(book: Book, tab: string, gone: { rows?: Set<number>; columns?: Set<number> }): Book {
  const columns = book.shape.tabs.find((t) => t.id === tab)!.columns;
  const rows = [...rowsIn(book, tab)] as (SheetRow & { merged?: Thing; styles?: unknown })[];
  let some = false;
  for (const { area, column } of mergedIn(book, tab, true)) {
    let [y, x] = [area.top, area.left];
    while (y <= area.bottom && gone.rows?.has(y)) y++;
    while (x <= area.right && gone.columns?.has(x)) x++;
    if (y > area.bottom || x > area.right || (y === area.top && x === area.left)) continue;
    const from = rows[area.top];
    const to = columns[x].id;
    const { [column]: size, ...less } = from.merged!;
    const { [column]: cell, ...cells } = from.cells;
    const style = isObj(from.styles) ? from.styles[column] : undefined;
    rows[area.top] = withFields(from, { cells, merged: Object.keys(less).length ? less : undefined });
    const next = rows[y];
    rows[y] = withFields(next, {
      cells: cell === undefined ? next.cells : { ...next.cells, [to]: isSpill(cell) ? cell.value : cell },
      merged: { ...next.merged, [to]: sized(size as Thing, area.bottom - y + 1, area.right - x + 1) },
      ...(style === undefined ? {} : { styles: { ...(isObj(next.styles) ? next.styles : {}), [to]: style } }),
    });
    some = true;
  }
  return some ? { shape: book.shape, rows: new Map(book.rows).set(tab, rows) } : book;
}
const sized = (was: Thing, rows: number, columns: number): Thing => withFields(was, { rows: rows > 1 ? rows : undefined, columns: columns > 1 ? columns : undefined });

/* ---------- charts, as an agent reads of them ---------- */

// What each of a tab's charts is: its title, its kind, where it lies, and the cells that it draws.
export function chartsIn(tab: Tab): object[] {
  const { charts } = tab as Tab & { charts?: unknown };
  return (Array.isArray(charts) ? charts : []).filter(isObj).map((c) => ({
    ...(typeof c.title === "string" && c.title ? { title: c.title } : {}),
    kind: c.kind ?? "line",
    at: c.at,
    ...(c.x === undefined ? {} : { x: c.x }),
    series: (Array.isArray(c.series) ? c.series : []).filter(isObj).map((s) => s.values),
  }));
}

/* ---------- where each is now ---------- */

const LOST = "#REF!";
const NONE: ReadonlySet<string> = new Set();
// A workbook that an edit has been made in, whose charts, colors by a rule and merged cells name the cells they did. One
// whose cells are all gone goes too, and so does a chart that has no numbers left. `put`: the rows or columns that were put in,
// or moved.
export function followed(was: Book, now: Book, say: Say, put = NONE): Book {
  // A range where its cells are now: what it was where that isn't a range, or they're where they were; null: gone.
  const range = (said: unknown, own: string): unknown => {
    if (typeof said !== "string") return said;
    const pieces = piecesOf(`=${said}`);
    if (pieces.length !== 2 || typeof pieces[1].piece === "string") return said;
    const k = kept(`=${said}`, own, was);
    if (!hasIds(k)) return said;
    const to = addressed(say(k, own) ?? k, own, now);
    return to.includes(LOST) ? null : to === addressed(k, own, was) ? said : to.slice(1);
  };
  // Where a chart lies. As rows or columns are only moved about it's as large as it was: it goes with all of its own, or
  // stays.
  const place = (at: unknown, own: string): unknown => {
    const [a, b] = [areaOf(at), areaOf(range(at, own))];
    if (!a || !b) return at;
    const [[t0, t1], [n0, n1]] = [was, now].map((book) => [rowsIn(book, own).length, book.shape.tabs.find((t) => t.id === own)!.columns.length]);
    const isSame = b.bottom - b.top === a.bottom - a.top && b.right - b.left === a.right - a.left;
    return isSame || t0 !== n0 || t1 !== n1 ? rangeOf(b) : at;
  };
  const chart = (c: Thing, own: string): Thing | null => {
    const x = range(c.x, own);
    const had: unknown[] = []; // where the numbers of each of its lines were
    const series = each(c.series, (s) => ((values) => (values === null ? null : (had.push(s.values), withFields(s, { values }))))(range(s.values, own)));
    if ((series === undefined && c.series !== undefined) || (x === null && c.kind === "scatter")) return null;
    return called(withFields(c, { series, x: x ?? undefined, at: place(c.at, own) }), { x: x === null ? undefined : c.x, series: had }, own, was, now, put);
  };
  const tabs = now.shape.tabs.map((t): Tab => {
    const before = was.shape.tabs.find((b) => b.id === t.id);
    const { charts, conditionalFormats } = t as Tab & { charts?: unknown; conditionalFormats?: unknown };
    if (!before || (!charts && !conditionalFormats)) return t;
    const gone = new Set(before.columns.map((c) => c.id));
    for (const c of t.columns) gone.delete(c.id);
    return withFields(t, {
      charts: each(charts, (c) => chart(c, t.id)),
      conditionalFormats: each(conditionalFormats, (f) => ((to) => (to === null || testsOf(f).some((id) => gone.has(id)) ? null : withFields(f, { range: to })))(range(f.range, t.id))),
    });
  });
  const rows = new Map(now.rows);
  for (const t of now.shape.tabs) {
    const before = was.shape.tabs.find((b) => b.id === t.id);
    const list = rowsIn(now, t.id);
    if (!before || (list === rowsIn(was, t.id) && t.columns === before.columns)) continue;
    const [at, columns] = [indexOf(list), new Map(t.columns.map((c, x) => [c.id, x]))];
    const next = new Map<string, Thing>(); // each row's merged cells, by the row's id
    for (const { row, column, area } of mergedIn(was, t.id, true)) {
      const y = at.get(row);
      if (y === undefined) continue;
      const { merged } = list[y] as SheetRow & { merged?: Thing };
      const k = kept(`=${rangeOf(area)}`, t.id, was);
      const to = areaOf(addressed(say(k, t.id) ?? k, t.id, now).slice(1));
      const had = next.get(row) || merged || {};
      const { [column]: size, ...less } = had;
      const x = columns.get(column);
      const [down, right] = to && x !== undefined ? [to.top === y ? to.bottom - y + 1 : 1, to.left === x ? to.right - x + 1 : 1] : [1, 1];
      if (isObj(size) && down === many(size.rows) && right === many(size.columns)) continue;
      next.set(row, down * right > 1 ? { ...had, [column]: sized(size as Thing, down, right) } : less);
    }
    if (next.size) rows.set(t.id, list.map((r) => ((m) => (m ? withFields(r, { merged: Object.keys(m).length ? m : undefined }) : r))(next.get(r.id))));
  }
  const same = tabs.every((t, i) => t === now.shape.tabs[i]);
  return { shape: same ? now.shape : { ...now.shape, tabs }, rows };
}

/* ---------- a chart's names ---------- */

// Some of a chart's cells, one after the other from its `first` to its `last`: down a column, or `across` a row, that being
// the one `at`.
interface Line {
  tab: Tab;
  across: boolean;
  at: number;
  first: number;
  last: number;
}
function lineOf(said: unknown, own: string, book: Book): Line | null {
  const [ref] = typeof said === "string" ? refsIn(`=${said}`) : [];
  const tab = ref && book.shape.tabs.find((t) => (ref.tab === null ? t.id === own : t.name.toLowerCase() === ref.tab.toLowerCase()));
  if (!tab) return null;
  const { top, left, bottom, right } = ref.area;
  const across = top === bottom && right > left;
  return { tab, across, at: across ? top : left, first: across ? left : top, last: across ? right : bottom };
}
const alongOf = (line: Line, book: Book): readonly { id: string; head?: true }[] => (line.across ? line.tab.columns : rowsIn(book, line.tab.id));
const beside = (a: Line, b: Line): boolean => a.tab.id === b.tab.id && a.across === b.across && a.first === b.first;
// What's in the cell before a line's first, which the line is called by: in the merged one there, where there is one.
function headOf(line: Line, book: Book): { cell: Cell | undefined; says: string } {
  let [y, x] = line.across ? [line.at, line.first - 1] : [line.first - 1, line.at];
  const over = mergedIn(book, line.tab.id).find((m) => meet(m.area, { top: y, bottom: y, left: x, right: x }))?.area;
  if (over) [y, x] = [over.top, over.left];
  const [row, column] = [rowsIn(book, line.tab.id)[y], line.tab.columns[x]];
  const cell = row && column ? row.cells[column.id] : undefined;
  return { cell, says: column ? shownIn(cell, row?.head ? null : column, book.shape.locale).trim().slice(0, 100) : "" };
}
// A number isn't what other numbers are called, unless it's a year.
const isOff = (cell: Cell | undefined): boolean => ((n) => typeof n === "number" && !(Number.isInteger(n) && n >= 1900 && n <= 2100))(((v) => (isObj(v) && "number" in v ? v.number : v))(valueOf(cell)));
const placeName = (line: Line): string => (line.across ? `Row ${line.at + 1}` : `Column ${letters(line.at)}`);
// What a line is called where the cell right before it can't say so: what the nearest header does, or where it is.
function nameFor(line: Line, book: Book): string {
  for (let first = line.first - 1; first > 0; first--) {
    const { cell, says } = headOf({ ...line, first }, book);
    if (says && !isOff(cell)) return says;
  }
  return placeName(line);
}
// A line that has no name of its own is called what the cell right before its numbers says, its header. So where something
// else is there after an edit:
// - Rows that were `put` between a header and its numbers are the chart's as well, as they are in a table with that header.
// - Else a line has what it was called as its name, but where another header is in between: then it's called what that says.
// - What some other number says that has come there isn't one.
// `had`: where its cells were in `was`.
function called(chart: Thing, had: { x: unknown; series: unknown[] }, own: string, was: Book, now: Book, put: ReadonlySet<string>): Thing {
  if (!Array.isArray(chart.series)) return chart;
  // `head`: where the cell that was before a line is now, along it.
  const lineFrom = (said: unknown, then: unknown): { to: Line; from: Line; head: number } | null => {
    const [to, from] = [lineOf(said, own, now), lineOf(then, own, was)];
    if (!to || !from) return null;
    const id = alongOf(from, was)[from.first - 1]?.id;
    return { to, from, head: id !== undefined && to.tab.id === from.tab.id && to.across === from.across ? alongOf(to, now).findIndex((one) => one.id === id) : -1 };
  };
  const series = chart.series.filter(isObj);
  const lines = series.map((s, i) => lineFrom(s.values, had.series[i]));
  const isNamed = (s: Thing): boolean => typeof s.name === "string" && !!s.name;

  // All that a chart has of a table starts in one row.
  const all = [...(chart.x === undefined ? [] : [lineFrom(chart.x, had.x)]), ...lines];
  const [one] = all;
  if (one && one.head >= 0 && one.head < one.to.first - 1 && all.every((l) => !!l && beside(l.to, one.to) && beside(l.from, one.from))) {
    const its = new Set(alongOf(one.from, was).slice(one.from.first, one.from.last + 1).map((r) => r.id));
    const isIts = alongOf(one.to, now).slice(one.head + 1, one.to.first).every((r) => !r.head && (put.has(r.id) || its.has(r.id)));
    if (isIts && lines.some((l, i) => !isNamed(series[i]) && ((says) => says && says !== headOf(l!.to, now).says)(headOf(l!.from, was).says))) {
      const from = (said: unknown) => startingAt(said, one.to.across, one.head + 1);
      return withFields(chart, { x: from(chart.x), series: chart.series.map((s: unknown) => (isObj(s) ? { ...s, values: from(s.values) } : s)) });
    }
  }
  return withFields(chart, {
    series: each(chart.series, (s) => {
      const l = lines[series.indexOf(s)];
      if (!l) return s;
      // A name that only says where its numbers are goes on doing that.
      if (isNamed(s)) return s.name === placeName(l.from) ? withFields(s, { name: placeName(l.to) }) : s;
      const [before, after] = [headOf(l.from, was), headOf(l.to, now)];
      const isAway = l.head >= 0 && l.head !== l.to.first - 1 && !alongOf(l.to, now).slice(l.head + 1, l.to.first).some((r) => r.head);
      const name = isAway && before.says && !isOff(before.cell) ? before.says : isOff(after.cell) && !isOff(before.cell) ? nameFor(l.to, now) : "";
      return name && name !== after.says ? { ...s, name } : s;
    }),
  });
}
// A range that starts at another row, or another column.
function startingAt(said: unknown, across: boolean, first: number): unknown {
  const p = typeof said === "string" ? piecesOf(`=${said}`)[1]?.piece : undefined;
  if (!p || typeof p === "string") return said;
  return refSaid({ ...p, a: { ...p.a, ...(across ? { col: first } : { row: first }) }, b: p.b || p.a });
}

/* ---------- a chart's place ---------- */

// Which cells of a tab have something in them, or in the merged one over them.
function filledIn(book: Book, tab: Tab): (a: Area) => boolean {
  const rows = rowsIn(book, tab.id);
  const merged = mergedIn(book, tab.id).filter((m) => valueOf(rows[m.area.top].cells[m.column]) != null);
  return (a) => merged.some((m) => meet(m.area, a)) || rows.slice(a.top, a.bottom + 1).some((r) => tab.columns.slice(a.left, a.right + 1).some((c) => valueOf(r.cells[c.id]) != null));
}
const WIDE = 3.3; // rows that a column is as wide as
// A workbook whose charts aren't over anything that they weren't over in `was`: one that is goes to the free place nearest to
// its own, so that what was written there is seen.
export function uncovered(was: Book, now: Book): Book {
  let out = now;
  for (const t of now.shape.tabs) {
    const { charts } = t as Tab & { charts?: unknown };
    const before = was.shape.tabs.find((b) => b.id === t.id) as (Tab & { charts?: unknown }) | undefined;
    if (!Array.isArray(charts) || (before === t && rowsIn(was, t.id) === rowsIn(now, t.id))) continue;
    const [isFilled, wasFilled] = [filledIn(now, t), before && filledIn(was, before)];
    const lay = new Map((Array.isArray(before?.charts) ? before.charts : []).filter(isObj).map((c) => [c.id, areaOf(c.at)]));
    const areas: (Area | null)[] = charts.map((c) => (isObj(c) ? areaOf(c.at) : null));
    const rows = rowsIn(now, t.id).length;
    let some = false;
    areas.forEach((a, i) => {
      const old = lay.get((charts[i] as Thing).id);
      if (!a || !isFilled(a) || (old && wasFilled?.(old))) return;
      const [height, width] = [a.bottom - a.top, a.right - a.left];
      const others = areas.filter((o, n): o is Area => n !== i && !!o);
      const most = Math.max(rows, ...others.map((o) => o.bottom + 1));
      const room = (top: number, left: number): Area | null => ((area) => (top < 0 || isFilled(area) || others.some((o) => meet(o, area)) ? null : area))({ top, left, bottom: top + height, right: left + width });
      const last = Math.min(COLUMNS_MAX - width - 1, Math.max(a.left, t.columns.length));
      // Right of all there is, or else below that; and anything nearer.
      const beside = room(a.top, last);
      let best = beside ? { area: beside, far: Math.abs(last - a.left) * WIDE } : { area: { ...a, top: most, bottom: most + height }, far: Infinity };
      const lefts = Array.from({ length: last + 1 }, (_, x) => x).sort((x, y) => Math.abs(x - a.left) - Math.abs(y - a.left) || y - x);
      for (const left of lefts.slice(0, 80)) {
        const across = Math.abs(left - a.left) * WIDE;
        for (let n = 0; n <= most && across + n < best.far; n++) {
          const area = room(a.top + n, left) || room(a.top - n, left);
          if (area) best = { area, far: across + n };
        }
      }
      areas[i] = best.area;
      some = true;
    });
    if (!some) continue;
    const next = withFields(t, { charts: charts.map((c: unknown, i) => (areas[i] && isObj(c) ? withFields(c, { at: rangeOf(areas[i]!) === rangeOf(areaOf(c.at)!) ? c.at : rangeOf(areas[i]!) }) : c)) });
    out = { ...out, shape: { ...out.shape, tabs: out.shape.tabs.map((x) => (x === t ? next : x)) } };
  }
  return out;
}

/* ---------- a rule's columns ---------- */

// The columns a conditional format looks at besides its own.
function testsOf(rule: Thing): string[] {
  const tests = [rule.when].flat().filter(isObj);
  return tests.flatMap((t) => [t.column, ...Object.values(t).map((v) => (isObj(v) ? v.column : undefined))]).filter((id): id is string => typeof id === "string");
}
