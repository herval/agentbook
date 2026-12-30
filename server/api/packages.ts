// An artifact whole, as one file: an Open Relics package (plugin/shared/relic.ts), a ZIP called .relic. Any type has
// one: what's in it is the type's own files, relic.json, the rows it keeps (rows.json), the uploads they name (_blob/)
// and what's said on it (comments.json).
//
// - Taken home: a page, a deck, a canvas, a Sheet or a whiteboard as it is or was (./artifacts.ts's download), a dashboard
//   drawn as a grid of widgets, and a doc with its tabs.
// - Brought in: the ones whose files are an artifact's go the way any upload does (./artifacts.ts). A doc and a grid of
//   widgets aren't kept as files here, so their records are made from the package's (doc-package.ts, grid-package.ts).
//   What a package has that there's no place for stays with them in one file, package.relic, and goes back out.
//
// Whoever takes one home gets what they may see: rows others keep to themselves aren't in it.

import crypto from "node:crypto";
import zlib from "node:zlib";
import { typeOfFiles } from "../../plugin/shared/artifact-type.ts";
import { ARTIFACT_BYTES, ARTIFACT_FILES, ARTIFACT_INDEX, artifactPath, fileType } from "../../plugin/shared/artifacts.ts";
import { BOARD_JSON, BOARD_MARK } from "../../plugin/shared/board.ts";
import { CANVAS_JSON, extOf } from "../../plugin/shared/canvas.ts";
import { dashFrom, queryOf } from "../../plugin/shared/dashboards.ts";
import { DECK_JSON, DECK_MARK } from "../../plugin/shared/deck.ts";
import { DESIGN_JSON, DESIGN_MARK } from "../../plugin/shared/design-system.ts";
import { DOC_JSON, DOC_MD, DOC_REST, docFrom, docOut } from "../../plugin/shared/doc-package.ts";
import type { TabOut } from "../../plugin/shared/doc-package.ts";
import { GRID_JSON, gridFrom, gridOut, isGrid, isUnkept } from "../../plugin/shared/grid-package.ts";
import { COMMENT_MAX } from "../../plugin/shared/notes.ts";
import { uuidv7 } from "../../plugin/shared/ids.ts";
import { dashboardWidgetFrom } from "../../plugin/shared/pages.ts";
import { COMMENTS_JSON, LEGACY_JSON, RELIC_JSON, ROWS_JSON, commentsIn, manifestProblem, relicSays, relicText, startingRows } from "../../plugin/shared/relic.ts";
import type { RelicComment, RelicReply } from "../../plugin/shared/relic.ts";
import { MODEL_MARK, isModel } from "../../plugin/shared/model.ts";
import { SHEET_JSON, SHEET_MARK } from "../../plugin/shared/sheet.ts";
import type { ArtifactFiles, By, NoteComment, NoteMessage, Note, Page } from "../../plugin/shared/types.ts";
import { unzip } from "../../plugin/shared/unzip.ts";
import type { User } from "../accounts.ts";
import { fail, route, str } from "../core/http.ts";
import type { Res, Viewer } from "../core/http.ts";
import { machineName, recordMachine } from "../core/machines.ts";
import { agentRef } from "../core/refs.ts";
import { accounts, blobs, commit, state } from "../core/state.ts";
import type { Asker } from "../core/types.ts";
import { bring } from "../page-bytes.ts";
import { rowsOut, uploadsOut } from "./app-data.ts";
import { docAlone, sendAlone } from "./alone.ts";
import { zipOf } from "./artifacts.ts";
import { boardBytes, boardHome } from "./boards.ts";
import { docIn, docsMade, noteFor, noteKnown, noteLink, noteOr404, noteSeen, noteThingId } from "./notes.ts";
import type { DocIn, SaidIn } from "./notes.ts";
import { asSeen, pageLink, pageMine, pageTaskRows, pageTasksFrom, pageWrite } from "./pages.ts";
import { homeOf, sheetAt } from "./sheets.ts";
import { taskId } from "./tasks.ts";

export type Entry = [path: string, bytes: Buffer];
export type Bad = { error: string; status: number };
export const bad = (error: string, status = 400): Bad => ({ error, status });

/* ---------- brought in ---------- */

// Files by path, their bytes here already.
export type Named = Record<string, { sha: string }>;
const reads = (files: Named) => (path: string) => (files[path] ? (blobs.read(files[path].sha)?.toString("utf8") ?? null) : null);

