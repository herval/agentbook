// An artifact while it's changed by hand on its page (ArtEdit.tsx): a copy of its texts, with what's changed in them, which
// is saved as one version (server/api/artifact-edit.ts); and how it would look, before it is. Of its files, only those that
// changed are sent. No React.
import { ARTIFACT_BYTES, ARTIFACT_FILES, artifactPath, fileType, isText, mb } from "../../../plugin/shared/artifacts.ts";
import { boardsOf, CANVAS_JSON } from "../../../plugin/shared/canvas.ts";
import { DASH_JSON } from "../../../plugin/shared/dash-page.ts";
import { post } from "../../lib/api.ts";
import { loadEditors } from "../../lib/editors.ts";
import { plural } from "../../lib/format.ts";
import { useApp } from "../../lib/store.ts";
import { toast } from "../../lib/toast.ts";
import type { ArtCopy } from "../../lib/types.ts";
import { pageById } from "./pages.ts";
import type { PageRec } from "./pages.ts";
import { artEdit, beginEdit, changeEdit, editOf, endEdit, newWords, unsaved, wordsIn } from "./state.ts";

type Texts = Record<string, string>;
export type Changes = Record<string, string | null>;
type Failed = { error: string; again?: boolean };

const url = (pid: string, what: string) => `/api/pages/${encodeURIComponent(pid)}/${what}`;
const copyOf = (pid: string): ArtCopy | null => artEdit(editOf({ id: pid }))?.art ?? null;
export const changeCopy = (pid: string, art: Partial<ArtCopy>) => changeEdit(pid, (e) => ("art" in e ? { art: { ...e.art, ...art } } : {}));
export const textPath = (path: string) => isText(fileType(path));
// The file that an editor is of: without that one there's nothing to open.
export const FIRST: Record<ArtCopy["as"], string> = { page: "index.html", canvas: CANVAS_JSON, dashboard: DASH_JSON, files: "" };

// What the server has there, or why it doesn't say.
async function got<T extends object>(at: string): Promise<T | Failed> {
  const res = await fetch(at).catch(() => null);
  if (!res) return { error: "agentbook can't be reached.", again: true };
  const body = await res.json().catch(() => ({}));
  return res.ok ? body : { error: body.error || `agentbook answered HTTP ${res.status}.` };
}

/* ---------- its texts ---------- */

// In an editor, at one of its files, or at a canvas's screen by its #name. A copy that's open already goes on in that one.
export function startArt(p: PageRec, as: ArtCopy["as"], at = "") {
  if (copyOf(p.id)) return changeCopy(p.id, { as, at });
  const were = wordsIn(p);
  beginEdit({ pid: p.id, ...were, were, art: { as, at, base: 0, was: null, files: {}, url: "", others: {}, home: "", until: "", held: {}, sent: new Map(), error: null } });
  void openArt(p.id);
}
interface Got {
  version: number;
  files: Texts;
  others: Record<string, { size: number; sha: string }>;
  url: string;
  until: string;
}
// Where a file is, by a link to a version's.
export const fileAt = (link: string, path: string) => new URL(path.split("/").map(encodeURIComponent).join("/"), new URL(link, location.href)).href;
// The files that are a canvas's screens, by its canvas.json: none of one that isn't right, which its editor says.
let read: { text?: string; files: string[] } = { files: [] };
export function screensIn(text: string | undefined): string[] {
  if (text === read.text) return read.files;
  let files: string[] = [];
  try {
    files = (boardsOf(JSON.parse(text ?? "")) ?? []).map(({ file }) => file);
  } catch {}
  read = { text, files };
  return files;
}
// A screen's #name where a canvas is shown (plugin/shared/canvas-viewer.ts).
export const screenHash = (file: string) => file.replace(/(\.dc)?\.html?$/i, "");
export async function openArt(pid: string) {
  changeCopy(pid, { error: null });
  const t = await got<Got>(url(pid, "texts"));
  const art = copyOf(pid);
  if (!art || art.was) return;
  if ("error" in t) return changeCopy(pid, { error: t.error });
  changeCopy(pid, { ...fresh(t, null), files: t.files, ...(art.as === "canvas" && { at: screensIn(t.files[CANVAS_JSON]).find((file) => screenHash(file) === art.at) ?? "" }) });
}
function fresh(t: Got, had: ArtCopy | null): Pick<ArtCopy, "base" | "was" | "url" | "others" | "home" | "until"> {
  const is = (path: string) => had?.others[path]?.sha === t.others[path].sha;
  const paths = Object.keys(t.others);
  const others = Object.fromEntries(paths.map((path) => [path, is(path) ? had!.others[path] : { ...t.others[path], url: fileAt(t.url, path) }]));
  const same = !!had && paths.length === Object.keys(had.others).length && paths.every(is);
  return { base: t.version, was: t.files, url: t.url, others: same ? had.others : others, home: had?.home ?? t.url, until: had?.until ?? t.until };
}

