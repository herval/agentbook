// Whiteboards (design/whiteboard.md, plugin/shared/board.ts): a board kept as an app's rows, as a Sheet's cells are
// (./sheets.ts, and ./its-rows.ts for what the two have alike). What's a whiteboard's own is here:
//
// - A write of its files (an import, a folder of an agent's, Source) makes its rows: those its rows.json gives, or the ones
//   it had. They go with the version that write makes.
// - Its board.json is its row at META in its latest version.
// - Its pictures: one given is an asset of the board's at once, and a file of each version whose elements name it.
// - Its edits (applyBoard): from its page, some fields of some elements at a time; and what an agent writes with
//   ab_artifact_data, each element checked (boardRow).
// - What its frame gets, and what agents and search read of it.

import { SHEET_KEPT, SHEET_ROWS, isObj } from "../../plugin/shared/sheet.ts";
import { typeOfFiles, typeOfPage } from "../../plugin/shared/artifact-type.ts";
import { artifactPath, fileType, mb } from "../../plugin/shared/artifacts.ts";
import { BOARD_BYTES, BOARD_JSON, BoardError, ELEMENTS, ELEMENTS_MAX, META, PAGES, PICTURES, PICTURES_MAX, PICTURE_BYTES, PICTURE_TYPES, applyBoard, boardFrom, boardRows, boardSays, boardText, boardTooMuch, boardWords, isElement, isPictureFile, orderOf, pageOf, pagesOf, pictureFile, pictureId, picturesOn, problemWith, remember } from "../../plugin/shared/board.ts";
import type { Board, Data, Known } from "../../plugin/shared/board.ts";
import { extOf } from "../../plugin/shared/canvas.ts";
import { RowsError } from "../../plugin/shared/app-rows.ts";
import { sha256 } from "../../plugin/shared/hash.ts";
import type { ArtifactFiles, By, Page, PageRows } from "../../plugin/shared/types.ts";
import { blobs, state, storage } from "../core/state.ts";
import { machineName, recordMachine } from "../core/machines.ts";
import { pageOwner } from "../core/may.ts";
import { bring } from "../page-bytes.ts";
import { AppTables } from "../storage/app-rows.ts";
import { filesBy, keepRows, keptOf, rowsIn, rowsTouched } from "./app-history.ts";
import { changedSince, fill, rowsNow, rowsReady, rowsThen } from "./its-rows.ts";
import type { Bodies } from "./its-rows.ts";

const tables = storage.use(AppTables);
const bad = (message: string) => new RowsError("invalid_argument", message);
export const isBoard = (p: Page | null | undefined): boolean => !!p && typeOfPage(p) === "whiteboard";

// Whether its rows are here. One with none yet has what its board.json says.
export const boardReady = (p: Page): Promise<boolean> =>
  rowsReady(p, () => {
    const says = boardSays(blobs.read(p.files?.[BOARD_JSON]?.sha || "")?.toString("utf8") || "");
    return "error" in says ? null : [[META, JSON.stringify(says.meta)]];
  });

// The board, from its rows here: made again once they've changed. The few last used are kept.
const boards = new Map<string, { rev: number; board: Board }>();
export function boardOf(p: Page): Board {
  const { rev } = tables.rev(p.id);
  let b = boards.get(p.id);
  if (b?.rev !== rev) b = { rev, board: boardFrom(tables.rows(p.id).map((r) => [r.path, JSON.parse(r.body)] as const)) };
  boards.delete(p.id);
  boards.set(p.id, b!);
  if (boards.size > 8) boards.delete(boards.keys().next().value!);
  return b!.board;
}
// The same where its rows aren't: as its latest version kept them. Or why not.
export async function boardRead(p: Page): Promise<Board | { error: string }> {
  if (await boardReady(p)) return boardOf(p);
  const why = p.rows ? await bring(p, [p.rows]) : "nothing is kept of them yet.";
  const then = !why && p.rows ? rowsIn(p.rows) : null;
  return then ? boardFrom(then) : { error: `"${p.title}" has its elements on ${machineName(recordMachine(p)) || "another machine"}: ${why || "they aren't here."}` };
}

