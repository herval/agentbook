// Canvases (design/unified-artifacts.md): an app whose files lay out screens, side by side, to pan, zoom and open one
// at a time. Its canvas.json says where each screen is; each screen is an HTML file of its own, framed by the viewer
// (canvas-viewer.ts), which is its index.html. What makes an artifact a canvas is that canvas.json.
//
// canvas.json is the shape Claude's Design canvases have, so one from there needs no change: { title, boards: { "home.html":
// { x, y, w, h, title, page?, expand?, radius? } }, order: ["home.html"], notes: { id: { x, y, text, kind?, w?, … } },
// pages: [{ id, name }], launch: { view: "canvas" | "focused", file } }. Claude's .zip of one says the same as lists
// (artboards, annotations), which is read too.
//
// This runs on the page as well (a .zip uploaded by hand), so it's plain bytes and text: no Node here.

import { artifactPath } from "./artifacts.ts";
import { DECK_JSON, deckSays, slideFile } from "./deck.ts";
import { DESIGN_JSON, designSays } from "./design-system.ts";
import { GLB_FILE, MODEL_JSON, isModel, isModelViewer, modelFromGlb, modelSays } from "./model.ts";
import { SHEET_JSON, SHEET_ROWS } from "./sheet.ts";
import { DOC_MD, docFrom } from "./doc-package.ts";
import { GRID_JSON, isGrid } from "./grid-package.ts";
import { COMMENTS_JSON, RELIC_JSON, relicSays } from "./relic.ts";
import { BOARD_JSON, ELEMENTS_MAX, META, PAGES, PICTURES, PICTURE_TYPES, boardSays, boardText, isElement, pictureId } from "./board.ts";
import { pathProblem } from "./app-rows.ts";

export const CANVAS_JSON = "canvas.json";
type Files = Record<string, Uint8Array>;

// How many files one that's brought in is read from, at most: a whiteboard from elsewhere has one for each of its elements.
// What's kept has ARTIFACT_FILES.
export const READ_FILES = ELEMENTS_MAX + 100;

export interface Board {
  file: string;
  x: number;
  y: number;
  w: number;
  h: number;
  title?: string;
  page?: string;
}

// What a screen with no title is called: its file's name ("Check out" for screens/check-out.dc.html).
export const screenName = (file: string): string => {
  const s = (file.split("/").pop() || file).replace(/(\.dc)?\.html?$/i, "").replace(/[-_]+/g, " ").trim() || file;
  return s[0].toUpperCase() + s.slice(1);
};

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown, or: number) => (typeof v === "number" && Number.isFinite(v) ? v : or);

// Its screens, in order, from either shape; ones with no place are set in a row. Null when it isn't a canvas.json.
export function boardsOf(canvas: unknown): Board[] | null {
  if (!isObj(canvas)) return null;
  const said: [string, Record<string, unknown>][] = Array.isArray(canvas.artboards)
    ? canvas.artboards.filter(isObj).map((b) => [String(b.file || ""), b])
    : isObj(canvas.boards)
      ? [...new Set([...(Array.isArray(canvas.order) ? canvas.order.map(String) : []), ...Object.keys(canvas.boards)])].filter((f) => isObj((canvas.boards as Record<string, unknown>)[f])).map((f) => [f, (canvas.boards as Record<string, Record<string, unknown>>)[f]])
      : [];
  if (!Array.isArray(canvas.artboards) && !isObj(canvas.boards)) return null;
  let x = 0;
  return said
    .filter(([f]) => f)
    .map(([file, b]) => {
      const w = num(b.w, 1280);
      const board = { file, x: num(b.x, x), y: num(b.y, 0), w, h: num(b.h, 800), ...(b.title ? { title: String(b.title) } : {}), ...(b.page ? { page: String(b.page) } : {}) };
      x = Math.max(x, board.x + w + 80);
      return board;
    });
}

// What's wrong with a canvas's files, or null: its canvas.json has to say screens that are there.
export function canvasProblem(text: string, paths: string[]): string | null {
  let canvas: unknown;
  try {
    canvas = JSON.parse(text);
  } catch (e) {
    return `${CANVAS_JSON} isn't JSON: ${(e as Error).message}`;
  }
  const boards = boardsOf(canvas);
  if (!boards) return `${CANVAS_JSON} needs boards: { "home.html": { "x": 0, "y": 0, "w": 1280, "h": 800, "title": "Home" } }, each a screen's file and where it sits.`;
  if (!boards.length) return `${CANVAS_JSON} has no boards yet: name each screen's file in it.`;
  const have = new Set(paths);
  const gone = boards.map((b) => b.file).filter((f) => !have.has(f));
  return gone.length ? `${CANVAS_JSON} names ${gone.slice(0, 6).join(", ")}${gone.length > 6 ? `, and ${gone.length - 6} more` : ""}, which ${gone.length === 1 ? "isn't" : "aren't"} in its files.` : null;
}
export const canvasTitle = (text: string): string => {
  try {
    return String(JSON.parse(text)?.title || "").trim().slice(0, 120);
  } catch {
    return "";
  }
};

