// Artifacts (design/artifacts.md): a page whose body is an HTML document of its own, with the files it loads by a
// relative path (app.js, style.css, pictures, a data.json), rather than widgets on agentbook's grid. It's a page of
// kind "artifact": shared, versioned, archived and found as any page is. Its files' bytes are blobs, by their sha256
// (server/blobs.ts), and the page keeps only their list ({ [path]: { sha, size, type } }), so a version is a list of
// hashes rather than a copy.
//
// What's here is what both halves check: which paths a file may have, how many files and bytes an artifact may
// hold, what each file is served as, and what a write's edits do to a file's text.

import type { ArtifactFile, ArtifactFiles } from "./types.ts";

// All of its files together, and how many. An upload by hand goes as base64 in one request, which takes up to 80 MB.
export const ARTIFACT_BYTES = 48 * 1024 * 1024;
export const ARTIFACT_FILES = 512;
export const ARTIFACT_INDEX = "index.html";
// What its live routine keeps (design/artifacts.md): the data its frame gets as agentbook.data, in a routine's
// `keeps` and its run's `widgets` as if it were a widget of this id. Up to ARTIFACT_DATA_MAX of JSON.
export const ARTIFACT_DATA = "artifact";
export const ARTIFACT_DATA_MAX = 1024 * 1024;
const PATH_MAX = 200;
const EDITS_MAX = 50;

