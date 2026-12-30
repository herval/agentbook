// An artifact changed by hand (design/artifacts.md, "By hand"), by whoever may edit it: what the editor on its page
// (web/components/pages/ArtEdit.tsx) asks for.
//
// - Its texts, all in one answer, with the version they're of and a link to that one's files. Of the rest, it has the names,
//   how large they are and their sha256, by which one is known to be the same in another version.
// - Files of it changed, added and taken out, saved as one version. Refused when its files changed since the version these
//   are changed from, so that what someone else did meanwhile isn't written over.
// - A look at what isn't saved yet: a link to that version's files with the changed ones in their place, and served as a look
//   at one is (./artifacts.ts). Their bytes are in memory here, and in none of what's kept, until they're saved.

import { isUtf8 } from "node:buffer";
import { sha256 } from "../../plugin/shared/hash.ts";
import { ARTIFACT_BYTES, ARTIFACT_FILES, ARTIFACT_INDEX, artifactBytes, artifactPath, fileType, isText, mb } from "../../plugin/shared/artifacts.ts";
import { ROWS_JSON } from "../../plugin/shared/relic.ts";
import type { ArtifactFiles, Page } from "../../plugin/shared/types.ts";
import type { User } from "../accounts.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import type { Req, Res } from "../core/http.ts";
import { blobs, commit } from "../core/state.ts";
import { bring } from "../page-bytes.ts";
import { draftLink, filesAt, filesV, isArtifact, isOurs, offRoot, saveFiles, textOf, versionLink, withViewer } from "./artifacts.ts";
import { pageOr404 } from "./pages.ts";

const TEXT_MAX = 2 * 1024 * 1024; // a text file this big or smaller is changed by hand
const TEXTS_MAX = 16 * 1024 * 1024; // and this much of them in all: the small ones first

// An artifact this request may change, or what's wrong with that sent.
function toChange(req: Req, res: Res, id: string): Page | null {
  const p = pageOr404(req, res, id, "edit");
  if (!p) return null;
  if (isArtifact(p) && !p.archived) return p;
  fail(res, 400, isArtifact(p) ? `"${p.title}" is archived.` : `"${p.title}" is a dashboard of widgets, with no files.`);
  return null;
}

route("GET", "/api/pages/:id/texts", async (req, res, { params }) => {
  const p = toChange(req, res, params.id);
  if (!p) return;
  const [version, files] = [p.version, p.files || {}];
  const some = Object.entries(files).filter(([, f]) => isText(f.type) && f.size <= TEXT_MAX);
  const why = await bring(p, some.map(([, f]) => f));
  if (why) return fail(res, 503, `Couldn't open the files: ${why}`);
  const texts: Record<string, string> = {};
  let left = TEXTS_MAX;
  // The rows an app starts with are in its rows once it's made, and an index.html of agentbook's is written again with each
  // version: a change to either would be lost.
  for (const [path, f] of some.sort((a, b) => a[1].size - b[1].size)) {
    const bytes = path === ROWS_JSON || f.size > left ? null : blobs.read(f.sha);
    if (!bytes || !isUtf8(bytes) || (path === ARTIFACT_INDEX && isOurs(files, bytes.toString("utf8")))) continue;
    texts[path] = bytes.toString("utf8");
    left -= f.size;
  }
  const others = Object.entries(files).filter(([path]) => texts[path] == null).map(([path, { size, sha }]) => [path, { size, sha }]);
  ok(res, { ...versionLink(p, version, req), files: texts, others: Object.fromEntries(others) });
});

/* ---------- what's sent of them ---------- */

// Bytes sent for a look, which aren't saved: each for whoever sent them, and the last used of them.
const HELD_MAX = 64 * 1024 * 1024;
const held = new Map<string, Buffer>();
let size = 0;
function hold(u: User, buf: Buffer): string {
  const sha = sha256(buf);
  if (heldFor(u, sha)) return sha;
  held.set(`${u.id} ${sha}`, buf);
  size += buf.length;
  for (const [key, old] of held) {
    if (size <= HELD_MAX || old === buf) break;
    held.delete(key);
    size -= old.length;
  }
  return sha;
}
function heldFor(u: User, sha: string): Buffer | null {
  const key = `${u.id} ${sha}`;
  const buf = held.get(key);
  if (!buf) return null;
  held.delete(key);
  held.set(key, buf);
  return buf;
}

