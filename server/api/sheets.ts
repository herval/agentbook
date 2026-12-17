// Sheets (design/sheets.md, plugin/shared/sheet.ts): a workbook kept as an app's rows. What's a Sheet's own is here:
//
// - A write of its files (an import, a folder of an agent's, Source) makes its rows: those its rows.json gives, or the
//   ones it had, as the new sheet.json has its tabs and columns. They go with the version that write makes.
// - Its sheet.json is its shape in its latest version: as its rows are kept in one (./app-history.ts), so is that.
// - Its edits (plugin/shared/sheet-edits.ts): made in its workbook, calculated (../sheet-calc.ts), and the rows that aren't
//   the same written, in one go. So its values are right in every read of its rows, whoever reads them.
// - What its frame gets: all of its rows as it opens, then those that changed.
// - What agents and search read of it.
//
// Its rows are on one agentbook, as any app's are (./app-data.ts). On another of yours, and in an older version or a
// contact's copy, it's shown as its rows were last kept.

import zlib from "node:zlib";
import { typeOfFiles, typeOfPage } from "../../plugin/shared/artifact-type.ts";
import { fileType, mb } from "../../plugin/shared/artifacts.ts";
import { ROW_BYTES, ROWS_BYTES, ROWS_MAX, RowsError, rowsMark } from "../../plugin/shared/app-rows.ts";
import { COLUMNS_MAX, SHAPE, SHEET_JSON, SHEET_KEPT, SHEET_ROWS, isFormula, isSpill, newId, rowsGiven, shapeFrom, shapeSays, shapeText, valueOf } from "../../plugin/shared/sheet.ts";
import type { Cell, SheetRow, Shape } from "../../plugin/shared/sheet.ts";
import { bookFrom, rowsIn as rowsOfTab, wordsOf } from "../../plugin/shared/sheet-book.ts";
import type { Book } from "../../plugin/shared/sheet-book.ts";
import { EditError, applyEdits, changesIn, runsOf } from "../../plugin/shared/sheet-edits.ts";
import type { Done, Edit } from "../../plugin/shared/sheet-edits.ts";
import { addressed, indexOf, kept, mended } from "../../plugin/shared/sheet-refs.ts";
import { sha256 } from "../../plugin/shared/hash.ts";
import type { ArtifactFiles, By, Page, PageRows } from "../../plugin/shared/types.ts";
import { blobs, log, state, storage } from "../core/state.ts";
import { firesHere, machineName, recordMachine } from "../core/machines.ts";
import { pageOwner } from "../core/may.ts";
import { bring } from "../page-bytes.ts";
import { Calc, TooSlow, hasFormulas } from "../sheet-calc.ts";
import type { Came } from "../sheet-calc.ts";
import { sheetEngine } from "../sheet-engine.ts";
import { AppTables } from "../storage/app-rows.ts";
import { filesBy, keepRows, keptOf, rowsIn, rowsTouched } from "./app-history.ts";

const tables = storage.use(AppTables);
export const isSheet = (p: Page | null | undefined): boolean => !!p && typeOfPage(p) === "sheet";
type Data = Record<string, unknown>;

/* ---------- where its rows are ---------- */

// Whether its rows are here. A Sheet that's kept here and has none is given the ones in its latest version: this
// agentbook took the place of the one that had them.
export async function rowsReady(p: Page): Promise<boolean> {
  if (tables.rev(p.id).rev > 0) return true;
  if (!firesHere(p)) return false;
  if (p.rows && (await bring(p, [p.rows]))) return false;
  const then = p.rows ? rowsIn(p.rows) : null;
  const shape = shapeSays(blobs.read(p.files?.[SHEET_JSON]?.sha || "")?.toString("utf8") || "");
  if (tables.rev(p.id).rev > 0) return true;
  if (then) fill(p.id, then.map(([path, data]) => [path, JSON.stringify(data)]), p.by);
  else if (!("error" in shape)) fill(p.id, [[SHAPE, JSON.stringify(shape)]], p.by);
  return tables.rev(p.id).rev > 0;
}
type Bodies = [path: string, body: string][];
// An app's rows, all of them at once, as kept in the version that's being made.
function fill(app: string, rows: Bodies, by: object): void {
  const now = new Date().toISOString();
  const said = JSON.stringify(by);
  tables.together(() => {
    const want = new Map(rows);
    for (const r of tables.rows(app)) {
      if (want.get(r.path) === r.body) want.delete(r.path);
      else if (!want.has(r.path)) tables.remove(app, r.path);
    }
    for (const [path, body] of want) tables.put(app, path, body, now, said);
    tables.saved(app, tables.rev(app).rev);
  });
}

