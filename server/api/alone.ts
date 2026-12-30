// An artifact in one HTML file (Download, HTML): it opens in any browser, from a disk or an attachment, with nothing beside
// it and no network. What's in it is what whoever downloads it sees, as it is then.
//
// - One kept as files: its own page or its type's viewer, as its frame gets it (./artifacts.ts), with every file those load
//   in it, the rows it keeps and what its datasets answer. plugin/shared/alone.ts puts them together, and web/alone/main.ts
//   answers its page there as agentbook does here. A Sheet and a whiteboard are to read: their rows come without the
//   version that lets one be changed. A deck has a file of its own kind, which it had before (../deck-frame.ts).
// - A doc and a grid of widgets have no page of their own: web/alone/reader.tsx draws them, with their figures and html
//   widgets as documents in it. A dashboard's panels are their last answers, saved.
//
// Comments, a doc's words to agents and what a connector is asked aren't in it.
//
// A copy for people who aren't on this agentbook (`ForOthers`, ./public-site.ts) is the same file made as a Viewer sees the
// artifact, whoever asks for it: without the rows its rules keep for its owner or for the people who change it. In one
// anyone may open, people are their initials: the ones an app's rows name, the people in a Sheet's cells, and an @handle
// or a whole name of someone its owner knows, in a row or a doc.

import zlib from "node:zlib";
import { typeOfFiles } from "../../plugin/shared/artifact-type.ts";
import { ARTIFACT_INDEX, fileType, isText } from "../../plugin/shared/artifacts.ts";
import { ALONE_CSP, ALONE_SAYS, Inliner, aloneDocument, codeIn, inScript } from "../../plugin/shared/alone.ts";
import type { Files, Kept, Reads, Says } from "../../plugin/shared/alone.ts";
import { DASH_JSON, dashSays, filtersOf } from "../../plugin/shared/dash-page.ts";
import { isPanel, rangeLabel } from "../../plugin/shared/dashboards.ts";
import { GRID_JSON } from "../../plugin/shared/grid-package.ts";
import { MODEL_JSON } from "../../plugin/shared/model.ts";
import { SHAPE } from "../../plugin/shared/sheet.ts";
import { COMMENTS_JSON, LEGACY_JSON, RELIC_JSON, ROWS_JSON, startingRows } from "../../plugin/shared/relic.ts";
import type { ArtifactFiles, Note, Page } from "../../plugin/shared/types.ts";
import type { User } from "../accounts.ts";
import { BOARD_DATA } from "../board-frame.ts";
import { fail } from "../core/http.ts";
import type { Res, Viewer } from "../core/http.ts";
import { machineName, recordMachine } from "../core/machines.ts";
import { dashboards } from "../core/services.ts";
import { accounts, blobs } from "../core/state.ts";
import { deckAlone } from "../deck-frame.ts";
import { THEME_CSS, figureDocument, widgetDocument } from "../live-block.ts";
import { ALONE_LINE } from "../page-frame.ts";
import { SHEET_DATA } from "../sheet-frame.ts";
import { webAssets } from "../web-assets.ts";
import { appUserId, datasetCall, initialsOf, peopleHidden, peopleNear, peopleOut, rowsOut, uploadsOut } from "./app-data.ts";
import { documentOf } from "./artifacts.ts";
import { boardBytes, boardHome } from "./boards.ts";
import { bad, bytesOf, docFiles, gridWidgets, sendFile } from "./packages.ts";
import type { Bad } from "./packages.ts";
import { asSeen, liveOut, pageOwner } from "./pages.ts";
import { sheetRows } from "./sheets.ts";

type Data = Record<string, unknown>;
const keptOf = (type: string, b: Buffer): Kept => (isText(type) ? { type, text: b.toString("utf8") } : { type, b64: b.toString("base64") });
export function sendAlone(res: Res, got: string | Bad, name: string): void {
  if (typeof got !== "string") return void fail(res, got.status, got.error);
  sendFile(res, Buffer.from(got, "utf8"), `${name}.html`);
}
// What agentbook built for the page (web-assets.ts), under the names it's loaded by.
async function built(names: Record<string, string>): Promise<Files> {
  const web = await webAssets();
  return Object.fromEntries(Object.entries(names).flatMap(([at, name]) => ((a) => (a ? [[at, keptOf(a.type, a.body)]] : []))(web.get(name))));
}