interface Changed {
  files: ArtifactFiles;
  // What they have that `had` didn't, by sha256, and each file's that was sent.
  bytes: Map<string, Buffer>;
  shas: Record<string, string>;
}
// The files `had` with what's sent of them in their place: { [path]: a file's text, its bytes as { b64 }, { sha } for ones
// sent before, or null for one that's taken out }. `gone`: those that were sent before and aren't here any more, to be sent
// again.
function changedBy(had: ArtifactFiles, sent: unknown, u: User): Changed | { error: string; status: number; gone?: string[] } {
  const no = (error: string, status = 400) => ({ error, status });
  if (!sent || typeof sent !== "object" || Array.isArray(sent)) return no("Send the files that changed: { files: { \"index.html\": \"<h1>…\" } }.");
  const files = { ...had };
  const bytes = new Map<string, Buffer>();
  const shas: Record<string, string> = {};
  const gone: string[] = [];
  for (const [at, x] of Object.entries(sent as Record<string, unknown>)) {
    const path = artifactPath(at);
    if (!path) return no(`"${at.slice(0, 80)}" can't be a file's path in an artifact: relative, with no "..", hidden files or odd characters.`);
    if (x === null) {
      if (path === ARTIFACT_INDEX) return no(`An artifact needs an ${ARTIFACT_INDEX}.`);
      if (!files[path]) return no(`There's no file "${path}".`, 404);
      delete files[path];
      continue;
    }
    const type = fileType(path);
    const { b64, sha } = (typeof x === "object" ? x : {}) as { b64?: unknown; sha?: unknown };
    if (typeof x === "string" && !isText(type)) return no(`${path} isn't a text file.`);
    const buf = typeof x === "string" ? Buffer.from(x, "utf8") : typeof b64 === "string" ? Buffer.from(b64, "base64") : typeof sha === "string" ? heldFor(u, sha) : undefined;
    if (buf === undefined) return no(`Send ${path}'s text.`);
    if (!buf) {
      gone.push(path);
      continue;
    }
    const f = { sha: sha256(buf), size: buf.length, type };
    shas[path] = f.sha;
    files[path] = f;
    if (had[path]?.sha !== f.sha) bytes.set(f.sha, buf);
  }
  if (gone.length) return { ...no("Send them again.", 410), gone };
  if (Object.keys(files).length > ARTIFACT_FILES) return no(`An artifact holds up to ${ARTIFACT_FILES} files; that's ${Object.keys(files).length}.`);
  if (artifactBytes(files) > ARTIFACT_BYTES) return no(`That's ${mb(artifactBytes(files))} in all, over the ${mb(ARTIFACT_BYTES)} an artifact may hold.`);
  return { files, bytes, shas };
}

/* ---------- saved ---------- */

// { base, files }, with its title, its emoji and its description where those are said too. `base`: the version they're
// changed from. ({ base, path, text } and { base, path, remove: true } are how a page that was opened before an update sends
// one file.)
route("POST", "/api/pages/:id/source", async (req, res, { params }) => {
  const p = toChange(req, res, params.id);
  if (!p) return;
  const u = req.user as User;
  const b = await readBody<{ base?: unknown; files?: unknown; path?: unknown; text?: unknown; remove?: unknown; title?: unknown; emoji?: unknown; about?: unknown }>(req);
  const v0 = filesV(p);
  if (!(Number(b.base) >= v0 && Number(b.base) <= p.version)) return fail(res, 409, `Couldn't save: the files changed in v${v0}, after you opened this page. Reload to see v${p.version}.`, { newer: v0 });
  const r = changedBy(p.files || {}, b.files ?? { [String(b.path ?? "")]: b.remove ? null : b.text }, u);
  if ("error" in r) return fail(res, r.status, r.error, r.gone ? { gone: r.gone } : {});
  const words = { title: b.title ? str(b.title, 120).trim() : undefined, emoji: b.emoji ? str(b.emoji, 16).trim() : undefined, about: b.about != null ? str(b.about, 600) : undefined };
  const same = Object.keys({ ...p.files, ...r.files }).every((path) => p.files?.[path]?.sha === r.files[path]?.sha);
  if (same) {
    const was = p.version;
    commit({ t: "page.write", pid: p.id, by: { user: u.username }, hand: true, ...words });
    return ok(res, { version: p.version, changed: p.version !== was });
  }
  for (const buf of r.bytes.values()) blobs.put(buf, u.id);
  const saved = await saveFiles(p, r.files, u, { ...words, v0 });
  if ("error" in saved) return fail(res, saved.status, saved.error);
  ok(res, saved);
});

/* ---------- as it would be ---------- */

// { base, files }, as they're sent to be saved -> { url, until, shas }: where their index.html is, for the page to frame, and
// the sha256 of each file that was sent, by which the next look names one that's the same. What would keep them from being
// saved is said here too.
route("POST", "/api/pages/:id/draft", async (req, res, { params }) => {
  const p = toChange(req, res, params.id);
  if (!p) return;
  const u = req.user as User;
  const b = await readBody<{ base?: unknown; files?: unknown }>(req);
  const v = Number(b.base) || p.version;
  const had = filesAt(p, v);
  if (!had) return fail(res, 409, `Version ${v} isn't kept.`);
  const r = changedBy(had, b.files, u);
  if ("error" in r) return fail(res, r.status, r.error, r.gone ? { gone: r.gone } : {});
  const put = (buf: Buffer) => hold(u, buf);
  const read = (sha: string) => heldFor(u, sha)?.toString("utf8") ?? textOf(sha);
  for (const buf of r.bytes.values()) put(buf);
  const wrong = withViewer(r.files, put, { was: had, read });
  if (wrong) return fail(res, 400, wrong.error, { shas: r.shas });
  offRoot(r.files, had, put, read);
  ok(res, { ...draftLink(p, v, u, { files: r.files, read: (sha) => heldFor(u, sha) }), shas: r.shas });
});