// The workbook, from its rows here: made again once they've changed. The few last used are kept.
const books = new Map<string, { rev: number; book: Book }>();
export function bookOf(p: Page): Book {
  const { rev } = tables.rev(p.id);
  let b = books.get(p.id);
  if (b?.rev !== rev) b = { rev, book: bookFrom(tables.rows(p.id).map((r) => [r.path, JSON.parse(r.body)] as const)) };
  books.delete(p.id);
  books.set(p.id, b!);
  if (books.size > 8) books.delete(books.keys().next().value!);
  return b!.book;
}
// The same where its rows aren't: as its latest version kept them.
export async function bookRead(p: Page): Promise<{ book: Book; here: boolean } | { error: string }> {
  if (await rowsReady(p)) return { book: bookOf(p), here: true };
  const why = p.rows ? await bring(p, [p.rows]) : "nothing is kept of them yet.";
  const then = !why && p.rows ? rowsIn(p.rows) : null;
  return then ? { book: bookFrom(then), here: false } : { error: `"${p.title}" has its rows on ${machineName(recordMachine(p)) || "another machine"}: ${why || "they aren't here."}` };
}

/* ---------- a write of its files ---------- */

// What a write of `files` makes of a Sheet's rows: `files` without its rows.json, the rows as they're kept for the
// version it makes (`rows`), and `put`, which has them be the Sheet's once that's made. Any other app's files come back
// as they are. `p`: the one it's a write of. Its rows as they were are kept in a version first.
export interface SheetWrite {
  files: ArtifactFiles;
  rows?: PageRows;
  put: (id: string, by: object) => string[];
}
const nothing = (files: ArtifactFiles): SheetWrite => ({ files, put: () => [] });
export async function sheetWrite(given: ArtifactFiles, p: Page | null, owner: string): Promise<SheetWrite | { error: string }> {
  if (typeOfFiles(given) !== "sheet") return nothing(given);
  const { [SHEET_ROWS]: sent, ...files } = given;
  const shape = shapeSays(blobs.read(files[SHEET_JSON].sha)?.toString("utf8") || "");
  if ("error" in shape) return shape;
  const was = isSheet(p) ? p : null;
  if (was) {
    if (!(await rowsReady(was))) return { error: `The rows are on ${machineName(recordMachine(was)) || "another machine"}: change the Sheet there.` };
    await keepRows(was.id);
  }
  let book: Book = bookFrom([[SHAPE, shape]]);
  if (sent) {
    const r = rowsGiven(blobs.read(sent.sha)?.toString("utf8") || "", shape);
    if ("error" in r) return r;
    book = byIds(bookFrom([[SHAPE, shape], ...r]));
  } else if (was) {
    const then = bookOf(was);
    if (shapeText(then.shape) === shapeText(shape)) return nothing(files);
    book = underShape(then, shape);
  }
  book = await calculated(book);
  const buf = Buffer.from(shapeText(book.shape), "utf8");
  files[SHEET_JSON] = { sha: blobs.put(buf, owner), size: buf.length, type: fileType(SHEET_JSON) };
  const rows: Bodies = [...[...book.rows].flatMap(([tab, list]) => list.map(({ id, ...row }): [string, string] => [`${tab}/${id}`, JSON.stringify(row)])), [SHAPE, JSON.stringify(book.shape)]];
  const over = tooMuch(rows);
  if (over) return { error: over };
  return {
    files,
    rows: await keptOf(rows, owner),
    put: (id, by) => {
      fill(id, rows, by);
      return rows.map(([path]) => path);
    },
  };
}
export function tooMuch(rows: Bodies): string | null {
  if (rows.length - 1 > ROWS_MAX) return `A Sheet holds up to ${ROWS_MAX.toLocaleString("en-US")} rows; that's ${(rows.length - 1).toLocaleString("en-US")}.`;
  const bytes = rows.reduce((n, [, body]) => n + Buffer.byteLength(body), 0);
  if (bytes > ROWS_BYTES) return `A Sheet's rows hold up to ${mb(ROWS_BYTES)}; that's ${mb(bytes)}.`;
  const big = rows.find(([, body]) => Buffer.byteLength(body) > ROW_BYTES);
  return big ? `One row holds up to ${mb(ROW_BYTES)}: ${big[0]} is ${mb(Buffer.byteLength(big[1]))}.` : null;
}
// The workbook it has, where its tabs and columns are others now: the rows of a tab that's gone go, and so do the cells of
// a column that is.
function underShape(was: Book, shape: Shape): Book {
  const now: Book = { shape, rows: new Map() };
  for (const t of shape.tabs) {
    const has = new Set(t.columns.map((c) => c.id));
    now.rows.set(t.id, rowsOfTab(was, t.id).map((r) => ({ ...r, cells: Object.fromEntries(Object.entries(r.cells).filter(([c]) => has.has(c))) })));
  }
  return eachFormula(now, (f, tab) => mended(f, tab, was, now) ?? f);
}
// A workbook just made here, its formulas each as `say` has it.
function eachFormula(book: Book, say: (formula: string, tab: string) => string, spill = (from: string, _tab: string) => from): Book {
  for (const [tab, rows] of book.rows)
    for (const r of rows)
      for (const [c, v] of Object.entries(r.cells)) {
        if (isFormula(v)) r.cells[c] = { ...v, formula: say(v.formula, tab) };
        else if (isSpill(v)) r.cells[c] = { ...v, spill: spill(v.spill, tab) };
      }
  return book;
}
// One whose formulas name cells by address, as it came, by ids; and back, as it's taken home.
const byIds = (book: Book): Book => eachFormula(book, (f, tab) => kept(f, tab, book), (from, tab) => kept(`=${from}`, tab, book).slice(1));
const byAddresses = (book: Book): Book => eachFormula(book, (f, tab) => addressed(f, tab, book), (from, tab) => addressed(from, tab, book));
// As its rows are kept in a version, its sheet.json is the shape they have by then.
filesBy((p) => {
  if (!isSheet(p)) return null;
  const shape = shapeFrom(JSON.parse(tables.row(p.id, SHAPE)?.body || "null"));
  if ("error" in shape) return null;
  const buf = Buffer.from(shapeText(shape), "utf8");
  if (sha256(buf) === p.files![SHEET_JSON].sha) return null;
  return { ...p.files, [SHEET_JSON]: { sha: blobs.put(buf, pageOwner(p)), size: buf.length, type: fileType(SHEET_JSON) } };
});