/* ---------- for others ---------- */

// How a copy for others is made, and what went in it: how many of its saved rows and of the files people put in it, and
// how many people are in it. `initials`: anyone may open it.
export interface ForOthers {
  initials: boolean;
  rows: number;
  uploads: number;
  names: Set<string>;
}
export const forOthers = (initials: boolean): ForOthers => ({ initials, rows: 0, uploads: 0, names: new Set() });
// Who it's made for: nobody here, so a Viewer.
const VIEWER = { user: { id: "a viewer", username: "", display_name: "" } as User } satisfies Viewer;
const HANDLE = /(^|[^\w@/.-])@([a-z0-9][a-z0-9_-]{1,29})\b(?![./@-]\w)/gi;
// What takes the names of the people `near` out of what's in a copy, for their initials.
function hider(near: User[], names: Set<string>): <T>(v: T) => T {
  const by = new Map(near.flatMap((u) => [u.username, u.display_name].flatMap((x) => (x ? [[x.toLowerCase(), u] as const] : []))));
  const known = (u: User) => (names.add(u.username.toLowerCase()), initialsOf(u.display_name || u.username));
  const text = (s: string): string => {
    const whole = by.get(s.trim().toLowerCase());
    if (whole) return known(whole);
    return s.includes("@") ? s.replace(HANDLE, (all, lead, h) => ((u) => (u?.username.toLowerCase() === h.toLowerCase() ? lead + known(u!) : all))(by.get(h.toLowerCase()))) : s;
  };
  const deep = (v: unknown): unknown => {
    if (typeof v === "string") return text(v);
    if (Array.isArray(v)) return v.map(deep);
    if (!v || typeof v !== "object") return v;
    const o = v as Data;
    // A person in a Sheet's cell.
    if (typeof o.user === "string" && typeof o.name === "string") return names.add(o.user.toLowerCase()), { ...o, user: "", name: initialsOf(o.name || o.user) };
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, deep(x)]));
  };
  return deep as <T>(v: T) => T;
}
const nearPage = (p: Page) => peopleNear({ owner: pageOwner(p) }, (p.contributors || []).flatMap((c) => accounts.byUsername(c.user)?.id ?? []));

/* ---------- one kept as files ---------- */

// Where each viewer loads its own code from, beside the artifact's files.
const RUNS: Record<string, Record<string, string>> = Object.fromEntries(
  [["sheet", "sheet"], ["whiteboard", "board"], ["dashboard", "dash"], ["design system", "design"], ["3D model", "model"]].map(([type, dir]) => [type, Object.fromEntries(["js", "css"].map((x) => [`_${dir}/${dir}.${x}`, `${dir}/${dir}.${x}`]))]),
);
// What a 3D model whose sizes can be changed makes its parts again with.
const MAKES = { "_model/manifold.wasm": "model/manifold.wasm" };
// A page that asks nothing of what's around it, and follows no theme of its, is a file already.
const ASKS = /\b(?:claude|relic|agentbook)\b|data-theme/;