/* ---------- one brought in: from Claude's .zip, or a folder its files were read into ---------- */

const RUNTIME = "artifact-type/dc-runtime.js";
const isText = (p: string) => /\.(html?|css|m?js|json|svg|md|txt)$/i.test(p);
// claude.ai's uploads: /_blob/<id> in a page, wherever its files may name one.
const BLOB = /\/?_blob\/([A-Za-z0-9]{16,64})/g;

// What a file with no extension is, by how it starts: it's served as what its extension says.
// What a file is, by its first bytes: its extension, or "".
export function extOf(b: Uint8Array): string {
  const head = [...b.subarray(0, 12)].map((c) => String.fromCharCode(c)).join("");
  if (head.startsWith("\x89PNG")) return "png";
  if (head.startsWith("\xff\xd8\xff")) return "jpg";
  if (head.startsWith("GIF8")) return "gif";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "webp";
  if (head.startsWith("wOF2")) return "woff2";
  if (head.startsWith("wOFF")) return "woff";
  if (head.startsWith("%PDF")) return "pdf";
  if (head.slice(4, 8) === "ftyp") return "mp4";
  if (head.startsWith("\x1a\x45\xdf\xa3")) return "webm";
  if (head.startsWith("OTTO")) return "otf";
  if (head.startsWith("\x00\x01\x00\x00") || head.startsWith("true")) return "ttf";
  return /^\s*<(\?xml|svg)/.test(head) ? "svg" : "";
}

export interface BroughtIn {
  files: Files;
  // A doc and a grid of widgets are records here, not files: the server makes them from these (server/api/packages.ts).
  kind: "canvas" | "slides" | "sheet" | "whiteboard" | "design system" | "3D model" | "page" | "doc" | "dashboard";
  title: string;
  // What it names that isn't in what was given: its screens, and uploads kept on claude.ai.
  missing: string[];
  uploads: string[];
}