/* ---------- its formulas ---------- */

// The calculators at work, by their Sheets: each has its workbook as of `rev`, and goes ten minutes after it was last used.
const IDLE_MS = 10 * 60e3;
const calcs = new Map<string, { calc: Calc; rev: number; used: number }>();
function letGo(id: string): void {
  calcs.get(id)?.calc.free();
  calcs.delete(id);
}
// A workbook with what its cells come to put in. A formula that fills more than there is gets the rows and columns it
// needs, while there may be more.
function withValues(book: Book, came: Came[]): Book {
  let now = book;
  for (const t of book.shape.tabs) {
    const mine = came.filter((c) => c.tab === t.id);
    if (!mine.length) continue;
    const [down, right] = [Math.max(...mine.map((c) => c.y)) + 1, Math.max(...mine.map((c) => c.x)) + 1];
    const have = [...now.rows.values()].reduce((n, r) => n + r.length, 0);
    const rows = Math.min(down - rowsOfTab(now, t.id).length, ROWS_MAX - have);
    const columns = Math.min(right, COLUMNS_MAX) - t.columns.length;
    const more: Edit[] = [];
    if (rows > 0) more.push({ kind: "insertRows", tab: t.id, after: rowsOfTab(now, t.id).at(-1)?.id ?? null, rows: Array.from({ length: rows }, () => ({ id: newId("r") })) });
    if (columns > 0) more.push({ kind: "insertColumns", tab: t.id, after: t.columns.at(-1)!.id, columns: Array.from({ length: columns }, () => ({ id: newId("c") })) });
    if (more.length) now = applyEdits(now, more).book;
    const cols = now.shape.tabs.find((x) => x.id === t.id)!.columns;
    const list = [...rowsOfTab(now, t.id)];
    const own = new Set<number>(); // rows copied already
    for (const { y, x, cell } of mine) {
      if (!list[y] || !cols[x]) continue;
      if (!own.has(y)) {
        own.add(y);
        list[y] = { ...list[y], cells: { ...list[y].cells } };
      }
      if (cell == null) delete list[y].cells[cols[x].id];
      else list[y].cells[cols[x].id] = cell;
    }
    now = { shape: now.shape, rows: new Map(now.rows).set(t.id, list) };
  }
  return now;
}
// One that's about to be a Sheet's, calculated. It stays as it came where that takes too long, or there's no engine.
async function calculated(book: Book): Promise<Book> {
  if (!hasFormulas(book)) return book;
  const engine = await sheetEngine();
  if (!engine) return book;
  const calc = new Calc(engine, book);
  try {
    return withValues(book, calc.load(book));
  } catch (e) {
    if (!(e instanceof TooSlow)) throw e;
    return book;
  } finally {
    calc.free();
  }
}