/* ---------- its pictures ---------- */

// An element names its picture "/_blob/<id>". One somebody gives the board is an asset of it (tables.addAsset) from that
// moment, so everyone looking sees it. A version has those its elements name among its files (_blob/<id>.png), so they go
// wherever its files do: an old version, a contact's copy, another machine of yours, a download.
const PICTURES_BYTES = 40 * 1024 * 1024; // all of one board's: an artifact's files hold 48 MB
const pathOf = (id: string, type: string): string => `${PICTURES}${id}.${Object.keys(PICTURE_TYPES).find((x) => PICTURE_TYPES[x] === type) || "png"}`;
export const pictureAt = (files: ArtifactFiles | null | undefined, id: string): string | null => Object.keys(files || {}).find((path) => pictureFile(path) === id) || null;
const hasPicture = (p: Page, id: string): boolean => !!pictureAt(p.files, id) || !!tables.asset(p.id, id);

// `files` with the pictures `ids` names and no others of _blob/: its own, else those `p` has. What leaves the board's files
// this way stays an asset, as an undo can bring back the element that names it. Any file that isn't in _blob/ stays.
function withPictures(files: ArtifactFiles, ids: Set<string>, p: Page | null): ArtifactFiles {
  const out = Object.fromEntries(Object.entries(files).filter(([path]) => ((id) => !id || ids.has(id))(pictureFile(path))));
  for (const id of ids) {
    if (!p || pictureAt(out, id)) continue;
    const at = pictureAt(p.files, id);
    const a = at ? null : tables.asset(p.id, id);
    if (at) out[at] = p.files![at];
    else if (a) out[pathOf(id, a.type)] = { sha: a.sha, size: a.size, type: a.type };
  }
  for (const [path, f] of Object.entries(p?.files || {})) {
    const id = pictureFile(path);
    if (id && !out[path] && !tables.asset(p!.id, id)) tables.addAsset(p!.id, { id, sha: f.sha, type: f.type, size: f.size, at: new Date().toISOString(), by: "{}" });
  }
  return out;
}
// A picture for the board. -> the id its elements name it by: its bytes', so one given twice is kept once.
function keepPicture(p: Page, buf: Buffer, sha: string, by: By): string {
  const ext = extOf(buf) || (/<svg[\s>]/.test(buf.subarray(0, 2000).toString("utf8")) ? "svg" : "");
  const type = PICTURE_TYPES[ext];
  if (!type) throw bad("only PNG, JPEG, WebP, GIF and SVG pictures go on a whiteboard.");
  if (buf.length > PICTURE_BYTES) throw bad(`a picture is ${mb(PICTURE_BYTES)} at most; that's ${mb(buf.length)}.`);
  const id = sha.slice(0, 32);
  if (hasPicture(p, id)) return id;
  const has = new Map(Object.entries(p.files || {}).flatMap(([path, f]) => ((x) => (x ? [[x, f.size] as const] : []))(pictureFile(path))));
  const all = tables.assets(p.id);
  for (const a of all) has.set(a.id, a.size);
  const full = () => has.size >= PICTURES_MAX || [...has.values()].reduce((n, x) => n + x, buf.length) > PICTURES_BYTES;
  // Full: those no element names any more make room, but for one just given, whose element is on its way.
  const named = full() ? picturesOn(boardOf(p).elements.values()) : null;
  if (named) for (const a of all) if (Date.parse(a.at) > Date.now() - 60e3) named.add(a.id);
  if (named) for (const x of has.keys()) if (!named.has(x)) has.delete(x);
  if (full()) throw new RowsError("quota_exceeded", `the whiteboard is full: ${has.size} pictures, ${mb([...has.values()].reduce((n, x) => n + x, 0))}, of ${PICTURES_MAX} and ${mb(PICTURES_BYTES)}.`);
  if (named) for (const a of all) if (!named.has(a.id)) tables.removeAsset(p.id, a.id);
  const owner = pageOwner(p);
  if (owner) blobs.claim(sha, owner);
  tables.addAsset(p.id, { id, sha, type, size: buf.length, at: new Date().toISOString(), by: JSON.stringify(by) });
  return id;
}
// One its page gives it ({ b64 }), from whoever may edit. -> what an element names it by.
export async function pictureGiven(p: Page, a: Data, edits: boolean, by: By, uid: string): Promise<{ src: string }> {
  if (!edits) throw new RowsError("not_granted", "you can see this whiteboard, not change it.");
  if (!(await boardReady(p))) throw new RowsError("unavailable", `the elements are on ${machineName(recordMachine(p)) || "another machine"}.`);
  const buf = Buffer.from(typeof a.b64 === "string" ? a.b64 : "", "base64");
  if (buf.length > PICTURE_BYTES) throw bad(`a picture is ${mb(PICTURE_BYTES)} at most; that's ${mb(buf.length)}.`);
  return { src: `/${PICTURES}${keepPicture(p, buf, blobs.put(buf, uid), by)}` };
}
// Those an agent's writes name by a path where it works, kept (`given`: each path's sha, whose bytes are here), and the
// writes with what they're named by from here on.
export function picturesNamed<T extends { path: string; data?: unknown }>(p: Page, writes: T[], given: Map<string, string>, by: By): T[] {
  return writes.map((w) => {
    const sha = isElement(w.path) && isObj(w.data) && typeof w.data.src === "string" ? given.get(w.data.src) : undefined;
    const buf = sha && blobs.read(sha);
    if (!buf) return w;
    try {
      return { ...w, data: { ...(w.data as Data), src: `/${PICTURES}${keepPicture(p, buf, sha, by)}` } };
    } catch (e) {
      throw e instanceof RowsError ? new RowsError(e.code, `${w.path.slice(ELEMENTS.length)}: ${e.message}`) : e;
    }
  });
}
// A folder's rows.json, whose elements name pictures by their path in it ("shop.png"): those files named as a board's are.
function picturesPut(text: string, files: ArtifactFiles): { text: string; files: ArtifactFiles } {
  let rows: unknown;
  try {
    rows = JSON.parse(text);
  } catch {}
  if (!isObj(rows)) return { text, files };
  const out = { ...files };
  const moved = new Set<string>();
  for (const [path, d] of Object.entries(rows)) {
    if (!isElement(path) || !isObj(d) || d.type !== "image" || pictureId(d.src)) continue;
    const at = typeof d.src === "string" && !d.src.startsWith("data:") ? artifactPath(d.src) : null;
    if (!at || !files[at] || !isPictureFile(at)) continue;
    const id = files[at].sha.slice(0, 32);
    out[pathOf(id, files[at].type)] = files[at];
    d.src = `/${PICTURES}${id}`;
    if (at !== pathOf(id, files[at].type)) moved.add(at);
  }
  // Under its id now, and not twice.
  for (const at of moved) delete out[at];
  return moved.size ? { text: JSON.stringify(rows), files: out } : { text, files };
}

