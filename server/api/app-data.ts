// What an app's page asks agentbook for (design/unified-artifacts.md, "App"): its page calls `await claude.use(name)`
// in its frame (server/page-frame.ts), agentbook's page passes that on (web/components/pages/app-use.ts), and here it's
// answered, as whoever is looking:
//
// - db: the rows the app keeps (server/storage/app-rows.ts), by the rules it sets (plugin/shared/app-rows.ts). Whoever
//   has it open hears of a change at once, on their page's stream (`app` event: which collections changed).
// - user: who's looking, and the people its rows name: an id of their own for each person, the same in every app.
// - artifact: its page saves itself as a new version, for the people who change it.
// - assets: files its page is given, kept as blobs, for the people who change it.
// - downloads: agentbook's page saves the file itself; nothing of it comes here.
//
// Agents read and write the same rows with ab_artifact_data, as their person: what the rules let them, they do.
// The rows stay when the app gets a new version. What they were is kept in its versions too, and may come back with one
// (./app-history.ts). They're kept on one agentbook, its machine's (here): another of yours shows the app without them.

import crypto from "node:crypto";
import { isItsRows, typeOfFiles, typeOfPage } from "../../plugin/shared/artifact-type.ts";
import { ARTIFACT_BYTES, ARTIFACT_FILES, ARTIFACT_INDEX, artifactBytes, artifactPath, fileType, mb } from "../../plugin/shared/artifacts.ts";
import { opOf, rulesFile } from "../../plugin/shared/relic.ts";
import { ROWS_BYTES, ROWS_MAX, RowsError, appSays, idOf, isRowPath, levelsAt, mayRead, mayWrite, merged, parentOf, pathProblem, queryFrom, rowText, rowsMark, runQuery } from "../../plugin/shared/app-rows.ts";
import type { AppSays, RowsWho } from "../../plugin/shared/app-rows.ts";
import { DASH_JSON, dashSays, datasetAsk, rowsFrom } from "../../plugin/shared/dash-page.ts";
import type { DashSays } from "../../plugin/shared/dash-page.ts";
import { slideId } from "../../plugin/shared/deck.ts";
import type { ArtifactFiles, By, Page, PageRows } from "../../plugin/shared/types.ts";
import { parseContentLink } from "../../plugin/shared/links.ts";
import { ACCOUNT, SIGNIN_RELAY } from "../config.ts";
import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import { pictureBytes } from "../avatars.ts";
import { accounts, blobs, commit, state, storage } from "../core/state.ts";
import { contactsOf } from "../core/follows.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Viewer } from "../core/http.ts";
import { firesHere, machineName, recordMachine } from "../core/machines.ts";
import { viewerName } from "../core/refs.ts";
import { dashboards, live } from "../core/services.ts";
import type { Asker, Reply } from "../core/types.ts";
import { bring } from "../page-bytes.ts";
import { AppTables } from "../storage/app-rows.ts";
import { keepRows, putBack, rowsIn, rowsNow, rowsTouched, rulesBy } from "./app-history.ts";
import { filesAt, filesV, isArtifact, saveFiles } from "./artifacts.ts";
import type { Draft } from "./artifacts.ts";
import { boardCall, boardFull, boardOf, boardReady, boardRow, boardSaid, boardTells, isBoard, pictureGiven, picturesNamed } from "./boards.ts";
import { blobOk } from "./groups.ts";
import { isSheet, openBy, rowsReady, sheetCall, tellBy } from "./sheets.ts";
import { pageKeptBy, pageLink, pageOr404, pageOwner, pageReachable, pageSees } from "./pages.ts";
import { notThere, pageKeepers, pageMay } from "../core/may.ts";

const tables = storage.use(AppTables);
const ASSET_BYTES = 32 * 1024 * 1024;
const ASSETS_BYTES = 256 * 1024 * 1024; // all of an app's
const ASSETS_MAX = 1000;
const ASSET_TYPES = /^(image\/(png|jpeg|gif|webp|svg\+xml)|video\/(mp4|webm)|application\/(pdf|json)|font\/(woff2|woff|ttf|otf)|text\/(csv|markdown|plain|css|javascript))$/;
const bad = (message: string) => new RowsError("invalid_argument", message);
// (claude.ai's pages know this one as invalid_argument: ../app-bridge.ts tells them so.)
const notYours = (path: string) => new RowsError("not_granted", `You can't write "${path}" in this page.`);

/* ---------- who ---------- */

// A person as an app knows them: an id that's the same for them in every app here, and says nothing of who they are.
export const appUserId = (uid: string) => `u_${crypto.createHash("sha256").update(`agentbook app user ${uid}`).digest("base64url").replace(/[-_]/g, "x").slice(0, 22)}`;
// An agent of theirs is who they are there when it may change the app, else it only looks (pageKeptBy).
const levelOf = (p: Page, u: Pick<User, "id" | "username" | "as">): RowsWho["level"] => (!pageKeptBy(p, u) ? "view" : pageOwner(p) === u.id ? "owner" : "admin");
const whoOf = (p: Page, u: Pick<User, "id" | "username">): RowsWho => ({ level: levelOf(p, u), self: appUserId(u.id) });