export async function artifactAlone(req: Viewer, p: Page, v: number, files: ArtifactFiles, out: ForOthers | null = null): Promise<string | Bad> {
  const type = typeOfFiles(files);
  const got = await bytesOf(p, files);
  if (!(got instanceof Map)) return got;
  const now = v === p.version;
  const words = (path: string) => got.get(path)?.toString("utf8") ?? "";
  if (type === "slides") return deckAlone(words(ARTIFACT_INDEX), files, (path) => got.get(path) || null);
  if (type === "page" && got.size === 1 && !ASKS.test(words(ARTIFACT_INDEX))) return words(ARTIFACT_INDEX);

  const user = (out ? VIEWER : req).user as User;
  const hide = out?.initials ? hider(nearPage(p), out.names) : <T>(x: T) => x;
  const page = documentOf(p.title, files, ARTIFACT_INDEX, words(ARTIFACT_INDEX), (sha) => blobs.read(sha));
  const all: Files = { [ARTIFACT_INDEX]: { type: "text/html; charset=utf-8", text: page }, ...(await built({ ...RUNS[type], ...(type === "3D model" && /"recipe"/.test(words(MODEL_JSON)) ? MAKES : {}) })) };
  const says: Omit<Says, "files"> = { at: ARTIFACT_INDEX, title: p.title, ...(out ? {} : { key: `${p.id}@${v}` }) };
  const away = () => bad(`Couldn't download ${p.title}: ${machineName(recordMachine(p)) || "the machine"} has the rows.`, 503);
  if (type === "sheet" || type === "whiteboard") {
    const gz = await (type === "sheet" ? sheetRows : boardBytes)(p, v, now);
    if (!gz) return away();
    const { rows } = JSON.parse(zlib.gunzipSync(gz).toString("utf8")) as { rows: [string, Data][] };
    all[type === "sheet" ? SHEET_DATA : BOARD_DATA] = { type: "application/json", text: JSON.stringify({ rows: hide(rows) }) };
    if (type === "whiteboard") for (const [path, b] of await boardHome(p, rows, files)) if (path.startsWith("_blob/")) all[path] = keptOf(fileType(path), b);
    if (out) {
      out.rows = type === "sheet" ? rows.filter(([path]) => path !== SHAPE).length : 0;
      out.uploads = Object.keys(all).filter((path) => path.startsWith("_blob/")).length;
    }
    return whole(all, says);
  }

  const kept = await rowsOut(p, v, user);
  if (!kept) return away();
  const rows = hide([...kept]);
  for (const [path, b] of got) {
    if (path === ARTIFACT_INDEX || [COMMENTS_JSON, RELIC_JSON, LEGACY_JSON].includes(path) || (path === ROWS_JSON && startingRows(words(path)))) continue;
    const { type: is } = files[path];
    all[path] = /^text\/html/.test(is) ? { type: is, text: documentOf(p.title, files, path, words(path), (sha) => blobs.read(sha)) } : keptOf(is, b);
  }
  const texts = [JSON.stringify(rows), ...Object.values(all).map((k) => k.text || "")];
  const given = uploadsOut(p).filter((a) => texts.some((t) => t.includes(a.id)));
  for (const a of given) all[`_blob/${a.id}`] = keptOf(a.type, a.bytes);
  if (rows.length) Object.assign(says, { rows: Object.fromEntries(rows), people: (out?.initials ? peopleHidden : peopleOut)(p, user, texts[0]) });
  if (out) {
    out.rows = rows.length;
    out.uploads = given.length;
    for (const u of nearPage(p)) if (says.people?.[appUserId(u.id)]) out.names.add(u.username.toLowerCase());
  }
  if (now) says.data = hide((await liveOut(p, user)).get("artifact"));
  const dash = type === "dashboard" ? dashSays(words(DASH_JSON)) : null;
  if (dash && !("error" in dash)) {
    const asked = Object.entries(dash.datasets).filter(([, d]) => d.source.kind === "query" || d.source.kind === "widget");
    says.answers = Object.fromEntries(
      await Promise.all(
        asked.map(async ([id, d]) => {
          const params = filtersOf(d, dash.params);
          return [id, { params: JSON.stringify(params), value: hide(await datasetCall(p, user, { id, params }, now ? null : v)) }];
        }),
      ),
    );
  }
  return whole(all, says);
}
async function whole(files: Files, says: Omit<Says, "files">): Promise<string> {
  const js = (await webAssets()).get("alone/alone.js")!.body.toString("utf8");
  return aloneDocument(files, says, { js, bridge: ALONE_LINE });
}

/* ---------- a doc, and a grid of widgets ---------- */