/* ---------- a write of its files ---------- */

// What a write of `files` makes of a whiteboard's rows, as sheetWrite says it of a Sheet's: `files` without its rows.json,
// the rows as they're kept for the version it makes, and `put`, which has them be the board's once that's made.
export interface RowsWrite {
  files: ArtifactFiles;
  rows?: PageRows;
  put: (id: string, by: object) => string[];
}
export async function boardWrite(given: ArtifactFiles, p: Page | null, owner: string, agent = false): Promise<RowsWrite | { error: string }> {
  const { [SHEET_ROWS]: sent, ...files } = given;
  const says = boardSays(blobs.read(files[BOARD_JSON].sha)?.toString("utf8") || "");
  if ("error" in says) return says;
  const was = isBoard(p) ? p : null;
  if (was) {
    if (!(await boardReady(was))) return { error: `The elements are on ${machineName(recordMachine(was)) || "another machine"}: change the whiteboard there.` };
    await keepRows(was.id);
  }
  const text = boardText(says.meta);
  const buf = Buffer.from(text, "utf8");
  files[BOARD_JSON] = { sha: blobs.put(buf, owner), size: buf.length, type: fileType(BOARD_JSON) };
  let rows: Bodies;
  let all = files;
  if (sent) {
    const put = picturesPut(blobs.read(sent.sha)?.toString("utf8") || "", files);
    all = put.files;
    const r = boardRows(put.text, says.asIs);
    if ("error" in r) return r;
    const mine = agent && !says.asIs;
    const note = mine && r.rows.find(([path, d]) => isElement(path) && d.type === "note");
    if (note) return { error: `${note[0].slice(ELEMENTS.length)}: ${NOTES}` };
    const none = mine && r.rows.map(([path, d]) => [path, isElement(path) && d.type === "image" ? pictureId(d.src) : null]).find(([, id]) => id && !pictureAt(all, id) && !(was && hasPicture(was, id)));
    if (none) return { error: `${none[0]!.slice(ELEMENTS.length)}: ${noPicture(none[1]!)}` };
    rows = r.rows.map(([path, d]) => [path, JSON.stringify(mine && isElement(path) && !d.by ? { ...d, by: "agent" } : d)]);
  } else if (was) {
    if (boardText(boardOf(was).meta) === text) return { files: withPictures(files, picturesOn(boardOf(was).elements.values()), was), put: () => [] };
    rows = tables.rows(was.id).filter((r) => r.path !== META).map((r) => [r.path, r.body]);
  } else rows = [];
  rows.push([META, JSON.stringify(says.meta)]);
  const over = boardTooMuch(rows);
  if (over) return { error: over };
  return {
    files: withPictures(all, picturesOn(rows.flatMap(([path, body]) => (isElement(path) && body.includes(PICTURES) ? [JSON.parse(body)] : []))), was),
    rows: await keptOf(rows, owner),
    put: (id, by) => {
      fill(id, rows, by);
      return rows.map(([path]) => path);
    },
  };
}
// As its rows are kept in a version, its board.json is what its row says by then, and its pictures those they name.
filesBy((p) => {
  if (!isBoard(p)) return null;
  const meta = JSON.parse(tables.row(p.id, META)?.body || "null");
  if (!isObj(meta)) return null;
  const buf = Buffer.from(boardText(meta), "utf8");
  const files = withPictures(p.files!, picturesOn(boardOf(p).elements.values()), p);
  const same = Object.keys(files).join() === Object.keys(p.files!).join();
  if (sha256(buf) === p.files![BOARD_JSON].sha) return same ? null : files;
  return { ...files, [BOARD_JSON]: { sha: blobs.put(buf, pageOwner(p)), size: buf.length, type: fileType(BOARD_JSON) } };
});

