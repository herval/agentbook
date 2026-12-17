// A Claude Sheet, as a Sheet of agentbook's (ab_artifact). Like a doc's, its content isn't in its files: the Docs
// connector hands it over, and only to a session that has it, so it's taken from that session's conversation record
// (claude-doc.ts, docRead). What a session reads for it: the Sheet itself, whose one tab is a `workbook`; `readSheets`,
// which lists its sheets; each sheet's filled range with `readCells`, in as many parts as that takes; and, for its
// columns' widths and formats, `readCellFormats` of its first rows.
//
// sheetOf makes its sheet.json and rows.json (shared/sheet.ts), or says what's still to read. What a Sheet here has no
// place for yet (charts, pivot tables, merged cells) is said, so it isn't taken for brought.

import { HUES, SHEET_JSON, SHEET_ROWS, areaOf, cellProblem, columnAt, isFormula, letters, rangeOf, shapeFrom, shapeText, valueOf } from "../shared/sheet.ts";
import type { Area, Cell, Column, Option, Shape, Tab, Value } from "../shared/sheet.ts";
import { formatFrom, formatNumber, shownIn } from "../shared/sheet-values.ts";

type Obj = Record<string, any>;
// What was read of one workbook: its sheets, as they were listed last, and every part of them.
export interface BookRead {
  sheets: Obj | null;
  cells: { value: Obj; asked: string }[];
  formats: Obj[];
}
export const bookRead = (): BookRead => ({ sheets: null, cells: [], formats: [] });
// One answer of the connector's about a workbook, taken in.
export function bookTakes(b: BookRead, payload: unknown, value: Obj | null | undefined): void {
  let p = payload as Obj;
  if (typeof payload === "string")
    try {
      p = JSON.parse(payload);
    } catch {
      return;
    }
  if (!value) return;
  if (p?.kind === "readSheets" && Array.isArray(value.sheets)) b.sheets = value;
  else if (p?.kind === "readCells" && value.sheet != null) b.cells.push({ value, asked: String(p.range || "") });
  else if (p?.kind === "readCellFormats" && value.sheet != null) b.formats.push(value);
}

const READ_CELLS = 10_000; // what one readCells takes
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
// The ranges something is listed over, whichever way it's listed: "C2:C9", a list of them, or { ranges }.
const rangesIn = (v: unknown): Area[] => (Array.isArray(v) ? v.flatMap(rangesIn) : v && typeof v === "object" ? rangesIn((v as Obj).ranges ?? (v as Obj).range ?? (v as Obj).cells) : ((a) => (a ? [a] : []))(areaOf(v)));

// A cell as `readCells` gives one, as it's kept here: null for nothing.
function cellOf(v: unknown): Cell | null {
  if (v == null || v === "") return null;
  if (typeof v === "string") return (v.startsWith("'") ? v.slice(1) : v) || null;
  if (typeof v !== "object") return v as number | boolean;
  const o = v as Obj;
  if ("formula" in o) {
    const value = cellOf(o.value);
    return cellOk({ formula: String(o.formula), value: (valueOf(value) as Value) ?? null });
  }
  if ("spilledFrom" in o) return ((value) => (value == null ? null : cellOk({ spill: String(o.spilledFrom), value: valueOf(value)! })))(cellOf(o.value));
  const person = (x: Obj) => ({ user: String(x.user ?? ""), name: String(x.name || "Someone") });
  if (Array.isArray(v)) return cellOk(v.map(person) as Cell);
  if ("user" in o) return person(o);
  return cellOk(o as Cell);
}
const cellOk = (c: Cell): Cell => (cellProblem(c) ? JSON.stringify(c).slice(0, 2000) : c);

const optionOf = (o: Obj): Option => {
  const c = o.color || {};
  const hue = c.hue === "magenta" ? "pink" : c.hue;
  const color = c.kind === "standard" && HUES.includes(hue) ? hue : c.kind === "rgb" && /^#[0-9a-f]{6}$/i.test(c.hex || "") ? c.hex.toLowerCase() : "";
  return { label: String(o.label ?? "").trim(), ...(color ? { color } : {}) };
};

