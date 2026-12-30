// Artifacts (design/artifacts.md): a page of kind "artifact", whose body is its files (plugin/shared/artifacts.ts).
// Who sees one, who changes it, its versions, archive, groups and the feed are a page's (./pages.ts); here is what's
// its own:
//
// - Agents make and change one (ab_artifact_write, through their machine): its files whole, as blobs the machine
//   sent first and names by their sha256, or edits to the files it has. A write that changes nothing makes no version.
// - An agent reads one (ab_page_read): its files, and one file's text a part at a time.
// - It's shown in a frame that belongs to no site and has no network but its own files. The page asks for its link
//   (/api/pages/:id/artifact), good for an hour and for one version, which serves its files under a token in place of
//   a sign-in: on the previews' name when there is one (AGENTBOOK_PREVIEW_URL), never on the page's own; on a server
//   without one, here. Opened alone in a tab, it's put in a frame of its own first, so it can't take the tab
//   somewhere else.

import { assetOf, keepsRows, lookCall, lookEnds, rowsChanged, rowsSaid, saysIn } from "./app-data.ts";
import { keptOf } from "./app-history.ts";
import { fill } from "./its-rows.ts";
import { pageCommentsForAgent } from "./page-comments.ts";
import crypto from "node:crypto";
import zlib from "node:zlib";
import { ARTIFACT_URL } from "../../plugin/shared/mentions.ts";
import { ALONE_POLICY } from "../../plugin/shared/alone.ts";
import { diffTexts } from "../../plugin/shared/diff.ts";
import { ARTIFACT_BYTES, ARTIFACT_FILES, ARTIFACT_INDEX, applyEdits, artifactBytes, artifactPath, fileType, filesFrom, isText, linesChanged, mb } from "../../plugin/shared/artifacts.ts";
import { changedWith, isItsRows, typeOfFiles, typeOfPage } from "../../plugin/shared/artifact-type.ts";
import type { PageType } from "../../plugin/shared/artifact-type.ts";
import { unrooted } from "../../plugin/shared/artifact-roots.ts";
import { gptLink } from "../../plugin/shared/chatgpt.ts";
import { appNetwork } from "../../plugin/shared/mcp-apps.ts";
import { CANVAS_JSON, canvasProblem, canvasTitle } from "../../plugin/shared/canvas.ts";
import { DASH_JSON, dashPageProblem } from "../../plugin/shared/dash-page.ts";
import { canvasViewer, isViewer } from "../../plugin/shared/canvas-viewer.ts";
import { AGENTS_MD, DESIGN_JSON, DESIGN_MARK, designCounts, designSays, designShell, designWords, designWrite, followText, followed, followerAgents, followsIn, librariesAsked, ownAgents, withLibraries } from "../../plugin/shared/design-system.ts";
import type { Follows } from "../../plugin/shared/design-system.ts";
import { DECK_JSON, deckProblem, deckSays, deckShell, slideFile, slideWords } from "../../plugin/shared/deck.ts";
import { levelsAt } from "../../plugin/shared/app-rows.ts";
import { COMMENTS_JSON, LEGACY_JSON, RELIC_JSON, ROWS_JSON, commentsIn, manifestProblem, relicSays, startingRows } from "../../plugin/shared/relic.ts";
import type { RelicComment } from "../../plugin/shared/relic.ts";
import { BOARD_JSON, BOARD_MARK, boardProblem, boardSays, boardShell } from "../../plugin/shared/board.ts";
import { MODEL_JSON, isModelViewer, modelSays, modelShell } from "../../plugin/shared/model.ts";
import { SHEET_JSON, SHEET_MARK, SHEET_ROWS, shapeSays, sheetProblem, sheetShell } from "../../plugin/shared/sheet.ts";
import { readSheets } from "../../plugin/shared/sheet-book.ts";
import { sheetSays } from "../../plugin/shared/sheet-check.ts";
import { uuidv7 } from "../../plugin/shared/ids.ts";
import type { ArtifactFiles, Page } from "../../plugin/shared/types.ts";
import type { User } from "../accounts.ts";
import type { Device } from "../relay.ts";
import { PREVIEW_URL, PUBLIC_URL } from "../config.ts";
import { searchArtifactsBy } from "../search.ts";
import { accounts, blobs, commit, state } from "../core/state.ts";
import { PREVIEW_HOST, fail, ok, readBody, route, str } from "../core/http.ts";
import { cookieToken } from "./people.ts";
import { viewerName } from "../core/refs.ts";
import { takeInWeb } from "../artifact-web.ts";
import { withArtifactBridge } from "../page-frame.ts";
import { askDocument, asksFirst, openToken, saidOpen } from "../file-page.ts";
import { ONLY_HERE, STILL_CSP, isOtherDocument } from "../frame-out.ts";
import { dashAsset, dashDocument } from "../dash-frame.ts";
import { deckAlone, deckAsset, deckDocument } from "../deck-frame.ts";
import { modelAsset, modelDocument } from "../model-frame.ts";
import { designAsset, designDocument, designOf, designTexts, isPreview, ownDocument, previewDocument } from "../design-frame.ts";
import { BOARD_DATA, boardAsset, boardDocument } from "../board-frame.ts";
import { SHEET_DATA, sheetAsset, sheetDocument } from "../sheet-frame.ts";
import { theirFiles } from "../their-files.ts";
import { bring } from "../page-bytes.ts";
import { artifactPackage, fileName, recordKind, recordMade, saidOn, sendFile, sendGrid, sendPackage } from "./packages.ts";
import type { Named } from "./packages.ts";
import { artifactAlone, gridAlone, sendAlone } from "./alone.ts";
import type { WebPieces } from "../artifact-web.ts";
import type { SheetWrite } from "./sheets.ts";
import type { Viewer } from "../core/http.ts";
import type { Asker, Reply } from "../core/types.ts";
import { blobOk } from "./groups.ts";
import { machineName, recordMachine } from "../core/machines.ts";
import { xlsxOf } from "../sheet-xlsx.ts";
import { boardBytes, boardHome, boardRead, boardSaid, boardWrite, isBoard, keptOfTheirs as boardOfTheirs, pictureAt, wordsOnBoard } from "./boards.ts";
import { bookRead, homeOf, isSheet, keptOfTheirs, sheetAt, sheetRows, sheetWords, sheetWrite } from "./sheets.ts";
import { notKept, pageForAgent, pageKeptBy, pageLink, pageOr404, pageOwner, pageOwnerName, pageReachable, pageSees, versionBy } from "./pages.ts";
import { notThere, notThereYet } from "../core/may.ts";
import { pageRowFor } from "./views.ts";

const READ_PART = 100_000; // the characters of a file an agent reads at once
const ROOTS_MAX = 8 * 1024 * 1024; // a file this big or smaller is looked through for addresses from a site's root
const LINES_MAX = 1024 * 1024; // a text file this big or smaller gets its lines counted in a write's answer

export const isArtifact = (p: Pick<Page, "kind"> | null | undefined): boolean => p?.kind === "artifact";