/* ---------- its edits ---------- */

// The wrong elements a board has had (applyBoard's `known`), by a hash of what each was: those its edits took off or changed
// since agentbook started, and the ones in its last versions, which are read once one is asked for that isn't among those.
const VERSIONS_READ = 20;
function knownFrom(page: string): Known {
  const had = new Set<string>();
  let older: PageRows[] | null = null; // the versions left to read, the oldest first
  const known: Known = {
    add(like) {
      had.add(sha256(like));
      if (had.size > 20_000) had.delete(had.values().next().value!);
    },
    has(like) {
      const key = sha256(like);
      older ||= state.page_versions.flatMap((v) => (v.page === page && v.snapshot.rows ? [v.snapshot.rows] : [])).slice(-VERSIONS_READ);
      while (!had.has(key) && older.length) for (const [path, d] of rowsIn(older.pop()!) || []) if (isElement(path)) remember(known, path.slice(ELEMENTS.length), d);
      return had.has(key);
    },
  };
  return known;
}
// The few boards last changed keep theirs.
const knowns = new Map<string, Known>();
function knownOn(page: string): Known {
  const known = knowns.get(page) || knownFrom(page);
  knowns.delete(page);
  knowns.set(page, known);
  if (knowns.size > 8) knowns.delete(knowns.keys().next().value!);
  return known;
}