// What each file is served as, by its extension. Anything else is bytes (application/octet-stream).
const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json",
  map: "application/json",
  txt: "text/plain; charset=utf-8",
  md: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  xml: "application/xml",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  m4v: "video/mp4",
  aac: "audio/aac",
  wasm: "application/wasm",
  pdf: "application/pdf",
};
export const fileType = (p: string): string => TYPES[(String(p).match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase()] || "application/octet-stream";
// A file an agent can change with an edit (find and replace), and read as text.
export const isText = (type: string): boolean => /^text\/|^application\/(json|xml)|^image\/svg/.test(type);

// A file's path in an artifact, as it's kept, or null when it can't be one: relative ("css/site.css", never "/x" or
// "C:\x"), forward slashes, no "." or ".." part and no hidden file (".env"), only letters, digits and - _ . ~ @ +
// and spaces in each part.
export function artifactPath(p: unknown): string | null {
  const s = String(p ?? "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!s || s.length > PATH_MAX || s.startsWith("/") || s.endsWith("/")) return null;
  const parts = s.split("/");
  if (parts.length > 8 || parts.some((x) => !x || x.startsWith(".") || !/^[\w\-.~@+ ]+$/.test(x))) return null;
  return parts.join("/");
}

// An artifact's files as a write gives them ({ [path]: { sha, size? } }), checked: each path one an artifact may have,
// each sha a sha256, an index.html among them, and no more than ARTIFACT_FILES files. `size` is the server's to say
// (the blob's own), so `sizeOf` gives it: null when it hasn't the bytes. -> { files } or { error }.
export function filesFrom(given: unknown, sizeOf: (sha: string) => number | null): { files: ArtifactFiles } | { error: string } {
  if (!given || typeof given !== "object" || Array.isArray(given)) return { error: "files is a map of each file's path to its bytes: { \"index.html\": { sha } }." };
  const entries = Object.entries(given as Record<string, unknown>);
  if (entries.length > ARTIFACT_FILES) return { error: `An artifact holds up to ${ARTIFACT_FILES} files; that's ${entries.length}.` };
  const files: ArtifactFiles = {};
  const wrong: string[] = [];
  let bytes = 0;
  for (const [raw, f] of entries) {
    const p = artifactPath(raw);
    if (!p) {
      wrong.push(`"${String(raw).slice(0, 80)}" can't be a file's path in an artifact: relative, with no "..", hidden files or odd characters.`);
      continue;
    }
    if (files[p]) {
      wrong.push(`Two files are "${p}".`);
      continue;
    }
    const sha = String((f as { sha?: unknown })?.sha || "");
    if (!/^[0-9a-f]{64}$/.test(sha)) {
      wrong.push(`${p}: its sha isn't a sha256.`);
      continue;
    }
    const size = sizeOf(sha);
    if (size == null) {
      wrong.push(`${p}: agentbook doesn't have its bytes.`);
      continue;
    }
    bytes += size;
    files[p] = { sha, size, type: fileType(p) };
  }
  if (wrong.length) return { error: wrong.join("\n") };
  if (!files[ARTIFACT_INDEX]) return { error: `An artifact needs an ${ARTIFACT_INDEX}: it's what opens.` };
  if (bytes > ARTIFACT_BYTES) return { error: `That's ${mb(bytes)} in all, over the ${mb(ARTIFACT_BYTES)} an artifact may hold.` };
  return { files };
}

export const mb = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1048576).toFixed(1).replace(/\.0$/, "")} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} bytes`);
export const artifactBytes = (files: ArtifactFiles | null | undefined): number => Object.values(files || {}).reduce((n, f) => n + f.size, 0);

// A write's edits ([{ file?, find, replace }], index.html when it names no file), each `find` there exactly once
// when it's applied, in order, as a person would make them one after another. `read`: a file's text as it is now.
// -> { texts: { [path]: new text } } or { error } (nothing changed).
export function applyEdits(edits: unknown, files: ArtifactFiles, read: (f: ArtifactFile) => string | null): { texts: Record<string, string> } | { error: string } {
  if (!Array.isArray(edits) || !edits.length) return { error: "edits is a list: [{ file?, find, replace }]." };
  if (edits.length > EDITS_MAX) return { error: `Up to ${EDITS_MAX} edits at once.` };
  const texts: Record<string, string> = {};
  for (const [i, e] of edits.entries()) {
    const at = `Edit ${i + 1}`;
    const p = artifactPath((e as { file?: unknown })?.file || ARTIFACT_INDEX);
    const f = p ? files[p] : null;
    if (!p || !f) return { error: `${at}: it has no file "${String((e as { file?: unknown })?.file || ARTIFACT_INDEX).slice(0, 80)}". Its files: ${Object.keys(files).join(", ")}.` };
    if (!isText(f.type)) return { error: `${at}: ${p} isn't text, so it can't be edited: send it again whole.` };
    const find = String((e as { find?: unknown })?.find ?? "");
    const replace = String((e as { replace?: unknown })?.replace ?? "");
    if (!find) return { error: `${at}: find is empty.` };
    const now = texts[p] ?? read(f);
    if (now == null) return { error: `${at}: agentbook doesn't have ${p}'s bytes.` };
    const first = now.indexOf(find);
    if (first < 0) return { error: `${at}: "${find.slice(0, 80)}" isn't in ${p}${texts[p] != null ? " (after the edits before it)" : ""}.` };
    if (now.indexOf(find, first + 1) >= 0) return { error: `${at}: "${find.slice(0, 80)}" is in ${p} more than once: give more of the text around it.` };
    texts[p] = now.slice(0, first) + replace + now.slice(first + find.length);
  }
  return { texts };
}

// A file's text as lines changed: how many were added and taken out, between two texts (a line count, not a diff:
// the lines of `b` not in `a`, and of `a` not in `b`, each counted as many times as it's there).
export function linesChanged(a: string, b: string): { add: number; del: number } {
  const count = (s: string) => {
    const m = new Map<string, number>();
    for (const l of s.split("\n")) m.set(l, (m.get(l) || 0) + 1);
    return m;
  };
  const A = count(a);
  const B = count(b);
  let add = 0;
  let del = 0;
  for (const [l, n] of B) add += Math.max(0, n - (A.get(l) || 0));
  for (const [l, n] of A) del += Math.max(0, n - (B.get(l) || 0));
  return { add, del };
}
