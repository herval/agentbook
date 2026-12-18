// What a Sheet (./sheets.ts) and a whiteboard (./boards.ts) have alike: each is its rows, which are kept as any app's are
// (./app-data.ts), and its page has all of them as it opens, then those that change.

import zlib from "node:zlib";
import { rowsMark } from "../../plugin/shared/app-rows.ts";
import type { Page } from "../../plugin/shared/types.ts";
import { blobs, state, storage } from "../core/state.ts";
import { firesHere } from "../core/machines.ts";
import { bring } from "../page-bytes.ts";
import { AppTables } from "../storage/app-rows.ts";
import { rowsIn } from "./app-history.ts";

const tables = storage.use(AppTables);
export type Bodies = [path: string, body: string][];

// Whether an artifact's rows are here. One that's kept here and has none is given the ones in its latest version (this
// agentbook took the place of the one that had them), or `first`: those one that was just made starts with.
export async function rowsReady(p: Page, first: (p: Page) => Bodies | null): Promise<boolean> {
  if (tables.rev(p.id).rev > 0) return true;
  if (!firesHere(p)) return false;
  if (p.rows && (await bring(p, [p.rows]))) return false;
  const then = p.rows ? rowsIn(p.rows)?.map(([path, data]): [string, string] => [path, JSON.stringify(data)]) : first(p);
  if (tables.rev(p.id).rev > 0) return true;
  if (then?.length) fill(p.id, then, p.by);
  return tables.rev(p.id).rev > 0;
}
// All of its rows at once, as kept in the version that's being made.
export function fill(app: string, rows: Bodies, by: object): void {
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
// All of its rows as gzipped JSON, for its frame: as they are now, with the rev that what changes is asked for after. Or as
// version `v` kept them (`live` false), where null is that they aren't here.
export function rowsNow(p: Page): Buffer {
  const { rev } = tables.rev(p.id);
  return zlib.gzipSync(`{"rev":${rev},"rows":[${tables.rows(p.id).map((r) => `[${JSON.stringify(r.path)},${r.body}]`).join(",")}]}`, { level: 4 });
}
export async function rowsThen(p: Page, v: number, live: boolean): Promise<Buffer | null> {
  const kept = live ? p.rows : state.page_versions.find((x) => x.page === p.id && x.v === v)?.snapshot.rows;
  if (!kept || (await bring(p, [kept]))) return null;
  return blobs.read(kept.sha);
}
// The rows changed since a rev the frame has (`since`), and for each collection whose rows aren't the ones it has (`marks`:
// theirs, by rowsMark), which they are now. `but`: the one that says how the others are put together, which is never gone.
export function changedSince(p: Page, a: Record<string, unknown>, but: string): { rev: number; rows: [string, unknown][]; ids: Record<string, string[]> } {
  const { rev } = tables.rev(p.id);
  const since = Number(a.since) || 0;
  const marks = (a.marks && typeof a.marks === "object" ? a.marks : {}) as Record<string, unknown>;
  const now = new Map<string, string[]>(Object.keys(marks).map((t) => [t, []]));
  for (const { path } of tables.paths(p.id)) {
    if (path === but) continue;
    const at = path.indexOf("/");
    const of = path.slice(0, at);
    (now.get(of) || now.set(of, []).get(of)!).push(path.slice(at + 1));
  }
  const ids = Object.fromEntries([...now].filter(([t, list]) => rowsMark(list) !== marks[t]));
  return { rev, rows: tables.since(p.id, since > rev ? 0 : since).map((r) => [r.path, JSON.parse(r.body)]), ids };
}