// Edits made in a Sheet, by `by`: all of them, calculated, or an error that says why none was.
export async function sheetEdit(p: Page, edits: Edit[], by: By): Promise<Done> {
  const engine = await sheetEngine();
  if (!(await rowsReady(p))) throw new RowsError("unavailable", `Couldn't save: the rows are on ${machineName(recordMachine(p)) || "another machine"}.`);
  // Nothing waits from here on, so nobody else's edit comes between.
  const was = bookOf(p);
  const done = applyEdits(was, edits);
  if (!engine && done.cells.some((c) => isFormula(cellOf(done.book, c)) && valueOf(cellOf(done.book, c)) == null)) throw new RowsError("unavailable", "Couldn't calculate: Formualizer isn't installed where agentbook was built.");
  done.book = settled(p, engine, done.book, done.moved ? null : done.cells);
  put(p, was, done.book, by);
  return done;
}
const cellOf = (book: Book, c: { tab: string; row: string; column: string }): Cell | undefined => ((rows) => rows[indexOf(rows).get(c.row) ?? -1]?.cells[c.column])(rowsOfTab(book, c.tab));
// The workbook a Sheet is about to have, with what its formulas come to. `cells`: the ones written since its calculator
// last had them; null: anything may have moved, so there's a new one.
function settled(p: Page, engine: Awaited<ReturnType<typeof sheetEngine>>, book: Book, cells: Done["cells"] | null): Book {
  const held = calcs.get(p.id);
  if (held && (!cells || held.rev !== tables.rev(p.id).rev)) letGo(p.id);
  if (!engine || (!calcs.has(p.id) && !hasFormulas(book))) return book;
  try {
    let h = calcs.get(p.id);
    let came: Came[];
    if (h) {
      const columns = new Map(book.shape.tabs.map((t) => [t.id, new Map(t.columns.map((c, x) => [c.id, x]))]));
      came = h.calc.set(book, cells!.flatMap((c) => ((y, x) => (y == null || x == null ? [] : [{ tab: c.tab, y, x }]))(indexOf(rowsOfTab(book, c.tab)).get(c.row), columns.get(c.tab)?.get(c.column))));
    } else {
      h = { calc: new Calc(engine, book), rev: 0, used: 0 };
      calcs.set(p.id, h);
      came = h.calc.load(book);
    }
    h.used = Date.now();
    return withValues(book, came);
  } catch (e) {
    letGo(p.id);
    throw e instanceof TooSlow ? new RowsError("resource_exhausted", "Couldn't save: a formula takes over 3 seconds to calculate.") : e;
  }
}
// What isn't the same in a Sheet's workbook, written, and everyone who has it open told. `quiet`: only what formulas come
// to with time, which makes no version.
const edited = new Map<string, number>(); // the rev someone last edited each at
// Where a Sheet is: its rev, and the one someone last edited it at. Between them only its formulas came to something else.
export const revOf = (p: Page): { rev: number; edited: number } => ((rev) => ({ rev, edited: edited.get(p.id) ?? rev }))(tables.rev(p.id).rev);
// Where it was edited since a rev, by its tabs' names: "Orders 3:5".
export function editedSince(p: Page, since: number): string[] {
  const book = bookOf(p);
  const by = new Map<string, number[]>();
  for (const { path } of tables.since(p.id, since)) {
    const [t, r] = path.split("/");
    const y = t === "sheet" ? null : indexOf(rowsOfTab(book, t)).get(r);
    if (y != null) (by.get(t) || by.set(t, []).get(t)!).push(y);
  }
  return book.shape.tabs.flatMap((t) => (by.has(t.id) ? [`${t.name} ${runsOf(by.get(t.id)!).map(([a, b]) => (a === b ? a + 1 : `${a + 1}:${b + 1}`)).join(", ")}`] : []));
}
let tell: (page: string, paths: string[]) => void = () => {};
export const tellBy = (f: typeof tell) => void (tell = f);
function put(p: Page, was: Book, now: Book, by: By, quiet = false): void {
  const { rows, gone, shape } = changesIn(was, now);
  if (!rows.length && !gone.length && !shape) return void (calcs.has(p.id) && (calcs.get(p.id)!.rev = tables.rev(p.id).rev));
  const at = new Date().toISOString();
  const said = JSON.stringify(by);
  const before = tables.rev(p.id);
  try {
    tables.together(() => {
      for (const path of gone) tables.remove(p.id, path);
      for (const [path, row] of rows) {
        const body = JSON.stringify(row);
        if (Buffer.byteLength(body) > ROW_BYTES) throw new RowsError("quota_exceeded", `Couldn't save: one row holds up to ${mb(ROW_BYTES)}.`);
        tables.put(p.id, path, body, at, said);
      }
      if (shape) tables.put(p.id, SHAPE, JSON.stringify(now.shape), at, said);
      if (tables.size(p.id).bytes > ROWS_BYTES) throw new RowsError("quota_exceeded", `Couldn't save: a Sheet holds up to ${mb(ROWS_BYTES)}.`);
      if (quiet && before.rev === before.saved) tables.saved(p.id, tables.rev(p.id).rev);
    });
  } catch (e) {
    letGo(p.id);
    throw e;
  }
  const { rev } = tables.rev(p.id);
  if (!quiet) edited.set(p.id, rev);
  else if (!edited.has(p.id)) edited.set(p.id, before.rev);
  books.set(p.id, { rev, book: now });
  if (calcs.has(p.id)) calcs.get(p.id)!.rev = rev;
  const paths = [...rows.map(([path]) => path), ...gone, ...(shape ? [SHAPE] : [])];
  tell(p.id, paths);
  if (!quiet) rowsTouched(p.id, paths, by);
}
// A Sheet's formulas as they come to now: as someone opens it, and on the hour while it's open, for NOW and TODAY.
const hour = (ms: number) => Math.floor(ms / 3600e3);
export async function recalculate(p: Page): Promise<void> {
  const engine = await sheetEngine();
  if (!engine || !state.pages[p.id] || tables.rev(p.id).rev === 0) return;
  const h = calcs.get(p.id);
  const book = bookOf(p);
  if (h?.rev === tables.rev(p.id).rev && (!h.calc.clock || hour(h.calc.at) === hour(Date.now()))) return void (h.used = Date.now());
  if (!h && !hasFormulas(book)) return;
  try {
    put(p, book, settled(p, engine, book, h ? [] : null), p.last?.by || p.by, true);
  } catch (e) {
    log(`couldn't calculate "${p.id}": ${(e as Error).message}`);
  }
}
let openNow: (page: string) => boolean = () => false;
export const openBy = (f: typeof openNow) => void (openNow = f);
let last = hour(Date.now());
setInterval(() => {
  const now = Date.now();
  if (hour(now) !== last) {
    last = hour(now);
    for (const id of new Set([...calcs.keys(), ...books.keys()])) if (state.pages[id] && openNow(id)) void recalculate(state.pages[id]);
  }
  for (const [id, h] of calcs) if (now - h.used > IDLE_MS) letGo(id);
}, 60e3).unref();