// Whether these are a doc's or a grid of widgets', whose records are made here; null: files, as any artifact's are.
export function recordKind(files: Named): "doc" | "dashboard" | null {
  if ([CANVAS_JSON, DECK_JSON, SHEET_JSON, BOARD_JSON, DESIGN_JSON].some((m) => files[m]) || isModel(Object.keys(files))) return null;
  if (files[GRID_JSON]) return isGrid(reads(files)(GRID_JSON)) ? "dashboard" : null;
  return files[DOC_MD] ? "doc" : null;
}
export interface Made {
  kind: "doc" | "dashboard";
  id: string;
  url: string;
  title: string;
  created: true;
  version: number;
  files: number;
  bytes: number;
  comments: number;
  tabs?: number;
  // What a person or an agent hears of it: what couldn't come along.
  notes: string[];
  tasks?: unknown;
}
interface Called {
  title?: string;
  emoji?: string;
  about?: string;
  from?: string | null;
}
// A doc or a dashboard from a package's files, its person's (`o`), made by them or by an agent of theirs (`me`).
export function recordMade(o: User, me: Asker | null, given: Named, called: Called = {}): Made | Bad {
  const files: Named = Object.fromEntries(Object.entries(given).filter(([path]) => artifactPath(path) === path));
  const read = reads(files);
  const wrong = manifestProblem(files, read);
  if (wrong) return bad(wrong);
  const by: By = me ? { agent: me.agent, post: me.post } : { user: o.username };
  const says = relicSays(read(RELIC_JSON));
  const words: Called = { ...called, title: called.title || says.title, emoji: called.emoji || says.icon, about: called.about || says.description };
  const said = files[COMMENTS_JSON] ? commentsIn(read(COMMENTS_JSON)) : null;
  return recordKind(files) === "doc" ? docMade(o, me, by, files, words, said) : gridMade(o, me, by, files, words, said);
}
const sizeOf = (files: Named) => Object.values(files).reduce((n, f) => n + (blobs.size(f.sha) || 0), 0);
// A doc's files with nothing in doc.json of what it asks of agents: that's the doc's own `guide`, which only the people who
// may comment on it read (./notes.ts, noteFor), and whoever sees the doc can open its files.
function unguided(files: Named, owner: string): Named {
  try {
    const { guide, ...rest } = JSON.parse(reads(files)(DOC_JSON) || "{}") as Record<string, unknown>;
    return guide === undefined ? files : { ...files, [DOC_JSON]: { sha: blobs.put(json(rest), owner) } };
  } catch {
    return files;
  }
}
// The files there's no place for, as one of the record's own.
function restOf(files: Named, paths: string[], owner: string): { sha: string; size: number; type: string } {
  const buf = zipOf(paths.map((path): Entry => [path, blobs.read(files[path].sha)!]), true);
  return { sha: blobs.put(buf, owner), size: buf.length, type: fileType(DOC_REST) };
}

function docMade(o: User, me: Asker | null, by: By, files: Named, called: Called, said: RelicComment[] | null): Made | Bad {
  const d = docFrom(Object.keys(files), reads(files), called.title, said ? [COMMENTS_JSON] : []);
  if ("error" in d) return bad(d.error);
  const docs: DocIn[] = [];
  for (const [i, t] of d.tabs.entries()) {
    const own: Named = Object.fromEntries(Object.entries(t.files).map(([name, path]) => [name, { sha: files[path].sha }]));
    if (!i && d.rest.length) own[DOC_REST] = { sha: restOf(unguided(files, o.id), d.rest, o.id).sha };
    const one = docIn({ title: t.title, text: t.text, files: own }, () => true);
    if ("error" in one) return one;
    docs.push({ ...one, ...(i ? { parent: 0, tab: i } : { ...(called.emoji ? { emoji: called.emoji } : {}), from: called.from, guide: d.guide, look: d.look }) });
  }
  const comments = (said || []).map((c): SaidIn => {
    const tab = c.on.kind === "text" ? d.tabs.findIndex((t) => t.file === (c.on.ref || DOC_MD)) : -1;
    const more = moreOf(c, "c", tab < 0 || Object.keys(c.on).some((k) => !["kind", "ref", "quote"].includes(k)));
    return { id: idFor(c.id, "c"), more, tab: Math.max(0, tab), quote: c.on.quote || "", resolved: !!c.resolved, msgs: [c, ...(c.replies || [])].map((m, i) => ({ id: i ? idFor(m.id, "m") : undefined, more: i ? moreOf(m, "m") : undefined, text: m.text, name: m.name || m.by, at: m.at })) };
  });
  const made = docsMade(o, by, me?.agent || null, docs, comments);
  const nid = made.ids[0];
  return { kind: "doc", id: nid, url: noteLink(nid), title: docs[0].title, created: true, version: state.notes[nid].version, files: Object.keys(files).length, bytes: sizeOf(files), comments: made.comments, tabs: docs.length, notes: [] };
}

