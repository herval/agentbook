// What an app's rows were (./app-data.ts), kept in its versions: a minute after the last change to them, and at most ten
// minutes into a run of changes, all of them are saved as one blob (gzipped JSON), and the page gets a version that
// names it (plugin/shared/pages.ts, page.rows). A row only one person reaches (data/users/<them>/…) is left out: it's
// theirs, whoever may see or restore a version.
//
// Restoring a version:
// - of a Sheet or a whiteboard, which are their rows: they are as they were then.
// - of an app: its files are, and its rows stay. People's votes and tasks aren't undone with a change to its page. When
//   its files are the same already, its rows are what came back.
// Rows not kept yet are first, so a restore can be undone.

import zlib from "node:zlib";
import { promisify } from "node:util";
import { levelsAt, mayWrite, parentOf } from "../../plugin/shared/app-rows.ts";
import type { RowRule, RowsWho } from "../../plugin/shared/app-rows.ts";
import { META } from "../../plugin/shared/board.ts";
import { SHAPE } from "../../plugin/shared/sheet.ts";
import type { ArtifactFiles, By, Page, PageRows } from "../../plugin/shared/types.ts";
import { blobs, commit, log, state, storage } from "../core/state.ts";
import { pageOwner } from "../core/may.ts";
import { AppTables } from "../storage/app-rows.ts";

const tables = storage.use(AppTables);
const QUIET_MS = Number(process.env.AGENTBOOK_ROWS_QUIET_MS || 60e3);
const BUSY_MS = 10 * QUIET_MS;
const gzip = promisify(zlib.gzip);

// The rows as they're kept: each one's path and its body, the JSON it has in the database.
export type RowsThen = [path: string, data: Record<string, unknown>][];

/* ---------- keeping them ---------- */

const due = new Map<string, { since: number; timer: NodeJS.Timeout; paths: Set<string>; by: By }>();
let rulesOf: (p: Page) => RowRule[] = () => [];
// What the app's rules are: ./app-data.ts, which imports this, says.
export const rulesBy = (f: typeof rulesOf) => void (rulesOf = f);
// Its files with what its rows say in them (a Sheet's sheet.json, a whiteboard's board.json), or null when they're right:
// ./sheets.ts and ./boards.ts say, each of its own.
const filesSay: ((p: Page) => ArtifactFiles | null)[] = [];
export const filesBy = (f: (typeof filesSay)[number]) => void filesSay.push(f);
const filesNow = (p: Page): ArtifactFiles | null => filesSay.reduce<ArtifactFiles | null>((files, f) => files || f(p), null);

// Rows changed (`paths`), by someone: kept once it's been quiet, or busy long enough.
export function rowsTouched(app: string, paths: string[], by: By): void {
  if (!state.pages[app]) return;
  const now = Date.now();
  const was = due.get(app);
  if (was) clearTimeout(was.timer);
  const since = was?.since ?? now;
  const timer = setTimeout(() => void keepRows(app).catch((e) => log(`couldn't keep ${app}'s rows in a version: ${e.message}`)), Math.max(0, Math.min(QUIET_MS, since + BUSY_MS - now)));
  timer.unref?.();
  const all = was?.paths || new Set<string>();
  for (const p of paths) all.add(p);
  due.set(app, { since, timer, paths: all, by });
}

// Its rows as they are now, as a version of it, unless the newest has them. -> whether it made one.
const keeping = new Map<string, Promise<boolean>>();
export function keepRows(app: string): Promise<boolean> {
  const now = keeping.get(app);
  if (now) return now.then(() => keepRows(app));
  const done = keep(app).finally(() => keeping.delete(app));
  keeping.set(app, done);
  return done;
}
async function keep(app: string): Promise<boolean> {
  const d = due.get(app);
  if (d) clearTimeout(d.timer);
  due.delete(app);
  const p = state.pages[app];
  const { rev, saved } = tables.rev(app);
  if (!p || rev <= saved) return false;
  const kept = await rowsNow(p);
  if (!state.pages[app] || kept.sha === p.rows?.sha) return false;
  const rules = rulesOf(p);
  const n = d ? [...d.paths].filter((x) => x !== SHAPE && x !== META && levelsAt(rules, x, "")).length : 0;
  const files = filesNow(p);
  const was = new Set(state.page_versions.filter((v) => v.page === app && v.snapshot.rows).map((v) => v.snapshot.rows!.sha));
  commit({ t: "page.rows", pid: app, rows: kept, by: d?.by || p.last?.by || p.by, changed: n, ...(files ? { files } : {}) });
  // The ones no version has any more, of this app or another whose rows were the same.
  for (const v of state.page_versions) was.delete(v.snapshot.rows?.sha || "");
  for (const sha of was) blobs.remove(sha);
  return true;
}
// Its rows as they are now, kept as a blob, for a version to name.
export async function rowsNow(p: Page): Promise<PageRows> {
  const { rev } = tables.rev(p.id);
  const rules = rulesOf(p);
  const rows = tables.rows(p.id).filter((r) => levelsAt(rules, r.path, ""));
  const kept = await keptOf(rows.map((r) => [r.path, r.body]), pageOwner(p)!);
  tables.saved(p.id, rev);
  return kept;
}
// Rows, each its path and its body, as a blob of `owner`'s.
export async function keptOf(rows: [path: string, body: string][], owner: string): Promise<PageRows> {
  const buf = await gzip(`{"rows":[${rows.map(([path, body]) => `[${JSON.stringify(path)},${body}]`).join(",")}]}`);
  return { sha: blobs.put(buf, owner), size: buf.length, n: rows.filter(([path]) => path !== SHAPE && path !== META).length };
}
// Changed, and stopped before they were kept: now, once it's started.
setTimeout(() => {
  for (const app of tables.unsaved()) if (state.pages[app] && !due.has(app)) rowsTouched(app, [], state.pages[app].last?.by || state.pages[app].by);
}, QUIET_MS).unref?.();

/* ---------- reading and restoring them ---------- */

const read = new Map<string, RowsThen>();
// A version's rows, or null when their bytes aren't here.
export function rowsIn(kept: PageRows): RowsThen | null {
  const had = read.get(kept.sha);
  if (had) return had;
  const buf = blobs.read(kept.sha);
  if (!buf) return null;
  const rows = (JSON.parse(zlib.gunzipSync(buf).toString("utf8")) as { rows: RowsThen }).rows;
  if (read.size >= 4) read.delete(read.keys().next().value!);
  read.set(kept.sha, rows);
  return rows;
}
// An app's rows put back as they were in `then`, those `who` may write and everyone's. -> the collections that changed.
export function putBack(app: string, then: RowsThen, rules: RowRule[], who: RowsWho, by: By): string[] {
  const mine = (path: string) => !!levelsAt(rules, path, "") && mayWrite(rules, path, who);
  const now = new Date().toISOString();
  const said = JSON.stringify(by);
  return tables.together(() => {
    const at = new Set<string>();
    const want = new Map(then.filter(([path]) => mine(path)).map(([path, data]) => [path, JSON.stringify(data)]));
    for (const r of tables.rows(app)) {
      const body = want.get(r.path);
      if (body === r.body) want.delete(r.path);
      else if (body == null && mine(r.path)) {
        tables.remove(app, r.path);
        at.add(parentOf(r.path));
      }
    }
    for (const [path, body] of want) {
      tables.put(app, path, body, now, said);
      at.add(parentOf(path));
    }
    return [...at];
  });
}