export async function docAlone(req: Viewer, n: Note, out: ForOthers | null = null): Promise<string | Bad> {
  // Whoever reads a doc reads the tabs in it that are its owner's (core/may.ts's noteRoles).
  const got = await docFiles(req, n, false, ...(out ? [(x: Note) => x.owner === n.owner] : []));
  if ("error" in got) return got;
  const hide = out?.initials ? hider(peopleNear(n, (n.people || []).map((x) => x.user)), out.names) : <T>(x: T) => x;
  const files: Files = {};
  const live: Reads["live"] = {};
  for (const [path, b] of got.out) {
    const type = path.endsWith(".md") ? "text/markdown; charset=utf-8" : fileType(path);
    files[path] = path.endsWith(".md") ? { type, text: hide(b.toString("utf8")) } : keptOf(type, b);
    if (out && path.startsWith("files/")) out.uploads++;
    if (!/^text\/html/.test(type)) continue;
    const name = path.slice("files/".length);
    const state = got.docs.map((x) => x.states?.[name]).find(Boolean)?.v ?? null;
    live[path] = figureDocument(b.toString("utf8"), { title: name.replace(/\.html?$/i, ""), state });
  }
  return read({ title: n.title, files, live }, Object.entries(files).flatMap(([path, k]) => (path.endsWith(".md") ? [k.text!] : [])));
}

export async function gridAlone(req: Viewer, p: Page, out: ForOthers | null = null): Promise<string | Bad> {
  const seen = out ? p : asSeen(req, p);
  const got = await liveOut(p, (out ? VIEWER : req).user as User);
  // (A tasks widget keeps none of its own: they're its owner's.)
  const widgets = out ? p.widgets.filter((w) => w.type !== "tasks") : gridWidgets(req, p);
  const hide = out?.initials ? hider(nearPage(p), out.names) : <T>(x: T) => x;
  const asks = widgets.some(isPanel);
  const answers = asks ? await dashboards.run(p as Parameters<typeof dashboards.run>[0], {}) : null;
  const live: Reads["live"] = {};
  const panels = widgets.map((w) => {
    const { id, type, title, width, stack, shape, thresholds } = w;
    const one = { id, type, title, width, stack, shape, thresholds };
    const html = (d: Data) => (live[id] = widgetDocument({ title, data: { ...d, data: hide(d.data) } }, p.states?.[id]?.v));
    if (isPanel(w)) {
      const a = answers!.panels.find((x) => x.id === id);
      if (!a?.data) return { ...one, type: "note", data: { text: a?.connect ? `No data: ${a.connect} isn't connected.` : `No data: ${a?.error || "nothing answered."}` } };
      if (type !== "html") return { ...one, data: hide(a.data) };
      html({ ...shape, data: a.data });
      return { ...one, shape: undefined, data: { height: (shape as Data | undefined)?.height } };
    }
    const data = (type === "html" ? { ...(w.data as Data), ...((got.get(id) as Data) || {}) } : (got.get(id) ?? w.data)) as Data;
    if (type === "html") html(data);
    return { ...one, data: type === "html" ? { height: data.height } : hide(data) };
  });
  // Which numbers they are: the time they cover, each filter's value and when they came.
  const picked = asks ? [rangeLabel(answers!.view.range), ...(seen.dash?.vars || []).map((x: { id: string; label: string }) => `${x.label}: ${[answers!.view.vars[x.id]].flat().map((y) => (y === "*" ? "all" : y)).join(", ")}`), `${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`] : [];
  const files: Files = { [GRID_JSON]: { type: "application/json", text: JSON.stringify({ title: p.title, layout: "grid", params: {}, datasets: {}, panels }) } };
  const diagrams = panels.flatMap((w) => ((src) => (w.type === "diagram" && typeof src === "string" ? [src] : []))((w.data as Data).mermaid));
  return read({ title: p.title, files, live, head: picked.join(" · ") }, textsIn(panels), diagrams);
}