function gridMade(o: User, me: Asker | null, by: By, files: Named, called: Called, said: RelicComment[] | null): Made | Bad {
  const read = reads(files);
  const g = gridFrom(read(GRID_JSON) || "", read);
  if ("error" in g) return bad(g.error);
  const title = str(called.title || g.title, 120).trim() || "Dashboard";
  let change: ReturnType<typeof pageWrite>;
  let dash: ReturnType<typeof dashFrom>;
  try {
    dash = dashFrom(g.dash);
    const named = (w: any) => ({ ...w, ...(w.query ? { query: queryOf(w.query, dash.datasets) } : {}), ...(w.markers ? { markers: queryOf(w.markers, dash.datasets) } : {}) });
    change = pageWrite(null, { title, emoji: called.emoji, about: called.about, widgets: g.panels }, { panel: (w, prev, notes) => dashboardWidgetFrom(named(w), prev, notes) });
  } catch (e) {
    return bad(`${GRID_JSON}: ${(e as Error).message}`);
  }
  const rest = restOf(files, Object.keys(files).filter((path) => !(said && path === COMMENTS_JSON)), o.id);
  const pid = uuidv7();
  commit({ t: "page.create", pid, kind: "dashboard", dash, title, emoji: change.emoji || "📊", about: change.about || "", by, owner: o.id, contributors: [], widgets: change.widgets, files: { [DOC_REST]: rest }, summary: "Imported", ...(me ? {} : { hand: true }) });
  const items = (change.tasks || []).flatMap((t: { items: { text: string; note?: string; done?: boolean | null }[] }) => t.items);
  const tasks = me ? pageTasksFrom(o, me, pid, change.tasks) : {};
  if (!me) tasksByHand(o, pid, items);
  return { kind: "dashboard", id: pid, url: pageLink(pid), title, created: true, version: state.pages[pid].version, files: Object.keys(files).length, bytes: sizeOf(files), comments: saidOn(pid, said || [], by), notes: [...g.notes, ...change.notes.filter((n: string) => !isUnkept(n))], ...tasks };
}
// A checklist's items, on top of its person's tasks, as they'd put them there.
function tasksByHand(o: User, page: string, items: { text: string; note?: string; done?: boolean | null }[]) {
  const ranks = Object.values(state.tasks).filter((t) => t.owner === o.id && !t.removed).map((t) => t.rank);
  let rank = (ranks.length ? Math.min(...ranks) : 0) - items.length;
  const at = new Date().toISOString();
  for (const it of items) commit({ t: "task.add", tid: taskId(), owner: o.id, text: it.text, note: it.note || undefined, pages: [{ page, at, by: "you" }], rank: rank++, done: !!it.done, sent: [], posts: [], who: o.username });
}

/* ---------- what's said on it ---------- */