let tell: (page: string, paths: string[]) => void = () => {};
export const boardTells = (f: typeof tell) => void (tell = f);
const made = new Set<string>(); // the edits made lately, by the keys their frames gave them
// What its frame asks ({ op, args } to /api/pages/:id/use): "board.edit" makes its edits, all of them or none, and both
// answer with what changed since the frame last had it.
export async function boardCall(p: Page, op: string, a: Data, edits: boolean, by: By): Promise<unknown> {
  if (op === "board.since") return changedSince(p, a, META);
  if (op !== "board.edit") return undefined;
  if (!edits) throw new RowsError("not_granted", "Couldn't save: you can see this whiteboard, not change it.");
  if (!(await boardReady(p))) throw new RowsError("unavailable", `Couldn't save: the elements are on ${machineName(recordMachine(p)) || "another machine"}.`);
  // One that came already, whose answer got lost, isn't made twice.
  const key = typeof a.key === "string" && a.key ? `${p.id} ${a.key.slice(0, 80)}` : "";
  if (key && made.has(key)) return changedSince(p, a, META);
  try {
    const done = applyBoard(boardOf(p), a.edits, knownOn(p.id));
    save(p, done.board, done.paths, by);
  } catch (e) {
    throw e instanceof BoardError ? new RowsError("invalid_argument", `Couldn't save: ${e.message}`) : e;
  }
  if (key) made.add(key);
  if (made.size > 5000) made.delete(made.values().next().value!);
  return changedSince(p, a, META);
}
function save(p: Page, now: Board, paths: string[], by: By): void {
  if (!paths.length) return;
  const at = new Date().toISOString();
  const said = JSON.stringify(by);
  const before = tables.size(p.id).bytes;
  tables.together(() => {
    for (const path of paths) {
      const data = path === META ? now.meta : path === PAGES ? (Object.keys(now.pages).length ? now.pages : null) : now.elements.get(path.slice(ELEMENTS.length));
      if (data) tables.put(p.id, path, JSON.stringify(data), at, said);
      else tables.remove(p.id, path);
    }
    const { bytes } = tables.size(p.id);
    if (bytes > BOARD_BYTES && bytes > before) throw new RowsError("quota_exceeded", `Couldn't save: a whiteboard holds up to ${mb(BOARD_BYTES)}.`);
  });
  boards.set(p.id, { rev: tables.rev(p.id).rev, board: now });
  tell(p.id, paths);
  rowsTouched(p.id, paths, by);
}

/* ---------- agents ---------- */

