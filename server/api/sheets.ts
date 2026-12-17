// Sheets (design/sheets.md, plugin/shared/sheet.ts): a workbook kept as an app's rows. What's a Sheet's own is here:
//
// - A write of its files (an import, a folder of an agent's, Source) makes its rows: those its rows.json gives, or the
//   ones it had, as the new sheet.json has its tabs and columns. They go with the version that write makes.
// - Its sheet.json is its shape in its latest version: as its rows are kept in one (./app-history.ts), so is that.
// - What its frame gets: all of its rows as it opens, then those that changed.
// - What agents and search read of it.
//
// Its rows are on one agentbook, as any app's are (./app-data.ts). On another of yours, and in an older version or a
// contact's copy, it's shown as its rows were last kept.

import zlib from "node:zlib";
import { typeOfFiles, typeOfPage } from "../../plugin/shared/artifact-type.ts";
import { fileType, mb } from "../../plugin/shared/artifacts.ts";
import { ROW_BYTES, ROWS_BYTES, ROWS_MAX, rowsMark } from "../../plugin/shared/app-rows.ts";
import { SHAPE, SHEET_JSON, SHEET_KEPT, SHEET_ROWS, rowsGiven, shapeFrom, shapeSays, shapeText } from "../../plugin/shared/sheet.ts";
import type { Shape } from "../../plugin/shared/sheet.ts";
import { bookFrom, wordsOf } from "../../plugin/shared/sheet-book.ts";
import type { Book } from "../../plugin/shared/sheet-book.ts";
import { sha256 } from "../../plugin/shared/hash.ts";
import type { ArtifactFiles, Page, PageRows } from "../../plugin/shared/types.ts";
import { blobs, state, storage } from "../core/state.ts";
import { firesHere, machineName, recordMachine } from "../core/machines.ts";
import { pageOwner } from "../core/may.ts";
import { bring } from "../page-bytes.ts";
import { AppTables } from "../storage/app-rows.ts";
import { filesBy, keepRows, keptOf, rowsIn } from "./app-history.ts";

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
  let rows: Bodies;
  if (sent) {
    const r = rowsGiven(blobs.read(sent.sha)?.toString("utf8") || "", shape);
    if ("error" in r) return r;
    rows = r.map(([path, row]) => [path, JSON.stringify(row)]);
  } else if (was) {
    const then = shapeFrom(JSON.parse(tables.row(was.id, SHAPE)?.body || "null"));
    if (!("error" in then) && shapeText(then) === shapeText(shape)) return nothing(files);
    rows = underShape(was.id, shape);
  } else rows = [];
  const text = shapeText(shape);
  const buf = Buffer.from(text, "utf8");
  files[SHEET_JSON] = { sha: blobs.put(buf, owner), size: buf.length, type: fileType(SHEET_JSON) };
  rows.push([SHAPE, JSON.stringify(shape)]);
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
// The rows it has, where its tabs and columns are others now: those of a tab that's gone go, and so do the cells of a
// column that is.
function underShape(app: string, shape: Shape): Bodies {
  const cols = new Map(shape.tabs.map((t) => [t.id, new Set(t.columns.map((c) => c.id))]));
  const out: Bodies = [];
  for (const r of tables.rows(app)) {
    const has = cols.get(r.path.slice(0, r.path.indexOf("/")));
    if (!has) continue;
    const row = JSON.parse(r.body) as { cells?: Data };
    const gone = Object.keys(row.cells || {}).filter((c) => !has.has(c));
    for (const c of gone) delete row.cells![c];
    out.push([r.path, gone.length ? JSON.stringify(row) : r.body]);
  }
  return out;
}
// As its rows are kept in a version, its sheet.json is the shape they have by then.
filesBy((p) => {
  if (!isSheet(p)) return null;
  const shape = shapeFrom(JSON.parse(tables.row(p.id, SHAPE)?.body || "null"));
  if ("error" in shape) return null;
  const buf = Buffer.from(shapeText(shape), "utf8");
  if (sha256(buf) === p.files![SHEET_JSON].sha) return null;
  return { ...p.files, [SHEET_JSON]: { sha: blobs.put(buf, pageOwner(p)), size: buf.length, type: fileType(SHEET_JSON) } };
});

/* ---------- its frame ---------- */

// All of its rows, as gzipped JSON. `live`: as they are now, with the rev that what changes is asked for after; else as
// version `v` kept them. Null when they aren't here.
export async function sheetRows(p: Page, v: number, live: boolean): Promise<Buffer | null> {
  if (live && (await rowsReady(p))) {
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
  const book = bookFrom(rows);
  const each = book.shape.tabs.map((t) => [t.id, (book.rows.get(t.id) || []).map(({ id, cells, head }) => ({ id, cells, ...(head ? { head } : {}) }))]);
  return [
    [SHEET_JSON, Buffer.from(shapeText(book.shape), "utf8")],
    [SHEET_ROWS, Buffer.from(JSON.stringify(Object.fromEntries(each)), "utf8")],
  ];
}
// A contact's copy has them among its files (../publish.ts).
export const keptOfTheirs = (files: ArtifactFiles): string | null => files[SHEET_KEPT]?.sha || null;

// What its frame asks ({ op, args } to /api/pages/:id/use).
export function sheetCall(p: Page, op: string, a: Data): unknown {
  if (op === "sheet.since") return changedSince(p, a);
  return undefined;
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