// An id from another tool, as one of ours: the same each time, so one brought in again is known.
const idFor = (id: unknown, prefix: "c" | "m"): string => {
  const s = String(id || "");
  return new RegExp(`^${prefix}[a-z0-9]{6,32}$`).test(s) ? s : s ? `${prefix}${crypto.createHash("sha256").update(s).digest("hex").slice(0, 24)}` : noteThingId(null, prefix);
};
const SAID = ["id", "at", "text", "name", "imported", "resolved", "replies", "on"];
// What a comment, or a reply in one, says that has no place here, to go back out with it: who said it as the package calls
// them, its own id, and what it's `on` when that isn't one of a doc's or a page's places.
function moreOf(c: RelicReply | RelicComment, prefix: "c" | "m", on = false): Record<string, unknown> | undefined {
  const more = { ...Object.fromEntries(Object.entries(c).filter(([k]) => !SAID.includes(k))), ...(c.id && idFor(c.id, prefix) !== c.id ? { id: c.id } : {}), ...(on ? { on: (c as RelicComment).on } : {}) };
  return Object.keys(more).length ? more : undefined;
}
const PLACES = ["widget", "screen", "slide", "dataset"];
// A page's comments from a comments.json, those it hasn't: how many. Said by whoever brings them, under the name each was
// said by there.
export function saidOn(pid: string, said: RelicComment[], by: By): number {
  let n = 0;
  const when = (at: unknown) => (Number.isFinite(Date.parse(String(at))) ? { said: new Date(String(at)).toISOString() } : {});
  for (const c of said.slice(0, 500)) {
    const cid = idFor(c.id, "c");
    if (!str(c.text, COMMENT_MAX).trim() || state.pages[pid].comments?.some((x) => x.id === cid)) continue;
    const placed = PLACES.includes(c.on.kind) && !!c.on.ref;
    const plain = (placed || c.on.kind === "relic") && Object.keys(c.on).every((k) => ["kind", "ref", "quote"].includes(k));
    const more = moreOf(c, "c", !plain);
    commit({ t: "page.comment", pid, cid, mid: noteThingId(null, "m"), ...(placed ? { place: str(c.on.ref, 200) } : {}), quote: str(c.on.quote || (c.on.kind === "relic" ? "" : c.on.ref), 2000), text: str(c.text, COMMENT_MAX).trim(), by, name: str(c.name || c.by, 80).trim() || "Someone", ...when(c.at), ...(more ? { more } : {}) });
    for (const r of (c.replies || []).slice(0, 100)) {
      const own = moreOf(r, "m");
      if (str(r.text, COMMENT_MAX).trim()) commit({ t: "page.reply", pid, cid, mid: idFor(r.id, "m"), text: str(r.text, COMMENT_MAX).trim(), by, name: str(r.name || r.by, 80).trim() || "Someone", ...when(r.at), ...(own ? { more: own } : {}) });
    }
    if (c.resolved) commit({ t: "page.resolve", pid, cid, resolved: true, by });
    n++;
  }
  return n;
}
const placeOf = (c: NoteComment, kind: string): RelicComment["on"] => (c.place ? { kind, ref: c.place, ...(c.quote && c.quote !== c.place ? { quote: c.quote } : {}) } : { kind: "relic" });
// Comments as a package has them. `on`: where one is, by its place.
function saidOut(list: NoteComment[], on: (c: NoteComment) => RelicComment["on"]): RelicComment[] {
  const who = (m: NoteMessage) => {
    const u = m.by?.user ? accounts.byUsername(m.by.user) : null;
    const name = m.name || u?.display_name || u?.username || m.by?.user || agentRef(m.by?.agent)?.a.name || "An agent";
    return { by: String(m.more?.by || (m.name ? m.name : u?.username || name)), name, at: m.at, text: m.text, ...(m.name ? { imported: true } : {}) };
  };
  return list.map((c) => {
    const { on: was, by: _, id, ...more } = (c.more || {}) as Partial<RelicComment>;
    const replies = c.msgs.slice(1).map((m) => ({ ...m.more, id: String(m.more?.id || m.id), ...who(m) }));
    return { ...more, id: String(id || c.id), on: (was as RelicComment["on"]) || on(c), ...who({ ...c.msgs[0], more: c.more }), ...(c.resolved ? { resolved: true } : {}), ...(replies.length ? { replies } : {}) };
  });
}

/* ---------- taken home ---------- */

const text = (s: string) => Buffer.from(s, "utf8");
const json = (v: unknown) => text(`${JSON.stringify(v, null, 2)}\n`);
// The bytes of `files`, by path; or why they aren't here.
export async function bytesOf(r: Page | Note, files: Record<string, { sha: string; size: number }>): Promise<Map<string, Buffer> | Bad> {
  const why = await bring(r, Object.values(files));
  if (why) return bad(`Couldn't download ${r.title}: ${why}`, 503);
  const out = new Map<string, Buffer>();
  for (const [path, f] of Object.entries(files)) {
    const buf = blobs.read(f.sha);
    if (!buf) return bad(`Couldn't download ${r.title}: ${path} is missing.`, 404);
    out.set(path, buf);
  }
  return out;
}
const inflate = (b: Uint8Array, size: number) => zlib.inflateRawSync(b, { maxOutputLength: Math.max(1, size) });
// The files a doc or a dashboard was brought in with that have no place here (restOf).
async function restIn(kept: Buffer | undefined): Promise<Map<string, Buffer>> {
  if (!kept) return new Map();
  const r = await unzip(kept, inflate, { max: ARTIFACT_BYTES, files: ARTIFACT_FILES });
  return new Map("error" in r ? [] : Object.entries(r.files).map(([path, b]): Entry => [path, Buffer.from(b)]));
}
const EXT: Record<string, string> = { "text/plain": "txt", "text/csv": "csv", "application/json": "json", "audio/mpeg": "mp3", "audio/wav": "wav", "image/svg+xml": "svg", "application/pdf": "pdf" };
const words = (b: Buffer | undefined) => b?.toString("utf8") ?? null;
// relic.json, and comments.json when there are any, put with the rest. Its index.html first, for whoever opens the ZIP.
function closed(out: Map<string, Buffer>, p: { title: string; about?: string; emoji?: string; from?: string }, said: RelicComment[]): Entry[] {
  const v = JSON.parse(relicText(words(out.get(RELIC_JSON)), words(out.get(LEGACY_JSON)), p)) as Record<string, unknown>;
  out.set(RELIC_JSON, json({ ...v, ...(p.from && !v.from ? { from: { url: p.from } } : {}) }));
  if (said.length) out.set(COMMENTS_JSON, json(said));
  return [...out].sort(([a], [b]) => Number(b === RELIC_JSON) - Number(a === RELIC_JSON));
}