// Somebody else saved its files meanwhile (an agent, say): what's changed here goes on from that version.
const catching = new Map<string, Promise<void>>();
export function catchUp(pid: string): Promise<void> {
  const on = catching.get(pid);
  if (on) return on;
  const it = caughtUp(pid).finally(() => catching.delete(pid));
  catching.set(pid, it);
  return it;
}
async function caughtUp(pid: string) {
  const as = copyOf(pid)?.as;
  if (!as) return;
  const [t, editors] = await Promise.all([got<Got>(url(pid, "texts")), loadEditors(as).catch(() => null)]);
  const art = copyOf(pid);
  if (!editors || !art?.was || "error" in t || t.version <= art.base) return;
  let lost = false;
  const files = editors.mergeFiles(t.files, art.was, art.files, { as: art.as, isText: textPath, lost: () => void (lost = true) });
  changeCopy(pid, { ...fresh(t, art), files: files as Texts });
  if (lost) toast("Somebody else changed the same words just then. Theirs are kept.");
}

// Where its files are, for another hour.
export async function relink(pid: string) {
  const base = copyOf(pid)?.base;
  if (!base) return;
  const t = await got<{ url: string; until: string }>(url(pid, `artifact?v=${base}`));
  const art = copyOf(pid);
  if ("error" in t || art?.base !== base) return;
  changeCopy(pid, { url: t.url, home: t.url, until: t.until, others: Object.fromEntries(Object.entries(art.others).map(([path, f]) => [path, { ...f, url: fileAt(t.url, path) }])) });
}

/* ---------- what's changed in them ---------- */

// By path: its text, or its data: address, and null for a file that's gone.
export function changed(was: Texts, files: Texts): Changes {
  const paths = Object.keys({ ...was, ...files }).filter((path) => was[path] !== files[path]);
  return Object.fromEntries(paths.map((path) => [path, files[path] ?? null]));
}
const bytesOf = (path: string, value: string) => (textPath(path) ? new Blob([value]).size : Math.floor(((value.length - value.indexOf(",") - 1) * 3) / 4));
// Why agentbook won't have `files`, where they're others than those there: null when it will.
export function refused({ as, files: now, others }: ArtCopy, files: Texts): string | null {
  const first = FIRST[as];
  if (first && files[first] === undefined) return `${first} can't be deleted.`;
  const more = Object.keys(files).filter((path) => now[path] === undefined);
  for (const path of more) {
    if (artifactPath(path) !== path) return `A file can't be called ${path.slice(0, 80)}: use the letters a to z, digits, spaces and . _ - ~ @ +`;
    if (others[path] !== undefined) return `There's a file called ${path} already.`;
  }
  if (!more.length) return null;
  const n = Object.keys(files).length + Object.keys(others).length;
  if (n > ARTIFACT_FILES) return `An artifact holds up to ${ARTIFACT_FILES} files.`;
  const bytes = Object.entries(files).reduce((sum, [path, value]) => sum + bytesOf(path, value), Object.values(others).reduce((sum, { size }) => sum + size, 0));
  return bytes > ARTIFACT_BYTES ? `With ${more[0]}, the files are ${mb(bytes)}: an artifact holds up to ${mb(ARTIFACT_BYTES)}.` : null;
}