export interface ClaudeSheet {
  files: Record<string, string>;
  notes: string[];
  rows: number;
  tabs: number;
}
// The Sheet, from what was read of its workbook; or what's left to read. `S`: what each read of it carries.
export function sheetOf(b: BookRead, S: string): ClaudeSheet | { need: string[] } | { error: string } {
  if (!b.sheets) return { need: [`its sheets: read ${S}, payload { "kind": "readSheets" }`] };
  const list = b.sheets.sheets as Obj[];
  const need: string[] = [];
  const notes: string[] = [];
  const left: string[] = [];
  const lacks: string[] = [];
  const tabs: Tab[] = [];
  const rows: Record<string, { cells: Record<string, Cell>; head?: true }[]> = {};

  for (const [n, s] of list.entries()) {
    const filled = areaOf(s.filledRange);
    const wide = filled ? filled.right + 1 : 1;
    const tall = filled ? filled.bottom + 1 : 0;
    const mine = b.cells.filter((c) => c.value.sheet === s.name);
    const grid: (Cell | null)[][] = Array.from({ length: tall }, () => []);
    // What a part covers: the range it says, or the one that was asked for when every cell there is blank.
    const had = new Uint8Array(wide * tall);
    for (const { value, asked } of mine) {
      const a = areaOf(value.range ?? asked);
      if (!a) continue;
      for (let y = a.top; y <= Math.min(a.bottom, tall - 1); y++) {
        const line = value.rows?.[y + 1] || [];
        for (let x = a.left; x <= Math.min(a.right, wide - 1); x++) {
          grid[y][x] = cellOf(line[x - a.left]);
          had[y * wide + x] = 1;
        }
      }
    }
    if (filled) {
      const per = Math.max(1, Math.floor(READ_CELLS / (filled.right - filled.left + 1)));
      const lacked = (y: number) => Array.from({ length: filled.right - filled.left + 1 }, (_, i) => had[y * wide + filled.left + i]).includes(0);
      for (let y = filled.top; y < tall; y++) {
        if (!lacked(y)) continue;
        const from = y;
        while (y < tall && y - from < per && lacked(y)) y++;
        left.push(`${JSON.stringify(s.name)} ${rangeOf({ ...filled, top: from, bottom: y - 1 })}`);
        y--;
      }
      if (!b.formats.some((f) => f.sheet === s.name)) lacks.push(`${JSON.stringify(s.name)} ${rangeOf({ top: 0, left: 0, right: wide - 1, bottom: Math.min(tall, 3) - 1 })}`);
    }
    if (left.length) continue;

    const tab: Tab = { id: `t${n + 1}`, name: nameOf(String(s.name ?? ""), tabs), columns: Array.from({ length: wide }, (_, i): Column => ({ id: `c${i + 1}` })) };
    const tables = (s.cellTables || []) as Obj[];
    const span = (v: unknown): [number, number] | null => ((m) => (m ? [Number(m[1]) - 1, Number(m[2] || m[1]) - 1] : null))(/^(\d+)(?::(\d+))?$/.exec(String(v ?? "")));
    const heads = new Set<number>();
    for (const t of tables) for (const [from, to] of [span(t.headerRows)].filter((x) => !!x)) for (let y = from; y <= to; y++) heads.add(y);
    const frozen = Number(s.lastFrozenRow) || 0;
    if (!tables.length && frozen && frozen <= 3) for (let y = 0; y < frozen; y++) heads.add(y);
    // A header at the top stays in view on claude.ai, frozen or not.
    let hold = frozen;
    while (!frozen && heads.has(hold)) hold++;
    const holds = s.lastFrozenColumn ? columnAt(String(s.lastFrozenColumn)) + 1 : 0;
    if (hold || holds) tab.frozen = { ...(hold ? { rows: hold } : {}), ...(holds ? { columns: holds } : {}) };

    const looks = b.formats.filter((f) => f.sheet === s.name);
    const widths = looks.flatMap((f) => (f.columnWidths || []) as Obj[]);
    const patterns = looks.flatMap((f) => (f.formats || []) as Obj[]).filter((f) => f.format?.numberFormat?.pattern);
    const firstRow = [...Array(tall).keys()].find((y) => !heads.has(y)) ?? 0;
    const over = (a: Area[], x: number) => a.filter((r) => r.left <= x && r.right >= x).reduce((sum, r) => sum + Math.min(r.bottom, tall - 1) - r.top + 1, 0);
    const dropdowns = new Map<string, { options: Option[]; several: boolean; at: Area[] }>();
    for (const { value } of mine)
      for (const d of (value.dropdowns || []) as Obj[]) {
        const was = dropdowns.get(d.dropdownId) || { options: ((d.options || []) as Obj[]).map(optionOf).filter((o) => o.label), several: !!d.allowsSeveral, at: [] };
        was.at.push(...rangesIn(d));
        dropdowns.set(d.dropdownId, was);
      }
    const boxes = mine.flatMap(({ value }) => rangesIn(value.checkboxes));

    tab.columns.forEach((col, x) => {
      const below = [...Array(tall).keys()].filter((y) => !heads.has(y)).map((y) => grid[y][x] ?? null);
      const has = below.filter((c) => c != null);
      const picks = [...dropdowns.values()].map((d) => ({ d, n: over(d.at, x) })).filter((p) => p.n).sort((p, q) => q.n - p.n);
      if (picks.length && picks[0].n * 2 >= has.length) {
        const options: Option[] = [];
        for (const { d } of picks) for (const o of d.options) if (!options.some((y) => y.label.toLowerCase() === o.label.toLowerCase())) options.push(o);
        Object.assign(col, { type: "dropdown", options: options.slice(0, 100), ...(picks[0].d.several ? { several: true } : {}) });
      } else if (picks.length) notes.push(`"${tab.name}", column ${letters(x)}: a dropdown on ${many(picks[0].n, "cell")} of it came as plain text.`);
      else if (boxes.length && over(boxes, x) * 2 >= has.length && over(boxes, x) && has.every((c) => typeof valueOf(c) === "boolean")) col.type = "checkbox";
      else if (has.length && has.every((c) => isKind(c, "date"))) col.type = "date";
      else if (has.length && has.every((c) => isKind(c, "user"))) col.type = "person";

      // How its numbers look: the pattern it has there, else one that shows them as they're shown.
      const said = patterns.find((f) => rangesIn(f.ranges).some((r) => r.left <= x && r.right >= x && r.top <= firstRow && r.bottom >= firstRow))?.format.numberFormat.pattern;
      const locale = String(b.sheets!.locale || "en-US");
      const looksOf = new Map<string, number>();
      let plain = 0;
      for (const c of has) {
        const v = valueOf(c);
        if (typeof v === "number") plain++;
        else if (v && typeof v === "object" && "shown" in v) {
          const f = said && formatNumber(v.number, said, locale) === v.shown ? said : formatFrom(v.number, v.shown, locale);
          if (f) looksOf.set(f, (looksOf.get(f) || 0) + 1);
        }
      }
      const [look, times] = [...looksOf].sort((p, q) => q[1] - p[1])[0] || [];
      if (look && times! >= plain) col.format = look;
      else if (said && has.some((c) => isKind(c, "date") || isKind(c, "dateTime") || isKind(c, "time"))) col.format = said;
      const given = widths.find((w) => ((a) => !!a && a.left <= x && a.right >= x)(areaOf(String(w.columns).replace(/([A-Z]+)/gi, "$11"))))?.widthInPixels;
      col.width = given ? Math.max(40, Math.min(800, Math.round(given))) : fits(grid.map((r) => shownIn(r[x], col, locale)));
      for (let y = 0; y < tall; y++) grid[y][x] = plainly(grid[y][x] ?? null, heads.has(y) ? {} : col, locale);
    });
    rows[tab.id] = grid.map((line, y) => ({ cells: Object.fromEntries(line.flatMap((c, x) => (c == null ? [] : [[tab.columns[x].id, c]]))), ...(heads.has(y) ? { head: true as const } : {}) }));
    tabs.push(tab);

    const gone = [
      s.chartCount ? many(Number(s.chartCount), "chart") : "",
      mine.some(({ value }) => value.pivotTables?.length) ? "pivot tables (their values came)" : "",
      mine.some(({ value }) => value.mergedRanges?.length) ? "merged cells (each is its own cell here)" : "",
      (s.protections || []).length ? "protections" : "",
      (s.rowGroups || []).length || (s.columnGroups || []).length ? "groups of rows and columns" : "",
      mine.some(({ value }) => value.limits?.length) ? "limits on what a cell takes" : "",
    ].filter(Boolean);
    if (gone.length) notes.push(`Not brought from "${tab.name}": ${gone.join(", ")}.`);
    if (s.isHidden) notes.push(`"${tab.name}" was hidden on claude.ai, and shows here.`);
    if (s.isConnectedTable) notes.push(`"${tab.name}" was filled from a connector on claude.ai: here it has the rows it had then.`);
  }
  if (left.length) need.push(...left.slice(0, 20).map((x) => `cells: read ${S}, payload { "kind": "readCells", "sheet": ${x.replace(/" ([A-Z0-9:]+)$/, '", "range": "$1"')} }`));
  if (left.length > 20) need.push(`and ${left.length - 20} more parts, which the next answer names`);
  // Only with other things to read: without them its columns have widths of their own making.
  if (need.length) return { need: [...need, ...lacks.map((x) => `widths and formats: read ${S}, payload { "kind": "readCellFormats", "sheet": ${x.replace(/" ([A-Z0-9:]+)$/, '", "range": "$1"')} }`)] };
  if (new Set([b.sheets.revision, ...b.cells.map((c) => c.value.revision)].filter((x) => x != null)).size > 1) notes.push("It changed on claude.ai while it was read, so some of it may be from before that.");
  if ((b.sheets.namedRanges || []).length) notes.push("Not brought: its named ranges.");
  const shape = shapeFrom({ locale: b.sheets.locale, timeZone: b.sheets.timeZone, tabs } satisfies Obj as Shape);
  if ("error" in shape) return { error: shape.error };
  return { files: { [SHEET_JSON]: shapeText(shape), [SHEET_ROWS]: JSON.stringify(rows) }, notes, tabs: tabs.length, rows: Object.values(rows).reduce((n, r) => n + r.length, 0) };
}
const isKind = (c: Cell, key: string): boolean => ((v) => !!v && typeof v === "object" && !Array.isArray(v) && key in v)(valueOf(c));
// A number its column shows as it was shown is that number; one it would show another way keeps how it was.
function plainly(c: Cell | null, col: Pick<Column, "format">, locale: string): Cell | null {
  if (c == null) return null;
  if (isFormula(c)) return { ...c, value: plainly(c.value, col, locale) as Value | null };
  if (typeof c === "number" && col.format && formatNumber(c, col.format, locale) !== formatNumber(c, undefined, locale)) return { number: c, shown: formatNumber(c, undefined, locale) };
  return typeof c === "object" && "shown" in c && formatNumber(c.number, col.format, locale) === c.shown ? c.number : c;
}
// A width its words need, most of them: a few long ones are cut.
function fits(words: string[]): number {
  const n = words.map((w) => Math.max(0, ...w.split("\n").map((l) => l.length))).filter(Boolean).sort((a, b) => a - b);
  const most = n[Math.floor(n.length * 0.9)] || 0;
  return Math.max(80, Math.min(320, Math.round(Math.max(most, Math.min(24, words[0]?.length || 0)) * 7.4 + 26)));
}
// A tab's name here: without the characters one can't have, and not another's.
function nameOf(name: string, had: Tab[]): string {
  const plain = name.replace(/[[\]*?:\\/]/g, " ").replace(/\s+/g, " ").trim().slice(0, 90) || "Sheet";
  for (let i = 1; ; i++) {
    const n = i === 1 ? plain : `${plain} ${i}`;
    if (!had.some((t) => t.name.toLowerCase() === n.toLowerCase())) return n;
  }
}