// The version its files last changed in. Ones since are of its rows (./app-history.ts), its title or the like.
export const filesV = (p: Page): number => p.files_v ?? p.version;
// An artifact's files at version `v`: its own when they haven't changed since, else its copy in that version.
export function filesAt(p: Page, v: number | null = null): ArtifactFiles | null {
  if (!v || (v >= filesV(p) && v <= p.version)) return p.files || null;
  return state.page_versions.find((x) => x.page === p.id && x.v === v)?.snapshot.files || null;
}
export const textOf = (sha: string): string | null => blobs.read(sha)?.toString("utf8") ?? null;
const textIn = (files: ArtifactFiles) => (path: string): string | null => (files[path] ? textOf(files[path].sha) : null);
// Web addresses whose pieces may come from this network anyway (as pictures may: AGENTBOOK_PICTURE_HOSTS).
const WEB_HOSTS = new Set((process.env.AGENTBOOK_PICTURE_HOSTS || "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean));
const LIBS = "_libraries.html"; // a page that loads them, while they're taken in
// What a build names from the root of its site, in the files that changed since `before`, named from where it is
// (../../plugin/shared/artifact-roots.ts).
export function offRoot(files: ArtifactFiles, before: ArtifactFiles | null, put: (buf: Buffer) => string, read = textOf): void {
  for (const [path, f] of Object.entries(files)) {
    if (before?.[path]?.sha === f.sha || !/^text\/(html|css|javascript)/.test(f.type) || f.size > ROOTS_MAX) continue;
    const text = unrooted(read(f.sha) || "", path, f.type, (p) => !!files[p]);
    if (text != null) files[path] = ((buf) => ({ sha: put(buf), size: buf.length, type: f.type }))(Buffer.from(text, "utf8"));
  }
}
// Its files with their web pieces taken in (../artifact-web.ts), kept as `owner`'s: those of the files that changed
// since `before`. -> the files and what was and wasn't taken in, or an error when that leaves it too big.
async function withWeb(given: ArtifactFiles, before: ArtifactFiles | null, owner: string, device?: string, allowed?: (url: URL) => boolean): Promise<WebPieces | { error: string }> {
  const files = { ...given };
  const put = (buf: Buffer) => blobs.put(buf, owner, device);
  offRoot(files, before, put);
  // The libraries a design system's components draw with, where it names them by their version and has no file: claude.ai's
  // load React from a CDN. Asked for as any page's script is.
  const libs = typeOfFiles(files) === "design system" ? librariesAsked(textOf(files[DESIGN_JSON].sha)) : [];
  if (libs.length) files[LIBS] = ((buf) => ({ sha: put(buf), size: buf.length, type: fileType(LIBS) }))(Buffer.from(libs.map((l) => `<script src="${l.url}"></script>`).join("")));
  const r = await takeInWeb(files, before, { put, read: (sha) => blobs.read(sha) }, WEB_HOSTS, allowed);
  if (libs.length) {
    delete r.files[LIBS];
    const at = Object.fromEntries(r.taken.map((t) => [t.url, t.path]));
    const text = withLibraries(textOf(files[DESIGN_JSON].sha)!, Object.fromEntries(libs.filter((l) => at[l.url]).map((l) => [l.name, at[l.url]])));
    if (text) r.files[DESIGN_JSON] = ((buf) => ({ sha: put(buf), size: buf.length, type: fileType(DESIGN_JSON) }))(Buffer.from(text));
  }
  if (artifactBytes(r.files) > ARTIFACT_BYTES) return { error: `That leaves it ${mb(artifactBytes(r.files))}, over the ${mb(ARTIFACT_BYTES)} an artifact may hold.` };
  return r;
}
// What its files make it, where nobody said: its emoji, what its first version says, and its name.
const MADE: Record<PageType, { emoji: string; said: string; name: string }> = {
  canvas: { emoji: "🎨", said: "Made the canvas", name: "Untitled canvas" },
  slides: { emoji: "📽️", said: "Made the slides", name: "Untitled slides" },
  sheet: { emoji: "📗", said: "Made the sheet", name: "Untitled sheet" },
  whiteboard: { emoji: "🧭", said: "Made the whiteboard", name: "Untitled whiteboard" },
  dashboard: { emoji: "📊", said: "Made the dashboard", name: "Untitled dashboard" },
  "design system": { emoji: "🖌️", said: "Made the design system", name: "Untitled design system" },
  "3D model": { emoji: "🧊", said: "Made the 3D model", name: "Untitled 3D model" },
  page: { emoji: "🧩", said: "Made the page", name: "Untitled page" },
};
const madeOf = (files: ArtifactFiles) => MADE[typeOfFiles(files)];
// A canvas's files (plugin/shared/canvas.ts) with its viewer as their index.html: put there when a write has a
// canvas.json and no index.html, and the newest one in place of an older one of ours. One of its own stays, a
// design system's too, and so does a Sheet's (plugin/shared/sheet.ts), a whiteboard's (plugin/shared/board.ts) and the one
// an Open Relics package has around a 3D model (plugin/shared/model.ts), though ours is what's shown: it's what a host that
// doesn't know the type shows. A deck's (plugin/shared/deck.ts) is always ours. `given`: the files as a write
// names them ({ [path]: { sha } }); `put` keeps the viewer's bytes. Or what's wrong with its canvas.json or its slides,
// with its relic.json (what an app is allowed: plugin/shared/relic.ts), or with its dashboard.json (where a dashboard's
// numbers come from: plugin/shared/dash-page.ts). A design system is kept with the files agentbook writes for it too: its
// tokens as CSS, and what a coding agent reads (plugin/shared/design-system.ts).
// `was`: its files before, when it's a change. `brought`: it was made elsewhere. `notes`: gets what whoever wrote it should
// hear. `read`: a file's text by its sha256, where some of them aren't kept yet (./artifact-edit.ts).
export function withViewer(given: unknown, put: (buf: Buffer) => string, { was = null, brought = false, notes = [], read = textOf }: { was?: ArtifactFiles | null; brought?: boolean; notes?: string[]; read?: (sha: string) => string | null } = {}): { error: string } | null {
  const files = given as Record<string, { sha?: unknown }> | null;
  const keep = (path: string, text: string) => {
    const buf = Buffer.from(text, "utf8");
    files![path] = { ...files![path], sha: put(buf), size: buf.length, type: fileType(path) } as { sha: string };
  };
  const said = files && typeof files === "object" && !Array.isArray(files) ? manifestProblem(files, (path) => read(String(files[path].sha || ""))) : null;
  if (said) return { error: said };
  const dash = files && typeof files === "object" && !Array.isArray(files) && files[DASH_JSON] ? read(String(files[DASH_JSON].sha || "")) : null;
  const off = dash != null ? dashPageProblem(dash, Object.keys(files)) : null;
  if (off) return { error: off };
  const at = files && typeof files === "object" && !Array.isArray(files) ? files[CANVAS_JSON] : null;
  const index = files && files[ARTIFACT_INDEX] ? read(String(files[ARTIFACT_INDEX].sha || "")) : "";
  const view = (html: string) => {
    keep(ARTIFACT_INDEX, html);
    return null;
  };
  if (files && typeof files === "object" && !Array.isArray(files)) {
    const text = (path: string) => (files[path] ? read(String(files[path].sha || "")) : null);
    if (typeOfFiles(files) === "design system") {
      if (text(DESIGN_JSON) == null) return null; // its bytes aren't here: filesFrom says so
      const before = was?.[DESIGN_JSON] ? { paths: Object.keys(was), read: (path: string) => (was[path] ? read(was[path].sha) : null) } : null;
      const r = designWrite(Object.keys(files), text, before, brought);
      if ("error" in r) return r;
      for (const path of r.drop) delete files[path];
      for (const [path, now] of Object.entries(r.write)) keep(path, now);
      notes.push(...r.notes);
      const says = designSays(text(DESIGN_JSON));
      return index && !index.startsWith(DESIGN_MARK) ? null : view(designShell("error" in says ? undefined : says.title));
    }
    if (typeOfFiles(files) === "3D model") {
      // A page of its own that has a model.json for something else is left alone: its page is what's shown.
      if (index && !isModelViewer(index)) return null;
      const said = text(MODEL_JSON);
      if (said == null) return null; // its bytes aren't here: filesFrom says so
      const says = modelSays(said, Object.keys(files));
      return "error" in says ? says : index ? null : view(modelShell(says.title));
    }
    const agents = files[RELIC_JSON] ? followerAgents(Object.keys(files), text, brought) : null;
    if (agents != null && agents !== text(AGENTS_MD)) keep(AGENTS_MD, agents);
  }
  const deck = !at && files && typeof files === "object" && !Array.isArray(files) && files[DECK_JSON] ? read(String(files[DECK_JSON].sha || "")) : null;
  if (deck != null) {
    const paths = Object.keys(files!);
    const wrong = deckProblem(deck, paths, (path) => read(String(files![path].sha || "")));
    const says = deckSays(deck, paths);
    return wrong || "error" in says ? { error: wrong || (says as { error: string }).error } : view(deckShell(says, index || ""));
  }
  const sheet = !at && files && typeof files === "object" && !Array.isArray(files) && files[SHEET_JSON] ? read(String(files[SHEET_JSON].sha || "")) : null;
  if (sheet != null) {
    const wrong = sheetProblem(sheet);
    return wrong ? { error: wrong } : index && !index.startsWith(SHEET_MARK) ? null : view(sheetShell());
  }
  const board = !at && files && typeof files === "object" && !Array.isArray(files) && files[BOARD_JSON] ? read(String(files[BOARD_JSON].sha || "")) : null;
  if (board != null) {
    const wrong = boardProblem(board);
    return wrong ? { error: wrong } : index && !index.startsWith(BOARD_MARK) ? null : view(boardShell());
  }
  if (!at) return null;
  const text = read(String(at.sha || ""));
  if (text == null) return null; // its bytes aren't here: filesFrom says so
  const wrong = canvasProblem(text, Object.keys(files));
  if (wrong) return { error: wrong };
  return index && !isViewer(index) ? null : view(canvasViewer(canvasTitle(text)));
}
// Whether an artifact's index.html is agentbook's own, which is written again with each version: a change to one is lost.
export function isOurs(files: ArtifactFiles, index: string): boolean {
  const type = typeOfFiles(files);
  return type === "slides" || (type === "canvas" ? isViewer(index) : type === "3D model" ? isModelViewer(index) : [SHEET_MARK, BOARD_MARK, DESIGN_MARK].some((mark) => index.startsWith(mark)));
}
// What a write makes of the rows of a Sheet or a whiteboard, which are in its files (./sheets.ts, ./boards.ts), or of those
// any other app starts with. `agent`: an agent wrote them.
async function rowsWrite(files: ArtifactFiles, p: Page | null, owner: string, agent = false): Promise<(SheetWrite & { started?: number }) | { error: string }> {
  const type = typeOfFiles(files);
  return type === "whiteboard" ? boardWrite(files, p, owner, agent) : type === "sheet" ? sheetWrite(files, p, owner) : startsWith(files, p, owner);
}
// The rows an app's rows.json starts it with (plugin/shared/relic.ts), put in it once: as it's made, or as it first gets
// that file and keeps nothing yet. From then on its rows are what people put there, and the file stays as it is.
async function startsWith(files: ArtifactFiles, p: Page | null, owner: string): Promise<(SheetWrite & { started?: number }) | { error: string }> {
  const f = files[ROWS_JSON];
  if (!f || p?.files?.[ROWS_JSON]?.sha === f.sha) return { files, put: () => [] };
  const rows = startingRows(textOf(f.sha) || "") || [];
  if (!Array.isArray(rows)) return rows;
  if (!rows.length || (p && keepsRows(p))) return { files, put: () => [] };
  const { rules } = saysIn(files);
  return {
    files,
    rows: await keptOf(rows.filter(([path]) => levelsAt(rules, path, "")), owner),
    put: (id, by) => {
      fill(id, rows, by);
      return rows.map(([path]) => path);
    },
    started: rows.length,
  };
}
const startedSaid = (s: { started?: number } | null) => (s?.started ? { started: s.started } : {});
// What an artifact's files say of it besides: its name, its words and its icon (relic.json), and what's said on it
// (comments.json), which goes on its page and not among its files.
const relicOf = (files: ArtifactFiles) => relicSays(files[RELIC_JSON] ? textOf(files[RELIC_JSON].sha) : null);
function saidIn(files: ArtifactFiles): { files: ArtifactFiles; said: RelicComment[] } {
  const said = files[COMMENTS_JSON] ? commentsIn(textOf(files[COMMENTS_JSON].sha)) : null;
  if (!said) return { files, said: [] };
  const { [COMMENTS_JSON]: _, ...rest } = files;
  return { files: rest, said };
}
// What a write says of its web pieces: how many it took in, and each it couldn't, with why.
const webSaid = (w: WebPieces | null) => (w && (w.taken.length || w.missed.length) ? { web: { taken: w.taken.length, missed: w.missed } } : {});
// A claude.ai artifact's link, as one an artifact was copied from, or null.
const claudeLink = (v: unknown): string | null => {
  const s = String(v || "").trim().split(/[?#]/)[0];
  return (s.match(new RegExp(ARTIFACT_URL.source)) || [])[0] === s ? s : null;
};

// Where one says it was copied from: claude.ai, or ChatGPT.
const cameFrom = (v: unknown): string | null => claudeLink(v) || gptLink(v);
const broughtIn = (from: string) => `Imported from ${claudeLink(from) ? "Claude" : "ChatGPT"}`;
// An app its person brought in by hand, from files that are theirs: its page, made.
export async function appMade(u: User, named: Record<string, { sha: string }>, { title, about = "", from = null, emoji = "" }: { title: string; about?: string; from?: string | null; emoji?: string }): Promise<{ id: string; web: WebPieces } | { error: string }> {
  const wrong = withViewer(named, (buf) => blobs.put(buf, u.id), { brought: true });
  if (wrong) return wrong;
  const r = filesFrom(named, (sha) => blobs.size(sha));
  if ("error" in r) return r;
  const w = await withWeb(r.files, null, u.id);
  if ("error" in w) return w;
  const s = await rowsWrite(w.files, null, u.id);
  if ("error" in s) return s;
  for (const f of Object.values(s.files)) blobs.claim(f.sha, u.id);
  const link = cameFrom(from);
  const pid = uuidv7();
  const { files, said } = saidIn(s.files);
  commit({ t: "page.create", pid, kind: "artifact", files, ...(s.rows ? { rows: s.rows } : {}), title, emoji: emoji || madeOf(w.files).emoji, about: str(about, 600), by: { user: u.username }, owner: u.id, contributors: [], widgets: [], summary: link ? broughtIn(link) : "Uploaded", hand: true, ...(link ? { from: link } : {}) });
  s.put(pid, { user: u.username });
  saidOn(pid, said, { user: u.username });
  return { id: pid, web: w };
}

/* ---------- agents (ab_artifact_write, ab_page_read) ---------- */

// The types that draw with a design system's CSS: what's in the others is rows, or words in agentbook's own look.
const FOLLOWERS: PageType[] = ["page", "canvas", "slides", "dashboard"];
type Files = Record<string, { sha: string; size?: number; type?: string }>;
const inFolder = (files: object, folder: string) => Object.keys(files).filter((path) => path.startsWith(`${folder}/`));
// Whether a copy of one fits beside those files, with the relic.json and the AGENTS.md that name it.
const fitsBeside = (files: Files, copy: { size: number }[]): boolean =>
  new Set([...Object.keys(files), RELIC_JSON, AGENTS_MD]).size + copy.length <= ARTIFACT_FILES && Object.values(files).reduce((n, f) => n + (blobs.size(f.sha) || 0), 0) + copy.reduce((n, f) => n + f.size, 0) <= ARTIFACT_BYTES;
const tooMuch = (title: string) => ({ error: `"${title}" doesn't fit beside these files: an artifact holds up to ${ARTIFACT_FILES} files and ${mb(ARTIFACT_BYTES)}.` });
// Those files with the copy of the design system they follow: all of `q` as it is now, in ds/<id>/, in place of the one
// they had; or none (`q` null). What draws with it is theirs to load. -> what it is now, or an error.
async function follow(files: Files, q: Page | null, put: (buf: Buffer) => string): Promise<{ follows: Follows; left: string[] } | null | { error: string }> {
  const set = (path: string, text: string) => void (files[path] = ((buf) => ({ sha: put(buf), size: buf.length, type: fileType(path) }))(Buffer.from(text, "utf8")));
  const relic = files[RELIC_JSON] ? textOf(files[RELIC_JSON].sha) : null;
  const was = followsIn(relic);
  if (was) for (const path of inFolder(files, was.files)) delete files[path];
  if (!q) {
    if (was) set(RELIC_JSON, followText(relic, null));
    if (was && files[AGENTS_MD] && ownAgents(textOf(files[AGENTS_MD].sha))) delete files[AGENTS_MD];
    return null;
  }
  const why = await bring(q, Object.values(q.files || {}));
  if (why) return { error: `Couldn't read "${q.title}": ${why}` };
  const says = designSays(textOf(q.files![DESIGN_JSON].sha));
  const folder = `ds/${q.id}`;
  let paths = followed(Object.keys(q.files!)).filter((path) => artifactPath(`${folder}/${path}`));
  const fits = (list: string[]) => fitsBeside(files, list.map((path) => q.files![path]));
  // Too much with all its pictures: what it's drawn with, and the pictures are for whoever makes it to pick.
  const left = fits(paths) ? [] : ["assets/"];
  if (left.length) paths = paths.filter((path) => !path.startsWith("assets/"));
  if (!fits(paths)) return tooMuch(q.title);
  for (const path of inFolder(files, folder)) delete files[path];
  for (const path of paths) files[`${folder}/${path}`] = q.files![path];
  const version = filesV(q);
  const follows: Follows = { files: folder, title: "error" in says ? q.title : says.title, url: pageLink(q.id), version, at: was?.files === folder && was.version === version ? was.at : new Date().toISOString() };
  set(RELIC_JSON, followText(relic, follows));
  return { follows, left };
}
// Files that take the place of all of `p`'s, written by an agent or uploaded, follow the design system `p` does: what they
// lack of its copy, and of what names it, is put with them, as whoever wrote them needn't have either. Not when they follow
// another, make it something that follows none, or have a copy and a relic.json that doesn't name it. `how`: withViewer's.
// -> an error, or null.
async function stillFollows(p: Page, files: Files, put: (buf: Buffer) => string, how: { brought: boolean }): Promise<{ error: string } | null> {
  const had = p.files || {};
  const copies = inFolder(had, "ds");
  const read = (path: string) => (files[path] ? textOf(files[path].sha) : null);
  // What's wrong with their relic.json is said of it as it came (withViewer), and not written over.
  if (!had[RELIC_JSON] || !copies.length || !FOLLOWERS.includes(typeOfFiles(files)) || manifestProblem(files, read) || followsIn(read(RELIC_JSON))) return null;
  const lacks = copies.filter((path) => !files[path]);
  const why = await bring(p, [RELIC_JSON, ...lacks].map((path) => had[path]));
  const relic = textOf(had[RELIC_JSON].sha);
  const was = followsIn(relic);
  if (relic != null && (!was || (files[RELIC_JSON] && inFolder(files, was.files).length))) return null;
  if (why || !was) return { error: `Couldn't read the design system's files: ${why}` };
  const copy = lacks.filter((path) => path.startsWith(`${was.files}/`));
  if (!fitsBeside(files, copy.map((path) => had[path]))) return tooMuch(was.title);
  for (const path of copy) files[path] = had[path];
  // The rest of what `p`'s relic.json says stays too, unless theirs or an agentbook.json says what it's allowed.
  const text = followText(files[RELIC_JSON] || files[LEGACY_JSON] ? read(RELIC_JSON) : relic, was);
  files[RELIC_JSON] = { sha: put(Buffer.from(text, "utf8")) };
  // They named no design system, so an AGENTS.md among them wasn't made from one: it's their own.
  how.brought = false;
  return null;
}
// What an agent that follows one should hear of its own files: a document that doesn't load the system's CSS, and colors
// written out where the system has names for them.
function followNotes(files: ArtifactFiles, f: Follows): string[] {
  const own = Object.entries(files).filter(([path, x]) => /^text\/(html|css)/.test(x.type) && !/^(ds|_web)\//.test(path) && x.size <= LINES_MAX).map(([path, x]) => ({ path, text: textOf(x.sha) || "" }));
  const pages = own.filter((x) => x.path.endsWith(".html") && !isViewer(x.text) && !x.path.startsWith("slides/") && !x.text.startsWith("<!-- agentbook"));
  const without = typeOfFiles(files) === "slides" ? [] : pages.filter((x) => !x.text.includes(`${f.files}/tokens.css`));
  const colors = [...new Set(own.flatMap((x) => [...x.text.matchAll(/[:,(\s](#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4}))\b(?=[^<>{}]*[;}"'])/gi)].map((m) => m[1].toLowerCase())))];
  return [
    without.length ? `${without.slice(0, 4).map((x) => x.path).join(", ")}${without.length > 4 ? ` and ${without.length - 4} more` : ""} ${without.length === 1 ? "doesn't" : "don't"} load ${f.files}/tokens.css, so nothing of the system draws there.` : "",
    colors.length ? `${colors.length === 1 ? "A color is" : `${colors.length} colors are`} written out in the artifact's own files (${colors.slice(0, 6).join(", ")}${colors.length > 6 ? ", …" : ""}): use the system's names for them.` : "",
  ].filter(Boolean);
}

// Make an artifact, or change one its person (`o`) keeps. `b`: { artifact?, title?, emoji?, about?, summary?, files?,
// edits?, design?, brought? }. `files`: all of them, { [path]: { sha } }, each sha bytes this machine's person sent; `edits`:
// [{ file?, find, replace }] to the files it has. Neither: only its title, emoji or description change. `design`: the id of
// the design system it follows from now on, as that is now, or "none". `brought`: its files were made elsewhere.
export async function artifactWriteForAgent(D: Device, o: User, me: Asker, b: Record<string, unknown>): Promise<Reply> {
  const by = { agent: me.agent, post: me.post };
  const id = b.artifact ? str(b.artifact, 60).trim() : null;
  // Edits are to its files as they are: here first, when it was written on another page of yours.
  const at = b.edits != null && id ? state.pages[id] : null;
  if (at && isArtifact(at) && pageKeptBy(at, o)) await bring(at, Object.values(at.files || {}));
  const p = id ? state.pages[id] : null;
  let title = str(b.title, 120).trim();
  // One it can't see is as one that isn't there, title or not (pages.ts's pageWriteForAgent).
  if (id && !(p && pageReachable(p, o))) return notThereYet(o, "artifact", id, "artifact");
  if (p && !isArtifact(p)) return { error: `"${p.title}" is a dashboard: ${changedWith(p)} changes it.`, status: 400 };
  if (p && !pageKeptBy(p, o)) return notKept(p, o);
  if (p?.archived) return { error: `"${p.title}" is archived.`, status: 400 };
  if (b.files != null && b.edits != null) return { error: "Send its files whole, or edits to them, not both.", status: 400 };
  if (!p && b.files == null) return { error: b.edits != null ? "A new artifact has no files to edit yet: send them whole (path or html)." : "A new artifact needs its files: path (an HTML file, or the folder with its index.html) or html.", status: 400 };

  const owner = p ? pageOwner(p) : o.id;
  let files = p?.files || null;
  const put = (buf: Buffer) => blobs.put(buf, o.id, D.id);
  // The design system it's to follow, which its person sees.
  const named = b.design == null ? null : str(b.design, 60).trim();
  const system = named && named !== "none" ? state.pages[named] : null;
  if (named && named !== "none") {
    if (!system || !pageReachable(system, o)) return notThere(o, "artifact", named, "ab_page_list");
    if (typeOfPage(system) !== "design system") return { error: `"${system.title}" is a ${typeOfPage(system)}, not a design system.`, status: 400 };
  }
  const before = p ? followsIn(p.files?.[RELIC_JSON] ? textOf(p.files[RELIC_JSON].sha) : null) : null;
  let follows: Awaited<ReturnType<typeof follow>> = null;
  // Put with its files as they're about to be kept: an error, or null.
  const followNow = async (files: Files): Promise<{ error: string; status: number } | null> => {
    if (named == null) return null;
    if (system && !FOLLOWERS.includes(typeOfFiles(files))) return { error: `Nothing was saved: a ${typeOfFiles(files)} doesn't follow a design system. A page, a canvas, slides or a dashboard with a layout of its own does.`, status: 400 };
    const r = await follow(files, system, put);
    if (r && "error" in r) return { error: `Nothing was saved: ${r.error}`, status: 400 };
    follows = r;
    return null;
  };
  const how = { was: p?.files || null, brought: b.brought === true || !!cameFrom(b.from), notes: [] as string[] };
  if (b.files != null) {
    // Bytes a machine names by their hash are only ones its person sent (knowing a hash isn't having the bytes).
    const given = b.files && typeof b.files === "object" ? Object.values(b.files as Record<string, { sha?: unknown }>) : [];
    const notSent = given.map((f) => String(f?.sha || "")).filter((sha) => /^[0-9a-f]{64}$/.test(sha) && !blobOk(D, sha));
    if (notSent.length) return { error: `agentbook doesn't have ${notSent.length === 1 ? "a file's bytes" : `${notSent.length} files' bytes`} from ${D.name}: send them again.`, status: 400 };
    // A doc's or a grid of widgets', as a package has one: those records, not an artifact's.
    if (!p && recordKind(b.files as Named)) {
      const made = recordMade(o, me, b.files as Named, { title, emoji: str(b.emoji, 16).trim(), about: str(b.about, 600), from: cameFrom(b.from) });
      return "error" in made ? { error: `Nothing was saved: ${made.error}`, status: made.status } : { ...made };
    }
    const sent = b.files as Files;
    const lost = p && (await stillFollows(p, sent, put, how));
    // One it's to follow instead takes the place of a copy that can't come along.
    if (lost && named == null) return { error: `Nothing was saved: ${lost.error}`, status: 400 };
    const wrong = (await followNow(sent)) || withViewer(sent, put, how);
    if (wrong) return { error: wrong.error.startsWith("Nothing was saved") ? wrong.error : `Nothing was saved: ${wrong.error}`, status: 400 };
    const r = filesFrom(sent, (sha) => blobs.size(sha));
    if ("error" in r) return { error: `Nothing was saved:\n${r.error}`, status: 400 };
    files = r.files;
    if (!p && !title) title = relicOf(files).title || designName(files) || modelName(files);
  } else if (b.edits != null) {
    const r = applyEdits(b.edits, p!.files || {}, (f) => textOf(f.sha));
    if ("error" in r) return { error: `Nothing was saved: ${r.error}`, status: 400 };
    const copied = before && Object.keys(r.texts).find((path) => path.startsWith(`${before.files}/`));
    if (copied) return { error: `Nothing was saved: ${copied} is a copy of the design system "${before!.title}", which the next version replaces. Change the design system, then take the new version here with design: "${before!.files.slice(3)}".`, status: 400 };
    files = { ...p!.files };
    for (const [path, text] of Object.entries(r.texts)) {
      const buf = Buffer.from(text, "utf8");
      files[path] = { sha: blobs.put(buf, o.id, D.id), size: buf.length, type: fileType(path) };
    }
  }
  if (b.files == null && (b.edits != null || named != null) && p) {
    if (files === p.files) files = { ...p.files };
    if (named != null) await bring(p, Object.values(p.files || {}));
    const wrong = (await followNow(files!)) || withViewer(files, put, how);
    if (wrong) return { error: wrong.error.startsWith("Nothing was saved") ? wrong.error : `Nothing was saved: ${wrong.error}`, status: 400 };
    if (artifactBytes(files) > ARTIFACT_BYTES) return { error: `Nothing was saved: that leaves it ${mb(artifactBytes(files))}, over the ${mb(ARTIFACT_BYTES)} an artifact may hold.`, status: 400 };
  }
  if (!p && !title) return { error: "A new artifact needs a title.", status: 400 };
  // Its web pieces, taken in now: the frame has no network.
  let web: WebPieces | null = null;
  let sheet: (SheetWrite & { started?: number }) | null = null;
  let said: RelicComment[] = [];
  const v0 = p && filesV(p);
  if (files && files !== p?.files) {
    const r = await withWeb(files, p?.files || null, o.id, D.id);
    if ("error" in r) return { error: `Nothing was saved: ${r.error}`, status: 400 };
    web = r;
    files = r.files;
    // Its page may have changed while the pieces came: a write to what it is now, not to what it was.
    const moved = () => p && (!state.pages[p.id] || filesV(state.pages[p.id]) !== v0 || state.pages[p.id].archived);
    const late = { error: `Nothing was saved: "${p?.title}" changed while its web pieces were fetched. Write it again.`, status: 409 };
    if (moved()) return late;
    const s = await rowsWrite(files, p, o.id, true);
    if ("error" in s) return { error: `Nothing was saved: ${s.error}`, status: 400 };
    if (!isItsRows(p) && moved()) return late;
    sheet = s;
    ({ files, said } = saidIn(s.files));
  }
  // Its files are its owner's too, so they stay if whoever wrote them goes (blobs.forget).
  for (const f of Object.values(files || {})) blobs.claim(f.sha, owner);

  const had = p?.files || {};
  const lines = Object.entries(files || {})
    .filter(([path, f]) => had[path]?.sha !== f.sha && isText(f.type) && f.size <= LINES_MAX && (!had[path] || had[path].size <= LINES_MAX) && !path.startsWith("ds/"))
    .map(([path, f]) => ({ path, ...linesChanged(had[path] ? textOf(had[path].sha) || "" : "", textOf(f.sha) || "") }));
  const now = files && files !== p?.files ? followsIn(files[RELIC_JSON] ? textOf(files[RELIC_JSON].sha) : null) : null;
  const notes = [...how.notes, ...(now ? followNotes(files!, now) : [])];
  const kept = files && typeOfFiles(files) === "design system" ? designOf(files, textIn(files)) : null;
  const meta = { emoji: b.emoji ? str(b.emoji, 16).trim() : undefined, about: b.about != null ? str(b.about, 600) : undefined, summary: b.summary ? str(b.summary, 200) : undefined };
  const answer = (pid: string, extra: Record<string, unknown>) => {
    const q = state.pages[pid];
    return { id: pid, version: q.version, url: pageLink(pid), files: Object.keys(q.files || {}).length, bytes: artifactBytes(q.files), lines, ...webSaid(web), ...startedSaid(sheet), ...(notes.length ? { notes } : {}), ...(follows ? { follows } : {}), ...(kept && !("error" in kept) ? { design: designCounts(kept) } : {}), ...(said.length ? { comments: saidOn(pid, said, by) } : {}), ...extra };
  };
  if (!p) {
    if (id && state.pages[id]) return { error: `Nothing was saved: "${id}" was made while its web pieces were fetched. Write it again.`, status: 409 };
    const pid = uuidv7();
    const from = cameFrom(b.from);
    commit({ t: "page.create", pid, kind: "artifact", files, ...(sheet?.rows ? { rows: sheet.rows } : {}), title, emoji: meta.emoji || relicOf(files).icon || madeOf(files).emoji, about: meta.about || relicOf(files).description, by, owner: o.id, contributors: [], widgets: [], summary: meta.summary || (from ? broughtIn(from) : madeOf(files).said), ...(from ? { from } : {}) });
    sheet?.put(pid, by);
    return answer(pid, { created: true });
  }
  const was = p.version;
  commit({ t: "page.write", pid: p.id, by, ...(title ? { title } : {}), ...meta, ...(files !== p.files ? { files } : {}), ...(sheet?.rows ? { rows: sheet.rows } : {}) });
  if (sheet?.rows) rowsChanged(p.id, sheet.put(p.id, by));
  return answer(p.id, { changed: state.pages[p.id].version !== was });
}

// An artifact as an agent reads it: what a page says of itself, its latest versions, its files, and one file's text
// (index.html unless it names another, or a design system's README.md or a 3D model's model.json), READ_PART characters from `offset`, with where the next part starts.
export async function artifactReadForAgent(o: User, me: Asker, id: string, { file = "", offset = 0 }: { file?: string; offset?: number } = {}): Promise<Reply> {
  const p = state.pages[id];
  if (!p || !pageReachable(p, o) || !isArtifact(p)) return notThere(o, "page", id, "ab_page_list");
  const files = p.files || {};
  const versions = state.page_versions.filter((v) => v.page === p.id).slice(-10).reverse().map((v) => ({ v: v.v, at: v.at, by: versionBy(v.by, me.post, o), summary: v.summary }));
  const type = typeOfFiles(files);
  const path = artifactPath(file || (type === "design system" && files["README.md"] ? "README.md" : type === "3D model" ? MODEL_JSON : ARTIFACT_INDEX));
  const f = path ? files[path] : null;
  const list = Object.entries(files).map(([name, x]) => ({ path: name, size: x.size, type: x.type }));
  const comments = pageCommentsForAgent(p, o, me);
  const sheet = isSheet(p) ? await bookRead(p) : null;
  const board = isBoard(p) ? await boardRead(p) : null;
  const keeps = sheet || board ? null : rowsSaid(p, o);
  const base = { ...pageForAgent(p, o), versions, files: list, ...designSaid(p, o), ...(comments.length ? { comments } : {}), ...(keeps ? { keeps } : {}), ...(sheet && "book" in sheet ? { ...readSheets(sheet.book), cells: "ab_sheet reads and changes them" } : {}), ...(board && !("error" in board) ? { board: boardSaid(board), elements: "ab_artifact_data reads them (path elements) and changes them: ab_artifact_guide, topic whiteboard" } : {}) };
  if (!f) return { ...base, error_file: `It has no file "${file}".` };
  if (!isText(f.type)) return { ...base, file: path, text: null, note: `${path} isn't text (${f.type}, ${mb(f.size)}).` };
  const why = await bring(p, [f]);
  const text = textOf(f.sha);
  if (text == null) return { ...base, file: path, text: null, note: `agentbook doesn't have ${path}'s bytes here${why ? `: ${why}` : "."}` };
  const from = Math.max(0, Math.floor(Number(offset) || 0));
  const part = text.slice(from, from + READ_PART);
  const next = from + part.length < text.length ? from + part.length : null;
  return { ...base, file: path, offset: from, total: text.length, ...(next != null ? { next_offset: next } : {}), text: part };
}

// What an agent hears of an artifact's design: what's in it when it is a design system or a 3D model, and otherwise the
// one it follows, with whether that has a newer version. Nothing takes that one in by itself.
function designSaid(p: Page, o: User): Record<string, unknown> {
  const files = p.files || {};
  if (typeOfFiles(files) === "design system") {
    const d = designOf(files, textIn(files));
    return { design: "error" in d ? d.error : designCounts(d), ...("error" in d || !d.wrong.length ? {} : { wrong: d.wrong.slice(0, 20) }) };
  }
  if (typeOfFiles(files) === "3D model") {
    const says = modelSays(textOf(files[MODEL_JSON].sha), Object.keys(files));
    return { model: "error" in says ? says.error : says.about };
  }
  const f = followsIn(files[RELIC_JSON] ? textOf(files[RELIC_JSON].sha) : null);
  if (!f) return {};
  const q = state.pages[f.files.slice(3)];
  const now = q && f.url === pageLink(q.id) && pageReachable(q, o) && typeOfPage(q) === "design system" ? filesV(q) : null;
  return { follows: { ...f, ...(now && now !== f.version ? { newer: now, take: `ab_artifact_write({ artifact: "${p.id}", design: "${q.id}" }) takes version ${now} in` } : {}) } };
}

/* ---------- its frame ---------- */

// Links to an artifact's files: a token for one person, one version of one page, good for an hour. Each file it
// serves asks again whether they still see the page, so one that's unshared stops at once.
// A contact's artifact (`theirs`, ./people-things.ts) has its files as their record said them, kept apart
// (../their-files.ts), while that record is still the same (`still`).
// `html`: or the one file their agentbook left of it on the public site, opened here while theirs is off (./public-site.ts).
type Theirs = { title: string; files: ArtifactFiles; still: () => boolean; html?: string };
// One for a look at it (`look`, ab_artifact_check) has a copy of the app's rows to itself (./app-data.ts), gone with it.
// And one for a look at what's being changed by hand (`draft`, ./artifact-edit.ts) has files of its own: that version's, with
// the changed ones in their place. `read` gives the bytes of those, which aren't kept: null for any other's, and for one
// that's gone.
// `live`: made for it as it was then, so a Sheet's frame shows its rows as they are, not that version's.
export type Draft = { files: ArtifactFiles; read: (sha: string) => Buffer | null };
const links = new Map<string, { page: string; v: number; viewer: Viewer; until: number; live: boolean; theirs?: Theirs; look?: boolean; draft?: Draft }>();
function drop(t: string) {
  if (links.get(t)?.look) lookEnds(t);
  links.delete(t);
}
function linkFor(page: string, v: number, viewer: Viewer, look = false): string {
  const now = Date.now();
  const live = state.pages[page]?.version === v;
  for (const [t, l] of links) if (l.until < now) drop(t);
  if (!look) for (const [t, l] of links) if (!l.look && l.page === page && l.v === v && l.live === live && l.viewer.user?.id === viewer.user?.id && l.until - now > 30 * 60e3) return t;
  const t = crypto.randomBytes(16).toString("hex");
  links.set(t, { page, v, live, viewer: { user: viewer.user }, until: now + (look ? 10 : 60) * 60e3, ...(look ? { look } : {}) });
  return t;
}
export const artifactBase = (token: string) => `/api/artifact/${token}/`;
// A link to one version's files, for whoever asks: where its index.html is, for the page to frame, and how long it's good
// for.
export function versionLink(p: Page, v: number, viewer: Viewer): { url: string; version: number; until: string } {
  const token = linkFor(p.id, v, viewer);
  return { url: framed(token), version: v, until: new Date(links.get(token)!.until).toISOString() };
}
// The same to its files as they'd be saved.
// The last of them stay, as each is followed by one with the next change.
const DRAFTS = 200;
export function draftLink(p: Page, v: number, u: User, draft: Draft): { url: string; until: string } {
  const t = linkFor(p.id, v, { user: u }, true);
  const l = links.get(t)!;
  l.draft = draft;
  l.until = Date.now() + 60 * 60e3;
  const drafts = [...links].filter(([, x]) => x.draft);
  for (const [old] of drafts.slice(0, Math.max(0, drafts.length - DRAFTS))) drop(old);
  return { url: framed(t), until: new Date(l.until).toISOString() };
}
// A link to a contact's artifact, for the page's person: where its index.html is.
export function theirArtifactLink(viewer: Viewer, a: { title: string; files: { path: string; sha: string; size: number; type: string }[]; still: () => boolean }): string {
  const now = Date.now();
  for (const [t, l] of links) if (l.until < now) drop(t);
  const files: ArtifactFiles = {};
  for (const f of a.files) {
    const p = artifactPath(f.path);
    if (p && /^[0-9a-f]{64}$/.test(f.sha)) files[p] = { sha: f.sha, size: f.size, type: fileType(p) };
  }
  const t = crypto.randomBytes(16).toString("hex");
  links.set(t, { page: "", v: 0, viewer: { user: viewer.user }, until: now + 60 * 60e3, live: false, theirs: { title: a.title, files, still: a.still } });
  return `${artifactBase(t)}${ARTIFACT_INDEX}`;
}
// The same for one that's a whole document (../../plugin/shared/alone.ts), which loads nothing.
export function theirDocumentLink(viewer: Viewer, a: { title: string; html: string; still: () => boolean }): string {
  const now = Date.now();
  for (const [t, l] of links) if (l.until < now) drop(t);
  const t = crypto.randomBytes(16).toString("hex");
  links.set(t, { page: "", v: 0, viewer: { user: viewer.user }, until: now + 60 * 60e3, live: false, theirs: { title: a.title, files: {}, still: a.still, html: a.html } });
  return `${artifactBase(t)}${ARTIFACT_INDEX}`;
}

// What its files may do, as each is served (`base`: where they are, each as a URL's start, scheme and all). Scripts run, but in a frame that belongs to no site: no cookies, no storage of agentbook's.
// They load and fetch only its own files and data: and blob: URLs, and nothing from elsewhere; no forms or popups. It
// may frame its own HTML files (a canvas does its screens), each served with these same rules, sandbox and all. What
// these rules don't cover, WebRTC first, ../frame-out.ts does: wholly in Chrome, in part in Safari and Firefox.
// `deck`: the page is a deck's viewer, which prints (allow-modals): its code is ours, and its slides run none.
export function artifactCsp(base: string, deck = false): string {
  return [
    `sandbox allow-scripts${deck ? " allow-modals" : ""}`,
    "default-src 'none'",
    `script-src 'unsafe-inline' 'unsafe-eval' blob: ${base}`,
    `style-src 'unsafe-inline' ${base}`,
    `img-src data: blob: ${base}`,
    `font-src data: ${base}`,
    `media-src data: blob: ${base}`,
    `connect-src blob: ${base}`, // three.js fetches the pictures inside a .glb as blobs: they're in the page already
    `worker-src blob: ${base}`,
    `frame-src ${base}`,
    "form-action 'none'",
    "base-uri 'none'",
  ].join("; ");
}
const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
// Opened alone in a tab, an artifact is put in a frame of this page of its own: framed, its code can't take the tab
// to another site (the frame may show only its own files, as agentbook's page lets it show only them).
function wrapper(title: string, src: string, base: string, deck = false): { html: string; csp: string } {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><style>html,body{margin:0;height:100%;background:#fff}iframe{display:block;border:0;width:100%;height:100%}</style></head><body><iframe src="${escapeHtml(src)}" sandbox="allow-scripts${deck ? " allow-modals" : ""}"${deck ? ' allow="fullscreen"' : ""} title="${escapeHtml(title)}"></iframe></body></html>`;
  return { html, csp: ["default-src 'none'", "style-src 'unsafe-inline'", `frame-src ${base}`, "form-action 'none'", "base-uri 'none'"].join("; ") };
}

// Its link, for the page to frame: one version of it (`v`, or the one it's at), under the previews' name when there
// is one. Whoever may see the page gets one.
// Written on another page of yours, its files may not have come here yet: what it opens with is waited for, and the
// rest are on their way as its frame asks for them.
const framed = (token: string) => `${PREVIEW_HOST ? PREVIEW_URL : ""}${artifactBase(token)}${ARTIFACT_INDEX}`;
const OPENS_WITH = [ARTIFACT_INDEX, RELIC_JSON, LEGACY_JSON, DASH_JSON, DECK_JSON, SHEET_JSON, BOARD_JSON, CANVAS_JSON, DESIGN_JSON, MODEL_JSON];
route("GET", "/api/pages/:id/artifact", async (req, res, { params, query }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  if (!isArtifact(p)) return fail(res, 404, "It isn't an artifact.");
  const v = Number(query.get("v")) || p.version;
  const files = filesAt(p, v);
  if (!files) return fail(res, 404, `Version ${v} isn't kept.`);
  const why = await bring(p, OPENS_WITH.filter((x) => files[x]).map((x) => files[x]));
  if (why) return fail(res, 503, `Couldn't open ${p.title}: ${why}`);
  bring(p, Object.values(files)).catch(() => {}); // said as its frame asks for each
  ok(res, versionLink(p, v, req));
});

// Its files, under a link's token (no sign-in: the token is it). With a previews' name, only there (main.ts).
route("GET", "/api/artifact/:token/(?<rest>.*)", async (req, res, { params, query }) => {
  const l = links.get(params.token);
  if (!l || l.until < Date.now()) return fail(res, 404, "This link has run out. Open the artifact again.");
  const p = l.theirs ? null : state.pages[l.page];
  const files = l.theirs ? (l.theirs.still() ? l.theirs.files : null) : p && isArtifact(p) && pageSees(l.viewer, p) ? l.draft?.files || filesAt(p, l.v) : null;
  if (!files) return fail(res, 404, "No such artifact.");
  const title = l.theirs ? l.theirs.title : p!.title;
  if (l.theirs?.html != null) {
    if (params.rest && params.rest !== ARTIFACT_INDEX) return fail(res, 404, "No such file.");
    const whole = Buffer.from(l.theirs.html, "utf8");
    res.writeHead(200, { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "cross-origin", ...ONLY_HERE, "content-type": "text/html; charset=utf-8", "content-length": whole.length, "cache-control": "no-store", "content-security-policy": `sandbox allow-scripts; ${ALONE_POLICY}` });
    return res.end(whole);
  }
  // A look's page asks for its rows here, and a file an app was given has an address of its own (./app-data.ts).
  if (l.look && params.rest === "_use") {
    res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*", "cross-origin-resource-policy": "cross-origin" });
    return res.end(JSON.stringify(await lookCall(p!, l.viewer.user as User, params.token, query.get("q") || "", l.v, l.draft)));
  }
  // A whiteboard's picture is a file of the version's, whatever its extension, or one given since.
  const type = typeOfFiles(files);
  const named = String(params.rest).match(/^_blob\/([\w-]{1,64})$/)?.[1];
  const uploaded = named && !l.theirs && type !== "whiteboard" ? assetOf(p!.id, named) : null;
  const picture = named && !uploaded ? pictureAt(files, named) || Object.keys(files).find((path) => path.startsWith(`_blob/${named}.`)) || null : null;
  const asset = !l.theirs && !picture && named && (type === "whiteboard" || /^[0-9a-f]{32}$/.test(named)) ? named : null;
  if (asset) {
    const a = assetOf(p!.id, asset);
    if (!a) return fail(res, 404, "No such file.");
    res.writeHead(200, { "content-type": a.type, "content-length": a.bytes.length, "cache-control": "private, max-age=600", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "cross-origin", "access-control-allow-origin": "*", "content-security-policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'" });
    return res.end(a.bytes);
  }
  // What a dashboard draws with, beside its files (../dash-frame.ts), a deck's viewer (../deck-frame.ts) and a design
  // system's (../design-frame.ts) and a 3D model's (../model-frame.ts), and a Sheet's grid (../sheet-frame.ts) and
  // rows, or a whiteboard's (../board-frame.ts).
  const board = type === "whiteboard";
  if ((type === "sheet" && params.rest === SHEET_DATA) || (board && params.rest === BOARD_DATA)) {
    const theirs = (board ? boardOfTheirs : keptOfTheirs)(files);
    const rows = l.theirs ? theirs && theirFiles.read(theirs) : await (board ? boardBytes : sheetRows)(p!, l.v, l.live);
    if (!rows) return fail(res, 404, "The rows aren't here.");
    res.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip", "content-length": rows.length, "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "cross-origin", "access-control-allow-origin": "*" });
    return res.end(rows);
  }
  const runs = type === "slides" ? await deckAsset(String(params.rest)) : type === "sheet" ? await sheetAsset(String(params.rest)) : board ? await boardAsset(String(params.rest)) : type === "dashboard" ? await dashAsset(String(params.rest)) : type === "design system" ? await designAsset(String(params.rest)) : type === "3D model" ? await modelAsset(String(params.rest)) : null;
  if (runs) {
    res.writeHead(200, { "content-type": runs.type, "content-length": runs.body.length, "cache-control": "private, max-age=600", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "cross-origin", "access-control-allow-origin": "*" });
    return res.end(runs.body);
  }
  const path = picture || artifactPath(params.rest || ARTIFACT_INDEX);
  const f = path ? files[path] : null;
  if (!f) return fail(res, 404, `It has no file "${String(params.rest).slice(0, 200)}".`);
  // Named with their scheme: a sandboxed document has no origin, so a source without one matches nothing there. Both,
  // as it's reached over http or https behind a proxy (the browser loads nothing over http into an https page).
  const at = `${req.headers.host || ""}${artifactBase(params.token)}`;
  const base = `http://${at} https://${at}`;
  // The frame has no origin (sandboxed), so its own loads and fetches are cross-origin ones: its files are anyone's
  // who has the link (the token is all that guards them), as a fetch from it sees them.
  const common = { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cross-origin-resource-policy": "cross-origin", "access-control-allow-origin": "*", ...ONLY_HERE };
  const deck = path === ARTIFACT_INDEX && type === "slides";
  const dash = path === ARTIFACT_INDEX && type === "dashboard" ? files[DASH_JSON] : null;
  const design = type === "design system" && (path === ARTIFACT_INDEX || isPreview(path));
  if (/^text\/html/.test(f.type) && req.headers["sec-fetch-dest"] === "document") {
    const theme = query.get("theme");
    // Its link is all it takes to open, so whoever made it could hand you one: someone else's is asked about here too, in
    // a browser that can't keep its code from sending out what you type. Under the previews' name there's no telling whose.
    const me = accounts.sessionUser(cookieToken(req));
    const key = p ? `page:${p.id}` : "";
    if (p && req.headers.host !== PREVIEW_HOST && !isItsRows(p) && pageOwner(p) !== me?.id && asksFirst(req) && !saidOpen(query.get("o"), key, me?.id || "")) {
      const to = `${artifactBase(params.token)}${path}?o=${openToken(key, me?.id || "")}${theme === "light" || theme === "dark" ? `&theme=${theme}` : ""}`;
      const ask = askDocument(req, { title, who: pageOwnerName(p) || null, what: "page", key, me: me?.username || "", to });
      res.writeHead(200, ask.headers);
      return res.end(ask.html);
    }
    const w = wrapper(title, `${artifactBase(params.token)}${path}?alone=1${theme === "light" || theme === "dark" ? `&theme=${theme}` : ""}`, base, deck);
    res.writeHead(200, { ...common, "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": w.csp });
    return res.end(w.html);
  }
  const read = (sha: string) => l.draft?.read(sha) || (l.theirs ? theirFiles.read(sha) : blobs.read(sha));
  // A deck, a design system and a dashboard are drawn with other files of theirs in them.
  const needs = deck ? Object.values(files) : design ? designTexts(files).map((x) => files[x]) : [f, ...(dash ? [dash] : [])];
  if (p) await bring(p, needs.filter((x) => !l.draft?.read(x.sha)));
  const kept = read(f.sha);
  if (!kept) return fail(res, 404, `agentbook doesn't have ${path}'s bytes here.`);
  // An HTML file of its talks to its page (agentbook.data, query, ask, open), as an html widget does.
  const buf = /^text\/html/.test(f.type) ? Buffer.from(withArtifactBridge(documentOf(title, files, path!, kept.toString("utf8"), read), !!l.look, !!l.draft), "utf8") : kept;
  res.writeHead(200, { ...common, "content-type": f.type, "content-length": buf.length, "cache-control": "private, max-age=600", "content-security-policy": isOtherDocument(f.type) ? STILL_CSP : artifactCsp(base, deck) });
  res.end(buf);
});

// An HTML file of an artifact as the document its frame opens: what its type draws it with, put in. `html`: its own.
export function documentOf(title: string, files: ArtifactFiles, path: string, html: string, read: (sha: string) => Buffer | null): string {
  const type = typeOfFiles(files);
  const text = (x: string) => (files[x] ? (read(files[x].sha)?.toString("utf8") ?? null) : null);
  if (type === "design system" && isPreview(path)) return previewDocument(html, files, text);
  if (path !== ARTIFACT_INDEX) return html;
  // A canvas keeps a copy for download. Run today's viewer even for old imports, leaving custom viewers alone.
  if (type === "canvas") return isViewer(html) ? canvasViewer(title) : html;
  if (type === "slides") return deckDocument(html, files, (x) => read(files[x].sha));
  if (type === "sheet") return sheetDocument(title);
  if (type === "whiteboard") return boardDocument(title);
  if (type === "design system") return html.startsWith(DESIGN_MARK) ? designDocument(title, files, text) : ownDocument(html);
  if (type === "3D model") return isModelViewer(html) ? modelDocument(title) : html;
  const json = type === "dashboard" ? text(DASH_JSON) : null;
  return json ? dashDocument(html, json, title) : html;
}

/* ---------- a look at it (ab_artifact_check) ---------- */

// A link for a look at one (ab_artifact_check): agentbook-cli opens it in headless Chrome on its machine
// (plugin/cli/artifact-look.ts), as this page runs where it can't start a program. Its path, and where it is whole:
// on the previews' name when there is one (only it serves artifacts' files then), else this page's own address.
export async function artifactCheckForAgent(o: User, b: { page?: unknown; version?: unknown }): Promise<Reply> {
  const id = str(b.page, 60).trim();
  const p = id ? state.pages[id] : null;
  if (!p || !pageReachable(p, o)) return notThere(o, "artifact", id, "ab_page_list");
  if (!isArtifact(p)) return { error: `"${p.title}" isn't an artifact: ab_artifact_check looks at one.`, status: 400 };
  const v = Number(b.version) || p.version;
  if (!filesAt(p, v)) return { error: `Version ${v} of it isn't kept.`, status: 404 };
  const { token: _, ...link } = lookLink(p, v, o);
  const files = filesAt(p, v)!;
  const book = typeOfFiles(files) === "sheet" && v === p.version ? await bookRead(p) : null;
  return { title: p.title, version: v, deck: typeOfFiles(files) === "slides", board: typeOfFiles(files) === "whiteboard", ...(typeOfFiles(files) === "design system" ? { design: designWrong(files), own_page: !textIn(files)(ARTIFACT_INDEX)?.startsWith(DESIGN_MARK) } : {}), ...(book ? { sheet: "error" in book ? [book.error] : sheetSays(book.book) } : {}), ...link };
}
// What a design system's own page says can't be used, for whoever looks at it.
function designWrong(files: ArtifactFiles): string[] {
  const d = designOf(files, textIn(files));
  return "error" in d ? [d.error] : d.wrong;
}
// The link, as `u` sees the artifact, and its token. A look that's over says so (endLook), and its link ends.
export function lookLink(p: Page, v: number, u: User): { token: string; path: string; url: string; preview: boolean } {
  const token = linkFor(p.id, v, { user: u }, true);
  const at = `${artifactBase(token)}${ARTIFACT_INDEX}`;
  return { token, path: at, url: `${PREVIEW_HOST ? PREVIEW_URL : PUBLIC_URL}${at}`, preview: !!PREVIEW_HOST };
}
export const endLook = drop;

// What search finds an artifact by, besides its title and about: its <title>, and the words its index.html gives
// search (<meta name="agentbook:search" content="…">, or a description). By its index.html's sha, read once. A deck's
// are its slides', by its files.
const DECK_WORDS = 20_000;
const deckWords = new WeakMap<ArtifactFiles, string>();
function deckSearchText(files: ArtifactFiles): string {
  let w = deckWords.get(files);
  if (w == null) {
    if ([DECK_JSON, ...Object.keys(files).filter((x) => x.startsWith("slides/"))].some((x) => !blobs.has(files[x].sha))) return ""; // on their way (../page-bytes.ts)
    const says = deckSays(textOf(files[DECK_JSON].sha) || "", Object.keys(files));
    w = "error" in says ? "" : says.slides.map((id) => slideWords(textOf(files[slideFile(id)].sha) || "")).join("\n").slice(0, DECK_WORDS);
    deckWords.set(files, w);
  }
  return w;
}
// And a 3D model's are its model.json's: its parts, its steps, its views and its notes.
const wordsOfModel = new WeakMap<ArtifactFiles, string>();
function modelWords(files: ArtifactFiles): string {
  let w = wordsOfModel.get(files);
  if (w == null) {
    const text = textOf(files[MODEL_JSON].sha);
    if (text == null) return ""; // on its way (../page-bytes.ts)
    const says = modelSays(text, Object.keys(files));
    wordsOfModel.set(files, (w = "error" in says ? "" : says.words));
  }
  return w;
}
const searchWords = new Map<string, string>();
const unescape = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" })[e as "amp"]);
export function artifactSearchText(html: string): string {
  const meta = (name: string) => html.match(new RegExp(`<meta\\s+[^>]*name=["']${name}["'][^>]*>`, "i"))?.[0].match(/content=["']([^"']*)["']/i)?.[1] || "";
  const title = html.match(/<title[^>]*>([^<]{1,200})<\/title>/i)?.[1] || "";
  return unescape([title, meta("agentbook:search") || meta("claude:search") || meta("description")].filter(Boolean).join("\n")).slice(0, 1200);
}
searchArtifactsBy((p) => {
  const f = p.files?.[ARTIFACT_INDEX];
  if (!f) return "";
  if (typeOfFiles(p.files) === "slides") return deckSearchText(p.files!);
  if (isSheet(p)) return sheetWords(p);
  if (isBoard(p)) return wordsOnBoard(p);
  if (typeOfFiles(p.files) === "design system") {
    if (designTexts(p.files!).some((x) => !blobs.has(p.files![x].sha))) return ""; // on their way
    const d = designOf(p.files!, textIn(p.files!));
    return "error" in d ? "" : designWords(d);
  }
  if (typeOfFiles(p.files) === "3D model") return modelWords(p.files!);
  let w = searchWords.get(f.sha);
  if (w == null) {
    const html = textOf(f.sha);
    if (html == null) return ""; // on their way (../page-bytes.ts): looked at again once they're here
    w = artifactSearchText(html.slice(0, 64 * 1024));
    if (searchWords.size > 2000) searchWords.delete(searchWords.keys().next().value!);
    searchWords.set(f.sha, w);
  }
  return w;
});

/* ---------- on the page: its files, what changed, Download, and one made by hand ---------- */

const SHOW_MAX = 2 * 1024 * 1024; // a text file this big or smaller shows as text in Source and its diffs
const DIFF_LINES = 4000; // the lines of one file's diff the page gets

// Its files at a version, and one of them (`path`) as text, for its Source tab.
route("GET", "/api/pages/:id/files", async (req, res, { params, query }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  if (!isArtifact(p)) return fail(res, 404, "It isn't an artifact.");
  const v = Number(query.get("v")) || p.version;
  const files = filesAt(p, v);
  if (!files) return fail(res, 404, `Version ${v} of it isn't kept.`);
  const list = Object.entries(files).map(([path, f]) => ({ path, size: f.size, type: f.type, text: isText(f.type) }));
  const path = artifactPath(query.get("path") || ARTIFACT_INDEX);
  const f = path ? files[path] : null;
  if (!f) return ok(res, { version: v, files: list, file: null });
  const file = { path, size: f.size, type: f.type };
  if (!isText(f.type)) return ok(res, { version: v, files: list, file: { ...file, binary: true } });
  if (f.size > SHOW_MAX) return ok(res, { version: v, files: list, file: { ...file, big: true } });
  const why = await bring(p, [f]);
  if (why) return fail(res, 503, `Couldn't open ${path}: ${why}`);
  // One that isn't changed by hand: the rows an app starts with, and an index.html of agentbook's own (./artifact-edit.ts).
  const text = textOf(f.sha);
  const ours = path === ROWS_JSON || (path === ARTIFACT_INDEX && isOurs(files, text || ""));
  ok(res, { version: v, files: list, file: { ...file, text, ...(ours && { ours }) } });
});

// What a version changed in one of its files (`path`), against the version kept before it: its lines as hunks.
route("GET", "/api/pages/:id/diff", async (req, res, { params, query }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  if (!isArtifact(p)) return fail(res, 404, "It isn't an artifact.");
  const v = Number(query.get("v")) || p.version;
  const after = filesAt(p, v);
  if (!after) return fail(res, 404, `Version ${v} of it isn't kept.`);
  const prev = state.page_versions.filter((x) => x.page === p.id && x.v < v).reduce((a, x) => (!a || x.v > a.v ? x : a), null as null | { v: number; snapshot: { files?: ArtifactFiles } });
  const before = prev?.snapshot.files || {};
  const path = artifactPath(query.get("path"));
  if (!path || (!after[path] && !before[path])) return fail(res, 404, "It has no such file at that version.");
  const a = before[path] || null;
  const b = after[path] || null;
  const base = { path, v, from: prev?.v ?? null, added: !a, removed: !b };
  if ([a, b].some((f) => f && !isText(f.type))) return ok(res, { ...base, binary: true });
  if ([a, b].some((f) => f && f.size > SHOW_MAX)) return ok(res, { ...base, nodiff: true });
  const why = await bring(p, [a, b].filter((f) => !!f));
  if (why) return fail(res, 503, `Couldn't open ${path}: ${why}`);
  const hunks = a?.sha === b?.sha ? [] : diffTexts(a ? textOf(a.sha) : null, b ? textOf(b.sha) : null);
  let n = 0;
  const kept = [];
  for (const h of hunks) {
    if (n >= DIFF_LINES) break;
    kept.push(h);
    n += h.lines.length;
  }
  const more = hunks.slice(kept.length).reduce((x, h) => x + h.lines.length, 0);
  ok(res, { ...base, hunks: kept, ...(more ? { more } : {}) });
});

// Its files to keep: one .html when it's only that, else a .zip of them all (stored, not compressed: most of what's
// in one is small, and pictures are compressed already). A deck is one .html too, which presents from a disk
// (../deck-frame.ts), and a Sheet an Excel file (../sheet-xlsx.ts), or their files with ?files=1. A Sheet's files and a
// whiteboard's have its rows, so it can be brought back whole. Or, with ?as=relic, any of them as a package that any tool
// that reads Open Relics opens (./packages.ts), or with ?as=html as one .html that any browser opens (./alone.ts). As an
// attachment, never shown here.
route("GET", "/api/pages/:id/download", async (req, res, { params, query }) => {
  const p = pageOr404(req, res, params.id);
  if (!p) return;
  // A grid of widgets has no files of its own to give: its package is what there is.
  if (!isArtifact(p)) return query.get("as") === "html" ? sendAlone(res, await gridAlone(req, p), fileName(p.title, p.id)) : sendGrid(req, res, p);
  const v = Number(query.get("v")) || p.version;
  const files = filesAt(p, v);
  if (!files) return fail(res, 404, `Couldn't download ${p.title}: v${v} isn't kept.`);
  const name = fileName(p.title, p.id) + (v !== p.version ? ` v${v}` : "");
  if (query.get("as") === "relic") return sendPackage(res, await artifactPackage(req, p, v, files), name);
  if (query.get("as") === "html") return sendAlone(res, await artifactAlone(req, p, v, files), name);
  const why = await bring(p, Object.values(files));
  if (why) return fail(res, 503, `Couldn't download ${p.title}: ${why}`);
  const entries: [string, Buffer][] = [];
  for (const [path, f] of Object.entries(files)) {
    const buf = blobs.read(f.sha);
    if (!buf) return fail(res, 404, `agentbook doesn't have ${path}'s bytes here.`);
    entries.push([path, buf]);
  }
  const sheet = typeOfFiles(files) === "sheet";
  if (sheet) {
    const book = await sheetAt(p, v);
    if (!book) return fail(res, 503, `Couldn't download ${p.title}: ${machineName(recordMachine(p)) || "the machine"} has the rows.`);
    entries.splice(0, entries.length, ...(query.get("files") ? homeOf(book) : xlsxOf(book)));
  }
  const board = typeOfFiles(files) === "whiteboard";
  if (board) {
    const rows = await boardBytes(p, v, v === p.version);
    if (!rows) return fail(res, 503, `Couldn't download ${p.title}: ${machineName(recordMachine(p)) || "the machine"} has the elements.`);
    entries.splice(0, entries.length, ...(await boardHome(p, (JSON.parse(zlib.gunzipSync(rows).toString("utf8")) as { rows: [string, Record<string, unknown>][] }).rows, files)));
  }
  const deck = typeOfFiles(files) === "slides" && !query.get("files");
  const one = deck || (!sheet && !board && entries.length === 1);
  const has = new Map(entries);
  const body = deck ? Buffer.from(await deckAlone(has.get(ARTIFACT_INDEX)!.toString("utf8"), files, (x) => has.get(x) || null), "utf8") : one ? entries[0][1] : zipOf(entries, sheet || board);
  sendFile(res, body, `${name}.${one ? "html" : sheet && !query.get("files") ? "xlsx" : "zip"}`);
});

// A zip of `entries` ([path, bytes]), stored, or `packed`: a Sheet's XML and JSON, a tenth of the size so.
export function zipOf(entries: [string, Buffer][], packed = false): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let at = 0;
  for (const [path, full] of entries) {
    const name = Buffer.from(path, "utf8");
    const crc = zlib.crc32(full);
    const buf = packed ? zlib.deflateRawSync(full) : full;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // its name is UTF-8
    local.writeUInt16LE(packed ? 8 : 0, 8); // deflated, or stored
    local.writeUInt32LE(0, 10); // time and date
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(buf.length, 18);
    local.writeUInt32LE(full.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(packed ? 8 : 0, 10);
    head.writeUInt32LE(0, 12);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(buf.length, 20);
    head.writeUInt32LE(full.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(at, 42);
    parts.push(local, name, buf);
    central.push(head, name);
    at += 30 + name.length + buf.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

// One made by hand: a file or a folder uploaded from the page ({ title, emoji?, about?, files: { path: base64 } }),
// or (with :id) new files for one its person keeps, as a version. Its files go as blobs, its person's.
async function filesSent(req, res): Promise<Named | null> {
  const b = await readBody<{ files?: Record<string, unknown> }>(req);
  (req as { body?: unknown }).body = b;
  if (!b.files || typeof b.files !== "object") return void fail(res, 400, "Send its files: { files: { \"index.html\": <base64> } }.");
  // Too many, or too big, before any of it is kept.
  const given = Object.entries(b.files);
  if (given.length > ARTIFACT_FILES) return void fail(res, 400, `An artifact holds up to ${ARTIFACT_FILES} files; that's ${given.length}.`);
  const bytes = given.reduce((n, [, x]) => n + (typeof x === "string" ? Math.floor((x.length * 3) / 4) : 0), 0);
  if (bytes > ARTIFACT_BYTES + 2 * given.length) return void fail(res, 400, `That's ${mb(bytes)} in all, over the ${mb(ARTIFACT_BYTES)} an artifact may hold.`);
  const named: Record<string, { sha: string }> = {};
  for (const [path, b64] of given) {
    if (typeof b64 !== "string") return void fail(res, 400, `${path}: its bytes go as base64.`);
    if (!artifactPath(path)) continue;
    named[path] = { sha: blobs.put(Buffer.from(b64, "base64"), req.user.id) };
  }
  return named;
}
async function filesUploaded(req, res, named: Named, p: Page | null = null): Promise<WebPieces | null> {
  const before = p?.files || null;
  const put = (buf: Buffer) => blobs.put(buf, req.user.id);
  const how = { was: before, brought: true };
  const wrong = (p && (await stillFollows(p, named, put, how))) || withViewer(named, put, how);
  if (wrong) return void fail(res, 400, wrong.error);
  const r = filesFrom(named, (sha) => blobs.size(sha));
  if ("error" in r) return void fail(res, 400, r.error);
  const savedApp = named["mcp-app.json"] && named["mcp-app.html"];
  const origins = savedApp ? appNetwork({ resourceDomains: req.body?.appResources }, String(req.headers.host || "").split(":")[0]).resourceDomains : [];
  const allowed = (url: URL) => origins.some((origin) => origin === url.origin || (origin.startsWith("https://*.") && url.protocol === "https:" && url.host.endsWith(origin.slice(9))));
  const w = await withWeb(r.files, before, req.user.id, undefined, savedApp ? allowed : undefined);
  if ("error" in w) return void fail(res, 400, w.error);
  return w;
}
// The name of a Sheet with none: its first tab's, once someone gave that one.
const sheetName = (files: ArtifactFiles): string => {
  const s = shapeSays(textOf(files[SHEET_JSON]?.sha) || "");
  return "error" in s || /^sheet ?\d*$/i.test(s.tabs[0].name) ? "" : s.tabs[0].name;
};
// A whiteboard's, as it was called where it's from.
const boardName = (files: ArtifactFiles): string => {
  const s = files[BOARD_JSON] ? boardSays(textOf(files[BOARD_JSON].sha) || "") : null;
  return s && !("error" in s) ? str(s.meta.title, 120).trim() : "";
};
// A design system's.
function designName(files: ArtifactFiles): string {
  const s = files[DESIGN_JSON] ? designSays(textOf(files[DESIGN_JSON].sha)) : null;
  return s && !("error" in s) ? s.title : "";
}
// A 3D model's.
function modelName(files: ArtifactFiles): string {
  const s = typeOfFiles(files) === "3D model" ? modelSays(textOf(files[MODEL_JSON].sha), Object.keys(files)) : null;
  return s && !("error" in s) ? s.title.slice(0, 120) : "";
}
route("POST", "/api/pages/artifact", async (req, res) => {
  const named = await filesSent(req, res);
  if (!named) return;
  const b = (req as { body?: { title?: unknown; emoji?: unknown; about?: unknown; from?: unknown } }).body || {};
  if (recordKind(named)) {
    const made = recordMade(req.user as User, null, named, { title: str(b.title, 120).trim(), emoji: str(b.emoji, 16).trim(), about: str(b.about, 600), from: cameFrom(b.from) });
    if ("error" in made) return fail(res, made.status, made.error);
    return ok(res, { ...made, ...(made.kind === "dashboard" ? { page: { ...pageRowFor(req, state.pages[made.id]), followed: true } } : {}) });
  }
  const w = await filesUploaded(req, res, named);
  if (!w) return;
  const s = await rowsWrite(w.files, null, req.user.id);
  if ("error" in s) return fail(res, 400, s.error);
  const { files, said } = saidIn(s.files);
  const says = relicOf(files);
  const index = textOf(files[ARTIFACT_INDEX].sha) || "";
  const from = cameFrom(b.from);
  const title = str(b.title, 120).trim() || says.title || canvasTitle(textOf((files[CANVAS_JSON] || files[DECK_JSON])?.sha) || "") || sheetName(files) || boardName(files) || designName(files) || modelName(files) || (files[DECK_JSON] || files[SHEET_JSON] || files[BOARD_JSON] ? "" : (index.match(/<title[^>]*>([^<]{1,120})<\/title>/i)?.[1] || "").trim()) || madeOf(files).name;
  const pid = uuidv7();
  commit({ t: "page.create", pid, kind: "artifact", files, ...(s.rows ? { rows: s.rows } : {}), title, emoji: str(b.emoji, 16).trim() || says.icon || madeOf(files).emoji, about: str(b.about, 600) || says.description, by: { user: viewerName(req) }, owner: req.user.id, contributors: [], widgets: [], summary: from ? broughtIn(from) : "Uploaded", hand: true, ...(from ? { from } : {}) });
  s.put(pid, { user: viewerName(req) });
  saidOn(pid, said, { user: viewerName(req) });
  // With its row as the page's chrome lists it (yours are followed): it opens before the stream tells of it.
  ok(res, { id: pid, version: state.pages[pid].version, page: { ...pageRowFor(req, state.pages[pid]), followed: true }, ...webSaid(w), ...startedSaid(s) });
});
route("POST", "/api/pages/:id/files", async (req, res, { params }) => {
  const p = pageOr404(req, res, params.id, "edit");
  if (!p) return;
  if (!isArtifact(p)) return fail(res, 400, "It isn't an artifact.");
  if (p.archived) return fail(res, 400, "It's archived.");
  const named = await filesSent(req, res);
  const w = named && (await filesUploaded(req, res, named, p));
  if (!w) return;
  const s = await rowsWrite(w.files, p, req.user.id);
  if ("error" in s) return fail(res, 400, s.error);
  const { files, said } = saidIn(s.files);
  for (const f of Object.values(files)) blobs.claim(f.sha, pageOwner(p));
  const before = p.version;
  commit({ t: "page.write", pid: p.id, by: { user: viewerName(req) }, hand: true, files, ...(s.rows ? { rows: s.rows } : {}), summary: "Uploaded new files" });
  if (s.rows) rowsChanged(p.id, s.put(p.id, { user: viewerName(req) }));
  const comments = saidOn(p.id, said, { user: viewerName(req) });
  ok(res, { version: state.pages[p.id].version, changed: state.pages[p.id].version !== before || comments > 0, ...webSaid(w), ...startedSaid(s) });
});

// New files for one, saved by hand (./artifact-edit.ts) or by its own page (./app-data.ts), as a version by `u`: its viewer
// and web pieces as any write's. Refused when it changed since `v0`, the version they were made from. `words`: what that
// version says, and what it has besides its files.
export async function saveFiles(p: Page, files: ArtifactFiles, u: User, { v0 = filesV(p), ...words }: { v0?: number; summary?: string; title?: string; emoji?: string; about?: string } = {}): Promise<{ version: number; changed: boolean } | { error: string; status: number }> {
  const wrong = withViewer(files, (buf) => blobs.put(buf, u.id), { was: p.files });
  if (wrong) return { error: wrong.error, status: 400 };
  const w = await withWeb(files, p.files || null, u.id);
  if ("error" in w) return { error: w.error, status: 400 };
  const now = state.pages[p.id];
  if (!now || filesV(now) !== v0 || now.archived) return { error: !now || now.archived ? `Couldn't save: ${now ? "archived" : "deleted"} meanwhile.` : `Couldn't save: someone else saved v${now.version} at the same moment. Reload to see v${now.version}.`, status: 409 };
  const s = await rowsWrite(w.files, p, u.id);
  if ("error" in s) return { error: s.error, status: 400 };
  for (const f of Object.values(s.files)) blobs.claim(f.sha, pageOwner(p)!);
  const was = now.version;
  commit({ t: "page.write", pid: p.id, by: { user: u.username }, hand: true, files: s.files, ...(s.rows ? { rows: s.rows } : {}), ...words });
  if (s.rows) rowsChanged(p.id, s.put(p.id, { user: u.username }));
  return { version: state.pages[p.id].version, changed: state.pages[p.id].version !== was, ...webSaid(w) };
}