const NOTES = 'sticky notes are people\'s. Use a shape: { "kind": "rounded", "color": "yellow" }.';
const noPicture = (id: string) => `there's no picture "/${PICTURES}${id}" on this whiteboard. Give the path of its file where you work.`;
// A row an agent writes to a whiteboard (ab_artifact_data), checked: what it's kept as, or a throw that says what's wrong.
// What was wrong before a change to it (it came from elsewhere) is no reason to refuse that. `was`: the row there now.
// `data` null: it goes.
export function boardRow(p: Page, path: string, data: Data | null, was: Data | null): Data | null {
  if (path === META) {
    if (!data || !Array.isArray(data.order)) throw bad(`${META} is { "v": 1, "title": "…", "order": ["e1", …] }: every element, back to front.`);
    return data;
  }
  if (path === PAGES) return data;
  if (!isElement(path)) throw bad(`"${path}" isn't on a whiteboard: an element is elements/<id>, the order ${META}, the pages ${PAGES}.`);
  const id = path.slice(ELEMENTS.length);
  if (was?.locked === true) throw bad(`${id} is locked: your person unlocks it on the board.`);
  if (!data) return null;
  if (data.type === "note" && was?.type !== "note") throw bad(`${id}: ${NOTES}`);
  const wrong = problemWith(id, data);
  if (wrong && !(was && problemWith(id, was))) throw bad(wrong);
  const picture = data.type === "image" && data.src !== was?.src ? pictureId(data.src) : null;
  if (picture && !hasPicture(p, picture)) throw bad(`${id}: ${noPicture(picture)}`);
  return was || data.by ? data : { ...data, by: "agent" };
}
export const boardFull = (rows: number, bytes: number): string | null => (rows - 1 > ELEMENTS_MAX ? `A whiteboard holds up to ${ELEMENTS_MAX.toLocaleString("en-US")} elements.` : bytes > BOARD_BYTES ? `A whiteboard holds up to ${mb(BOARD_BYTES)}.` : null);

// What an agent reads of one before it reads its elements: how many of each type, on which pages.
export function boardSaid(b: Board): { elements: number; types: Record<string, number>; pages: { id: string; name: string; elements: number }[] } {
  const types: Record<string, number> = {};
  const on = new Map<string | null, number>();
  for (const [id, d] of b.elements) {
    types[String(d.type)] = (types[String(d.type)] || 0) + 1;
    const page = pageOf(b, id, d);
    on.set(page, (on.get(page) || 0) + 1);
  }
  return { elements: b.elements.size, types, pages: pagesOf(b).map((p) => ({ id: p.id, name: p.name, elements: on.get(p.id) || 0 })) };
}

/* ---------- its frame, its files to keep, and search ---------- */

// All of its rows, as gzipped JSON: as they are now (`live`), else as version `v` kept them. Null when they aren't here.
export const boardBytes = async (p: Page, v: number, live: boolean): Promise<Buffer | null> => (live && (await boardReady(p)) ? rowsNow(p) : rowsThen(p, v, live));
// A contact's copy has them among its files (../publish.ts).
export const keptOfTheirs = (files: ArtifactFiles): string | null => (typeOfFiles(files) === "whiteboard" && files[SHEET_KEPT]?.sha) || null;
// The files to take home, which make it again where they're brought in: its board.json, a rows.json and its pictures.
// `rows`: those of boardBytes. `files`: that version's.
export async function boardHome(p: Page, rows: [string, Data][], files: ArtifactFiles): Promise<[string, Buffer][]> {
  const b = boardFrom(rows);
  const pictures = Object.entries(withPictures(files, picturesOn(b.elements.values()), p)).filter(([path]) => pictureFile(path));
  await bring(p, pictures.map(([, f]) => f));
  return [
    [BOARD_JSON, Buffer.from(boardText({ ...b.meta, title: p.title, order: orderOf(b), asIs: true }), "utf8")],
    [SHEET_ROWS, Buffer.from(JSON.stringify(Object.fromEntries(rows.filter(([path]) => path !== META)), null, 1), "utf8")],
    ...pictures.flatMap(([path, f]) => ((buf) => (buf ? [[path, buf] as [string, Buffer]] : []))(blobs.read(f.sha))),
  ];
}
const words = new Map<string, string>();
// A whiteboard's words, by its rows here, else as they were last kept.
export function wordsOnBoard(p: Page): string {
  if (tables.rev(p.id).rev > 0) return boardWords(boardOf(p));
  if (!p.rows || !blobs.has(p.rows.sha)) return "";
  let w = words.get(p.rows.sha);
  if (w == null) {
    const then = rowsIn(p.rows);
    w = then ? boardWords(boardFrom(then)) : "";
    if (words.size > 500) words.delete(words.keys().next().value!);
    words.set(p.rows.sha, w);
  }
  return w;
}