const COLORS = ["#2a78d6", "#c2410c", "#15803d", "#a16207", "#be185d", "#0f766e", "#4a3aa7", "#b91c1c"];
const colorOf = (id: string) => COLORS[crypto.createHash("sha256").update(id).digest()[0] % COLORS.length];
const drawn = (color: string, letter: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="20" fill="${color}"/><text x="20" y="26" font-family="system-ui,sans-serif" font-size="17" font-weight="600" fill="#fff" text-anchor="middle">${letter}</text></svg>`)}`;
const AVATAR_MAX = 256 * 1024;
interface Profile {
  id: string;
  name: string;
  avatarUrl: string;
  color: string;
  email: null;
  isMe: boolean;
  guest: boolean;
  roles: null;
}
const nobody = (id: string): Profile => ({ id, name: "", avatarUrl: drawn("#8a93a0", ""), color: colorOf(id), email: null, isMe: false, guest: false, roles: null });
function profileOf(u: User, me: string): Profile {
  const id = appUserId(u.id);
  const pic = pictureBytes(u.avatar);
  const name = u.display_name || u.username;
  const letter = (name.match(/[\p{L}\p{N}]/u)?.[0] || "").toUpperCase();
  const type = u.avatar?.type || "";
  return { ...nobody(id), name, avatarUrl: pic && pic.length <= AVATAR_MAX && /^image\/(png|jpeg|webp|gif)$/.test(type) ? `data:${type};base64,${pic.toString("base64")}` : drawn(colorOf(id), letter), isMe: u.id === me };
}
// The people an app may name to someone: them, who keeps it, and their own contacts.
function peopleFor(p: Page, uid: string): User[] {
  const ids = new Set([uid, pageOwner(p), ...(p.contributors || []).map((c) => accounts.byUsername(c.user)?.id), ...contactsOf(uid)].filter(Boolean) as string[]);
  return [...ids].map((id) => accounts.byId(id)).filter((u): u is User => !!u && !u.deleted && !u.disabled);
}

/* ---------- what its relic.json says ---------- */

const said = new Map<string, AppSays>();
const saysOf = (p: Page): AppSays => saysIn(p.files);
export function saysIn(files: ArtifactFiles | null | undefined): AppSays {
  const read = (path: string) => blobs.read(files?.[path]?.sha || "")?.toString("utf8") ?? null;
  const name = rulesFile(files, read);
  if (!name) return { rules: [], publish: true };
  const f = files![name];
  let s = said.get(f.sha);
  if (!s) {
    // One that's wrong can't be saved, so this is one whose bytes aren't here: nobody but its owner writes till they are.
    const r = appSays(read(name) ?? "", name);
    s = "error" in r ? { rules: [{ path: "", read: "owner", write: "owner" }], publish: false } : r;
    if (said.size > 500) said.clear();
    if (!("error" in r)) said.set(f.sha, s);
  }
  return s;
}
rulesBy((p) => saysOf(p).rules);
// Whether an app has rows, or had some, or has them on another agentbook of yours: it starts with none then.
export const keepsRows = (p: Page): boolean => !!p.rows || tables.rev(p.id).rev > 0 || !firesHere(p);
// Whether this is the agentbook that keeps its rows: its machine's, as for what a routine of it does (firesHere), or one
// that has some already. Its files are on every agentbook of yours (../page-bytes.ts), and its rows on one, or each would
// take its own.
const here = (p: Page) => !!p.files?.[ARTIFACT_INDEX] && blobs.has(p.files[ARTIFACT_INDEX].sha) && (firesHere(p) || tables.rev(p.id).rev > 0);

// A Sheet's rows and a whiteboard's are put here when this is where they go and it has none yet.
const readied = async (p: Page): Promise<unknown> => (isSheet(p) ? rowsReady(p) : isBoard(p) ? boardReady(p) : null);

/* ---------- its rows ---------- */

// An app's rows, by the rules, for one person. `key` is whose rows: the app's, or a look's own copy of them.
interface Rows {
  key: string;
  page: Page;
  who: RowsWho;
  by: string;
}
const rowsOf = (p: Page, u: Pick<User, "id" | "username">, by: object, key = p.id): Rows => ({ key, page: p, who: whoOf(p, u), by: JSON.stringify(by) });
type Data = Record<string, unknown>;
type Row = { id: string; rev: number; data: Data };
const need = (path: unknown, rows: boolean): string => {
  const wrong = pathProblem(path, rows);
  if (wrong) throw bad(wrong);
  return path as string;
};
function getRow(R: Rows, path: string): Row | null {
  if (!mayRead(saysOf(R.page).rules, path, R.who)) return null;
  const r = tables.row(R.key, path);
  return r && { id: idOf(path), rev: r.rev, data: JSON.parse(r.body) as Data };
}
// The same for a page that listens: what it has (`since`, its row's rev) isn't sent again.
function getRowSince(R: Rows, path: string, since: number): Row | { same: true } | null {
  const r = getRow(R, path);
  return r && since && r.rev === since ? { same: true } : r;
}
// A query asked again by a page that has its rows as of `since`, whose ids in order make `mark`: the rows changed since,
// and the ids now when they aren't those. A rev the app hasn't reached (a backup put back) has nothing to go by.
function getRowsSince(R: Rows, path: string, a: Data): { rows: Row[]; rev: number; ids?: string[] } {
  const all = getRows(R, path, a);
  const { rev } = tables.rev(R.key);
  const since = Number(a.since) || 0;
  if (!since) return { rows: all, rev };
  const ids = all.map((r) => r.id);
  return { rows: since > rev ? all : all.filter((r) => r.rev > since), rev, ...(rowsMark(ids) === a.mark ? {} : { ids }) };
}
function getRows(R: Rows, path: string, query: unknown): Row[] {
  const q = queryFrom(query);
  const { rules } = saysOf(R.page);
  const all = tables.rows(R.key, path).filter((r) => mayRead(rules, r.path, R.who));
  return runQuery(all.map((r) => ({ id: idOf(r.path), rev: r.rev, data: JSON.parse(r.body) as Data })), q);
}
type Write = { path: string; data?: unknown; how: "set" | "update" | "delete" };
// Its writes, all of them or none.
function writeRows(R: Rows, writes: Write[]): void {
  if (isSheet(R.page)) throw bad(`"${R.page.title}" is a Sheet: ab_sheet changes its cells.`);
  const board = isBoard(R.page);
  const { rules } = saysOf(R.page);
  const now = new Date().toISOString();
  const touched = tables.together(() => {
    const paths: string[] = [];
    const before = tables.size(R.key);
    let { rows, bytes } = before;
    for (const w of writes) {
      const path = need(w.path, true);
      if (!mayWrite(rules, path, R.who)) throw notYours(path);
      const was = tables.row(R.key, path);
      if (w.how === "delete") {
        if (board && was) boardRow(R.page, path, null, JSON.parse(was.body) as Data);
        if (was && tables.remove(R.key, path)) {
          rows--;
          bytes -= Buffer.byteLength(was.body);
          paths.push(path);
        }
        continue;
      }
      if (w.how === "update" && !was) throw bad(`There's no "${path}" to update.`);
      // Merged before it's checked, so what comes out fits too.
      const next = w.how === "update" ? merged(JSON.parse(was!.body) as Data, JSON.parse(rowText(w.data)) as Data) : w.data;
      const body = rowText(board ? boardRow(R.page, path, JSON.parse(rowText(next)) as Data, was && (JSON.parse(was.body) as Data)) : next);
      if (was?.body === body) continue;
      if (!was && ++rows > ROWS_MAX) throw new RowsError("quota_exceeded", `This page has ${ROWS_MAX} rows, the most a page keeps: delete some, or keep several things in one.`);
      bytes += Buffer.byteLength(body) - (was ? Buffer.byteLength(was.body) : 0);
      if (bytes > ROWS_BYTES && Buffer.byteLength(body) > (was ? Buffer.byteLength(was.body) : 0)) throw new RowsError("quota_exceeded", `This page's rows are at their ${mb(ROWS_BYTES)}: delete some, or make them smaller.`);
      tables.put(R.key, path, body, now, R.by);
      paths.push(path);
    }
    const full = board && paths.length && boardFull(rows, bytes);
    if (full && bytes > before.bytes) throw new RowsError("quota_exceeded", full);
    return paths;
  });
  if (!touched.length) return;
  changed(R.key, touched);
  rowsTouched(R.key, touched, JSON.parse(R.by) as By);
}
// The rows a version had, put back as `u` restores it, where they come back with it (./app-history.ts says when): what
// its rows are now, for the restore to name, or null when they stay as they are.
export async function rowsBack(p: Page, v: number, u: User): Promise<{ rows: PageRows } | { error: string } | null> {
  const then = state.page_versions.find((x) => x.page === p.id && x.v === v)?.snapshot;
  if (!then?.rows) return null;
  // A Sheet and a whiteboard are their rows: they come back with any version of it.
  const same = (a: ArtifactFiles = {}, b: ArtifactFiles = {}) => [...new Set([...Object.keys(a), ...Object.keys(b)])].every((f) => a[f]?.sha === b[f]?.sha);
  if (!isItsRows(p) && !same(then.files, p.files)) return null;
  await readied(p);
  if (!here(p)) return { error: `Couldn't restore v${v}: the rows are on ${machineName(recordMachine(p)) || "another machine"}.` };
  const why = await bring(p, [then.rows]);
  const rows = why ? null : rowsIn(then.rows);
  if (!rows) return { error: `Couldn't restore v${v}: ${why || "agentbook doesn't have those rows any more."}` };
  await keepRows(p.id);
  const at = putBack(p.id, rows, saysOf(p).rules, whoOf(p, u), { user: u.username });
  if (!at.length) return null;
  changed(p.id, at.map((x) => `${x}/any`));
  return { rows: await rowsNow(p) };
}

// A row held for a moment, by one of those who ask (acquire): one editor at a time, a seat claimed once. Kept in memory:
// each ends on its own within ten minutes.
const leases = new Map<string, { holder: string; until: number }>();
function acquire(R: Rows, b: Data): unknown {
  const path = need(b.path, true);
  const holder = typeof b.holder === "string" ? b.holder.slice(0, 200) : "";
  if (!holder) throw bad("acquire takes { holder }: who's asking.");
  if (!mayWrite(saysOf(R.page).rules, path, R.who)) throw notYours(path);
  const now = Date.now();
  for (const [k, l] of leases) if (l.until <= now) leases.delete(k);
  const key = `${R.key}\0${path}`;
  const held = leases.get(key);
  const iso = (ms: number) => new Date(ms).toISOString();
  if (held && held.holder !== holder) return { acquired: false, expiresAt: iso(held.until) };
  if (!held && leases.size >= 5000) throw new RowsError("resource_exhausted", "Too many rows are held at once.");
  const ms = Math.min(600e3, Math.max(1000, Number(b.ttlMs) || 30e3));
  if (b.data != null) writeRows(R, [{ path, data: b.data, how: tables.row(R.key, path) ? "update" : "set" }]);
  leases.set(key, { holder, until: now + ms });
  return { acquired: true, holder, version: tables.row(R.key, path)?.rev ?? 0, expiresAt: iso(now + ms) };
}

/* ---------- who has it open ---------- */

// The pages with an app open that read its rows: each is told, on its stream, which collections changed, of those with
// a row in them it may read. What changed it asks for again.
const watching = new Map<string, Map<string, Viewer>>();
export const rowsChanged = (page: string, paths: string[]): void => changed(page, paths);
tellBy(changed);
boardTells(changed);
openBy((page) => !!watching.get(page)?.size);
// Told of every app whose rows changed, whoever has it open (./public-site.ts).
const heard: ((page: string) => void)[] = [];
export const onRows = (f: (page: string) => void): void => void heard.push(f);
// How many times an app's rows have changed.
export const rowsRev = (page: string): number => tables.rev(page).rev;
function changed(key: string, paths: string[]): void {
  if (state.pages[key]) for (const f of heard) f(key);
  const on = watching.get(key);
  const p = state.pages[key];
  if (!on || !p) return;
  const { rules } = saysOf(p);
  for (const [liveId, viewer] of on) {
    const who = viewer.user && pageSees(viewer, p) ? whoOf(p, viewer.user) : null;
    const at = who ? [...new Set(paths.filter((x) => mayRead(rules, x, who)).map(parentOf))] : [];
    if (!who || (at.length && !live.tell(viewer as Parameters<typeof live.tell>[0], liveId, "app", { page: key, at }))) on.delete(liveId);
  }
  if (!on.size) watching.delete(key);
}

/* ---------- what its page asks ---------- */

// Calls one person's pages make of one app: past this, a page that's looping waits.
const CALLS = 400;
const CALLS_MS = 10e3;
const calls = new Map<string, { n: number; until: number }>();
function paced(key: string): void {
  const now = Date.now();
  if (calls.size > 2000) for (const [k, c] of calls) if (c.until < now) calls.delete(k);
  const c = calls.get(key);
  if (!c || c.until < now) return void calls.set(key, { n: 1, until: now + CALLS_MS });
  if (++c.n > CALLS) throw new RowsError("resource_exhausted", "That's too many calls at once: ask for less, or less often.");
}
const obj = (v: unknown): Data => (v && typeof v === "object" && !Array.isArray(v) ? (v as Data) : {});

// What a page may have, and what it starts with: null for what agentbook hasn't (the page is told to expect that).
function use(p: Page, u: User, name: string, look = false): unknown {
  const who = whoOf(p, u);
  const edits = who.level !== "view";
  if (["db", "self", "artifact", "downloads"].includes(name)) return look && name === "downloads" ? null : {};
  if (name === "assets") return edits && !look ? {} : null;
  if (name !== "user") return null;
  const writes = levelsAt(saysOf(p).rules, "", who.self)!.write;
  const shared = writes !== "self" && mayWrite(saysOf(p).rules, "", who);
  return { me: { ...profileOf(u, u.id), isOwner: who.level === "owner", canEdit: edits }, can: { "data.write": shared, "files.write": edits, "assets.write": edits, "people.add": false }, nobody: nobody("") };
}
function rowsCall(R: Rows, op: string, a: Data): unknown {
  if (op === "db.get") return getRowSince(R, need(a.path, true), Number(a.since) || 0);
  if (op === "db.query") return a.since == null ? { rows: getRows(R, need(a.path, false), a) } : getRowsSince(R, need(a.path, false), a);
  if (op === "db.set" || op === "db.update" || op === "db.delete") return void writeRows(R, [{ path: String(a.path ?? ""), data: a.data, how: op.slice(3) as Write["how"] }]);
  if (op === "db.acquire") return acquire(R, a);
  throw new RowsError("capability_removed", `agentbook has no "${op}".`);
}
function peopleCall(p: Page, u: User, op: string, a: Data): unknown {
  if (op === "user.profiles") {
    const ids = Array.isArray(a.ids) ? a.ids.slice(0, 500).map((x) => str(x, 200)) : [];
    const known = new Map(peopleFor(p, u.id).map((x) => [appUserId(x.id), x]));
    return Object.fromEntries(ids.map((id) => [id, known.has(id) ? profileOf(known.get(id)!, u.id) : nobody(id)]));
  }
  const q = str(a.q, 100).trim().toLowerCase().replace(/^@/, "");
  return peopleFor(p, u.id).filter((x) => !q || x.username.toLowerCase().includes(q) || (x.display_name || "").toLowerCase().includes(q)).slice(0, 8).map((x) => profileOf(x, u.id));
}
// The page a link of ours is to: this page's own address, or the relay's (core/links.ts), which is whose account it says.
function pageIn(ref: string): string | null {
  const shared = parseContentLink(ref, SIGNIN_RELAY);
  if (shared && !("error" in shared)) return shared.kind === "page" && shared.acct === ACCOUNT?.account ? shared.id : null;
  const id = ref.match(/#\/pages\/([^/?#]+)/)?.[1];
  return id ? decodeURIComponent(id) : null;
}
// Other things of agentbook's a page names, by a link or an id: their titles now, for whoever's looking.
function titlesCall(viewer: Viewer, a: Data): unknown {
  const refs = Array.isArray(a.refs) ? a.refs.slice(0, 200).map((x) => str(x, 400)) : [];
  return Object.fromEntries(
    refs.map((ref) => {
      const id = pageIn(ref);
      const q = state.pages[id || ref] || Object.values(state.pages).find((x) => x.from && x.from === ref.split(/[?#]/)[0]);
      return [ref, q && pageSees(viewer, q) ? { id: q.id, title: q.title, type: typeOfPage(q) } : { id: "", title: "", type: null }];
    }),
  );
}

// Its page saves itself: the whole of it (`html`), or some of its files ({ path: { b64 } | null, ifMatch? }). `base` is
// the version it was running: a change made since is a conflict, unless every file says which copy of it it replaces.
const SAVES = 30;
const SAVES_MS = 5 * 60e3;
const saves = new Map<string, number[]>();
async function publish(p: Page, u: User, a: Data): Promise<unknown> {
  const refuse = (code: string, message: string, extra: Data = {}) => Object.assign(new RowsError(code, message), { extra });
  if (levelOf(p, u) === "view") throw refuse("not_writer", "Only the people who can edit this page can save new versions.");
  if (!saysOf(p).publish) throw refuse("not_granted", "This page isn't allowed to save new versions.");
  if (p.archived) throw refuse("not_granted", "It's archived.");
  const now = Date.now();
  const lately = (saves.get(p.id) || []).filter((t) => t > now - SAVES_MS);
  if (lately.length >= SAVES) throw refuse("rate_limited", `It saved itself ${SAVES} times in five minutes. Save less often, several changes at once.`);
  const files = { ...(p.files || {}) };
  const whole = typeof a.html === "string";
  const given = whole ? { [ARTIFACT_INDEX]: { b64: Buffer.from(a.html as string, "utf8").toString("base64") } } : obj(a.files);
  const named = Object.entries(given) as [string, Data | null][];
  if (!named.length) throw refuse("invalid_content", "There's nothing to save.");
  if (whole && !/^\s*<!doctype html/i.test(a.html as string)) throw refuse("invalid_content", "A page starts with <!doctype html>.");
  const live = String(p.version);
  const base = Number(a.base);
  const fresh = base >= filesV(p) && base <= p.version;
  const careful = !whole && named.every(([, f]) => f && Object.hasOwn(f, "ifMatch"));
  if (!careful && !fresh) throw refuse("conflict", `It's at v${p.version} now.`, { live });
  if (careful) {
    const paths = named.filter(([path, f]) => (files[path]?.sha ?? null) !== (f!.ifMatch ?? null)).map(([path, f]) => ({ path, expected: f!.ifMatch ?? null, actual: files[path]?.sha ?? null }));
    if (paths.length) throw refuse("conflict", `${paths.map((x) => x.path).join(", ")} changed since.`, { live, paths });
  }
  const shas: Record<string, string> = {};
  for (const [name, f] of named) {
    const path = artifactPath(name);
    if (!path) throw refuse("invalid_content", `"${str(name, 200)}" can't be a file's path.`);
    if (!f || f.delete) {
      if (path === ARTIFACT_INDEX) throw refuse("invalid_content", `A page needs an ${ARTIFACT_INDEX}.`);
      delete files[path];
      continue;
    }
    if (typeof f.b64 !== "string") throw refuse("invalid_content", `${path}: its content is text or a Blob.`);
    const buf = Buffer.from(f.b64, "base64");
    files[path] = { sha: blobs.put(buf, u.id), size: buf.length, type: fileType(path) };
    shas[path] = files[path].sha;
  }
  if (Object.keys(files).length > ARTIFACT_FILES) throw refuse("invalid_content", `A page holds up to ${ARTIFACT_FILES} files.`, { limit: { kind: "files", max: ARTIFACT_FILES } });
  if (artifactBytes(files) > ARTIFACT_BYTES) throw refuse("too_large", `The page would be ${mb(artifactBytes(files))}, over the limit of ${mb(ARTIFACT_BYTES)}.`);
  const r = await saveFiles(p, files, u, { summary: typeOfFiles(p.files) === "slides" ? slidesSaid(named.map(([path]) => artifactPath(path)!), files, p.files) : "Saved from its own page" });
  if ("error" in r) throw refuse(r.status === 409 ? "conflict" : "invalid_content", r.error, r.status === 409 ? { live: String(state.pages[p.id]?.version) } : {});
  saves.set(p.id, [...lately, now]);
  // As they were kept: a save may change what one names (its web pieces, taken in).
  for (const path of Object.keys(shas)) shas[path] = state.pages[p.id]?.files?.[path]?.sha || shas[path];
  // Whether this view has what's now saved: not when others saved between.
  return { version: String(r.version), ...(careful ? { shas } : {}), alone: fresh };
}

// What a deck's viewer saved, in its versions: the slides someone changed there by hand.
function slidesSaid(paths: string[], now: ArtifactFiles, was: ArtifactFiles): string {
  const ids = paths.filter((x) => slideId(x));
  const some = (n: number, how: string) => (n ? [`${how} ${n === 1 ? "a slide" : `${n} slides`}`] : []);
  const said = [...some(ids.filter((x) => !was[x]).length, "added"), ...some(ids.filter((x) => was[x] && now[x]).length, "changed"), ...some(ids.filter((x) => !now[x]).length, "removed")].join(", ") || "moved slides";
  return `${said[0].toUpperCase()}${said.slice(1)} by hand`;
}

async function assetsCall(p: Page, u: User, op: string, a: Data): Promise<unknown> {
  if (levelOf(p, u) === "view") throw new RowsError("not_granted", "Only the people who can edit this page add files.");
  const said = (x: { id: string; type: string; size: number; at: string }) => ({ id: x.id, contentType: x.type, sizeBytes: x.size, createdAt: x.at });
  const all = tables.assets(p.id);
  const used = all.reduce((n, x) => n + x.size, 0);
  if (op === "assets.list") return { assets: all.map(said), usage: { files: all.length, bytes: used, maxFiles: ASSETS_MAX, maxBytes: ASSETS_BYTES } };
  if (op === "assets.delete") return { deleted: tables.removeAsset(p.id, str(a.id, 200).split("/").pop() || "") };
  const type = str(a.type, 100);
  if (!ASSET_TYPES.test(type)) throw new RowsError("unsupported_type", `${type || "A file with no type"} can't be kept here: pictures, videos, PDFs, fonts, and CSV, Markdown, JSON or plain text can.`);
  if (typeof a.b64 !== "string" || !a.b64) throw new RowsError("invalid_request", "upload takes a Blob or a File with something in it.");
  const buf = Buffer.from(a.b64, "base64");
  if (buf.length > ASSET_BYTES) throw new RowsError("too_large", `A file is ${mb(ASSET_BYTES)} at most.`);
  if (all.length >= ASSETS_MAX || used + buf.length > ASSETS_BYTES) throw new RowsError("quota_or_state", `This page's files are at their limit (${ASSETS_MAX}, ${mb(ASSETS_BYTES)}).`);
  const x = { id: crypto.randomBytes(16).toString("hex"), sha: blobs.put(buf, u.id), type, size: buf.length, at: new Date().toISOString(), by: JSON.stringify({ user: u.username }) };
  const owner = pageOwner(p);
  if (owner) blobs.claim(x.sha, owner);
  tables.addAsset(p.id, x);
  return said(x);
}
// A file its page was given, as its frame asks for it (/api/artifact/:token/_blob/:id).
export function assetOf(page: string, id: string): { type: string; bytes: Buffer } | null {
  const a = tables.asset(page, id);
  const bytes = a && blobs.read(a.sha);
  if (!a || !bytes) return null;
  return { type: /^text\//.test(a.type) ? `${a.type}; charset=utf-8` : a.type, bytes };
}

// Its uploads, to take home with it (./packages.ts).
export const uploadsOut = (p: Page): { id: string; type: string; bytes: Buffer }[] =>
  tables.assets(p.id).flatMap((a) => ((bytes) => (bytes ? [{ id: a.id, type: a.type, bytes }] : []))(blobs.read(a.sha)));
// Its rows, to take home with it: the ones `u` may read, but for those each person keeps their own of. As they are now, or as
// version `v` kept them. `kept`: whether it keeps any, or did. Null when they aren't here.
export async function rowsOut(p: Page, v: number, u: User): Promise<([path: string, data: Data][] & { kept?: boolean }) | null> {
  const kept = v === p.version ? p.rows : state.page_versions.find((x) => x.page === p.id && x.v === v)?.snapshot.rows;
  const live = v === p.version && tables.rev(p.id).rev > 0;
  if (!live && kept && (await bring(p, [kept]))) return null;
  const { rules } = saysOf(p);
  const who = whoOf(p, u);
  const all: [string, Data][] = live ? tables.rows(p.id).map((r) => [r.path, JSON.parse(r.body) as Data]) : ((kept && rowsIn(kept)) || []);
  return Object.assign(all.filter(([path]) => levelsAt(rules, path, "") && mayRead(rules, path, who)), { kept: live || !!kept });
}

// The people its rows name (`rows`, as text), for a copy that has no agentbook to ask.
export const peopleOut = (p: Page, u: User, rows: string): Record<string, unknown> =>
  Object.fromEntries(peopleFor(p, u.id).map((x) => profileOf(x, "")).flatMap((x) => (rows.includes(x.id) ? [[x.id, x]] : [])));

// The same for a copy anyone may open (./alone.ts): each by their initials, with no picture.
export const initialsOf = (name: string): string => (name.match(/[\p{L}\p{N}]+/gu) || []).slice(0, 3).map((w) => `${[...w][0].toUpperCase()}.`).join("") || "?";
export const peopleHidden = (p: Page, u: User, rows: string): Record<string, unknown> =>
  Object.fromEntries((Object.entries(peopleOut(p, u, rows)) as [string, Profile][]).map(([id, x]) => [id, { ...x, name: initialsOf(x.name), avatarUrl: drawn(colorOf(id), initialsOf(x.name)[0]) }]));
// Everyone an artifact's owner knows here, whose names mustn't be in one: them, the people on it, and their contacts.
export const peopleNear = (p: { owner?: string | null }, on: string[]): User[] =>
  [...new Set([p.owner, ...on, ...(p.owner ? contactsOf(p.owner) : [])])].flatMap((id) => ((u) => (u && !u.deleted ? [u] : []))(id ? accounts.byId(id) : null));

/* ---------- a dashboard's queries ---------- */

// A dataset of a dashboard with a layout of its own, as its page asks for it ({ id, params }): only one its dashboard.json
// names, with filters its rules allow, asked through its owner's connectors as a panel's query is. An older version asks
// what it asked then (`v`). What's wrong comes back as { error }, which the page shows where the numbers would be.
const dashes = new Map<string, DashSays>();
function dashOf(sha: string, draft: Draft | null = null): DashSays | { error: string } {
  const known = dashes.get(sha);
  if (known) return known;
  const says = dashSays((draft?.read(sha) || blobs.read(sha))?.toString("utf8") ?? "");
  if ("error" in says) return says;
  if (dashes.size > 500) dashes.clear();
  dashes.set(sha, says);
  return says;
}
// `draft`: it's asked by a look at what isn't saved yet (./artifact-edit.ts). Its owner's connectors answer, and a version
// says who had them asked what: so a dataset that's in none yet is only asked for its owner.
export async function datasetCall(p: Page, u: User, a: Data, v: number | null = null, draft: Draft | null = null): Promise<unknown> {
  const kept = (v ? filesAt(p, v) : p.files)?.[DASH_JSON];
  const f = draft ? draft.files[DASH_JSON] : kept;
  if (!f) throw bad("It isn't a dashboard.");
  const says = dashOf(f.sha, draft);
  if ("error" in says) return { error: says.error };
  const id = str(a.id, 64);
  if (draft && f.sha !== kept?.sha && pageOwner(p) !== u.id) {
    const was = kept ? dashOf(kept.sha) : null;
    const asks = (x: DashSays) => JSON.stringify(Object.hasOwn(x.datasets, id) ? x.datasets[id].source : null);
    if (!was || "error" in was || asks(was) !== asks(says)) return { error: "Save to see the numbers of a query you changed." };
  }
  try {
    const src = Object.hasOwn(says.datasets, id) ? says.datasets[id].source : null;
    if (src?.kind === "widget") {
      // Only dashboard.json chooses the source. A shared layout must not use a viewer's
      // permissions to fetch a widget that the people writing the layout can't read.
      const grid = Object.hasOwn(state.pages, src.page) ? state.pages[src.page] : null;
      const unavailable = { error: "Saved widget unavailable." };
      if (!grid || grid.archived || isArtifact(grid) || !pageMay(u, grid)) return unavailable;
      const keepers = pageKeepers(p);
      if (!keepers.length || !keepers.every((uid) => pageMay(accounts.byId(uid), grid))) return unavailable;
      const w = grid.widgets.find((w) => w.id === src.widget);
      // Tasks are viewer-specific. Never return an answer cache, HTML code or shared interaction state.
      if (!w || w.query || w.type === "tasks") return unavailable;
      const data = w.type === "html" ? { data: w.data.data ?? null } : w.data;
      return { data, at: w.at, source: w.title || w.id };
    }
    const { query, vars, view } = datasetAsk(says, id, obj(a.params));
    const uid = pageOwner(p);
    const r = uid ? await dashboards.dataset(uid, query, view, vars) : { connect: query.source };
    if ("connect" in r) return { connect: r.connect };
    const { frames, ...rest } = r;
    const t = rowsFrom(frames);
    const cut = t.rows.length > DATASET_ROWS;
    return { ...rest, columns: t.columns, rows: cut ? t.rows.slice(0, DATASET_ROWS) : t.rows, units: t.units, truncated: cut };
  } catch (e) {
    return { error: (e as Error).message || "It couldn't ask." };
  }
}
const DATASET_ROWS = 20_000;

const saidError = (e: unknown): { error: Data } => {
  const x = e as RowsError & { extra?: Data };
  if (!(e instanceof RowsError)) throw e;
  return { error: { code: x.code, message: x.message, ...(x.extra || {}) } };
};
// A call from its page: { op, args } -> { value } or { error: { code, message } }, which its page gets as it is.
route("POST", "/api/pages/:id/use", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  if (!isArtifact(p)) return fail(res, 404, "No page with files of its own there.");
  await readied(p);
  if (!here(p)) return ok(res, { value: null });
  const b = await readBody<{ op?: unknown; args?: unknown; live?: unknown; v?: unknown }>(req);
  const op = opOf(str(b.op, 40));
  const a = obj(b.args);
  const u = req.user as User;
  try {
    paced(`${u.id} ${p.id}`);
    if (op === "use") return ok(res, { value: use(p, u, str(a.name, 40)) });
    if (op === "db.watch") {
      const id = str(b.live, 64);
      if (!id || !live.pageOf(req, id)) return ok(res, { value: false });
      if (!watching.has(p.id)) watching.set(p.id, new Map());
      watching.get(p.id)!.set(id, req);
      return ok(res, { value: true });
    }
    if (op === "dash.query") return ok(res, { value: await datasetCall(p, u, a, Number(b.v) || null) });
    if (isSheet(p) && op.startsWith("sheet.")) return ok(res, { value: (await sheetCall(p, op, a, mayWrite(saysOf(p).rules, "t/r", whoOf(p, u)), { user: viewerName(req) })) ?? null });
    if (isBoard(p) && (op.startsWith("board.") || op === "assets.upload")) {
      const [edits, by] = [mayWrite(saysOf(p).rules, "elements/e1", whoOf(p, u)), { user: viewerName(req) }];
      return ok(res, { value: (op === "assets.upload" ? await pictureGiven(p, a, edits, by, u.id) : await boardCall(p, op, a, edits, by)) ?? null });
    }
    const value = op.startsWith("db.") ? rowsCall(rowsOf(p, u, { user: viewerName(req) }), op, a) : op === "user.profiles" || op === "user.search" ? peopleCall(p, u, op, a) : op === "artifact.metadata" ? titlesCall(req, a) : op === "artifact.publish" ? await publish(p, u, a) : op === "assets.upload" || op === "assets.list" || op === "assets.delete" ? await assetsCall(p, u, op, a) : rowsCall(rowsOf(p, u, {}), op, a);
    ok(res, { value: value ?? null });
  } catch (e) {
    ok(res, saidError(e));
  }
});

/* ---------- a look at it (ab_artifact_check) ---------- */

// An agent's look at an app tries it with a copy of its rows, which goes with the look's link: what its page writes then
// changes nothing. It's asked through the link itself, as no page of agentbook's is around the frame to answer.
const LOOK = "look:";
tables.forgetAll(LOOK);
// The looks whose page asked for its rows: they're copied then, as most looks have none.
const looks = new Set<string>();
function lookRows(p: Page, u: User, token: string): Rows {
  const key = `${LOOK}${token}`;
  if (!looks.has(token)) {
    looks.add(token);
    if (tables.size(p.id).bytes <= 8 * 1024 * 1024) tables.copy(p.id, key);
  }
  return rowsOf(p, u, {}, key);
}
export const lookEnds = (token: string): void => void (looks.delete(token) && tables.forget(`${LOOK}${token}`));
export async function lookCall(p: Page, u: User, token: string, q: string, v: number, draft: Draft | null = null): Promise<unknown> {
  let b: Data = {};
  try {
    b = obj(JSON.parse(q));
  } catch {}
  const op = opOf(str(b.op, 40));
  const a = obj(b.args);
  try {
    if (op === "use") return { value: use(p, u, str(a.name, 40), true) };
    if (op === "db.watch") return { value: true };
    if (op.startsWith("db.")) return { value: rowsCall(lookRows(p, u, token), op, a) ?? null };
    if (op.startsWith("user.")) return { value: peopleCall(p, u, op, a) };
    if (op === "artifact.metadata") return { value: titlesCall({ user: u }, a) };
    if (op === "dash.query") return { value: await datasetCall(p, u, a, v, draft) };
    throw new RowsError("not_granted", "This is only a look at it: nothing is saved.");
  } catch (e) {
    return saidError(e);
  }
}

// Whether someone may change a Sheet's cells, and who they are in one (ab_sheet).
export const sheetMay = (p: Page, u: User): boolean => mayWrite(saysOf(p).rules, "t/r", whoOf(p, u));
export const personOf = (u: User): { user: string; name: string } => ((x) => ({ user: x.id, name: x.name }))(profileOf(u, u.id));

/* ---------- agents (ab_artifact_data) ---------- */

// Whether an app keeps anything, as ab_page_read says it.
export function rowsSaid(p: Page, o: User): { rows: number; collections: string[] } | null {
  const { rules } = saysOf(p);
  const who = whoOf(p, o);
  const paths = tables.paths(p.id).filter((r) => mayRead(rules, r.path, who));
  return paths.length ? { rows: paths.length, collections: [...new Set(paths.map((r) => parentOf(r.path)))].slice(0, 50) } : null;
}
const WRITES_MAX = 2000;
const READ_CHARS = 60_000;
// `b`: { page, path?, where?, order?, limit?, offset?, writes?, pictures? }. Nothing but the app: what it keeps and by which rules. A
// row's path: that row. A collection's: its rows. `writes`: [{ path, data, merge? } | { path, delete: true }]. `pictures`:
// { "<path where it works>": { sha } }, those a whiteboard's elements name.
export async function artifactDataForAgent(D: Device, o: User, me: Asker, b: Data): Promise<Reply> {
  const id = str(b.page, 60).trim();
  const p = id ? state.pages[id] : null;
  if (!p || !pageReachable(p, o)) return notThere(o, "artifact", id, "ab_page_list");
  if (!isArtifact(p)) return { error: `"${p.title}" is a dashboard of widgets: only a page with files of its own keeps rows.`, status: 400 };
  await readied(p);
  if (!here(p)) return { error: `"${p.title}" is kept on another of your person's agentbooks: its rows are there.`, status: 409 };
  const R = rowsOf(p, o, { agent: me.agent, post: me.post });
  const says = saysOf(p);
  const base = { id: p.id, title: p.title, url: pageLink(p.id), me: R.who.self, level: R.who.level };
  try {
    if (b.writes != null) {
      if (!Array.isArray(b.writes) || !b.writes.length) return { error: "writes is a list: [{ path, data }].", status: 400 };
      if (b.writes.length > WRITES_MAX) return { error: `Up to ${WRITES_MAX} writes at once; that's ${b.writes.length}.`, status: 400 };
      if (p.archived) return { error: `"${p.title}" is archived.`, status: 400 };
      const writes = b.writes.map((x): Write => {
        const w = obj(x);
        return { path: String(w.path ?? ""), data: w.data, how: w.delete === true ? "delete" : w.merge === true ? "update" : "set" };
      });
      const pictures = new Map(Object.entries(obj(b.pictures)).map(([path, x]): [string, string] => [path, str(obj(x).sha, 64)]));
      if ([...pictures.values()].some((sha) => !blobOk(D, sha))) return { error: `agentbook doesn't have a picture's bytes from ${D.name}: send them again.`, status: 400 };
      writeRows(R, isBoard(p) ? picturesNamed(p, writes, pictures, { agent: me.agent, post: me.post }) : writes);
      return { ...base, wrote: writes.filter((w) => w.how !== "delete").length, deleted: writes.filter((w) => w.how === "delete").length, rows: tables.size(p.id).rows };
    }
    const path = b.path ? str(b.path, 1000).trim().replace(/^\/|\/$/g, "") : "";
    if (!path) {
      const readable = tables.paths(p.id).filter((r) => mayRead(says.rules, r.path, R.who));
      const by = new Map<string, number>();
      for (const r of readable) by.set(parentOf(r.path), (by.get(parentOf(r.path)) || 0) + 1);
      return { ...base, rules: says.rules, publish: says.publish, rows: readable.length, collections: [...by].slice(0, 200).map(([path, rows]) => ({ path, rows })), ...(isBoard(p) ? { board: boardSaid(boardOf(p)) } : {}) };
    }
    const wrong = pathProblem(path);
    if (wrong) return { error: wrong, status: 400 };
    if (isRowPath(path)) return { ...base, path, row: getRow(R, path)?.data ?? null };
    const rows = getRows(R, path, { where: b.where, order: b.order });
    const { limit } = queryFrom({ limit: b.limit });
    const from = Math.max(0, Math.floor(Number(b.offset) || 0));
    const most = limit ? rows.slice(from, from + limit) : rows.slice(from);
    // As many as fit in an answer, how many there are, and where the ones after them start.
    const out: { path: string; data: Data }[] = [];
    let n = 0;
    for (const r of most) {
      n += JSON.stringify(r.data).length + path.length + r.id.length;
      if (out.length && n > READ_CHARS) break;
      out.push({ path: `${path}/${r.id}`, data: r.data });
    }
    const next = from + out.length;
    return { ...base, path, total: rows.length, offset: from, ...(next < rows.length ? { next_offset: next } : {}), rows: out };
  } catch (e) {
    if (!(e instanceof RowsError)) throw e;
    return { error: e.message, status: 400 };
  }
}
// What apps that are gone kept goes too: their owner's account was deleted, or this page became a spoke (../purge.ts).
// `gone`: the person whose account it was. What was theirs alone in other people's apps goes with it; what they put
// where others read it stays, as a comment of theirs does.
export function tidyApps(gone: string | null = null): void {
  if (gone) tables.forgetPerson(appUserId(gone));
  for (const id of tables.apps()) if (!state.pages[id] && !id.startsWith(LOOK)) tables.forget(id);
}