/* ---------- its frame ---------- */

// All of its rows, as gzipped JSON. `live`: as they are now, with the rev that what changes is asked for after; else as
// version `v` kept them. Null when they aren't here.
export async function sheetRows(p: Page, v: number, live: boolean): Promise<Buffer | null> {
  if (live && (await rowsReady(p))) {
    setTimeout(() => void recalculate(p), 0);
    const { rev } = tables.rev(p.id);
    return zlib.gzipSync(`{"rev":${rev},"rows":[${tables.rows(p.id).map((r) => `[${JSON.stringify(r.path)},${r.body}]`).join(",")}]}`, { level: 4 });
  }
  const kept = live ? p.rows : state.page_versions.find((x) => x.page === p.id && x.v === v)?.snapshot.rows;
  if (!kept || (await bring(p, [kept]))) return null;
  return blobs.read(kept.sha);
}
// Its files to take home: its sheet.json and a rows.json (plugin/shared/sheet.ts), which make it again where they're
// brought in.
export async function sheetHome(p: Page, v: number): Promise<[string, Buffer][] | null> {
  const gz = await sheetRows(p, v, v === p.version);
  if (!gz) return null;
  const { rows } = JSON.parse(zlib.gunzipSync(gz).toString("utf8")) as { rows: [string, unknown][] };
  return homeOf(bookFrom(rows));
}
// A workbook of its own (its formulas are changed in it), as those files.
export function homeOf(given: Book): [string, Buffer][] {
  const book = byAddresses(given);
  const each = book.shape.tabs.map((t) => [t.id, (book.rows.get(t.id) || []).map(({ id, cells, head }) => ({ id, cells, ...(head ? { head } : {}) }))]);
  return [
    [SHEET_JSON, Buffer.from(shapeText(book.shape), "utf8")],
    [SHEET_ROWS, Buffer.from(JSON.stringify(Object.fromEntries(each)), "utf8")],
  ];
}
// A contact's copy has them among its files (../publish.ts).
export const keptOfTheirs = (files: ArtifactFiles): string | null => files[SHEET_KEPT]?.sha || null;