const textsIn = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(textsIn) : []);
// A diagram's kind is its first word, and Mermaid loads the piece that draws it as it's needed. In a file, the ones its
// diagrams need are in it: all of them would be 7 MB.
const DRAWS: Record<string, string> = { graph: "flow", flowchart: "flow", "flowchart-elk": "flow", quadrantchart: "quadrant" };
// The kinds that lay themselves out. The rest ask for Mermaid's own layouts, the biggest piece of it.
const PLAIN = /^(?:sequence|gantt|pie|journey|gitgraph|timeline|quadrant|xychart|sankey|radar|packet|treemap|venn|kanban)$/;
function drawnBy(src: string): string {
  const first = /^[\w-]+/.exec(src.replace(/^\s*---[\s\S]*?\n---/, "").replace(/%%[^\n]*/g, "").trim())?.[0].toLowerCase() || "";
  return DRAWS[first] || first.replace(/^c4.*/, "c4").replace(/(?:diagram)?(?:-beta|-v2)?$/, "");
}
async function mermaidFor(diagrams: string[]): Promise<Files> {
  const pieces = new Map([...(await webAssets())].flatMap(([path, a]) => (/^mermaid\/.*\.js$/.test(path) ? [[path.slice("mermaid/".length), a.body.toString("utf8")] as const] : [])));
  const kinds = [...new Set(diagrams.map(drawnBy))];
  const source = diagrams.join("\n");
  const isOf = (name: string, kind: string) => name.toLowerCase().startsWith(kind);
  const known = kinds.every((k) => [...pieces.keys()].some((name) => isOf(name, k)));
  // A piece loaded only on demand, which these don't.
  const spare = (name: string): boolean => {
    if (/Diagram-|-definition-/.test(name)) return known && !kinds.some((k) => isOf(name, k));
    if (/^elk-/.test(name)) return kinds.every((k) => PLAIN.test(k)) && !/\belk\b/i.test(source);
    if (/^cose-/.test(name)) return !kinds.includes("mindmap") && !/cose/i.test(source);
    if (/^swimlanes-/.test(name)) return !/swimlane/i.test(source);
    return /^katex-/.test(name) && !source.includes("$$");
  };
  const out: Files = {};
  const add = (name: string) => {
    const text = pieces.get(name);
    if (text == null || out[`mermaid/${name}`]) return;
    out[`mermaid/${name}`] = { type: "text/javascript; charset=utf-8", text };
    for (const m of text.matchAll(/(import\()?"\.\/([\w-]+\.js)"/g)) if (!m[1] || !spare(m[2])) add(m[2]);
  };
  add("mermaid.js");
  return out;
}

async function read(says: Omit<Reads, "font">, texts: string[], given: string[] = []): Promise<string> {
  const web = await webAssets();
  const text = (path: string) => web.get(path)!.body.toString("utf8");
  const said = texts.join("\n");
  const diagrams = [...given, ...[...said.matchAll(/(?:```|~~~)[ \t]*mermaid[^\n]*\n([\s\S]*?)(?:```|~~~)/g)].map((m) => m[1])];
  const put = new Inliner({ ...(diagrams.length ? await mermaidFor(diagrams) : {}), ...(/\$|(?:```|~~~)[ \t]*math/.test(said) ? await built({ "tex/tex.js": "tex/tex.js" }) : {}) });
  // By the names the page loads them by.
  for (const path of ["mermaid/mermaid.js", "tex/tex.js"]) put.load(path, `/${path}`);
  const map = Object.keys(put.modules).length ? `<script type="importmap">${inScript({ imports: put.modules })}</script>` : "";
  const font = `data:font/woff2;base64,${web.get("fonts/Geist-Variable.woff2")!.body.toString("base64")}`;
  const title = says.title.replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"));
  const style = `${THEME_CSS}\n${text("alone/reader.css")}`.replace(/<\/style/gi, "<\\/style");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>${ALONE_CSP}<style>${style}</style>${map}</head><body><main id="read"></main><script type="application/json" id="${ALONE_SAYS}">${inScript({ ...says, font } satisfies Reads)}</script><script>${codeIn(text("alone/reader.js"))}</script></body></html>`;
}