// Files that changed, to `at`. A file agentbook has from before goes by its sha256, and once more when it doesn't any more.
async function send<T extends object>(pid: string, { base, sent }: ArtCopy, at: string, changes: Changes, more: object = {}) {
  const coded = (path: string, value: string | null) => {
    const had = sent.get(path);
    if (value !== null && had?.value === value) return { sha: had.sha };
    return value === null || textPath(path) ? value : { b64: value.slice(value.indexOf(",") + 1) };
  };
  const once = () => post<T & { shas?: Record<string, string>; gone?: string[]; newer?: number }>(url(pid, at), { base, files: Object.fromEntries(Object.entries(changes).map(([path, value]) => [path, coded(path, value)])), ...more }, { quiet: true });
  let r = await once();
  if (!r.ok && r.data.gone) {
    for (const path of r.data.gone) sent.delete(path);
    r = await once();
  }
  for (const [path, sha] of Object.entries(r.data.shas || {})) if (typeof changes[path] === "string") sent.set(path, { value: changes[path], sha });
  return r;
}

/* ---------- how it would look ---------- */

interface Look {
  pid: string;
  base: number;
  changes: Changes;
  at: number;
  got: Promise<{ url: string } | Failed>;
}
let looks: Look[] = [];
const LOOKS = 60;
// Each is there for an hour.
const LOOK_MS = 50 * 60e3;
export const alike = (a: Changes, b: Changes) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((path) => a[path] === b[path] && path in b);
// Where its files are as they'd be with those changes. With the same ones again, they're where they were.
export function look(pid: string, changes: Changes): Look["got"] {
  const art = copyOf(pid);
  if (!art) return Promise.resolve({ error: "" });
  const had = looks.find((x) => x.pid === pid && x.base === art.base && Date.now() - x.at < LOOK_MS && alike(x.changes, changes));
  if (had) return had.got;
  const again = (error: string) => {
    looks = looks.filter((x) => x !== it);
    return { error, again: true };
  };
  const it: Look = {
    pid, base: art.base, changes, at: Date.now(),
    got: send<{ url: string }>(pid, art, "draft", changes).then(
      (r) => (r.ok ? { url: r.data.url } : r.data.gone ? again("Couldn't make the preview.") : { error: r.data.error || "Couldn't make the preview." }),
      () => again("Couldn't make the preview: agentbook can't be reached."),
    ),
  };
  looks = [...looks, it].slice(-LOOKS);
  return it.got;
}
// agentbook started again: it has none of them.
export const looksGone = () => void (looks = []);

/* ---------- saved ---------- */

interface Saved {
  version: number;
  changed?: boolean;
  web?: { missed?: { url: string }[] };
}
export async function saveArt(p: PageRec) {
  // What's typed last goes in as its field is left.
  (document.activeElement as HTMLElement | null)?.blur?.();
  await new Promise((done) => setTimeout(done));
  const e = artEdit(editOf(p));
  if (!e || e.saving) return;
  const [held] = Object.entries(e.art.held);
  if (held) {
    changeCopy(p.id, { at: held[0] });
    return toast(`${held[0]} isn't right yet: ${held[1]}`);
  }
  if (!unsaved(e)) return endEdit(p.id);
  changeEdit(p.id, () => ({ saving: true }));
  const r = await saved(p).catch(() => ({ error: "Couldn't save: agentbook can't be reached." }));
  if ("error" in r) {
    changeEdit(p.id, () => ({ saving: false }));
    return void (r.error && toast(r.error));
  }
  await seen(p.id, r.version);
  endEdit(p.id);
  const missed = r.web?.missed?.length || 0;
  toast(!r.changed ? "Nothing changed." : `Saved as v${r.version}.${missed ? ` ${plural(missed, "piece")} from the web couldn't be taken in and won't load.` : ""}`);
}
// Somebody else may save first, and again: then it goes with theirs in it.
async function saved(p: PageRec): Promise<Saved | Failed> {
  for (let tries = 0; ; tries++) {
    const e = artEdit(editOf(p));
    if (!e) return { error: "" };
    const { was, files, base } = e.art;
    const r = await send<Saved>(p.id, { ...e.art, base: base || p.version }, "source", was ? changed(was, files) : {}, newWords(e));
    if (r.ok) return r.data;
    if (!r.data.newer || tries > 3) return { error: r.data.error || "Couldn't save." };
    await catchUp(p.id);
  }
}
// The page has that version by now, so it's what shows once the editor goes: in no more than two seconds.
const seen = (pid: string, v: number) =>
  new Promise<void>((done) => {
    const has = () => (pageById(pid)?.version ?? v) >= v;
    if (has()) return done();
    const off = useApp.subscribe(() => has() && end());
    const timer = setTimeout(() => end(), 2000);
    const end = () => {
      off();
      clearTimeout(timer);
      done();
    };
  });