// An artifact that's files, as version `v` had them (`files`): with its rows and its uploads.
export async function artifactPackage(req: Viewer, p: Page, v: number, files: ArtifactFiles): Promise<Entry[] | Bad> {
  const type = typeOfFiles(files);
  const got = await bytesOf(p, files);
  if ("error" in got) return got as Bad;
  const out = got as Map<string, Buffer>;
  // The page around a Sheet, a whiteboard, a deck, a design system or a 3D model that only agentbook can run isn't part of one.
  if ([SHEET_MARK, BOARD_MARK, DECK_MARK, DESIGN_MARK, MODEL_MARK].some((m) => words(out.get(ARTIFACT_INDEX))?.startsWith(m))) out.delete(ARTIFACT_INDEX);
  const away = () => bad(`Couldn't download ${p.title}: ${machineName(recordMachine(p)) || "the machine"} has the rows.`, 503);
  if (type === "sheet") {
    const book = await sheetAt(p, v);
    if (!book) return away();
    for (const [path, b] of homeOf(book)) out.set(path, b);
  } else if (type === "whiteboard") {
    const rows = await boardBytes(p, v, v === p.version);
    if (!rows) return away();
    for (const path of out.keys()) if (path.startsWith("_blob/")) out.delete(path);
    for (const [path, b] of await boardHome(p, (JSON.parse(zlib.gunzipSync(rows).toString("utf8")) as { rows: [string, Record<string, unknown>][] }).rows, files)) out.set(path, b);
  } else {
    const rows = await rowsOut(p, v, req.user as User);
    if (!rows) return away();
    // A rows.json that's a file of the page's own, and no rows, stays as it is.
    if (!out.has(ROWS_JSON) || startingRows(words(out.get(ROWS_JSON))!)) {
      if (rows.length) out.set(ROWS_JSON, json(Object.fromEntries(rows)));
      else if (rows.kept) out.delete(ROWS_JSON);
    }
    // Its uploads: all of them for whoever changes it, else the ones its files or those rows name.
    const said = [JSON.stringify(rows), ...[...out].filter(([path]) => /\.(html?|m?js|json|css|md)$/i.test(path)).map(([, b]) => b.toString("utf8"))];
    for (const a of uploadsOut(p)) {
      if (!pageMine(req, p) && !said.some((s) => s.includes(a.id))) continue;
      const ext = extOf(a.bytes) || EXT[a.type] || (/^[a-z]+\/([a-z0-9]{2,5})$/.exec(a.type)?.[1] ?? "bin");
      if (![...out.keys()].some((path) => path.startsWith(`_blob/${a.id}.`))) out.set(`_blob/${a.id}.${ext}`, a.bytes);
    }
  }
  // The standard has no place for one on a design system's component: it goes out on all of it, with the component's name.
  const at = type === "canvas" ? "screen" : type === "slides" ? "slide" : "dataset";
  const said = asSeen(req, p).comments || [];
  return closed(out, p, saidOut(said, (c) => (type === "design system" && c.place ? { kind: "relic", quote: c.place } : placeOf(c, at))));
}
// A grid's widgets to take home. Its tasks are its owner's: in what they take, and no one else's.
export const gridWidgets = (req: Viewer, p: Page): Page["widgets"] =>
  asSeen(req, p).widgets.map((w: Page["widgets"][number]) => (w.type === "tasks" && p.owner === req.user?.id ? { ...w, data: { items: pageTaskRows(p.owner, p.id, null).map(({ text, note, done }) => ({ text, ...(note ? { note } : {}), ...(done ? { done } : {}) })) } } : w));