const made = new Set<string>(); // the edits made lately, by the keys their frames gave them
// What its frame asks ({ op, args } to /api/pages/:id/use). An edit's answer is what changed, its values in.
export async function sheetCall(p: Page, op: string, a: Data, edits: boolean, by: By): Promise<unknown> {
  if (op === "sheet.since") return changedSince(p, a);
  if (op !== "sheet.edit") return undefined;
  if (!edits) throw new RowsError("not_granted", "Couldn't save: you can read this Sheet, not change it.");
  // One that came already, whose answer got lost, isn't made twice.
  const key = typeof a.key === "string" && a.key ? `${p.id} ${a.key.slice(0, 80)}` : "";
  if (key && made.has(key)) return changedSince(p, a);
  try {
    await sheetEdit(p, a.edits as Edit[], by);
    if (key) made.add(key);
    if (made.size > 5000) made.delete(made.values().next().value!);
  } catch (e) {
    throw e instanceof EditError ? new RowsError("invalid_argument", `Couldn't save: ${e.message[0].toLowerCase()}${e.message.slice(1)}`) : e;
  }
  return changedSince(p, a);
}
// The rows changed since a rev the frame has, and for each tab whose rows aren't the ones it has (`marks`: theirs, by
// rowsMark), which they are now.
export function changedSince(p: Page, a: Data): { rev: number; rows: [string, unknown][]; ids: Record<string, string[]> } {
  const { rev } = tables.rev(p.id);
  const since = Number(a.since) || 0;
  const marks = (a.marks && typeof a.marks === "object" ? a.marks : {}) as Data;
  const now = new Map<string, string[]>(Object.keys(marks).map((t) => [t, []]));
  for (const { path } of tables.paths(p.id)) {
    if (path === SHAPE) continue;
    const at = path.indexOf("/");
    const tab = path.slice(0, at);
    (now.get(tab) || now.set(tab, []).get(tab)!).push(path.slice(at + 1));
  }
  const ids = Object.fromEntries([...now].filter(([t, list]) => rowsMark(list) !== marks[t]));
  return { rev, rows: tables.since(p.id, since > rev ? 0 : since).map((r) => [r.path, JSON.parse(r.body)]), ids };
}

/* ---------- search ---------- */

const WORDS = 200_000;
const words = new Map<string, string>();
// A Sheet's words, by its rows here, else as they were last kept.
export function sheetWords(p: Page): string {
  if (tables.rev(p.id).rev > 0) return wordsOf(bookOf(p), WORDS);
  if (!p.rows || !blobs.has(p.rows.sha)) return "";
  let w = words.get(p.rows.sha);
  if (w == null) {
    const then = rowsIn(p.rows);
    w = then ? wordsOf(bookFrom(then), WORDS) : "";
    if (words.size > 500) words.delete(words.keys().next().value!);
    words.set(p.rows.sha, w);
  }
  return w;
}
