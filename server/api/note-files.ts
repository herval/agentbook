// A doc's own files: its pictures, its figures and the rows behind them, its videos, and whatever else was put in it,
// named files/<name> in its markdown and
// served to whoever may see the doc. Added by hand (a picture pasted, dropped or picked), and by agents with the doc they
// write or bring in (notes.ts's noteFilesFrom).

import { imageType, names } from "../../plugin/shared/pictures.ts";
import { fileType } from "../../plugin/shared/artifacts.ts";
import { NOTE_FILE_MAX, NOTE_FILES, NOTE_FILES_BYTES, noteFileName } from "../../plugin/shared/notes.ts";
import type { Note, NoteFile } from "../../plugin/shared/types.ts";
import { blobs, commit } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { sendWebPicture } from "./queries.ts";
import { noteOr404 } from "./notes.ts";
import { WIDGET_HEADERS, figureDocument } from "../live-block.ts";
import { bring } from "../page-bytes.ts";

const EXT: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp", "image/svg+xml": ".svg" };
const mb = (n: number) => `${Math.round(n / 1048576)} MB`;
// Whether more of them fit in it: what's wrong, or "".
export function noteFilesOver(had: Record<string, NoteFile>, more: Record<string, NoteFile>): string {
  const all = { ...had, ...more };
  const big = Object.entries(more).find(([, f]) => f.size > NOTE_FILE_MAX);
  if (big) return `${big[0]} is ${mb(big[1].size)}: a file in a doc may be up to ${mb(NOTE_FILE_MAX)}.`;
  if (Object.keys(all).length > NOTE_FILES) return `A doc holds up to ${NOTE_FILES} files.`;
  const bytes = Object.values(all).reduce((n, f) => n + f.size, 0);
  return bytes > NOTE_FILES_BYTES ? `That makes ${mb(bytes)} of files, over the ${mb(NOTE_FILES_BYTES)} a doc may hold.` : "";
}

// A file by hand: its bytes, as they are, under a name of its own in the doc. A picture is known by its bytes; anything
// else by its name, and how it's served says what may be done with it (below).
route("POST", "/api/notes/:id/files", async (req, res, { params, query }) => {
  const n = noteOr404(req, res, params.id, "edit");
  if (!n) return;
  const buf = await readBody(req, true);
  if (!buf.length) return fail(res, 400, "The file is empty.");
  const given = str(query.get("name"), 200);
  const svg = /\.svg$/i.test(given) && /<svg[\s>]/i.test(buf.subarray(0, 4096).toString("utf8"));
  const pic = svg ? "image/svg+xml" : imageType(buf);
  const kind = fileType(given);
  if (!pic && /^image\//.test(kind)) return fail(res, 400, "That isn't a picture agentbook can show: PNG, JPEG, GIF, WebP or SVG.");
  const type = pic || kind;
  const sha = blobs.put(buf, req.user.id);
  // The same picture put in twice is one file.
  const same = Object.entries(n.files || {}).find(([, f]) => f.sha === sha);
  if (same) return ok(res, { name: same[0], path: `files/${same[0]}` });
  const name = noteFileName(pic ? given.replace(/\.[a-z0-9]{1,8}$/i, "") + EXT[type] : given || "file", (x) => !!n.files?.[x]);
  const file = { sha, size: buf.length, type };
  const over = noteFilesOver(n.files || {}, { [name]: file });
  if (over) return fail(res, 413, over);
  blobs.claim(sha, n.owner);
  commit({ t: "note.file", nid: n.id, files: { [name]: file } });
  ok(res, { name, path: `files/${name}` });
});

// One of them. An SVG runs nothing and loads nothing, shown or opened by its address.
route("GET", "/api/notes/:id/files/:name", async (req, res, { params, query }) => {
  const n = noteOr404(req, res, params.id);
  if (!n) return;
  const f = n.files?.[params.name];
  const why = f ? await bring(n, [f]) : "";
  const buf = f && blobs.read(f.sha);
  if (!buf) return fail(res, f ? 503 : 404, f ? `Couldn't open ${params.name}: ${why}` : "The doc has no such file.");
  // A figure that draws itself: in the doc's frame, sandboxed and with no network (live-block.ts), never as a page of its
  // own at agentbook's address.
  if (/^text\/html/.test(f.type) && query.get("download") !== "1") {
    if (req.headers["sec-fetch-dest"] === "document") return fail(res, 403, "A doc's figure shows in its doc.");
    res.writeHead(200, WIDGET_HEADERS);
    return res.end(figureDocument(buf.toString("utf8"), { title: params.name.replace(/\.html?$/i, ""), state: n.states?.[params.name]?.v ?? null }));
  }
  // A picture shows, a video or a sound plays, text is read as text; anything else is only ever saved.
  const plays = /^(video|audio)\//.test(f.type);
  const shown = plays || /^image\//.test(f.type);
  const reads = /^text\/|^application\/(json|xml)/.test(f.type);
  // The piece a video or a sound asks for: Safari plays none without, and no browser skips ahead.
  const range = plays ? /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || "")) : null;
  const size = buf.length;
  const start = !range ? 0 : range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2] || size));
  const end = range?.[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  if (range && start > end) {
    res.writeHead(416, { "content-range": `bytes */${size}` });
    return res.end();
  }
  res.writeHead(range ? 206 : 200, {
    "content-type": shown ? f.type : reads ? "text/plain; charset=utf-8" : "application/octet-stream",
    "content-length": end - start + 1,
    ...(plays ? { "accept-ranges": "bytes" } : {}),
    ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
    "content-disposition": `${query.get("download") === "1" || !(shown || reads) ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(params.name)}`,
    "cache-control": "private, max-age=600",
    "x-content-type-options": "nosniff",
    "cross-origin-resource-policy": "same-origin",
    "content-security-policy": "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:",
  });
  res.end(range ? buf.subarray(start, end + 1) : buf);
});

// A picture from elsewhere on the web that the doc names, read through agentbook, as in a thread or a page.
route("GET", "/api/notes/:id/pic", async (req, res, { params, query }) => {
  const n = noteOr404(req, res, params.id);
  if (!n) return;
  const url = String(query.get("url") || "");
  if (!/^https?:\/\//i.test(url) || !names([n.text], url)) return fail(res, 404, "This doc has no such picture.");
  await sendWebPicture(res, `note-${n.id}`, url, query);
});

// The files an agent sends with a doc, bytes its machine sent already ({ [name]: { sha } }), as the doc keeps them; or
// what's wrong. `ok`: whether it may name those bytes.
export function noteFilesFrom(given: unknown, n: Note | null, may: (sha: string) => boolean): { files: Record<string, NoteFile> } | { error: string } {
  if (given == null) return { files: {} };
  if (typeof given !== "object" || Array.isArray(given)) return { error: "files: { name: bytes }." };
  const files: Record<string, NoteFile> = {};
  for (const [name, f] of Object.entries(given as Record<string, { sha?: unknown }>)) {
    if (name !== noteFileName(name)) return { error: `"${name}" can't be a file's name in a doc: try "${noteFileName(name)}".` };
    const sha = String(f?.sha || "");
    if (!/^[0-9a-f]{64}$/.test(sha) || !may(sha) || blobs.size(sha) == null) return { error: `agentbook doesn't have ${name}'s bytes: send it again.` };
    files[name] = { sha, size: blobs.size(sha), type: fileType(name) };
  }
  const over = noteFilesOver(n?.files || {}, files);
  return over ? { error: over } : { files };
}