// The files of an artifact made elsewhere, as agentbook keeps one: a .zip's or a folder's, however deep they sit in
// it. -> the files, whether it's a canvas, its title, and what it names that wasn't given; or { error }.
// - Claude's .zip of a Design canvas: canvas.json, its screens and _runtime/ beside them. As it is.
// - A Design canvas's own files, as Claude's tools read them: project/… and artifact-type/dc-runtime.js, which each
//   screen loads as ./support.js. Its project folder becomes the root, with the runtime by each screen.
// - Claude's Slides (project/deck.json, deck.css, slides/), or a deck downloaded from here: deck.ts.
// - A 3D model: model.json with the meshes and the scene it names, or a .glb by itself (model.ts).
// - A Sheet downloaded from here, or written as files: sheet.json, with its rows.json (sheet.ts).
// - A whiteboard: board.json and rows.json, as one downloaded from here is, or Open Artifacts' db/board/meta.json and
//   db/elements/<id>.json. Its rows are kept as they come, with the pictures they name: an upload by its id, wherever it
//   was saved, or a file by its path.
// - A design system: design-system.json, its tokens, components, fonts and pictures, as one downloaded from here is, or as
//   Claude's tools read one (project/…). A picture it keeps as an upload goes in assets/, by its name there.
// - A doc (doc.md) or a dashboard of widgets (a dashboard.json with panels), as an Open Relics package has one.
// - Anything else with an index.html: as it is.
// A Sheet, a dashboard, a doc, a whiteboard or a design system is one when its file is at the top, or in the one folder
// everything is in. Further down it's a file of what's above it (folderOf): a page's own data/board.json, say.
// Whichever it is, its relic.json says its title first, and the files beside its own come with it (relic.ts).
export function bringIn(given: Files): BroughtIn | { error: string } {
  const r = broughtIn(given);
  if ("error" in r) return r;
  const says = r.files[RELIC_JSON] ? relicSays(new TextDecoder().decode(r.files[RELIC_JSON])) : null;
  return says?.title ? { ...r, title: says.title } : r;
}
// Whether claude.ai's own viewer is around it, as its tools read one: the index.html at the top is the viewer's.
const inViewer = (paths: string[]) => paths.some((p) => p === "SKILL.md" || p.startsWith("artifact-type/"));
// What's in a package's folder besides what its type makes of it, but for claude.ai's own viewer.
function beside(given: Files, under: string): Files {
  const files: Files = {};
  const claudes = inViewer(Object.keys(given));
  for (const p of Object.keys(given)) {
    const to = p.startsWith(under) ? artifactPath(p.slice(under.length)) : null;
    if (to && !/^(SKILL\.md|artifact-type\/)/.test(to) && !(claudes && to === "index.html")) files[to] = given[p];
  }
  return files;
}
const deep = (p: string) => p.split("/").length;
const MARKERS = [CANVAS_JSON, DECK_JSON, SHEET_JSON, BOARD_JSON];
const OTHERS = [...MARKERS, GRID_JSON, DOC_MD];
const ANY = [...OTHERS, DESIGN_JSON, "index.html"];
// The folder of the file called `name` nearest the top, when nothing that makes it something else is above, nor any of
// `first` there. One HTML file by itself makes it a page, whatever its name.
function folderOf(paths: string[], name: string, first: string[] = []): string | null {
  const at = paths.filter((p) => p === name || p.endsWith(`/${name}`)).sort((a, b) => deep(a) - deep(b))[0];
  if (!at) return null;
  const under = at.slice(0, -name.length);
  const html = paths.filter((p) => /\.html?$/i.test(p));
  const viewer = inViewer(paths) ? "index.html" : null;
  const above = paths.some((p) => deep(p) < deep(at) && p !== viewer && (ANY.includes(p.slice(p.lastIndexOf("/") + 1)) || (html.length === 1 && p === html[0])));
  return above || first.some((x) => paths.includes(under + x)) ? null : under;
}
// The files a board's rows are in on Open Artifacts' disk (db/board/meta.json, db/elements/e1.json), or as someone saved
// claude.ai's, as rows. Null when it isn't a whiteboard. `paths`: all there is.
export function boardFiles(paths: string[]): { under: string; rows: [path: string, file: string][] } | null {
  const under = folderOf(paths, `${META}.json`);
  if (under == null) return null;
  return { under, rows: paths.filter((p) => p.startsWith(under) && p.endsWith(".json") && !pathProblem(p.slice(under.length, -5), true)).map((p) => [p.slice(under.length, -5), p]) };
}
function broughtIn(given: Files): BroughtIn | { error: string } {
  const paths = Object.keys(given);
  const read = (p: string) => (given[p] ? new TextDecoder().decode(given[p]) : null);
  const sheet = folderOf(paths, SHEET_JSON, [CANVAS_JSON, DECK_JSON]);
  if (sheet != null) return { files: beside(given, sheet), kind: "sheet", title: "", missing: [], uploads: [] };
  const grid = folderOf(paths, GRID_JSON, MARKERS);
  if (grid != null && isGrid(read(grid + GRID_JSON))) return { files: beside(given, grid), kind: "dashboard", title: String((JSON.parse(read(grid + GRID_JSON)!) as { title?: unknown }).title || "").trim(), missing: [], uploads: [] };
  const doc = folderOf(paths, DOC_MD, [...MARKERS, GRID_JSON]);
  if (doc != null) {
    const files = beside(given, doc);
    const d = docFrom(Object.keys(files), (p) => read(doc + p), "", [COMMENTS_JSON]);
    return "error" in d ? d : { files, kind: "doc", title: d.title, missing: [], uploads: [] };
  }
  const board = boardIn(given);
  if (board) return board;
  // Claude's own page is above its project folder.
  const system = folderOf(paths, DESIGN_JSON, OTHERS) ?? (given[`project/${DESIGN_JSON}`] ? "project/" : null);
  if (system != null) return designIn(given, system);
  const model = modelIn(given);
  if (model) return model;
  const deckAt = paths.filter((p) => /(^|\/)deck\.json$/.test(p)).sort((a, b) => a.split("/").length - b.split("/").length)[0];
  if (deckAt && paths.some((p) => p.startsWith(`${deckAt.slice(0, -DECK_JSON.length)}slides/`))) return deckIn(given, deckAt.slice(0, -DECK_JSON.length));
  // Where it starts: the folder of its canvas.json or index.html that's nearest the top.
  const roots = paths.filter((p) => /(^|\/)(canvas\.json|index\.html)$/i.test(p)).sort((a, b) => a.split("/").length - b.split("/").length || (/canvas\.json$/.test(a) ? -1 : 1));
  const canvasAt = paths.filter((p) => /(^|\/)canvas\.json$/.test(p)).sort((a, b) => a.split("/").length - b.split("/").length)[0];
  const html = paths.filter((p) => /\.html?$/i.test(p));
  let root = canvasAt ?? roots[0];
  // One HTML file by itself is its index.html, whatever its name.
  const alone = !root && html.length === 1 ? html[0] : null;
  // And a .glb by itself is a 3D model.
  const glb = !root && !alone ? paths.filter((p) => GLB_FILE.test(p)) : [];
  if (glb.length === 1) {
    const m = modelFromGlb(given[glb[0]], glb[0].slice(glb[0].lastIndexOf("/") + 1));
    return "error" in m ? m : { ...m, kind: "3D model", missing: [], uploads: [] };
  }
  if (!root && !alone) return { error: "No index.html, canvas.json, deck.json, sheet.json, board.json, dashboard.json, design-system.json, model.json or doc.md there." };
  root = (alone || root).split("/").slice(0, -1).join("/");
  const under = root ? `${root}/` : "";
  const files: Files = {};
  for (const p of paths) {
    if (!p.startsWith(under)) continue;
    const to = artifactPath(p === alone ? "index.html" : p.slice(under.length));
    // Claude's own viewer, the same in every canvas, isn't part of one.
    if (to && !/^(SKILL\.md|artifact-type\/)/.test(to)) files[to] = given[p];
  }
  const utf8 = new TextDecoder();
  const bytes = new TextEncoder();
  let canvas: unknown = null;
  let missing: string[] = [];
  if (files[CANVAS_JSON]) {
    // Claude's page around a canvas is its viewer: ours takes its place.
    if (canvasAt && under.endsWith("project/")) delete files["index.html"];
    const text = utf8.decode(files[CANVAS_JSON]);
    try {
      canvas = JSON.parse(text);
    } catch {
      return { error: "canvas.json isn't JSON." };
    }
    const boards = boardsOf(canvas);
    if (!boards?.length) return { error: "This canvas has no screens yet." };
    missing = boards.map((b) => b.file).filter((f) => !files[f]);
    const runtime = paths.find((p) => p === RUNTIME || p.endsWith(`/${RUNTIME}`));
    for (const b of boards) {
      if (!files[b.file]) continue;
      const dir = b.file.split("/").slice(0, -1).join("/");
      const own = dir ? `${dir}/support.js` : "support.js";
      let page = utf8.decode(files[b.file]);
      if (/<script\s+src=(["'])\.\/support\.js\1/i.test(page) && !files[own]) {
        if (runtime) files[own] = given[runtime];
        else if (!missing.includes(RUNTIME)) missing.push(RUNTIME);
      }
      // A link from the canvas's root (/flow/Cart.dc.html), from this screen's own folder.
      const up = "../".repeat(dir ? dir.split("/").length : 0) || "./";
      const linked = page.replace(/(<a\b[^>]*\shref=)(["'])\/([^"'/][^"']*\.html?(?:#[^"']*)?)\2/gi, (_, a, q, to) => `${a}${q}${up}${to}${q}`);
      if (linked !== page) files[b.file] = bytes.encode((page = linked));
    }
  }
  const uploads = uploadsIn(files, given, under, (p) => "../".repeat(p.split("/").length - 1));
  const index = files["index.html"] ? utf8.decode(files["index.html"]) : "";
  const title = canvas ? String((canvas as { title?: unknown }).title || "").trim() : (/<title[^>]*>([^<]{1,200})<\/title>/i.exec(index)?.[1] || "").replace(/\s+/g, " ").trim();
  return { files, kind: canvas ? "canvas" : "page", title, missing, uploads };
}


// A 3D model: its folder, as it is. One with a page of its own is a page, whatever its model.json is for.
function modelIn(given: Files): BroughtIn | { error: string } | null {
  const text = (p: string) => new TextDecoder().decode(given[p]);
  const under = folderOf(Object.keys(given), MODEL_JSON, OTHERS);
  if (under == null || (given[`${under}index.html`] && !isModelViewer(text(`${under}index.html`)))) return null;
  const files = beside(given, under);
  if (!isModel(Object.keys(files))) return null;
  const says = modelSays(text(under + MODEL_JSON), Object.keys(files));
  return "error" in says ? says : { files, kind: "3D model", title: says.title, missing: [], uploads: [] };
}

function boardIn(given: Files): BroughtIn | { error: string } | null {
  const at = folderOf(Object.keys(given), BOARD_JSON, [CANVAS_JSON, DECK_JSON, SHEET_JSON]);
  const text = (p: string) => new TextDecoder().decode(given[p]);
  const made = (meta: string, rows: string, under: string): BroughtIn | { error: string } => {
    const says = boardSays(meta);
    if ("error" in says) return says;
    const bytes = new TextEncoder();
    const { files, uploads } = picturesIn(given, under, rows);
    return { files: { ...(at != null ? beside(given, under) : {}), [BOARD_JSON]: bytes.encode(boardText({ ...says.meta, asIs: true })), [SHEET_ROWS]: bytes.encode(rows), ...files }, kind: "whiteboard", title: String(says.meta.title || "").trim(), missing: [], uploads };
  };
  if (at != null) return made(text(at + BOARD_JSON), given[at + SHEET_ROWS] ? text(at + SHEET_ROWS) : "{}", at);
  const files = boardFiles(Object.keys(given));
  if (!files) return null;
  const rows = files.rows.filter(([path]) => path === PAGES || isElement(path)).map(([path, file]) => `${JSON.stringify(path)}:${text(file)}`);
  return made(text(`${files.under}${META}.json`), `{${rows.join(",")}}`, files.under);
}
// The pictures a whiteboard's rows name, of the files given. -> those, and the ids of the uploads that aren't there.
function picturesIn(given: Files, under: string, rows: string): { files: Files; uploads: string[] } {
  const files: Files = {};
  const uploads = new Set<string>();
  const saved = new Map(Object.keys(given).map((p) => [p.slice(p.lastIndexOf("/") + 1).replace(/\.[a-z0-9]{2,5}$/i, ""), p]));
  let all: unknown;
  try {
    all = JSON.parse(rows);
  } catch {}
  for (const d of Object.values((all || {}) as Record<string, { type?: unknown; src?: unknown } | null>)) {
    if (d?.type !== "image" || typeof d.src !== "string" || d.src.startsWith("data:")) continue;
    const id = pictureId(d.src);
    const named = d.src.replace(/^\.\//, "");
    const at = id ? saved.get(id) : under + named;
    const ext = at && given[at] ? extOf(given[at]) || /\.([a-z]{3,4})$/i.exec(at)?.[1].toLowerCase() : "";
    if (ext && Object.hasOwn(PICTURE_TYPES, ext)) files[id ? `${PICTURES}${id}.${ext}` : named] = given[at!];
    else if (id) uploads.add(id);
  }
  return { files, uploads: [...uploads] };
}

// Uploads: each one given (its file is named by its id, wherever it was saved) goes in _blob/, and what names it is
// pointed there (`from`: what goes before that path, from each file). -> those named and not given.
function uploadsIn(files: Files, given: Files, under: string, from: (path: string) => string): string[] {
  const utf8 = new TextDecoder();
  const bytes = new TextEncoder();
  const saved = new Map<string, string>();
  for (const p of Object.keys(given)) {
    const m = /(?:^|\/)([A-Za-z0-9]{16,64})(?:\.[a-z0-9]{2,5})?$/.exec(p);
    if (m) saved.set(m[1], p);
  }
  const uploads = new Set<string>();
  for (const [p, b] of Object.entries(files)) {
    if (!isText(p)) continue;
    const text = utf8.decode(b);
    if (!text.includes("_blob/")) continue;
    const now = text.replace(BLOB, (was, id) => {
      const at = saved.get(id);
      if (!at) return uploads.add(id), was;
      const ext = /\.([a-z0-9]{2,5})$/.exec(at)?.[1] || extOf(given[at]);
      const to = `_blob/${id}${ext ? `.${ext}` : ""}`;
      files[to] = given[at];
      if (at !== `${under}${to}`) delete files[at.slice(under.length)];
      return `${from(p)}${to}`;
    });
    if (now !== text) files[p] = bytes.encode(now);
  }
  return [...uploads];
}

// A design system's files, from the folder its design-system.json is in. claude.ai keeps its pictures as uploads, which that
// file names by their ids: each one given goes in assets/<its group>/ by its name, and what names it is pointed there. One
// that wasn't given stays named, so a later copy that has it brings it.
function designIn(given: Files, under: string): BroughtIn | { error: string } {
  const bytes = new TextEncoder();
  const text = (b: Uint8Array) => new TextDecoder().decode(b);
  const files = beside(given, under);
  const says = designSays(text(files[DESIGN_JSON]));
  if ("error" in says) return says;
  const saved = new Map<string, string>();
  for (const p of Object.keys(given)) ((id) => id && saved.set(id, p))(/(?:^|\/)([A-Za-z0-9_-]{16,64})(?:\.[a-z0-9]{2,5})?$/.exec(p)?.[1]);
  const put = new Map<string, string>(); // an upload's id -> where it is now
  const marker = JSON.parse(text(files[DESIGN_JSON])) as { assetGroups?: Record<string, { files?: Record<string, { blob?: string }>; order?: string[] }> };
  const uploads = new Set<string>();
  for (const [group, g] of Object.entries(says.assetGroups)) {
    for (const f of g.files) {
      const at = saved.get(f.blob);
      if (!at) {
        uploads.add(f.blob);
        continue;
      }
      const kind = extOf(given[at]) || "bin";
      const ext = /\.[a-z0-9]{2,5}$/i.test(f.name) ? "" : `.${kind}`;
      const to = artifactPath(`assets/${group}/${f.name}${ext}`);
      // A name an artifact can't have, or one that's taken: by its id, as the file names it.
      if (!to || (files[to] && at !== under + to)) {
        const kept = `_blob/${f.blob}.${/\.([a-z0-9]{2,5})$/i.exec(f.name)?.[1].toLowerCase() || kind}`;
        files[kept] = given[at];
        put.set(f.blob, kept);
        continue;
      }
      files[to] = given[at];
      put.set(f.blob, to);
      const own = marker.assetGroups![group];
      own.files = Object.fromEntries(Object.entries(own.files || {}).filter(([, x]) => x?.blob !== f.blob));
      if (ext && own.order) own.order = own.order.map((x) => (x === f.name ? f.name + ext : x));
    }
  }
  for (const to of put.values()) {
    const at = Object.keys(files).find((p) => p !== to && files[p] === files[to] && !/^(assets|_blob)\//.test(p));
    if (at) delete files[at];
  }
  if (put.size) files[DESIGN_JSON] = bytes.encode(`${JSON.stringify(marker, null, 2)}\n`);
  for (const [p, b] of Object.entries(files)) {
    if (!isText(p) || p === DESIGN_JSON) continue;
    const was = text(b);
    const now = was.replace(BLOB, (all, id) => (put.has(id) ? `${"../".repeat(p.split("/").length - 1)}${put.get(id)}` : all));
    if (now !== was) files[p] = bytes.encode(now);
  }
  for (const id of uploadsIn(files, given, under, (p) => "../".repeat(p.split("/").length - 1))) uploads.add(id);
  return { files, kind: "design system", title: says.title, missing: [], uploads: [...uploads] };
}

// A deck's files, from the folder its deck.json is in (`under`, "project/" in claude.ai's). Its slides name a file from
// the deck's root; what they name under project/ is named without. A slide its order names that isn't there is said,
// and left out of the order.
function deckIn(given: Files, under: string): BroughtIn | { error: string } {
  const utf8 = new TextDecoder();
  const bytes = new TextEncoder();
  const files: Files = {};
  for (const p of Object.keys(given)) {
    const to = p.startsWith(under) ? artifactPath(p.slice(under.length)) : null;
    if (to && to !== "index.html" && !/^(SKILL\.md|artifact-type\/)/.test(to)) files[to] = given[p];
  }
  for (const [p, b] of Object.entries(files)) {
    if (!isText(p)) continue;
    const text = utf8.decode(b);
    const now = text.replace(/(["'(=\s])\/?project\/(?=(ds|slides|_blob)\/|deck\.css)/g, "$1");
    if (now !== text) files[p] = bytes.encode(now);
  }
  const uploads = uploadsIn(files, given, under, () => "");
  const text = utf8.decode(files[DECK_JSON]);
  const says = deckSays(text, Object.keys(files));
  if ("error" in says) return says;
  if (!says.slides.length) return { error: "This deck has no slides yet." };
  const deck = JSON.parse(text) as { order?: unknown };
  const missing = (Array.isArray(deck.order) ? deck.order.map(String) : []).filter((id) => !says.slides.includes(id)).map(slideFile);
  if (missing.length) files[DECK_JSON] = bytes.encode(`${JSON.stringify({ ...deck, order: says.slides }, null, 2)}\n`);
  return { files, kind: "slides", title: says.title, missing, uploads };
}