// A dashboard that's a grid of widgets.
async function gridPackage(req: Viewer, p: Page): Promise<Entry[] | Bad> {
  const got = await bytesOf(p, p.files || {});
  if ("error" in got) return got as Bad;
  const out = await restIn((got as Map<string, Buffer>).get(DOC_REST));
  const seen = asSeen(req, p);
  out.set(GRID_JSON, text(gridOut({ title: p.title, dash: seen.dash, widgets: gridWidgets(req, p) }, words(out.get(GRID_JSON)), (path) => words(out.get(path)))));
  return closed(out, p, saidOut(seen.comments || [], (c) => placeOf(c, "widget")));
}
// A doc's files, and its tabs'. `whole`: with what it asks of agents, and what it was brought in with that has no place here.
// `docs`: the doc and its tabs, each with its path in the package (`at`). `sees`: which tabs, for someone it isn't `req` who reads it.
export async function docFiles(req: Viewer, n: Note, whole: boolean, sees = (x: Note) => noteSeen(req, x)): Promise<{ out: Map<string, Buffer>; docs: Note[]; at: string[] } | Bad> {
  const tabs = Object.values(state.notes).filter((x) => x.parent === n.id && x.tab != null && !x.archived && sees(x)).sort((a, b) => a.tab! - b.tab!);
  const out = new Map<string, Buffer>();
  const texts: TabOut[] = [];
  const bytes = new Map<string, Buffer>();
  for (const x of [n, ...tabs]) {
    const got = await bytesOf(x, x.files || {});
    if ("error" in got) return got as Bad;
    for (const [name, b] of got as Map<string, Buffer>) bytes.set(x.files![name].sha, b);
    texts.push({ title: x.title, text: x.text, files: x.files || {} });
  }
  const rest = whole ? n.files?.[DOC_REST] : null;
  for (const [path, b] of await restIn(rest ? bytes.get(rest.sha) : undefined)) out.set(path, b);
  const d = docOut({ ...texts[0], look: n.look, ...(whole ? { guide: noteFor(req, n, noteKnown(req), true).guide } : {}) }, texts.slice(1).map((t, i) => ({ ...t, id: tabs[i].id })), words(out.get(DOC_JSON)));
  for (const [path, s] of Object.entries(d.texts)) out.set(path, text(s));
  for (const [path, sha] of Object.entries(d.files)) out.set(path, bytes.get(sha)!);
  return { out, docs: [n, ...tabs], at: d.at };
}
async function docPackage(req: Viewer, n: Note): Promise<Entry[] | Bad> {
  const got = await docFiles(req, n, true);
  if ("error" in got) return got;
  const known = noteKnown(req);
  const said = got.docs.flatMap((x, i) => saidOut((noteFor(req, x, known, true).comments || []) as NoteComment[], (c) => (c.quote ? { kind: "text", ref: got.at[i], quote: c.quote } : i ? { kind: "text", ref: got.at[i] } : { kind: "relic" })));
  return closed(got.out, { title: n.title, emoji: n.emoji, from: n.from }, said);
}

export const fileName = (title: string, id: string): string => title.replace(/[^\w.\- ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || id;
// A package as the answer: a file to save, never shown here.
export function sendPackage(res: Res, got: Entry[] | Bad, name: string): void {
  if (!Array.isArray(got)) return void fail(res, got.status, got.error);
  sendFile(res, zipOf(got, true), `${name}.relic`);
}
export function sendFile(res: Res, body: Buffer, name: string): void {
  res.writeHead(200, {
    "content-type": "application/octet-stream",
    "content-disposition": `attachment; filename="${name}"`,
    "content-length": body.length,
    "content-security-policy": "sandbox; default-src 'none'",
    "x-content-type-options": "nosniff",
    "cache-control": "no-store",
  });
  res.end(body);
}
export const sendGrid = async (req: Viewer, res: Res, p: Page): Promise<void> => sendPackage(res, await gridPackage(req, p), fileName(p.title, p.id));

route("GET", "/api/notes/:id/download", async (req, res, { params, query }) => {
  const n = noteOr404(req, res, params.id);
  if (!n) return;
  const name = fileName(n.title, n.id);
  if (query.get("as") === "html") return sendAlone(res, await docAlone(req, n), name);
  sendPackage(res, await docPackage(req, n), name);
});
